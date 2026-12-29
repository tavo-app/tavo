// 工作栏面板刚弹出来的那一小会儿 focus 落不上（实测：调了 focus，焦点还留在窄轨钮上，接着打的字进了对话输入框）：没落上就隔一会儿再试，最多几次。
// 焦点已经去了工作栏以外（对话输入框、别的对话）就不抢。终端页与新页签的输入框共用。
const RETRIES = 6
const RETRY_MS = 80

/** focus 不给就是聚焦 el 自己；gone 说「已经不用了」就停 */
export function focusSoon(el: HTMLElement, focus: () => void = () => el.focus({ preventScroll: true }), gone: () => boolean = () => false): void {
  let tries = 0
  const attempt = (): void => {
    if (gone() || !el.isConnected) return
    const at = document.activeElement
    if (at && at !== document.body && !el.closest('.conversation-shelf')?.contains(at)) return
    focus()
    if (!el.contains(document.activeElement) && tries++ < RETRIES) window.setTimeout(attempt, RETRY_MS)
  }
  attempt()
}
