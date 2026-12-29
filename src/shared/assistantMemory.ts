// 个人助理的记忆条目：类型、预算常量、纯规则（分层 / 保留分 / slug 校验）。
// 设计见 docs/superpowers/specs/2026-10-22-personal-assistant-design.md 第 4 节。零 electron、零 fs：主进程（main/assistant）与界面（记忆页）共用。

import type { EpisodeFacts } from './memoryUsed.ts'
export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference', 'episodic'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]
/** 条目状态：active 生效；superseded 被新条目取代（保留 90 天后归档）。归档 = 搬进 archive/ 目录，不是状态 */
export type MemoryStatus = 'active' | 'superseded'
/** L0 常驻索引 · L1 长期 · L2 工作记忆 · L3 情景（只在 journal）· archive 归档 */
export type MemoryTier = 'L0' | 'L1' | 'L2' | 'L3' | 'archive'

export interface MemoryEntry {
  /** 文件名（不含 .md），只许 [a-z0-9-]，见 isValidSlug */
  slug: string
  type: MemoryType
  scope: string
  title: string
  body: string
  /** 谁写的：`<cli>:<会话 id>` 或 `user`（用户在记忆页里手写） */
  source: string
  /** 写它的那段对话读过网页 / 插件返回的外部内容（防投毒标记，宿主盖，模型改不了） */
  external: boolean
  /** 以下三个时间戳由宿主盖戳，调用方（模型）传什么都不算 */
  created: string
  modified: string
  lastUsed: string | null
  status: MemoryStatus
  supersededBy: string | null
  /** 置顶：不被自动归档、保留分永远最高 */
  pinned: boolean
  /** 被读取的日期（UTC，YYYY-MM-DD），只留近 30 天，同一天读多次记多条 */
  reads: string[]
  /** 它是从哪份候选文件升上来的（相对助理目录的路径）。「彻底忘记」要把候选文件也从 git 历史里抹掉，所以要记着；用户手写的条目没有 */
  origin: string | null
  /** 出处（统一记忆第一期）：项目内相对路径 / `commit:<sha>` / `delivery:<批次>/<序号>` / `user:<日期>`，最多 5 个，宿主在 tools.ts 校验过。
   *  项目 Bot 记的条目必须有（没有就进待审）；助理的可以没有。没有时不写这一行，老文件不变 */
  cites?: string[]
  /** 出处失效了（文件没了 / 提交找不到）：标记留给后续任务的核对流程盖；没有时不写这一行 */
  stale?: true
}

/** 宿主卡的预算。**改一处要同步设计文档 4.2 / 4.4 与记忆页的容量条** */
export const MEMORY_BUDGET = {
  indexLines: 150,
  indexBytes: 8192,
  entryBytes: 1536,
  inboxPerDay: 50,
  titleChars: 80
} as const

export const DAY = 86_400_000

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/
/** slug 会拼进文件路径，只许安全字符：不能带分隔符、点、空格、大写 */
export function isValidSlug(s: unknown): s is string {
  return typeof s === 'string' && SLUG_RE.test(s)
}

/** UTC 日期 YYYY-MM-DD（读取记录、收件箱文件名都用它，结果与时区无关） */
export function dayStamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** 近 30 天（含窗口起点那天）被读取的次数 */
export function reads30(e: Pick<MemoryEntry, 'reads'>, now: number): number {
  const from = dayStamp(now - 30 * DAY)
  return e.reads.filter((d) => d >= from).length
}

const TYPE_WEIGHT: Record<MemoryType, number> = { user: 10, feedback: 10, reference: 6, project: 3, episodic: 0 }

/** 保留分：**只在常驻索引超限时决定挤出顺序，不决定删除**（删除只靠天数规则和用户确认）。
 *  类型权重 + 近 30 天读取次数的对数 − 闲置天数 ÷ 30；置顶永远最高。 */
