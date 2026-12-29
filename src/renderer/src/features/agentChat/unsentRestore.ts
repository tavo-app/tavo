// src/renderer/src/features/agentChat/unsentRestore.ts
// 未投递恢复（message.unsent → Turn.unsentText → 「放回输入框」）：unsentText 是当时发给 CLI 的整串（含路径前缀）。
// 发送时在 AgentChatView 里记一份「路径 → 附件条目」的内存表（rememberSent，有上限），恢复时**按路径**认：
// 认出来的去掉路径前缀、把芯片放回；没认出来的路径原样留在正文里；一个都没认出来（比如重启之后内存表没了）就退回今天的行为。
// 恢复只回填草稿，由用户再次发送，不得接入自动重试（03b 未投递恢复护栏）。
import { quotePath, splitAttachmentPayload } from '../../../../shared/attachments.ts'

export const ATTACH_MEMO_MAX = 100

/** 记住发出去的条目（Map 的插入序当「最近使用」：重复记会移到最新）；超过上限丢最旧的。
 *  **不存缩略图**（data URL，几十 KB 一张）：恢复出来的图片芯片用图标，悬停预览读文件（评审 #7） */
export function rememberSent<T extends { path: string }>(memo: Map<string, T>, items: readonly T[]): void {
  for (const it of items) {
    const { thumb: _thumb, ...rest } = it as T & { thumb?: unknown }
    memo.delete(it.path)
    memo.set(it.path, rest as unknown as T)
  }
  while (memo.size > ATTACH_MEMO_MAX) memo.delete(memo.keys().next().value as string)
}

// ── 消息兜底（2026-12-17）：引擎拒收且一个字没回（`message.unsent{unanswered}`）时自动填回输入框 ──
// 只填本窗口发出去的：手机 / 定时 / 团队 / 自动续发的那些不该凭空出现在输入框里；重开对话时这张表是空的，回放历史不会把旧话塞回去。

export const SENT_PAYLOAD_MAX = 20

/** 记下本窗口发给主进程的那份原文 */
export function rememberPayload(sent: string[], payload: string): void {
  sent.push(payload)
  if (sent.length > SENT_PAYLOAD_MAX) sent.splice(0, sent.length - SENT_PAYLOAD_MAX)
}

/** 退回的这条是不是本窗口发的：整串相等，或宿主在后面换行拼了别的（助理的点名块）。认出来返回自己发的那份并从表里拿掉，认不出 null */
export function takeSentPayload(sent: string[], text: string): string | null {
  for (let i = sent.length - 1; i >= 0; i--) {
    const p = sent[i]!
    if (text === p || text.startsWith(p + '\n')) { sent.splice(i, 1); return p }
  }
  return null
}

/** 放回输入框：已经是同一份（自动填回过、又点了「恢复草稿」）就不接第二遍，有别的字接在后面 */
export function mergeRestoredText(current: string, restored: string): string {
  if (!current || current === restored) return restored
  return `${current}\n${restored}`
}

/** 输入框里（或我们放回去的）那一份：正文 + 附件路径 */
export type ComposerCopy = { text: string; paths: readonly string[] }

/** 失败卡「重试」要不要先清空输入框（不清的话再按一下回车就发第二份）：框里还原样是我们放回去的那一份
 *  （正文、附件一个没动，也没挂别的芯片），而且那一份就是要重发的这一条。改过的、别的消息的，都不动。
 *  `retried.payload` = 拼了附件路径的整串（重开应用后认不回附件，放回来的正文里就带着路径）；换行后面拼的是宿主的点名块 */
export function shouldClearForRetry(
  composer: ComposerCopy & { chips: number },
  filled: ComposerCopy | undefined,
  retried: ComposerCopy & { payload: string }
): boolean {
  if (!filled || composer.chips || composer.text !== filled.text) return false
  if (composer.paths.length !== filled.paths.length || !composer.paths.every((p) => filled.paths.includes(p))) return false
  const same = (s: string): boolean => filled.text.trim() === s.trim() || filled.text.startsWith(s + '\n')
  return (same(retried.text) || same(retried.payload)) && filled.paths.every((p) => retried.paths.includes(p))
}

/** known：这个会话里对方报的命令名（shared/attachments.ts 的 leadingCommand）；不给的话带空格 / 带斜杠的命令认不出来，退回带路径的文字 */
export function restoreUnsent<T extends { path: string }>(text: string, memo: ReadonlyMap<string, T>, known: readonly string[] = []): { text: string; items: T[] } {
  const { command, paths, rest } = splitAttachmentPayload(text, known)
  const items: T[] = []
  const keep: string[] = []
  for (const p of paths) {
    const hit = memo.get(p)
    if (hit) items.push(hit)
    else keep.push(p)
  }
  if (!items.length) return { text, items: [] }
  const head = [command, ...keep.map(quotePath)].filter((s): s is string => !!s).join(' ')
  return { text: head && rest ? `${head} ${rest}` : head || rest, items }
}
