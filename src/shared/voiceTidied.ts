// 语音整理过的一句：原话和写下来的（2026-12-28）。主窗口的麦克风和灵动岛页面都要「恢复原话」，所以放 shared。
export interface Tidied { said: string; wrote: string }

/** 这一句现在在正文的哪儿、该换成什么。用户改过、删掉、发走了就找不到 → null。
 *  岛那边插在句子中间时会去掉句尾句号，所以找不到整句再按没有句号的找一次。 */
export function swapBack(text: string, { said, wrote }: Tidied): { from: number; to: number; text: string } | null {
  for (const cut of [/$/, /[。.]$/]) { // i18n-allow: 标点
    const w = wrote.replace(cut, '')
    const at = w ? text.lastIndexOf(w) : -1
    if (at >= 0) return { from: at, to: at + w.length, text: said.replace(cut, '') }
  }
  return null
}
/** 从后往前逐句换回 */
export function restoreAll(text: string, list: readonly Tidied[]): string {
  for (const t of [...list].reverse()) {
    const hit = swapBack(text, t)
    if (hit) text = text.slice(0, hit.from) + hit.text + text.slice(hit.to)
  }
  return text
}
