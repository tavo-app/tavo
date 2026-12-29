// 弹窗的 Esc：一下只关最上面那一层。弹窗里再开弹窗（看板里的「加一个下级」）时，后开的先关；
// 上面还压着别的东西（⋯ 菜单、确认框、派工确认卡、原生对话框）就让给它们；弹窗里有更小的一层正要用 Esc
//（改到一半的输入框 data-esc-local、正在答的征询卡 data-esc-claim）也让。
// 用它的弹窗根元素自己要带 data-esc-claim：画布的「Esc 退出最大化」只认这个属性（CanvasStage.tsx）。
//
// 判定 dialogTakesEscape 是纯函数（useDialogEscape.test.ts 直接跑），DOM 那一半只负责看现场。
import { useEffect, useRef, type RefObject } from 'react'
import { isImeComposing } from './imeEnter.ts'

export interface EscapeScene {
  key: string
  composing: boolean
  defaultPrevented: boolean
  /** 用这个 hook 的弹窗里，它是最后打开的那个 */
  top: boolean
  /** 焦点在弹窗里，或者哪儿都不在（点了空白处，掉到 body） */
  focusHere: boolean
  /** 弹窗里有更小的一层正要用这一下 */
  innerClaims: boolean
  /** 弹窗上面还压着别的浮层 */
  covered: boolean
}

export function dialogTakesEscape(s: EscapeScene): boolean {
  return s.key === 'Escape' && !s.composing && !s.defaultPrevented && s.top && s.focusHere && !s.innerClaims && !s.covered
}

/** 开着的弹窗，后开的在后面 */
const stack: HTMLElement[] = []
/** 自己听 Esc、会压在弹窗上面的浮层；正在退场的副本不算 */
const ABOVE = '.canvas-ctxmenu:not([data-pop-ghost] *), .confirm-overlay:not([data-pop-ghost] *), dialog[open]'

const coveredBy = (box: HTMLElement): boolean =>
  !!document.querySelector(ABOVE) ||
  // 别处的模态只认排在后面的：弹层都挂在 body 末尾，后开的压着先开的
  [...document.querySelectorAll('[aria-modal="true"]:not([data-pop-ghost] *)')].some(
    (m) => !!(box.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING) && !box.contains(m)
  )

const claimedInside = (box: HTMLElement, at: EventTarget | null): boolean => {
  const el = at instanceof Element ? at.closest('[data-esc-local], [data-esc-claim]') : null
  return !!el && el !== box && box.contains(el)
}

export function useDialogEscape(ref: RefObject<HTMLElement>, onClose: () => void): void {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const box = ref.current
    if (!box) return
    stack.push(box)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      const at = document.activeElement
      const take = dialogTakesEscape({
        key: e.key,
        composing: isImeComposing(e),
        defaultPrevented: e.defaultPrevented,
        top: stack[stack.length - 1] === box,
        focusHere: !at || at === document.body || box.contains(at),
        innerClaims: claimedInside(box, e.target),
        covered: coveredBy(box)
      })
      if (!take) return
      e.preventDefault()
      e.stopImmediatePropagation() // 关掉以后焦点当场还给打开它的地方，后面的监听不该把同一下再当成自己的
      close.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      stack.splice(stack.indexOf(box), 1)
    }
  }, [ref])
}
