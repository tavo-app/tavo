// 团队任务（人版）的共享层：主进程与渲染层共用，不依赖 electron / fs。
// 与 AI 团队的 teamProtocol 状态机**无关**（D6）：这里是人与人之间「派活 → 开始 → 评论 → 交付 → 验收 / 退回」。
// 入口一律先 cleanText / cleanLine 再 stripMarkers（D7）：任何文本都不能带出【协作请求】【卡片回应】之类会被模型当机读信号的标记。
// 房主是参与者的「对端」，参与者读到的任务同样要再清洗一遍（sanitizeTask / parseTasksBody，读取逐字段宽松，D57）。
import { CARD_LIMITS, isBad, cleanLine, cleanText, cpLen, validCardId, validRemote, validBranch, validCommit } from './roomCards.ts'
import { cleanName, NAME_MAX } from './roomProtocol.ts'
import { stripMarkersDeep } from './teamMarkers.ts'
import { parseDue } from './taskDue.ts'

export type TaskState = 'todo' | 'doing' | 'review' | 'done' | 'closed'
export const TASK_STATES: readonly TaskState[] = ['todo', 'doing', 'review', 'done', 'closed']
export type CloseReason = 'declined' | 'cancelled' | 'abandoned' | 'member-left' | 'room-closed'
export const CLOSE_REASONS: readonly CloseReason[] = ['declined', 'cancelled', 'abandoned', 'member-left', 'room-closed']

/** 引用：链接（仅 https）或团队卡片 id。共享目录引用是第二批，这里**没有** kind:'shared' */
export type TaskRef = { kind: 'link'; url: string } | { kind: 'card'; cardId: string }

/** 评论锚点（2a）。没有 anchor 字段 = 整体（旧评论全部按整体读）。
 *  线上（客户端 → 房主）的文字锚**不带** quote / hidden / gone：quote 由房主按偏移从自己的账本里截取，hidden / gone 只由房主写 */
export type TaskAnchor =
  | { kind: 'whole' }
  | { kind: 'item'; target: 'entry'; entry: string }
  | { kind: 'item'; target: 'brief-ref' | 'delivery-ref'; index: number; round?: number; /** 被指的引用随说明 / 交付被房主撤回而清空；只由房主写 */ gone?: true }
  | {
      kind: 'text'; field: 'brief' | 'delivery'; round?: number
      /** 码点偏移，基于房主账本里规范化后的字段文本 */
      start: number; end: number
      /** 锚定那一刻整个字段文本的 fnv1a32（8 位十六进制） */
      hash: string
      /** 引文快照 ≤120 码点，房主截取 */
      quote: string
      /** 出口过滤：观看者无权看说明时 quote 置空、偏移置 0 */
      hidden?: true
      /** 被锚的内容已被房主撤回（redact），quote 已清 */
      gone?: true
    }
/** 多方确认（D-U4）。「已解决」不存储，由 isResolved() 派生 */
export interface CommentConfirm {
  /** 必需确认的成员 id：评论创建时由房主快照 = 去重([接活人, 派活人, 作者]) */
  need: string[]
  /** 已确认的人（只可能是 need 里的人）；撤回确认 = 删掉自己那一项 */
  by: Array<{ id: string; name: string; at: number }>
  /** 被豁免的 need 成员（旁观作者被移出房间时由房主写入） */
  waived?: string[]
}

export type ReviewIdentity = { round: number; deliveryEntryId: string; deliveryAt: number }
export type TaskProject = { kind: 'git'; name: string; remote: string; branch?: string; cardId?: string }
export type TaskDeliveryGit = { branch?: string; commit?: string }

export type TaskEntryKind = 'assign' | 'start' | 'decline' | 'comment' | 'deliver' | 'accept' | 'reject' | 'cancel' | 'abandon' | 'auto-close'
/** 时间线 = 工作记录：回执、评论、提问与回答、退回及理由、第几轮、每个动作的人与时间 */
export interface TaskEntry {
  /** 任务内单调递增的字符串序号（'1','2',…），条目永不删除，所以不会复用 */
  id: string
  kind: TaskEntryKind
  /** 房间级身份：'host' | peerId | 'system' */
  by: string
  /** 派生时快照的显示名（D78：被移出的成员也不丢名字） */
  byName: string
  at: number
  /** comment 的正文；decline / abandon / reject / cancel 的理由；deliver 的摘要 */
  text?: string
  /** 评论上的「提问」小标记（只有接活人的评论才会带） */
  ask?: boolean
  /** reject：被退回的那一轮；deliver / accept：所在轮次 */
  round?: number
  refs?: TaskRef[]
  editedAt?: number
  withdrawn?: boolean
  /** D85：房主撤回恶意内容后留的占位（text 已清空） */
  redacted?: boolean
  /** 2a：只在 kind==='comment' 上出现 */
  anchor?: TaskAnchor
  /** 2a：只在 kind==='comment' 上出现；旧评论没有 → 按 needOf 的回退规则现算 */
  confirm?: CommentConfirm
  via?: 'agent'
  batch?: { id: string; n: number; i: number }
  /** Only deliver entries carry public git metadata. */
  git?: TaskDeliveryGit
}
export interface TaskDelivery { summary: string; refs: TaskRef[]; at: number; by: string; round: number; redacted?: boolean; git?: TaskDeliveryGit }

export interface Task {
  id: string
  title: string
  /** 说明原文（含验收标准）。null = 当前观看者无权看（只有两位当事人与房主能看，D22）；房主账本里恒为 string */
  brief: string | null
  project?: TaskProject
  briefRedacted?: boolean
  /** 期望时间，只提示，YYYY-MM-DD */
  due?: string
  /** 派活时附的引用（与 brief 同一可见范围）；交付里的引用在 delivery.refs，对全员可见 */
  refs: TaskRef[]
  assigner: string
  assignerName: string
  assignee: string
  assigneeName: string
  state: TaskState
  closeReason?: CloseReason
  /** 关闭人：'host' | peerId | 'system' */
  closedBy?: string
  /** 第几轮：0 = 还没开始；开始 = 1；每次退回 +1。第 3 轮起提示「建议当面沟通」 */
  round: number
  createdAt: number
  updatedAt: number
  /** 进入终态的时间（完成 / 关闭）；「已完成」页签按它倒序 */
  endedAt?: number
  /** 房间级 tasksRev：本任务最后一次变化时房间的 rev */
  rev: number
  delivery?: TaskDelivery
  entries: TaskEntry[]
}

