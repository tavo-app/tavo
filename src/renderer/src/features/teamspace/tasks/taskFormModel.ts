// 任务表单（派活 / 交付 / 填理由）的纯逻辑：草稿形状、逐项校验、拼出要发给房主的消息。零 react，node --test 直接测。
// 校验和房主那边（shared/roomTasks.ts 的 parseTaskMsg）用同一批函数，所以「界面放行、房主拒绝」只会发生在房主状态变了的时候。
// 本机路径一律拒绝作为引用（§三.9：别人电脑上没有这个路径），提示用链接；链接只收 https、无口令、≤300、查询 / 片段里没有 pwd / token / key / sig，且不含协作标记。
// 文本长度与「是否为空」按房主的口径算：先清洗不可见字符，再剥掉协作标记（只剩标记 = 空）。
import { cleanLine, cleanText, cpLen } from '../../../../../shared/roomCards.ts'
import {
  TASK_LIMITS, looksLikeLocalPath, validDue, validTaskLink, parseTaskMsg,
  type TaskMsg, type TaskRef, type WireAnchor, type TaskProject, type TaskDeliveryGit
} from '../../../../../shared/roomTasks.ts'
import { isTimedDue } from '../../../../../shared/taskDue.ts'
import { stripMarkers } from '../../../../../shared/teamProtocol.ts'

/** due-time：截止带了时刻，但房主版本较旧（taskCaps < 2）只收纯日期——提交了会被房主拒（bad-input） */
export type Problem = 'empty' | 'too-long' | 'bad' | 'local-path' | 'bad-link' | 'self' | 'viewer' | 'due-time'

/** 清洗前的原始长度上限（与房主 RAW_TEXT_MAX 一致，UTF-16 单位）：超了房主直接报 too-long */
export const RAW_TEXT_MAX = 16384

/** 嵌套标记（`【协作【协作请求】请求】`）单次剥离会拼回标记，循环到不再变化 */
function stripDeep(s: string): string {
  let cur = s
  for (;;) { const n = stripMarkers(cur); if (n === cur) return n; cur = n }
}
/** 单行 / 多行文本按房主口径规整（清洗 + 剥标记）。非法输入返回 '' */
const normLine = (s: string): string => stripDeep(cleanLine(s) ?? '')
function normText(s: string): string {
  let cur = s
  for (let i = 0; i < 16; i++) {
    const c = cleanText(cur)
    if (c === null) return ''
    const n = stripDeep(c)
    if (n === cur) return n
    cur = n
  }
  return cur
}

/** 一个链接输入框的校验：空 = 不算（会被忽略），本机路径 / 非法链接 / 带标记给具体原因 */
export function checkLink(s: string): Problem | null {
  const v = s.trim()
  if (v === '') return null
  if (looksLikeLocalPath(v)) return 'local-path'
  const cl = cleanLine(v)
  if (cl === null || cl === '' || stripDeep(cl) !== cl) return 'bad-link' // 含协作标记：房主不会悄悄改写目标，直接拒
  return validTaskLink(cl) ? null : 'bad-link'
}
const cleanLinks = (links: readonly string[]): string[] => links.map((x) => cleanLine(x) ?? '').filter(Boolean)
const refsOf = (links: readonly string[], cards: readonly string[]): TaskRef[] => [
  ...cleanLinks(links).map((url): TaskRef => ({ kind: 'link', url })),
  ...cards.map((cardId): TaskRef => ({ kind: 'card', cardId }))
]
const textProblem = (raw: string, norm: (s: string) => string, max: number, required: boolean): Problem | null => {
  if (raw.length > RAW_TEXT_MAX) return 'too-long' // 清洗前先判，和房主同序
  const n = norm(raw)
  return n === '' ? (required ? 'empty' : null) : cpLen(n) > max ? 'too-long' : null
}

