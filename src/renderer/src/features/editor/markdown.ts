// 极简 Markdown 渲染器（零依赖）。
//
// 为什么不用 marked/markdown-it：那要连带引入 DOMPurify 才安全，两个新依赖换一个
// 「把标题渲染大一点」的功能不划算。这里的策略是**先把所有文本转义，再拼我们自己生成的标签**，
// 所以文档里写的原始 HTML 一律当纯文本显示，天然没有 XSS 面。
//
// 覆盖：标题 / 围栏代码 / 引用 / 有序无序列表(含嵌套、任务列表) / 表格 / 分隔线 /
//       行内的 代码·粗体·斜体·删除线·链接·图片。够读技术文档，不追求 CommonMark 全兼容。
//
// **这四个 import 全是零依赖叶子，故意的**（2026-11-15）：灵动岛是独立窗口、独立 bundle，
// 它既没有主窗口的 store 也没有主窗口那份 i18n（`window.api` 在那边是 undefined）。
// 原来这里引 `../canvas/media`（→ store/shared → 整个 store）和 `../../i18n.ts`（主窗口语言 store），
// 灵动岛一引就会把整个工作台拖进去，而且会在岛里第二次建一份语言 store、默认退回中文。
// 换成 `canvas/mediaExts` 与共享层的 `tm/currentLangValue` 之后，这个文件在哪个窗口都能用。
// 加新 import 前先想一遍：它会不会把 store / electron / 主窗口单例引进来。
import { easfileUrl, isImagePath } from '../canvas/mediaExts'
import { splitFrontmatter } from './frontmatter'
import { createValueCache } from './valueCache'
import { tm as tr, currentLangValue as getLang } from '../../../../shared/i18n/current.ts'

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** md 里的相对图片路径 → 能真正加载的 URL（否则文档里的图全是裂的） */
function resolveSrc(src: string, baseDir: string): string {
  if (/^(https?:|data:|easfile:)/i.test(src)) return src
  let abs = src
  if (!src.startsWith('/')) {
    const parts: string[] = baseDir.split('/').filter(Boolean)
    for (const seg of src.replace(/^\.\//, '').split('/')) {
      if (seg === '..') parts.pop()
      else if (seg && seg !== '.') parts.push(seg)
    }
    abs = '/' + parts.join('/')
  }
  return isImagePath(abs) ? easfileUrl(abs) : ''
}

/**
 * 渲染策略（2026-12-13）。
 * - `document`（默认）：读文档 —— 图片按路径加载（本地走 easfile，远程原样），http(s) / mailto 链接可点。
 * - `receipt`：读模型写的回执 / 交付（项目 Bot 的成员回复，`projectBot/BotReading.tsx`）。那是**不可信内容**，
 *   只排版、不取东西：图片只留文字占位（同「图片读不到」那条），链接只留文字（同非 http 链接那条），
 *   网址 / 图片地址作为转义后的文字跟在旁边（`<span class="md-url">(地址)</span>`，不吞字），
 *   产出里没有 `<img>` / `<a>` / href / src，渲染后不发任何请求、也没有能点走的地方。原文里的 HTML 照旧一律转义。
 * 不传等于 `document`，输出与加这个参数之前逐字相同（markdown.test.mjs 的固定样例钉着）。
 */
export type MarkdownPolicy = 'document' | 'receipt'
export interface MarkdownOptions {
  policy?: MarkdownPolicy
}

/** 行内元素。输入必须是**已转义**的文本，这里只往里插标签。 */
function inline(t: string, baseDir: string, receipt: boolean): string {
  // 行内代码先抽出来占位，免得里面的 * _ 被当成强调解析。
  // 占位符用 NUL：正文里不可能出现。曾经用「空格+序号+空格」，结果正文一句
  // 「共 123 个」就被当成占位符还原成了代码块。
  const codes: string[] = []
  let s = t.replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(c)
    return `\u0000${codes.length - 1}\u0000`
  })

  // 回执（2026-12-13 总审 I2）：链接网址 / 图片地址**作为文字**留在旁边（不吞字：放行前要看得到引用的是哪里）。
  // 地址取原文括号里的整段（已转义，含可选标题），先换成占位，免得后面的链接 / 强调规则把地址里的 [ ] * _ ~ 当记号吃掉；
  // 最后还原成 `<span class="md-url">(地址)</span>` —— 只有 class，没有 href / src，不可点、不加载。占位用 NUL+u+序号，只在回执里还原。
  const kept: string[] = []
  const stash = (dest: string): string => `\u0000u${kept.push(dest) - 1}\u0000`
  const url = (dest: string): string => ` <span class="md-url">(${stash(dest)})</span>`

  s = s.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, alt: string, destination: string) => {
    // 回执：不解析路径、不出 <img>，落到「图片读不到」那条文字占位，地址跟在旁边（没写 alt 时地址本身就是占位里的名字）
    if (receipt) {
      const dest = destination.trim()
      return alt
        ? `<span class="md-img-miss">${tr('viewer.md.imageMissing', { name: alt })}</span>${url(dest)}`
        : `<span class="md-img-miss">${tr('viewer.md.imageMissing', { name: stash(dest) })}</span>`
    }
    // 本地路径允许空格；仅剥离明确的可选标题，不按空白切断路径。
    let src = destination.replace(/\s+&quot;[^]*&quot;\s*$/, '').trim()
    if (src.startsWith('&lt;') && src.endsWith('&gt;')) src = src.slice(4, -4)
    // 输入已转义：解析路径先还原，输出 URL 再做属性转义。
    src = src.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    const u = resolveSrc(src, baseDir)
    return u ? `<img src="${esc(u)}" alt="${alt}" loading="lazy">` : `<span class="md-img-miss">${tr('viewer.md.imageMissing', { name: alt || esc(src) })}</span>`
  })
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (m, txt: string, href: string) => {
    if (!receipt) return /^(https?:|mailto:)/i.test(href) ? `<a href="${href}" target="_blank" rel="noreferrer">${txt}</a>` : `<span class="md-link">${txt}</span>`
    // m = `[txt](地址)`，txt 里没有 ]，所以地址就是第一个 `](` 之后、末尾 `)` 之前的整段（含标题）；文字就是网址本身时不重复
    const dest = m.slice(txt.length + 3, -1)
    return `<span class="md-link">${txt}</span>${dest === txt ? '' : url(dest)}`
  })
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')

  // 先还原地址（地址里可能夹着行内代码的占位），再还原行内代码
  if (receipt) s = s.replace(/\u0000u(\d+)\u0000/g, (m, i: string) => kept[Number(i)] ?? m)
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => `<code>${codes[Number(i)]}</code>`)
}

