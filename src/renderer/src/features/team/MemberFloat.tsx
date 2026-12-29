// 成员对话浮窗的外壳（协作面板 P3 T37）：标题栏（成员名、关闭）+ 一个空槽位。
// **对话本身不在这里渲染**：窗格层（PaneLayer）量出槽位的位置，把这个成员的对话窗格浮上来 ——
// 窗格从不换父容器、不卸载（03b），这里只画外框。槽位那块透明、不接鼠标，底下的对话照常能点能打字。
// 关浮窗只是收起，不停它。
//
// Esc 关浮窗（2026-10-21 发版前审查改）：原来在 window 捕获阶段对**所有** Esc 截断并关浮窗，浮窗一开全应用的 Esc 都被吞了
// （浮窗里的对话按 Esc 关不掉斜杠候选 / 历史面板 / 征询卡选中 / 清单停靠卡；组字时按 Esc 也关浮窗；同时开着确认框两边一起触发）。现在：
//  · **不截断**；只在焦点在浮窗里（外壳，或浮上来的那个对话窗格 `.pane[data-floating]`）、且没有别的浮层认领时才关；
//  · 判定分两段：捕获阶段记下「按下那一刻」焦点在哪、有没有别的浮层（右键菜单之类在捕获阶段就被 useDismiss 关掉了，到冒泡时已看不见）；
//    冒泡阶段再看 defaultPrevented —— 浮窗里的对话自己处理了 Esc（preventDefault 或截断）就轮不到这里（同 EditContextMenu 右键监听的写法）。
//  · 监听启动时挂一次、靠 ref 找外壳（同 EditContextMenu 的 Esc 拦截）：后挂的监听在别人关菜单引起的同步重渲染里可能被清掉。
//  · data-esc-claim 只在焦点在浮窗里时挂（同征询卡「选中才挂」）：画布的「Esc 退出最大化」只给它让路这一下；焦点在别处时 Esc 归别处。
//  · 打开时把焦点放进外壳（tabIndex=-1），不然双击成员卡之后焦点还留在任务树上，第一下 Esc 关不掉浮窗。

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { CloseIcon } from '../../ui/Icons'
import { isImeComposing } from '../../ui/imeEnter'
import { closeMemberFloat, escClosesFloat, FLOAT_H, FLOAT_W, moveMemberFloat, useMemberFloat } from './memberFloatState'
import { PopExit } from '../../ui/PopExit'

/** 按下 Esc 那一刻还有别的浮层认领它：带 data-esc-claim 的弹层 / 选中的征询卡（外壳自己除外）、开着的右键菜单 */
const ESC_CLAIMS = '[data-esc-claim], .canvas-ctxmenu:not([data-pop-ghost] *)'

export function MemberFloat(): JSX.Element | null {
  const tr = useT()
  const f = useMemberFloat()
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const [focusIn, setFocusIn] = useState(false)
  const inFloat = (n: EventTarget | null): boolean =>
    n instanceof Element && (!!shellRef.current?.contains(n) || !!n.closest('.pane[data-floating]'))

  useEffect(() => {
    let armed: KeyboardEvent | null = null
    const onCapture = (e: KeyboardEvent): void => {
      armed = null
      const shell = shellRef.current
      if (!shell || e.key !== 'Escape') return
      const claimedElsewhere = [...document.querySelectorAll(ESC_CLAIMS)].some((el) => el !== shell)
      if (escClosesFloat({ key: e.key, composing: isImeComposing(e), defaultPrevented: e.defaultPrevented, inFloat: inFloat(e.target), claimedElsewhere })) armed = e
    }
    const onBubble = (e: KeyboardEvent): void => {
      const ok = armed === e
      armed = null
      if (ok && escClosesFloat({ key: e.key, composing: isImeComposing(e), defaultPrevented: e.defaultPrevented, inFloat: true, claimedElsewhere: false })) closeMemberFloat()
    }
    window.addEventListener('keydown', onCapture, true)
    window.addEventListener('keydown', onBubble)
    return () => { window.removeEventListener('keydown', onCapture, true); window.removeEventListener('keydown', onBubble) }
    // 启动时挂一次（见文件头）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!f) { setFocusIn(false); return }
    const onIn = (e: FocusEvent): void => setFocusIn(inFloat(e.target))
    const onOut = (e: FocusEvent): void => setFocusIn(inFloat(e.relatedTarget))
    const onMove = (e: MouseEvent): void => { if (drag.current) moveMemberFloat(e.clientX - drag.current.dx, e.clientY - drag.current.dy) }
    const onUp = (): void => { drag.current = null }
    document.addEventListener('focusin', onIn, true)
    document.addEventListener('focusout', onOut, true)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('focusin', onIn, true); document.removeEventListener('focusout', onOut, true)
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!f])

  // 打开（或换成另一个成员）时焦点进外壳
  useEffect(() => {
    if (f) shellRef.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f?.leafId])

  if (!f) return null
  return createPortal(
    <PopExit><div ref={shellRef} className="tm-float" data-testid="tm-float" data-pop="panel" tabIndex={-1} {...(focusIn ? { 'data-esc-claim': '' } : {})} style={{ left: f.x, top: f.y, width: FLOAT_W, height: FLOAT_H }}>
      <div className="tm-float-h" onMouseDown={(e) => { drag.current = { dx: e.clientX - f.x, dy: e.clientY - f.y } }}>
        <span className="tm-float-title">{tr('teamUi.float.title', { who: f.label })}</span>
        <button className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" data-testid="tm-float-close" aria-label={tr('teamUi.float.close')} onMouseDown={(e) => e.stopPropagation()} onClick={closeMemberFloat}>
          <CloseIcon size={14} />
        </button>
      </div>
      <div className="tm-float-slot" data-leaf={f.leafId} />
    </div></PopExit>,
    document.body
  )
}
