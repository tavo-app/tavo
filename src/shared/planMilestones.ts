export type Milestone = 'start' | 'p50' | 'p90' | 'done'
export const MILESTONE_ORDER: readonly Milestone[] = ['start', 'p50', 'p90', 'done']

/** 完成度已经到了的阈值点（不含立项）。整数运算，避免 0.9 的浮点误差；2 步的清单 1/2 即 50%，2/2 同时到 90% 与完成 */
export function thresholdsReached(done: number, total: number): Milestone[] {
  if (!Number.isInteger(done) || !Number.isInteger(total) || total < 1 || done < 0) return []
  const out: Milestone[] = []
  if (done * 2 >= total) out.push('p50')
  if (done * 10 >= total * 9) out.push('p90')
  if (done >= total) out.push('done')
  return out
}

export class MilestoneTracker {
  private seen = new Map<string, Set<Milestone>>()
  private readonly cap: number
  constructor(cap = 500) { this.cap = cap }
  /** 这次回执新到了哪个点（一次只报最高的：一口气从 0 到 100% 只落「完成」，不补两个中间点）；没有新点返回 null。
   *  `start` 只在 plan_create 的回执上给——重启后见到的老清单不会补一个假的立项点。 */
  next(planId: string, tool: string, done: number, total: number): Milestone | null {
    let reached = this.seen.get(planId)
    if (!reached) {
      if (this.seen.size >= this.cap) this.seen.delete(this.seen.keys().next().value!)
      reached = new Set()
      this.seen.set(planId, reached)
    }
    if (tool === 'plan_create' && !reached.has('start')) {
      reached.add('start')
      return 'start'
    }
    const fresh = thresholdsReached(done, total).filter((m) => !reached!.has(m))
    for (const m of fresh) reached.add(m)
    return fresh.length ? fresh[fresh.length - 1] : null
  }
}

/** 时间线插件 ≥ 1.1.0 才认 events/plan-milestone（老版本收到会报未知方法，所以宿主只送给新版本） */
export function planMilestoneVersionReady(version?: string): boolean {
  const m = version?.match(/^(\d+)\.(\d+)\.(\d+)$/)
  return !!m && (Number(m[1]) > 1 || (Number(m[1]) === 1 && Number(m[2]) >= 1))
}
