import {CLAUDE_AGENT_ID} from '../../shared/agentIds.ts'
// Main-process-only. The dialog approves the frozen native launch plan; the renderer's proposal
// is only an optimistic witness. Neither a project file nor a receipt can restore this object.
import { realpathSync, statSync } from 'node:fs'
import { withRelayDeadline } from './relayDeadline.ts'
import { isAbsolute, normalize } from 'node:path'
import {exactRelayClaudeModel, relayDigest, type RelayClaudeBilling} from './relayClaudeChannel.ts'
import { safeArtifactNames } from './relayArtifacts.ts'
import { isDeepStrictEqual } from 'node:util'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayProposal } from '../../shared/botRelayProposal.ts'
import { createRelayParentRegistry, type RelayParentHandle, type RelayParentScope } from './relayParent.ts'

type ParentOwner = Parameters<ReturnType<typeof createRelayParentRegistry>['claim']>[1]
export interface RelayApprovalOwner extends ParentOwner {
  on(event: 'did-start-navigation', fn:(details:{isMainFrame:boolean;isSameDocument:boolean})=>void):unknown
  removeListener(event:'destroyed'|'render-process-gone',fn:()=>void):unknown
  removeListener(event:'did-start-navigation',fn:(details:{isMainFrame:boolean;isSameDocument:boolean})=>void):unknown
}
export interface RelayStartWorker {
  role:'builder'|'inspector'
  label:string
  cli:string
  model:string
  sandbox:string
  workspace:string
  /** Digest of the entire effective contract, including launch configuration and execution boundary.
   * Not the role ID, prompt name, or a renderer-provided fingerprint. */
  policyHash:string
  /** Enforceable per-role ceiling, not a token estimate. No delegation allowance may escape this cap. */
  limitUsd:number
}
export type RelayClaudeDelivery={readonly baseCommit:string;readonly files:readonly string[];readonly protocol:'claude-single-edit-v1';
  readonly claude:string;readonly bindingId:string;readonly authorityId:string;readonly billing:RelayClaudeBilling}
type FixtureDelivery={readonly baseCommit:string; readonly files:readonly string[]; readonly programSha256:string; readonly node:string}
export interface RelayStartFacts {
  key:BotConversationKey
  proposal:BotRelayProposal
  projectRoot:string
  projectLabel:string
  accountScope:string
  accountLabel:string
  /** A distinct private capability. A text-only grant can never authorize project files. */
  codeDelivery?:FixtureDelivery|RelayClaudeDelivery
  workers:readonly [RelayStartWorker,RelayStartWorker]
}
export interface RelayStartPorts {
  /** Re-read confirmed proposal, native project binding, effective roles and verified account.
   * May run a fresh local identity check. Cancel that check when the signal aborts.
   * Must not dispatch, debit or create a workspace. */
  resolve(w:RelayApprovalOwner,k:BotConversationKey,signal:AbortSignal):Promise<RelayStartFacts|null>
  /** Synchronous, live native check. If the identity/config cannot currently be verified, return null.
   * Never synthesize this from the arguments captured before the approval dialog. */
  current(w:RelayApprovalOwner,k:BotConversationKey):RelayStartFacts|null
  /** Independent host sheet bound to w, not a renderer reply. Pass signal to the dialog so it closes on expiry/navigation. */
  ask(w:RelayApprovalOwner, facts:Readonly<RelayStartFacts>,signal:AbortSignal):Promise<boolean>
  now?():number
}
export interface RelayStartGrant {
  /** Deep-frozen plan that the user saw; in-process use only. */
  readonly facts:Readonly<RelayStartFacts>
  /** Bind the existing approval exactly once, to the run ID freshly allocated by the host. */
  claim(runId:string):RelayParentHandle|null
  close():void
}
const uuid4=(s:unknown):s is string=>typeof s==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)
const digest=(s:unknown):s is string=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s)
const safeLabel=(s:unknown,n=256):s is string=>typeof s==='string' && !!s.trim() && s.length<=n && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(s)
const field=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s.length<=2048 && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(s)
const keyOK=(k:BotConversationKey)=>k && /^[\w-]{1,80}$/.test(k.projectId) && uuid4(k.botId) && uuid4(k.conversationId)
const money=(n:unknown): n is number=>typeof n==='number' && Number.isFinite(n) && n>=0 && Number.isSafeInteger(Math.round(n*1e6)) && Math.round(n*1e6)/1e6===n
const sameKey=(a:BotConversationKey,b:BotConversationKey)=>a.projectId===b.projectId && a.botId===b.botId && a.conversationId===b.conversationId
const codeRuns=new WeakMap<RelayStartGrant,{runId:string;parent:RelayParentHandle}>()
/** In-process proof of the actual claimed capability; plan-shaped data or a parent ID alone is not authority. */
export function ownsRelayCodeRun(grant:RelayStartGrant,runId:string,parentId:string):boolean {
  const claim=codeRuns.get(grant)
  return !!claim && claim.runId===runId && claim.parent.parentId===parentId && claim.parent.live()
}
type FactsSnapshot={facts:RelayStartFacts; diskId:string; nodeIdentity?:string}
type CodeDelivery=NonNullable<RelayStartFacts['codeDelivery']>
function validCodeFields(c:CodeDelivery):boolean {
  if(!c||typeof c.baseCommit!=='string'||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(c.baseCommit)||/^0+$/.test(c.baseCommit)||!safeArtifactNames(c.files))return false
  const binary=(s:unknown):s is string=>safeLabel(s,4096)&&isAbsolute(s)&&normalize(s)===s
  if('protocol' in c)return Object.keys(c).length===7&&c.protocol==='claude-single-edit-v1'&&c.files.length===1&&binary(c.claude)&&
    uuid4(c.bindingId)&&relayDigest(c.authorityId)&&c.billing==='offline-protocol'
  return Object.keys(c).length===4&&digest(c.programSha256)&&!/^0+$/.test(c.programSha256)&&binary(c.node)
}

