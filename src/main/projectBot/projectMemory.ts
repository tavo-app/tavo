// One private, bounded snapshot per explicitly bound Bot/project. No project cwd, transcript search,
// account probe or live execution. There is one Electron main per profile; transactions below are synchronous.
import {createHash,randomUUID} from 'node:crypto'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotKey} from '../../shared/projectBot.ts'
import {BOT_MEMORY_LIMITS as LIMIT, type BotMemoryEntry, type BotMemorySource, type BotMemoryView,
  type BotMemoryFact, type BotMemoryAction, type BotMemoryReference} from '../../shared/botMemory.ts'
import {containsSecret} from '../assistant/gate.ts'
import {isMemorySource,memoryFields as fields,memoryUuid as uuid} from './memoryEvidence.ts'
import {fail,optional,readOwned,publishNew,replaceOwned} from './ownedFiles.ts'

export interface BotMemoryDelivery extends BotConversationKey, BotMemorySource {
  summary: string
  scope: string
}
// Main-only contract for a transport that can hold an immutable recipient through the actual
// outbound request. A model name, login check or preflight target hash cannot supply this proof.
export interface FixedMemoryRecipient {scheme:'fixed-native-v1';fingerprint:string}
interface Ports {
  partition(k: BotKey): string
  // Host-only. Authenticates the existing conversation, confirmed proposal and sealed completed run.
  delivery(k: BotConversationKey): BotMemoryDelivery | null
  // Must be stable evidence from the SOURCE request, not the currently configured account.
  // Existing production transports cannot attest this and supply null.
  fixedSourceRecipient(k: BotConversationKey): FixedMemoryRecipient | null
  // Local receipt lookup only; no account probing, transcript bodies or actions.
  sourceTitle?(key:BotKey, source:BotMemorySource):string|null
}
const FILE='memory.json', MARKER='memory.initialized', MAX_BYTES=192*1024, MAX_SOURCES=512
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const hashOk=(v:unknown):v is string=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v)
function pinOf(v:unknown):string|null {
  if(!fields(v,['scheme','fingerprint'])||v.scheme!=='fixed-native-v1'||!hashOk(v.fingerprint))return null
  // Domain separation: old v2 raw login/preflight hashes remain local, never become fixed receipts.
  return digest(['project-bot-memory/fixed-native-recipient/v1',v.fingerprint])
}
type DestinationPin={id:string; target:string}
type State={revision:string|null;entries:BotMemoryEntry[];dismissed:string[];destinations:DestinationPin[]}
const marker=(k:BotKey)=>digest(['bot-memory.partition.v1',k.projectId,k.botId])
const exactLine=(s:unknown,max:number):s is string=>typeof s==='string' && !!s && s===s.trim() && s.length<=max &&
  !/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/u.test(s) && !containsSecret(s)
const safeFact=(f:unknown,s:unknown)=>exactLine(f,LIMIT.fact)&&exactLine(s,LIMIT.scope)
const sourceId=(k:BotKey,s:BotMemorySource)=>digest(['bot-memory.source.v1',k.projectId,k.botId,
  s.conversationId,s.revision,s.runId,s.deliveryId,s.deliverySeq])
const checksum=(version:1|2,k:BotKey,s:State)=>digest(['bot-memory.store.v'+version,k.projectId,k.botId,s.revision,s.entries,s.dismissed,
  ...(version===2?[s.destinations]:[])])
