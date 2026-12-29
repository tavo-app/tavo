// One authoritative transcript under the verified Bot/project partition. Its first JSON line is
// a bounded directory header for recent conversations; the second is the transcript. Atomic
// replacement publishes both at once. The renderer cannot set cwd, resume handles, roles or scope.
import {boundDirectedIssue,directedRepair,ISSUE_TEXT_LIMIT} from '../../shared/botDirectedRepair.ts'
import {supportsTextPair} from '../../shared/botTextTransport.ts'
import {workText,type TextWork} from '../../shared/botTextWork.ts'
import {isDeepStrictEqual} from 'node:util'
import {BOT_REHEARSAL_LIMITS} from '../../shared/botRehearsal.ts'
import {PLAN_RUN_TEXT_LIMIT,planNeeds,planRunAt,planRunSucceeded,validPlanRecord,type PlanRecord,type PlanResult,planUuid} from '../../shared/botCoordinatorPlan.ts'
import {randomUUID} from 'node:crypto'
import type {PlanBody} from '../../shared/botCoordinatorPlan.ts'
import fs from 'node:fs'
import path from 'node:path'
import type { BotKey } from '../../shared/projectBot.ts'
import type {
  BotConversation,
  BotConversationKey,
  BotConversationParams,
  BotConversationSummary,
  BotConversationTurn
} from '../../shared/botConversation.ts'
import { validParams, sameParams, modelParams } from './modelParams.ts'
import { sameUsage, validStoredUsage } from './conversationUsage.ts'
import { createRelayDrafts } from './relayDrafts.ts'
import { clampName } from '../../shared/names.ts'
import type { BotRepository } from './identityStore.ts'
import { fail, optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const scopeOk = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const MAX_FILE = 12 * 1024 * 1024,
  HEADER = 2048,
  MAX_INPUT = 16384,
  MAX_REPLY = 131072
const MAX_TURNS = 2048,
  FINISH_RESERVE = MAX_REPLY * 6 + HEADER
const textOk = (v: unknown, n: number): v is string =>
  typeof v === 'string' && v.length <= n && !!v.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
const errorOk = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(v)
const numberOk = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
function fields(v: unknown, keys: string[]): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
    Object.keys(v).every((k) => keys.includes(k))
  )
}
const uuidOk = (x: unknown): x is string => typeof x === 'string' && uuid.test(x)
function base(k: BotConversationKey): BotKey {
  if (!fields(k, ['projectId', 'botId', 'conversationId']) || !uuidOk(k.conversationId)) fail('invalid-input')
  return { projectId: k.projectId, botId: k.botId }
}
const engineOk = (v:unknown):v is string => typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)
function validWork(w:unknown,s:unknown,reply:unknown,error:unknown,usage:unknown):w is TextWork {
  if(!fields(w,['builderId','inspectorId','delivery','review','verdict'])||!uuidOk(w.builderId)||reply!==undefined||usage!==undefined)return false
  if(w.inspectorId!==undefined&&(!uuidOk(w.inspectorId)||w.inspectorId===w.builderId))return false
  if((w.inspectorId!==undefined)!==(w.delivery!==undefined)||(w.delivery!==undefined&&!workText(w.delivery)))return false
  if(s==='answered')return !!w.inspectorId&&workText(w.review)&&['pass','return'].includes(String(w.verdict))&&error===undefined
  return w.review===undefined&&w.verdict===undefined&&(s==='pending'?error===undefined:(s==='failed'||s==='stopped')&&(error===undefined||errorOk(error)))
}
type Attribution = {engine:string; retryOf?:string}
/** 一条请求能不能当「重发」的源：同一对话里没成（失败 / 已停止）、不是成员活、原文相同。原生通道开跑前也照它先核（toolConversation.ts） */
export function retryMatches(source: Pick<BotConversationTurn,'status'|'text'> | undefined, text:unknown):boolean {
  return !!source && !('work' in source && source.work) && (source.status==='failed'||source.status==='stopped') && source.text===text
}
type Outcome = {
  status: 'answered' | 'failed' | 'stopped'
  reply?: string
  error?: string
  proposal?: PlanRecord
  usage?: BotConversationTurn['usage']
}
function validContent(s: unknown, reply: unknown, error: unknown, usage: unknown) {
  return (
    validStoredUsage(usage) &&
    (s === 'answered'
      ? textOk(reply, MAX_REPLY) && error === undefined
      : s === 'failed' || s === 'stopped'
        ? reply === undefined && (error === undefined || errorOk(error))
        : s === 'pending' && reply === undefined && error === undefined && usage === undefined)
  )
}

