// Obsidian 笔记写法的解析：纯字符串函数，不碰 electron / fs，
// 这样 node --test 能直接加载，扫描器（scan.ts）和以后别的调用方共用同一份规则。

export interface ParsedLink {
  /** 链接目标（不含 # 锚点、^ 块引用；可带路径与扩展名） */
  target: string
  /** [[a#标题]] 的标题 */
  anchor?: string
  /** [[a^块]] / [[a#^块]] 的块 id */
  block?: string
  /** ![[x]] 嵌入（图片 / 附件 / 嵌入笔记），不算普通笔记链接 */
  embed: boolean
}

export interface ParsedNote {
  summary: string
  /** front-matter 标签 + 正文标签，去重（front-matter 在前） */
  tags: string[]
  /** 只来自 front-matter 的标签（保持旧扫描语义，不去重） */
  frontTags: string[]
  /** 只来自正文的 #标签，去重 */
  inlineTags: string[]
  aliases: string[]
  links: ParsedLink[]
}

/** 去掉围栏代码块（``` / ~~~）与行内代码；围栏内容换成空行，行数不变 */
export function stripCode(text: string): string {
  const lines = text.split('\n')
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i])
    if (fence) {
      // 收尾围栏：同种字符、不短于开头
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null
      lines[i] = ''
    } else if (m) {
      fence = m[1]
      lines[i] = ''
    } else {
      lines[i] = lines[i].replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, ' ')
    }
  }
  return lines.join('\n')
}

