// Main-process composition for the SINGLE-FILE / SINGLE-REPLACEMENT contract, not a free-form
// developer, shell, test runner or generic network proxy. Native callers must supply a selected
// stable binding, boot-verified binary, exact snapshot IDs and a separately authenticated
// FEES + DESTINATION issuer. The shipped process has no live issuer; do not plug in a raw fetch,
// the default logged-in CLI, a rate estimate, or a boolean reporting subscription status.
import path from 'node:path'
import {createLeaseWorkProbe} from './relayWorkProbe.ts'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {AgentRole} from '../../shared/types.ts'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotRelayProposal} from '../../shared/botRelayProposal.ts'
import {DEFAULT_MEMBER_BUDGET_USD} from '../../shared/teamMemberEstimate.ts'
import {FILL_TASK_COST,type AdmitTask} from '../wiki/indexJob.ts'
import {narrowRelayRoles,type RelayBindingRecord} from './relayBindingStore.ts'
import {relayBoundProfileProof} from './relayBindingService.ts'
import {RELAY_CLAUDE_TEXT} from './relayArtifacts.ts'
import {expandReviewedCode} from './relayCodeTransport.ts'
import {pinCodeScratch} from './relayCodeScratch.ts'
import {createRelayCodeTree,isRelayCodeTree,type RelayCodeBase,type RelayCodeTree} from './relayCodeTree.ts'
import {createRelayProcessLease,type RelayProcessLeaseOptions} from './relayProcessLease.ts'
import {ownsRelayCodeRun,type RelayClaudeDelivery,type RelayStartGrant} from './relayStartApproval.ts'
import {relayStartPolicyHash} from './relayStartApprovalPolicy.ts'
import {withRelayDeadline} from './relayDeadline.ts'
import {authenticRelayClaudeBinary,runRestrictedClaudeProcess,type RelayClaudeBinary} from './relayClaudeProcess.ts'
import {openRelayClaudeChannel,exactRelayClaudeModel,relayDigest,validRelayClaudePermit,type RelayClaudeBilling,type RelayProtocolAccounting,type RelayClaudePermit} from './relayClaudeChannel.ts'
export {pinRelayClaudeBinary} from './relayClaudeProcess.ts'
import type {RelaySessionLease} from './relayExecution.ts'
type Role='builder'|'inspector'
type Context={binding:RelayBindingRecord|null;roles:readonly AgentRole[];projectStamp:string}
interface Authority {
 readonly id:string;readonly billing:RelayClaudeBilling;readonly limits:Readonly<Record<Role,number>> // integer micro-USD
 /** No backend may ever execute more than two Messages exchanges in total per role. A production
  * implementation must atomically verify and reserve its cap across those exchanges, bound to
  * this run, revision, selected account and role, with no retry/fallback/secondary charges.
  * Merely possessing a verified account/binding or filling fields below cannot create an issuer. */
 reserve(input:{key:BotConversationKey;proposal:BotRelayProposal;bindingId:string;accountId:string;accountScope:string;runId:string;role:Role;model:string;limitMicros:number},
   signal:AbortSignal):Promise<RelayClaudePermit|null>
}
type Scope={key:BotConversationKey;proposal:BotRelayProposal;plan:RelayCodeBase;binary:RelayClaudeBinary;authority:Authority}
const fail=():never=>{throw Error('Restricted Claude relay unavailable')}
export function narrowRelayClaudeModel(card:AgentRole){
 const model=card.model?.claude,effort=card.effort?.claude??null
 return exactRelayClaudeModel(model)&&(effort===null||['low','medium','high','max'].includes(effort))?{model,effort}:null
}
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&Buffer.byteLength(v)<=max&&
 Buffer.from(v).toString('utf8')===v&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
