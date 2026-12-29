// 界面卡顿归因的纯逻辑（2026-12-22；不 import electron，`node --test` 裸跑）。electron 那半在 jankWatch.ts。
//
// 为什么要它：黑匣子（flicker.log）的 longtask 行只说卡了多久。用户一天记了一千多次，八成对不上是哪段代码。
// 浏览器自带的长帧归因（long-animation-frame 的 scripts）在 file:// 页面里恒为空，用不了，所以走 CPU 采样。
// 空闲看门狗（idleWatchdog.ts）有会话在跑时不抓，而卡顿多半就在那时，两者不重叠。
import type { CpuProfileLike } from './idleWatchdogPolicy.ts'

/** 一次卡顿：页面时钟（performance.now）上的开始时刻与时长，毫秒 */
export interface LongTask { at: number; ms: number }

export function createJankPolicy(o: { count: number; windowMs: number; cooldownMs: number; maxCaptures: number }) {
  let hits: number[] = [], captures = 0, last = Number.NEGATIVE_INFINITY
  return {
    /** 来了一次卡顿；true = 现在就抓 */
    hit(at: number): boolean {
      hits = [...hits.filter((t) => at - t <= o.windowMs), at]
      if (hits.length < o.count || captures >= o.maxCaptures || at - last < o.cooldownMs) return false
      captures++
      last = at
      hits = []
      return true
    }
  }
}

/** 采样开始后在页面里跑一下：空转 8 毫秒、返回开始时的页面时钟。它自己会出现在采样里，两边的时刻就对上了
 *  （直接读一次时钟不行：采样真正开始比命令返回早 0.14–0.3 秒，2026-12-22 实测）。 */
export const CLOCK_MARK = '(function easClockMark(){const t=performance.now();while(performance.now()-t<8);return t})()'

export interface JankBlame {
  /** 采样期间每次卡顿多长（毫秒） */
  tasks: number[]
  /** 这几次里各函数自身耗时，久的在前 */
  top: { name: string; ms: number }[]
}

/**
 * 只看卡顿那几段时间里的采样：全程平均会被大量短任务稀释。`markAt` = CLOCK_MARK 返回的页面时钟。
 * 起止时间用浏览器报的，不能靠采样里的 (idle) 自己切：主线程排满时一串短任务之间没有空闲，会并成好几秒的假卡顿（真机见过 4 秒）。
 */
export function blameJank(profile: CpuProfileLike, tasks: LongTask[], markAt: number, topN = 12): JankBlame {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])), parent = new Map<number, number>()
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const nameOf = (id: number): string => {
    const own = byId.get(id)?.callFrame
    if (!own) return '?'
    const place = (f: { functionName: string; url: string; lineNumber: number }): string => `${f.functionName || '(匿名)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}` // i18n-allow: 本机诊断日志
    if (own.url) return place(own)
    // 浏览器自带的函数（getBoundingClientRect 等）自己没有位置，写上是谁调的
    for (let up = parent.get(id); up !== undefined; up = parent.get(up)) {
      const f = byId.get(up)?.callFrame
      if (f?.url) return `${own.functionName} ← ${place(f)}`
    }
    return own.functionName
  }
  let lead = 0 // 采样开始到标记出现隔了多久
  for (let i = 0; i < profile.samples.length && byId.get(profile.samples[i])?.callFrame.functionName !== 'easClockMark'; i++) lead += profile.timeDeltas[i] ?? 0
  const startAt = markAt - lead / 1000
  const span = profile.timeDeltas.reduce((a, t) => a + t, 0) / 1000
  const mine = tasks.filter((t) => t.at + t.ms > startAt && t.at < startAt + span)
  const self = new Map<string, number>()
  let now = startAt
  profile.samples.forEach((id, i) => {
    const us = profile.timeDeltas[i] ?? 0
    now += us / 1000
    if (!mine.some((t) => now > t.at && now <= t.at + t.ms)) return
    const k = nameOf(id)
    self.set(k, (self.get(k) ?? 0) + us)
  })
  const top = [...self].map(([name, t]) => ({ name, ms: Math.round(t / 1000) })).sort((a, b) => b.ms - a.ms).slice(0, topN)
  return { tasks: mine.map((t) => Math.round(t.ms)), top }
}

/** CDP `Performance.getMetrics` 前后两次的差：采样里的 (program) 分不出是算样式、排版还是别的，靠它拆开 */
export type PerfMetrics = { metrics: { name: string; value: number }[] }
export function renderCost(before: PerfMetrics, after: PerfMetrics): { scriptMs: number; styleMs: number; layoutMs: number; busyMs: number } {
  const d = (name: string): number => {
    const of = (m: PerfMetrics): number => m.metrics.find((x) => x.name === name)?.value ?? 0
    return Math.round((of(after) - of(before)) * 1000)
  }
  return { scriptMs: d('ScriptDuration'), styleMs: d('RecalcStyleDuration'), layoutMs: d('LayoutDuration'), busyMs: d('TaskDuration') }
}

export function jankLine(b: JankBlame): string {
  if (!b.tasks.length) return '这 5 秒里没再卡' // i18n-allow: 本机诊断日志
  return [`卡 ${b.tasks.length} 次`, `最长 ${Math.max(...b.tasks)}ms`, ...b.top.slice(0, 3).map((t) => `${t.name} ${t.ms}ms`)].join(' · ') // i18n-allow: 本机诊断日志
}