// 代码块右上角那个复制图标。**只能拼字符串**：renderMarkdown 的产出是一段交给
// dangerouslySetInnerHTML 的 HTML 文本，里面没有 React 节点，复用不了 Icons.tsx 的
// CopyIcon 组件。几何形状直接照搬那两个，描边参数也对齐 Svg 基座（24 viewBox /
// 1.6 描边 / round 端点 / currentColor），免得这一个图标跟全局图标语言脱节。
const svg = (body: string, cls: string): string =>
  `<svg class="${cls}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
const COPY_ICON = svg(
  '<rect x="9" y="9" width="13" height="13" rx="3"/>' +
    '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  'md-copy-i'
)
const DONE_ICON = svg('<polyline points="20 6 9 17 4 12"/>', 'md-copy-ok')

/** 给 renderMarkdown 产出的代码块复制按钮接上点击，返回解绑函数。
 *
 *  用事件委托而不是逐个 addEventListener：正文是整块 innerHTML 换掉的，
 *  切一次文件所有按钮节点就全没了，一个个挂的监听会跟着失效（而且旧节点还留在
 *  监听表里）。委托在容器上，换多少次内容都不用管。 */
export function bindCodeCopy(root: HTMLElement | null): () => void {
  if (!root) return () => {}
  const onClick = (e: MouseEvent): void => {
    const btn = (e.target as HTMLElement | null)?.closest?.('.md-copy') as HTMLButtonElement | null
    if (!btn || !root.contains(btn)) return
    const code = btn.parentElement?.querySelector('code')
    if (!code) return
    // 取 textContent 不取 innerHTML：正文在渲染时被 esc() 转义过（`<` 存成 `&lt;`），
    // 读 HTML 会把这些实体原样复制出去，粘到终端里就是坏代码。
    void window.api.clipboard.writeText(code.textContent ?? '')
    btn.classList.add('done')
    window.setTimeout(() => {
      // 这 1.4s 里正文可能已经被换掉了，节点不在文档里就别碰
      if (btn.isConnected) btn.classList.remove('done')
    }, 1400)
  }
  root.addEventListener('click', onClick)
  return () => root.removeEventListener('click', onClick)
}

const RULE = /^\s*([-*_])\s*\1\s*\1[\s\S]*$/
// 回执的分隔线只认整行都是记号：上面那条三个记号后面跟什么都算，`***注意***：…`、`--- 结论 ---` 会整行变成一条横线
const RECEIPT_RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
/** 围栏行：缩进、围栏符、语言 */
const FENCE = /^(\s*)(```+|~~~+)\s*(\S*)/
const isBlank = (l: string): boolean => !l.trim()

