// src/renderer/src/features/agentChat/composerCaret.ts
// 往输入框里插了引用芯片（`@图片N` / `@粘贴文本 · N 行`）之后，把光标稳稳放到芯片（及其后那个空格）之后。
// 为什么不是「setText + requestAnimationFrame(setSelectionRange)」：
//   ① 图片是异步暂存完才加进来的，setText 在 React 事件之外，提交时机不确定——rAF 可能抢在提交前，
//      随后 ComposerInput 的 layout effect 整篇替换文档，光标被拉回旧位置（真机：约三成落在插入点之前）；
//   ② 拖入 / 回形针加图时输入框没有焦点（activeElement=body），没有光标可言，用户不能接着打字。
// 做法：flushSync 提交文字 → 需要时聚焦（preventScroll）→ 再设光标；rAF 里文字没变的话再认一次（聚焦钩子之类可能挪动选区）。
import { flushSync } from 'react-dom'
import type { ComposerInputElement } from './ComposerInput'

/** 这次加入是不是「用户在这个输入框 / 这个窗格里的操作」：手机端推来的附件（origin=phone）不是，不能抢桌面焦点 */
export function userInitiatedAdd(items: readonly { origin?: string }[]): boolean {
  return items.some((a) => a.origin !== 'phone')
}

/** 能不能把焦点给这个输入框：窗口是前台、且当前焦点不在别处的可输入元素上（别的节点 / 别的输入框）。
 *  focusin 会触发画布的 clearAttention（03b：切视图丢状态那条），所以只在焦点本来就是空的（body）或已在本视图内时才给 */
export function mayTakeFocus(el: HTMLElement, doc: Document = document): boolean {
  if (!doc.hasFocus()) return false
  const active = doc.activeElement
  if (!active || active === doc.body || active === doc.documentElement) return true
  if (active === el || el.contains(active)) return true
  const view = el.closest('.agent-chat-view')
  return !!view && view.contains(active)
}

export function commitComposerInsert(
  el: ComposerInputElement | null,
  setText: (text: string) => void,
  text: string,
  caret: number,
  opts: { focus?: boolean } = {}
): void {
  flushSync(() => setText(text))
  if (!el || !el.isConnected) return
  if (opts.focus && mayTakeFocus(el)) el.focus({ preventScroll: true })
  el.setSelectionRange(caret, caret)
  // 聚焦钩子 / 晚到的提交可能挪动选区：下一帧文字还是我们插的那份就再认一次
  requestAnimationFrame(() => { if (el.isConnected && el.value === text) el.setSelectionRange(caret, caret) })
}
