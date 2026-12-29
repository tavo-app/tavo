import { cleanText, validRemote, validBranch, validCommit } from '../../shared/roomCards.ts'
import { stripMarkersDeep, validTaskLink, TASK_LIMITS, TASK_STATES, type Task, type TaskEntry, type TaskAnchor } from '../../shared/roomTasks.ts'
import { currentReviewIdentity, taskTimelineOf } from '../../shared/roomTasksV3.ts'
import type { BoundTaskBase, BoundTaskComment, BoundTaskAnchor, BoundTaskRef, BoundTaskProject, BoundTaskGit, BoundTaskReadResult, RoomRefusal, ResolvedScope, ScopeStamp } from '../../shared/roomAgent.ts'
import { taskViewFor } from './tasksCore.ts'
import type { TrustedContext } from './agentScope.ts'
import { sameReadScope, type ReadSource, type ReceiptResult } from './readReceipts.ts'
const RAW_MAX = 16384, BODY_MAX = 8000, METADATA_MAX = 64 * 1024
class ReadLimit extends Error {}
class ReadInput extends Error {}
/** Admission is before cleanText/stripMarkersDeep/Array.from. Refuse rather than pass a
 * raw-clipped half-comment off as a fully read comment. Hidden fields never reach here.
 * The 16-iteration cap only bounds how close the result gets to cleanText+stripMarkersDeep's
 * fixed point; it is not what keeps markers out. stripMarkersDeep itself loops unconditionally
 * until its own output stops changing (see roomTasks.ts), so every iteration here already ends
 * with a marker-free string before this cap can ever cut it short. Do not shrink this number or
 * reorder clean/strip expecting it to still guard against injected markers — that guarantee comes
 * from stripMarkersDeep's own convergence, not from this loop's bound. */
function text(value: unknown): string {
  if (typeof value !== 'string') throw new ReadInput()
  if (value.length > RAW_MAX) throw new ReadLimit()
  let current = value
  for (let i = 0; i < 16; i++) {
    const next = stripMarkersDeep(cleanText(current) ?? '')
    if (next === current) return next
    current = next
  }
  return current
}
function id(value: unknown): string { const s = text(value); if (s.length === 0 || s.length > 200) throw new ReadInput(); return s }
function num(value: unknown): number { if (typeof value !== 'number' || !Number.isFinite(value)) throw new ReadInput(); return value }
function strings(value: string[]): string[] { if (!Array.isArray(value) || value.length > 3) throw new ReadLimit(); return value.map(text) }
function refs(value: Task['refs']): BoundTaskRef[] {
  if (!Array.isArray(value) || value.length > 400) throw new ReadLimit()
  return value.map(r => {
    if (r.kind === 'link') { const url = text(r.url); if (!validTaskLink(url)) throw new ReadInput(); return { kind: 'link', url } }
    if (r.kind === 'card') return { kind: 'card', cardId: text(r.cardId) }
    throw new ReadInput()
  })
}
function git(value: NonNullable<Task['delivery']>['git']): BoundTaskGit | undefined {
  if (!value) return undefined
  const branch = value.branch !== undefined ? text(value.branch) : undefined, commit = value.commit !== undefined ? text(value.commit) : undefined
  if ((branch !== undefined && !validBranch(branch)) || (commit !== undefined && !validCommit(commit))) throw new ReadInput()
  return { ...(branch !== undefined ? { branch } : {}), ...(commit !== undefined ? { commit } : {}) }
}
function project(value: Task['project']): BoundTaskProject | undefined {
  if (!value) return undefined
  const remote = text(value.remote), branch = value.branch !== undefined ? text(value.branch) : undefined
  if (value.kind !== 'git' || !validRemote(remote) || (branch !== undefined && !validBranch(branch))) throw new ReadInput()
  return { kind: 'git', name: text(value.name), remote, ...(branch !== undefined ? { branch } : {}), ...(value.cardId !== undefined ? { cardId: id(value.cardId) } : {}) }
}
function anchor(a: TaskAnchor | undefined): BoundTaskAnchor | undefined {
  if (!a) return undefined
  if (a.kind === 'whole') return { kind: 'whole' }
  if (a.kind === 'item') {
    if (!['entry', 'brief-ref', 'delivery-ref'].includes(a.target)) throw new ReadInput()
    if (a.target === 'entry') return { kind: 'item', target: 'entry', entry: text(a.entry) }
    return { kind: 'item', target: a.target, index: num(a.index), ...(a.round !== undefined ? { round: num(a.round) } : {}), ...(a.gone ? { gone: true } : {}) }
  }
  if (a.kind !== 'text' || (a.field !== 'brief' && a.field !== 'delivery')) throw new ReadInput()
  return { kind: 'text', field: a.field, start: num(a.start), end: num(a.end), hash: text(a.hash), quote: text(a.quote), ...(a.round !== undefined ? { round: num(a.round) } : {}), ...(a.hidden ? { hidden: true } : {}), ...(a.gone ? { gone: true } : {}) }
}
function commentSource(e: TaskEntry): BoundTaskComment {
  const out: BoundTaskComment = { id: id(e.id), by: id(e.by), byName: '', at: num(e.at), text: text(e.text ?? '') }
  if (e.ask !== undefined) out.ask = !!e.ask
  if (e.round !== undefined) out.round = num(e.round)
  if (e.editedAt !== undefined) out.editedAt = num(e.editedAt)
  if (e.withdrawn !== undefined) out.withdrawn = !!e.withdrawn
  if (e.redacted !== undefined) out.redacted = !!e.redacted
  const a = anchor(e.anchor); if (a) out.anchor = a
  if (e.via === 'agent') out.via = 'agent'
  if (e.batch) out.batch = { id: text(e.batch.id), n: num(e.batch.n), i: num(e.batch.i) }
  return out
}
function commentDisplay(e: TaskEntry, source: BoundTaskComment): BoundTaskComment {
  const out = { ...source, byName: text(e.byName) }
  if (e.confirm) {
    if (!Array.isArray(e.confirm.by) || e.confirm.by.length > 3) throw new ReadLimit()
    out.confirm = { need: strings(e.confirm.need), by: e.confirm.by.map(b => ({ id: text(b.id), name: text(b.name), at: num(b.at) })), ...(e.confirm.waived ? { waived: strings(e.confirm.waived) } : {}) }
  }
  return out
}
const cp = (s: string): number => Array.from(s).length
const commentBody = (c: BoundTaskComment): number => cp(c.text) + (c.anchor?.kind === 'text' ? cp(c.anchor.quote) : 0)
/** Count JSON metadata separately from human-readable body strings. The measured object is
 * already an explicit bounded projection; no stringify of task/private/unknown fields. */
