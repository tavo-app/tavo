import { isTerminal, type Task, type TaskMe } from '../../../../../shared/roomTasks.ts'
import { pendingForMeItems } from './turnModel.ts'

/** 可见停留多久算已读 */
export const UNREAD_DWELL_MS = 2000
/** 行与滚动容器相交比例达到它才算「可见」 */
export const UNREAD_VIEW_RATIO = 0.6
/** 停留计时的检查间隔（只在行未读且在视口里时跑） */
export const UNREAD_TICK_MS = 250
/** 本机最多留多少条（空间:任务）记录 */
export const UNREAD_MAX_KEYS = 500

export interface UnreadState {
  /** 本机存储创建时刻：时刻 ≤ since 的事件视为已读（第一次升级后不满屏未读） */
  since: number
  /** `${spaceId}:${taskId}` → 已读到的签名 */
  read: Record<string, number>
}

const keyOf = (spaceId: string, taskId: string): string => `${spaceId}:${taskId}`
const FLOW = new Set(['assign', 'start', 'deliver', 'reject'])

/** 签名：0 = 没有轮到我的新信息 */
export function unreadSigOf(t: Task, me: TaskMe, caps2a: boolean): number {
  if (isTerminal(t.state)) return 0
  const items = pendingForMeItems(t, me, caps2a).filter((x) => x.kind !== 'deliver')
  let sig = 0
  for (const it of items) {
    if (it.entryId) {
      const e = t.entries.find((x) => x.id === it.entryId)
      if (e) sig = Math.max(sig, e.at, e.editedAt ?? 0)
    } else {
      let at = t.createdAt
      for (const e of t.entries) if (FLOW.has(e.kind)) at = Math.max(at, e.at)
      sig = Math.max(sig, at)
    }
  }
  return sig
}

export const isUnread = (s: UnreadState, spaceId: string, taskId: string, sig: number): boolean =>
  sig > 0 && sig > (s.read[keyOf(spaceId, taskId)] ?? s.since)

/** 标为已读：只往前写（签名变小 = 待处理减少，不需要记）；没变化返回原对象 */
export function markUnread(s: UnreadState, spaceId: string, taskId: string, sig: number): UnreadState {
  const k = keyOf(spaceId, taskId)
  if (sig <= 0 || sig <= (s.read[k] ?? 0)) return s
  return { since: s.since, read: { ...s.read, [k]: sig } }
}

export const freshUnread = (now: number): UnreadState => ({ since: now, read: {} })

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
/** 读本机存储：读不出 / 形状不对 → null（调用方以「现在」建新基线并写回） */
export function parseUnread(text: string | null): UnreadState | null {
  if (!text) return null
  try {
    const j = JSON.parse(text) as unknown
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null
    const o = j as { since?: unknown; read?: unknown }
    if (!num(o.since)) return null
    const read: Record<string, number> = {}
    if (o.read && typeof o.read === 'object' && !Array.isArray(o.read)) {
      for (const [k, v] of Object.entries(o.read as Record<string, unknown>)) {
        if (Object.keys(read).length >= UNREAD_MAX_KEYS) break
        if (num(v)) read[k] = v
      }
    }
    return { since: o.since, read }
  } catch { return null }
}

/** 清理（同 goReviewModel.sweepSeen）：终态任务清掉；快照完整时已不存在的清掉；不完整时只清已知终态的。没变化返回原对象 */
export function sweepUnread(s: UnreadState, spaceId: string, tasks: readonly Task[], complete: boolean): UnreadState {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const prefix = `${spaceId}:`
  let read = s.read
  for (const k of Object.keys(s.read)) {
    if (!k.startsWith(prefix)) continue
    const t = byId.get(k.slice(prefix.length))
    if ((t && isTerminal(t.state)) || (!t && complete)) { if (read === s.read) read = { ...s.read }; delete read[k] }
  }
  return read === s.read ? s : { since: s.since, read }
}

/** 「可见」：行与滚动容器相交 ≥ 阈值、页面可见、窗口有焦点、任务面板是当前可见面板 */
export const dwellOk = (c: { ratio: number; visible: boolean; focused: boolean; panel: boolean }): boolean =>
  c.ratio >= UNREAD_VIEW_RATIO && c.visible && c.focused && c.panel

/** 停留计时一步：不可见 → 清零；可见 → 从第一次可见算起，满 need 毫秒 done */
export function dwellStep(since: number | null, now: number, ok: boolean, need: number = UNREAD_DWELL_MS): { since: number | null; done: boolean } {
  if (!ok) return { since: null, done: false }
  const s = since ?? now
  return { since: s, done: now - s >= need }
}