export type TaskMsgType =
  | 'assign' | 'start' | 'decline' | 'comment' | 'comment-batch' | 'edit-comment' | 'withdraw-comment'
  | 'deliver' | 'accept' | 'reject' | 'cancel' | 'abandon' | 'redact' | 'confirm-comment' | 'unconfirm-comment'

/** 线上锚点：文字锚只带 field / round / start / end / hash（quote 由房主截取） */
export type WireAnchor =
  | { kind: 'whole' }
  | { kind: 'item'; target: 'entry'; entry: string }
  | { kind: 'item'; target: 'brief-ref' | 'delivery-ref'; index: number; round?: number }
  | { kind: 'text'; field: 'brief' | 'delivery'; round?: number; start: number; end: number; hash: string }

/** 信封：`id` 用于去重（断线重试同 id）；`from` 不在线上，由房主按令牌决定；`seq / ts` 由房主在账本里生成 */
export type TaskMsg =
  | { id: string; type: 'assign'; payload: { assignee: string; title: string; brief: string; due?: string; refs: TaskRef[]; project?: Omit<TaskProject, 'name'> & { name?: string } } }
  | { id: string; type: 'start'; task: string; payload: Record<string, never> }
  | { id: string; type: 'accept'; task: string; payload: { via?: 'agent' }; expectedReviewIdentity?: ReviewIdentity }
  | { id: string; type: 'decline' | 'abandon'; task: string; payload: { reason: string } }
  | { id: string; type: 'reject'; task: string; payload: { reason: string; via?: 'agent' }; expectedReviewIdentity?: ReviewIdentity }
  | { id: string; type: 'cancel'; task: string; payload: { reason?: string } }
  | { id: string; type: 'comment'; task: string; payload: { text: string; ask?: boolean; anchor?: WireAnchor; via?: 'agent' }; expectedReviewIdentity?: ReviewIdentity }
  | { id: string; type: 'comment-batch'; task: string; payload: { items: Array<{ text: string; anchor?: WireAnchor }>; via?: 'agent' }; expectedReviewIdentity?: ReviewIdentity }
  | { id: string; type: 'confirm-comment' | 'unconfirm-comment'; task: string; payload: { entry: string } }
  | { id: string; type: 'edit-comment'; task: string; payload: { entry: string; text: string } }
  | { id: string; type: 'withdraw-comment'; task: string; payload: { entry: string } }
  | { id: string; type: 'deliver'; task: string; payload: { summary: string; refs: TaskRef[]; git?: TaskDeliveryGit } }
  | { id: string; type: 'redact'; task: string; payload: { target: 'brief' | 'delivery' | 'entry'; entry?: string } }

export type TaskError =
  | 'forbidden' | 'limit' | 'assignee-limit' | 'comment-limit' | 'too-long' | 'bad-input' | 'bad-link' | 'local-path'
  | 'bad-assignee' | 'bad-state' | 'not-found' | 'closed' | 'rate-limited' | 'offline' | 'store-error'
  | 'anchor-stale' | 'bad-anchor'
export const TASK_ERRORS: readonly TaskError[] = [
  'forbidden', 'limit', 'assignee-limit', 'comment-limit', 'too-long', 'bad-input', 'bad-link', 'local-path',
  'bad-assignee', 'bad-state', 'not-found', 'closed', 'rate-limited', 'offline', 'store-error', 'anchor-stale', 'bad-anchor'
]
export type TaskIpcResult = { ok: true; task?: Task } | { ok: false; error: TaskError | 'bad-args' | 'no-room' | 'v3-unsupported' | 'adoption-stale' | 'adoption-unknown' | 'adoption-limit'; index?: number }

export const HOST_TASK_ID = 'host'
export const SYSTEM_TASK_ID = 'system'

export const TASK_LIMITS = {
  title: 60, brief: 2000, reason: 200, summary: 500, comment: 500, link: 300, refs: 10,
  commentsPerTask: 200, entriesPerTask: 400, entriesTerminalReserve: 4,
  bystanderComments: 30, quote: 120, handoffChars: 8000, anchorSpan: 2000,
  roomActive: 30, perAssignee: 10, perMinute: 30, commentPerMinute: 20,
  bodyBytes: 400 * 1024, parseChars: 1024 * 1024, resetTerminal: 50, pageSize: 50, pageMax: 100, tasksMax: 400,
  dedupeMs: 60_000, archiveBytes: 5 * 1024 * 1024, archiveAfterMs: 90 * 86_400_000
} as const

export const isTerminal = (s: TaskState): boolean => s === 'done' || s === 'closed'

/** 房主任务协议的能力位：/room/events 带 taskCaps。2 = 第二批 2a（锚点 / 多方确认 / 观众评论 / 带时刻的截止时间 due）；3 = 来源 / 项目与交付 git / 原子批注 / 交付身份条件写。缺失 = 1（第一批房主：due 只收纯日期，带时刻会 bad-input） */
export const TASK_CAPS = 3

/** fnv1a32（按 UTF-16 单元），8 位十六进制。文字锚的哈希：房主与界面对同一段规范化文本算出同一个值 */
export function fnv1a32(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}
/** 按码点切片（偏移都是码点） */
export const cpSlice = (s: string, start: number, end: number): string => Array.from(s).slice(start, end).join('')