function titleOf(text: string) {
  // Bound work even for very large grapheme clusters. Never leave a dangling surrogate.
  const title = clampName(Array.from(text.trim()).slice(0, 180).join(''), 64)
  return title || '…'
}
const summary = ({
  projectId,
  botId,
  conversationId,
  title,
  updatedAt
}: BotConversationSummary): BotConversationSummary => ({ projectId, botId, conversationId, title, updatedAt })
function header(data: Buffer, k: BotConversationKey) {
  const i = data.indexOf(10)
  if (i < 0 || i >= HEADER) return fail('damaged')
  let h: unknown
  try {
    h = JSON.parse(data.subarray(0, i).toString('utf8'))
  } catch {
    return fail('damaged')
  }
  if (
    !fields(h, ['v', 'projectId', 'botId', 'conversationId', 'title', 'updatedAt', 'runtimeScope','purpose']) ||
    h.v !== 1 || (h.purpose!==undefined && (h.purpose!=='file-handoff'||h.runtimeScope!==undefined)) ||
    (h.runtimeScope !== undefined && !scopeOk(h.runtimeScope)) ||
    h.projectId !== k.projectId ||
    h.botId !== k.botId ||
    h.conversationId !== k.conversationId ||
    !textOk(h.title, 360) ||
    clampName(h.title, 64) !== h.title ||
    !numberOk(h.updatedAt)
  )
    return fail('damaged')
  return { purpose: h.purpose==='file-handoff' ? 'file-handoff' as const : undefined, head: { ...k, title: h.title, updatedAt: h.updatedAt }, runtimeScope: h.runtimeScope, offset: i + 1 }
}
function decode(data: Buffer, k: BotConversationKey): { conversation: BotConversation; runtimeScope?: string } {
  const { head, purpose, runtimeScope, offset } = header(data, k)
  let turns: unknown
  try {
    turns = JSON.parse(data.subarray(offset).toString('utf8'))
  } catch {
    return fail('damaged')
  }
  if (!Array.isArray(turns) || (purpose ? turns.length!==0 : !turns.length) || turns.length > MAX_TURNS) return fail('damaged')
  const ids = new Map<string,BotConversationTurn>()
  for (const [n, t] of turns.entries()) {
    if (
      !fields(t, ['requestId', 'text', 'createdAt', 'status', 'reply', 'error', 'usage', 'params', 'engine', 'retryOf', 'work','proposal']) ||
      !validParams(t.params) ||
      (t.engine !== undefined && !engineOk(t.engine)) ||
      (t.retryOf !== undefined && (!(t.engine && uuidOk(t.retryOf)) || !retryMatches(ids.get(t.retryOf), t.text))) ||
      !uuidOk(t.requestId) ||
      ids.has(t.requestId) ||
      !textOk(t.text, MAX_INPUT) ||
      !numberOk(t.createdAt) ||
      !(t.work===undefined?validContent(t.status,t.reply,t.error,t.usage):(supportsTextPair(t.engine) && t.retryOf===undefined && validWork(t.work,t.status,t.reply,t.error,t.usage))) ||
      (t.proposal!==undefined&&(!supportsTextPair(t.engine)||!!t.work||t.status!=='answered'||!validPlanRecord(t.proposal)||t.proposal.body.title!==t.reply||
        (['offered','running','paused'].includes(t.proposal.phase)&&n!==turns.length-1))) ||
      (t.status === 'pending' && n !== turns.length - 1)
    )
      return fail('damaged')
    ids.set(t.requestId, t as unknown as BotConversationTurn)
  }
  return { conversation: { ...head, ...(purpose&&{purpose}), turns: turns as BotConversationTurn[] }, runtimeScope }
}
function encoded(c: BotConversation, runtimeScope?: string, openingGrant=0) {
  const raw = JSON.stringify({ v: 1, ...summary(c), runtimeScope, purpose:c.purpose }) + '\n' + JSON.stringify(c.turns) + '\n'
  const p=c.turns.at(-1)?.proposal
  let reserve=0
  if(p?.body.format==='workflow-dag-v1'&&p.phase==='running'){
    // An approval is not a reservation for every future receipt. Guarantee room before
    // admitting each concurrent seat; release it as soon as its actual result is sealed.
    const live=p.runs.filter(r=>r.state==='running')
    const count=Math.max(live.length,Math.min(openingGrant,BOT_REHEARSAL_LIMITS.parallel))
    // The old review and its archive header each retain a bounded issue; reserve both before a send.
    const issueAllowance=p.repairVersion===1?2*(2*ISSUE_TEXT_LIMIT*6+192):0
    reserve=128+count*(PLAN_RUN_TEXT_LIMIT*6+192+issueAllowance)-live.reduce((bytes,r)=>bytes+Buffer.byteLength(JSON.stringify(r))+1,0)
  }

  if (Buffer.byteLength(raw)+reserve > MAX_FILE) fail('storage-failed')
  return raw
}