/**
 * 渲染结果缓存。**按值缓存，不是按引用。**
 *
 * ── 为什么需要它（2026-08-30 实测）──────────────────────────────────
 * 用户报「画布平移和放大卡」。3 秒平移采样里 **28% 落在这个文件**
 *（inline 17.6% + renderMarkdown 7.5% + esc 3.0%）；加计数器量过：
 * **3 秒调了 48895 次，合每帧 272 段** —— 平移画布把每个可见节点的正文
 * 全重渲染了一遍。加缓存后中位帧 25ms → 16.4ms，掉帧率 24.3% → 1.9%。
 *
 * ── 为什么按值缓存是安全的 ────────────────────────────────────────
 * MessageList 顶部有一条硬规矩：**不许加 React.memo、不许按 ExecItem/Turn
 * 的引用做 useMemo 依赖** —— reduce.ts 里 ExecItem 是原地 mutate
 *（running → ok/failed 不换对象引用），按引用比较会把「状态变了」判成「没变」。
 *
 * 这里不违反那条：键是**字符串本身**，字符串在 JS 里按值比较。
 * 文本没变 → 结果必然没变（这个函数是纯的，输出只由 src 和 filePath 决定）；
 * 文本变了 → 键就变了，自然重算。执行项的状态根本不在 turn.text 里。
 *
 * 缓存本体（上限、淘汰、为什么用两层 Map）在 valueCache.ts ——
 * 那里零 import、能单测，而这个文件的依赖链引到了整个 store，`node --test` 加载不了。
 *
 * **上限 4000**：实测工作集是每帧 272 段，留足富余 ——
 * 卡在工作集边缘的上限比没有缓存更糟（第一版设 300，命中率只有 1%）。
 */
const mdCache = createValueCache<string>(4000)

// ── 病态输入的上限（2026-12-13）──────────────────────────────────────────
// 项目 Bot 把成员模型写的回执交给这里排版（以前是纯文本、不会卡窗口）。下面几处原来遇到病态输入会死循环、爆栈、
// 平方级变慢或把输出放大几百 MB，两种策略一起收紧；只改变这类输入的结果，正常文档的输出逐字不变
// （markdown.test.mjs 的固定样例 + 随机差分；病态输入的用例在 markdownHostile.test.mjs）。
/** 引用最多套这么多层（原来两千来层爆栈）；更深的 > 行不再当引用，落到段落按文字收下，字不丢 */
const QUOTE_DEPTH = 500
/** 回执表格最多这么多列（原来一行两万格、其余每行都补到两万格，22KB 要 7 秒、出 331MB）；多出的格子用 ` | ` 拼进最后一格 */
const TABLE_COLS = 64

/** 表格分隔行（`|---|:--:|`）。原来是一条 `/^\s*\|?[\s:-]*-[\s|:-]*$/`，两段字符类重叠，十万个 - 后面跟个别的字要 3 秒多。
 *  拆成等价的三步、每步线性：第一个 - 之前只能是「空白、至多一个 |、再空白和 :」，从它起只能是空白 / | / : / -（判定与原正则逐一相同）。 */
const isDelimRow = (l: string): boolean => {
  const k = l.indexOf('-')
  if (k < 0) return false
  let p = l.slice(0, k).trimStart()
  if (p.startsWith('|')) p = p.slice(1)
  return /^[\s:]*$/.test(p) && /^[\s|:-]*$/.test(l.slice(k))
}