function unquote(s: string): string {
  const t = s.trim()
  const m = /^(["'])(.*)\1$/.exec(t)
  return m ? m[2].trim() : t
}

/** 把 YAML 值（`[a, b]` 或 `a, b`）拆成项 */
function splitInline(v: string): string[] {
  return v.replace(/^\[|\]$/g, '').split(',').map(unquote).filter(Boolean)
}

// 色值判定：全是十六进制字符，且 3/4 位要含数字（#bad #add #cafe #dead #face #fade 是正常标签，
// #fff #abc 纯字母也按标签算——与词语无法区分）；6/8 位（#ff0000 #12ab34 #ffffff）一律当色值
function isHexColor(tag: string): boolean {
  if (!/^[0-9a-fA-F]+$/.test(tag)) return false
  if (tag.length === 6 || tag.length === 8) return true
  return (tag.length === 3 || tag.length === 4) && /\d/.test(tag)
}

/** 正文 #标签：前面必须是行首 / 空白；至少一个字母；不是纯数字；不是十六进制色值 */
function extractInlineTags(body: string): string[] {
  const out: string[] = []
  for (const m of body.matchAll(/(?<=^|\s)#([\p{L}\p{N}_\-/]+)/gu)) {
    const tag = m[1].replace(/\/+$/, '')
    if (!tag || !/\p{L}/u.test(tag) || /^\d+$/.test(tag) || isHexColor(tag)) continue
    if (!out.includes(tag)) out.push(tag)
  }
  return out
}

export function extractLinks(text: string): ParsedLink[] {
  const out: ParsedLink[] = []
  for (const m of text.matchAll(/(!?)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
    // 表格里转义的竖线 [[a\|b]]：目标会带着末尾反斜杠
    const raw = m[2].trim().replace(/\\$/, '').trim()
    const cut = raw.search(/[#^]/)
    const target = (cut < 0 ? raw : raw.slice(0, cut)).trim()
    if (!target) continue // [[#标题]] 指向本页
    const link: ParsedLink = { target, embed: m[1] === '!' }
    if (cut >= 0) {
      const rest = raw.slice(cut)
      if (rest[0] === '^') link.block = rest.slice(1)
      else if (rest[1] === '^') link.block = rest.slice(2)
      else link.anchor = rest.slice(1)
      if (link.block === '') delete link.block
      if (link.anchor === '') delete link.anchor
    }
    out.push(link)
  }
  return out
}

export function parseNote(text: string): ParsedNote {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  let summary = ''
  let frontTags: string[] = []
  let aliases: string[] = []
  if (fm) {
    const lines = fm[1].split('\n').map((l) => l.replace(/\r$/, ''))
    for (let i = 0; i < lines.length; i++) {
      const kv = /^(\w+)\s*:\s*(.*)$/.exec(lines[i].trim())
      if (!kv) continue
      const key = kv[1]
      let items: string[] | null = null
      if (key === 'tags' || key === 'aliases' || key === 'alias') {
        if (kv[2].trim()) items = splitInline(kv[2])
        else {
          // YAML 列表：后面连续的 `- x` 行
          items = []
          while (i + 1 < lines.length) {
            const li = /^\s*-\s+(.*)$/.exec(lines[i + 1])
            if (!li) break
            items.push(unquote(li[1]))
            i++
          }
        }
      }
      if (key === 'summary') summary = kv[2].trim()
      else if (key === 'tags') frontTags = (items || []).map((t) => t.replace(/^#/, '').trim()).filter(Boolean)
      else if (items) aliases = aliases.concat(items.filter(Boolean))
    }
  }
  const clean = stripCode(text)
  // 链接沿用旧行为：整篇扫（含 front-matter）；标签只扫正文，免得 front-matter 里的 # 注释误计
  const links = extractLinks(clean)
  const body = fm ? clean.slice(Math.min(fm[0].length, clean.length)) : clean
  const inlineTags = extractInlineTags(body)
  const tags = [...frontTags]
  for (const t of inlineTags) if (!tags.includes(t)) tags.push(t)
  return { summary, tags, frontTags, inlineTags, aliases, links }
}

function stem(p: string): string {
  const base = p.slice(p.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

/**
 * 把链接目标解析成库内相对路径；找不到返回 null。
 * 目标可写 `a`、`a.md`、`dir/a`、`图.png`；大小写先精确、后忽略。
 * 同名多篇：离 from 最近（共同目录前缀最长）优先，其次路径最短，再按字典序保证稳定。
 */
export function resolveLink(target: string, notes: readonly string[], from: string): string | null {
  const t = target.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!t) return null
  const hasDir = t.includes('/')
  const tNoMd = t.replace(/\.md$/i, '')
  const pick = (ci: boolean): string[] => {
    const norm = (s: string): string => (ci ? s.toLowerCase() : s)
    const want = norm(t)
    const wantNoMd = norm(tNoMd)
    return notes.filter((n) => {
      if (hasDir) {
        const full = norm(n)
        const fullNoMd = norm(n.replace(/\.md$/i, ''))
        return fullNoMd === wantNoMd || fullNoMd.endsWith('/' + wantNoMd) || full === want || full.endsWith('/' + want)
      }
      const base = norm(n.slice(n.lastIndexOf('/') + 1))
      return base === want || norm(stem(n)) === wantNoMd
    })
  }
  let cands = pick(false)
  if (!cands.length) cands = pick(true)
  if (!cands.length) return null
  const fromDirs = from.split('/').slice(0, -1)
  const common = (n: string): number => {
    const d = n.split('/').slice(0, -1)
    let k = 0
    while (k < d.length && k < fromDirs.length && d[k] === fromDirs[k]) k++
    return k
  }
  cands.sort((a, b) => common(b) - common(a) || a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  return cands[0]
}

export interface BacklinkHit {
  file: string
  line: number
  text: string
}

/**
 * 反链计算（纯函数）：与图谱 / 体检共用 stripCode + extractLinks，三处链接口径一致。
 * 代码块 / 行内代码里的链接不计，嵌入不计；每行最多记一次；自己不算。
 */
export function computeBacklinks(rels: Iterable<string>, read: (rel: string) => string | null, target: string): BacklinkHit[] {
  const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
  const bn = (p: string): string => base(p.replace(/\\/g, '/'))
  const t = bn(target)
  const dot = t.lastIndexOf('.')
  const stemT = dot > 0 ? t.slice(0, dot) : t
  const out: BacklinkHit[] = []
  for (const rel of rels) {
    const fb = base(rel)
    const fd = fb.lastIndexOf('.')
    if ((fd > 0 ? fb.slice(0, fd) : fb) === stemT) continue
    const text = read(rel)
    if (text === null) continue
    const orig = text.split('\n')
    const clean = stripCode(text).split('\n')
    for (let i = 0; i < clean.length; i++) {
      if (!clean[i].includes('[[')) continue
      const hit = extractLinks(clean[i]).some((l) => !l.embed && (bn(l.target) === stemT || l.target === stemT))
      if (hit) out.push({ file: rel, line: i + 1, text: orig[i].trim().slice(0, 160) })
    }
  }
  return out
}
