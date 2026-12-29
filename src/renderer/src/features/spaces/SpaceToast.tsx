// src/renderer/src/features/spaces/SpaceToast.tsx
// 移动项目 / 新建空间之后的底部提示条：一句话 + 「跳过去」「撤销」。6 秒自动消失。
// portal 到 body（2026-11-27）：首启层 / 版本作废开着时 #root 是 inert 的，留在 #root 里读屏读不到、按钮点不了，
// 而旧版召回库提醒（App.tsx「显示了才记账」）一显示主进程就记账，被盖掉就永远丢了。主题变量在 documentElement 上，搬出 #root 不掉色。
// portal 出去就接弹层动效契约（15a）：data-pop 默认档，data-side="top" = 贴底部、从下方长出来；
// 入场用独立的 translate / scale 属性，不会盖掉 .sp-toast 自己居中用的 transform
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'

export function SpaceToast(): JSX.Element | null {
  const toast = useStore((s) => s.spaceToast)
  const dismiss = useStore((s) => s.dismissSpaceToast)
  // 换了一条提示，按钮就得是新的 DOM：按下时是旧提示的「撤销」、松手时已经换成新提示的「撤销」，
  // 复用节点的话这一下会算到新提示头上，撤错东西（按下会先关掉开着的编辑浮层，它一保存提示就换了）
  const shown = useRef({ toast, n: 0 })
  if (shown.current.toast !== toast) shown.current = { toast, n: shown.current.n + 1 }
  useEffect(() => {
    if (!toast) return
    const h = window.setTimeout(dismiss, 6000)
    return () => window.clearTimeout(h)
  }, [toast, dismiss])
  if (!toast) return null
  return createPortal(
    <div className="sp-toast" role="status" data-pop data-side="top">
      <span>{toast.text}</span>
      {toast.actions.map((a) => (
        <button key={`${shown.current.n}:${a.label}`} className="sp-toast-act" onClick={() => { a.run(); dismiss() }}>{a.label}</button>
      ))}
    </div>,
    document.body
  )
}
