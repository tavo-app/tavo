// 规范文件（CLAUDE.md / AGENTS.md）按「条目」读写：拆开、比出这次改了哪几条、落到同级的另一份、反做。纯函数，不碰盘。
//
// 条目 = 一个标题 / 一个顶层列表项（连同缩进的续行与子项）/ 一段 / 一张表 / 一块代码。拆开再拼回去必须逐字相同。
// 自动写的段落（`<!-- x:begin -->…<!-- x:end -->`、`<claude-mem-context>…`）整段不透明：不比、不搬、不改；
// 只有「另一份里是不是已经写着」会往标记段落里看一眼（`inMarked`），否则手写在标记之间的规范会被再添一遍。
// 换行统一按 \n 处理，写回时用目标文件自己的换行（`withEol`）。

export type EntryKind = 'heading' | 'item' | 'block' | 'auto' | 'blank'
export interface Entry {
  kind: EntryKind
  /** 正文（不含后面的空行） */
  text: string
  /** 正文后面跟着几个空行 */
  gap: number
  /** 标题级别；不是标题 = 0 */
  level: number
}

/** 一处改动。`before` = 它前面那几条（由近到远，同一节内），用来在另一份里找位置；`headings` = 所在的各级标题（由近到远） */
export interface Change {
  type: 'add' | 'modify' | 'delete'
  kind: EntryKind
  from?: string
  to?: string
  before: string[]
  headings: string[]
  /** 新增条目与前一条之间原来空几行 */
  gapBefore: number
}

export const MAX_BYTES = 512 * 1024
export const MAX_ENTRIES = 3000

