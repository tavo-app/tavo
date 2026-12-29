// 一块面板里，焦点所在的那颗控件自己没了：答完的征询卡、叫停之后没东西可放的「⋯」、按下去就变灰的按钮。浏览器会把焦点丢到 body 上，
// 而工作栏只认「焦点在它里面」时的 Esc（ConversationShelf.tsx 的 data-esc-claim）：丢出去以后下一下 Esc 就归画布了，对话退出最大化，而不是退出这一页。
// 用它的面板把焦点接到旁边还在的那颗上。只在焦点真没处去时动手：用户自己点了空白处、别处已经接走、旁边的也都藏起来了，都不管。
// 弹窗不用它：焦点掉到 body 时 useFocusTrap / useDialogEscape 照样认得。
import { useEffect, useRef, type RefObject } from 'react'

const usable = (el: HTMLElement): boolean =>
  el.isConnected && el.checkVisibility({ visibilityProperty: true }) && !el.matches(':disabled') && !el.closest('[inert]')

/** near：那颗控件旁边有谁，按先后排；趁它还在页面上时问 */
export function useFocusKept(root: RefObject<HTMLElement>, near: (gone: HTMLElement) => (HTMLElement | null | undefined)[]): void {
  const latest = useRef(near)
  latest.current = near
  useEffect(() => {
    const el = root.current
    if (!el) return
    let later = 0
    const out = (e: FocusEvent): void => {
      const gone = e.target
      if (e.relatedTarget || !(gone instanceof HTMLElement)) return
      const beside = latest.current(gone)
      clearTimeout(later)
      later = window.setTimeout(() => {
        if (document.activeElement === document.body && !usable(gone)) beside.find((x) => !!x && usable(x))?.focus({ preventScroll: true })
      })
    }
    el.addEventListener('focusout', out)
    return () => {
      clearTimeout(later)
      el.removeEventListener('focusout', out)
    }
  }, [root])
}
