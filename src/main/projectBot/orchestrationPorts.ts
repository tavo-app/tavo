/** Main-process only. Entry in this registry is a capability, not a model ID or a grant.
 * No registration IPC, model-selected address, unapproved transport fallback, or background retries. */
import {coordinatorFinal,visibleCoordinatorText,type CoordinatorAnswer,type PlanRecord,type PlanRole} from '../../shared/botCoordinatorPlan.ts'
import type {BotConversationKey,BotConversationParams,BotConversationUsage} from '../../shared/botConversation.ts'
import {workText} from '../../shared/botTextWork.ts'
import {validDirectedIssue,type DirectedIssue} from '../../shared/botDirectedRepair.ts'
import type {MemberDelivery,MemberPacket} from '../../shared/botMemberConversation.ts'
import {measuredUsage} from './conversationUsage.ts'
import {fail} from './ownedFiles.ts'

export type Capability='text.deliver.v1'|'text.review.v1'
export const capabilityFor=(role:PlanRole):Capability=>role==='inspector'?'text.review.v1':'text.deliver.v1'
export type Work={role:PlanRole;system:string;packet:MemberPacket}
export type End={kind:'delivery';text:string}|{kind:'review';verdict:'pass'|'return';text:string;issue?:DirectedIssue}
type Measured={usage?:BotConversationUsage;costUsd?:number}
type Context={owner:number;key:BotConversationKey;target:string;params:BotConversationParams;signal:AbortSignal;
 coveredOnly?:true;beforeSubmit():void;reportUsage?(usage:BotConversationUsage):void}
export type WorkerInvocation=Context & {onText?:(text:string)=>void} & {key:BotConversationKey & {source:string;rev:string;index:number;run:string};params:PlanRecord['params']}
type RuntimeScope={senderId:number;projectId:string;target:string;params:BotConversationParams;dispatchRunId?:string;
 coveredOnly?:true;authorizeLaunch():void;reportUsage?:(u:BotConversationUsage)=>void}
export interface TextRuntimePort {
 target(engine:string,p:BotConversationParams):Promise<string>
 run(engine:string,prompt:string,system:string,signal:AbortSignal,partial:(text:string)=>void,scope:RuntimeScope):Promise<{text:string}&Measured>
}
export interface CoordinatorPortV1 {
 readonly version:1;readonly engineId:string
 preflight(params:BotConversationParams):Promise<string>
 decide(input:{prompt:string;system:string;allowed:readonly PlanRole[];readbackOnly?:boolean},ctx:Context,partial:(text:string)=>void):Promise<{answer:CoordinatorAnswer}&Measured>
}
export interface WorkerPortV1 {
 readonly version:1;readonly engineId:string;readonly capabilities:readonly Capability[]
 /** Optional only for a transport that holds the actual outbound recipient fixed through runOnce.
  * Mutable CLI login/preflight/model names do NOT implement this port. */
 fixedRecipient?(ctx:WorkerInvocation):import('./projectMemory.ts').FixedMemoryRecipient|null
 preflight(params:PlanRecord['params'],needs:Capability):Promise<string>
 runOnce(work:Work,ctx:WorkerInvocation):Promise<End>
}
function byId<P extends {version:1;engineId:string}>(list:readonly P[]){
 const map=new Map<string,P>()
 for(const p of list){
  if(p.version!==1||!p.engineId.trim()||map.has(p.engineId))throw Error('Invalid or duplicate orchestration port')
  map.set(p.engineId,p)
 }
 return map
}
export function createOrchestrationRegistry(c:readonly CoordinatorPortV1[],w:readonly WorkerPortV1[]){
 const coordinators=byId(c),workers=byId(w)
 return {coordinator:(id:string)=>coordinators.get(id),worker:(id:string,role:PlanRole)=>{
  const p=workers.get(id);if(!p||!p.capabilities.includes(capabilityFor(role)))return fail('text-worker-unsupported')
  return p
 }}
}
export type OrchestrationRegistry=ReturnType<typeof createOrchestrationRegistry>
const transport=(ctx:Context,run?:string):RuntimeScope=>({senderId:ctx.owner,projectId:ctx.key.projectId,target:ctx.target,params:ctx.params,
 ...(ctx.coveredOnly?{coveredOnly:true as const}:{}),...(run?{dispatchRunId:run}:{}),authorizeLaunch:ctx.beforeSubmit,reportUsage:ctx.reportUsage})
export function textCoordinator(engineId:string,rt:TextRuntimePort):CoordinatorPortV1{
 return {version:1,engineId,preflight:p=>rt.target(engineId,p),async decide(input,ctx,partial){
  const r=await rt.run(engineId,input.prompt,input.system,ctx.signal,s=>partial(visibleCoordinatorText(s)),transport(ctx))
  // Preserve metering on an invalid answer, without accepting its contents.
  const usage=measuredUsage(r.usage,r.costUsd);if(usage)ctx.reportUsage?.(usage)
  if(typeof r.text!=='string'||!r.text.trim()||r.text.length>131072||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(r.text))throw Error('invalid coordinator reply')
  let answer:CoordinatorAnswer
  try{answer=coordinatorFinal(r.text,input.allowed)}catch(e){
   if(!input.readbackOnly||(e as {code?:string})?.code!=='plan-invalid')throw e
   answer={reply:'',progress:[]}
  }
  return {answer,usage:r.usage,costUsd:r.costUsd}
 }}
}
/** Also used by protocol conformance fixtures. Never accept a review masquerading as a delivery. */
export function decodeWorkerEnd(role:PlanRole,raw:string,deliveries?:readonly MemberDelivery[]):End{
 if(!workText(raw))throw Error('invalid delivery')
 if(role!=='inspector')return {kind:'delivery',text:raw}
 const v:unknown=JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i,'$1'))
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['verdict','review','issue'].includes(k))||!('verdict' in v)||!('review' in v)
   ||(v.verdict!=='pass'&&v.verdict!=='return')||!workText(v.review))throw Error('invalid review')
 if('issue' in v){
  const issue=v.issue
  if(v.verdict!=='return'||!validDirectedIssue(issue)||!deliveries?.some(d=>d.index===issue.target&&d.role!=='inspector'&&d.criterion===issue.criterion))throw Error('invalid directed review')
  return {kind:'review',text:v.review,verdict:v.verdict,issue}
 }
 return {kind:'review',text:v.review,verdict:v.verdict}
}
export function textWorker(engineId:string,rt:TextRuntimePort):WorkerPortV1{
 return {version:1,engineId,capabilities:['text.deliver.v1','text.review.v1'],preflight:p=>rt.target(engineId,p),
 async runOnce(work,ctx){
  const r=await rt.run(engineId,JSON.stringify(work.packet),work.system,ctx.signal,ctx.onText??(()=>{}),transport(ctx,ctx.key.run))
  return decodeWorkerEnd(work.role,r.text,work.packet.deliveries)
 }}
}
