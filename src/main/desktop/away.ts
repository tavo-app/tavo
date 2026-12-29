export interface AwayWindow {
  isDestroyed(): boolean; isMinimized(): boolean; isFullScreen(): boolean
  minimize(): void; restore(): void; setFullScreen(on: boolean): void
  once(event: 'leave-full-screen' | 'restore', fn: () => void): unknown
}
export function createAway(main: () => AwayWindow | null): { go(): void; back(): void; clear(): void } {
  /** 是我们让它退开的；full = 原来是全屏 */
  let gone: { w: AwayWindow; full: boolean } | null = null
  let quitting = false
  const mine = (g: typeof gone): boolean => !!g && gone === g
  return {
    go() {
      const w = main()
      if (gone || !w || w.isDestroyed() || w.isMinimized()) return
      const g = gone = { w, full: w.isFullScreen() }
      const down = (): void => {
        if (!mine(g) || w.isDestroyed()) return
        // 用户自己把它点回来了：之后停不停都不用再管
        w.once('restore', () => { if (mine(g)) gone = null })
        w.minimize()
      }
      // macOS 全屏的窗口最小化不了：先退出全屏
      if (g.full) { w.once('leave-full-screen', down); w.setFullScreen(false) } else down()
    },
    back() {
      if (quitting) return
      const g = gone; gone = null
      const w = g?.w ?? main()
      if (!w || w.isDestroyed()) return
      if (w.isMinimized()) w.restore()
      if (g?.full) w.setFullScreen(true)
    },
    /** 要退出了：别再把窗口叫回来 */
    clear() { gone = null; quitting = true }
  }
}
