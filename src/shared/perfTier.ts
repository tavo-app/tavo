// 按机器分档的资源预算：档位、预算表与对外快照的形状（2026-10-19）。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md；判定逻辑在 main/runtime/tierPolicy.ts。
// 主进程与渲染层共用，零 electron / fs。

export type PerfTier = 'low' | 'standard' | 'high'
export type PerfTierSetting = 'auto' | PerfTier
export const PERF_TIERS: readonly PerfTier[] = ['low', 'standard', 'high']
export const isPerfTierSetting = (v: unknown): v is PerfTierSetting => v === 'auto' || v === 'low' || v === 'standard' || v === 'high'

/** 为什么是这一档（机读码，文案在渲染层词典 settings.runtime.tier.reason.*） */
export type TierReason =
  | 'mem-low' // 内存 < 9GB
  | 'cpu-low' // 逻辑核 ≤ 4
  | 'intel-mac' // Intel 芯片的 Mac
  | 'hw-high' // 内存 ≥ 30GB 且逻辑核 ≥ 10
  | 'hw-standard'
  | 'startup-slow' // 最近启动中位数 > 8 秒，自动降了一档
  | 'pressure' // 内存严重紧张次数多，自动降了一档

/** 软上限：能腾就腾，腾不出来就暂时超出、不拦用户；只有内存严重紧张时才硬收 */
export interface TierBudgets {
  /** 同时活着的网页节点 */
  webLive: number
  /** 网页节点离开视口多久拆掉（毫秒） */
  webIdleKillMs: number
  /** 同时活着的对话会话进程 */
  sessionLive: number
  /** 启动分批每批放行几个看不见的面板 */
  hydrateBatch: number
  /** 像素滑块的常驻微动 */
  idleMotion: boolean
}

const BUDGETS: Record<PerfTier, TierBudgets> = {
  low: { webLive: 3, webIdleKillMs: 60_000, sessionLive: 3, hydrateBatch: 2, idleMotion: false },
  standard: { webLive: 6, webIdleKillMs: 120_000, sessionLive: 4, hydrateBatch: 3, idleMotion: true },
  high: { webLive: 12, webIdleKillMs: 120_000, sessionLive: 8, hydrateBatch: 4, idleMotion: true }
}
export const tierBudgets = (tier: PerfTier): TierBudgets => BUDGETS[tier]

/** `perf:tier` 的返回。渲染层拿到前按「标准」处理（perfTierLive.ts） */
export interface PerfTierSnapshot {
  tier: PerfTier
  setting: PerfTierSetting
  source: 'auto' | 'manual'
  /** 只看硬件时的起始档（自动降档之前） */
  hardwareTier: PerfTier
  /** 自动判定的档（手动时也算出来，给设置页对照） */
  autoTier: PerfTier
  reasons: TierReason[]
  budgets: TierBudgets
  hw: { memGB: number; cpus: number; arch: string; platform: string; cpuModel: string }
  /** 最近几次启动到能操作的耗时（毫秒，从旧到新） */
  startupsMs: number[]
  /** 这个平台读不读得到内存压力信号（Windows / Linux 读不到） */
  pressureSupported: boolean
  /** 此刻是否处于内存严重紧张（进入 / 离开时广播）。为真时网页节点硬收到上限、腾不出名额的等着（webBudget.ts） */
  pressureCritical: boolean
  live: { sessions: number }
}