export function parseRelayClaudeReply(role:Role,s:string):{text:string;declined?:true;patch?:{before:string;after:string}}{
 if(!text(s,20*1024))return fail()
 const v=JSON.parse(s)
 if(!v||!text(v.summary,1600)||!v.summary||v.summary.trim()!==v.summary||v.summary.length>400||v.summary.split('\n').length>3)return fail()
 if(role==='inspector'&&Object.keys(v).length===2){
   if(v.verdict==='pass')return {text:v.summary}
   if(v.verdict==='fail')return {text:v.summary,declined:true}
 }
 if(role!=='builder'||Object.keys(v).length!==3||!text(v.before,RELAY_CLAUDE_TEXT.bytes)||!v.before||!text(v.after,RELAY_CLAUDE_TEXT.bytes)||v.before===v.after)return fail()
 return {text:v.summary,patch:{before:v.before,after:v.after}}
}
export function relayClaudeApprovalTerms(o:Scope&{context:Context|null}){
 const {key,proposal,plan,binary,context:c,authority:a}=o,r=c?.binding
 if(!r||r.stale||r.projectId!==key.projectId||r.botId!==key.botId||r.conversationId!==key.conversationId||!proposal.confirmed||
   r.revision!==proposal.revision||r.projectStamp!==c!.projectStamp||r.roleStamp!==narrowRelayRoles(c!.roles)||!relayDigest(r.proof)||
   !authenticRelayClaudeBinary(binary)||!a||!relayDigest(a.id)||typeof a.reserve!=='function'||a.billing!=='offline-protocol'||
   plan.files.length!==1||r.limits.handoff!=='accepted-builder-delivery-to-inspector-only'||r.limits.externalTools!=='none'||
   typeof proposal.details.budgetUsd!=='number'||!Number.isFinite(proposal.details.budgetUsd)||proposal.details.budgetUsd<0)return null
 const codeDelivery:RelayClaudeDelivery={protocol:'claude-single-edit-v1',baseCommit:plan.baseCommit,files:[...plan.files],claude:binary.path,bindingId:r.id,authorityId:a.id,billing:a.billing}
 const workers=[]
 for(const role of ['builder','inspector'] as const){
   const card=c!.roles.find(r=>r.id===role)!,params=narrowRelayClaudeModel(card),u=a.limits?.[role],limit=card.budgetUsd??DEFAULT_MEMBER_BUDGET_USD
   if(!params||!Number.isSafeInteger(u)||u<0||u!==0||!Number.isFinite(limit)||limit<0||u>limit*1e6)return null
   const effective={runtime:'claude-single-edit-v1:'+binary.stamp,cli:'claude',...params,contract:card.contract,sandbox:'darwin-read-one-no-forks-no-writes',
     workspace:JSON.stringify([role,plan.projectIdentity,plan.baseCommit,plan.files]),network:'one-loopback:'+a.billing+':'+a.id,
     mayRead:true,mayWrite:role==='builder',mayExec:false,mayDelegate:false,tools:role==='builder'?['Read','native-exact-replacement']:['Read'],mcp:[],skills:[]}
   workers.push({role,cli:'claude',model:params.model,policyHash:relayStartPolicyHash(card,effective),limitUsd:u/1e6})
 }
 if(a.limits.builder+a.limits.inspector>Math.round(proposal.details.budgetUsd*1e6))return null
 return {codeDelivery,accountScope:r.proof,workers}
}
type Ports=Scope&Pick<RelayProcessLeaseOptions,'parent'|'runId'|'review'|'post'>&{grant:RelayStartGrant;scratchRoot:string;admitTask:AdmitTask;
 current():Context|null;inspectBinding(id:string,signal:AbortSignal):Promise<string|null>;onSpawn?(role:Role,pid:number):void;
 // Native diagnostics only; no registrar on IPC or in the paid-usage ledger. No prompts, identity or content.
 onProtocolReceipt?(role:Role,usage:RelayProtocolAccounting):void;onBuilderTree?(tree:RelayCodeTree):void}