const destinationPin=(v:unknown):v is DestinationPin=>fields(v,['id','target']) && uuid(v.id) && hashOk(v.target)
function entry(v:unknown):v is BotMemoryEntry {
  return fields(v,['id','state','source','fact','scope']) && uuid(v.id) && (v.state==='approved'||v.state==='candidate') &&
    isMemorySource(v.source) && safeFact(v.fact,v.scope)
}
function load(dir:string,k:BotKey):State {
  const bytes=optional(()=>readOwned(dir,FILE,MAX_BYTES))
  const init=optional(()=>readOwned(dir,MARKER,64))
  if(!bytes&&!init)return {revision:null,entries:[],dismissed:[],destinations:[]}
  // A missing snapshot is not permission to recollect all dismissed deliveries.
  if(!bytes||!init||init.toString('utf8')!==marker(k))return fail('damaged')
  let data:unknown
  try{data=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
  const keys=['v','projectId','botId','revision','entries','dismissed','integrity']
  if(!((fields(data,keys)&&data.v===1)||(fields(data,[...keys,'destinations'])&&data.v===2)) ||
    data.projectId!==k.projectId || data.botId!==k.botId || !uuid(data.revision) || !hashOk(data.integrity) ||
    !Array.isArray(data.entries) || data.entries.length>LIMIT.items || !data.entries.every(entry) ||
    !Array.isArray(data.dismissed) || data.entries.length+data.dismissed.length>MAX_SOURCES || !data.dismissed.every(hashOk))
    return fail('damaged')
  // Legacy facts stay visible without silently acquiring an outbound destination.
  const pins=data.v===1?[]:data.destinations
  if(!Array.isArray(pins)||pins.length>data.entries.length||!pins.every(destinationPin))return fail('damaged')
  const state:State={revision:data.revision,entries:data.entries,dismissed:data.dismissed,destinations:pins}
  const all=[...state.dismissed,...state.entries.map(e=>sourceId(k,e.source))],ids=new Set(state.entries.map(e=>e.id))
  if(all.length!==new Set(all).size || state.entries.length!==ids.size ||
    pins.length!==new Set(pins.map(p=>p.id)).size || pins.some(p=>!ids.has(p.id)) ||
    state.entries.filter(e=>e.state==='approved').length>LIMIT.approved || checksum(data.v,k,state)!==data.integrity)
    return fail('damaged')
  return state
}
function view(s:State):BotMemoryView {return {revision:s.revision,entries:s.entries}}
function save(dir:string,k:BotKey,s:State):BotMemoryView {
  const creating=s.revision===null
  s.revision=randomUUID()
  const bytes=JSON.stringify({v:2,projectId:k.projectId,botId:k.botId,...s,integrity:checksum(2,k,s)})+'\n'
  if(Buffer.byteLength(bytes)>MAX_BYTES)return fail('context-limit')
  if(creating){
    try {publishNew(dir,MARKER,marker(k));publishNew(dir,FILE,bytes)}
    catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')return fail('binding-conflict');throw e}
  }else replaceOwned(dir,FILE,bytes)
  return view(s)
}
function compare(s:State,expected:unknown) {
  if(expected!==null&&!uuid(expected))return fail('invalid-input')
  if(expected!==s.revision)return fail('binding-conflict')
}
// Deterministic extract, not inference: one complete short labeled finding or an intact first line.
// Don't turn an oversized paragraph or a cut-off qualification into a different claim.
function extract(d:BotMemoryDelivery):BotMemoryFact|null {
  if(typeof d.summary!=='string'||typeof d.scope!=='string'||d.summary.length>400||d.scope.length>2048 ||
    containsSecret(d.summary)||containsSecret(d.scope))return null
  const lines=d.summary.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),scope=d.scope.trim()
  const label=/^(?:finding|lesson|conclusion|结论|经验|发现)\s*[:：]\s*/iu
  const fact=(lines.find(s=>label.test(s))??lines[0]??'').replace(label,'').trim()
  return safeFact(fact,scope)?{fact,scope}:null
}
export function createProjectBotMemory(ports:Ports) {
  function read(k:BotKey):BotMemoryView {
    return view(load(ports.partition(k),k))
  }
  function reference(k:BotConversationKey,id:unknown,expected?:unknown):BotMemoryReference|null {
    if(!fields(k,['projectId','botId','conversationId'])||!uuid(k.conversationId)||!uuid(id))return fail('invalid-input')
    const base={projectId:k.projectId,botId:k.botId}
    const state=load(ports.partition(base),base)
    if(expected!==undefined)compare(state,expected)
    const e=state.entries.find(row=>row.id===id&&row.state==='approved')
    if(!e)return null
    const sourceTitle=ports.sourceTitle?.(base,e.source)
    if(!sourceTitle)return fail('not-found')
    // Hash only this accepted row. Collecting another finding does not invalidate an intact reference.
    const version=digest(['bot-memory.local-reference.v1',base.projectId,base.botId,e.id,e.source,e.fact,e.scope])
    return {id,version,fact:e.fact,scope:e.scope,source:e.source,sourceTitle}
  }
  function authorized(k:BotKey,recipient:FixedMemoryRecipient):BotMemoryEntry[] {
    // A new chat is not a grant to export this project's experience to a different account.
    // Source headers are rechecked once per conversation, only on this send. No transcripts,
    // fingerprints, or grants enter the renderer or the assembled provider prompt.
    const target=pinOf(recipient)
    if(!target)return fail('engine-changed')
    const s=load(ports.partition(k),k),allowed=new Set(s.destinations.filter(p=>p.target===target).map(p=>p.id))
    const same=new Map<string,boolean>()
    return s.entries.filter(e=>{
      if(e.state!=='approved'||!allowed.has(e.id))return false
      const id=e.source.conversationId
      if(!same.has(id))same.set(id,pinOf(ports.fixedSourceRecipient({...k,conversationId:id}))===target)
      return same.get(id)
    })
  }
  function context(k:BotKey,recipient:FixedMemoryRecipient):BotMemoryFact[] {return authorized(k,recipient).map(({fact,scope})=>({fact,scope}))}
  // First filter by verified source and destination; only then rank bounded, role-relevant facts.
  function memberFacts(k:BotKey,recipient:FixedMemoryRecipient,query:string){
    const terms=(s:string)=>{
      const text=s.toLowerCase(),words=text.match(/[a-z0-9]{3,}/g)??[],han=text.match(/[\p{Script=Han}]+/gu)??[]
      return new Set([...words.filter(w=>!['the','and','with','this','that','for','check','review','task'].includes(w)),...han.flatMap(s=>Array.from(s.slice(1),(_,i)=>s.slice(i,i+2)))])
    }
    const q=terms(query.slice(0,6300))
    return authorized(k,recipient).map(e=>({e,score:[...terms(e.scope+' '+e.fact)].filter(x=>q.has(x)).length})).filter(v=>v.score>0)
      .sort((a,b)=>b.score-a.score||a.e.id.localeCompare(b.e.id)).slice(0,3).map(({e})=>({id:e.id,version:digest(['bot-memory.local-reference.v1',k.projectId,k.botId,e.id,e.source,e.fact,e.scope]),source:e.source,fact:e.fact,scope:e.scope}))
  }
  function collect(k:BotConversationKey,expected:string|null):BotMemoryView {
    if(!fields(k,['projectId','botId','conversationId'])||!uuid(k.conversationId))return fail('invalid-input')
    const base={projectId:k.projectId,botId:k.botId},dir=ports.partition(base),s=load(dir,base)
    compare(s,expected)
    const d=ports.delivery(k)
    if(!d)return view(s)
    if(d.projectId!==k.projectId||d.botId!==k.botId||d.conversationId!==k.conversationId)return fail('binding-conflict')
    const source:BotMemorySource={conversationId:k.conversationId,revision:d.revision,runId:d.runId,
      deliveryId:d.deliveryId,deliverySeq:d.deliverySeq,acceptedAt:d.acceptedAt}
    if(!isMemorySource(source))return fail('damaged')
    const seen=sourceId(base,source)
    if(s.dismissed.includes(seen)||s.entries.some(e=>sourceId(base,e.source)===seen))return view(s)
    const data=extract(d)
    if(!data)return view(s)
    // Reserve a tombstone slot when accepting a new source, so a full store can always forget/reject.
    // Never evict old suppression hashes silently: a forgotten delivery must not come back on reload.
    if(s.entries.length>=LIMIT.items||s.entries.length+s.dismissed.length>=MAX_SOURCES)return fail('context-limit')
    const id=randomUUID(),proof=ports.fixedSourceRecipient(k),target=pinOf(proof)
    if(proof!==null&&!target)return fail('damaged')
    if(target!==null)s.destinations.push({id,target})
    s.entries.unshift({id,state:'candidate',source,...data})
    return save(dir,base,s)
  }
  function change(k:BotKey,expected:string,a:BotMemoryAction):BotMemoryView {
    const dir=ports.partition(k),s=load(dir,k)
    if(!uuid(expected))return fail('invalid-input')
    compare(s,expected)
    if(!fields(a,a?.type==='edit'?['type','id','fact','scope']:['type','id'])||!uuid(a.id) ||
      !['edit','accept','reject','forget'].includes(a.type))return fail('invalid-input')
    const e=s.entries.find(e=>e.id===a.id)
    if(!e)return fail('binding-conflict')
    if(a.type==='edit'){
      if(!safeFact(a.fact,a.scope))return fail('invalid-input')
      if(e.fact===a.fact && e.scope===a.scope)return view(s)
      e.fact=a.fact;e.scope=a.scope;e.state='candidate'
    }else if(a.type==='accept'){
      if(e.state!=='candidate')return fail('binding-conflict')
      if(s.entries.filter(row=>row.state==='approved').length>=LIMIT.approved)return fail('context-limit')
      e.state='approved'
    }else{
      if(e.state!==(a.type==='reject'?'candidate':'approved'))return fail('binding-conflict')
      s.dismissed.push(sourceId(k,e.source))
      s.entries=s.entries.filter(row=>row!==e)
      s.destinations=s.destinations.filter(p=>p.id!==e.id)
    }
    return save(dir,k,s)
  }
  return {read,reference,context,memberFacts,collect,change}
}
