// Only writes a private text-batch package. No PTY, subprocess, network or authentication here.
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {BotConversationKey} from '../../shared/botConversation.ts'
import type {BotRelayProposal,NativeBatchAction,NativeBatchView} from '../../shared/botRelayProposal.ts'
import type {AgentRole} from '../../shared/types.ts'
import type {NodeRunner} from '../nodeBin.ts'
import {directory,fail,optional} from './ownedFiles.ts'
import {narrowRelayRoles} from './relayBindingStore.ts'
import {initialize,manifest,view,viewWhenStable,transitionWhenStable,isUnsettledPublication,quote} from '../../../resources/agent-hooks/native-subscription-batch.mjs'
import {readContract} from '../../../resources/agent-hooks/native-handoff-contract.mjs'
import {nativeContractStamp as boundStamp,nativeSubscriptionStamp,publishSubscriptionHistoryOrigin} from './subscriptionHistory.ts'
type C={dir:string;proposal:BotRelayProposal;stamp:string;nativeCoordinator:boolean;roles:readonly AgentRole[];lang:'en'|'zh'}
const uuid=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x)
export function createNativeSubscription(port:{context(k:BotConversationKey):C|null;runner:NodeRunner;script:string;platform:string}){
 const name=(k:BotConversationKey,rev:string)=>{
   if(!uuid(k?.conversationId)||!uuid(rev))return fail('invalid-input')
   return k.conversationId+'.'+rev+'.subscription'
 }
 const command=(verb:string,d:string)=>{
   const r=port.runner,asNode=r.env?.ELECTRON_RUN_AS_NODE==='1'?['ELECTRON_RUN_AS_NODE=1']:[]
   return ['/usr/bin/env','-u','NODE_OPTIONS',...asNode,r.command,...r.args,port.script,verb,d].map(quote).join(' ')
 }
 function context(k:BotConversationKey){return port.context(k)}
 function stored(k:BotConversationKey,c:C){return optional(()=>directory(c.dir,name(k,c.proposal.revision)))}
 function binding(k:BotConversationKey,rev:string){
   const c=context(k)
   if(!c||c.proposal.revision!==rev||!c.proposal.confirmed)return fail('binding-conflict')
   const p=c.proposal,rs=c.roles.filter(r=>r.id==='builder'||r.id==='inspector')
   const roleStamp=narrowRelayRoles(rs),stamp=nativeSubscriptionStamp(k,rev,c.stamp,roleStamp,p.details)
   const reason=port.platform!=='darwin'?'platform':!c.nativeCoordinator?'engine':
     p.details.budgetUsd!==null||rs.some(r=>r.budgetUsd!=null)?'terms':!roleStamp?'roles':undefined
   return {c,p,rs,stamp,reason} as const
 }
 async function act(k:BotConversationKey,rev:string,action:NativeBatchAction,digest?:string,checkOwner?:()=>void,requestedContract?:string):Promise<NativeBatchView>{
   checkOwner?.()
   if(!uuid(rev)||!['view','prepare','accept','reject','cancel'].includes(action)||
      ((action==='accept'||action==='reject')?!/^[a-f0-9]{64}$/.test(digest??''):digest!==undefined))return fail('invalid-input')
   let rule:string|undefined
   if(requestedContract!==undefined){
     const parsed=readContract(requestedContract)
     if(action!=='prepare'||parsed.issue)return fail('invalid-input')
     rule=parsed.canonical
   }
   const {c,p,rs,stamp,reason}=binding(k,rev)
   let dir=stored(k,c)
   if(reason&&!dir){if(action!=='view')return fail('engine-unavailable');return {revision:rev,available:false,reason,batch:null}}
   if(!dir&&action==='prepare'){
     const n=name(k,rev)
     // The sole trusted publisher is the synchronous Electron main process. Publish the sentinel
     // last; a damaged partial export fails closed rather than creating another usable batch.
     const role=(id:string)=>{const r=rs.find(r=>r.id===id)!;return {contract:r.contract,model:r.model?.claude??null,effort:r.effort?.claude??null}}
     if(!fs.existsSync(port.script))return fail('engine-unavailable')
     const stage=directory(c.dir,'.subscription-'+randomUUID(),true);directory(stage,'workspace',true)
     const batch={...(rule===undefined?{v:1 as const}:{v:2 as const,handoffContract:rule}),session:randomUUID(),revision:rev,scope:p.details.scope,deliverable:p.details.deliverable,acceptance:p.details.acceptance,
       roles:{builder:role('builder'),inspector:role('inspector')},lang:c.lang,stamp:boundStamp(stamp,rule)}
     publishSubscriptionHistoryOrigin(stage,k,batch)
     initialize(stage,batch)
     fs.renameSync(stage,path.join(c.dir,n));dir=directory(c.dir,n)
   }
   if(!dir){if(action!=='view')return fail('binding-conflict');return {revision:rev,available:!reason,reason,batch:null}}
   const batchDir=dir
   try{
     const m=manifest(batchDir),changed=m.stamp!==boundStamp(stamp,m.handoffContract)||!!reason
     if(action==='prepare'&&rule!==m.handoffContract)return fail('binding-conflict')
     if((changed&&action!=='view'&&action!=='cancel')||m.revision!==rev)return fail('binding-conflict')
     // Waiting is read-only. Recheck the owner, binding and immutable batch immediately
     // before the one synchronous publication and before exposing its result.
     const sameBinding=()=>{
       checkOwner?.()
       const now=binding(k,rev)
       if(now.stamp!==stamp||now.reason!==reason||stored(k,now.c)!==batchDir)return fail('binding-conflict')
       const latest=manifest(batchDir)
       if(latest.session!==m.session||latest.revision!==rev||latest.stamp!==m.stamp||latest.handoffContract!==m.handoffContract)return fail('binding-conflict')
     }
     const b=(action==='accept'||action==='reject'||action==='cancel')?
       await transitionWhenStable(batchDir,action,digest,sameBinding):await viewWhenStable(batchDir)
     sameBinding()
     return {revision:rev,available:!changed,...(changed?{reason:reason??'roles'}:{}),batch:b,...(b.phase==='prepared'&&!changed?{command:command('launch',batchDir)}:{})}
   }catch(e){if(isUnsettledPublication(e))return fail('batch-unsettled');throw e}
 }
 const current=(k:BotConversationKey)=>{const c=context(k);return c&&stored(k,c)}
 return {act,assertEditable(k:BotConversationKey){const d=current(k);if(d&&!['completed','returned','cancelled','interrupted','invalid'].includes(view(d).phase))fail('binding-conflict')},
  assertCanUseHosted(k:BotConversationKey){if(current(k))fail('binding-conflict')}}
}