/** 去掉标题收尾的 #（`## 标题 ##`）。原来 `.replace(/\s+#+\s*$/, '')` 在一长串空白后面跟别的字时是平方级，改成从行尾往回扫，结果相同。 */
const stripClosingHashes = (x: string): string => {
  let e = x.length
  while (e > 0 && /\s/.test(x[e - 1])) e--
  let h = e
  while (h > 0 && x[h - 1] === '#') h--
  let w = h
  while (w > 0 && /\s/.test(x[w - 1])) w--
  return h < e && w < h ? x.slice(0, w) : x
}

export function renderMarkdown(src: string, filePath: string, opts: MarkdownOptions = {}): string {
  const policy: MarkdownPolicy = opts.policy === 'receipt' ? 'receipt' : 'document'
  // 外层键带上策略：同一段文字两种策略的结果不能互相命中
  return mdCache.get(getLang() + '\0' + policy + '\0' + filePath, src, () => renderMarkdownUncached(src, filePath, policy))
}

function renderMarkdownUncached(src: string, filePath: string, policy: MarkdownPolicy, depth = 0): string {
  const baseDir = filePath.slice(0, filePath.lastIndexOf('/'))
  // 回执排版**不吞字**（下面凡是 `receipt ?` 的分支都为这一条）：这些正文原来按纯文本显示，
  // 放行 / 复核要据此拍板，文件预览那几条「把一整行当记号吃掉」的规则不能跟过来。
  const receipt = policy === 'receipt'
  // 回执不摘 frontmatter：文件预览把它摘出去单独渲染成卡片，回执这边没有那张卡，摘了就是凭空吞掉开头几行
  const lines = (receipt ? src : (splitFrontmatter(src)?.body ?? src)).replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0

  const inl = (t: string): string => inline(esc(t), baseDir, receipt)
  // 围栏开头。回执多一条：反引号围栏的信息串里不许有反引号 —— 一行里成对的 ``` 是行内代码，不是代码块的开头
  // （否则信息串后半截丢掉、后文全被吞进代码块）。主循环、列表、段落三处都用它，判据必须一致，否则段落收不下这一行会原地打转。
  const isFence = (l: string): boolean => {
    const m = l.match(FENCE)
    return !!m && !(receipt && m[2][0] === '`' && l.slice(m[1].length + m[2].length).includes('`'))
  }

  // 从 lines[i]（一行围栏）读到收尾围栏，返回代码块 HTML，i 停在收尾围栏之后。
  // **按开头那行围栏的缩进去掉代码每行的前导空格**：写在列表项里的代码块整体缩进了几格
  // （AI 回答里「1. 运行这条命令：」下面跟代码块是最常见的写法），不去掉的话复制出来的命令前面全是空格。
  const fenced = (): string => {
    const m = lines[i].match(FENCE)!
    const pad = m[1].length
    const mark = m[2][0].repeat(3)
    // 回执：角标带上整条信息串（`bash 运行这个` 后半截不丢）；收尾只认整行都是同一种围栏符、且不短于开头那行 ——
    // 代码里一行 ```python 不会被当成收尾连字一起吞掉，收尾行后面带了字也不算收尾（CommonMark 同样这么判）
    const lang = receipt ? lines[i].slice(pad + m[2].length).trim() : m[3]
    const closes = (l: string): boolean => {
      if (!receipt) return l.trim().startsWith(mark)
      const t = l.trim()
      return t.length >= m[2].length && t === m[2][0].repeat(t.length)
    }
    const body: string[] = []
    i++
    while (i < lines.length && !closes(lines[i])) {
      const l = lines[i++]
      const lead = l.match(/^ */)![0].length
      body.push(l.slice(Math.min(lead, pad)))
    }
    i++ // 吃掉收尾的围栏
    // 外面套一层 .md-codewrap 才能放复制按钮。**不能直接塞进 `<pre>`**：
    // `<pre>` 自己是 `overflow-x:auto` 的滚动容器，绝对定位的子元素属于它的可滚动内容，
    // 代码一宽、往右滚，按钮就跟着滑出视野。语言角标（data-lang）本来也有这个毛病，
    // 一并挪到外层顺手修掉。
    return (
      `<div class="md-codewrap"${lang ? ` data-lang="${esc(lang)}"` : ''}>` +
      `<button class="md-copy" type="button" title="${esc(tr('viewer.md.copyCode'))}" aria-label="${esc(tr('viewer.md.copyCode'))}">${COPY_ICON}${DONE_ICON}</button>` +
      `<pre class="md-pre"><code>${esc(body.join('\n'))}</code></pre>` +
      `</div>`
    )
  }

  while (i < lines.length) {
    const line = lines[i]

    if (isBlank(line)) {
      i++
      continue
    }

    // 围栏代码块
    if (isFence(line)) {
      out.push(fenced())
      continue
    }

    // 标题
    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const lv = h[1].length
      out.push(`<h${lv} class="md-h md-h${lv}">${inl(stripClosingHashes(h[2]))}</h${lv}>`)
      i++
      continue
    }

    // 分隔线
    if ((receipt ? RECEIPT_RULE : RULE).test(line) && line.trim().length >= 3) {
      out.push('<hr class="md-hr">')
      i++
      continue
    }

    // 表格：本行有 |，下一行是 |---|---|
    if (line.includes('|') && i + 1 < lines.length && isDelimRow(lines[i + 1])) {
      // 回执：`\|` 是格子里的竖线本身、不是分隔（GFM 同样这么认），否则竖线没了、格子还错位；文件预览照旧按每个 | 切
      const cells = (l: string): string[] => {
        const t = l.trim()
        if (!receipt) return t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
        const parts: string[] = ['']
        for (let k = 0; k < t.length; k++) {
          if (t[k] === '\\' && t[k + 1] === '|') parts[parts.length - 1] += t[++k]
          else if (t[k] === '|') parts.push('')
          else parts[parts.length - 1] += t[k]
        }
        if (t.startsWith('|')) parts.shift()
        if (t.endsWith('|') && !t.endsWith('\\|')) parts.pop()
        return parts.map((c) => c.trim())
      }
      // 回执：超过 TABLE_COLS 的格子用 ` | ` 拼进最后一格（字不丢）；表头与每一行都这么收
      const capped = (r: string[]): string[] =>
        receipt && r.length > TABLE_COLS ? [...r.slice(0, TABLE_COLS - 1), r.slice(TABLE_COLS - 1).join(' | ')] : r
      const head = capped(cells(line))
      const align = cells(lines[i + 1]).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : 'left'
      )
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) rows.push(capped(cells(lines[i++])))
      // 回执：列数取表头和各行里最多的那个（至多 TABLE_COLS），某行比表头多出来的格子补出列来、不丢；表头和每行都补齐到这么多列 ——
      // 封顶之后一行至多补 TABLE_COLS 格，输出随行数线性涨（原来一行两万格就让千行窄行各补两万格）。文件预览照旧按表头的列数截
      const cols = Array.from({ length: receipt ? rows.reduce((n, r) => Math.max(n, r.length), head.length) : head.length }, (_c, k) => k)
      const th = cols.map((k) => `<th style="text-align:${align[k] ?? 'left'}">${inl(head[k] ?? '')}</th>`).join('')
      const tb = rows
        .map(
          (r) =>
            '<tr>' +
            cols.map((k) => `<td style="text-align:${align[k] ?? 'left'}">${inl(r[k] ?? '')}</td>`).join('') +
            '</tr>'
        )
        .join('')
      out.push(`<div class="md-tw"><table class="md-table"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`)
      continue
    }

    // 引用：连续的 > 行，内容递归渲染（引用里也能有标题/列表）。
    // 递归封顶 QUOTE_DEPTH 层：更深的 > 行不再当引用，落到下面的段落按文字收下。递归直接调不带缓存的这一层 ——
    // 缓存键里没有层数，深处截断的结果不能被浅处命中（缓存本来就不改变输出）
    if (depth < QUOTE_DEPTH && /^\s*>/.test(line)) {
      const body: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      out.push(`<blockquote class="md-quote">${renderMarkdownUncached(body.join('\n'), filePath, policy, depth + 1)}</blockquote>`)
      continue
    }

    // 列表（按缩进处理嵌套）
    if (LIST.test(line)) {
      const consume = (minIndent: number): string => {
        const first = lines[i].match(LIST)!
        const ordered = /\d/.test(first[2])
        const items: string[] = []
        while (i < lines.length) {
          const m = lines[i].match(LIST)
          if (!m) {
            // 空行：后面紧跟的若还是这个列表的内容（同级或更深的列表项、缩进的续行 / 代码块），
            // 就跳过空行接着收 —— 否则「1. 步骤」「（空行）代码块」「2. 步骤」会断成两个列表，第二个从 1 重新数
            if (isBlank(lines[i])) {
              let j = i
              while (j < lines.length && isBlank(lines[j])) j++
              const next = j < lines.length ? lines[j] : ''
              const nm = next.match(LIST)
              // 同一层换了列表类型（无序 ↔ 有序）就是另一个列表，不并进来
              const sameKind = !nm || nm[1].length > minIndent || /\d/.test(nm[2]) === ordered
              if (items.length && next && sameKind && ((nm && nm[1].length >= minIndent) || (!nm && next.search(/\S/) > minIndent))) {
                i = j
                continue
              }
              break
            }
            // 列表项里缩进的围栏代码块：渲染成代码块挂进当前项，别当续行文字拼成一段
            if (items.length && lines[i].search(/\S/) > minIndent && isFence(lines[i])) {
              items[items.length - 1] += fenced()
              continue
            }
            // 列表项的续行（缩进的普通文本）并进当前项
            if (!isBlank(lines[i]) && lines[i].search(/\S/) > minIndent && items.length) {
              items[items.length - 1] += '<br>' + inl(lines[i].trim())
              i++
              continue
            }
            break
          }
          const indent = m[1].length
          if (indent < minIndent) break
          if (indent > minIndent) {
            items[items.length - 1] += consume(indent)
            continue
          }
          // 任务列表
          const task = m[3].match(/^\[([ xX])\]\s+(.*)$/)
          i++
          if (task) {
            const on = task[1] !== ' '
            items.push(
              `<span class="md-task${on ? ' on' : ''}">${on ? '✓' : ''}</span>${inl(task[2])}`
            )
          } else {
            items.push(inl(m[3]))
          }
        }
        const tag = ordered ? 'ol' : 'ul'
        const cls = ordered ? 'md-ol' : 'md-ul'
        // 回执：有序列表从原文的第一个编号起数 —— 段落后面接一句「3. 第三条不满足」不能显示成「1.」；文件预览照旧。
        // 编号只认 1–9 位数字（CommonMark 同样上限 9 位）：更长的原来会出 start="1.2345678901234568e+24"
        const num = first[2].slice(0, -1)
        const start = receipt && ordered && /^\d{1,9}$/.test(num) ? Number(num) : 1
        return `<${tag} class="${cls}"${start !== 1 ? ` start="${start}"` : ''}>` + items.map((x) => `<li>${x}</li>`).join('') + `</${tag}>`
      }
      out.push(consume(line.match(LIST)![1].length))
      continue
    }

    // 段落：连续非空行合并，单换行保留为 <br>（技术文档常靠换行断句，全并成一行反而难读）
    // 停在围栏行用 isFence，和主循环同一个判据（文件预览下它就是原来的 /^\s*(```|~~~)/）。
    // **第一行无条件收下**：走到这里说明上面哪一支都没认领它；原来它若又被下面的停止条件拒收，i 不前进、整个渲染死循环
    // （标题行里夹 U+2028 / U+2029：标题正则的 . 不认它、这里的 #\s 又认它；超过 QUOTE_DEPTH 的 > 行）。这样主循环每一轮 i 必前进。
    // 没去改标题正则让两边一致：那会把「这种标题行 + 下一行分隔行」原来渲染成表格的输出也改掉，文件预览就不再逐字不变
    const para: string[] = [lines[i++]]
    while (
      i < lines.length &&
      !isBlank(lines[i]) &&
      !/^(#{1,6}\s|\s*>)/.test(lines[i]) &&
      !isFence(lines[i]) &&
      !LIST.test(lines[i])
    ) {
      para.push(lines[i++])
    }
    if (para.length) out.push(`<p class="md-p">${para.map((l) => inl(l.trim())).join('<br>')}</p>`)
  }

  return out.join('\n')
}
