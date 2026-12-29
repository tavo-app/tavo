// CLI 更新界面两处（设置页 CliUpdatesPanel、右下角通知卡 CliUpdateNotice）共用的小件（2026-12-21）。
// 「该出哪张卡 / 该放哪个按钮 / 进度怎么算」在 shared/cliUpdates.ts；这里只有显示名和「还剩多久」的估算。
import type { UpdatableCli } from '../../../../shared/cliUpdates'

/** 两家 CLI 的显示名：品牌名，不翻译 */
export const CLI_UPDATE_NAMES: Record<UpdatableCli, string> = { codex: 'Codex', claude: 'Claude Code' }

/** 下载占进度条的前多少（百分数）；剩下的留给下完之后的解包与启动校验 */
export const CLI_BAR_DOWNLOAD_MAX = 90
/** 校验那一段条慢慢走到这里为止，不到头：到头 = 真的好了（卡片那时已经换成「已就绪」） */
export const CLI_BAR_VERIFY_MAX = 97

export function cliDisplayPct(received: number, total: number | undefined): number | undefined {
  if (!total || total <= 0) return undefined
  const f = Math.max(0, Math.min(1, received / total))
  return Math.floor(CLI_BAR_DOWNLOAD_MAX * Math.pow(f, 1.8))
}

export type CliNoticeGate = 'open' | 'onboarding' | 'waiting'
export type CliNoticeGateEvent = 'onboarding-open' | 'onboarding-closed' | 'user-act'

/** 只有「引导开过 → 关了 → 用户动了手」这条路会放行；引导期间的点击不算（那是在走引导，不是在用应用）。 */
export function cliNoticeGateNext(gate: CliNoticeGate, event: CliNoticeGateEvent): CliNoticeGate {
  if (event === 'onboarding-open') return 'onboarding'
  if (event === 'onboarding-closed') return gate === 'onboarding' ? 'waiting' : gate
  return gate === 'waiting' ? 'open' : gate
}

/** 估算的起点：第一次看到进度的时刻与当时已下载的字节 */
export interface CliEtaStart { at: number; received: number }

/** 样本至少攒这么久才报「剩余约 N 秒」：刚起步那一下速度抖得厉害，报出来的数会乱跳 */
export const CLI_ETA_MIN_MS = 1500

/** 剩余秒数 =（总量 − 已下载）÷ 这段时间的平均速度。没有总量、样本不够、没在往前走、已经下完：都不报（null）。 */
export function cliEtaSeconds(start: CliEtaStart | null, now: number, received: number, total?: number): number | null {
  if (!start || !total || total <= 0 || received >= total) return null
  const elapsed = now - start.at
  const got = received - start.received
  if (elapsed < CLI_ETA_MIN_MS || got <= 0) return null
  const seconds = Math.ceil((total - received) / (got / (elapsed / 1000)))
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}