function metadataBytes(base: BoundTaskBase, comments: BoundTaskComment[], rev: number): number {
  const metadata = {
    ...base, title: '', brief: base.brief === null ? null : '',
    ...(base.delivery ? { delivery: { ...base.delivery, summary: '' } } : {}),
    comments: comments.map(c => ({ ...c, text: '', ...(c.anchor?.kind === 'text' ? { anchor: { ...c.anchor, quote: '' } } : {}) })),
    rev
  }
  // Include result-envelope overhead conservatively, not only the task's own metadata.
  return Buffer.byteLength(JSON.stringify({ ok: true, task: metadata, readReceipt: '0'.repeat(64), truncated: true, omittedComments: 404, asOfRev: rev }), 'utf8')
}
type Prepared = { ok: true; task: import('../../shared/roomAgent.ts').BoundTaskView; source: ReadSource; truncated: boolean; omittedComments: number; asOfRev: number }
/** One privacy outlet, then explicit projection, then two independent output budgets. */
export function prepareBoundTask(task: Task, viewer: { id: string; isHost: boolean }): Prepared | RoomRefusal {
  try {
    // Existing ingress bounds entries; retain a defensive fixed-work admission for bad mirrors.
    if (!Array.isArray(task.entries) || task.entries.length > TASK_LIMITS.entriesPerTask + TASK_LIMITS.entriesTerminalReserve) throw new ReadLimit()
    const t = taskViewFor(task, viewer), d = t.delivery
    if (!TASK_STATES.includes(t.state)) throw new ReadInput()
    const ids = new Set<string>()
    for (const e of t.entries) { const key = id(e.id); if (ids.has(key)) throw new ReadInput(); ids.add(key) }
    const asOfRev = num(t.rev)
    const base: BoundTaskBase = { id: id(t.id), title: text(t.title), brief: t.brief === null ? null : text(t.brief), refs: refs(t.refs), state: t.state, round: num(t.round), assigner: id(t.assigner), assignerName: text(t.assignerName), assignee: id(t.assignee), assigneeName: text(t.assigneeName) }
    if (t.briefRedacted !== undefined) base.briefRedacted = !!t.briefRedacted
    if (t.due !== undefined) base.due = text(t.due)
    const p = project(t.project); if (p) base.project = p
    if (d) {
      const publicGit = git(d.git)
      base.delivery = { summary: text(d.summary), refs: refs(d.refs), at: num(d.at), by: id(d.by), round: num(d.round), ...(d.redacted !== undefined ? { redacted: !!d.redacted } : {}), ...(publicGit ? { git: publicGit } : {}) }
    }
    if (metadataBytes(base, [], asOfRev) > METADATA_MAX) throw new ReadLimit()
    // Keep immutable, full normalized base in main for source fingerprinting, not the prefix.
    const output = structuredClone(base)
    let remaining = BODY_MAX, truncated = false
    const fit = (s: string): string => { const chars = Array.from(s); const out = chars.slice(0, remaining).join(''); if (chars.length > remaining) truncated = true; remaining -= cp(out); return out }
    output.title = fit(base.title); if (base.brief !== null) output.brief = fit(base.brief)
    if (output.delivery && base.delivery) output.delivery.summary = fit(base.delivery.summary)
    const all = taskTimelineOf(t).filter(e => e.kind === 'comment')
    const content = new Map<string, BoundTaskComment>()
    // Invalid/oversized comments cannot be included or signed, but keep their IDs in the
    // activity watermark and omission count. A previously signed comment becoming invalid stales.
    for (const e of all) {
      try {
        const c = commentSource(e); content.set(c.id, c)
      } catch (error) { if (!(error instanceof ReadLimit || error instanceof ReadInput)) throw error }
    }
    const included: BoundTaskComment[] = []
    for (let i = all.length - 1; i >= 0; i--) {
      const c = content.get(all[i].id)
      if (!c || commentBody(c) > remaining) break
      let display: BoundTaskComment
      // Display-only admission may omit a reread, never erase the unchanged content identity
      // of an already signed comment. Do not normalize metadata beyond the first nonfit.
      try { display = commentDisplay(all[i], c) } catch (error) { if (error instanceof ReadLimit || error instanceof ReadInput) break; throw error }
      if (metadataBytes(output, [display, ...included], asOfRev) > METADATA_MAX) break
      included.unshift(display); remaining -= commentBody(c)
    }
    const omittedComments = all.length - included.length; truncated ||= omittedComments > 0
    const source: ReadSource = { base, reviewIdentity: currentReviewIdentity(t), comments: [...content.values()], readCommentIds: included.map(c => c.id), allCommentIds: all.map(e => id(e.id)), truncated, asOfRev }
    return { ok: true, task: { ...output, comments: included, rev: asOfRev }, source, truncated, omittedComments, asOfRev }
  } catch (error) {
    if (error instanceof ReadLimit) return { ok: false, error: 'too-large' }
    if (error instanceof ReadInput) return { ok: false, error: 'bad-input' }
    throw error
  }
}
export type CurrentBoundTask = { ok: true; task: Task; viewer: { id: string; isHost: boolean } } | RoomRefusal
export interface AgentReadDeps {
  resolve(ctx: TrustedContext, purpose: 'read'): Promise<ResolvedScope | RoomRefusal>
  checkScope(scope: ScopeStamp): { ok: true } | RoomRefusal
  current(scope: ScopeStamp): CurrentBoundTask | Promise<CurrentBoundTask>
  receipts: { issue(scope: ScopeStamp, source: ReadSource): string; check(receipt: string, scope: ScopeStamp, source: ReadSource): ReceiptResult }
}
/** Main-only facade. Authentication is performed by the managed lease gateway before ctx.
 * Receipts are never used to find a room/task: independently resolve and read every time. */
