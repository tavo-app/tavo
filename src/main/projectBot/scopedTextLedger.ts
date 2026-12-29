// Synchronous transactions in the one Electron main per profile (requestSingleInstanceLock).
// Only the host supplies projectPartition and the live binding. Paths and leases never cross IPC.
import fs from 'node:fs'
import {createHash, randomUUID} from 'node:crypto'
import type {BotKey} from '../../shared/projectBot.ts'
import {PLAN_ROLES, planUuid, type PlanRole} from '../../shared/botCoordinatorPlan.ts'
import {directory, fail, optional, publishNew, readOwned, replaceOwned} from './ownedFiles.ts'
import {matchTextAllowance, type ScopeBinding, type ScopedTextRequest, type TextScopeMatch} from './scopedTextAllowance.ts'

export interface TextScopeDraft { allows:PlanRole[]; perTask:1|2; total:number; brandWriter:boolean }
export interface TextScopeRecord extends TextScopeDraft { revision:string; enabled:boolean; binding:ScopeBinding; remaining:number }
export interface TextScopeIdentity { conversationId:string; source:string; rev:string }
export interface TextScopeLease { check():void; submit(index:number):void; close():void }
export type TextScopeReservation = Exclude<TextScopeMatch,{kind:'matches'}> | {kind:'reserved';lease:TextScopeLease}

