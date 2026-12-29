// 「现在就把画布存一次盘」的登记处（首启 C 期任务 10；计划评审「次要」：显式存盘别绕过保存屏障）。
//
// 画布落盘只有一条路：App.tsx 启动时建的 createSaveBarrier（防抖 500ms ＋ 失焦 / 退出 flush，失败保留脏状态重试）。
// 首启落地（canvasSlice.landStarter）要「落完当场存一次、知道存没存上」—— 直接调 window.api.canvas.save
// 会和屏障里正在写的那次抢、还让屏障以为自己仍是脏的。所以 App 把屏障的 flush 登记到这里，落地只调 saveCanvasNow。
// 零 import（node --test 直接跑，canvasSaver.test.ts）。
type Flush = () => Promise<boolean>
let current: Flush | null = null
const waiters = new Set<() => void>()

/** App 在保存订阅挂上之后登记；返回注销函数（只删仍是自己的那个 —— 重挂时新的可能先挂上） */
export function registerCanvasSaver(flush: Flush): () => void {
  current = flush
  for (const w of [...waiters]) w()
  return () => {
    if (current === flush) current = null
  }
}

/** 存一次。没登记（启动还没完）→ false；`waitMs` > 0 时先等登记最多这么久。flush 抛错也回 false */
export async function saveCanvasNow(o?: { waitMs?: number }): Promise<boolean> {
  if (!current && o?.waitMs && o.waitMs > 0) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(t)
        waiters.delete(done)
        resolve()
      }
      const t = setTimeout(done, o.waitMs)
      waiters.add(done)
    })
  }
  const f = current
  if (!f) return false
  try {
    return (await f()) === true
  } catch {
    return false
  }
}
