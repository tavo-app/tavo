// 模态弹窗的焦点处理：打开时焦点进弹窗，Tab / Shift+Tab 在弹窗里循环，关闭后焦点还给打开它的元素。
// 判定逻辑在 focusNav.ts（纯函数有单测），这里只负责挂载时机与还焦点。
//
// 用法：弹窗根元素挂 ref（建议同时 tabIndex={-1}，没有可聚焦子元素时焦点落在它自己上），
//   useFocusTrap(dialogRef, '[data-autofocus]')
// 第二个参数是「打开时最想让用户落在哪」的选择器；没写、或没找到，就落在第一个可聚焦的元素。
//
// 几个边界（都是为了不跟别的浮层打架）：
//  · Tab 监听挂在 window 捕获阶段，焦点掉到 body（点了弹窗里的空白处）也能拉回来；
//    但焦点在**别处**（另一个浮层、确认框的按钮）时不管，那是别人的焦点。
//  · 关闭时只在「焦点还在已卸载的弹窗里 / 掉到了 body」才还给打开者；
//    如果关闭的同时别的面板已经把焦点拿走，就不抢回来；不含打开者的模态（比如跳去设置页）正开着也不还。
//    包含打开者的祖先模态不阻挡归还（比如选择器关闭后回到底下验收弹窗的辅助验收按钮）。
//  · 打开者已经不在文档里（被卸载了）就不还。
//  · 点遮罩关闭时浏览器会在 mousedown 之后才把焦点清到 body，所以卸载时还一次、下一帧再补看一次。
import { useEffect, type RefObject } from 'react'
import { focusablesIn, wrapTab } from './focusNav.ts'

export function useFocusTrap(ref: RefObject<HTMLElement>, initialSelector?: string, enabled = true): void {
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null

    const restore = (): void => {
      if (!opener || !opener.isConnected) return
      if ([...document.querySelectorAll('[aria-modal="true"]')].some((modal) => !modal.contains(opener))) return // 真正别的模态挡归还；祖先模态包含opener，焦点回它不是落到遮罩背后
      const cur = document.activeElement
      if (!cur || cur === document.body || root.contains(cur)) opener.focus({ preventScroll: true })
    }
    return () => {
      restore()
      // 点遮罩关闭时，浏览器在 mousedown 处理完之后才把焦点清到 body（点的是不可聚焦的地方），会盖掉上面刚还的焦点；
      // 下一帧再看一次，焦点仍然是空的就补还
      requestAnimationFrame(restore)
    }
    // Opener ownership lasts for the mounted dialog, including a temporary setup suspension.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!enabled) return
    const root = ref.current
    if (!root) return
    const first = (initialSelector ? root.querySelector<HTMLElement>(initialSelector) : null) ?? focusablesIn(root)[0] ?? root
    first.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || e.defaultPrevented) return
      const cur = document.activeElement
      if (cur && cur !== document.body && !root.contains(cur)) return   // 焦点在别的浮层上，不归我们管
      wrapTab(e, root)
    }
    window.addEventListener('keydown', onKey, true)

    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])
}
