import { CloudError } from '../../shared/cloudExecution.ts'
import type { ManualTestInput, ManualTestReply } from '../../shared/manualCloudTests.ts'
import type { ManualTestRuns, TestOrigin } from './manualTests.ts'
type Owner={root:string;ownerKey:string}
interface Deps {
 resolve:()=>Owner
 active:(src:TestOrigin,version:number)=>Promise<boolean>
 runs:()=>ManualTestRuns
}
/** IPC guard authenticates the workbench. Owner resolution, step/version checks and private
 * grants are still required; neither a renderer nor a remote node selects a source path. */
export async function testCardRoute(input:ManualTestInput,deps:Deps):Promise<ManualTestReply>{
 try{
  if(!input||![input.planId,input.stepId].every(s=>typeof s==='string'&&/^[\w:.-]{1,160}$/.test(s)))throw new CloudError('policy')
  const owner=deps.resolve(),src={...owner,planId:input.planId,stepId:input.stepId}
  // ac-N session IDs are recycled on restart. Only a durable canvas node can own a test.
  if(!/^node:[\w-]{1,160}$/.test(owner.ownerKey))throw new CloudError('policy')
  const runs=deps.runs()
  if(input.action==='list'){
   const recorded=runs.list(src)
   // Revoking/moving an approval must not hide previously recorded evidence.
   let profiles:ReturnType<ManualTestRuns['profiles']>=[]
   try{profiles=runs.profiles(src)}catch{ /* preview still fails closed */ }
   return {ok:true,action:'list',profiles,runs:recorded}
  }
  if(input.action==='preview'||input.action==='submit'){
   const trusted=async()=>{
    const now=deps.resolve()
    return now.ownerKey===owner.ownerKey&&now.root===owner.root&&await deps.active(src,input.expectedVersion)
   }
   if(!Number.isSafeInteger(input.expectedVersion)||!await trusted())throw new CloudError('policy')
   if(input.action==='preview')return {ok:true,action:'preview',preview:runs.preview(src,input.preset)}
   return {ok:true,action:'submit',run:await runs.submit(src,input.id,trusted)}
  }
  if(input.action!=='status'&&input.action!=='cancel')throw new CloudError('protocol')
  return {ok:true,action:input.action,run:await runs[input.action](src,input.id)}
 }catch(e){return {ok:false,error:e instanceof CloudError?e.code:'policy'}}
}
