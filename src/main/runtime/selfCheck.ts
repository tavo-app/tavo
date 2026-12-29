// 性能自检报告（2026-10-19，D4）：用户说卡的时候直接发这份，不用再一项项问配置。
// 纯函数，零 electron：文案经调用方传进来的 t（跟随界面语言），数字由调用方读好。
//
// **只含配置与耗时**。不含：路径、项目名、对话内容、账号、令牌、网址、主机名、用户名、主目录、时间戳。
// 渲染层传来的画布规模先过 `sanitizeCanvasCounts`（逐项强转非负整数、多余字段丢弃），
// 这样「报告里不会有路径」的保证不靠渲染层自觉（单测用夹带敏感字段的输入钉着）。
import type { T } from '../../shared/i18n/index.ts'
import type { PerfTierSnapshot } from '../../shared/perfTier.ts'

export interface CanvasCounts { frames: number; agent: number; terminal: number; web: number; image: number; code: number; other: number; liveWebviews: number }
const COUNT_KEYS: (keyof CanvasCounts)[] = ['frames', 'agent', 'terminal', 'web', 'image', 'code', 'other', 'liveWebviews']

export function sanitizeCanvasCounts(raw: unknown): CanvasCounts {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out = {} as CanvasCounts
  for (const k of COUNT_KEYS) {
    const v = r[k]
    out[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(1_000_000, Math.max(0, Math.floor(v))) : 0
  }
  return out
}

export interface SelfCheckInput {
  version: string
  platform: string
  osRelease: string
  arch: string
  cpuModel: string
  cpus: number
  memTotalBytes: number
  memFreeBytes: number
  tier: PerfTierSnapshot
  pressureRuns: number[]
  canvas: CanvasCounts
  slowIpc: { ch: string; n: number; maxMs: number }[]
}

const gb = (n: number): string => (n / 1024 ** 3).toFixed(1)
const sec = (ms: number): string => (ms / 1000).toFixed(1)
// 通道名是代码里写死的 `域:动作`。不合这个形状的整条换成 `?`（不是逐字剥：剥掉分隔符后用户名之类照样留着，单测抓到过）
const safeChannel = (ch: string): string => (/^[A-Za-z][\w-]{0,31}:[\w.-]{1,48}$/.test(ch) ? ch : '?')
// CPU 型号来自 os.cpus()，正常是「Apple M5 Pro」「Intel(R) Core(TM) i5-…」；同样只留可打印的常见字符
const safeModel = (s: string): string => s.replace(/[^\w ().@+-]/g, '').trim().slice(0, 80)

export function buildSelfCheck(input: SelfCheckInput, t: T): string {
  const k = 'settings.runtime.tier.' as const
  const s = input.tier
  const tierName = (x: string): string => t(`${k}name.${x}` as Parameters<T>[0])
  const reasons = s.reasons.map((r) => t(`${k}reason.${r}` as Parameters<T>[0])).join(t(`${k}sep`))
  const lines: string[] = [
    t(`${k}report.title`),
    t(`${k}report.privacy`),
    '',
    `${t(`${k}report.version`)}  ${input.version}`,
    `${t(`${k}report.system`)}  ${input.platform} ${input.osRelease} · ${input.arch}`,
    `${t(`${k}report.cpu`)}  ${safeModel(input.cpuModel) || '?'} · ${t(`${k}report.cores`, { n: input.cpus })}`,
    `${t(`${k}report.memory`)}  ${t(`${k}report.memoryValue`, { total: gb(input.memTotalBytes), free: gb(input.memFreeBytes) })}`,
    `${t(`${k}report.tier`)}  ${t(`${k}report.tierValue`, { tier: tierName(s.tier), source: s.source === 'manual' ? t(`${k}manual`) : t(`${k}auto`), hw: tierName(s.hardwareTier), reasons })}`,
    `${t(`${k}report.budgets`)}  ${t(`${k}report.budgetsValue`, { web: s.budgets.webLive, sessions: s.budgets.sessionLive, idle: Math.round(s.budgets.webIdleKillMs / 1000) })}`,
    `${t(`${k}report.startups`)}  ${s.startupsMs.length ? s.startupsMs.map((ms) => sec(ms) + 's').join(', ') : t(`${k}report.none`)}`,
    `${t(`${k}report.pressure`)}  ${s.pressureSupported ? (input.pressureRuns.length ? input.pressureRuns.join(', ') : t(`${k}report.none`)) : t(`${k}noPressure`)}`,
    `${t(`${k}report.canvas`)}  ${t(`${k}report.canvasValue`, { ...input.canvas })}`,
    `${t(`${k}report.live`)}  ${t(`${k}report.liveValue`, { web: input.canvas.liveWebviews, sessions: s.live.sessions })}`,
    `${t(`${k}report.slowIpc`)}  ${input.slowIpc.length ? input.slowIpc.map((x) => t(`${k}report.slowIpcItem`, { ch: safeChannel(x.ch), max: Math.round(x.maxMs), n: x.n })).join('; ') : t(`${k}report.none`)}`
  ]
  return lines.join('\n') + '\n'
}