// ── 链接与路径 ──
const SENSITIVE_QUERY = /token|pwd|passw|key|sig|secret/i
/** D55 / D63 / §三.9：只收 https、无用户名口令、≤300、无空白、查询里没有 pwd / token / key / sig。打开前渲染层 / 主进程各再校验一次 */
export function validTaskLink(s: string): boolean {
  if (typeof s !== 'string' || s.length === 0 || cpLen(s) > TASK_LIMITS.link || /\s/.test(s) || !/^https:\/\//i.test(s)) return false
  let u: URL
  try { u = new URL(s) } catch { return false }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.hostname === '') return false
  for (const k of u.searchParams.keys()) if (SENSITIVE_QUERY.test(k)) return false
  for (const k of new URLSearchParams(u.hash.replace(/^#/, '')).keys()) if (SENSITIVE_QUERY.test(k)) return false
  return true
}
const LOCAL_PATH: readonly RegExp[] = [
  /^\/(Users|home|root|var|private|tmp|etc|opt|mnt|Volumes|srv)(\/|$)/, /^[A-Za-z]:[\\/]/, /^\\\\/, /^~(\/|\\|$)/, /^file:/i, /^smb:/i
]
/** D98：本机绝对路径的识别模式。别人电脑上没有这个路径，粘贴时提示并拒绝作为引用 */
export const looksLikeLocalPath = (s: string): boolean => typeof s === 'string' && LOCAL_PATH.some((r) => r.test(s.trim()))

/** 截止时间：'YYYY-MM-DDTHH:mmZ'（绝对时刻，taskCaps ≥ 2 的房主才收）或旧的纯日期 'YYYY-MM-DD'（本地 23:59 截止）；真实日历日期、时分在范围内，其它形态 / 空白 / 超长一律拒。解析与显示见 taskDue.ts */
export const validDue = (s: string): boolean => parseDue(s) !== null

// ── 解析（线上消息：严格） ──
type PErr = { ok: false; error: 'bad-input' | 'too-long' | 'bad-link' | 'local-path'; index?: number }
/** 剥离前对原始输入的宽松长度上限（UTF-16 单元）。stripMarkersDeep 无迭代上限，嵌套输入最坏 O(n²)，先截断巨型输入以免卡住主线程 */
const RAW_TEXT_MAX = 16384
export { stripMarkersDeep }
/** 多行文本规范化：clean → 剥标记 → 再 clean，直到稳定（剥掉标记可能留下 3 连换行，需要再 clean 一遍）。写入 / 读取共用，保证内存与回放一致 */
function normText(v: string): string | null {
  let cur = v
  for (let i = 0; i < 16; i++) {
    const c = cleanText(cur)
    if (c === null) return null
    const n = stripMarkersDeep(c)
    if (n === cur) return n
    cur = n
  }
  return cur
}
const BAD: PErr = { ok: false, error: 'bad-input' }
const LONG: PErr = { ok: false, error: 'too-long' }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const idOk = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length >= 1 && v.length <= max

function line(v: unknown, max: number, required: boolean): { ok: true; v: string } | PErr {
  if (typeof v === 'string' && v.length > RAW_TEXT_MAX) return LONG
  const c = v === undefined ? '' : typeof v === 'string' ? cleanLine(v) : null
  if (c === null) return BAD
  const s = stripMarkersDeep(c)
  if (required && s === '') return BAD
  return cpLen(s) > max ? LONG : { ok: true, v: s }
}
function multi(v: unknown, max: number, required: boolean): { ok: true; v: string } | PErr {
  if (typeof v === 'string' && v.length > RAW_TEXT_MAX) return LONG
  const s = v === undefined ? '' : typeof v === 'string' ? normText(v) : null
  if (s === null) return BAD
  if (required && s === '') return BAD
  return cpLen(s) > max ? LONG : { ok: true, v: s }
}

export function parseTaskRef(v: unknown): { ok: true; ref: TaskRef } | PErr {
  if (!isObj(v)) return BAD
  if (v.kind === 'card') return validCardId(v.cardId) ? { ok: true, ref: { kind: 'card', cardId: v.cardId } } : BAD
  if (v.kind === 'link') {
    if (typeof v.url === 'string' && v.url.length > RAW_TEXT_MAX) return LONG
    const cl = typeof v.url === 'string' ? cleanLine(v.url) : null
    if (cl === null || cl === '') return BAD
    if (stripMarkersDeep(cl) !== cl) return { ok: false, error: 'bad-link' } // 不悄悄改写目标
    const url = cl
    if (looksLikeLocalPath(url)) return { ok: false, error: 'local-path' }
    return validTaskLink(url) ? { ok: true, ref: { kind: 'link', url } } : { ok: false, error: 'bad-link' }
  }
  return BAD
}

function parseRefs(v: unknown): { ok: true; refs: TaskRef[] } | PErr {
  if (v === undefined) return { ok: true, refs: [] }
  if (!Array.isArray(v)) return BAD
  if (v.length > TASK_LIMITS.refs) return LONG
  const refs: TaskRef[] = []
  for (const x of v) { const r = parseTaskRef(x); if (!r.ok) return r; refs.push(r.ref) }
  return { ok: true, refs }
}

const HASH_RE = /^[0-9a-f]{8}$/
const roundOk = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 1000
/** 线上锚点严格解析：kind 白名单；多余字段丢弃（重建对象）；不合法 → null（调用方回 bad-input） */
export function parseWireAnchor(v: unknown): WireAnchor | null {
  if (!isObj(v)) return null
  if (v.kind === 'whole') return { kind: 'whole' }
  if (v.kind === 'item') {
    if (v.target === 'entry') return idOk(v.entry) ? { kind: 'item', target: 'entry', entry: v.entry } : null
    if (v.target !== 'brief-ref' && v.target !== 'delivery-ref') return null
    if (typeof v.index !== 'number' || !Number.isInteger(v.index) || v.index < 0 || v.index >= TASK_LIMITS.refs) return null
    if (v.target === 'delivery-ref') return roundOk(v.round) ? { kind: 'item', target: 'delivery-ref', index: v.index, round: v.round } : null
    return { kind: 'item', target: 'brief-ref', index: v.index }
  }
  if (v.kind === 'text') {
    if (v.field !== 'brief' && v.field !== 'delivery') return null
    const s = v.start, e = v.end
    if (typeof s !== 'number' || typeof e !== 'number' || !Number.isInteger(s) || !Number.isInteger(e) || s < 0 || s >= e || e - s > TASK_LIMITS.anchorSpan) return null
    if (typeof v.hash !== 'string' || !HASH_RE.test(v.hash)) return null
    if (v.field === 'delivery') return roundOk(v.round) ? { kind: 'text', field: 'delivery', round: v.round, start: s, end: e, hash: v.hash } : null
    return { kind: 'text', field: 'brief', start: s, end: e, hash: v.hash }
  }
  return null
}

// The default remains legacy until the real v3 route/IPC explicitly opt in.
const RESERVED_V3 = new Set(['via', 'project', 'git', 'items', 'batch', 'expectedReviewIdentity'])
// IPC has no HTTP body envelope. Bound traversal before text normalization as well as
// unknown subtrees: never materialize all keys or queue an entire wide child graph.
const LEGACY_SCAN_NODES = 1024
const LEGACY_SCAN_PROPERTIES = 4096
const LEGACY_SCAN_DEPTH = 32
function unsafeLegacyGraph(v: unknown): boolean {
  const seen = new Set<object>()
  let properties = 0
  function visit(x: unknown, depth: number): boolean {
    if (!x || typeof x !== 'object' || seen.has(x)) return false
    if (depth > LEGACY_SCAN_DEPTH || seen.size >= LEGACY_SCAN_NODES) return true
    seen.add(x)
    for (const key of RESERVED_V3) if (key in x) return true
    // Also reject sparse huge arrays: length admission must precede enumeration / child access.
    if (Array.isArray(x) && x.length > LEGACY_SCAN_PROPERTIES - properties) return true
    for (const key in x) {
      if (++properties > LEGACY_SCAN_PROPERTIES) return true
      // Check the budget before reading a getter or recursing; max call depth is fixed.
      if (visit((x as Record<string, unknown>)[key], depth + 1)) return true
    }
    return false
  }
  return visit(v, 0)
}
const only = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).every((k) => keys.includes(k))
const reviewType = (type: unknown): boolean => type === 'accept' || type === 'reject' || type === 'comment' || type === 'comment-batch'
const safeBatchId = (v: unknown): v is string => idOk(v) && cleanLine(v) === v && stripMarkersDeep(v) === v
function reviewIdentity(v: unknown): ReviewIdentity | null {
  if (!isObj(v) || !only(v, ['round', 'deliveryEntryId', 'deliveryAt']) || !roundOk(v.round) || !idOk(v.deliveryEntryId) || typeof v.deliveryAt !== 'number' || !Number.isFinite(v.deliveryAt) || v.deliveryAt < 0) return null
  return { round: v.round, deliveryEntryId: v.deliveryEntryId, deliveryAt: v.deliveryAt }
}
function strictAnchor(v: unknown): boolean {
  if (!isObj(v)) return false
  const keys = v.kind === 'whole' ? ['kind'] : v.kind === 'item'
    ? v.target === 'entry' ? ['kind', 'target', 'entry'] : v.target === 'delivery-ref' ? ['kind', 'target', 'index', 'round'] : ['kind', 'target', 'index']
    : v.field === 'delivery' ? ['kind', 'field', 'round', 'start', 'end', 'hash'] : ['kind', 'field', 'start', 'end', 'hash']
  return only(v, keys) && parseWireAnchor(v) !== null
}
const strictRefs = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every((x) => isObj(x) && only(x, x.kind === 'card' ? ['kind', 'cardId'] : ['kind', 'url'])))
const PAYLOAD_KEYS: Record<TaskMsgType, readonly string[]> = {
  assign: ['assignee', 'title', 'brief', 'due', 'refs', 'project'], start: [], accept: ['via'],
  decline: ['reason'], abandon: ['reason'], reject: ['reason', 'via'], cancel: ['reason'],
  comment: ['text', 'ask', 'anchor', 'via'], 'comment-batch': ['items', 'via'],
  'edit-comment': ['entry', 'text'], 'withdraw-comment': ['entry'], 'confirm-comment': ['entry'], 'unconfirm-comment': ['entry'],
  deliver: ['summary', 'refs', 'git'], redact: ['target', 'entry']
}
export const isTaskMsgType = (v: unknown): v is TaskMsgType => typeof v === 'string' && Object.hasOwn(PAYLOAD_KEYS, v)

function strictV3Shape(v: Record<string, unknown>, p: Record<string, unknown>): boolean {
  const type = v.type as TaskMsgType
  if (!Object.hasOwn(PAYLOAD_KEYS, type)) return false
  const keys = type === 'assign' ? ['id', 'type', 'payload'] : ['id', 'type', 'task', 'payload', ...(reviewType(type) ? ['expectedReviewIdentity'] : [])]
  if (!only(v, keys) || !only(p, PAYLOAD_KEYS[type])) return false
  if ('via' in p && p.via !== 'agent') return false
  if ('expectedReviewIdentity' in v && !reviewIdentity(v.expectedReviewIdentity)) return false
  if ((type === 'accept' || type === 'reject') && p.via === 'agent' && !reviewIdentity(v.expectedReviewIdentity)) return false
  if ('anchor' in p && !strictAnchor(p.anchor)) return false
  if ('ask' in p && typeof p.ask !== 'boolean') return false
  if (!strictRefs(p.refs)) return false
  if (type === 'redact' && p.target !== 'entry' && 'entry' in p) return false
  return true
}
// UTF-16 admission must precede the reused validators’ Array.from/codepoint allocation.
const taskBranch = (v: unknown): v is string => typeof v === 'string' && v.length <= 2 * CARD_LIMITS.branch && !v.startsWith('-') && validBranch(v)
const taskCommit = (v: unknown): v is string => typeof v === 'string' && validCommit(v)
function parseGit(v: unknown): { ok: true; git?: TaskDeliveryGit } | PErr {
  if (!isObj(v) || !only(v, ['branch', 'commit'])) return BAD
  if ('branch' in v && !taskBranch(v.branch)) return BAD
  if ('commit' in v && !taskCommit(v.commit)) return BAD
  const git: TaskDeliveryGit = { ...(typeof v.branch === 'string' ? { branch: v.branch } : {}), ...(typeof v.commit === 'string' ? { commit: v.commit } : {}) }
  return { ok: true, ...(Object.keys(git).length ? { git } : {}) }
}
export const taskRemoteName = (remote: string): string => remote.replace(/\/+$/, '').split(/[/:]/).pop()?.replace(/\.git$/, '') ?? ''
function parseProject(v: unknown): { ok: true; project: TaskProject } | PErr {
  if (!isObj(v) || !only(v, ['kind', 'name', 'remote', 'branch', 'cardId']) || v.kind !== 'git' || typeof v.remote !== 'string' || v.remote.length > 2 * CARD_LIMITS.remote || !validRemote(v.remote) || stripMarkersDeep(v.remote) !== v.remote) return BAD
  const name = line(v.name, 60, false); if (!name.ok) return name
  const derived = name.v || taskRemoteName(v.remote)
  if (!derived || cpLen(derived) > 60) return BAD
  if ('branch' in v && !taskBranch(v.branch)) return BAD
  if ('cardId' in v && !validCardId(v.cardId)) return BAD
  return { ok: true, project: { kind: 'git', name: derived, remote: v.remote, ...(typeof v.branch === 'string' ? { branch: v.branch } : {}), ...(typeof v.cardId === 'string' ? { cardId: v.cardId } : {}) } }
}

export function parseTaskMsg(v: unknown, mode: 'legacy' | 'v3' = 'legacy'): { ok: true; msg: TaskMsg } | PErr {
  if ((mode !== 'legacy' && mode !== 'v3') || !isObj(v) || !idOk(v.id)) return BAD
  if (mode === 'legacy' && (v.type === 'comment-batch' || unsafeLegacyGraph(v))) return BAD
  const id = v.id
  const p = isObj(v.payload) ? v.payload : v.payload === undefined ? {} : null
  if (p === null || typeof v.type !== 'string' || (mode === 'v3' && !strictV3Shape(v, p))) return BAD
  const provenance = p.via === 'agent' ? { via: 'agent' as const } : {}
  const expected = 'expectedReviewIdentity' in v ? { expectedReviewIdentity: reviewIdentity(v.expectedReviewIdentity)! } : {}

  if (v.type === 'assign') {
    if (!idOk(p.assignee)) return BAD
    const title = line(p.title, TASK_LIMITS.title, true); if (!title.ok) return title
    const brief = multi(p.brief, TASK_LIMITS.brief, false); if (!brief.ok) return brief
    const refs = parseRefs(p.refs); if (!refs.ok) return refs
    let due: string | undefined
    if (p.due !== undefined && p.due !== '') { if (typeof p.due !== 'string' || !validDue(p.due)) return BAD; due = p.due }
    let project: TaskProject | undefined
    if ('project' in p) { const r = parseProject(p.project); if (!r.ok) return r; project = r.project }
    return { ok: true, msg: { id, type: 'assign', payload: { assignee: p.assignee, title: title.v, brief: brief.v, ...(due ? { due } : {}), refs: refs.refs, ...(project ? { project } : {}) } } }
  }

  // 其余类型都挂在某个任务上
  if (!idOk(v.task)) return BAD
  const task = v.task
  switch (v.type) {
    case 'start':
      return { ok: true, msg: { id, type: 'start', task, payload: {} } }
    case 'accept':
      return { ok: true, msg: { id, type: 'accept', task, payload: provenance, ...expected } }
    case 'decline':
    case 'abandon':
    case 'reject': {
      const reason = line(p.reason, TASK_LIMITS.reason, true); if (!reason.ok) return reason
      return { ok: true, msg: { id, type: v.type, task, payload: { reason: reason.v, ...(v.type === 'reject' ? provenance : {}) }, ...(v.type === 'reject' ? expected : {}) } }
    }
    case 'cancel': {
      const reason = line(p.reason, TASK_LIMITS.reason, false); if (!reason.ok) return reason
      return { ok: true, msg: { id, type: 'cancel', task, payload: reason.v ? { reason: reason.v } : {} } }
    }
    case 'comment': {
      const text = multi(p.text, TASK_LIMITS.comment, true); if (!text.ok) return text
      let anchor: WireAnchor | undefined
      if (p.anchor !== undefined) { const a = parseWireAnchor(p.anchor); if (!a) return BAD; anchor = a }
      return { ok: true, msg: { id, type: 'comment', task, payload: { text: text.v, ...(p.ask === true ? { ask: true } : {}), ...(anchor ? { anchor } : {}), ...provenance }, ...expected } }
    }
    case 'comment-batch': {
      if (!safeBatchId(id) || !Array.isArray(p.items) || p.items.length < 1 || p.items.length > 10) return BAD
      const items: Array<{ text: string; anchor?: WireAnchor }> = []
      for (let index = 0; index < p.items.length; index++) {
        const x: unknown = p.items[index]
        if (!isObj(x) || !only(x, ['text', 'anchor']) || ('anchor' in x && !strictAnchor(x.anchor))) return { ...BAD, index }
        const text = multi(x.text, TASK_LIMITS.comment, true); if (!text.ok) return { ...text, index }
        items.push({ text: text.v, ...('anchor' in x ? { anchor: parseWireAnchor(x.anchor)! } : {}) })
      }
      return { ok: true, msg: { id, type: 'comment-batch', task, payload: { items, ...provenance }, ...expected } }
    }
    case 'confirm-comment':
    case 'unconfirm-comment':
      return idOk(p.entry) ? { ok: true, msg: { id, type: v.type, task, payload: { entry: p.entry } } } : BAD
    case 'edit-comment': {
      if (!idOk(p.entry)) return BAD
      const text = multi(p.text, TASK_LIMITS.comment, true); if (!text.ok) return text
      return { ok: true, msg: { id, type: 'edit-comment', task, payload: { entry: p.entry, text: text.v } } }
    }
    case 'withdraw-comment':
      return idOk(p.entry) ? { ok: true, msg: { id, type: 'withdraw-comment', task, payload: { entry: p.entry } } } : BAD
    case 'deliver': {
      const summary = multi(p.summary, TASK_LIMITS.summary, true); if (!summary.ok) return summary
      const refs = parseRefs(p.refs); if (!refs.ok) return refs
      const git = 'git' in p ? parseGit(p.git) : { ok: true as const }; if (!git.ok) return git
      return { ok: true, msg: { id, type: 'deliver', task, payload: { summary: summary.v, refs: refs.refs, ...('git' in git && git.git ? { git: git.git } : {}) } } }
    }
    case 'redact': {
      if (p.target !== 'brief' && p.target !== 'delivery' && p.target !== 'entry') return BAD
      if (p.target === 'entry') return idOk(p.entry) ? { ok: true, msg: { id, type: 'redact', task, payload: { target: 'entry', entry: p.entry } } } : BAD
      return { ok: true, msg: { id, type: 'redact', task, payload: { target: p.target } } }
    }
    default:
      return BAD
  }
}

// ── 权限与派生判断（核心 tasksCore 与界面共用同一份，避免「界面能点、房主拒绝」） ──
export interface TaskMe { id: string; role: 'host' | 'collab' | 'viewer' }
export interface TaskPerms {
  start: boolean; decline: boolean; deliver: boolean; abandon: boolean
  accept: boolean; reject: boolean; cancel: boolean; comment: boolean; redact: boolean
}
const isWriter = (me: TaskMe): boolean => me.role === 'host' || me.role === 'collab'

/** 「身份 / 角色」条件：和任务当前状态无关 */
function whoOk(t: Task, me: TaskMe, op: keyof TaskPerms): boolean {
  switch (op) {
    case 'start': case 'decline': case 'deliver': case 'abandon': return isWriter(me) && me.id === t.assignee
    case 'accept': case 'reject': return isWriter(me) && me.id === t.assigner
    case 'cancel': return me.role === 'host' || (isWriter(me) && me.id === t.assigner)
    case 'comment': return true // 2a（C1）：任何成员角色都能评论，含「仅查看」
    case 'redact': return me.role === 'host'
  }
}
/** 「状态」条件：和身份无关。终态只剩 redact（D85）。依据规格状态图：「无法完成」只在进行中；待验收只有验收 / 退回 / 取消，故 abandon 在 review 下不允许 */
function stateOk(t: Task, op: keyof TaskPerms): boolean {
  switch (op) {
    case 'start': case 'decline': return t.state === 'todo'
    case 'deliver': case 'abandon': return t.state === 'doing'
    case 'accept': case 'reject': return t.state === 'review'
    case 'cancel': case 'comment': return !isTerminal(t.state)
    case 'redact': return true
  }
}
const OPS: readonly (keyof TaskPerms)[] = ['start', 'decline', 'deliver', 'abandon', 'accept', 'reject', 'cancel', 'comment', 'redact']

export function taskPerms(t: Task, me: TaskMe): TaskPerms {
  const out = {} as TaskPerms
  for (const op of OPS) out[op] = whoOk(t, me, op) && stateOk(t, op)
  return out
}
/** Single pure review-entry policy, shared by main draft authority and the original renderer. */
export const canGoReview = (task: Task, me: TaskMe): boolean => taskPerms(task, me).accept && !!task.delivery
/** 不允许时给哪个错误码：身份 / 角色不对 = forbidden，身份对但状态不对（含终态只读）= bad-state */
export const denyReason = (t: Task, me: TaskMe, op: keyof TaskPerms): 'forbidden' | 'bad-state' => (whoOk(t, me, op) ? 'bad-state' : 'forbidden')

/** 活着的评论：没被撤回、没被 redact */
export const alive = (e: TaskEntry): boolean => e.kind === 'comment' && !e.withdrawn && !e.redacted
/** 作者改自己的评论（2a C2：任何角色的作者都行）；房主不能改别人的（规格 §三.5） */
export const canEditEntry = (t: Task, e: TaskEntry, me: TaskMe): boolean => alive(e) && !isTerminal(t.state) && e.by === me.id
/** 作者撤自己的（任何角色）；房主能撤任何人的 */
export const canWithdrawEntry = (t: Task, e: TaskEntry, me: TaskMe): boolean =>
  alive(e) && !isTerminal(t.state) && (e.by === me.id || me.role === 'host')

// ── 多方确认（D-U4）：核心层与界面共用这一份口径 ──
const dedup = (xs: readonly string[]): string[] => [...new Set(xs)]
type TaskPair = Pick<Task, 'assignee' | 'assigner'>
/** 必需确认集合：快照优先；旧评论没有 confirm → 按 [接活人, 派活人, 作者] 去重现算 */
export const needOf = (t: TaskPair, e: TaskEntry): string[] => e.confirm?.need ?? dedup([t.assignee, t.assigner, e.by])
/** 还差谁：必需集合里没确认、也没被豁免的人 */
export const pendingOf = (t: TaskPair, e: TaskEntry): string[] =>
  needOf(t, e).filter((id) => !e.confirm?.by.some((c) => c.id === id) && !e.confirm?.waived?.includes(id))
/** 已解决 = 活着且必需的人都确认（或被豁免）了。**不存储**，任何路径都不能直接置已解决 */
export const isResolved = (t: TaskPair, e: TaskEntry): boolean => alive(e) && pendingOf(t, e).length === 0
/** 我能确认：在集合里、未豁免、还没确认；不看角色（观众作者也能确认自己的评论） */
export const canConfirmEntry = (t: Task, e: TaskEntry, me: TaskMe): boolean =>
  alive(e) && !isTerminal(t.state) && pendingOf(t, e).includes(me.id)
/** 我能撤回确认：只能撤自己的 */
export const canUnconfirmEntry = (t: Task, e: TaskEntry, me: TaskMe): boolean =>
  alive(e) && !isTerminal(t.state) && !!e.confirm?.by.some((c) => c.id === me.id)

/** 「等回复」不是状态，是派生标记：接活人的提问评论之后，派活人还没回复。
 *  2a（C4 / D9）：已解决的提问、派活人已确认的提问都不算；派活人后发评论清空的规则不变。taskDetailModel.openAskIds 同口径 */
export function awaitingReply(t: Task): boolean {
  if (isTerminal(t.state)) return false
  let open = false
  for (const e of t.entries) {
    if (!alive(e)) continue
    if (e.by === t.assignee && e.ask === true) { if (!askSettled(t, e)) open = true }
    else if (e.by === t.assigner) open = false
  }
  return open
}
/** 一条提问是否已不需要回复：已解决，或派活人已确认 */
export const askSettled = (t: TaskPair, e: TaskEntry): boolean =>
  isResolved(t, e) || !!e.confirm?.by.some((c) => c.id === t.assigner)
/** 第 3 轮起提示「建议当面沟通」，不禁止 */
export const suggestTalk = (t: Task): boolean => !isTerminal(t.state) && t.round >= 3

// ── 宽松清洗（读盘 / 读房主响应用；读取逐字段宽松，D57） ──
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const intIn = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
export const clipTo = (s: string, max: number): string => { const a = Array.from(s); return a.length <= max ? s : a.slice(0, max).join('') }
const SEQ_MAX = 2 ** 31
const ENTRY_KINDS: readonly TaskEntryKind[] = ['assign', 'start', 'decline', 'comment', 'deliver', 'accept', 'reject', 'cancel', 'abandon', 'auto-close']

function sanitizeRefs(v: unknown): TaskRef[] {
  if (!Array.isArray(v)) return []
  const out: TaskRef[] = []
  for (const x of v.slice(0, TASK_LIMITS.refs)) {
    if (!isObj(x)) continue
    if (x.kind === 'card' && validCardId(x.cardId)) out.push({ kind: 'card', cardId: x.cardId })
    else if (x.kind === 'link' && typeof x.url === 'string' && validTaskLink(x.url) && stripMarkersDeep(x.url) === x.url) out.push({ kind: 'link', url: x.url })
  }
  return out
}
/** 读取侧一律：先限原始长度（截断而非拒收，读取宽松）→ cleanText → 循环剥标记 → 按码点截断 */
const rawCap = (v: string): string => {
  if (v.length <= RAW_TEXT_MAX) return v
  const hi = v.charCodeAt(RAW_TEXT_MAX - 1)
  return v.slice(0, hi >= 0xd800 && hi <= 0xdbff ? RAW_TEXT_MAX - 1 : RAW_TEXT_MAX) // 别切在代理对中间
}
const optText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const c = normText(rawCap(v))
  return c === null ? undefined : clipTo(c, max)
}
export const taskNameOf = (v: unknown): string => {
  if (typeof v !== 'string') return ''
  const n = cleanName(v.length > 256 ? v.slice(0, 256) : v)
  return n === null ? '' : clipTo(stripMarkersDeep(n).trim(), NAME_MAX)
}