function snapshot(k:BotConversationKey,seen:BotRelayProposal,f:RelayStartFacts|null):FactsSnapshot|null {
  if(!f || !keyOK(f.key) || !sameKey(k,f.key) || !isDeepStrictEqual(f.proposal,seen))return null
  const p=f.proposal,cap=p?.details?.budgetUsd
  if(!p?.confirmed || p.confirmed!==true || !uuid4(p.revision) || p.builder!=='builder' || p.inspector!=='inspector' ||
    p.waitFor!=='accepted-builder-delivery' || !money(cap) || ![p.details.scope,p.details.deliverable,p.details.acceptance].every(field) ||
    !digest(f.accountScope) || !safeLabel(f.accountLabel) || !safeLabel(f.projectLabel) ||
    !safeLabel(f.projectRoot,4096) || !isAbsolute(f.projectRoot) || !Array.isArray(f.workers) || f.workers.length!==2)return null
  let micros=0
  for (const [i,r] of f.workers.entries()){
    if(!r || r.role!==(i===0?'builder':'inspector') || ![r.label,r.model,r.cli,r.sandbox,r.workspace].every(v=>safeLabel(v,1024)) ||
      !digest(r.policyHash)||!money(r.limitUsd))return null
    micros+=Math.round(r.limitUsd*1e6)
  }
  if(!Number.isSafeInteger(micros) || micros>Math.round(cap*1e6))return null
  const st=statSync(f.projectRoot,{bigint:true});if(!st.isDirectory() || st.ino<=0n)return null
  let nodeIdentity:string|undefined
  if(f.codeDelivery!==undefined){
    const c=f.codeDelivery
    if(!validCodeFields(c))return null
    const binary='protocol' in c?c.claude:c.node
    if(realpathSync(binary)!==binary)return null
    if('protocol' in c&&f.workers.some(w=>w.cli!==CLAUDE_AGENT_ID||!exactRelayClaudeModel(w.model)||
      w.limitUsd!==0))return null
    const n=statSync(binary,{bigint:true})
    if(!n.isFile() || n.ino<=0n)return null
    nodeIdentity=[n.dev,n.ino,n.size,n.ctimeNs,n.mtimeNs].join(':')
  }
  // Copy before calling the host or displaying anything: even shared mutable objects changing while
  // a sheet is open must not modify what was originally reviewed. Deep-freeze the copy for the UI.
  return {facts:freezeCopy(f), diskId:st.dev+':'+st.ino, ...(nodeIdentity?{nodeIdentity}:{})}
}
function freezeCopy<T>(x:T):T {
  const copy=structuredClone(x)
  function lock(v:unknown){if(v && typeof v==='object'){for(const a of Object.values(v))lock(a);Object.freeze(v)}}
  lock(copy);return copy
}
const CLAIM_WINDOW_MS=60_000, NATIVE_LOOKUP_MS=10_000, SHEET_MS=300_000

