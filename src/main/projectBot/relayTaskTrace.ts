// Host-only ordered observations. A dispatch ID identifies an attempt; it is never worker authority.
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import type {BotWorkTask,BotWorkRole,BotWorkDiff} from '../../shared/botTaskWork.ts'
import {validWorkDiff} from './relayWorkDiff.ts'
export type Attempt=Pick<BotWorkTask,'role'|'taskId'|'dispatchId'>
export type InputVersion={version:string;deliveryId:string}
export type WorkEvent={kind:'prepare';input?:InputVersion}|{kind:'tree';tree:string}|{kind:'issue'}|{kind:'start';cwd:NonNullable<BotWorkTask['cwd']>}|
  {kind:'seal';diff:BotWorkDiff}|{kind:'deliver'|'approve';deliveryId:string;version:string}|{kind:'retire'|'decide'}
export type TraceEntry={attempt:Attempt;event:WorkEvent}
export const idOK=(x:unknown):x is string=>typeof x==='string'&&x.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(x)
const keys=(v:unknown,k:string[])=>!!v&&typeof v==='object'&&Object.keys(v).length===k.length&&k.every(n=>Object.hasOwn(v,n))
const fail=():never=>{throw Error('Invalid dispatch observation')}
export function createTaskTrace(base:string,files:readonly string[],append?:(entry:TraceEntry)=>void){
 const log:TraceEntry[]=[],rows=new Map<string,BotWorkTask>(),trees=new Set<string>()
 function apply(entry:TraceEntry,write:boolean){
  const {attempt:a,event:e}=entry
  if(!keys(entry,['attempt','event'])||!keys(a,['role','taskId','dispatchId'])||!['builder','inspector'].includes(a.role)||!idOK(a.taskId)||!idOK(a.dispatchId)||!e||typeof e!=='object')return fail()
  const old=rows.get(a.taskId)
  if(e.kind!=='prepare'&&(!old||old.dispatchId!==a.dispatchId||old.role!==a.role||old.state==='retired'))return fail()
  // Exact duplicates from the current delivery are harmless; retired attempts must be rejected even when identical.
  if(old?.dispatchId===a.dispatchId&&log.some(x=>equal(x,entry)))return false
  if(log.length>=72)return fail()
  const next:BotWorkTask=old?structuredClone(old):{...a,state:'prepared'}
  if(e.kind==='prepare'){
   if((old&&old.state!=='retired')||log.some(x=>x.attempt.dispatchId===a.dispatchId)||(!old&&rows.size>=8)||
    !keys(e,e.input?['kind','input']:['kind'])||old&&old.role!==a.role)return fail()
   if(a.role==='inspector'){
    const p=e.input;if(!keys(p,['version','deliveryId'])||![...rows.values()].some(r=>r.role==='builder'&&r.state==='approved'&&r.diff?.version===p!.version&&r.deliveryId===p!.deliveryId))return fail()
   }else if(e.input)return fail()
   for(const k of Object.keys(next))delete (next as unknown as Record<string,unknown>)[k]
   Object.assign(next,a,{state:'prepared'},e.input&&{inputVersion:e.input.version,inputDeliveryId:e.input.deliveryId})
  }else if(e.kind==='tree'){
   if(!keys(e,['kind','tree'])||a.role!=='builder'||!['prepared','issuing'].includes(next.state)||next.tree||typeof e.tree!=='string'||!/^\.worktrees\/builder-[a-f0-9]{6}$/u.test(e.tree)||e.tree.length!==25||trees.has(e.tree))return fail()
   next.tree=e.tree
  }else if(e.kind==='issue'){
   if(!keys(e,['kind'])||next.state!=='prepared')return fail();next.state='issuing'
  }else if(e.kind==='start'){
   const c=e.cwd;if(!keys(e,['kind','cwd'])||!keys(c,['kind','label'])||next.state!=='issuing'||a.role==='builder'&&!next.tree||
    !(c.kind==='tree'?a.role==='builder'&&c.label===next.tree:c.kind==='snapshot'&&typeof c.label==='string'&&c.label.length===18&&/^code-[A-Za-z0-9]{6}\/review$/u.test(c.label)))return fail()
   next.cwd={...c};next.state='started'
  }else if(e.kind==='seal'){
   if(!keys(e,['kind','diff'])||a.role!=='builder'||next.state!=='started'||next.diff||!validWorkDiff(e.diff)||e.diff.baseCommit!==base||!equal(e.diff.files.map(f=>f.name),files))return fail()
   next.diff=structuredClone(e.diff)
  }else if(e.kind==='decide'){
   if(!keys(e,['kind'])||next.state!=='delivered')return fail();next.state='deciding'
  }else if(e.kind==='deliver'||e.kind==='approve'){
   const v=a.role==='builder'?next.diff?.version:next.inputVersion
   if(!keys(e,['kind','version','deliveryId'])||!idOK(e.deliveryId)||!v||e.version!==v||
    (e.kind==='deliver'?next.state!=='started':!['deciding','delivered'].includes(next.state)||next.deliveryId!==e.deliveryId))return fail()
   next.deliveryId=e.deliveryId;next.state=e.kind==='deliver'?'delivered':'approved'
  }else if(e.kind==='retire'){if(!keys(e,['kind'])||next.state==='approved')return fail();next.state='retired'}
  else return fail()
  const copy=structuredClone(entry);if(write)append?.(copy)
  log.push(copy);if(e.kind==='tree')trees.add(e.tree);rows.set(a.taskId,next);return true
 }
 return {
  prepare(role:BotWorkRole,taskId:string,input?:InputVersion){const a={role,taskId,dispatchId:randomUUID()};apply({attempt:a,event:{kind:'prepare',...input?{input}:{}}},true);return a},
  emit:(attempt:Attempt,event:WorkEvent)=>apply({attempt,event},true),restore:(e:TraceEntry)=>{if(!apply(e,false))fail()},
  view:()=>structuredClone([...rows.values()]),current:(a:Attempt)=>{const s=rows.get(a.taskId);return !!s&&s.role===a.role&&s.dispatchId===a.dispatchId&&s.state!=='retired'}
 }
}
