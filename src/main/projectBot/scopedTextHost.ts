// User settings and one-turn gestures are distinct. Neither is accepted over the coordinator model port.
import {createHash} from 'node:crypto'
import {planUuid,type PlanRole,type ScopeReviewReason} from '../../shared/botCoordinatorPlan.ts'
import {isScopePin,type BotDirectTarget,type BotScopeView,type BotScopeDraft} from '../../shared/botTextScope.ts'
import type {BotConversationKey as K,BotConversationParams as Params} from '../../shared/botConversation.ts'
import {type ScopeBinding,type ScopedTextRequest} from './scopedTextAllowance.ts'
import {createTextScopeLedger,type TextScopeIdentity,type TextScopeReservation} from './scopedTextLedger.ts'
import {modelParams} from './modelParams.ts'
import {BotStoreError,fail} from './ownedFiles.ts'
type Billing=BotScopeView['billing']
export type ScopeSnapshot={binding:ScopeBinding|null;view:BotScopeView}
type Ports={
 ledger:ReturnType<typeof createTextScopeLedger>;
 policy(k:K):{engine:string;roles:PlanRole[];stamp:string;physical:string};
 target(engine:string,params:Params):Promise<{id:string;model:string;billing:Billing}>;
}
const base=(k:K)=>{
 if(!k||!planUuid(k.conversationId)||Object.keys(k).some(f=>!['projectId','botId','conversationId'].includes(f)))return fail('invalid-input')
 return {projectId:k.projectId,botId:k.botId}
}
const hash=(b:ScopeBinding,revision?:string|null)=>createHash('sha256').update(JSON.stringify([b.projectId,b.botId,b.projectStamp,b.rosterStamp,b.engine,b.accountTarget,b.model,b.effort??null,revision??null])).digest('hex')
export const directRefusal=(reason:ScopeReviewReason):never=>fail(reason==='billing'?'text-scope-billing':reason==='budget'?'text-scope-budget':reason==='roles'?'text-scope-roles':'binding-conflict')
export function createScopedTextHost(d:Ports){
 const revision=(k:K)=>d.ledger.read(base(k))?.revision??null
 async function capture(k:K,raw:Params|undefined):Promise<ScopeSnapshot>{
  const params=modelParams(raw),key=base(k)
  let binding:ScopeBinding|null=null,available:PlanRole[]=[],billing:Billing='unverified'
  try{
   const p=d.policy(k),r=await d.target(p.engine,params),n=d.policy(k)
   if(p.engine!==n.engine||p.physical!==n.physical||p.stamp!==n.stamp)fail('binding-conflict')
   available=n.roles;billing=r.billing
   binding={...key,projectStamp:n.physical,rosterStamp:n.stamp,engine:n.engine,accountTarget:r.id,model:r.model,...(params.effort?{effort:params.effort}:{})}
  }catch(e){
   // Still allow viewing/revoking the existing rule after logout or an unsupported-engine change.
   if(!(e instanceof BotStoreError)||!['engine-unavailable','engine-login','engine-changed','text-worker-unsupported','invalid-model','binding-conflict'].includes(e.code))throw e
  }
  const r=d.ledger.read(key),rev=r?.revision??null
  return {binding,view:{revision:rev,pin:binding?hash(binding,rev):null,enabled:r?.enabled??false,
   matches:!!binding&&!!r?.enabled&&hash(binding)===hash(r.binding),available,allows:r?.allows??[],perTask:r?.perTask??1,
   total:r?.total??0,remaining:r?.remaining??0,brandWriter:r?.brandWriter??false,billing,
   model:binding?.model??params.model??'',...(params.effort?{effort:params.effort}:{})}}
 }
 async function save(k:K,raw:Params|undefined,expected:string|null,pin:string|null,draft:BotScopeDraft|null,ownerAlive:()=>boolean){
  const key=base(k);if(expected!==null&&!planUuid(expected))return fail('invalid-input')
  if(draft===null){
   const old=d.ledger.read(key)
   if(!ownerAlive()||(old?.revision??null)!==expected)return fail('binding-conflict')
   if(old)d.ledger.configure(key,expected,old.binding,null)
  }else{
   const s=await capture(k,raw)
   if(!ownerAlive()||!s.binding||!isScopePin(pin)||pin!==s.view.pin||expected!==s.view.revision)return fail('binding-conflict')
   if(s.view.billing!=='covered')return fail('text-scope-billing')
   if(!draft||!Array.isArray(draft.allows)||draft.allows.some(r=>!s.view.available.includes(r))||(draft.brandWriter&&!draft.allows.includes('writer')))return fail('text-scope-roles')
   d.ledger.configure(key,expected,s.binding,draft)
  }
  return (await capture(k,raw)).view
 }
 function take(k:K,identity:TextScopeIdentity,s:ScopeSnapshot|null,initialRev:string|null,roles:PlanRole[],target:string,model:string,direct?:BotDirectTarget):TextScopeReservation{
  const key=base(k),binding=s?.binding,v=s?.view
  if(!v||!binding||binding.accountTarget!==target||binding.model!==model||initialRev!==v.revision||revision(k)!==initialRev)return {kind:'review',reason:'binding'}
  const req:ScopedTextRequest={binding,available:v.available,roles,capability:'text-only',billing:v.billing}
  if(direct&&(!v.available.includes(direct.role)||v.pin!==direct.pin||roles.length!==1||roles[0]!==direct.role))return {kind:'review',reason:'binding'}
  const checkNow=()=>{
   const p=d.policy(k)
   if(p.stamp!==binding.rosterStamp||p.physical!==binding.projectStamp||p.engine!==binding.engine||revision(k)!==initialRev)return fail('binding-conflict')
  }
  try{checkNow()}catch{return {kind:'review',reason:'binding'}}
  if(v.enabled&&!v.matches)return {kind:'review',reason:'binding'}
  if(v.billing!=='covered')return {kind:'review',reason:'billing'}
  if(v.enabled&&v.revision){
   const result=d.ledger.reserve(key,identity,req,v.revision)
   if(result.kind!=='reserved')return result
   const l=result.lease
   return {kind:'reserved',lease:{check(){checkNow();l.check()},submit(i){checkNow();l.submit(i)},close:()=>l.close()}}
  }
  if(!direct)return {kind:'review',reason:'no-allowance'}
  // The fresh source is durably archived before launching. No saved standing grant is
  // created. Replays, restores and browser reads never enter this branch.
  let closed=false,spent=false
  return {kind:'reserved',lease:{check(){checkNow();if(closed)fail('binding-conflict')},submit(i){
   checkNow();if(closed||spent||i!==0)fail('binding-conflict');spent=true
  },close(){closed=true}}}
 }
 return {revision,capture,save,take}
}