/** 文字锚 quote 的唯一口径（写入与读回共用）：来自已规范化的账本文本，只去不可见 / 控制字符、按码点截断，**不 trim、不折叠换行**，偏移才对得上 */
export function cleanQuote(v: string): string {
  let cur = Array.from(rawCap(v).replace(/\r\n?/g, '\n')).filter((c) => !isBad(c.codePointAt(0) as number)).join('')
  for (;;) { const n = cur.replace(/【(协作请求|团队消息|卡片回应)[^】]*】/g, ''); if (n === cur) break; cur = n } // 不用 stripMarkers：它会 trim
  return clipTo(cur, TASK_LIMITS.quote)
}

function sanitizeGit(v: unknown): TaskDeliveryGit | undefined {
  if (!isObj(v)) return undefined
  const git = { ...(taskBranch(v.branch) ? { branch: v.branch } : {}), ...(taskCommit(v.commit) ? { commit: v.commit } : {}) }
  return Object.keys(git).length ? git : undefined
}
function sanitizeProject(v: unknown): TaskProject | undefined {
  if (!isObj(v) || v.kind !== 'git' || typeof v.remote !== 'string' || v.remote.length > 2 * CARD_LIMITS.remote || !validRemote(v.remote) || stripMarkersDeep(v.remote) !== v.remote) return undefined
  const name = typeof v.name === 'string' ? cleanLine(rawCap(v.name)) : ''
  const n = stripMarkersDeep(name ?? '') || taskRemoteName(v.remote)
  if (!n) return undefined
  return { kind: 'git', name: clipTo(n, 60), remote: v.remote, ...(taskBranch(v.branch) ? { branch: v.branch } : {}), ...(validCardId(v.cardId) ? { cardId: v.cardId } : {}) }
}