export function createRelayClaudeCodeLease(o:Ports):RelaySessionLease{
 const {key,proposal,grant,plan,binary,parent,runId,authority:a}=o
 const scope={key,proposal,plan,binary,authority:a},pinned=relayClaudeApprovalTerms({...scope,context:o.current()})??fail()
 const f=grant.facts
 if(!pinned||!ownsRelayCodeRun(grant,runId,parent.parentId)||!isDeepStrictEqual(f.key,key)||!isDeepStrictEqual(f.proposal,proposal)||
  f.projectRoot!==plan.projectRoot||pinned.accountScope!==f.accountScope||!isDeepStrictEqual(f.codeDelivery,pinned.codeDelivery)||
  pinned.workers.some((w,i)=>!isDeepStrictEqual(w,((r)=>({role:r.role,cli:r.cli,model:r.model,policyHash:r.policyHash,limitUsd:r.limitUsd}))(f.workers[i]))))return fail()
 let invalid=false,tree:RelayCodeTree|undefined
 const live=()=>{try{if(!invalid&&ownsRelayCodeRun(grant,runId,parent.parentId)&&isDeepStrictEqual(pinned,relayClaudeApprovalTerms({...scope,context:o.current()})))return true}catch{}
  invalid=true;return false}
 const native=async(signal:AbortSignal)=>{
   if(!live()||signal.aborted)return false
   const rec=o.current()?.binding;if(!rec||rec.id!==pinned.codeDelivery.bindingId)return false
   const proof=await withRelayDeadline(signal,10_000,s=>o.inspectBinding(rec.accountId,s))
   if(!relayDigest(proof)||!live()||signal.aborted||relayBoundProfileProof(key,proposal.revision,rec.accountId,proof)!==f.accountScope){invalid=true;return false}
   return true
 }
 const scratch=pinCodeScratch(o.scratchRoot,plan.projectRoot),name=plan.files[0]
 const work=createLeaseWorkProbe(plan,o.scratchRoot)
 const lease=createRelayProcessLease({currentAttempt:work.valid,beforeDecision:work.deciding,...o,limitUsd:{builder:pinned.workers[0].limitUsd,inspector:pinned.workers[1].limitUsd},admit:live,
   artifactHandoff:{names:plan.files,async capture(cmd,s){
     if(cmd.role!=='builder'||!tree||!live()||s.aborted)return fail()
     return work.capture(cmd,tree)
   }},
   perform(cmd,owner){
     const role=cmd.role,i=role==='builder'?0:1,worker=pinned.workers[i]
     if(!live()||owner.aborted||cmd.revision!==proposal.revision||cmd.scope.runId!==runId||cmd.scope.parentId!==parent.parentId||
       cmd.scope.projectId!==key.projectId||cmd.scope.botId!==key.botId||cmd.batchId!==runId||role==='builder'&&cmd.delivery!==undefined)return Promise.reject(Error('Inactive worker'))
     const files=role==='inspector'?expandReviewedCode(cmd,plan.files):undefined
     return o.admitTask({id:'project-bot-claude:'+randomUUID(),name:f.workers[i].label,cost:FILL_TASK_COST,interactive:true,signal:owner,start:async task=>{
       const signal=AbortSignal.any([owner,task])
       async function run(){
        if(!await native(signal))return fail()
        const c=o.current(),r=c?.binding,card=c?.roles.find(v=>v.id===role)
        if(!r||!card||!live())return fail()
        const limitMicros=Math.round(worker.limitUsd*1e6)
        work.issue(cmd) // reservation may already be an external effect: unknown after interruption, never retry from a receipt
        const permit=await withRelayDeadline(signal,10_000,async s=>{
         const v=await a.reserve({key,proposal,bindingId:r.id,accountId:r.accountId,accountScope:f.accountScope,runId,role,model:worker.model,limitMicros},s)
         if(s.aborted||!live()){v?.close();return fail()}return v
        })
        if(!permit)return fail()
        let channel:Awaited<ReturnType<typeof openRelayClaudeChannel>>|undefined,job:ReturnType<typeof scratch.create>|undefined
        try{
         if(!validRelayClaudePermit(permit)||permit.accountScope!==f.accountScope||permit.authorityId!==pinned.codeDelivery.authorityId||
           permit.billing!==pinned.codeDelivery.billing||permit.limitMicros!==limitMicros||permit.model!==worker.model||!live()||signal.aborted)return fail()
         job=scratch.create();const home=job.createClaudeHome()
         let approved:readonly {name:string;bytes:Buffer}[]
         if(files)approved=files
         else{
          if(tree)return fail()
          tree=await createRelayCodeTree(plan,{live:()=>live()&&!owner.aborted})
          if(!isRelayCodeTree(plan,tree)||!await tree.claimBuilderStart()||signal.aborted)return fail()
          work.tree(cmd,tree);o.onBuilderTree?.(tree);approved=[{name,bytes:await tree.readTextBase(signal)}]
         }
         const cwd=job.writeSnapshot(approved),expectedRead=approved[0].bytes.toString('utf8')
         if(!Buffer.from(expectedRead).equals(approved[0].bytes))return fail()
         const prompt=JSON.stringify({role,contract:card.contract,scope:proposal.details.scope,deliverable:proposal.details.deliverable,
          acceptance:proposal.details.acceptance,file:name,...(files?{reviewedSummary:cmd.delivery!.text}:{}),
          format:role==='builder'?{summary:'≤400 characters, no unsupported claims',before:'exact unique source text',after:'replacement text'}:
           {summary:'≤400 characters, describe what was read; no execution claims',verdict:'pass or fail'}})
         channel=await openRelayClaudeChannel({permit,model:worker.model,file:name,prompt,expectedRead,effort:card.effort?.claude,signal,verify:native})
         if(!job.check()||!await native(signal))return fail()
         const raw=await runRestrictedClaudeProcess({binary,model:worker.model,effort:card.effort?.claude??null,home,cwd,readFile:path.join(cwd,name),
           channel,prompt,signal,spawned:pid=>{work.started(cmd,cwd);o.onSpawn?.(role,pid)}})
         const receipt=channel.receipt()
         if(raw!==receipt.text||!job.check()||!await native(signal))return fail()
         o.onProtocolReceipt?.(role,receipt.accounting)
         const out=parseRelayClaudeReply(role,raw)
         if(out.patch){if(!work.valid(cmd)||!tree||files)return fail();await tree.applyTextReplacement(out.patch,signal)}
         if(signal.aborted||!live())return fail();return {text:out.text,costUsd:receipt.costUsd,...(out.declined?{declined:true as const}:{})}
        }finally{try{if(channel)channel.close();else permit.close()}finally{job?.dispose()}}
       }
       const result=run();return {result,completed:result.then(()=>{},()=>{})}
     }})
   }})
 return {...lease,work:work.port,codeScope:{baseCommit:plan.baseCommit,files:[...plan.files]}}
}
