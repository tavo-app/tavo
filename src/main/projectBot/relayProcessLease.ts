// Host-owned worker lifecycle. The default transport is still text-only. A workspace
// adapter can opt in to one bounded, already-authorized file handoff; no filesystem paths
// or artifact bytes from the renderer or worker output confer file authority.
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { TeamMessageDraft, PostResult } from '../teamLedger.ts'
import { DELIVER_SUMMARY_MAX } from '../../shared/teamProtocol.ts'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayProposal } from '../../shared/botRelayProposal.ts'
import type { RelayCommand, RelayTextDelivery } from './relayFlow.ts'
import type { RelaySessionLease } from './relayExecution.ts'
import type { RelayParentHandle } from './relayParent.ts'
import { safeArtifactNames, sameDeliveryPin, sealRelayArtifacts, type RelayArtifactCapture, type RelaySealedFile } from './relayArtifacts.ts'
import type { BotDeliveryPin } from './runReview.ts'
import { withRelayDeadline } from './relayDeadline.ts'

type Role=RelayCommand['role']
export interface RelayProcessLeaseOptions {
  key:BotConversationKey
  proposal:BotRelayProposal
  parent:RelayParentHandle
  runId:string
  limitUsd:Readonly<Record<Role,number>>
  admit(cmd:RelayCommand):boolean
  currentAttempt?(cmd:RelayCommand):boolean
  beforeDecision?(cmd:RelayCommand):void // durably fence a decision before changing the authoritative ledger
  perform(cmd:RelayCommand,signal:AbortSignal):Promise<{text:string;costUsd:number;declined?:true}>
  /** Native capability bound to this approval. Capture only after the assigned builder
   * exits; read fixed native file identities, never model-provided labels. */
  artifactHandoff?: {
    names: readonly string[]
    capture(cmd:RelayCommand,signal:AbortSignal):Promise<RelayArtifactCapture['files']>
  }
  review(input:{role:Role;delivery:RelayTextDelivery;signal:AbortSignal}):Promise<boolean>
  post(d:TeamMessageDraft):PostResult
}
const micros=(n:number)=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*1e6))&&Math.round(n*1e6)/1e6===n ? Math.round(n*1e6) : -1
export function createRelayProcessLease(o:RelayProcessLeaseOptions):RelaySessionLease {
  const {key,runId,parent}=o,proposal=structuredClone(o.proposal)
  const scope=Object.freeze({projectId:key.projectId,botId:key.botId,parentId:parent.parentId,runId})
  const limits={builder:micros(o.limitUsd.builder),inspector:micros(o.limitUsd.inspector)}
  const cap=micros(proposal.details.budgetUsd??-1)
  if(!proposal.confirmed||cap<0||limits.builder<0||limits.inspector<0||limits.builder+limits.inspector>cap||!parent.live())
    throw new Error('binding-conflict')
  const handoff=o.artifactHandoff
  if(handoff!==undefined && (!handoff || typeof handoff.capture!=='function' || !safeArtifactNames(handoff.names)))
    throw new Error('binding-conflict')
  const names:readonly string[]=Object.freeze(handoff ? [...handoff.names] : [])
  const capture=handoff?.capture.bind(handoff)
  let snapshot:{pin:BotDeliveryPin; files:RelaySealedFile[]}|undefined
  const builder=Object.freeze({batchId:runId,taskId:randomUUID()}),inspector=Object.freeze({batchId:runId,taskId:randomUUID()})
  const permit=new Map<Role,RelayCommand>(), spent=new Set<Role>(), ac=new AbortController()
  type Events=Parameters<RelaySessionLease['subscribe']>[0]
  let listener:Events|undefined, accepted:RelayTextDelivery|undefined, closed=false
  let pulse:ReturnType<typeof setInterval>|undefined
  const live=()=>{try{return !closed&&!ac.signal.aborted&&parent.live()}catch{return false}}
  const close=()=>{if(!closed){closed=true;if(pulse)clearInterval(pulse);pulse=undefined;listener=undefined;permit.clear();accepted=undefined;snapshot=undefined;ac.abort()}}
  // The caller owns the parent grant; close() here stops only this lease's work.
  const fail=()=>{
    if(closed)return
    const cb=listener;close()
    // There is no IPC caller left to catch a failed terminal write. The execution store
    // releases its handle in its error path. Leave the receipt terminal/interrupted, never retry.
    try{cb?.failed()}catch{console.warn('[projectBot] could not record worker failure')}
  }
  const ref=(role:Role)=>role==='builder'?builder:inspector
  function matches(c:RelayCommand) {
    return !!c && (c.role==='builder'||c.role==='inspector') && c.taskId===ref(c.role).taskId &&
      c.batchId===runId && c.revision===proposal.revision&&isDeepStrictEqual(c.scope,scope) &&
      (c.role==='builder'? c.delivery===undefined : !!accepted&&isDeepStrictEqual(c.delivery,accepted))
  }
  function record(c:RelayCommand,type:TeamMessageDraft['type'],payload:unknown,id:string=randomUUID()) {
    if(!listener||!live()||o.currentAttempt?.(c)===false)throw new Error('inactive')
    const down=type==='assign'||type==='accept'||type==='reject'
    const from=down?scope.parentId:c.taskId, to=down?c.taskId:scope.parentId
    const d={id,parent:scope.parentId,task:c.taskId,from,to,type,payload}
    if(type==='accept'||type==='reject')o.beforeDecision?.(c)
    const r=o.post(d)
    if(!r.ok||r.duplicate||r.env.id!==id||r.env.parent!==scope.parentId||r.env.type!==type||r.env.from!==from||r.env.to!==to||
      r.env.task!==c.taskId||r.task.batchId!==runId||r.task.task!==c.taskId||r.task.parent!==scope.parentId)throw new Error('ledger mismatch')
    return r
  }
  function post(c:RelayCommand,type:TeamMessageDraft['type'],payload:unknown) {
    const r=record(c,type,payload)
    listener?.observed(scope,r.env,r.task)
    return r
  }
  async function finish(c:RelayCommand,assignedSeq:number) {
    if(!live())throw new Error('inactive')
    const out=await o.perform(structuredClone(c),ac.signal)
    if(!live()||o.currentAttempt?.(c)===false)throw new Error('inactive')
    const {text}=out
    // Never treat a nonzero failure, unlimited/unknown cost or truncated output as a verified handoff.
    // Per-worker hard limits must ALSO be enforced before spawn by the managed CLI.
    if(!Number.isFinite(out.costUsd)||out.costUsd<0||out.costUsd>limits[c.role]/1e6||
       typeof text!=='string'||!text||text!==text.trim()||text.length>DELIVER_SUMMARY_MAX||
       /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)||text.split('\n').filter(x=>x.trim()).length>3)throw new Error('invalid worker result')
    if(out.declined!==undefined&&(out.declined!==true||c.role!=='inspector'))throw new Error('invalid review outcome')
    // The post is synchronous; a negative inspection never enters the approval path.
    // Seal before publication, then require that the ledger actually issued that exact pin.
    const pin:BotDeliveryPin={scope:{...scope},...ref(c.role),deliveryId:randomUUID(),deliverySeq:assignedSeq+1}
    const labels=c.role==='builder'?names:[]
    let files:RelaySealedFile[]|undefined
    if(labels.length && capture) {
      const captured=await withRelayDeadline(ac.signal,10_000,s=>capture(structuredClone(c),s))
      if(!live() || o.currentAttempt?.(c)===false || !Array.isArray(captured) || captured.length!==labels.length ||
        captured.some((f,i)=>f?.name!==labels[i]))throw new Error('invalid native capture')
      files=sealRelayArtifacts(proposal.revision,pin,labels,{revision:proposal.revision,pin,files:captured})
      if(!files)throw new Error('invalid native capture')
    }
    const delivered=record(c,'deliver',{summary:text,paths:[...labels]},pin.deliveryId)
    const actual=delivered.task.delivered, payload=delivered.env.payload as Partial<NonNullable<typeof actual>>
    if(!live()||delivered.env.seq!==pin.deliverySeq||delivered.task.lastSeq!==pin.deliverySeq||
      delivered.task.state!=='delivered'||delivered.task.lastType!=='deliver'||actual?.summary!==text||actual.proxy||
      payload?.summary!==text||payload.proxy||!isDeepStrictEqual(actual.paths,labels)||!isDeepStrictEqual(payload.paths,labels))
      throw new Error('invalid delivery')
    const delivery:RelayTextDelivery={text,sha256:createHash('sha256').update(text).digest('hex'),pin,...(files?{files}:{})}
    if(files)snapshot={pin,files}
    // The flow resolves artifacts synchronously during its observed(deliver) callback.
    listener?.observed(scope,delivered.env,delivered.task)
    if(!live())throw new Error('inactive')
    if(out.declined){
      post(c,'reject',{reason:text})
      // A non-cooperating ledger/observer must never leave an inspector live with a claim.
      if(!closed)fail()
      return
    }
    if(await o.review({role:c.role,delivery:structuredClone(delivery),signal:ac.signal})!==true){
      if(live())post(c,'reject',{reason:'Revision not accepted'}) // i18n-allow: native protocol evidence
      throw new Error('review declined')
    }
    if(!live())throw new Error('inactive')
    post(c,'accept',{})
    if(c.role==='builder'&&live()){accepted=delivery;listener?.reviewed(structuredClone(delivery))}
  }
  return {scope,builder,inspector,live,close,
    artifacts(pin,requested) {
      if(!snapshot || !live() || !pin?.scope || !sameDeliveryPin(pin,snapshot.pin) || !isDeepStrictEqual(requested,names))return
      // No reads of a live workspace after sealing. Return new buffers, not internal
      // storage; neither readers nor a changing developer tree can affect later review.
      return {pin:structuredClone(snapshot.pin),revision:proposal.revision,
        files:snapshot.files.map(f=>({name:f.name,sha256:f.sha256,bytes:Buffer.from(f.base64,'base64')}))}
    },
    admit(c) {
      if(!listener||!live()||!matches(c)||spent.has(c.role)||permit.has(c.role))return false
      if(o.admit(structuredClone(c))!==true||!live())return false
      permit.set(c.role,structuredClone(c));return true
    },
    launch(c) {
      if(!listener||!live()||!matches(c)||!isDeepStrictEqual(permit.get(c.role),c))throw new Error('binding-conflict')
      permit.delete(c.role);spent.add(c.role)
      const assigned=post(c,'assign',{goal:proposal.details.scope,task:c.role==='builder'?proposal.details.deliverable:proposal.details.acceptance,
        batchId:runId,role:c.role})
      if(!live())throw new Error('inactive')
      // The renderer may never poll again. Stop the worker/review even then if native
      // authority expires or its effective role, account or project identity changes.
      if(!pulse){pulse=setInterval(()=>{if(!live())fail()},250);pulse.unref()}
      void finish(structuredClone(c),assigned.env.seq).catch(()=>{if(!live()||o.currentAttempt?.(c)!==false)fail()})
    },
    subscribe(cb) {
      if(listener||!live())throw new Error('inactive')
      listener=cb
      return ()=>{if(listener===cb)close()}
    }
  }
}
