// 额度条上要显示哪几段、按什么顺序。**从 QuotaBar 里提出来的纯函数。**
//
// 提出来的理由与 `agentChat/userMessages.ts` 那次一样：埋在组件里没法单测，
// 而它恰好是最容易悄悄错的一块 —— 原来的写法是 `hasCodex && hasClaude && <sep/>`，
// 两段时对，**加第三段时就会漏掉一个分隔符**，或者要写三条互相嵌套的条件、
// 加第四段时再错一次。而这种错不会让任何东西报警，只是界面上少一根竖线。
import { isHot, isWindowExpired, type CliQuota, type QuotaSnapshot, type QuotaWindow } from './quota.ts'
/** ET 额度的显示选择（电脑端额度条用；手机端恒为全部）。从 features/quota/ompProviderPreference.ts 搬来，那边改成 re-export。 */
export interface OmpQuotaSelection { all: boolean; provider?: string }

/** 这个 CLI 现在**还算数**的那些格子。（从 QuotaBar 挪过来的，行为一字未改。）
 *
 *  过了重置时刻的要作废：事件流只在跨阈值时才报，「本周 79% → 窗口重置 → 下周一直
 *  没到阈值」这条路上没有任何东西会来覆盖它，那个 79% 会一直挂着，
 *  tooltip 里的「X 月 X 日重置」指的还是已经过去的时刻。 */
export function liveCells(q: CliQuota | undefined, now: number): QuotaWindow[] {
  if (!q) return []
  return [q.primary, q.secondary, ...(q.models ?? [])].filter((w): w is QuotaWindow => !!w && !isWindowExpired(w, now))
}

// 不跟 AgentId 收：额度条的品牌是「有额度可显示的那几家」，不是 agent 名单。
export type QuotaBrand = 'claude' | 'codex' | 'omp'

export interface QuotaSegment {
  /** 稳定锚点；ET 为 omp:<provider>，品牌图标另由 brand 决定。 */
  id: string
  brand: QuotaBrand
  name: string
  unavailable?: boolean
  /** Claude 的额度接口直连没得到用户同意（2026-10-11）。没别的数据时这一段整个是「未启用」占位；
   *  有 statusline / 对话事件来的数时照常画环，面板里多一行「直连未启用 · 开启」。 */
  consentOff?: boolean
  /** 同意了、但还没读（首启确认后扣着，或系统框被拒 / 没理，F8）。没别的数据时这一段是「已同意，还没读取」占位；
   *  有 statusline / 对话事件来的数时也打标，照常画环，面板固定后露出「读取」。consentOff 优先（没同意就谈不上读） */
  pendingRead?: boolean
  q: CliQuota
}

/**
 * 有数据的那几段，**顺序固定**。
 *
 * 顺序写死而不是按快照的键序：键序取决于谁先被写进去，
 * 于是用户每次瞟一眼额度条都要重新找哪个是哪个。
 *
 * 「有没有数据」的判据是 `liveCells` —— 它会把**已经过了重置时刻**的窗口滤掉。
 * 那种数字不再代表任何东西（周窗口重置之后，上周的 79% 挂在那儿比空着更误导）。
 *
 * omp 那段的名字取 `label`：同一个 omp 可以配不同服务商，
 * 只显示「omp」看不出这是谁的额度。
 */
