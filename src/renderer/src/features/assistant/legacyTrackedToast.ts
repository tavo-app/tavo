// 旧版召回库进了项目 git 的提醒（主进程 legacyRecall.ts 发 `assistant:legacyTracked`）。
// 窗口有焦点时才出提示；出了才回主进程记账（没出 = 下次启动还提醒），主进程记完账再广播剩下的个数（0 = 别的窗口丢掉待出的）。失焦时等焦点回来：
// 听 focus 事件，再加一个 2 秒的轻轮询（只在有待出的提示时跑；CDP 焦点模拟不会发 focus 事件）。
// 纯逻辑、依赖全注入，App.tsx 装配。

export interface LegacyTrackedDeps {
  pending(): Promise<number>
  onTracked(cb: (n: number) => void): () => void
  shown(n: number): Promise<unknown>
  focused(): boolean
  show(n: number): void
  onFocus(cb: () => void): () => void
  every(cb: () => void, ms: number): () => void
}

export function watchLegacyTracked(d: LegacyTrackedDeps): () => void {
  let want = 0
  let alive = true
  let stopPoll: (() => void) | null = null
  const idle = (): void => { stopPoll?.(); stopPoll = null }
  const tryShow = (): void => {
    if (!alive || want < 1) return
    if (!d.focused()) {
      stopPoll ??= d.every(tryShow, 2000)
      return
    }
    const n = want
    want = 0
    idle()
    d.show(n)
    void d.shown(n).catch(() => {})
  }
  // n = 主进程那边还待提醒的个数；0 = 别的窗口已经出过并记了账 → 丢掉手上待出的（多窗口只出一次）
  const offTracked = d.onTracked((n) => {
    if (typeof n !== 'number') return
    if (n > 0) { want = n; tryShow() } else { want = 0; idle() }
  })
  const offFocus = d.onFocus(tryShow)
  void d.pending().then((n) => { if (n > 0 && want === 0) { want = n; tryShow() } }).catch(() => {})
  return () => { alive = false; idle(); offTracked(); offFocus() }
}
