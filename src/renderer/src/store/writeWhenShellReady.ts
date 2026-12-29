// 往**自己刚开的那个**终端里填一行字：等 shell 就绪再写，写之前再认一次还是不是原来那个终端。
// 不许改成写「最后用过的终端」：新终端没开成、没拿到焦点时，字会落进用户正在用的别的终端（2026-12-22）。
import { collectLeaves } from '../layout.ts'
import type { TermTab } from './shared.ts'

/** @param leafId openTerminal / addTerminalNode 返回的那个；没开成是 undefined，什么都不写 */
export async function writeWhenShellReady(get: () => { tabs: TermTab[] }, leafId: string | undefined, text: string): Promise<void> {
  const paneNow = () => get().tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.id === leafId)?.pane
  const pane = paneNow()
  if (pane?.kind !== 'terminal') return
  if (!(await window.api.pty.whenReady(pane.ptyId))) return
  // 等的这段时间里，用户可能已经关闭或替换了原面板
  const now = paneNow()
  if (now === pane) window.api.pty.write(pane.ptyId, text)
}
