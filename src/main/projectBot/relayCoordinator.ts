// Trusted main-process composition only. No durable or renderer-visible start ticket, command
// line, parent handle or grant. Status is a passive read, even when an adapter is unavailable.
import { isDeepStrictEqual } from 'node:util'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayExecutionView, BotRelayProposal } from '../../shared/botRelayProposal.ts'
import { createRelayExecutions, type RelayExecutionPorts, type RelaySessionLease } from './relayExecution.ts'
import type { RelayParentHandle } from './relayParent.ts'
import type { RelayStartGrant } from './relayStartApproval.ts'
import { fail } from './ownedFiles.ts'
interface CoordinatorPorts<W extends {readonly id:number}> extends Pick<RelayExecutionPorts,'store'|'readiness'|'codeScope'> {
  ownerById(id:number):W|null
  approvals?:{approve(owner:W,key:BotConversationKey,p:BotRelayProposal):Promise<RelayStartGrant|null>}
  lease?(input:{key:BotConversationKey;proposal:BotRelayProposal;runId:string;owner:W;grant:RelayStartGrant;parent:RelayParentHandle}):RelaySessionLease|null
}
function scopeOf(grant:RelayStartGrant) {
  const c=grant.facts.codeDelivery
  return c?{baseCommit:c.baseCommit,files:[...c.files]}:undefined
}
export function createRelayCoordinator<W extends {readonly id:number}>(o:CoordinatorPorts<W>) {
  type Transaction={owner:W; key:BotConversationKey; proposal:BotRelayProposal; grant:RelayStartGrant; transferred:boolean}
  type Pending={owner:W; seen:BotRelayProposal; promise:Promise<BotRelayExecutionView>}
  const pending=new Map<string,Pending>()
  // Synchronous hand-off to the existing per-revision durable reservation. Never held across an await.
  let offer:Transaction|undefined
  const exec=createRelayExecutions({store:o.store,codeScope:o.codeScope,
    readiness(k,p,id) {
      const reason=o.readiness(k,p,id)
      // A valid quote alone must never make the public start action available.
      return reason==='ready'&&(!o.approvals||!o.lease)?'native-bot-worker-unavailable':reason
    },
    connect(ownerId,key,proposal,runId) {
      const tx=offer
      if(!o.lease||!tx||tx.transferred||tx.owner!==o.ownerById(ownerId)||!isDeepStrictEqual(key,tx.key)||
         !isDeepStrictEqual(proposal,tx.proposal))return null
      const parent=tx.grant.claim(runId)
      if(!parent)return null
      let base:RelaySessionLease|null=null,closed=false
      const close=()=>{if(!closed){closed=true;try{base?.close()}finally{try{parent.close()}finally{tx.grant.close()}}}}
      try {
        base=o.lease({key,proposal,runId,owner:tx.owner,grant:tx.grant,parent})
        if(!base||!parent.live()||base.scope.parentId!==parent.parentId){parent.close();base?.close();return null}
        const codeScope=scopeOf(tx.grant)
        if(!isDeepStrictEqual(base.codeScope,codeScope))return fail('binding-conflict')
        const lease=base;tx.transferred=true
        return {...(codeScope?{codeScope}:{}),...(codeScope&&lease.work?{work:lease.work}:{}),scope:lease.scope,builder:lease.builder,inspector:lease.inspector,
          live:()=>!closed&&parent.live()&&lease.live(), admit:(c)=>!closed&&parent.live()&&lease.admit(c),
          artifacts:lease.artifacts?.bind(lease),launch(c){if(closed||!parent.live())fail('binding-conflict');lease.launch(c)},
          subscribe:lease.subscribe.bind(lease),close}
      } catch(e){try{base?.close()}finally{parent.close()}throw e}
    }
  })
  async function start(ownerId:number,rawKey:BotConversationKey,rawSeen:BotRelayProposal):Promise<BotRelayExecutionView>{
    const owner=o.ownerById(ownerId),key=structuredClone(rawKey),p=o.store.readRelayDraft(key)
    if(!owner||ownerId!==owner.id||!Number.isSafeInteger(ownerId)||ownerId<=0||!p?.confirmed||
       !isDeepStrictEqual(p,rawSeen))return fail('binding-conflict')
    const slot=JSON.stringify([key.projectId,key.botId,key.conversationId]),old=pending.get(slot)
    if(old) {
      if(old.owner!==owner||!isDeepStrictEqual(old.seen,p))return fail('binding-conflict')
      return old.promise
    }
    const before=exec.status(ownerId,key)
    const admissions=o.approvals
    if(!admissions||before.run||before.readiness!=='ready')return before
    const current=()=>o.ownerById(ownerId)===owner && isDeepStrictEqual(o.store.readRelayDraft(key),p)
    let record:Pending
    const request=Promise.resolve().then(async()=>{
      if(pending.get(slot)!==record||!current())return fail('binding-conflict')
      const grant=await admissions.approve(owner,key,p)
      let tx:Transaction|undefined
      try {
        if(pending.get(slot)!==record||!current())return fail('binding-conflict')
        if(!grant)return exec.status(ownerId,key)
        if(offer||!isDeepStrictEqual(grant.facts.key,key)||!isDeepStrictEqual(grant.facts.proposal,p))return fail('binding-conflict')
        // Preview can veto a changed approval, never confer one. Native grants are still
        // acquired and independently rechecked for older adapters with no preview.
        if(before.codeScope && (!isDeepStrictEqual(scopeOf(grant),before.codeScope) ||
          !isDeepStrictEqual(o.codeScope?.(key,p,ownerId),before.codeScope)))return fail('binding-conflict')
        tx={owner,key,proposal:p,grant,transferred:false};offer=tx
        return exec.start(ownerId,key,p)
      } finally {if(offer===tx)offer=undefined;if(grant&&!tx?.transferred)grant.close()}
    }).finally(()=>{if(pending.get(slot)===record)pending.delete(slot)})
    record={owner,seen:p,promise:request};pending.set(slot,record)
    return request
  }
  return {transcriptRun:exec.transcriptRun,status:exec.status,patch:exec.patch,start,cancel:exec.cancel,assertEditable:exec.assertEditable,
    unstartedConfirmedRevision(k:BotConversationKey,diagnosticStore:RelayExecutionPorts['store']){
      if(pending.has(JSON.stringify([k.projectId,k.botId,k.conversationId])))return null
      return exec.unstartedConfirmedRevision(k,diagnosticStore)
    },
    cancelOwner(id?:number){for(const [k,v] of pending)if(id===undefined||v.owner.id===id)pending.delete(k);exec.cancelOwner(id)}}
}
