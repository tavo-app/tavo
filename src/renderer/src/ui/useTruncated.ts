// src/renderer/src/ui/useTruncated.ts
// 元素里的文字是不是被截断了（省略号显示出来了）：悬停提示据此决定要不要补名字（shared/names 的 nameTip 拼文字）。
// **用回调 ref 把元素放进 state**（评审 #6）：改名框进出时 .pane-node-name / .tab-title 会卸载再挂载，
// 名字没变（按 Esc、原样提交）时依赖只有 text 的 effect 不会重跑，ResizeObserver 一直盯着已经脱离文档的旧元素，
// 之后拖宽缩窄 truncated 都不再更新。元素一换，回调 ref 就触发，effect 依赖 [el, text] 自然重跑。
import { useLayoutEffect, useState } from 'react'

export function useTruncated<T extends HTMLElement>(text: string): { ref: (el: T | null) => void; truncated: boolean } {
  const [el, setEl] = useState<T | null>(null)
  const [truncated, setTruncated] = useState(false)
  useLayoutEffect(() => {
    if (!el) {
      setTruncated(false)
      return
    }
    const measure = (): void => setTruncated(el.scrollWidth > el.clientWidth + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, text])
  return { ref: setEl, truncated }
}