const HEADING = /^(#{1,6})\s+\S/
const ITEM = /^(?:[-*+]|\d{1,3}[.)])\s+\S/
const FENCE = /^\s*(```+|~~~+)/
const AUTO_OPEN = /^\s*<!--\s*([\w:.-]+):(?:begin|start)\b[^>]*-->/i
const TAG_OPEN = /^\s*<(claude-mem-context)>/i

export const toLf = (s: string): string => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
/** 按 `like` 的换行与 BOM 写回 */
export function withEol(s: string, like: string): string {
  const body = /\r\n/.test(like) ? s.replace(/\n/g, '\r\n') : s
  return like.startsWith('\uFEFF') ? '\uFEFF' + body : body
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 拆成条目。`join(parse(s)) === s`（s 已是 \n 换行） */
export function parse(source: string): Entry[] {
  if (source === '') return []
  const lines = source.split('\n')
  // 末尾那个换行拆出来的空串不是一行
  const endsWithNewline = lines[lines.length - 1] === ''
  if (endsWithNewline) lines.pop()
  const out: Entry[] = []
  let i = 0
  const blankAt = (n: number): boolean => n < lines.length && lines[n].trim() === ''
  const push = (kind: EntryKind, from: number, to: number, level = 0): void => {
    let gap = 0
    while (blankAt(to + gap) && lines[to + gap] === '') gap++
    out.push({ kind, text: lines.slice(from, to).join('\n'), gap, level })
    i = to + gap
  }
  /** 从 n 开始的代码块到哪一行结束（不含） */
  const fenceEnd = (n: number): number => {
    const mark = FENCE.exec(lines[n])![1]
    for (let k = n + 1; k < lines.length; k++) if (new RegExp(`^\\s*${escape(mark[0])}{${mark.length},}\\s*$`).test(lines[k])) return k + 1
    return lines.length
  }
  const autoEnd = (n: number): number | null => {
    const m = AUTO_OPEN.exec(lines[n])
    const close = m ? new RegExp(`<!--\\s*${escape(m[1])}:end\\b`, 'i') : TAG_OPEN.test(lines[n]) ? /<\/claude-mem-context>/i : null
    if (!close) return null
    for (let k = n; k < lines.length; k++) if (close.test(lines[k])) return k + 1
    return null // 没有收尾：当普通内容，别把后面整份都吞掉
  }
  while (i < lines.length) {
    if (blankAt(i)) {
      let k = i + 1
      while (blankAt(k)) k++
      out.push({ kind: 'blank', text: lines.slice(i, k).join('\n'), gap: 0, level: 0 })
      i = k
      continue
    }
    const auto = autoEnd(i)
    if (auto !== null) { push('auto', i, auto); continue }
    const h = HEADING.exec(lines[i])
    if (h) { push('heading', i, i + 1, h[1].length); continue }
    if (FENCE.test(lines[i])) { push('block', i, fenceEnd(i)); continue }
    const item = ITEM.test(lines[i])
    let k = i + 1
    while (k < lines.length) {
      if (FENCE.test(lines[k]) && (!item || /^\s/.test(lines[k]))) { k = fenceEnd(k); continue }
      if (blankAt(k)) {
        // 列表项：空行后面还是缩进的，属于同一项
        let n = k
        while (blankAt(n)) n++
        if (item && n < lines.length && /^(?: {2,}|\t)/.test(lines[n])) { k = n + 1; continue }
        break
      }
      if (ITEM.test(lines[k]) || HEADING.test(lines[k]) || autoEnd(k) !== null) break
      k++
    }
    push(item ? 'item' : 'block', i, k)
  }
  if (!endsWithNewline && out.length) out[out.length - 1] = { ...out[out.length - 1], gap: -1 }
  return out
}

/** gap = -1 只出现在最后一条：原文件末尾没有换行 */
export function join(entries: readonly Entry[]): string {
  let s = ''
  entries.forEach((e, n) => {
    const last = n === entries.length - 1
    s += e.text + (e.gap < 0 ? (last ? '' : '\n') : '\n' + '\n'.repeat(e.gap))
  })
  return s
}

/** 比较用：行尾空白不算，有序列表的序号不算 */
export const keyOf = (text: string): string => text.split('\n').map((l) => l.trimEnd()).join('\n').replace(/^\d{1,3}[.)]\s+/, '1. ').trim()
const shareable = (e: Entry): boolean => e.kind !== 'auto' && e.kind !== 'blank'

/** 只有自动写的内容（或空的）：没有一条用户自己的规范。孤零零一个标题也不算规范 */
export function onlyAutoContent(source: string): boolean {
  return parse(toLf(source)).every((e) => !shareable(e) || e.kind === 'heading')
}

/** 只对一家成立：提到 Claude / Codex、它们的目录或规范文件名 */
export const familyOnly = (text: string): boolean => /claude|codex|anthropic|openai|agents\.md/i.test(text)

/** CLAUDE.md 用 `@AGENTS.md` 引用了另一份：Claude 本来就读得到，再搬就重复了 */
export const importsSibling = (source: string): boolean => /^\s*@(?:\.\/)?AGENTS\.md\s*$/im.test(source)

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>()
  const t = s.replace(/\s+/g, '')
  for (let i = 0; i + 1 < t.length; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1) }
  return m
}
/** 0–1：两条有多像（字对重合度） */
export function similarity(a: string, b: string): number {
  if (keyOf(a) === keyOf(b)) return 1
  const x = bigrams(a), y = bigrams(b)
  let hit = 0, total = 0
  for (const n of x.values()) total += n
  for (const n of y.values()) total += n
  for (const [g, n] of x) hit += Math.min(n, y.get(g) ?? 0)
  return total ? (2 * hit) / total : 0
}
/** 一删一增，像到这个程度才算「改了这一条」 */
const MODIFIED_AT = 0.45
/** 另一份里已经有一条几乎一样的，不再添 */
const DUPLICATE_AT = 0.85

function headingsBefore(list: readonly Entry[], at: number): string[] {
  const out: string[] = []
  let level = list[at]?.kind === 'heading' ? list[at].level : 7
  for (let i = at - 1; i >= 0; i--) if (list[i].kind === 'heading' && list[i].level < level) { out.push(list[i].text); level = list[i].level }
  return out
}

/** 这次改了哪几条（before → after）。太大就不比，回空 */
export function diffEntries(before: string, after: string): Change[] {
  const a = parse(toLf(before)).filter(shareable), full = parse(toLf(after)), b = full.filter(shareable)
  if (a.length > MAX_ENTRIES || b.length > MAX_ENTRIES) return []
  const ka = a.map((e) => keyOf(e.text)), kb = b.map((e) => keyOf(e.text))
  // 头尾相同的先去掉，中间再求最长公共子序列：平时只改一两条，中间很短
  let head = 0
  while (head < a.length && head < b.length && ka[head] === kb[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && ka[a.length - 1 - tail] === kb[b.length - 1 - tail]) tail++
  const n = a.length - head - tail, m = b.length - head - tail
  if (n * m > 4_000_000) return []
  const w = m + 1
  const t = new Uint16Array((n + 1) * w)
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = ka[head + i] === kb[head + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
  const changes: Change[] = []
  const place = (j: number): Pick<Change, 'before' | 'headings' | 'gapBefore'> => {
    const prev: string[] = []
    for (let k = j - 1; k >= 0 && prev.length < 40; k--) { prev.push(b[k].text); if (b[k].kind === 'heading') break }
    return { before: prev, headings: headingsBefore(b, j), gapBefore: Math.max(0, b[j - 1]?.gap ?? 1) }
  }
  let i = 0, j = 0
  while (i < n || j < m) {
    const gone: number[] = [], born: number[] = []
    while (i < n || j < m) {
      if (i < n && j < m && ka[head + i] === kb[head + j]) break
      if (j >= m || (i < n && t[(i + 1) * w + j] >= t[i * w + j + 1])) gone.push(head + i++)
      else born.push(head + j++)
    }
    const used = new Set<number>()
    for (const x of born) {
      let best = -1, score = MODIFIED_AT
      for (const y of gone) {
        if (used.has(y) || a[y].kind !== b[x].kind || a[y].level !== b[x].level) continue
        const s = similarity(a[y].text, b[x].text)
        if (s >= score) { score = s; best = y }
      }
      if (best >= 0) { used.add(best); changes.push({ type: 'modify', kind: b[x].kind, from: a[best].text, to: b[x].text, ...place(x) }) }
      else changes.push({ type: 'add', kind: b[x].kind, to: b[x].text, ...place(x) })
    }
    for (const y of gone) if (!used.has(y)) changes.push({ type: 'delete', kind: a[y].kind, from: a[y].text, before: y > 0 ? [a[y - 1].text] : [], headings: headingsBefore(a, y), gapBefore: Math.max(0, a[y - 1]?.gap ?? 0) })
    while (i < n && j < m && ka[head + i] === kb[head + j]) { i++; j++ }
  }
  // 挪了位置（一删一增、一字不差）不算改动
  const moved = new Set<Change>()
  for (const d of changes) if (d.type === 'delete') {
    const same = changes.find((c) => c.type === 'add' && !moved.has(c) && keyOf(c.to!) === keyOf(d.from!))
    if (same) { moved.add(d); moved.add(same) }
  }
  return changes.filter((c) => !moved.has(c))
}

/** 这处改动只跟一家有关（看条目本身，也看它所在的标题） */
export const changeFamilyOnly = (c: Change): boolean => [c.from, c.to, ...c.headings].some((s) => !!s && familyOnly(s))

const indexOfKey = (list: readonly Entry[], text: string, from = 0): number => {
  const k = keyOf(text)
  for (let i = from; i < list.length; i++) if (shareable(list[i]) && keyOf(list[i].text) === k) return i
  return -1
}
/** 标记段落里写着的条目，只用来认「已经有了」。claude-mem 的记录不是规范，不看 */
const inMarked = (list: readonly Entry[]): Entry[] => list.flatMap((e) => {
  if (e.kind !== 'auto' || !AUTO_OPEN.test(e.text)) return []
  const inner = parse(e.text.split('\n').slice(1, -1).join('\n'))
  return [...inner.filter(shareable), ...inMarked(inner)]
})
const written = (list: readonly Entry[], text: string): boolean => list.some((e) => shareable(e) && similarity(e.text, text) >= DUPLICATE_AT)
export const hasEntry = (source: string, text: string): boolean => {
  const list = parse(toLf(source))
  return indexOfKey(list, text) >= 0 || indexOfKey(inMarked(list), text) >= 0
}

/** 在 list 里插一条，尽量保持原来的疏密 */
function insertAfter(list: Entry[], at: number, e: Entry, gapBefore: number): void {
  if (at < 0) { list.unshift({ ...e, gap: list.length ? Math.max(1, e.gap) : 0 }); return }
  const prev = list[at]
  const last = at === list.length - 1
  const own = last ? 0 : Math.max(0, prev.gap)
  // 前后都是列表项就挨着写；别的至少空一行，免得并成同一段
  const between = prev.kind === 'item' && e.kind === 'item' ? Math.min(1, gapBefore) : Math.max(1, gapBefore)
  list[at] = { ...prev, gap: between }
  const nextItem = e.kind === 'item' && list[at + 1]?.kind === 'item'
  list.splice(at + 1, 0, { ...e, gap: last ? 0 : nextItem ? (prev.kind === 'item' ? own : 0) : Math.max(own, 1) })
}

function place(list: Entry[], c: Change): void {
  const e: Entry = { kind: c.kind, text: c.to!, gap: 0, level: c.kind === 'heading' ? (HEADING.exec(c.to!)?.[1].length ?? 1) : 0 }
  const section = c.kind === 'heading' ? undefined : c.headings[0]
  const lastOwn = (): number => { for (let i = list.length - 1; i >= 0; i--) if (shareable(list[i])) return i; return list.length - 1 }
  if (section === undefined) {
    for (const p of c.before) { const at = indexOfKey(list, p); if (at >= 0) { insertAfter(list, at, e, c.gapBefore); return } }
    insertAfter(list, lastOwn(), e, c.gapBefore)
    return
  }
  let head = indexOfKey(list, section)
  if (head < 0) {
    // 那一节另一份没有：连标题一起补在最后（只补最近的一级）
    insertAfter(list, lastOwn(), { kind: 'heading', text: section, gap: 0, level: HEADING.exec(section)?.[1].length ?? 1 }, 1)
    head = indexOfKey(list, section)
    insertAfter(list, head, e, 1)
    return
  }
  let end = head + 1
  while (end < list.length && list[end].kind !== 'heading') end++
  for (const p of c.before) { const at = indexOfKey(list, p, head); if (at >= head && at < end) { insertAfter(list, at, e, c.gapBefore); return } }
  let at = head
  for (let i = head + 1; i < end; i++) if (shareable(list[i])) at = i
  insertAfter(list, at, e, c.gapBefore)
}

function removeAt(list: Entry[], at: number): void {
  const e = list[at]
  if (at > 0 && list[at - 1].gap >= 0) list[at - 1] = { ...list[at - 1], gap: at === list.length - 1 ? Math.max(0, Math.min(list[at - 1].gap, e.gap)) : Math.max(list[at - 1].gap, e.gap) }
  list.splice(at, 1)
}

export interface Applied { text: string; done: Change[]; /** 另一份里找不到对应的那条：早就不同，或被改过 */ missed: Change[] }

/** 把改动落到另一份。找不到对应条目的不动、放进 missed；已经一样的不算 done 也不算 missed */
export function applyChanges(target: string, changes: readonly Change[]): Applied {
  const lf = toLf(target)
  const list = parse(lf), marked = inMarked(list)
  const done: Change[] = [], missed: Change[] = []
  for (const c of changes) {
    if (c.type === 'add') {
      if (written(list, c.to!) || written(marked, c.to!)) continue
      place(list, c)
      done.push(c)
      continue
    }
    const at = indexOfKey(list, c.from!)
    if (c.type === 'delete') { if (at >= 0) { removeAt(list, at); done.push(c) } continue }
    if (at < 0) { if (indexOfKey(list, c.to!) < 0 && indexOfKey(marked, c.to!) < 0) missed.push(c); continue }
    // 序号跟目标自己的走
    const own = /^\d{1,3}[.)]\s+/.exec(list[at].text)?.[0]
    list[at] = { ...list[at], text: own ? c.to!.replace(/^\d{1,3}[.)]\s+/, own) : c.to! }
    done.push(c)
  }
  if (!done.length) return { text: target, done, missed }
  let text = join(list)
  if (!text.endsWith('\n')) text += '\n'
  return { text: withEol(text, target), done, missed }
}

/** 反做：新增 → 删、删除 → 加回、修改 → 改回 */
export const invert = (changes: readonly Change[]): Change[] => [...changes].reverse().map((c) =>
  c.type === 'add' ? { ...c, type: 'delete', from: c.to, to: undefined }
    : c.type === 'delete' ? { ...c, type: 'add', to: c.from, from: undefined }
      : { ...c, from: c.to, to: c.from })

/** 点名 Claude / Codex 才算「只对一家」；只是引用了放在它们目录里的文件（`~/.claude/playbook/…`）别家照样读得到，不算 */
const namesFamily = (text: string): boolean => familyOnly(text.replace(/[^\s`"'（）()]*[\\/]?\.(?:claude|codex)[\\/][^\s`"'（）()，。；]*/gi, ''))

/** 能给别家看的部分：去掉自动段落、只对一家成立的条目（连同它名下的整节）、没有内容的标题 */
export const sharedText = (source: string): string => without(source, namesFamily)
/** 要写进同级另一份的部分：和平时搬运同一个判据（提到它们的目录也不搬）；`other` 的标记段落里已经写着的不再带 */
export const siblingText = (source: string, other = ''): string => without(source, familyOnly, inMarked(parse(toLf(other))))

function without(source: string, family: (text: string) => boolean, have: readonly Entry[] = []): string {
  const list = parse(toLf(source))
  const kept: Entry[] = []
  list.forEach((e, i) => {
    if (!shareable(e) || family(e.text) || headingsBefore(list, i).some(family)) return
    if (e.kind !== 'heading' && written(have, e.text)) return
    kept.push(e.gap < 0 ? { ...e, gap: 0 } : e)
  })
  const out = kept.filter((e, i) => {
    if (e.kind !== 'heading') return true
    for (let k = i + 1; k < kept.length; k++) {
      if (kept[k].kind !== 'heading') return true
      if (kept[k].level <= e.level) return false
    }
    return false
  })
  return join(out.map((e, i) => (e.gap === 0 && out[i + 1]?.kind === 'heading' ? { ...e, gap: 1 } : e))).trim()
}