export function createRelayStartApprovals(ports:RelayStartPorts) {
  const active=new Map<string,()=>void>()
  const now=ports.now??(()=>performance.now())
  let disposed=false
  async function approve(w:RelayApprovalOwner,rawKey:BotConversationKey,rawSeen:BotRelayProposal):Promise<RelayStartGrant|null> {
    if (disposed || !w || !Number.isSafeInteger(w.id) || w.id<=0 || w.isDestroyed() || !keyOK(rawKey) || !rawSeen?.confirmed || !uuid4(rawSeen.revision))return null
    const k=freezeCopy(rawKey), seen=freezeCopy(rawSeen), slot=JSON.stringify([k.projectId,k.botId,k.conversationId])
    if(active.has(slot))return null
    const life=new AbortController()
    let issued:RelayStartGrant|undefined
    let closed=false,registry:ReturnType<typeof createRelayParentRegistry>|undefined
    const nav=(d:{isMainFrame:boolean;isSameDocument:boolean})=>{if(d.isMainFrame && !d.isSameDocument)close()}
    function close(){
      if(closed)return
      closed=true
      if(issued)codeRuns.delete(issued)
      life.abort()
      if(active.get(slot)===close)active.delete(slot)
      registry?.dispose()
      w.removeListener('did-start-navigation',nav)
      w.removeListener('destroyed',close);w.removeListener('render-process-gone',close)
    }
    active.set(slot,close)
    let keep=false
    try {
      w.once('destroyed',close);w.once('render-process-gone',close);w.on('did-start-navigation',nav)
      const open=()=>!closed && !disposed && !w.isDestroyed() && active.get(slot)===close
      if(!open())return null
      const initial=snapshot(k,seen,await withRelayDeadline(life.signal,NATIVE_LOOKUP_MS,s=>ports.resolve(w,k,s)))
      if(!initial || !open())return null
      const current=()=>open() && isDeepStrictEqual(initial,snapshot(k,seen,ports.current(w,k)))
      if(!current() || await withRelayDeadline(life.signal,SHEET_MS,s=>ports.ask(w,initial.facts,s))!==true || !open())return null
      const again=snapshot(k,seen,await withRelayDeadline(life.signal,NATIVE_LOOKUP_MS,s=>ports.resolve(w,k,s)))
      if(!isDeepStrictEqual(initial,again) || !current())return null
      const ticket=Object.freeze({}), approvedAt=now()
      let boundRun:string|undefined, used=false
      registry=createRelayParentRegistry({
        current(scope,window){
          if(window!==w || scope.runId!==boundRun || scope.revision!==seen.revision || !sameKey(k,scope) || !current())return null
          return {owner:w,scope,accountScope:initial.facts.accountScope,projectRoot:initial.facts.projectRoot,approval:ticket}
        },
        consume(_scope,window,grant){
          if(used || window!==w || grant!==ticket || !current())return false
          // This consumes only the volatile human answer. Existing relayExecution must still
          // durably publish the revision slot and per-role claim BEFORE spending/launch.
          used=true;return true
        }
      })
      const grant:RelayStartGrant=Object.freeze({
        facts:initial.facts,
        claim(runId:string){
          if(boundRun || !uuid4(runId) || !open())return null
          boundRun=runId
          const elapsed=now()-approvedAt
          if(!Number.isFinite(elapsed) || elapsed<0 || elapsed>CLAIM_WINDOW_MS){close();return null}
          const scope:RelayParentScope={...k,revision:seen.revision,runId}
          const parent=registry!.claim(scope,w)
          if(!parent){close();return null}
          const handle=Object.freeze({parentId:parent.parentId,live(){
            if(parent.live())return true
            close();return false
          },close})
          if(initial.facts.codeDelivery)codeRuns.set(grant,{runId,parent:handle})
          return handle
        },close
      })
      issued=grant;keep=true;return grant
    }catch{return null}
    finally{if(!keep)close()}
  }
  return {approve,dispose(){disposed=true;for(const end of [...active.values()])end()}}
}
export interface RelayDialogWords {
  title:string;message:string;start:string;cancel:string;project:string;account:string;scope:string;deliverable:string;
  acceptance:string;budget:string;revision:string;role:string;model:string;sandbox:string;workspace:string;limit:string
  baseCommit?:string;allowedFile?:string
  claudeProtocol?:{mode:string;localOnly:string;scope:string;exchangeLimit:string}
}
/** For Electron dialog.showMessageBox(owningWindow,...). No secrets or account fingerprints are shown.
 * Keep all labels translated by the caller. Quotes and escaped newlines distinguish user data from labels. */
export function relayStartDialogOptions(facts:Readonly<RelayStartFacts>,w:RelayDialogWords) {
  const p=facts.proposal
  const item=(label:string,v:string)=>label+': '+JSON.stringify(v).replace(/[\u2028\u2029]/g,c=>c==='\u2028'?'\\u2028':'\\u2029')
  const codeLines:string[]=[]
  if(facts.codeDelivery!==undefined){
    const c=facts.codeDelivery
    if(!validCodeFields(c)||!safeLabel(w.baseCommit)||!safeLabel(w.allowedFile))throw new Error('Incomplete code approval')
    if('protocol' in c){
      const d=w.claudeProtocol
      if(!d||![d.mode,d.localOnly,d.scope,d.exchangeLimit].every(s=>safeLabel(s,1024)))throw Error('Incomplete Claude protocol approval')
      codeLines.push(item(d.mode,d.localOnly),item(w.sandbox,d.scope),item(d.exchangeLimit,'2'))
    }
    codeLines.push(item(w.baseCommit,c.baseCommit),...c.files.map(name=>item(w.allowedFile!,name)))
  }
  const detail=[item(w.project,facts.projectLabel),item(w.workspace,facts.projectRoot),item(w.account,facts.accountLabel),
    item(w.scope,p.details.scope),item(w.deliverable,p.details.deliverable),item(w.acceptance,p.details.acceptance),
    item(w.budget,'USD '+p.details.budgetUsd),item(w.revision,p.revision),...codeLines,
    ...facts.workers.flatMap(r=>['',item(w.role,r.label),item(w.model,r.cli+' / '+r.model),item(w.sandbox,r.sandbox),item(w.workspace,r.workspace),item(w.limit,'USD '+r.limitUsd)])].join('\n')
  return {type:'question' as const,title:w.title,message:w.message,detail,buttons:[w.cancel,w.start],cancelId:0,defaultId:0,noLink:true}
}