function sanitizeEntry(v: unknown): TaskEntry | null {
  if (!isObj(v) || !idOk(v.id) || !ENTRY_KINDS.includes(v.kind as TaskEntryKind) || !idOk(v.by) || !finite(v.at)) return null
  const e: TaskEntry = { id: v.id, kind: v.kind as TaskEntryKind, by: v.by, byName: taskNameOf(v.byName), at: v.at }
  const text = optText(v.text, Math.max(TASK_LIMITS.comment, TASK_LIMITS.summary))
  if (text !== undefined) e.text = text
  if (v.ask === true) e.ask = true
  if (intIn(v.round, 0, 1000)) e.round = v.round
  const refs = sanitizeRefs(v.refs); if (refs.length) e.refs = refs
  if (finite(v.editedAt)) e.editedAt = v.editedAt
  if (v.withdrawn === true) e.withdrawn = true
  if (v.redacted === true) e.redacted = true
  if ((e.kind === 'accept' || e.kind === 'reject' || e.kind === 'comment') && v.via === 'agent') e.via = 'agent'
  if (e.kind === 'comment' && isObj(v.batch) && safeBatchId(v.batch.id) && intIn(v.batch.n, 1, 10) && intIn(v.batch.i, 0, v.batch.n - 1)) e.batch = { id: v.batch.id, n: v.batch.n, i: v.batch.i }
  if (e.kind === 'deliver' && !e.redacted) { const git = sanitizeGit(v.git); if (git) e.git = git }
  // 2a：锚点与确认只在活着的评论上读；逐字段宽松——坏锚点丢锚点留评论，坏确认宁可少算不多算（D57）
  if (e.kind === 'comment' && !e.withdrawn && !e.redacted) {
    const a = sanitizeAnchor(v.anchor); if (a) e.anchor = a
    const c = sanitizeConfirm(v.confirm); if (c) e.confirm = c
  }
  return e
}