type State = Omit<TextScopeRecord,'remaining'> & {used:number}
type Located = {state:State; claims:string}
const SETTINGS='text-scope.json', CLAIMS='text-scope-claims', MARKER='partition'
const policyFields=['allows','perTask','total','brandWriter'] as const
const bindingFields=['projectId','botId','projectStamp','rosterStamp','engine','accountTarget','model'] as const
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const stamp=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const word=(v:unknown,limit:number):v is string=>typeof v==='string'&&!!v&&v.length<=limit&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v)
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
function fields(v:unknown,required:readonly string[],extra:readonly string[]=[]):v is Record<string,unknown> {
  return v!==null && typeof v==='object' && !Array.isArray(v) && [null,Object.prototype].includes(Object.getPrototypeOf(v)) &&
    required.every(k=>Object.hasOwn(v,k)) && Reflect.ownKeys(v).every(k=>{
      const prop=Object.getOwnPropertyDescriptor(v,k)!
      return typeof k==='string' && (required.includes(k)||extra.includes(k)) && prop.enumerable && Object.hasOwn(prop,'value')
    })
}
function keyOf(v:BotKey):BotKey {
  if(!fields(v,['projectId','botId']) || typeof v.projectId!=='string' || !/^[\w-]{1,80}$/.test(v.projectId) ||
    /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(v.projectId) || !planUuid(v.botId))return fail('invalid-input')
  return {projectId:v.projectId,botId:v.botId}
}
function bindingOk(v:unknown):v is ScopeBinding {
  return fields(v,bindingFields,['effort']) && word(v.projectId,256) && word(v.botId,256) && stamp(v.projectStamp) &&
    stamp(v.rosterStamp) && stamp(v.accountTarget) && word(v.engine,100) && word(v.model,512) && (v.effort===undefined||word(v.effort,48))
}
function policyOk(v:Record<string,unknown>):boolean {
  const a=v.allows
  return Array.isArray(a) && a.length>=1 && a.length<=PLAN_ROLES.length && new Set(a).size===a.length &&
    Array.from(a).every(r=>PLAN_ROLES.some(p=>p===r)) && (v.perTask===1||v.perTask===2) && integer(v.total,1,100) &&
    typeof v.brandWriter==='boolean' && (!v.brandWriter||a.includes('writer'))
}
const sameKey=(k:BotKey,b:ScopeBinding)=>k.projectId===b.projectId&&k.botId===b.botId
const marker=(k:BotKey)=>digest(['text-scope.partition.v1',k.projectId,k.botId])
const checksum=(k:BotKey,state:State)=>digest(['text-scope.store.v1',k.projectId,k.botId,state])
const encode=(k:BotKey,state:State)=>JSON.stringify({v:1,state,integrity:checksum(k,state)})+'\n'
function stateOk(v:unknown,k:BotKey):v is State {
  return fields(v,['revision','enabled','binding','used',...policyFields]) && planUuid(v.revision) && typeof v.enabled==='boolean' &&
    bindingOk(v.binding) && sameKey(k,v.binding) && policyOk(v) && integer(v.used,0,100)
}
function load(part:string,k:BotKey):Located|null {
  const bytes=optional(()=>readOwned(part,SETTINGS,8192))
  const claims=optional(()=>directory(part,CLAIMS))
  if(!bytes&&!claims)return null
  // An absent snapshot, marker or claim directory after initialization is NOT an unused grant.
  if(!bytes||!claims||optional(()=>readOwned(claims,MARKER,64))?.toString()!==marker(k))return fail('damaged')
  let v:unknown
  try{v=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  if(!fields(v,['v','state','integrity'])||v.v!==1||!stateOk(v.state,k)||v.integrity!==checksum(k,v.state))return fail('damaged')
  return {state:v.state,claims}
}
function project(s:State):TextScopeRecord {
  const {revision,enabled,binding,allows,perTask,total,brandWriter,used}=s
  return {revision,enabled,binding:{...binding},allows:[...allows],perTask,total,brandWriter,remaining:enabled?Math.max(0,total-used):0}
}
function syncDirectory(dir:string) {
  // publishNew/replaceOwned fsync the file. No release to the transport until the entry is durable too.
  const fd=fs.openSync(dir,'r')
  try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
function publish(dir:string,name:string,data:string) {
  try{publishNew(dir,name,data)}catch(e){if((e as NodeJS.ErrnoException)?.code==='EEXIST')return fail('binding-conflict');throw e}
}
function save(part:string,k:BotKey,s:State,creating=false) {
  if(creating){
    const dir=directory(part,CLAIMS,true)
    publish(dir,MARKER,marker(k));syncDirectory(dir);syncDirectory(part)
    publish(part,SETTINGS,encode(k,s))
  }else replaceOwned(part,SETTINGS,encode(k,s))
  syncDirectory(part)
}
// One small permanent source record and version fence per accepted chain. No whole-history
// scan or eviction on reauthorization. A partial pair can only suppress work, never grant it.
const receipt=(pin:string,submitted:number,closed:boolean)=>JSON.stringify({v:1,pin,submitted,closed})+'\n'
const requestFields=['binding','roles','available','capability','billing'] as const

export function createTextScopeLedger(partition:(k:BotKey)=>string) {
  function read(raw:BotKey):TextScopeRecord|null {
    const k=keyOf(raw),row=load(partition(k),k)
    return row?project(row.state):null
  }
  function configure(raw:BotKey,expected:string|null,binding:ScopeBinding,draft:TextScopeDraft|null):TextScopeRecord|null {
    const k=keyOf(raw)
    if((expected!==null&&!planUuid(expected))||!bindingOk(binding)||!sameKey(k,binding)||
      (draft!==null&&(!fields(draft,policyFields)||!policyOk(draft))))return fail('invalid-input')
    const part=partition(k),old=load(part,k)?.state
    if((old?.revision??null)!==expected)return fail('binding-conflict')
    if(draft===null&&!old)return null
    // Editing the enabled allowance is not a refill. Keep even an indeterminate reservation
    // (and debt above a newly lowered cap); only explicit re-enable starts a fresh budget.
    const policy=draft??old!
    const state:State={revision:randomUUID(),enabled:draft!==null,binding:{...(draft?binding:old!.binding)},
      allows:[...policy.allows],perTask:policy.perTask,total:policy.total,brandWriter:draft?.brandWriter??false,
      used:old?.enabled?old.used:0}
    save(part,k,state,!old)
    return project(state)
  }
  /** Caller must independently authenticate the current, fresh source/plan and recheck live route,
   * role and billing evidence before EACH provider call. This ledger issues no evidence of its own. */
  function reserve(raw:BotKey,id:TextScopeIdentity,req:ScopedTextRequest,expected:string):TextScopeReservation {
    const k=keyOf(raw)
    if(!planUuid(expected)||!fields(id,['conversationId','source','rev'])||
      !planUuid(id.conversationId)||!planUuid(id.source)||!planUuid(id.rev)||
      !fields(req,requestFields)||!bindingOk(req.binding)||!Array.isArray(req.roles)||!Array.isArray(req.available)||
      !['text-only','external'].includes(req.capability)||!['covered','unverified'].includes(req.billing))return fail('invalid-input')
    const part=partition(k),row=load(part,k)
    const verdict=matchTextAllowance(row?.state.enabled?project(row.state):null,req)
    if(verdict.kind==='none'||verdict.kind==='unsupported')return verdict
    if(!row)return {kind:'review',reason:'no-allowance'}
    const source='source-'+id.source+'.json',version='plan-'+id.rev
    if(optional(()=>readOwned(row.claims,source,512))||optional(()=>readOwned(row.claims,version,64)))return fail('binding-conflict')
    if(row.state.enabled&&row.state.revision!==expected)return {kind:'review',reason:'binding'}
    if(verdict.kind!=='matches')return verdict
    const slots=verdict.slots
    const pin=digest(['text-scope.claim.v1',k.projectId,k.botId,id.conversationId,id.source,id.rev,expected,slots,[...req.roles]])
    publish(row.claims,source,receipt(pin,0,false));publish(row.claims,version,pin);syncDirectory(row.claims)
    save(part,k,{...row.state,used:row.state.used+slots}) // The entire chain is held before the first submit.

    // No exported lookup/recovery operation creates a lease from these records. On crash every
    // outstanding slot stays charged. A new window can spend other available slots, not refund this one.
    let submitted=0,closed=false,uncertain=false
    function current() {
      const part=partition(k),row=load(part,k)
      if(!row?.state.enabled||row.state.revision!==expected)return null
      if(row.state.used<slots||readOwned(row.claims,version,64).toString()!==pin||
        readOwned(row.claims,source,512).toString()!==receipt(pin,submitted,false))return fail('damaged')
      return {part,...row}
    }
    function active() {
      if(closed||uncertain)return fail('binding-conflict')
      return current()??fail('binding-conflict')
    }
    return {kind:'reserved',lease:{
      check(){active()},
      submit(index:number){
        if(!integer(index,0,slots-1)||index!==submitted)return fail('binding-conflict')
        const now=active()
        // Charge submitted/unknown durably BEFORE returning to the actual outbound operation.
        // If durability is uncertain, this object can neither retry nor refund this reservation.
        uncertain=true
        replaceOwned(now.claims,source,receipt(pin,submitted+1,false));syncDirectory(now.claims)
        submitted++;uncertain=false
      },
      close(){
        if(closed)return
        closed=true
        if(uncertain)return
        const now=current()
        if(!now)return // Never use a stale-generation release to credit new settings.
        replaceOwned(now.claims,source,receipt(pin,submitted,true));syncDirectory(now.claims)
        const unused=slots-submitted
        if(unused)save(now.part,k,{...now.state,used:now.state.used-unused})
      }
    }}
  }
  return {read,configure,reserve}
}
