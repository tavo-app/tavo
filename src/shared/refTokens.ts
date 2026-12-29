// 正文里的「引用」（`@图片1` / `@辞典词条` / `@src/app.ts` / 使用插件「X」）从哪到哪 —— 全应用只有这一份规则（2026-11-24）。
//
// 以前输入框显示（referenceRanges）、发送展开（expandChips）、删图清引用（stripRef）各写各的边界：
// `@图片1、` 发得出去但不显示成芯片，`看@图片1` 既不显示也不发，`@图片12` 会被误认成图片1。
// 现在输入框、发送、气泡、复制粘贴都用 findRefTokens。**别在调用处再写边界正则。**
//
// 规则（拿已知的名字逐个试匹配，长名字优先；不做分词——名字可能带空格、标点、甚至 `@`）：
//   前面：紧挨英文字母 / 数字 / 下划线 → 是邮箱那种写法，不算（`@图片N` 除外，不可能是邮箱；紧接着上一枚引用也除外）。汉字、标点后面都算
//         （@ 菜单在汉字后面也弹，选中后插进去的就是「看@图片1 」；英文后面选中时 insertCandidate 会补一个空格）
//   后面：名字以英文字母 / 数字 / 下划线结尾、后面又接一个 → 是更长的另一个词（图片12、debouncer），不算
//   路径类另加：后面接 `/` `\` `-`、`.字母`、或者汉字接汉字 → 是更长的另一条路径，不算
// 个人助理的 @对话 不在这里：那是授权语义，边界在 shared/assistantMention.ts 的 scanMentions（汉字后不算），别并过来。
// 纯函数、零依赖，node --test 直接跑。

export interface RefName {
  /** 正文里的原样写法（含 `@`） */
  raw: string
  /** 文件 / 文件夹 / 网址这类路径写法：后边界更严 */
  path?: boolean
}
export interface RefHit<T> { from: number; to: number; ref: T }

const WORD = /[A-Za-z0-9_]/
const CJK = /[\u4e00-\u9fa5]/

/** `@图片1` / `@Image 1`：固定写法，不可能是邮箱 */
const IMAGE_REF = /^@(?:图片|Image )\d{1,4}(?!\d)/ // i18n-allow: 识别两种界面语言的图片引用名
const imageRefAt = (text: string, i: number): string => (text[i] === '@' ? IMAGE_REF.exec(text.slice(i, i + 12))?.[0] ?? '' : '')

function startOk(text: string, i: number, raw: string, prevEnd: number): boolean {
  // 紧接着上一个引用（`@图片1@图片2`，中间的空格被删掉）：前面那个 1 是上一个引用的，不是邮箱
  if (i === 0 || i === prevEnd || imageRefAt(raw, 0) === raw) return true
  // 技能写法 `/review`：`a/review`、`http://x/review` 里的不是它
  if (raw[0] === '/') return /[\s（(【「，,。;；:：、]/.test(text[i - 1])
  return raw[0] !== '@' || !WORD.test(text[i - 1])
}

function endOk(text: string, end: number, raw: string, path: boolean): boolean {
  if (end >= text.length) return true
  const last = raw[raw.length - 1], next = text[end]
  if (WORD.test(last) && WORD.test(next)) return false
  if (!path || last === '"') return true
  if (/[/\\-]/.test(next)) return false
  if (next === '.' && WORD.test(text[end + 1] ?? '')) return false
  if (/[/\\]/.test(last) && (WORD.test(next) || next === '.')) return false
  return !(CJK.test(last) && CJK.test(next))
}

/** 正文里的引用，按出现顺序、互不重叠 */
export function findRefTokens<T extends RefName>(text: string, refs: readonly T[]): RefHit<T>[] {
  const byLen = refs.filter((r) => r.raw).sort((a, b) => b.raw.length - a.raw.length)
  const out: RefHit<T>[] = []
  if (!byLen.length) return out
  for (let i = 0, prevEnd = -1; i < text.length;) {
    const ref = byLen.find((r) => text.startsWith(r.raw, i) && startOk(text, i, r.raw, prevEnd) && endOk(text, i + r.raw.length, r.raw, !!r.path))
    if (ref) { out.push({ from: i, to: i + ref.raw.length, ref }); i += ref.raw.length; prevEnd = i; continue }
    // 不在这次名单里的图片引用也算「上一枚引用」：各处名单不一样全，`@图片1@src/app.ts` 的判定不能跟着变
    const other = imageRefAt(text, i)
    if (other) { i += other.length; prevEnd = i } else i++
  }
  return out
}

/** 一次扫完把引用换成别的写法（换完的结果不会再被认一遍）。返回 null = 这一个不动 */
export function replaceRefTokens<T extends RefName>(text: string, refs: readonly T[], to: (ref: T, index: number) => string | null): string {
  let out = '', at = 0
  for (const [index, h] of findRefTokens(text, refs).entries()) {
    const next = to(h.ref, index)
    if (next === null) continue
    out += text.slice(at, h.from) + next
    at = h.to
  }
  return out + text.slice(at)
}

/** 第 n 张图的引用名：两种界面语言的写法都认（草稿写到一半切了语言，旧写法仍指同一张图）。
 *  显示 / 新插入用哪个由词典 `chat.attach.imageRef` 定，这里只管认 */
export function imageRefNames(n: number): string[] {
  return [`图片${n}`, `Image ${n}`] // i18n-allow: 识别两种界面语言的图片引用名
}

/** 正文里写着、但现在没有图与之对应的图片序号。新加的图要避开它们——
 *  否则召回 / 粘贴来的旧 `@图片1` 会悄悄变成新图（2026-11-24 指错图） */
export function unboundImageNumbers(text: string, bound: ReadonlySet<number>): Set<number> {
  const out = new Set<number>()
  for (const m of text.matchAll(/@(?:图片|Image )(\d{1,4})(?!\d)/g)) { // i18n-allow: 识别两种界面语言的图片引用名
    const n = Number(m[1])
    if (n > 0 && !bound.has(n)) out.add(n)
  }
  return out
}