function sanitizeAnchor(v: unknown): TaskAnchor | null {
  if (!isObj(v)) return null
  if (v.kind === 'text') {
    const w = parseWireAnchor({ ...v, ...(v.hidden === true || v.gone === true ? { start: 0, end: 1 } : {}) })
    if (!w || w.kind !== 'text') return null
    const hidden = v.hidden === true, gone = v.gone === true
    if (hidden && w.field !== 'brief') return null // hidden 只属于说明（brief）锚；delivery 锚带 hidden = 伪造，整条锚拒绝（评论降级成整体）
    const quote = hidden || gone || typeof v.quote !== 'string' ? '' : cleanQuote(v.quote)
    return {
      ...w, ...(hidden || gone ? { start: 0, end: 0 } : {}), quote,
      ...(hidden ? { hidden: true as const } : {}), ...(gone ? { gone: true as const } : {})
    }
  }
  const w = parseWireAnchor(v)
  if (!w || w.kind === 'text') return null
  return w.kind === 'item' && w.target !== 'entry' && v.gone === true ? { ...w, gone: true as const } : w
}
function sanitizeConfirm(v: unknown): CommentConfirm | null {
  if (!isObj(v)) return null
  const need = Array.isArray(v.need) && v.need.length >= 2 && v.need.length <= 3 && v.need.every((x) => idOk(x)) && new Set(v.need).size === v.need.length
    ? (v.need as string[]).slice() : null
  // need 坏了：by / waived 无从对照，整个确认丢弃，按 needOf 回退现算、无人确认（宁可少算，不多算）
  if (need === null) return null
  const inNeed = (id: string): boolean => need.includes(id)
  const by: CommentConfirm['by'] = []
  if (Array.isArray(v.by)) {
    for (const x of v.by.slice(0, 3)) {
      if (!isObj(x) || !idOk(x.id) || !finite(x.at) || !inNeed(x.id) || by.some((b) => b.id === x.id)) continue
      by.push({ id: x.id, name: taskNameOf(x.name), at: x.at })
    }
  }
  const waived = Array.isArray(v.waived) ? dedup(v.waived.slice(0, 3).filter((x): x is string => idOk(x) && inNeed(x))) : []
  return { need, by, ...(waived.length ? { waived } : {}) }
}

