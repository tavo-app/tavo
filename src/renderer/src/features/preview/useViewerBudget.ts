// 重查看器（3D / PDF）进网页节点那套内存预算（文件预览适配器 Task 8，计划层取法 13）：和网页节点共用同一个预算单例、同一份截图缓存、
// 同一份登记 / 离屏回收 / 截图逻辑（features/web/webLifecycle.ts，裁定 P11：不复制 WebView 那一段），键 `view|<frameId>|<nodeId>` / `view|free|<nodeId>`。
//
// 这里只把它接到 React 状态上：live = 现在准不准有 webview（HeavyViewer 只在 live 且自己处在打开 / 就绪时建 webview，每次建都重新领票）；
//   · 进视口 → 问预算 → live 变真；离开视口 → 截一张（guestId() ≥ 0 才截，即就绪之后）+ 起档位给的离屏计时（低档 60 秒、标准 / 高 120 秒）；
//     到点不受保护（isProtected）就 live 变假（拆 webview，进程回收）、受保护就再等一个周期；预算满了也可能先让它休眠
//   · wake（选中 / 最大化）且没活着 → 立刻建，不等名额（同网页节点「点一下重新加载」= 选中即重建）
//   · cover = 离开视口时截的那张图（重建期间盖着，查看器重新就绪才淡出）；sleeps 每被预算拆一次加一（宿主据此盖封面）
// key 缺省（灯箱 / 预览框 / 工作栏，或查看器还没走到要建 webview 的那一步）→ 恒 live、不登记：问闸 / 下载闸 / 出错时没有 guest 进程，不占名额。
import { useCallback, useEffect, useRef, useState } from 'react'
import { attachWebLifecycle, getSnapshot } from '../web/webBudgetRuntime'
import type { WebLifecycle } from '../web/webLifecycle'

export { FOCUS_KEEP_MS } from '../web/webLifecycle'
export { isViewerProtected } from './budgetKey'

export function useViewerBudget(o: {
  key?: string
  host: React.RefObject<HTMLElement | null>
  isProtected: () => boolean
  /** 能截图的 guest webContents id；没有 / 还没就绪 → -1 */
  guestId: () => number
  /** 选中 / 最大化：休眠中立刻重建 */
  wake?: boolean
}): { live: boolean; cover: string | null; sleeps: number; snapshot: () => void } {
  const { key, host, wake } = o
  // 准建的是哪个键（换键 / 退登记时自动作废，不会拿上一轮的「准」去建）
  const [granted, setGranted] = useState<string | null>(null)
  const [cover, setCover] = useState<string | null>(null)
  const [sleeps, setSleeps] = useState(0)
  const protRef = useRef(o.isProtected)
  protRef.current = o.isProtected
  const gidRef = useRef(o.guestId)
  gidRef.current = o.guestId
  const lcRef = useRef<WebLifecycle | null>(null)

  useEffect(() => {
    const el = host.current
    if (!key || !el) return
    let disposed = false
    const lc: WebLifecycle = attachWebLifecycle(el, {
      key,
      isProtected: () => protRef.current(),
      snapshotGuest: () => gidRef.current(),
      create: () => {
        if (disposed || lc.isLive()) return
        lc.born()
        setCover(getSnapshot(key)?.url ?? null)
        setGranted(key)
      },
      destroy: () => {
        if (!lc.isLive()) return
        lc.died()
        if (disposed) return
        setCover(getSnapshot(key)?.url ?? null)
        setGranted(null)
        setSleeps((n) => n + 1)
      },
      setWaiting: () => {} // 等名额时盖着封面（或文件名 + 图标）；选中即重建，不另设提示
    })
    lcRef.current = lc
    return () => {
      disposed = true
      lcRef.current = null
      lc.dispose()
      if (lc.isLive()) lc.died() // 名额空出：等名额的、看得见的节点会被叫去建
      setGranted(null)
    }
  }, [key, host])

  // 选中 / 最大化时，休眠 / 等名额中的立刻重建
  const live = !key || granted === key
  useEffect(() => {
    if (wake && !live) lcRef.current?.forceCreate()
  }, [wake, live])

  // 趁看得见截封面（查看器按需出帧，离屏后 capturePage 等不到帧、回空——真机实测）：宿主在就绪且不活跃时调
  const snapshot = useCallback((): void => lcRef.current?.snapshot(true), [])

  return { live, cover: key ? cover : null, sleeps, snapshot }
}
