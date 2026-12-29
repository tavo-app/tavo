// 手机端额度动作 `quota` 的回包：把电脑端额度快照精简成手机要画的东西。纯函数。
// **口径只有一份**：过期窗口 / 没数的家 / 数字取更高 / omp 取 label 都走 quotaSegments + ringModel（电脑端额度条同源）；
// hot 用 isHot（服务端 severity 优先），手机不自己判。回包是白名单拼出来的——快照里多出来的任何字段都不会漏给手机。
import { isHot, type QuotaSnapshot, type QuotaWindow } from './quota.ts'
import { quotaSegments, ringModel, type QuotaSegment } from './quotaSegments.ts'

export interface PhoneQuotaWindow { percent: number; windowMinutes?: number; resetsAt?: number; hot: boolean }
export interface PhoneQuotaModel { id: string; percent: number; resetsAt?: number; hot: boolean }
export interface PhoneQuotaItem {
  id: string
  name: string
  plan?: string
  windows: PhoneQuotaWindow[]
  models?: PhoneQuotaModel[]
  top: { percent: number; hot: boolean }
  updatedAt: number
  children?: PhoneQuotaItem[]
}
export interface PhoneQuotaView { v: 1; at: number; items: PhoneQuotaItem[] }

const pct = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0)
// 怪数（小数 / Infinity / NaN / 超大）不漏给手机：iOS 端 Int 解码遇到会让整块额度静默解码失败。windowMinutes 取整，超出安全整数范围当没有
const mins = (n: unknown): { windowMinutes: number } | {} => (typeof n === 'number' && Number.isFinite(n) && Number.isSafeInteger(Math.round(n)) ? { windowMinutes: Math.round(n) } : {})
const rst = (n: unknown): { resetsAt: number } | {} => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e15 ? { resetsAt: n } : {})
const win = (x: QuotaWindow): PhoneQuotaWindow => ({
  percent: pct(x.percent),
  ...mins(x.windowMinutes),
  ...rst(x.resetsAt),
  hot: isHot(x)
})

function itemOf(seg: QuotaSegment, now: number): PhoneQuotaItem | null {
  const rm = ringModel(seg.q, now)
  if (!rm) return null
  const windows = rm.windows.map(win)
  const models = windows.length ? undefined : rm.models.map((m) => ({ id: m.modelId, percent: pct(m.percent), ...rst(m.resetsAt), hot: isHot(m) }))
  const topOf = models?.length ? models.reduce((a, b) => (b.percent > a.percent ? b : a)) : undefined
  return {
    id: seg.brand === 'omp' ? seg.id : seg.brand,
    name: seg.brand === 'claude' ? 'Claude Code' : seg.brand === 'codex' ? 'Codex' : seg.name,
    ...(seg.q.planType ? { plan: seg.q.planType } : {}),
    windows,
    ...(models ? { models } : {}),
    top: { percent: pct(topOf ? topOf.percent : rm.top.percent), hot: [...rm.windows, ...rm.models].some(isHot) },
    updatedAt: seg.q.updatedAt
  }
}

export function buildPhoneQuota(snapshot: QuotaSnapshot, now: number): PhoneQuotaView {
  const segs = quotaSegments(snapshot, now)
  const out: PhoneQuotaItem[] = []
  for (const brand of ['claude', 'codex'] as const) {
    const seg = segs.find((s) => s.brand === brand)
    const it = seg && itemOf(seg, now)
    if (it) out.push(it)
  }
  const children = segs.filter((s) => s.brand === 'omp' && !s.unavailable).map((s) => itemOf(s, now)).filter((x): x is PhoneQuotaItem => !!x)
  if (children.length) {
    const top = children.reduce((a, b) => (b.top.percent > a.top.percent ? b : a))
    out.push({
      id: 'omp', name: 'TAVO harness', windows: [],
      top: { percent: top.top.percent, hot: children.some((c) => c.top.hot) },
      updatedAt: Math.max(...children.map((c) => c.updatedAt)),
      children
    })
  }
  return { v: 1, at: now, items: out }
}