export function sanitizeTask(v: unknown): Task | null {
  if (!isObj(v) || !idOk(v.id) || !idOk(v.assigner) || !idOk(v.assignee)) return null
  if (!TASK_STATES.includes(v.state as TaskState)) return null
  if (!finite(v.createdAt) || !finite(v.updatedAt) || !intIn(v.rev, 0, SEQ_MAX) || !intIn(v.round, 0, 1000)) return null
  const title = typeof v.title === 'string' ? cleanLine(rawCap(v.title)) : null
  if (title === null) return null
  const t1 = stripMarkersDeep(title)
  if (t1 === '') return null
  const state = v.state as TaskState
  const t: Task = {
    id: v.id, title: clipTo(t1, TASK_LIMITS.title),
    brief: v.brief === null ? null : optText(v.brief, TASK_LIMITS.brief) ?? '',
    refs: sanitizeRefs(v.refs),
    assigner: v.assigner, assignerName: taskNameOf(v.assignerName), assignee: v.assignee, assigneeName: taskNameOf(v.assigneeName),
    state, round: v.round, createdAt: v.createdAt, updatedAt: v.updatedAt, rev: v.rev,
    entries: Array.isArray(v.entries) ? v.entries.slice(0, TASK_LIMITS.entriesPerTask + TASK_LIMITS.entriesTerminalReserve).map(sanitizeEntry).filter((e): e is TaskEntry => e !== null) : []
  }
  const project = v.briefRedacted === true ? undefined : sanitizeProject(v.project); if (project) t.project = project
  if (v.briefRedacted === true) t.briefRedacted = true
  if (typeof v.due === 'string' && validDue(v.due)) t.due = v.due
  if (state === 'closed') t.closeReason = CLOSE_REASONS.includes(v.closeReason as CloseReason) ? (v.closeReason as CloseReason) : 'cancelled'
  if (idOk(v.closedBy)) t.closedBy = v.closedBy
  if (finite(v.endedAt)) t.endedAt = v.endedAt
  if (isObj(v.delivery) && finite(v.delivery.at) && idOk(v.delivery.by) && intIn(v.delivery.round, 0, 1000)) {
    const git = v.delivery.redacted === true ? undefined : sanitizeGit(v.delivery.git)
    t.delivery = {
      summary: optText(v.delivery.summary, TASK_LIMITS.summary) ?? '', refs: sanitizeRefs(v.delivery.refs),
      at: v.delivery.at, by: v.delivery.by, round: v.delivery.round, ...(v.delivery.redacted === true ? { redacted: true } : {}), ...(git ? { git } : {})
    }
  }
  return t
}

