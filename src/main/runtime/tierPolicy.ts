// 档位判定（2026-10-19）：硬件定起始档，启动太慢 / 内存严重紧张次数多就自动降档（带回差），手动优先。
// 纯函数，零 electron、零 fs、不起子进程（launchCoverage 护栏）：硬件读数由调用方用 os 模块拿来。
// 方案：docs/superpowers/plans/2026-10-19-按机器分档的资源预算.md「1. 档位与预算」。
import { PERF_TIERS, type PerfTier, type PerfTierSetting, type TierReason } from '../../shared/perfTier.ts'

export interface HardwareInfo { memBytes: number; cpus: number; arch: string; platform: string }

const GB = 1024 ** 3
// 阈值留余量：Windows / 部分 Mac 报的总内存比标称少（32GB 报 31.8、8GB 报 7.8）
const LOW_MEM_GB = 9
const HIGH_MEM_GB = 30
const LOW_CPUS = 4
const HIGH_CPUS = 10

export function hardwareTier(hw: HardwareInfo): { tier: PerfTier; reasons: TierReason[] } {
  const memGB = hw.memBytes / GB
  const intelMac = hw.platform === 'darwin' && hw.arch === 'x64'
  const low: TierReason[] = []
  if (memGB < LOW_MEM_GB) low.push('mem-low')
  if (hw.cpus <= LOW_CPUS) low.push('cpu-low')
  if (intelMac) low.push('intel-mac')
  if (low.length) return { tier: 'low', reasons: low }
  if (memGB >= HIGH_MEM_GB && hw.cpus >= HIGH_CPUS) return { tier: 'high', reasons: ['hw-high'] }
  return { tier: 'standard', reasons: ['hw-standard'] }
}

/** 自动降档要记住的状态（回差靠它），存在 perf-history.json */
export interface TierFlags { startupDowngraded: boolean; pressureDowngraded: boolean }

export const SLOW_STARTUP_MS = 8000
export const RECOVER_STARTUP_MS = 6000
export const PRESSURE_EPISODES = 3
const SAMPLES = 3

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** 两条降档各自带回差：
 *  · 启动慢：最近 3 条有效样本的中位数 > 8 秒降；已降的 < 6 秒才升回；样本不足 3 条维持原状
 *  · 内存紧张：上一次运行（或本次运行）进入严重紧张 ≥ 3 次降；已降的要连续 3 次运行都干净才升回 */
export function nextFlags(input: { startupsMs: readonly number[]; pressureRuns: readonly number[]; currentRunPressure: number; flags: TierFlags }): TierFlags {
  const { startupsMs, pressureRuns, currentRunPressure, flags } = input
  let startupDowngraded = flags.startupDowngraded
  const recent = startupsMs.slice(-SAMPLES)
  if (recent.length >= SAMPLES) {
    const m = median(recent)
    if (m > SLOW_STARTUP_MS) startupDowngraded = true
    else if (m < RECOVER_STARTUP_MS) startupDowngraded = false
  }
  let pressureDowngraded = flags.pressureDowngraded
  const lastRun = pressureRuns.length ? pressureRuns[pressureRuns.length - 1] : 0
  if (lastRun >= PRESSURE_EPISODES || currentRunPressure >= PRESSURE_EPISODES) pressureDowngraded = true
  else if (pressureDowngraded) {
    const last3 = pressureRuns.slice(-SAMPLES)
    if (last3.length >= SAMPLES && last3.every((n) => n === 0) && currentRunPressure === 0) pressureDowngraded = false
  }
  return { startupDowngraded, pressureDowngraded }
}

const stepDown = (tier: PerfTier, steps: number): PerfTier => PERF_TIERS[Math.max(0, PERF_TIERS.indexOf(tier) - steps)]

export function effectiveTier(input: { hw: HardwareInfo; flags: TierFlags; setting: PerfTierSetting }): {
  tier: PerfTier; autoTier: PerfTier; hardwareTier: PerfTier; source: 'auto' | 'manual'; reasons: TierReason[]
} {
  const base = hardwareTier(input.hw)
  const reasons = [...base.reasons]
  let steps = 0
  if (input.flags.startupDowngraded) { steps++; reasons.push('startup-slow') }
  if (input.flags.pressureDowngraded) { steps++; reasons.push('pressure') }
  const autoTier = stepDown(base.tier, steps)
  if (input.setting !== 'auto') return { tier: input.setting, autoTier, hardwareTier: base.tier, source: 'manual', reasons }
  return { tier: autoTier, autoTier, hardwareTier: base.tier, source: 'auto', reasons }
}

/** 验收用伪造硬件：**只在验收实例且未打包时**生效（`EAS_VERIFY==='1' && !isPackaged`，照 crashReportsHost / focusGuardRuntime）。
 *  JSON：`{"memGB":8,"cpus":4,"arch":"arm64","platform":"darwin"}`，缺的字段用真实读数。 */
export function resolveHardware(real: HardwareInfo, env: Record<string, string | undefined>, isPackaged: boolean): HardwareInfo {
  if (env.EAS_VERIFY !== '1' || isPackaged || !env.EAS_PERF_FAKE_HW) return real
  try {
    const f = JSON.parse(env.EAS_PERF_FAKE_HW) as Record<string, unknown>
    return {
      memBytes: typeof f.memGB === 'number' && f.memGB > 0 ? f.memGB * GB : real.memBytes,
      cpus: typeof f.cpus === 'number' && f.cpus > 0 ? Math.floor(f.cpus) : real.cpus,
      arch: typeof f.arch === 'string' ? f.arch : real.arch,
      platform: typeof f.platform === 'string' ? f.platform : real.platform
    }
  } catch {
    return real
  }
}