export function quotaSegments(
  q: QuotaSnapshot,
  now: number,
  opts: { claudeConsentOff?: boolean; claudePending?: boolean; omp?: OmpQuotaSelection } = {}
): QuotaSegment[] {
  const parts: QuotaSegment[] = []
  if (q.codex && liveCells(q.codex, now).length) parts.push({ id: 'codex', brand: 'codex', name: 'Codex', q: q.codex })
  if (q.claude && liveCells(q.claude, now).length) parts.push({ id: 'claude', brand: 'claude', name: 'Claude Code', q: q.claude })
  // 未同意优先：两个都给时只标 consentOff
  const flag: Pick<QuotaSegment, 'consentOff' | 'pendingRead'> | null = opts.claudeConsentOff
    ? { consentOff: true }
    : opts.claudePending
      ? { pendingRead: true }
      : null
  if (flag) {
    const i = parts.findIndex((p) => p.id === 'claude')
    if (i >= 0) parts[i] = { ...parts[i], ...flag }
    else parts.splice(parts[0]?.id === 'codex' ? 1 : 0, 0, { id: 'claude', brand: 'claude', name: 'Claude Code', q: { updatedAt: 0 }, unavailable: true, ...flag })
  }

  const map = q.ompByProvider ?? {}
  const selection = opts.omp ?? { all: true }
  const entries = selection.all
    ? Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
    : selection.provider
      ? [[selection.provider, map[selection.provider]] as const]
      : []
  for (const [provider, entry] of entries) {
    if (!entry) continue
    const unavailable = entry.status === 'unavailable' || liveCells(entry.quota, now).length === 0
    parts.push({
      id: `omp:${provider}`,
      brand: 'omp',
      name: entry.quota?.label ?? `TAVO harness · ${provider}`,
      q: entry.quota ?? { updatedAt: entry.at },
      ...(unavailable ? { unavailable: true } : {})
    })
  }
  const hasOmp = parts.some((part) => part.brand === 'omp')
  if (!selection.all && !hasOmp) {
    parts.push({ id: selection.provider ? `omp:${selection.provider}` : 'omp', brand: 'omp', name: selection.provider ? `TAVO harness · ${selection.provider}` : 'TAVO harness', q: { updatedAt: 0 }, unavailable: true })
  }
  return parts
}

/** 图标环的数据模型：**画几圈、各是哪个窗口、数字取哪个**。纯函数、有单测。
 *
 *  · 圈数：primary（短窗口，Claude 的 5 小时）在外，secondary（长窗口，每周）在内；
 *    只剩一个窗口就一圈，不留空环。两个窗口都没有时退到 omp 的按模型额度，取用得最多的那个画一圈
 *    （那种账号没有账号级窗口，面板里再逐个列模型）。
 *  · 数字取**更高**的那个 —— 回答「我会不会先被掐断」。
 *  · 过了重置时刻的窗口不算（`liveCells` 的口径）。 */
export interface RingModel {
  /** 由外到内，1~2 个 */
  rings: QuotaWindow[]
  /** 数字所对应的窗口（百分比最高的那个） */
  top: QuotaWindow
  /** 账号级窗口（primary/secondary）。面板第一层按它列；为空时第一层改列按模型额度 */
  windows: QuotaWindow[]
  models: (QuotaWindow & { modelId: string })[]
}

export function ringModel(q: CliQuota | undefined, now: number): RingModel | null {
  if (!q) return null
  const windows = [q.primary, q.secondary].filter((w): w is QuotaWindow => !!w && !isWindowExpired(w, now))
  const models = (q.models ?? []).filter((w) => !isWindowExpired(w, now))
  const rings = windows.length ? windows : models.length ? [models.reduce((a, b) => (b.percent > a.percent ? b : a))] : []
  if (!rings.length) return null
  const top = rings.reduce((a, b) => (b.percent > a.percent ? b : a))
  return { rings, top, windows, models }
}

/** 「文字」形式的数据模型：名字 + 每个窗口一个百分比（`Codex 27% 18%`）。
 *
 *  **数字和图标环是同一份数据**（直接用 `ringModel`）—— 三种形式永远在说同一件事，
 *  区别只在长相。omp 只有按模型额度时，只列用得最多的那个模型（和环上画的一样），
 *  不把所有模型铺成一长串：详细的留给悬停面板。
 *  暂不可用不编数字（查询失败不是零额度）；没有活窗口返回 null，整个不出现。 */
export interface TextItem {
  percent: number
  /** 超线：走 `isHot`（服务端判定优先，没有才回退到百分比阈值） */
  hot: boolean
}
export interface TextModel {
  name: string
  items: TextItem[]
  unavailable: boolean
}

export function textModel(seg: QuotaSegment, now: number): TextModel | null {
  if (seg.unavailable) return { name: seg.name, items: [], unavailable: true }
  const rm = ringModel(seg.q, now)
  if (!rm) return null
  return { name: seg.name, items: rm.rings.map((w) => ({ percent: w.percent, hot: isHot(w) })), unavailable: false }
}

/** 环上实际画的弧长百分比。**非零但很小时撑到 3%** —— 2% 的弧画出来不到一个线宽，
 *  看着像没有；参考图里 2% 也是一个能看见的小点。 */
export function arcPercent(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0
  return Math.min(100, Math.max(percent, 3))
}