export interface AssignDraft { assignee: string; title: string; brief: string; due: string; links: string[]; cards: string[]; project?: Omit<TaskProject, 'name'> & { name?: string } }
export const EMPTY_ASSIGN: AssignDraft = { assignee: '', title: '', brief: '', due: '', links: [], cards: [] }
export interface AssignCheck { ok: boolean; assignee?: Problem; title?: Problem; brief?: Problem; due?: Problem; refs?: Problem; project?: Problem; links: Array<Problem | null> }
/** 派给谁的上下文：自己是谁、成员角色（不能派给自己 / 仅查看成员）；dueTime = 房主收不收带时刻的截止（taskCaps ≥ 2，缺省按收）。不传则只查必填 */
export interface AssignCtx { selfId: string; members: ReadonlyArray<{ id: string; role: string }>; dueTime?: boolean }
export function checkAssign(d: AssignDraft, ctx?: AssignCtx): AssignCheck {
  const c: AssignCheck = { ok: true, links: d.links.map(checkLink) }
  if (!d.assignee) c.assignee = 'empty'
  else if (ctx && d.assignee === ctx.selfId) c.assignee = 'self'
  else if (ctx && ctx.members.find((m) => m.id === d.assignee)?.role === 'viewer') c.assignee = 'viewer'
  const title = textProblem(d.title, normLine, TASK_LIMITS.title, true); if (title) c.title = title
  const brief = textProblem(d.brief, normText, TASK_LIMITS.brief, false); if (brief) c.brief = brief
  if (d.due.trim() !== '' && !validDue(d.due.trim())) c.due = 'bad'
  else if (ctx?.dueTime === false && isTimedDue(d.due.trim())) c.due = 'due-time'
  if (refsOf(d.links, d.cards).length > TASK_LIMITS.refs) c.refs = 'too-long'
  if (d.project && !parseTaskMsg({ id: 'check', type: 'assign', payload: { assignee: 'peer', title: 'T', brief: '', refs: [], project: projectPayload(d.project) } }, 'v3').ok) c.project = 'bad'
  c.ok = !c.project && !c.assignee && !c.title && !c.brief && !c.due && !c.refs && c.links.every((x) => x === null)
  return c
}
function projectPayload(p: NonNullable<AssignDraft['project']>): NonNullable<AssignDraft['project']> {
  return { kind: 'git', remote: p.remote, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.branch ? { branch: p.branch } : {}), ...(p.cardId ? { cardId: p.cardId } : {}) }
}
function gitPayload(g: TaskDeliveryGit): TaskDeliveryGit { return { ...(g.branch ? { branch: g.branch } : {}), ...(g.commit ? { commit: g.commit } : {}) } }
export function buildAssignMsg(d: AssignDraft, id: string, caps = 3): TaskMsg {
  if (d.project && caps < 3) throw Error('v3-unsupported')
  return {
    id, type: 'assign',
    payload: { assignee: d.assignee, title: normLine(d.title), brief: normText(d.brief), ...(d.due.trim() ? { due: d.due.trim() } : {}), refs: refsOf(d.links, d.cards), ...(d.project ? { project: projectPayload(d.project) } : {}) }
  }
}

export interface DeliverDraft { summary: string; links: string[]; cards: string[]; git?: TaskDeliveryGit }
export const EMPTY_DELIVER: DeliverDraft = { summary: '', links: [], cards: [] }
export interface DeliverCheck { ok: boolean; summary?: Problem; refs?: Problem; git?: Problem; links: Array<Problem | null> }
export function checkDeliver(d: DeliverDraft): DeliverCheck {
  const c: DeliverCheck = { ok: true, links: d.links.map(checkLink) }
  const s = textProblem(d.summary, normText, TASK_LIMITS.summary, true); if (s) c.summary = s
  if (refsOf(d.links, d.cards).length > TASK_LIMITS.refs) c.refs = 'too-long'
  if (d.git && !parseTaskMsg({ id: 'check', type: 'deliver', task: 'task', payload: { summary: 'S', refs: [], git: gitPayload(d.git) } }, 'v3').ok) c.git = 'bad'
  c.ok = !c.git && !c.summary && !c.refs && c.links.every((x) => x === null)
  return c
}
export function buildDeliverMsg(taskId: string, d: DeliverDraft, id: string, caps = 3): TaskMsg {
  if (d.git && caps < 3) throw Error('v3-unsupported')
  return { id, type: 'deliver', task: taskId, payload: { summary: normText(d.summary), refs: refsOf(d.links, d.cards), ...(d.git ? { git: gitPayload(d.git) } : {}) } }
}

/** 婉拒 / 无法完成 / 退回必须写理由；取消可以不写 */
export type ReasonKind = 'decline' | 'abandon' | 'reject' | 'cancel'
export const reasonRequired = (k: ReasonKind): boolean => k !== 'cancel'
export const checkReason = (kind: ReasonKind, reason: string): Problem | null =>
  textProblem(reason, normLine, TASK_LIMITS.reason, reasonRequired(kind))
export function buildReasonMsg(kind: ReasonKind, taskId: string, reason: string, id: string): TaskMsg {
  const r = normLine(reason)
  if (kind === 'cancel') return { id, type: 'cancel', task: taskId, payload: r ? { reason: r } : {} }
  return { id, type: kind, task: taskId, payload: { reason: r } }
}

