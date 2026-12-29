// 启动耗时与内存紧张的记录（2026-10-19），给档位自动降档用。存 userData/perf-history.json（独立文件，不走 guardPath）。
// 零 electron：文件路径由调用方给，`node --test` 裸跑。
//
// 防污染（评审团阻塞项）：闲置换窗会起一个隐藏的完整渲染层，它也会发「能操作」打点，按进程启动算是几个小时 ——
// 不挡住的话老用户会被永久降到低档。所以：每个进程只收第一条、换窗候选窗口不收、窗口不可见不收、> 60 秒丢弃、
// 版本号变了之后的第一次启动不计（这几条前三条在 perfTier.ts 判，后两条在这里）。
// 样本只存耗时 / 档位 / 版本，**不存时间戳**（03b「本地行为统计保护」口径）。
import fs from 'node:fs'
import path from 'node:path'
import { PERF_TIERS, type PerfTier } from '../../shared/perfTier.ts'
import type { TierFlags } from './tierPolicy.ts'

export interface StartupSample {
  ms: number
  tier: PerfTier
  version: string
  /** 这一条是**升级后的第一次启动**（2026-11-14）。照旧存下来给人看，但**不参与降档判定**：
   *  那一次天生偏慢（冷缓存、系统要校验刚装的二进制、omp 的 agent DB 要现建 —— 实测光这一项就 9.3 秒），
   *  拿它判档会把一台好机器误降到低档。
   *  为什么不像以前那样整条丢掉：丢了之后「升级后第一次有多慢」这个**最该看的数字永远没有记录** ——
   *  0.4.149 那次首启卡到用户报事故，回头查 perf-history.json 里一条都没有。 */
  upgrade?: true
}
export interface PerfHistory {
  v: 1
  startups: StartupSample[]
  /** 上一次记录启动时的版本；变了 = 更新后的第一次启动（记，但打 upgrade 标记、不进判定） */
  lastVersion: string | null
  /** 最近几次运行各自进入「内存严重紧张」的次数（从旧到新）。启动时追加一格给本次运行 */
  pressureRuns: number[]
  flags: TierFlags
}

export const MAX_STARTUPS = 10
export const MAX_RUNS = 5
export const MAX_STARTUP_MS = 60_000

export const emptyHistory = (): PerfHistory => ({ v: 1, startups: [], lastVersion: null, pressureRuns: [], flags: { startupDowngraded: false, pressureDowngraded: false } })

const isTier = (v: unknown): v is PerfTier => typeof v === 'string' && (PERF_TIERS as readonly string[]).includes(v)
const okMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_STARTUP_MS

/** 逐字段挑：坏掉的条目丢掉，形状不对返回 null（调用方当坏文件处理） */
export function parsePerfHistory(text: string): PerfHistory | null {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const startups = Array.isArray(r.startups)
    ? (r.startups as unknown[]).flatMap((s) => {
        const o = s as Record<string, unknown> | null
        if (!(o && okMs(o.ms) && isTier(o.tier) && typeof o.version === 'string')) return []
        // `upgrade` 只认 true 这一个值；老文件里没有这个字段，读回来也不许凭空长出来
        return [{ ms: Math.round(o.ms), tier: o.tier, version: o.version.slice(0, 32), ...(o.upgrade === true ? { upgrade: true as const } : {}) }]
      }).slice(-MAX_STARTUPS)
    : []
  const pressureRuns = Array.isArray(r.pressureRuns)
    ? (r.pressureRuns as unknown[]).filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0).slice(-MAX_RUNS)
    : []
  const f = (r.flags ?? {}) as Record<string, unknown>
  return {
    v: 1,
    startups,
    lastVersion: typeof r.lastVersion === 'string' ? r.lastVersion.slice(0, 32) : null,
    pressureRuns,
    flags: { startupDowngraded: f.startupDowngraded === true, pressureDowngraded: f.pressureDowngraded === true }
  }
}

/** 记一条启动样本。返回新记录与是否记上（没记上的原因给日志用） */
export function acceptStartup(h: PerfHistory, s: StartupSample): { history: PerfHistory; recorded: boolean; why?: 'version-changed' | 'out-of-range' } {
  const upgrade = h.lastVersion !== s.version
  // 范围闸对升级那条**同样生效**：> 60 秒基本只可能是闲置换窗那个隐藏渲染层的打点
  //（按进程启动算是几小时），不是真的启动耗时。代价是「首启真超过 60 秒」会丢，接受。
  if (!okMs(s.ms)) return { history: upgrade ? { ...h, lastVersion: s.version } : h, recorded: false, why: 'out-of-range' }
  const sample: StartupSample = { ...s, ms: Math.round(s.ms), ...(upgrade ? { upgrade: true as const } : {}) }
  return {
    history: { ...h, lastVersion: s.version, startups: [...h.startups, sample].slice(-MAX_STARTUPS) },
    recorded: true,
    ...(upgrade ? { why: 'version-changed' as const } : {})
  }
}

/** 喂给降档判定的那串耗时：**升级后第一次那条要剔掉**。
 *  三个调用点原来各自 `startups.map(x => x.ms)`，口径只许在这里拼一次（同 03b「入参只在一处拼」那条的理由）。 */
export function judgedStartupsMs(h: PerfHistory): number[] {
  return h.startups.filter((s) => !s.upgrade).map((s) => s.ms)
}

/** 启动时给本次运行开一格（之后进入严重紧张就改最后一格）。返回的 previousRuns 是「之前的运行」，给判定用 */
export function beginRun(h: PerfHistory): { history: PerfHistory; previousRuns: number[] } {
  return { history: { ...h, pressureRuns: [...h.pressureRuns, 0].slice(-MAX_RUNS) }, previousRuns: h.pressureRuns }
}

export function setCurrentRunPressure(h: PerfHistory, count: number): PerfHistory {
  const runs = h.pressureRuns.length ? [...h.pressureRuns] : [0]
  runs[runs.length - 1] = Math.max(0, Math.floor(count))
  return { ...h, pressureRuns: runs }
}

/** 「进入严重紧张」的边沿计数：持续 critical 只算一次，回到 normal / warning 后再进入才算下一次 */
export function createPressureCounter(): { feed(level: 'normal' | 'warning' | 'critical' | null): boolean; count(): number } {
  let prev: string | null = null
  let n = 0
  return {
    feed(level) {
      const entered = level === 'critical' && prev !== 'critical'
      if (entered) n++
      // 读不到（null）不打断「仍在 critical」：采样偶尔失败不该被当成一次新的进入
      if (level !== null) prev = level
      return entered
    },
    count: () => n
  }
}

// ── 读写 ─────────────────────────────────────────────────────────────
/** 坏文件改名 `.bad-<n>` 后从空开始：这是统计数据，丢了只是少几条样本（不像 runtime-state.json 要失败关闭） */
export function loadPerfHistory(file: string): PerfHistory {
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch { return emptyHistory() }
  const parsed = parsePerfHistory(text)
  if (parsed) return parsed
  for (let i = 1; i <= 5; i++) {
    const bad = `${file}.bad-${i}`
    if (fs.existsSync(bad)) continue
    try { fs.renameSync(file, bad) } catch { /* 改名失败也照样从空开始 */ }
    break
  }
  return emptyHistory()
}

export function savePerfHistory(file: string, h: PerfHistory): boolean {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(h))
    fs.renameSync(tmp, file)
    return true
  } catch {
    try { fs.unlinkSync(tmp) } catch { /* 没有就算了 */ }
    return false
  }
}
