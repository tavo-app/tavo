// 「去验收」的纯逻辑：验收人（派活人）点它 → 打开验收弹窗（规格 b1v；弹窗本体见 ReviewDialog / reviewModel）。
//   · 弹窗里列出交付的每一项链接 / 团队卡片（reviewTargets），点哪项开哪项（链接走主进程只开 https，卡片在画布上定位）；
//   · 已打开过的项在本机标「已看过」（只存本机，不进房间；任务终态后清除，D91）——只是提示，不卡验收。
// 「验收」「退回…」只在弹窗里；打不开只提示原因，不阻止验收或退回。零 react / electron，node --test 直接测。
import { TASK_LIMITS, isTerminal, type Task, type TaskRef } from '../../../../../shared/roomTasks.ts'

export interface ReviewTarget { key: string; kind: 'link' | 'card'; /** 在 delivery.refs 里的下标（主进程按它取 URL） */ index: number; url?: string; cardId?: string }

/** 交付成果里可点开的项（链接 / 团队卡片）；被房主撤回的交付没有 */
export function reviewTargets(task: Pick<Task, 'delivery'>): ReviewTarget[] {
  const d = task.delivery
  if (!d || d.redacted) return []
  const out: ReviewTarget[] = []
  d.refs.slice(0, TASK_LIMITS.refs).forEach((r: TaskRef, index) => {
    // 未知 kind / 缺字段的引用不产生菜单项（下标仍按 delivery.refs 的原位置，主进程按它取 URL）
    if (r.kind === 'link' && typeof r.url === 'string') out.push({ key: seenKey(d, index), kind: 'link', index, url: r.url })
    else if (r.kind === 'card' && typeof r.cardId === 'string' && r.cardId) out.push({ key: seenKey(d, index), kind: 'card', index, cardId: r.cardId })
  })
  return out
}
/** 交付轮次：旧数据没有 round 时用交付时间。「已看过」按它区分——退回后重新交付是新的成果，不继承上一轮的已看过 */
const deliveryRound = (d: { round?: number; at: number }): number => (typeof d.round === 'number' ? d.round : d.at)
export const seenKey = (d: { round?: number; at: number }, index: number): string => `r${deliveryRound(d)}d${index}`

/** 只有能验收的派活人（D93）、且已有交付才有「去验收」（点它打开验收弹窗，规格 b1v）。口径与弹窗里的「验收」同源：taskPerms(task, me).accept（可编辑 / 房主 + 派活人 + 待验收） */
export { canGoReview } from '../../../../../shared/roomTasks.ts'

// ── 已看过（本机）──
export type SeenMap = Record<string, string[]>
const keyOf = (spaceId: string, taskId: string): string => `${spaceId}:${taskId}`
export function markSeen(m: SeenMap, spaceId: string, taskId: string, key: string): SeenMap {
  const k = keyOf(spaceId, taskId)
  const cur = m[k] ?? []
  return cur.includes(key) ? m : { ...m, [k]: [...cur, key] }
}
export const isSeen = (m: SeenMap, spaceId: string, taskId: string, key: string): boolean => (m[keyOf(spaceId, taskId)] ?? []).includes(key)
/** 任务进入终态（或快照完整且任务已不存在）后清掉它的「已看过」；快照不完整（离线 / 截断 / 没同步）时只清已知终态的，缺的不动 */
export const SEEN_MAX_KEYS = 500 // 本机偏好里最多留多少条（空间:任务）记录，防文件无限长
export function sweepSeen(m: SeenMap, spaceId: string, tasks: readonly Task[], complete: boolean): SeenMap {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const prefix = `${spaceId}:`
  let out = m
  for (const k of Object.keys(m)) {
    if (!k.startsWith(prefix)) continue
    const t = byId.get(k.slice(prefix.length))
    if ((t && isTerminal(t.state)) || (!t && complete)) { if (out === m) out = { ...m }; delete out[k]; continue }
    // 任务还在、但已重新交付（新一轮）：旧轮次的已看过没有意义，清掉（选择：清，不保留）
    if (t?.delivery) {
      const cur = `r${deliveryRound(t.delivery)}d`
      const keep = m[k].filter((x) => x.startsWith(cur))
      if (keep.length !== m[k].length) { if (out === m) out = { ...m }; if (keep.length) out[k] = keep; else delete out[k] }
    }
  }
  return out
}
export function parseSeen(text: string | null): SeenMap {
  if (!text) return {}
  try {
    const j = JSON.parse(text) as unknown
    if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
    const out: SeenMap = {}
    for (const [k, v] of Object.entries(j as Record<string, unknown>).slice(0, SEEN_MAX_KEYS)) {
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = (v as string[]).slice(0, TASK_LIMITS.refs)
    }
    return out
  } catch { return {} }
}

/** 打不开时的原因 → 词典键后缀（teamTasks.go.why.*） */
export function whyKey(error: string): 'not-found' | 'bad-link' | 'open-failed' | 'no-card' | 'no-room' | 'other' {
  return error === 'not-found' || error === 'bad-link' || error === 'open-failed' || error === 'no-card' || error === 'no-room' ? error : 'other'
}

/** 小菜单的键盘导航（原「去验收」小菜单所用，b1v 起去验收改为弹窗；现由 teamDblclickMenu 使用）：当前焦点下标 cur（-1 = 还没聚焦任何项）+ 按键 → 下一个下标；不是导航键 / 没有项返回 null（调用方不拦截） */
export function menuStep(cur: number, key: string, n: number): number | null {
  if (n <= 0) return null
  if (key === 'ArrowDown') return cur < 0 ? 0 : (cur + 1) % n
  if (key === 'ArrowUp') return cur < 0 ? n - 1 : (cur - 1 + n) % n
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  return null
}

/** 点「去验收 ▸」是关还是开（点按钮 = 开/关切换）。鼠标点击（detail > 0）以按下那一刻菜单是否开着为准——useDismiss 的 mousedown 会先把它关掉，
 *  随后的 click 不能再开回来；键盘激活（detail = 0，没有 pointerdown）只看当前菜单状态，否则「按下后拖出按钮外松手」残留的标志会吞掉下一次键盘激活 */
export function toggleIntent(detail: number, openAtDown: boolean, menuOpen: boolean): 'close' | 'open' {
  return (detail > 0 ? openAtDown : menuOpen) ? 'close' : 'open'
}

const LABEL_TAIL_MAX = 24
/** 去控制字符（C0 / DEL / C1 / 行分隔符），不用正则免得转义被编辑器写成真字符 */
function stripControl(s: string): string {
  return Array.from(s).filter((ch) => { const c = ch.codePointAt(0) ?? 0; return !(c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) }).join('')
}
/** 菜单项上的链接名：主机名 + 路径末段（同域名多个链接可区分）。IDN 保持 punycode（URL 解析的结果）；末段去控制字符、超长截断加 …；解析不了就原样清洗截断 */
export function linkLabelOf(url: string): string {
  const cut = (s: string): string => { const a = Array.from(stripControl(s)); return a.length > LABEL_TAIL_MAX ? a.slice(0, LABEL_TAIL_MAX).join('') + '…' : a.join('') }
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    let seg = u.pathname.split('/').filter(Boolean).pop() ?? ''
    try { seg = decodeURIComponent(seg) } catch { /* 保持原样 */ }
    const tail = cut(seg)
    return tail ? `${host}/${tail}` : host
  } catch { return cut(url) }
}

export const goReviewVariant = (compact: boolean): string => (compact ? ' ui-btn--ghost' : ' ui-btn--primary')