function stopOpenRuns(p:PlanRecord){
  for(const run of p.runs)if(run.state==='running')run.state='stopped'
}
type IndexedEvent={index:number;id:string;result:PlanResult;automatic?:true}
/** Operates on a freshly decoded copy. The owner writes the whole journal atomically only after full validation. */
function advanceWorkflow(p:PlanRecord,e:IndexedEvent,owns:boolean){
  if(!p.workflow||!p.budget||e.automatic||p.phase!=='running'||!owns)return fail('binding-conflict')
  const {index,id,result}=e
  if(!planUuid(id)||!Number.isSafeInteger(index)||index<0||index>=p.body.steps.length||
    !fields(result,p.repairVersion===1?['state','text','issue']:['state','text'])||(result.issue!==undefined&&result.state!=='returned'))return fail('invalid-input')
  const run=planRunAt(p,index)
  if(result.state==='running'){
    if(result.text!==undefined||run||p.runs.length+2*(p.repairs?.length??0)>=p.budget.limit||p.runs.some(r=>r.id===id)||p.repairs?.some(h=>h.prior.some(r=>r.id===id))||p.runs.filter(r=>r.state==='running').length>=BOT_REHEARSAL_LIMITS.parallel||
      !planNeeds(p.body,index).every(i=>planRunSucceeded(planRunAt(p,i)?.state)))return fail('binding-conflict')
    p.runs.push({index,id,state:'running'})
    p.phase='running'
  }else{
    if(run?.state!=='running'||run.id!==id||((planRunSucceeded(result.state)||result.state==='returned')&&!run.submitted))return fail('binding-conflict')
    const {issue,...outcome}=result
    Object.assign(run,outcome)
    if(p.repairVersion===1&&result.state==='returned'&&boundDirectedIssue(p.body,index,issue)){
      run.issue={...issue}
      const repair=directedRepair(p,index)
      if(repair){
        p.repairs=[repair]
        p.runs=p.runs.filter(r=>r.index!==index&&r.index!==repair.target)
        p.phase='paused';p.budget.limit=p.budget.spent
        return
      }
    }
    if(result.state==='returned'||result.state==='failed'||result.state==='stopped'){
      p.phase=result.state
      stopOpenRuns(p)
    }else if(p.runs.length===p.body.steps.length&&p.runs.every(r=>planRunSucceeded(r.state)))p.phase='done'
  }
}
export function createConversationStore(repo: BotRepository,recover=true) {
  // There is one Electron main per profile (requestSingleInstanceLock) and one store per registration.
  // Synchronous begin->publish precedes engine admission. A new host never owns an old pending turn.
  const active = new Map<string, string>()
  let lastTime = 0
  const tick = (prev = 0) => (lastTime = Math.max(Date.now(), prev + 1, lastTime + 1))
  const name = (k: BotConversationKey) => k.conversationId + '.jsonl'
  function load(dir: string, k: BotConversationKey, writeRecovery=true) {
    const bytes = optional(() => readOwned(dir, name(k), MAX_FILE))
    if (!bytes) {
      if (active.has(path.join(dir, name(k)))) return fail('binding-conflict')
      return null
    }
    const stored = decode(bytes, k),
      c = stored.conversation,
      last = c.turns.at(-1)!
    if (recover && last?.status === 'pending' && active.get(path.join(dir, name(k))) !== last.requestId) {
      last.status = 'stopped'
      last.error = 'interrupted'
      // Recover lazily, without moving an old conversation up the recent list or starting any work.
      if(writeRecovery)replaceOwned(dir, name(k), encoded(c, stored.runtimeScope))
    }
    const p=last?.proposal
    if(recover&&p?.phase==='running'&&active.get(path.join(dir,name(k)))!==p.rev){
      // A closed local boundary can be resumed explicitly; a live attempt is uncertain.
      // Burn any unused permission on restart; never replay a submitted or interrupted node.
      if(p.budget&&p.runs.every(run=>planRunSucceeded(run.state))){
        p.phase='paused';p.budget.limit=p.budget.spent
      }else{stopOpenRuns(p);p.phase='stopped'}
      if(writeRecovery)replaceOwned(dir,name(k),encoded(c,stored.runtimeScope))
    }
    return stored
  }
  function list(key: BotKey): BotConversationSummary[] {
    const dir = repo.conversationDirectory(key)
    if (!dir) return []
    const rows = fs
      .readdirSync(dir)
      .filter((n) => n.endsWith('.jsonl') && uuidOk(n.slice(0, -6)))
      .map((n) => {
        const k = { ...key, conversationId: n.slice(0, -6) }
        return header(readOwned(dir, n, MAX_FILE, HEADER), k).head
      })
    return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.conversationId.localeCompare(b.conversationId))
  }
  function read(k: BotConversationKey, mode:'recover'|'observe'='recover'): BotConversation | null {
    const dir = repo.conversationDirectory(base(k))
    return dir ? (load(dir, k,mode==='recover')?.conversation ?? null) : null
  }
  // Main-only destination identity, never returned in renderer/IPC payloads.
  function target(k: BotConversationKey): string | null {
    const dir = repo.conversationDirectory(base(k))
    if (!dir) return null
    const bytes = optional(() => readOwned(dir, name(k), MAX_FILE, HEADER))
    return bytes ? (header(bytes, k).runtimeScope ?? null) : null
  }
  function begin(
    k: BotConversationKey,
    requestId: string,
    text: string,
    runtimeScope?: string,
    selection?: BotConversationParams,
    attribution?: Attribution,
    work?: Pick<TextWork,'builderId'>,
    /** The destination this turn may leave; the caller has already applied conversationDestination.ts. */
    from?: string
  ) {
    const params = modelParams(selection)
    const b = base(k)
    if (attribution !== undefined && (!fields(attribution,['engine','retryOf']) || !engineOk(attribution.engine) ||
      (attribution.retryOf !== undefined && !uuidOk(attribution.retryOf)))) fail('invalid-input')
    if(work!==undefined && (!attribution||!supportsTextPair(attribution.engine)||attribution.retryOf!==undefined||
      !fields(work,['builderId'])||!uuidOk(work.builderId)))fail('invalid-input')
    const retryOf = attribution?.retryOf
    if (!uuidOk(requestId) || !textOk(text, MAX_INPUT) || (runtimeScope !== undefined && !scopeOk(runtimeScope)))
      fail('invalid-input')
    const dir = repo.conversationDirectory(b, true)!,
      file = name(k),
      owner = path.join(dir, file)
    const stored = load(dir, k),
      old = stored?.conversation,
      dup = old?.turns.find((t) => t.requestId === requestId)
    if (old?.purpose==='file-handoff') fail('binding-conflict')
    if (stored && stored.runtimeScope !== runtimeScope && (!from || !runtimeScope || stored.runtimeScope !== from))
      fail('engine-changed')
    if (old && dup) {
      if (dup.work?.builderId!==work?.builderId || dup.text !== text || !sameParams(dup.params, params) || dup.retryOf !== retryOf ||
        (attribution && dup.engine !== attribution.engine)) fail('binding-conflict')
      return { conversation: old, fresh: false }
    }
    if (retryOf && !retryMatches(old?.turns.find(t=>t.requestId===retryOf), text)) fail('invalid-input')
    if (old && old.turns.at(-1)?.status === 'pending') fail('binding-conflict')
    if (old && old.turns.length >= MAX_TURNS) fail('storage-failed')
    const priorPlan=old?.turns.at(-1)?.proposal
    if(priorPlan?.phase==='running'||priorPlan?.phase==='paused')fail('binding-conflict')
    if(priorPlan?.phase==='offered'){priorPlan.phase='superseded';delete priorPlan.routePending}
    const now = tick(old?.updatedAt)
    const conversation: BotConversation = old ?? { ...k, title: titleOf(text), updatedAt: now, turns: [] }
    conversation.updatedAt = now
    conversation.turns.push({
      requestId,
      text,
      status: 'pending',
      ...(work ? {work:{builderId:work.builderId}} : {}),
      ...(attribution ? {engine:attribution.engine} : {}),
      ...(retryOf ? {retryOf} : {}),
      createdAt: now,
      ...(Object.keys(params).length ? { params } : {})
    })
    const raw = encoded(conversation, runtimeScope)
    if (Buffer.byteLength(raw) + FINISH_RESERVE > MAX_FILE) fail('storage-failed')
    if (old) replaceOwned(dir, file, raw)
    else publishNew(dir, file, raw)
    active.set(owner, requestId)
    return { conversation, fresh: true }
  }
  function finish(k: BotConversationKey, requestId: string, o: Outcome): BotConversation {
    const dir = repo.conversationDirectory(base(k))
    if (
      !uuidOk(requestId) ||
      !fields(o, ['status', 'reply', 'error', 'usage','proposal']) ||
      !['answered', 'failed', 'stopped'].includes(o.status) ||
      !validContent(o.status, o.reply, o.error, o.usage)
    )
      return fail('invalid-input')
    if (!dir) return fail('not-found')
    const stored = load(dir, k),
      c = stored?.conversation,
      t = c?.turns.find((v) => v.requestId === requestId)
    if (!c || !t) return fail('not-found')
    if (t.work) return fail('binding-conflict')
    if(o.proposal!==undefined&&(!validPlanRecord(o.proposal)||!supportsTextPair(t.engine)||o.status!=='answered'||o.reply!==o.proposal.body.title||o.proposal.phase!=='offered'))return fail('invalid-input')
    if (t.status !== 'pending') {
      if (
        t.status !== o.status ||
        t.reply !== o.reply || !isDeepStrictEqual(t.proposal,o.proposal) ||
        t.error !== o.error ||
        !sameUsage(o.usage, t.usage)
      )
        fail('binding-conflict')
      return c
    }
    const owner = path.join(dir, name(k))
    if (active.get(owner) !== requestId) return fail('binding-conflict')
    Object.assign(t, o)
    c.updatedAt = tick(c.updatedAt)
    try {
      replaceOwned(dir, name(k), encoded(c, stored?.runtimeScope))
    } finally {
      // The engine is done even if storage failed. Reopen can then show interruption
      // instead of permanently treating an uncommitted response as live.
      active.delete(owner)
    }
    return c
  }
  // Only the main process can advance the most recent frozen revision, never a renderer-supplied task.
  function advancePlan(k:BotConversationKey,source:string,rev:string,event:'dismissed'|'failed'|'stopped'|'paused'|{grant:number}|{submit:number;id:string}|IndexedEvent){
    const dir=repo.conversationDirectory(base(k));if(!dir)return fail('not-found')
    const stored=load(dir,k),c=stored?.conversation,t=c?.turns.at(-1),p=t?.proposal,owner=path.join(dir,name(k))
    if(!c||!p||t?.requestId!==source||p.rev!==rev)return fail('binding-conflict')
    let openingGrant=0
    if(typeof event==='object'&&'grant' in event){
      if(!fields(event,['grant'])||!p.workflow||!p.body.format||(p.phase!=='offered'&&p.phase!=='paused')||active.has(owner))return fail('binding-conflict')
      if(!Number.isSafeInteger(event.grant)||event.grant<1||event.grant>p.body.steps.length-p.runs.length)return fail('invalid-input')
      const spent=p.budget?.spent??0;openingGrant=event.grant
      p.budget={limit:spent+openingGrant,spent};p.phase='running'
    }else if(typeof event==='object'&&'submit' in event){
      if(!fields(event,['submit','id'])||!p.budget||p.phase!=='running'||active.get(owner)!==rev||p.budget.spent>=p.budget.limit)return fail('binding-conflict')
      const r=planRunAt(p,event.submit);if(r?.state!=='running'||r.id!==event.id||r.submitted)return fail('binding-conflict')
      r.submitted=true;p.budget.spent++
    }else if(event==='paused'){
      if(!p.budget||p.phase!=='running'||active.get(owner)!==rev||p.budget.spent!==p.budget.limit||
        p.body.steps.length===p.runs.length||p.runs.some(r=>!planRunSucceeded(r.state)))return fail('binding-conflict')
      p.phase='paused'
    }else if(event==='stopped'&&p.phase==='paused'){
      if(!p.budget||active.has(owner))return fail('binding-conflict');p.phase='stopped'
    }else if(event==='dismissed'){
      if(p.phase!=='offered')return fail('binding-conflict');p.phase='dismissed'
    }else if(typeof event==='string'){
      if(p.phase!=='running'||active.get(owner)!==rev)return fail('binding-conflict')
      if(p.body.format==='workflow-dag-v1')stopOpenRuns(p)
      else {const run=p.runs.at(-1);if(run?.state==='running')run.state=event}
      p.phase=event
    }else if(p.body.format==='workflow-dag-v1'){
      advanceWorkflow(p,event,active.get(owner)===rev)
    }else{
      const {index,id,result}=event,initial=p.phase==='offered'&&index===0&&result.state==='running'
      if(initial){delete p.reviewReason;delete p.routePending;if(event.automatic&&p.origin!=='direct')p.origin='automatic'}
      if(!initial&&(p.phase!=='running'||active.get(owner)!==rev))return fail('binding-conflict')
      if(!planUuid(id)||!Number.isSafeInteger(index)||index<0||index>=p.body.steps.length)return fail('invalid-input')
      if(result.state==='running'){
        if(index!==p.runs.length)return fail('binding-conflict');p.runs.push({id,state:'running'});p.phase='running'
      }else{
        const run=p.runs[index];if(index!==p.runs.length-1||run?.state!=='running'||run.id!==id)return fail('binding-conflict')
        Object.assign(run,result);p.phase=result.state==='returned'||result.state==='failed'||result.state==='stopped'?result.state:index===p.body.steps.length-1?'done':'running'
      }
    }
    if(!validPlanRecord(p))return fail('invalid-input')
    c.updatedAt=tick(c.updatedAt);replaceOwned(dir,name(k),encoded(c,stored?.runtimeScope,openingGrant))
    if(p.phase==='running')active.set(owner,rev);else active.delete(owner)
    return c
  }
  // Editing a still-unspent offer always replaces its revision. No prior grant or live context is reusable.
  function reviseOffer(k:BotConversationKey,source:string,rev:string,body:PlanBody,config?:{rev:string;workers:NonNullable<PlanRecord['workers']>}){
    const dir=repo.conversationDirectory(base(k));if(!dir)return fail('not-found')
    const st=load(dir,k),c=st?.conversation,t=c?.turns.at(-1),p=t?.proposal
    if(!c||!t||!p||t.requestId!==source||p.rev!==rev||p.phase!=='offered'||p.routePending||p.runs.length||p.origin||
      body.title!==p.body.title||body.task!==p.body.task)return fail('binding-conflict')
    // A legacy one/two-worker recipe may have come from semantic matching. Its pointer is not
    // provenance for a larger graph; changing format requires a fresh explicit library offer.
    if(body.format!==p.body.format||p.workers&&!config||config?.rev===p.rev)return fail('binding-conflict')
    const next={...p,body,rev:config?.rev??randomUUID(),...(config?{workers:config.workers}:{})}
    if(!validPlanRecord(next))return fail('invalid-input')
    t.proposal=next;c.updatedAt=tick(c.updatedAt);replaceOwned(dir,name(k),encoded(c,st?.runtimeScope));return c
  }
  /** Host-only metadata for an unspent proposal. No API accepts routing decisions from a renderer. */
  function markReview(k:BotConversationKey,source:string,rev:string,reason:NonNullable<PlanRecord['reviewReason']>){
    const dir=repo.conversationDirectory(base(k));if(!dir)return fail('not-found')
    const st=load(dir,k),c=st?.conversation,t=c?.turns.at(-1),p=t?.proposal
    if(!c||!p||p.rev!==rev||t?.requestId!==source||p.phase!=='offered')return fail('binding-conflict')
    if(p.reviewReason===reason&&!p.routePending)return c
    delete p.routePending
    p.reviewReason=reason;if(!validPlanRecord(p))return fail('invalid-input')
    c.updatedAt=tick(c.updatedAt);replaceOwned(dir,name(k),encoded(c,st?.runtimeScope));return c
  }
  // Main-only CAS. Commit the exact delivery before the second worker can receive it.
  function recordWork(k:BotConversationKey,id:string,step:
    {inspectorId:string;delivery:string}|{verdict:'pass'|'return';review:string}|{stop:'failed'|'stopped';error:string}):BotConversation {
    const dir=repo.conversationDirectory(base(k))
    if(!dir)return fail('not-found')
    const stored=load(dir,k),c=stored?.conversation,t=c?.turns.at(-1),owner=path.join(dir,name(k))
    if(!c||!t?.work||t.status!=='pending'||t.requestId!==id||active.get(owner)!==id)return fail('binding-conflict')
    if('stop' in step){t.status=step.stop;t.error=step.error}
    else if('inspectorId' in step){
      if(t.work.inspectorId)return fail('binding-conflict')
      Object.assign(t.work,step)
    }else{
      if(!t.work.inspectorId)return fail('binding-conflict')
      t.work.review=step.review;t.work.verdict=step.verdict;t.status='answered'
    }
    if(!validWork(t.work,t.status,t.reply,t.error,t.usage))return fail('invalid-input')
    c.updatedAt=tick(c.updatedAt)
    try{replaceOwned(dir,name(k),encoded(c,stored?.runtimeScope))}
    finally{if(t.status!=='pending')active.delete(owner)}
    return c
  }
  // Called only by the explicit file-workspace action. Merely opening a Bot never creates a transcript.
  function prepareFileConversation(k:BotConversationKey,title:string):BotConversation {
    if(!textOk(title,360)||titleOf(title)!==title)return fail('invalid-input')
    const dir=repo.conversationDirectory(base(k),true)!,previous=load(dir,k)?.conversation
    if(previous)return previous.purpose==='file-handoff'?previous:fail('binding-conflict')
    if(fs.readdirSync(dir).some(n=>n.startsWith(k.conversationId+'.')))return fail('binding-conflict')
    const c:BotConversation={...k,title,updatedAt:tick(),purpose:'file-handoff',turns:[]}
    publishNew(dir,name(k),encoded(c));return c
  }
  function relayExecutionDirectory(k: BotConversationKey) {
    const dir = repo.conversationDirectory(base(k))
    if (!dir) return fail('not-found')
    // Verify the existing transcript without load(): reading a proposal must not recover or
    // mutate a pending chat turn owned by another incarnation of the host.
    decode(readOwned(dir, name(k), MAX_FILE), k)
    return dir
  }
  function historyIndex(k: BotConversationKey) {
    const dir = repo.conversationDirectory(base(k))
    if (!dir) return null
    return {
      dir,
      title(conversationId:string) {
        if (!uuidOk(conversationId)) return fail('invalid-input')
        const source = {...k, conversationId}
        const bytes = optional(() => readOwned(dir,name(source),MAX_FILE,HEADER))
        return bytes ? header(bytes,source).head.title : null
      }
    }
  }
  return { list, read, target, begin, finish, advancePlan, reviseOffer, markReview, recordWork, prepareFileConversation, relayExecutionDirectory, historyIndex, ...createRelayDrafts(relayExecutionDirectory,(k,id)=>!!read(k)?.turns.some(t=>t.requestId===id)) }
}
