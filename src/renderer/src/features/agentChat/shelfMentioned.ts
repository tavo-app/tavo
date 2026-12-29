// 网页新页签里「这段对话提到的」：读这段对话此刻画出来的消息里的网址（useLinkify 已经认好、标成 .ac-link 的那些），最近的在前。
// 只在新页签露出来时读一次。个人对话与 Bot 对话的面板都带 data-leaf-id，读法一样。
export interface Mentioned {
  url: string
  /** 链接上写的字；就是网址本身时为空 */
  text: string
}
export const MENTIONED_MAX = 6

/** links 按出现先后；去重（留最近一次的）、去掉已经开着的、只要 http(s) */
export function pickMentioned(links: readonly Mentioned[], open: readonly string[]): Mentioned[] {
  const out = new Map<string, Mentioned>()
  for (const l of [...links].reverse()) {
    if (out.size >= MENTIONED_MAX) break
    if (!/^https?:\/\//i.test(l.url) || out.has(l.url) || open.includes(l.url)) continue
    const text = l.text.trim()
    out.set(l.url, { url: l.url, text: text === l.url || /^https?:\/\//i.test(text) ? '' : text })
  }
  return [...out.values()]
}
export function mentionedIn(leafId: string): Mentioned[] {
  const chat = document.querySelector('.agent-chat-view[data-leaf-id="' + CSS.escape(leafId) + '"]')
  return [...(chat?.querySelectorAll<HTMLElement>('.ac-link[data-kind="url"]') ?? [])].map((el) => ({ url: el.dataset.target ?? '', text: el.textContent ?? '' }))
}