export function createAgentRead(deps: AgentReadDeps) {
  // MAIN-only permit: public read objects never gain scope/SHA fields. The actual gateway
  // checks this same original stamp again after each await, up to the HTTP send boundary.
  const results = new WeakMap<object, ScopeStamp>()
  function checkBoundTaskResult(result: BoundTaskReadResult): { ok: true } | RoomRefusal {
    if (!result.ok) return result
    const scope = results.get(result)
    return scope ? deps.checkScope(scope) : { ok: false, error: 'stale' }
  }
  async function current(ctx: TrustedContext) {
    const first = await deps.resolve(ctx, 'read'); if (!first.ok) return first
    const data = await deps.current(first.stamp); if (!data.ok) return data
    if (data.viewer.id !== first.stamp.localActor || data.task.id !== first.stamp.taskId) return { ok: false, error: 'forbidden' } as const
    const prepared = prepareBoundTask(data.task, data.viewer); if (!prepared.ok) return prepared
    const after = await deps.resolve(ctx, 'read'); if (!after.ok) return after
    if (!sameReadScope(first.stamp, after.stamp)) return { ok: false, error: 'stale' } as const
    const gate = deps.checkScope(first.stamp); if (!gate.ok) return gate
    return { ok: true, stamp: first.stamp, prepared } as const
  }
  async function readBoundTask(ctx: TrustedContext): Promise<BoundTaskReadResult> {
    const r = await current(ctx); if (!r.ok) return r
    const gate = deps.checkScope(r.stamp); if (!gate.ok) return gate
    const p = r.prepared
    const result: BoundTaskReadResult = { ok: true, task: p.task, readReceipt: deps.receipts.issue(r.stamp, p.source), truncated: p.truncated, omittedComments: p.omittedComments, asOfRev: p.asOfRev }
    results.set(result, r.stamp)
    return result
  }
  async function checkBoundReceipt(ctx: TrustedContext, receipt: string): Promise<ReceiptResult> {
    const r = await current(ctx); if (!r.ok) return r
    const gate = deps.checkScope(r.stamp); if (!gate.ok) return gate
    return deps.receipts.check(receipt, r.stamp, r.prepared.source)
  }
  return { readBoundTask, checkBoundReceipt, checkBoundTaskResult }
}
