// 「引用展开段」的识别（2026-11-02）。
//
// 背景：输入框里 `@图片1` / `@辞典词条` / 长文本粘贴芯片，发送那一刻由 agentChat/chips.ts 的 expandChips 在消息末尾附一段
//   `\n\n---\n<抬头>\n\n【@名字】\n内容\n\n【@名字2】\n内容…`
// 发给 AI 的原文一字不动（AI 要靠它把 `@名字` 对上内容）；但这段是**宿主拼的、给 AI 看的**，不是用户说的话，
// 界面（对话气泡、标题、队列行、手机端…）默认不该把它摊出来。本文件只管「认出来、切开」，纯函数、零依赖。
//
// 只认 expandChips 生成的格式——分隔线 + **抬头原文** + 空行 + `【@`：用户自己写的 `---` 永远不会被截。
//   · HEAD_REF    正文里点了名：「正文中 @ 开头的名字是引用，对应内容如下：」
//   · HEAD_ATTACH 一个都没点名的兜底：「这条消息附带的参考（正文没有直接点名）：」
//   · 英文两句只是旧版气泡「显示时换成界面语言」的写法（现在不再换了）；用户把它复制回输入框也认，免得露出来
// 「没有正文只有定义」那种（expandChips 的 withDefs 在 body 为空时只返回定义块、不带分隔线和抬头）没有锚点，**不认**：
// 那时整条消息就是那段提示词，没有「用户自己的话」可留。
//
// 保证：只在**第一个**合法锚点处切 → 返回的 visible 里不再含合法锚点 → 幂等。线性扫描，无回溯正则。

// 发给 AI 的原文，按项目规矩保持中文（docs/i18n/README.md「不翻的」）；chips.ts 的 expandChips 与本文件认的是同一份常量
export const HEAD_REF = '正文中 @ 开头的名字是引用，对应内容如下：' // i18n-allow: 发给 AI 的原文
export const HEAD_ATTACH = '这条消息附带的参考（正文没有直接点名）：' // i18n-allow: 发给 AI 的原文
const HEAD_REF_EN = 'Names starting with @ in the message are references. Here is what they refer to:' // i18n-allow: 复制回来的界面英文也认
const HEAD_ATTACH_EN = 'References attached to this message (not named in the text):' // i18n-allow: 复制回来的界面英文也认
const HEADS: readonly string[] = [HEAD_REF, HEAD_ATTACH, HEAD_REF_EN, HEAD_ATTACH_EN]

/** expandChips 在用户正文与定义段之间放的分隔：空行 + 分隔线 */
export const REF_SEP = '\n\n---\n'

export interface RefItem { name: string; content: string }
export interface RefSplit {
  /** 用户自己的话（引用展开段之前的部分；没有展开段时就是原文，一个字符不动） */
  visible: string
  /** 展开段里逐条的「名字 → 内容」；没有展开段 = null */
  refs: RefItem[] | null
}

const REF_OPEN = '【@' // i18n-allow: 定义条目的开头（expandChips.definition）

/** 一个换行（允许 \r\n）从 i 起占几个字符；不是换行返回 0 */
function nl(text: string, i: number): number {
  if (text[i] === '\n') return 1
  return text[i] === '\r' && text[i + 1] === '\n' ? 2 : 0
}

/** 从 i 起要求恰好是 `\n\n`（或 \r\n 版）；返回之后的位置，不是返回 -1 */
function blankLine(text: string, i: number): number {
  const a = nl(text, i)
  if (!a) return -1
  const b = nl(text, i + a)
  return b ? i + a + b : -1
}

/** 以 i 结尾（不含 i）的换行占几个字符；不是换行返回 0 */
function nlBefore(text: string, i: number): number {
  if (text[i - 1] !== '\n') return 0
  return text[i - 2] === '\r' ? 2 : 1
}