/** 逐条宽松：不合法（sanitizeTask 为 null）或 id 重复的任务只跳过并计数；条数超 max 仍整体 null */
function sanitizeAll(v: unknown, max: number): { tasks: Task[]; skipped: number } | null {
  if (!Array.isArray(v) || v.length > max) return null
  const out: Task[] = []
  const seen = new Set<string>()
  let skipped = 0
  for (const x of v) {
    const s = sanitizeTask(x)
    if (!s || seen.has(s.id)) { skipped++; continue }
    seen.add(s.id); out.push(s)
  }
  return { tasks: out, skipped }
}

/** 解析 GET /room/tasks 响应体：顶层结构（rev / reset / 体积 / 条数）严格，不对整体 null；单条任务不合法或 id 重复只跳过并计 skipped。与 parseCardsBody 的整批 null 不同——任务账本跨版本演进，需容忍未知形态，一条坏任务不能让任务板整个消失 */
export function parseTasksBody(text: string): { rev: number; reset: boolean; truncated: boolean; tasks: Task[]; skipped: number } | null {
  if (typeof text !== 'string' || text.length > TASK_LIMITS.parseChars) return null
  let x: unknown
  try { x = JSON.parse(text) } catch { return null }
  if (!isObj(x) || !intIn(x.rev, 0, SEQ_MAX) || typeof x.reset !== 'boolean') return null
  const r = sanitizeAll(x.tasks, TASK_LIMITS.tasksMax)
  return r ? { rev: x.rev, reset: x.reset, truncated: x.truncated === true, tasks: r.tasks, skipped: r.skipped } : null
}

/** 严格解析「加载更早的」分页响应：{ tasks, more, next }。next = 下一页游标（endedAt + 任务 id） */
export function parseTasksPageBody(text: string): { tasks: Task[]; more: boolean; next: { at: number; id: string } | null; skipped: number } | null {
  if (typeof text !== 'string' || text.length > TASK_LIMITS.parseChars) return null
  let x: unknown
  try { x = JSON.parse(text) } catch { return null }
  if (!isObj(x) || typeof x.more !== 'boolean') return null
  const r = sanitizeAll(x.tasks, TASK_LIMITS.pageMax)
  if (!r) return null
  let next: { at: number; id: string } | null = null
  if (x.next !== null) {
    if (!isObj(x.next) || !finite(x.next.at) || !idOk(x.next.id)) return null
    next = { at: x.next.at, id: x.next.id }
  }
  return { tasks: r.tasks, more: x.more, next, skipped: r.skipped }
}

// ── 通知与 IPC 结果（第 2 份）：主进程与渲染层共用 ──
export type TaskNoticeKind = 'assigned' | 'commented' | 'delivered' | 'rejected'
/** 通知负载：只有标题、动作、对方名字；**绝无说明原文 / 评论正文** */
export interface TaskNotice { kind: TaskNoticeKind; task: string; title: string; fromName: string; ask?: boolean; batch?: number }
export interface TaskNoticeEvent extends TaskNotice { spaceId: string }
/** room:tasks 的返回。gone = 参与者已被移出 / 房间已关闭（在途任务按「房间关闭」展示，D11） */
export type TasksSnapshotResult =
  | { ok: true; rev: number; tasks: Task[]; stale: boolean; synced: boolean; truncated: boolean; gone: boolean }
  | { ok: false; error: 'bad-args' | 'no-room' }
/** room:tasksPage 的返回（「加载更早的」）。next = 下一页游标 */
export type TasksPageResult =
  | { ok: true; tasks: Task[]; more: boolean; next: { at: number; id: string } | null }
  | { ok: false; error: TaskError | 'bad-args' | 'no-room'; index?: number }
