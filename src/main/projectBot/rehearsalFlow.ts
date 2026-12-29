// Pure reducer for a rehearsal, not a scheduling port. Replay produces inert labels and digests;
// no adapter, credentials, worker, budget, filesystem, PTY or network operation is reachable.
import {createHash} from 'node:crypto'
import {
  BOT_REHEARSAL_LIMITS as limit, type BotRehearsalEvent, type BotRehearsalRound,
  type BotRehearsalPin, type BotRehearsalStatus, type BotRehearsalTask
} from '../../shared/botRehearsal.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'

export const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s)
export const roleId=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/.test(s)
export const digestOk=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
export const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
export function fields(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  return !!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&
    Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
}
export const shortText=(v:unknown,n:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=n&&
  !/[\p{Cc}\p{Cs}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u.test(v)

export function parseRehearsalTasks(raw:unknown):BotRehearsalTask[]|null {
  if(!Array.isArray(raw)||!raw.length||raw.length>limit.steps)return null
  const tasks:BotRehearsalTask[]=[],byId=new Map<string,BotRehearsalTask>()
  for(const r of raw){
    if(!fields(r,['id','title','roleId','requires'])||!uuid(r.id)||byId.has(r.id)||
      !shortText(r.title,limit.title)||!roleId(r.roleId)||!Array.isArray(r.requires)||r.requires.length>=limit.steps||
      !r.requires.every(uuid)||new Set(r.requires).size!==r.requires.length)return null
    const task={id:r.id,title:r.title.trim(),roleId:r.roleId,requires:[...r.requires]}
    byId.set(task.id,task);tasks.push(task)
  }
  const visited=new Set<string>(),active=new Set<string>()
  function visit(id:string):boolean {
    if(visited.has(id))return true
    const t=byId.get(id)
    if(active.has(id)||!t)return false
    active.add(id)
    if(!t.requires.every(visit))return false
    active.delete(id);visited.add(id);return true
  }
  return tasks.every(t=>visit(t.id))?tasks:null
}
export function parseRehearsalEvent(raw:unknown):BotRehearsalEvent|null{
  if(fields(raw,['type'])&&(raw.type==='approve'||raw.type==='advance'||raw.type==='close'))return {type:raw.type}
  const attempt=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=limit.attempts
  if(fields(raw,['type','taskId','attempt'])&&(raw.type==='offer'||raw.type==='retry')&&uuid(raw.taskId)&&attempt(raw.attempt))
    return {type:raw.type,taskId:raw.taskId,attempt:raw.attempt}
  if(fields(raw,['type','taskId','attempt','digest'])&&(raw.type==='accept'||raw.type==='return')&&uuid(raw.taskId)&&attempt(raw.attempt)&&digestOk(raw.digest))
    return {type:raw.type,taskId:raw.taskId,attempt:raw.attempt,digest:raw.digest}
  return null
}

export type StoredRound = {id:string;createdAt:number;tasks:BotRehearsalTask[];events:BotRehearsalEvent[]}
type Row = BotRehearsalTask & {attempt:number;state:'idle'|'running'|'review'|'accepted'|'returned';inputs:BotRehearsalPin[];output?:string;returned:BotRehearsalPin[]}

// Inputs are recalculated from the SAME approved immutable ancestry at the time of each
// archived advance. Old approvals are never rebound to a new attempt or a different project.
export function replayRehearsal(k:BotConversationKey,r:StoredRound):BotRehearsalRound|null {
  const rows:Row[]=r.tasks.map(t=>({...t,attempt:0,state:'idle',inputs:[],returned:[]}))
  const byId=new Map(rows.map(t=>[t.id,t]))
  const complete=()=>rows.every(t=>t.state==='accepted')
  const ready=(t:Row)=>t.state==='idle'&&t.attempt<limit.attempts&&t.requires.every(id=>byId.get(id)?.state==='accepted')
  const blocked=(t:Row):boolean=>t.requires.some(id=>{const p=byId.get(id)!;return p.state==='returned'||blocked(p)})
  const slots=()=>limit.parallel-rows.filter(t=>t.state==='running').length
  const pin=(t:Row):BotRehearsalPin=>({taskId:t.id,attempt:t.attempt,digest:t.output!})
  let approved=false,closed=false
  for(const e of r.events){
    if(closed||complete())return null
    if(!approved){
      if(e.type!=='approve')return null
      approved=true;continue
    }
    switch(e.type){
      case 'approve': return null
      case 'close': closed=true;break
      case 'advance': {
        const next=rows.filter(ready).slice(0,slots())
        if(!next.length)return null
        for(const t of next){
          t.inputs=t.requires.map(id=>pin(byId.get(id)!))
          t.attempt++;t.state='running'
        }
        break
      }
      case 'offer': case 'retry': case 'accept': case 'return': {
        const t=byId.get(e.taskId)
        if(!t||t.attempt!==e.attempt)return null
        if(e.type==='offer'){
          if(t.state!=='running')return null
          t.output=hash(['bot-rehearsal/mock-artifact.v1',k.projectId,k.botId,k.conversationId,r.id,
            t.id,t.roleId,t.attempt,t.title,t.inputs])
          t.state='review'
        }else if(e.type==='retry'){
          if(t.state!=='returned'||t.attempt>=limit.attempts)return null
          t.state='idle';t.inputs=[];delete t.output
        }else if(e.type==='accept'||e.type==='return'){
          if(t.state!=='review'||t.output!==e.digest)return null
          if(e.type==='accept')t.state='accepted'
          else {t.state='returned';t.returned.push(pin(t))}
        }
        break
      }
    }
  }
  function status(t:Row):BotRehearsalStatus{
    if(t.state==='accepted'||t.state==='returned')return t.state
    if(closed)return 'stopped'
    if(!approved)return 'planned'
    if(t.state!=='idle')return t.state
    return ready(t)?'ready':blocked(t)?'blocked':'waiting'
  }
  return {id:r.id,createdAt:r.createdAt,phase:closed?'closed':!approved?'draft':complete()?'completed':'approved',
    steps:rows.map(({state:_,...rest},i)=>({...rest,status:status(rows[i])})),
    canAdvance:approved&&!closed&&slots()>0&&rows.some(ready)}
}