/** 找第一个「空行 + 分隔线 + 换行 + 抬头 + 空行 + 【@」，返回 { cut: 空行起点, from: 定义段起点 }；没有返回 null */
function findAnchor(text: string): { cut: number; from: number } | null {
  let from = 0
  for (;;) {
    const dash = text.indexOf('---', from)
    if (dash < 0) return null
    from = dash + 1
    const a = nlBefore(text, dash)
    const b = a ? nlBefore(text, dash - a) : 0
    if (!b) continue
    const hit = afterDash(text, dash, dash - a - b)
    if (hit) return hit
  }
}

function afterDash(text: string, dash: number, cut: number): { cut: number; from: number } | null {
  let i = dash + 3
  const a = nl(text, i)
  if (!a) return null
  i += a
  for (const head of HEADS) {
    if (!text.startsWith(head, i)) continue
    const j = blankLine(text, i + head.length)
    if (j >= 0 && text.startsWith(REF_OPEN, j)) return { cut, from: j }
  }
  return null
}

/** 把定义段拆成逐条：`【@名字】` 换行 内容，条目之间空一行再接下一个 `【@`。名字里没有 `】` 时才算合法（带 `】` 的名字整段退成一条无名内容，不丢字） */
function parseRefs(block: string): RefItem[] {
  const items: RefItem[] = []
  let i = 0
  while (i < block.length && block.startsWith(REF_OPEN, i)) {
    const close = block.indexOf('】', i + REF_OPEN.length) // i18n-allow: 条目名字的结尾
    const lineEnd = close < 0 ? -1 : nl(block, close + 1)
    if (close < 0 || !lineEnd) { items.push({ name: '', content: block.slice(i).trim() }); return items }
    const name = block.slice(i + REF_OPEN.length, close)
    const bodyStart = close + 1 + lineEnd
    // 下一条：内容之后「空行 + 【@」。内容里自己出现这个序列时会被当成下一条的开头——只影响「展开看」的分条，不影响隐藏
    const end = block.indexOf('\n\n' + REF_OPEN, bodyStart) // 定义段是宿主用 \n 拼的，CRLF 只可能来自外部存档，取 \n\n 足够
    if (end < 0) { items.push({ name, content: block.slice(bodyStart).trim() }); return items }
    items.push({ name, content: block.slice(bodyStart, end).trim() })
    i = end + 2
  }
  return items
}

/** 切开：用户自己的话 / 引用展开段。没有合法展开段时 visible 就是 text 本身（同一个字符串），refs 为 null */
export function splitRefBlock(text: string): RefSplit {
  if (typeof text !== 'string' || text.length < REF_SEP.length + HEAD_ATTACH.length) return { visible: text, refs: null }
  const hit = findAnchor(text)
  if (!hit) return { visible: text, refs: null }
  return { visible: text.slice(0, hit.cut), refs: parseRefs(text.slice(hit.from)) }
}

/** 只要用户自己的话 */
export function stripRefBlock(text: string): string { return splitRefBlock(text).visible }

/** 一条引用的类型（给图标 / 浮层用）：path = 内容就是一个带引号的路径（`@图片N`）；paste = 长文本粘贴芯片；dict = 其余（辞典词条、设计引用…） */
export type RefKind = 'path' | 'paste' | 'dict'
export function refPathOf(r: RefItem): string | null {
  const m = /^"([^"\n]*)"$/.exec(r.content.trim())
  return m ? m[1] : null
}
export function refKindOf(r: RefItem): RefKind {
  if (refPathOf(r) !== null) return 'path'
  return /^(粘贴文本|Pasted text)/.test(r.name) ? 'paste' : 'dict' // i18n-allow: 识别 pasteText.ts 生成的芯片名
}
/** 浮层里只摆前几行：超出的行和过长的行用 … 截断 */
export function refPreview(content: string, maxLines = 12, maxCols = 160): string {
  const lines = content.split(/\r?\n/)
  const cut = lines.slice(0, maxLines).map((l) => (l.length > maxCols ? l.slice(0, maxCols) + '…' : l))
  return cut.join('\n') + (lines.length > maxLines ? '\n…' : '')
}
