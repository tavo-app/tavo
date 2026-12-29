// Host-owned per-revision reservation. No renderer paths, shell, model, historical leases,
// or automatic replay. Only a private admitted native host may supply a live worker lease.
import type { BotMemoryDelivery } from './projectMemory.ts'
import type { BotHostedHistory } from '../../shared/botHistory.ts'
import type { BotKey } from '../../shared/projectBot.ts'
import type { BotMemorySource } from '../../shared/botMemory.ts'
import type { createConversationStore } from './conversationStore.ts'
import { isMemoryReceipt, type DeliveryReceipt } from './memoryEvidence.ts'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, openSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayCodeReceipt, BotRelayCodeScope, BotRelayExecutionView, BotRelayPhase, BotRelayProposal, BotRelayReadiness } from '../../shared/botRelayProposal.ts'
import type { TeamEnvelope, TeamTask } from '../../shared/teamProtocol.ts'
import { createRelayFlow, type RelayCommand, type RelayFlowSpec, type RelayTextDelivery, type RelayFlowHost } from './relayFlow.ts'
import type { BotRunScope } from './runReview.ts'
import { isCodeReceipt, isCodeScope, sealedCodeReceipt } from './relayCodeProof.ts'
import { fail, optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'

import {createDispatchJournal,readDispatchJournal} from './relayDispatchJournal.ts'
import {projectDispatchHistory} from './relayDispatchRecovery.ts'
import {bindWork} from './relayWorkBinding.ts'
import type {WorkPort} from './relayWorkProbe.ts'
type Store = { readRelayDraft(k: BotConversationKey): BotRelayProposal|null; relayExecutionDirectory(k:BotConversationKey):string }
interface Callbacks {
  observed(source:BotRunScope, ev:TeamEnvelope, task:TeamTask):void
  // The trusted native reviewer supplies the exact snapshot it accepted, never a name or a latest-path lookup.
  reviewed(seen:RelayTextDelivery):void
  failed():void
}
export interface RelaySessionLease extends Omit<RelayFlowSpec,'revision'> {
  readonly work?:WorkPort
  readonly codeScope?:BotRelayCodeScope
  live():boolean
  admit(cmd:RelayCommand):boolean // rechecks actual approval, role placement, account, limits, sandbox, session & current cap
  launch(cmd:RelayCommand):void
  artifacts?: RelayFlowHost['artifacts']
  subscribe(events:Callbacks):()=>void
  close():void // revoke all remaining work; stop any owned in-flight workers; must be idempotent
}
export interface RelayExecutionPorts {
  store:Store
  codeScope?(k:BotConversationKey,p:BotRelayProposal,owner:number):BotRelayCodeScope|undefined
  readiness(k:BotConversationKey,p:BotRelayProposal,owner:number):BotRelayReadiness
  // No worker launch, budget debit or other irreversible side effect while acquiring the lease.
  connect(owner:number,k:BotConversationKey,p:BotRelayProposal,runId:string):RelaySessionLease|null
}
type RecordData = BotConversationKey & {v:1;workProtocol?:1;workSeal?:string;runId:string;revision:string;phase:BotRelayPhase;declineReason?:string;lastDelivery?:string;resultText?:string;resultSource?:DeliveryReceipt;codeScope?:BotRelayCodeScope;sealedCode?:BotRelayCodeReceipt;codeVerified?:true}
const phases = new Set(['building','waiting-review','testing','completed','cancelled','failed','interrupted','declined'])
const uuid = (x:unknown):x is string => typeof x==='string' && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(x)
const terminal = (p:BotRelayPhase):p is BotHostedHistory['phase'] => ['completed','failed','interrupted','cancelled','declined'].includes(p)
const slot = (k:BotConversationKey,rev:string) => JSON.stringify([k.projectId,k.botId,k.conversationId,rev])
const name = (k:BotConversationKey,rev:string) => k.conversationId+'.'+rev+'.relay-run.json'
const encode = (r:RecordData)=>JSON.stringify(r)+'\n'
function syncDirectory(dir:string) {
  // No launch if this filesystem cannot make the directory entry durable.
  const fd=openSync(dir,'r'); try {fsyncSync(fd)} finally {closeSync(fd)}
}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const reservation=(r:RecordData)=>JSON.stringify([r.projectId,r.botId,r.conversationId,r.revision,r.runId,...(r.codeScope?[hash(r.codeScope)]:[]),...(r.workProtocol?[r.workProtocol]:[])])
// Keep pre-code v1 history byte-for-byte compatible. Bind every additional proof field when present.
const terminalDigest=(r:RecordData)=>hash([r.projectId,r.botId,r.conversationId,r.revision,r.runId,r.phase,r.lastDelivery??null,r.resultText??null,
  ...(r.codeScope?[r.codeScope,r.sealedCode??null,r.codeVerified??null]:[]),...(r.resultSource?[r.resultSource]:[]),...(r.declineReason!==undefined?[r.declineReason]:[]),...(r.workProtocol?[r.workProtocol,r.workSeal]:[])])
function history(dir:string,k:BotConversationKey,rev:string):RecordData|null {
  const raw=optional(()=>readOwned(dir,name(k,rev),32*1024))
  const receipt=optional(()=>readOwned(dir,name(k,rev)+'.reserved',512))
  if(!raw&&!receipt)return null
  if(!raw||!receipt)return fail('damaged')
  let o;try{o=JSON.parse(raw.toString('utf8'))}catch{return fail('damaged')}
  if(!o || typeof o!=='object'||Object.keys(o).some(key=>!['v','projectId','botId','conversationId','revision','runId','phase','lastDelivery','resultText','resultSource','codeScope','sealedCode','codeVerified','declineReason','workProtocol','workSeal'].includes(key))||
    o.v!==1||o.projectId!==k.projectId||o.botId!==k.botId||o.conversationId!==k.conversationId||o.revision!==rev||
    ((o.phase==='declined') !== (o.declineReason!==undefined) ||
      (o.phase==='declined'&&(typeof o.declineReason!=='string'||!o.declineReason.trim()||o.declineReason.length>400||
        o.resultText!==undefined||o.codeVerified!==undefined||o.lastDelivery!==undefined)))||
    (o.resultSource!==undefined&&(o.phase!=='completed'||!o.resultText||!isMemoryReceipt(o.resultSource)))||
    (o.workProtocol!==undefined&&(o.workProtocol!==1||!o.codeScope))||
    (o.workSeal!==undefined&&(!o.workProtocol||!terminal(o.phase)||typeof o.workSeal!=='string'||!/^[a-f0-9]{64}$/u.test(o.workSeal)))||
    (o.workProtocol&&terminal(o.phase)&&!o.workSeal)||!uuid(o.runId)||(o.codeScope!==undefined&&!isCodeScope(o.codeScope))||
    (o.sealedCode!==undefined&&(!o.codeScope||!isCodeReceipt(o.sealedCode,o.codeScope)||o.phase==='building'))||
    (o.codeVerified!==undefined&&(o.codeVerified!==true||o.phase!=='completed'||!o.sealedCode||!o.resultText))||
    (o.codeScope&&o.phase==='completed'&&o.codeVerified!==true)||receipt.toString('utf8')!==reservation(o)||!phases.has(o.phase)||[o.lastDelivery,o.resultText].some(s=>s!==undefined&&(typeof s!=='string'||s.length>400))) return fail('damaged')
  if(terminal(o.phase)) {
    const seal=optional(()=>readOwned(dir,name(k,rev)+'.ended',64))
    if(!seal||seal.toString('ascii')!==terminalDigest(o))return fail('damaged')
  }
  return o
}
// Archive lookup by a host-enumerated revision, independent of the editable proposal.
export function readHostedHistory(dir:string,k:BotConversationKey,rev:string): BotHostedHistory | {kind:'hosted';state:'unsealed'} {
  if (!uuid(k.conversationId) || !uuid(rev)) return fail('invalid-input')
  const r=history(dir,k,rev)
  if (!r) return fail('not-found')
  if (!terminal(r.phase)) return {kind:'hosted',state:'unsealed'}
  return {
    kind:'hosted',state:'recorded',runId:r.runId,phase:r.phase,
    ...(r.codeScope?{codeScope:r.codeScope}:{}), ...(r.sealedCode?{sealedCode:r.sealedCode}:{}),
    ...(r.codeVerified&&r.sealedCode?{verifiedCode:r.sealedCode}:{}), ...(r.resultSource?{review:r.resultSource}:{})
  }
}
/** Verify the saved source by its exact historical version, not the current editable proposal. */
export function readRetainedMemorySource(store:Pick<ReturnType<typeof createConversationStore>,'historyIndex'>,
  base:BotKey,source:BotMemorySource):string|null {
  const key={...base,conversationId:source.conversationId}, index=store.historyIndex(key)
  const title=index?.title(source.conversationId)
  if(!index||!title)return null
  const r=optional(()=>readHostedHistory(index.dir,key,source.revision))
  if(r?.state!=='recorded'||r.phase!=='completed'||r.runId!==source.runId||r.review?.deliveryId!==source.deliveryId||
    r.review.deliverySeq!==source.deliverySeq||r.review.acceptedAt!==source.acceptedAt)return null
  return title
}
// Read only sealed, current-revision accepted QA evidence. Never check readiness, touch a live
// process, read a workspace artifact, or infer a native delivery/date for legacy result prose.
export function readCompletedRelayMemoryDelivery(store:Store,k:BotConversationKey):BotMemoryDelivery|null {
  const p=store.readRelayDraft(k)
  if(!p?.confirmed)return null
  const r=history(store.relayExecutionDirectory(k),k,p.revision)
  if(!r||r.phase!=='completed'||!r.resultSource||!r.resultText)return null
  return {...k,revision:r.revision,runId:r.runId,...r.resultSource,summary:r.resultText,scope:p.details.scope}
}
export function createRelayExecutions(ports: RelayExecutionPorts) {
  type Active={owner:number; k:BotConversationKey; rec:RecordData; flow:ReturnType<typeof createRelayFlow>; lease:RelaySessionLease; off:()=>void; inspectorInput?:BotRelayCodeReceipt; work?:ReturnType<typeof bindWork>; book?:ReturnType<typeof createDispatchJournal>}
  const active=new Map<string,Active>()
  function same(k:BotConversationKey,seen:BotRelayProposal) {
    const p=ports.store.readRelayDraft(k)
    if(!p?.confirmed || !isDeepStrictEqual(p,seen)) return fail('binding-conflict')
    return p
  }
  function stopTracking(a:Active) {
    active.delete(slot(a.k,a.rec.revision))
    try{a.off()}finally{a.lease.close()}
  }
  function persist(a:Active, rec:RecordData) {
    const dir=ports.store.relayExecutionDirectory(a.k),old=history(dir,a.k,rec.revision)
    if(!old || !isDeepStrictEqual(old,a.rec)) return fail('binding-conflict')
    if(terminal(rec.phase)) {publishNew(dir,name(a.k,rec.revision)+'.ended',terminalDigest(rec));syncDirectory(dir)}
    replaceOwned(dir,name(a.k,rec.revision),encode(rec));syncDirectory(dir);a.rec=rec
  }
  function savePhase(a:Active,force?:BotRelayPhase) {
    if(active.get(slot(a.k,a.rec.revision))!==a)return
    const p=force??a.flow.phase()
    if(p==='idle')return
    const d=a.flow.currentDelivery(),verdict=a.flow.result(),result=verdict?.text
    const next:RecordData={...a.rec,phase:p,...(d?{lastDelivery:d.text}:{}),...(p==='completed'&&result?{resultText:result}:{})}
    if(p==='declined'){
      const why=a.flow.declineReason()
      if(!why||(a.rec.codeScope&&(!a.inspectorInput||!isDeepStrictEqual(a.inspectorInput,a.rec.sealedCode))))return savePhase(a,'failed')
      next.declineReason=why
      delete next.lastDelivery
    }
    if(p==='completed'&&verdict){
      const receipt={deliveryId:verdict.pin.deliveryId,deliverySeq:verdict.pin.deliverySeq,acceptedAt:Date.now()}
      // Unknown legacy ID formats stay display-only. Never convert a summary to a version.
      if(isMemoryReceipt(receipt))next.resultSource=receipt
    }
    if(p==='building'||p==='cancelled'||p==='failed')delete next.lastDelivery
    if(next.codeScope){
      if(p==='building')delete next.sealedCode // rejected/revised: do not attach the obsolete receipt
      if(p==='waiting-review'||p==='testing'){
        const receipt=sealedCodeReceipt(d,next.codeScope)
        if(!receipt){savePhase(a,'failed');return}
        next.sealedCode=receipt
      }
      if(p==='completed'){
        if(!result||!a.inspectorInput||!isDeepStrictEqual(a.inspectorInput,next.sealedCode)){savePhase(a,'failed');return}
        next.codeVerified=true
      }
    }
    try {
     if(next.workProtocol&&terminal(next.phase)&&a.book){
      if(['cancelled','interrupted','failed','declined'].includes(next.phase)){
        for(const row of a.book.trace.view())if(row.state!=='approved'&&row.state!=='retired')a.book.trace.emit({role:row.role,taskId:row.taskId,dispatchId:row.dispatchId},{kind:'retire'})
      }
      next.workSeal=a.book.head()
    }
     if(!isDeepStrictEqual(next,a.rec))persist(a,next)
    }catch(e){a.flow.cancel();stopTracking(a);throw e}
    if(terminal(next.phase))stopTracking(a)
  }
  function status(owner:number,k:BotConversationKey):BotRelayExecutionView {
    const p=ports.store.readRelayDraft(k)
    if(!p)return {revision:null,readiness:'unconfirmed',run:null}
    const dir=ports.store.relayExecutionDirectory(k),a=active.get(slot(k,p.revision))
    if(a && !a.lease.live()){a.flow.cancel();savePhase(a,'interrupted')}
    const live=active.get(slot(k,p.revision))
    let rec:RecordData|null
    try {
      rec=history(dir,k,p.revision)
      if(live&&!isDeepStrictEqual(rec,live.rec))fail('binding-conflict')
    } catch(e) {if(live){live.flow.cancel();stopTracking(live)}throw e}
    // On restart a non-terminal record is interrupted. Only the scope has an independent
    // reservation; do not promote mutable partial file receipts into certified history.
    const preview=!rec?ports.codeScope?.(k,p,owner):undefined
    if(preview!==undefined&&!isCodeScope(preview))return {revision:p.revision,readiness:'native-bot-worker-unavailable',run:null}
    let work:import('../../shared/botTaskWork.ts').BotWorkView|undefined
    if(rec?.workProtocol&&rec.codeScope){
      if(live?.work)work={tasks:live.work.view(),connection:'attached',recovery:'attached',canReadPatch:live.owner===owner&&!!rec.sealedCode}
      else try{
        const j=readDispatchJournal(dir,{...k,runId:rec.runId,revision:rec.revision,...rec.codeScope})
        if(rec.workSeal&&j.head!==rec.workSeal)throw Error('Dispatch history mismatch')
        work=projectDispatchHistory(j.tasks,rec.phase,rec.sealedCode)
      }catch{work={tasks:[],connection:'unverified',recovery:'unknown',canReadPatch:false}}
    }
    const sealed=rec&&(live||terminal(rec.phase))?rec.sealedCode:undefined
    return {revision:p.revision,readiness:p.confirmed?ports.readiness(k,p,owner):'unconfirmed',...(preview?{codeScope:structuredClone(preview)}:{}),run:rec?{
      ...(rec.codeScope?{codeScope:structuredClone(rec.codeScope)}:{}),...(sealed?{sealedCode:structuredClone(sealed)}:{}),
      ...(sealed&&rec.codeVerified?{verifiedCode:structuredClone(sealed)}:{}),
      ...(work?{work}:{}),
      runId:rec.runId,revision:rec.revision,phase:!live&&!terminal(rec.phase)?'interrupted':rec.phase,
      canCancel:!!live&&live.owner===owner,...(rec.lastDelivery?{lastDelivery:rec.lastDelivery}:{}),...(rec.resultText?{resultText:rec.resultText}:{}),...(rec.declineReason?{declineReason:rec.declineReason}:{})
    }:null}
  }
  function start(owner:number,k:BotConversationKey,seen:BotRelayProposal):BotRelayExecutionView {
    if(!Number.isSafeInteger(owner)||owner<1)return fail('invalid-input')
    const p=same(k,seen), before=status(owner,k)
    if(before.run || before.readiness!=='ready')return before
    const id=slot(k,p.revision),runId=randomUUID(), lease=ports.connect(owner,k,p,runId)
    if(!lease) return {...before,readiness:'native-bot-worker-unavailable'}
    let a:Active|undefined
    try{
      if(lease.scope.projectId!==k.projectId||lease.scope.botId!==k.botId||lease.scope.runId!==runId||!lease.live())return fail('binding-conflict')
      same(k,p)
      const dir=ports.store.relayExecutionDirectory(k)
      if(lease.codeScope!==undefined && !isCodeScope(lease.codeScope))return fail('binding-conflict')
      const rec:RecordData={v:1,...k,runId,revision:p.revision,phase:'building',...(lease.work&&lease.codeScope?{workProtocol:1 as const}:{}),...(lease.codeScope?{codeScope:structuredClone(lease.codeScope)}:{})}
      const flow=createRelayFlow({...lease,revision:p.revision},{
        live:()=>!!a&&active.get(id)===a&&lease.live()&&isDeepStrictEqual(ports.store.readRelayDraft(k),p),
        claim(cmd){
          if(!a||active.get(id)!==a||!lease.live()||!isDeepStrictEqual(ports.store.readRelayDraft(k),p))return false
          // Immutable per-role slot BEFORE any side effect that can start a process or debit budget.
          // If admitting now fails the run is terminal, never use this slot/unclear debit again.
          const checked=ports.store.relayExecutionDirectory(k)
          if(!isDeepStrictEqual(history(checked,k,p.revision),a.rec))return false
          a.work?.prepare(cmd)
          publishNew(checked,runId+'.'+cmd.role+'.relay-claim.json',JSON.stringify({v:a.work?2:1,revision:p.revision,role:cmd.role,taskId:cmd.taskId,batchId:cmd.batchId,...(a.work?{dispatchId:a.work.command(cmd).dispatchId}:{})}))
          syncDirectory(checked)
          if(lease.admit(a.work?a.work.command(cmd):cmd)!==true) return fail('binding-conflict')
          return true
        },
        launch(cmd){
          if(cmd.role==='inspector'&&rec.codeScope){
            const input=sealedCodeReceipt(cmd.delivery,rec.codeScope)
            if(!a||!input||!isDeepStrictEqual(input,a.rec.sealedCode))return fail('binding-conflict')
            a.inspectorInput=input // exact input to this native inspector, not its later prose
          }
          lease.launch(a?.work?a.work.command(cmd):cmd)
        }, artifacts:lease.artifacts?.bind(lease)
      })
      // If interrupted at any point after publication, this revision can only display history.
      publishNew(dir,name(k,p.revision)+'.reserved',reservation(rec));syncDirectory(dir)
      publishNew(dir,name(k,p.revision),encode(rec));syncDirectory(dir)
      a={owner,k:{...k},rec,lease,flow,off:()=>{}};active.set(id,a)
      if(lease.work&&rec.codeScope){
        a.book=createDispatchJournal(dir,{...k,revision:p.revision,runId,...rec.codeScope});a.work=bindWork(lease.work,a.book.trace,()=>!!a&&active.get(id)===a&&lease.live())
      }
      const instance=a
      const update=(op:()=>void)=>{if(active.get(id)!==instance)return;try{op();savePhase(instance)}catch{if(active.get(id)===instance){instance.flow.cancel();savePhase(instance,'failed')}}}
      const off=lease.subscribe({
        observed:(scope,e,t)=>update(()=>{
          flow.observe(scope,e,t)
          if(!instance.work||!isDeepStrictEqual(scope,lease.scope))return
          if(e.type==='deliver'){
            const who=e.task===lease.builder.taskId?'builder':e.task===lease.inspector.taskId?'inspector':undefined
            const d=who==='builder'?flow.currentDelivery():flow.pendingInspection()
            if(who&&d?.pin.deliveryId===e.id&&d.pin.deliverySeq===e.seq)instance.work.seal(who,d)
          }
          if(e.type==='accept'&&e.task===lease.builder.taskId&&t.state==='accepted'&&flow.phase()==='waiting-review'){
            const d=flow.currentDelivery()
            if(d&&d.pin.deliverySeq+1===e.seq)instance.work.seal('builder',d,true)
          }
          const result=flow.result();if(result&&e.type==='accept')instance.work.seal('inspector',result,true)
        }),
        reviewed:artifact=>update(()=>{flow.releaseInspector(artifact)}),
        failed:()=>{if(active.get(id)===instance){flow.cancel();savePhase(instance,'failed')}}
      })
      if(active.get(id)!==instance){off();return status(owner,k)}
      instance.off=off
      if(!flow.start())savePhase(a,'failed');else savePhase(a)
    } catch(e) {
      if(a && active.get(id)===a){a.flow.cancel();if(a.rec.workProtocol&&!a.book)stopTracking(a);else savePhase(a,'failed')}
      else if(!a)lease.close()
      throw e
    }
    return status(owner,k)
  }
  function cancel(owner:number,k:BotConversationKey,runId:string) {
    const p=ports.store.readRelayDraft(k),a=p&&active.get(slot(k,p.revision))
    if(!uuid(runId)||!a||a.rec.runId!==runId||a.owner!==owner)return fail('binding-conflict')
    a.flow.cancel();savePhase(a);return status(owner,k)
  }
  function cancelOwner(owner?:number) {
    let firstError:unknown
    for(const a of [...active.values()])if(owner===undefined||a.owner===owner){
      try{a.flow.cancel();savePhase(a)}catch(e){firstError??=e}
    }
    if(firstError)throw firstError
  }
  function assertEditable(k:BotConversationKey) {
    const p=ports.store.readRelayDraft(k)
    if(p&&active.has(slot(k,p.revision)))fail('binding-conflict')
  }
  // Diagnostics must not evaluate a lease's live(), which can interrupt an expired run.
  function unstartedConfirmedRevision(k:BotConversationKey, diagnosticStore:Store=ports.store):string|null {
    const p=diagnosticStore.readRelayDraft(k)
    if(!p?.confirmed||active.has(slot(k,p.revision)))return null
    return history(diagnosticStore.relayExecutionDirectory(k),k,p.revision)?null:p.revision
  }
  function patch(owner:number,k:BotConversationKey,revision:string,runId:string,version:string){
    if(!uuid(revision)||!uuid(runId)||typeof version!=='string'||version.length!==64||!/^[a-f0-9]+$/u.test(version))return fail('invalid-input')
    const a=active.get(slot(k,revision))
    if(!a||a.owner!==owner||a.rec.runId!==runId||!a.work||!a.lease.live()||ports.store.readRelayDraft(k)?.revision!==revision)return fail('binding-conflict')
    if(!isDeepStrictEqual(history(ports.store.relayExecutionDirectory(k),k,revision),a.rec))return fail('binding-conflict')
    return a.work.patch(version)??fail('binding-conflict')
  }
  // Pure read for transcript chrome. Do not call status(), lease.live(), or recovery from a page read.
  function transcriptRun(dir:string,k:BotConversationKey,rev:string):NonNullable<BotRelayExecutionView['run']> & {ackRole?:'builder'|'inspector'}{
    if(!uuid(rev)||!uuid(k.conversationId))return fail('invalid-input')
    const rec=history(dir,k,rev)
    if(!rec)return fail('not-found')
    const a=active.get(slot(k,rev))
    if(a&&!isDeepStrictEqual(rec,a.rec))return fail('binding-conflict')
    const base={revision:rev,runId:rec.runId,canCancel:false}
    if(!a&&!terminal(rec.phase))return {...base,phase:'interrupted'}
    return {...base,phase:rec.phase,ackRole:a?.flow.acknowledgedRole(),lastDelivery:rec.lastDelivery,resultText:rec.resultText,declineReason:rec.declineReason,
      ...(a?.work?{work:{tasks:a.work.view(),connection:'attached' as const,recovery:'attached' as const,canReadPatch:false}}:{})}
  }
  return {status,start,cancel,patch,cancelOwner,assertEditable,unstartedConfirmedRevision,transcriptRun}
}