export function retentionScore(e: MemoryEntry, now: number): number {
  if (e.pinned) return 1_000_000
  const lastTouch = Date.parse(e.lastUsed ?? e.created)
  const idleDays = Number.isFinite(lastTouch) ? Math.max(0, (now - lastTouch) / DAY) : 0
  return TYPE_WEIGHT[e.type] + 2 * Math.log2(1 + reads30(e, now)) - idleDays / 30
}

/** 所在层。archive 由存储层按目录判定，这里不管。episodic 永远不进索引；project 近期常用才提升到 L0。 */
export function tierOf(e: Pick<MemoryEntry, 'type'>, inIndex: boolean): Exclude<MemoryTier, 'archive'> {
  if (e.type === 'episodic') return 'L3'
  if (inIndex) return 'L0'
  return e.type === 'project' ? 'L2' : 'L1'
}

/** 记忆页一次拿到的全部数据（主进程 `assistant:overview` 的返回）。条目含正文：这是用户自己的记忆，只在本机界面里显示 */
export interface AssistantOverview {
  /** 助理目录（给「在 Finder 里显示」用；界面不展示路径文本） */
  root: string
  entries: { entry: MemoryEntry; tier: MemoryTier; inIndex: boolean }[]
  archived: MemoryEntry[]
  inbox: AssistantCandidate[]
  pending: AssistantCandidate[]
  index: { lines: number; bytes: number; included: number; excluded: number }
}
/** 收件箱 / 待审里的一条候选（kind:'forget' 是模型提交的「忘记请求」，title 是要忘记的条目 slug） */
export interface AssistantCandidate {
  id: string
  kind: 'note' | 'forget'
  type: MemoryType
  title: string
  body: string
  source: string
  external: boolean
  at: number
  /** preference 只出现在 D14A（2026-10-22 无感记忆）之前留下的老候选里；uncited / conflict 只出现在项目 Bot 的库里（统一记忆第一期） */
  reason?: 'external' | 'sensitive' | 'preference' | 'forget' | 'uncited' | 'conflict' | 'legacy' | 'delivery'
  slug?: string
  cites?: string[]
  /** reason:'conflict' 时和它冲突的已有条目 */
  conflictsWith?: string
}

/** 记忆范围（统一记忆第一期）：个人助理一份；每个 项目 × Bot 各一份。主进程实现在 main/assistant/scopes.ts，界面经 IPC 只传这个形状 */
export type MemoryScope = { kind: 'assistant' } | { kind: 'bot'; projectId: string; botId: string }

/** IPC 收到的范围先验形：没给 → 助理（老调用不变）；形状不对 → null（调用方回 invalid）。Bot 存不存在由主进程另查 */
export function parseMemoryScope(raw: unknown): MemoryScope | null {
  if (raw === undefined || raw === null) return { kind: 'assistant' }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.kind === 'assistant') return { kind: 'assistant' }
  const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200
  if (r.kind === 'bot' && id(r.projectId) && id(r.botId)) return { kind: 'bot', projectId: r.projectId, botId: r.botId }
  return null
}

/** 记忆页「最近经历」的一行（`memory:episodes` 的返回，只读）：召回库里宿主记下的经历，按时间倒序 */
export const EPISODE_KINDS = ['crew_event', 'user_said', 'session_brief', 'project_task', 'decision', 'artifact'] as const
export type EpisodeKind = typeof EPISODE_KINDS[number]
/** id = 定位用的 slug（episodeSlug，可能多行同一个：同一段对话每轮各写一行、memoryId 不变）；key = 这一行自己的召回库 id（唯一，给列表 key）；
 *  newest = 同 slug 里最新的那一行（列表按时间倒序，第一次出现的就是）——只有它可定位 / 高亮 */
/** text = 宿主写的中文原文（给 AI 的那份）；ep = 结构化字段，界面优先按它经 t() 画（裁定 R14），没有才退回 text */
export interface MemoryEpisodeView { id: string; key: string; kind: EpisodeKind; text: string; at: string; newest: boolean; ep?: EpisodeFacts }
