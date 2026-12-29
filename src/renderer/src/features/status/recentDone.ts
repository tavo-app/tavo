import { botTaskId } from './botActivity.ts'

export const RECENT_SHOWN = 5
/** 多记几条：此刻又在跑的、已经删掉的要从 5 条里剔掉，剔完还得有得补 */
export const RECENT_KEPT = 15

export interface RecentChat {
  /** 对话的存档名（节点 chatId ?? 节点 id，分屏里是 historyKey ?? leafId）；Bot 对话是它的任务 id */
  key: string
  projectId: string
  /** 对话在聊什么（没起名时是内容摘要）：重新打开时当标题用，不直接显示 */
  title: string
  /** 用户给它起的名；没起就没有，面板退到角色名 / agent 名 */
  name?: string
  at: number
  cli?: string
  roleId?: string
  bot?: { projectId: string; botId: string; conversationId: string }
}

interface Pane {
  kind: string; sessionId?: string; historyKey?: string; owner?: string; cli?: string; resumeCli?: string; roleId?: string
  projectId?: string; botId?: string; conversationId?: string; draft?: unknown
}
export interface RecentCtx {
  tabs: readonly { id: string; title?: string; customTitle?: boolean; projectId?: string | null; root: unknown }[]
  frames: readonly { id: string; nodes: readonly { id: string; leafId?: string; name?: string; chatId?: string }[] }[]
}
type LeavesOf = (root: unknown) => { id: string; pane: Pane }[]

/** 此刻开着的一段对话 */
export interface OpenChat extends Omit<RecentChat, 'at' | 'title' | 'name'> {
  tabId: string; leafId: string; frameId?: string; nodeId?: string
  /** 状态信号按它记；还没起过会话的没有 */
  taskId?: string
  /** 用户起的名；没起是空串，标题由调用方拿对话摘要补 */
  name: string
  paneCli?: string; resumeCli?: string
}

/** 开着的 AI 对话（终端不算）。团队成员、定时任务、个人助理的对话不算：不是用户自己开的一段 */
export function openChats(ctx: RecentCtx, leavesOf: LeavesOf): OpenChat[] {
  const at = new Map(ctx.frames.flatMap((f) => f.nodes.flatMap((n) => (n.leafId ? [[n.leafId, { f: f.id, n }] as const] : []))))
  return ctx.tabs.flatMap((t) => leavesOf(t.root).flatMap(({ id, pane: p }): OpenChat[] => {
    if (!t.projectId) return []
    const on = at.get(id)
    const base = { tabId: t.id, leafId: id, projectId: t.projectId, ...(on ? { frameId: on.f, nodeId: on.n.id } : {}) }
    const name = (on?.n.name || (t.customTitle ? t.title : '') || '').trim()
    if (p.kind === 'botConversation') {
      if (p.draft || !p.botId || !p.conversationId || p.projectId !== t.projectId) return []
      const bot = { projectId: t.projectId, botId: p.botId, conversationId: p.conversationId }
      return [{ ...base, key: botTaskId(bot), taskId: botTaskId(bot), bot, name: name || (t.title ?? '').trim() }]
    }
    if (p.kind !== 'agent' || p.owner) return []
    return [{
      ...base, key: on ? on.n.chatId ?? on.n.id : p.historyKey || id, name,
      ...(p.sessionId ? { taskId: p.sessionId } : {}), ...(p.roleId ? { roleId: p.roleId } : {}),
      ...(p.cli ? { paneCli: p.cli } : {}), ...(p.resumeCli ? { resumeCli: p.resumeCli } : {})
    }]
  }))
}

/** 刚停下的那几个任务：上一刻在跑、这一刻不在跑，也不是停下来等用户 */
export function justFinished(before: readonly string[], now: readonly string[], waiting: (id: string) => boolean): string[] {
  const on = new Set(now)
  return before.filter((id) => !on.has(id) && !waiting(id))
}

/** 新结束的放最前；同一段对话只留最近一次 */
export function addRecent(list: readonly RecentChat[], next: RecentChat): RecentChat[] {
  return [next, ...list.filter((x) => x.key !== next.key)].slice(0, RECENT_KEPT)
}

/** 开着的对话改了名 / 清了名：记录跟着改，关掉之后还认得。没有变化返回原数组 */
export function syncNames(list: readonly RecentChat[], open: readonly OpenChat[]): readonly RecentChat[] {
  const names = new Map(open.map((c) => [c.key, c.name]))
  const stale = (r: RecentChat): boolean => names.has(r.key) && names.get(r.key) !== (r.name ?? '')
  if (!list.some(stale)) return list
  return list.map((r) => {
    if (!stale(r)) return r
    const { name: _old, ...rest } = r, name = names.get(r.key)
    return name ? { ...rest, name } : rest
  })
}

/** 读回来的存档：坏掉的条目丢掉，不让一条坏的挡住整个列表 */
export function parseRecent(raw: unknown): RecentChat[] {
  if (!Array.isArray(raw)) return []
  const str = (v: unknown): v is string => typeof v === 'string' && v !== ''
  return raw.flatMap((x): RecentChat[] => {
    const r = (x ?? {}) as Partial<RecentChat>
    if (!str(r.key) || !str(r.projectId) || typeof r.title !== 'string' || !Number.isFinite(r.at)) return []
    const b = r.bot
    if (b && !(str(b.projectId) && str(b.botId) && str(b.conversationId))) return []
    return [{ key: r.key, projectId: r.projectId, title: r.title, at: r.at!, ...(str(r.name) ? { name: r.name } : {}), ...(str(r.cli) ? { cli: r.cli } : {}), ...(str(r.roleId) ? { roleId: r.roleId } : {}), ...(b ? { bot: b } : {}) }]
  }).slice(0, RECENT_KEPT)
}

export interface RecentHistory { projectId: string; leafId: string; savedAt: number; title: string; resumeCli: string | null; lastAsk?: string }

/** 面板上画的那几条。`history` 还没读到时传 null：先按记下来的画，不剔除 */
export function recentRows(o: {
  saved: readonly RecentChat[]; open: readonly OpenChat[]; history: readonly RecentHistory[] | null
  projects: ReadonlySet<string>; busy: (taskId: string) => boolean
}): RecentChat[] {
  const open = new Map(o.open.map((c) => [c.key, c])), hist = new Map(o.history?.map((h) => [h.leafId, h]))
  const working = (key: string): boolean => { const id = open.get(key)?.taskId; return !!id && o.busy(id) }
  const kept = o.saved.filter((r) => o.projects.has(r.projectId) && !working(r.key) && (open.has(r.key) || !!r.bot || !o.history || hist.has(r.key)))
  // 补齐只往后接：开着的对话 savedAt 不准，排到真记过的前面就是在编时间
  const oldest = o.saved.length ? Math.min(...o.saved.map((r) => r.at)) : Infinity, seen = new Set(o.saved.map((r) => r.key))
  const fill = [...hist.values()].filter((h) => !seen.has(h.leafId) && h.savedAt < oldest && o.projects.has(h.projectId) && !working(h.leafId))
    .map((h): RecentChat => ({ key: h.leafId, projectId: h.projectId, title: h.title, at: h.savedAt, ...(h.resumeCli ? { cli: h.resumeCli } : {}) }))
  return [...kept, ...fill].sort((a, b) => b.at - a.at).slice(0, RECENT_SHOWN)
}
