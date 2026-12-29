// 换图标小件（P2c-1 任务 2）：状态图标换状态时的共用过渡（对话行的状态格、分屏侧栏项目行的前缀都用它）。
//   <span className="某个定了尺寸的类"><SwapIcon id={status}>{iconFor(status)}</SwapIcon></span>
//
// · `id` 是这一格现在是哪个图标；id 变时旧图标留作离场层（aria-hidden、同一格叠放，不改布局）缩小淡出，
//   新图标先在上面淡入盖住，旧的等盖严才退（避免交叉淡入中途变暗，见 swapIcon.css）。
// · 首次渲染不播；减弱动态效果时不播（离场层直接不显示）；children 为空也占住这一格（尺寸由调用处的类给）。
// · 同一个 id 重渲染（children 内容变了）不开离场层，也不打断正在播的那一层。
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'

import './swapIcon.css'

export interface SwapIconState {
  id: string
  /** 正在离场的旧图标；null = 没有 */
  out: ReactNode
  /** 换了几次：给 key 用，连换两次时离场层各自重新起播 */
  n: number
}

/** 纯判定：渲染期间按 props 推导状态。s 为 null = 首次渲染；lastChildren = 上一次已提交的 children */
export function swapIconNext(s: SwapIconState | null, id: string, lastChildren: ReactNode): SwapIconState {
  if (!s) return { id, out: null, n: 0 }
  if (s.id === id) return s
  return { id, out: lastChildren ?? null, n: s.n + 1 }
}

/** 纯展示：只画结构（已算好的离场图标 + 换了几次 + 当前图标），静态渲染可钉 */
export function SwapIconView({ out, n, className, onOutEnd, children }: {
  out: ReactNode; n: number; className?: string; onOutEnd?: () => void; children?: ReactNode
}): JSX.Element {
  return (
    <span className={`ui-swap-icon${className ? ' ' + className : ''}`}>
      {out !== null && (
        <span key={'o' + n} className="ui-swap-icon-out" aria-hidden="true"
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) onOutEnd?.() }}>
          {out}
        </span>
      )}
      <span key={'i' + n} className={n > 0 ? 'ui-swap-icon-in' : undefined}>{children}</span>
    </span>
  )
}

export function SwapIcon({ id, children, className }: { id: string; children?: ReactNode; className?: string }): JSX.Element {
  const [s, setS] = useState<SwapIconState>(() => swapIconNext(null, id, null))
  const last = useRef<ReactNode>(children)
  const next = swapIconNext(s, id, last.current)
  if (next !== s) setS(next)
  useEffect(() => { last.current = children })
  return (
    <SwapIconView out={next.out} n={next.n} className={className}
      onOutEnd={() => setS((c) => (c.n === next.n ? { ...c, out: null } : c))}>
      {children}
    </SwapIconView>
  )
}
