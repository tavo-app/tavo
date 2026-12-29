// 对方给的文字进日志 / 进提示之前过一道（ACP 通用化 P2a，最终评审 B 的 Minor 3/4）。
//
// 第三方 agent 报来的模式 id、错误文本、toolCallId、工具标题都是不可信的：带换行能伪造一行日志，带双向控制符能让一行字
// 读起来和实际不一样，超长串能把日志与对话记录撑大。`safeText` 去掉看不见的字符、按码点截断（不会把一个 emoji 切成半个）。
//
// 去掉的：C0 控制字符（U+0000–001F，含换行与制表）、DEL 与 C1（U+007F–009F）、阿拉伯字母标记（U+061C）、蒙古文元音分隔符（U+180E）、
// 零宽与方向标记（U+200B–200F）、行 / 段分隔符与双向嵌入（U+2028–202E）、词连接符与双向隔离等（U+2060–206F）、BOM（U+FEFF）；
// 还有不算控制字符、但画出来什么都没有或只是一块空白的：软连字符（U+00AD）、组合连接符（U+034F）、韩文填充符（U+115F、U+1160、
// U+3164、U+FFA0）、空白盲文（U+2800）、标签字符（U+E0000–E007F）。变体选择符（U+FE00–FE0F、U+E0100–E01EF）**不去**：
// 红心这类彩色表情、一些汉字的字形靠它。
// 源码里故意不写这些字符本身、也不写转义（编辑工具会把转义解码成真字符），只按码点比大小。
//
// 纯函数，不 import electron（`acp/electronFree.test.ts` 钉着）。
import { cleanLines } from '../../termTail.ts'

/** 画出来是空白、或什么都没有的单个码点（说明见文件头） */
const BLANK = new Set([0xad, 0x34f, 0x61c, 0x115f, 0x1160, 0x180e, 0x2800, 0x3164, 0xfeff, 0xffa0])
function invisible(cp: number): boolean {
  return (
    cp <= 0x1f ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x2028 && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    (cp >= 0xe0000 && cp <= 0xe007f) ||
    BLANK.has(cp)
  )
}

/** 只去掉看不见的字符（含换行），不截断、不补省略号。只拿来显示的名字（登录方式、模型 / 强度）进界面前用它；
 *  斜杠命令的名字要原样发回去，用 `commandName` */
export function stripInvisible(s: string): string {
  let out = ''
  for (const ch of s) if (!invisible(ch.codePointAt(0) as number)) out += ch
  return out
}

/** 按码点截断，不切开代理对，不补省略号 */
export function clip(s: string, max: number): string {
  const cs = Array.from(s)
  return cs.length > max ? cs.slice(0, max).join('') : s
}

const COMMAND_NAME_MAX = 64
/** 对方报的斜杠命令名，只去两头的空白，**中间的空格和斜杠照留**：Gemini CLI 报的是「memory show」，OpenCode 子目录里的叫「git/commit」。
 *  选中后发出去的就是「/名字」，改过的名字对方不认，所以不合规的整条不要（undefined），不清洗、不截短：
 *  空的、自己带开头斜杠的、太长的、夹着看不见的字符（含换行、制表）的 */
export function commandName(raw: string): string | undefined {
  const name = raw.trim()
  if (!name || name.startsWith('/') || Array.from(name).length > COMMAND_NAME_MAX) return undefined
  return stripInvisible(name) === name ? name : undefined
}

/** 对方报错的原文（stderr、JSON-RPC 的 message）给人看之前：**换行留着**，颜色码等终端控制序列、看不见的字符都去掉，制表换成空格，
 *  进度条那种回车重画只留最后一次，首尾空行去掉，最多留最后 `maxLines` 行。分行与去控制序列借终端摘要那份 `cleanLines` */
export function visibleText(raw: string, maxLines = Infinity): string {
  // 行尾单独的回车先去掉：cleanLines 取「最后一个回车之后的部分」，不去的话那一行整行没了
  const lines = cleanLines(raw.replace(/\r(?=[\r\n]|$)/g, ''), Infinity).map((l) => stripInvisible(l.replace(/\t/g, ' ')))
  const full = lines.map((l) => !!l.trim())
  return full.includes(true) ? lines.slice(full.indexOf(true), full.lastIndexOf(true) + 1).slice(-maxLines).join('\n') : ''
}

/** 截掉时补在末尾的省略号（U+2026） */
const ELLIPSIS = String.fromCharCode(0x2026)

/**
 * 去掉看不见的字符，留下的按码点截到 `max` 个；截掉了就再补一个「…」（所以结果最多 `max + 1` 个码点）。
 * 不是字符串的先 `String()`；`max` 不是正整数按 0 算（只剩「…」或空串）。只扫到够数为止，超长输入不会整串遍历。
 */
export function safeText(s: unknown, max: number): string {
  const cap = Number.isInteger(max) && max > 0 ? max : 0
  const out: string[] = []
  for (const ch of String(s)) {
    if (invisible(ch.codePointAt(0) as number)) continue
    if (out.length >= cap) return out.join('') + ELLIPSIS
    out.push(ch)
  }
  return out.join('')
}
