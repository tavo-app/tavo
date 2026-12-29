// Read-only request lifecycle. Knows neither how to run a worker nor how to issue a grant.
import {isDeepStrictEqual} from 'node:util'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotRelayClaudePreflight as View} from '../../shared/botRelayProposal.ts'
import type {AgentRole} from '../../shared/types.ts'
import {fail} from './ownedFiles.ts'

type Context={revision:string;project:string;roles:readonly AgentRole[]}
type Ports<W>={owner(id:number):W|null;context(key:BotConversationKey):Context|null;
  inspect(revision:string,roles:readonly AgentRole[],signal:AbortSignal):Promise<View>}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function display(v:View,rev:string):View {
  if(!v||v.revision!==rev||v.dispatch!=='blocked'||v.billing!=='unverified'||
     !['identified','signed-out','unknown','changed'].includes(v.account)||
     !['reported-first-party','overridden','unknown'].includes(v.service)||
     !['unverified','role-mismatch'].includes(v.builder)||!['unverified','role-mismatch'].includes(v.inspector))return fail('binding-conflict')
  // Fresh object, only fixed enums + the already-reviewed revision. Never spread upstream data.
  return {revision:rev,dispatch:'blocked',account:v.account,service:v.service,billing:'unverified',builder:v.builder,inspector:v.inspector}
}

export function createRelayPreflightRequests<W extends {id:number}>(o:Ports<W>){
  type Pending={owner:W;key:BotConversationKey;ctx:Context;ac:AbortController;result:Promise<View>}
  const jobs=new Map<number,Pending>()
  async function run(w:W,rawKey:BotConversationKey,rev:string):Promise<View>{
    if(!w||!Number.isSafeInteger(w.id)||w.id<1||o.owner(w.id)!==w||typeof rev!=='string'||!uuid.test(rev))return fail('binding-conflict')
    // Accept exactly scoped IDs. Never a command, path, service URL, role, or account picked by the renderer.
    if(!rawKey||Object.keys(rawKey).length!==3||typeof rawKey.projectId!=='string'||!/^[\w-]{1,80}$/.test(rawKey.projectId)||
       typeof rawKey.botId!=='string'||!uuid.test(rawKey.botId)||typeof rawKey.conversationId!=='string'||!uuid.test(rawKey.conversationId))return fail('invalid-input')
    const key={...rawKey},ctx=structuredClone(o.context(key))
    if(ctx?.revision!==rev)return fail('binding-conflict')
    const old=jobs.get(w.id)
    if(old){if(old.ac.signal.aborted||old.owner!==w||!isDeepStrictEqual(old.key,key)||!isDeepStrictEqual(old.ctx,ctx))return fail('binding-conflict');return old.result}
    if(jobs.size>=4)return fail('engine-unavailable')
    const ac=new AbortController(),ownerId=w.id
    const current=()=>!ac.signal.aborted&&o.owner(ownerId)===w&&isDeepStrictEqual(ctx,o.context(key))
    const result=Promise.resolve().then(async()=>{
      if(!current())return fail('binding-conflict')
      const v=await o.inspect(rev,structuredClone(ctx.roles),ac.signal)
      if(!current())return fail('binding-conflict')
      return display(v,rev)
    }).finally(()=>{if(jobs.get(ownerId)?.ac===ac)jobs.delete(ownerId)})
    jobs.set(ownerId,{owner:w,key,ctx,ac,result})
    return result
  }
  return {run,revoke(id?:number){for(const [n,job] of jobs)if(id===undefined||id===n)job.ac.abort()}}
}