export const checkComment = (text: string): Problem | null => textProblem(text, normText, TASK_LIMITS.comment, true)
/** 2a：anchor = 线上形状（文字锚只带偏移 + 哈希，quote 由房主截）；整体 / 不传 → 不带 anchor 字段 */
export const buildCommentMsg = (taskId: string, text: string, ask: boolean, id: string, anchor?: WireAnchor | null): TaskMsg =>
  ({ id, type: 'comment', task: taskId, payload: { text: normText(text), ...(ask ? { ask: true } : {}), ...(anchor && anchor.kind !== 'whole' ? { anchor } : {}) } })
/** 2a：确认 / 撤回确认（只能撤自己的；没有「直接置已解决」的消息） */
export const buildConfirmMsg = (taskId: string, entry: string, on: boolean, id: string): TaskMsg =>
  ({ id, type: on ? 'confirm-comment' : 'unconfirm-comment', task: taskId, payload: { entry } })

/** 提交按钮可用判定（纯函数）：校验通过且没有在发送中；各表单传各自的 ok */
export const canSubmit = (ok: boolean, busy: boolean): boolean => ok && !busy

/** 一组字段的校验结果归并：有真问题（超长 / 格式 / 本机路径…）= problem；只是必填没填 = empty；都没有 = ok */
export function submitState(problems: ReadonlyArray<Problem | null | undefined>): 'ok' | 'problem' | 'empty' {
  let empty = false
  for (const p of problems) { if (!p) continue; if (p === 'empty') empty = true; else return 'problem' }
  return empty ? 'empty' : 'ok'
}
export type SubmitForm = 'assign' | 'deliver' | ReasonKind
export interface SubmitBlock { kind: 'busy' | 'offline' | 'problem' | 'empty'; key: 'teamTasks.sending' | 'teamTasks.offline' | 'teamTasks.hint.fixProblems' | 'teamTasks.hint.emptyAssign' | 'teamTasks.hint.emptyDeliver' | 'teamTasks.hint.emptyReason' }
/** 提交按钮为什么是灰的（null = 可提交）。优先级 busy > offline > problem > empty：
 *  发送中先说发送中；房主离线时再怎么填都发不出去；有真问题的字段已显示红字，这里只补一句中性指引；只是没填时给中性（非红）提示，不在用户碰字段前报错 */
export function submitBlock(state: 'ok' | 'problem' | 'empty', flags: { offline: boolean; busy: boolean }, form: SubmitForm): SubmitBlock | null {
  if (flags.busy) return { kind: 'busy', key: 'teamTasks.sending' }
  if (flags.offline) return { kind: 'offline', key: 'teamTasks.offline' }
  if (state === 'problem') return { kind: 'problem', key: 'teamTasks.hint.fixProblems' }
  if (state === 'empty') return { kind: 'empty', key: form === 'assign' ? 'teamTasks.hint.emptyAssign' : form === 'deliver' ? 'teamTasks.hint.emptyDeliver' : 'teamTasks.hint.emptyReason' }
  return null
}

/** 草稿：失败（超限 / 房主离线 / 落盘失败……）时保留，成功才清。纯内存，应用重启即丢 */
const drafts = new Map<string, unknown>()
/** 表单键：草稿与「当前发送尝试」共用同一个键（含 spaceId），关掉再开表单草稿和 msg.id 一起还在 */
export const draftKey = (spaceId: string, form: string): string => `${spaceId}:${form}`
/** 当前发送尝试（见 taskOps.createAttempt）按同一个键存放；草稿被清掉时一并清，所以成功发送 / 丢弃草稿后重开是新 id */
export const attempts = new Map<string, unknown>()
export const getDraft = <T,>(key: string): T | undefined => drafts.get(key) as T | undefined
export const setDraft = (key: string, v: unknown): void => { drafts.set(key, v) }
export const clearDraft = (key: string): void => { drafts.delete(key); attempts.delete(key) }
export const clearAllDrafts = (): void => { drafts.clear(); attempts.clear() }

/** 发送结束（busy 由真变假）而表单仍在 = 发送失败：fieldset 锁定时焦点掉到 body，这时要把焦点还给表单的第一个字段，
 *  否则 body 在面板 Esc 范围内，失败后按 Esc 会变成「从详情退回列表」。焦点已经在表单里（用户自己点了别处）就不动。 */
export function shouldRefocusAfterSend(prevBusy: boolean, busy: boolean, focusInsideForm: boolean): boolean {
  return prevBusy && !busy && !focusInsideForm
}
