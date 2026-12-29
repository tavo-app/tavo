// 复制带芯片的内容时带上源数据（2026-11-24）：从输入框 / 气泡复制，粘到另一个对话，图片、文件、长文本、辞典一起过去。
//
// 剪贴板里放什么：纯文本（贴到微信 / 备忘录和以前一样）+ 一个**随机编号**（自定义类型 CHIP_MIME）。
// 源数据（路径、长文本全文）按编号留在本窗口内存里，**不写进剪贴板**——别的程序、网页读不到，也伪造不了编号让我们去附上某个文件。
// 只在本次运行内有效：重启 / 重载后按编号找不到，粘贴处明说「源内容已经不在」（不悄悄变成纯文字）。
// 路径最终能不能附上由主进程 attachments:adopt 判（只搬本应用登记过的附件，其余照样过 stage 的凭证闸）。
//
// 本文件只有登记与换算，不碰 React；DOM 只在 copyWithSources / 选区两处。换算部分 node --test 直接跑。
import type { ComposerReference } from './composerReferences.ts'
import type { DictChip } from './chips.ts'
import { absRefPath } from './sentRefs.ts'
import { baseName, isPathKind } from './mentionRowModel.ts'
import { findRefTokens } from '../../../../shared/refTokens.ts'
import type { SentFile } from '../../../../shared/attachments.ts'

export const CHIP_MIME = 'application/x-eas-chips'

export interface MediaSource { t: 'image' | 'file'; raw?: string; path: string; name: string; srcPath?: string }
/** 一条源数据。raw = 正文里的写法（没有 = 没在正文里点名的附件） */
export type ChipSource =
  | MediaSource
  | { t: 'chip'; raw: string; chip: DictChip }
  | { t: 'ref'; raw: string; ref: ComposerReference; cwd: string }

/** order：正文里第 i 枚引用（按出现顺序）是 sources 里的第几条；-1 = 认不准是哪一条。
 *  不给 = 同一个写法只有一条来源（输入框里必然如此）。跨两条气泡复制时，两边都叫 `@图片1` 却是两张图，只能按出现次序认 */
export interface ChipPayload { text: string; sources: ChipSource[]; order?: number[] }

const MAX_KEPT = 20
const kept = new Map<string, ChipPayload>()

/** 登记一份，返回编号；只留最近的几份 */
export function keepPayload(p: ChipPayload): string {
  const id = crypto.randomUUID()
  kept.set(id, p)
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value as string)
  return id
}

const norm = (s: string): string => s.replace(/\r\n?/g, '\n')

/** 粘贴时按编号取回。none = 不是我们复制的；gone = 是，但源数据已经不在（重启 / 重载过、或留得太久被挤掉） */
export function readPayload(id: string, plain: string): { k: 'none' } | { k: 'gone' } | { k: 'ok'; payload: ChipPayload } {
  if (!id) return { k: 'none' }
  const p = kept.get(id)
  if (!p) return { k: 'gone' }
  // 纯文本对不上：剪贴板被别的程序改写过，编号是旧的，按普通文字贴
  return norm(p.text) === norm(plain) ? { k: 'ok', payload: p } : { k: 'none' }
}

/** 一枚芯片 → 它的源数据。对话 / 角色芯片以文字为载体，不需要 */
export function sourceOf(r: ComposerReference, cwd: string): ChipSource | null {
  if (r.kind === 'chat' || r.kind === 'role') return null
  if (r.id.startsWith('img:')) return r.imagePath ? { t: 'image', raw: r.raw, path: r.imagePath, name: baseName(r.imagePath) } : null
  if (r.kind === 'dict') return { t: 'chip', raw: r.raw, chip: { id: r.id, label: r.label, text: r.payload } }
  const path = isPathKind(r.kind) ? r.path ?? r.imagePath ?? absRefPath(cwd, r.label) : undefined
  return { t: 'ref', raw: r.raw, ref: { ...r, imageUrl: undefined, ...(path ? { path } : {}) }, cwd }
}

/** 复制的这段文字里真出现的那些（同一个写法只留一条） */
export function sourcesIn(text: string, refs: readonly ComposerReference[], cwd: string): ChipSource[] {
  const out: ChipSource[] = []
  const pool = refs.map((ref) => ({ raw: ref.raw, path: isPathKind(ref.kind) && !ref.id.startsWith('img:'), ref }))
  for (const h of findRefTokens(text, pool)) {
    if (out.some((s) => s.raw === h.ref.raw)) continue
    const s = sourceOf(h.ref.ref, cwd)
    if (s) out.push(s)
  }
  return out
}

/** 整条消息：点了名的引用 + 没点名的附件 */
export function messageSources(text: string, refs: readonly ComposerReference[], images: readonly { path: string }[] | undefined, files: readonly SentFile[] | undefined, cwd: string): ChipSource[] {
  const out = sourcesIn(text, refs, cwd)
  const has = (path: string): boolean => out.some((s) => (s.t === 'image' || s.t === 'file') && s.path === path)
  for (const im of images ?? []) if (im.path && !has(im.path)) out.push({ t: 'image', path: im.path, name: baseName(im.path) })
  for (const f of files ?? []) if (f.path && !has(f.path)) out.push({ t: f.kind === 'image' ? 'image' : 'file', path: f.path, name: f.name, ...(f.srcPath ? { srcPath: f.srcPath } : {}) })
  return out
}

/** 气泡选区：chips 是选区里完整选中的芯片，按文档顺序。第 k 次出现的同名引用 = 第 k 枚同名芯片；
 *  数目对不上又不是同一个来源的，标 -1（粘贴时去掉 @，不猜） */
export function payloadOfChips(text: string, chips: readonly ComposerReference[], cwd: string): ChipPayload {
  const sources: ChipSource[] = []
  const keys = new Map<string, number>()
  const byRaw = new Map<string, number[]>()
  for (const ref of chips) {
    const src = sourceOf(ref, cwd)
    if (!src) continue
    const key = JSON.stringify(src)
    if (!keys.has(key)) { keys.set(key, sources.length); sources.push(src) }
    byRaw.set(ref.raw, [...(byRaw.get(ref.raw) ?? []), keys.get(key)!])
  }
  const hits = findRefTokens(text, rawsOf(sources))
  const seen = new Map<string, number>()
  const count = (raw: string): number => hits.filter((h) => h.ref.raw === raw).length
  const order = hits.map(({ ref: { raw } }) => {
    const list = byRaw.get(raw) ?? [], k = seen.get(raw) ?? 0
    seen.set(raw, k + 1)
    if (new Set(list).size === 1) return list[0]
    return list.length === count(raw) ? list[k] : -1
  })
  return { text, sources, order }
}

/** 一份来源里出现过的写法（去重），给 findRefTokens 用；粘贴时用的是同一份，顺序才对得上 */
export function rawsOf(sources: readonly ChipSource[]): { raw: string; path?: boolean }[] {
  const out = new Map<string, boolean>()
  for (const s of sources) if (s.raw) out.set(s.raw, s.t === 'ref' && isPathKind(s.ref.kind))
  return [...out].map(([raw, path]) => ({ raw, path }))
}

// ── DOM ─────────────────────────────────────────────────────────────────────
const bySpan = new WeakMap<Element, ComposerReference>()
/** 气泡里的芯片元素 → 它是哪条引用（复制选区时按元素找回） */
export function registerChipSource(el: Element | null, r: ComposerReference): void { if (el) bySpan.set(el, r) }

/** 选区里**完整选中**的气泡芯片，按文档顺序（只选中半枚的不算：它的写法不完整，正文里也认不出来） */
export function selectedRefs(root: Element, sel: Selection): ComposerReference[] {
  const out: ComposerReference[] = []
  if (!sel.rangeCount) return out
  const range = sel.getRangeAt(0)
  for (const el of root.querySelectorAll('.ac-user-ref')) {
    const r = bySpan.get(el)
    if (!r || !range.intersectsNode(el)) continue
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const first = walk.nextNode() as Text | null
    let last = first
    for (let n = walk.nextNode(); n; n = walk.nextNode()) last = n as Text
    if (!first || !last) continue
    const own = document.createRange()
    own.setStart(first, 0)
    own.setEnd(last, last.length)
    if (range.compareBoundaryPoints(Range.START_TO_START, own) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, own) >= 0) out.push(r)
  }
  return out
}

/** 写进一个复制 / 剪切事件：纯文本 + 编号 */
export function writeToEvent(data: DataTransfer, payload: ChipPayload): void {
  data.setData('text/plain', payload.text)
  data.setData(CHIP_MIME, keepPayload(payload))
}

/** 按钮 / 菜单里的「复制」。异步剪贴板接口放不进 paste 事件读得到的自定义类型，所以走一次真正的 copy 事件；
 *  没有源数据、或事件没触发时退回纯文本。回报真的写进去没有：纯文本那条路会被拒（权限、文档没焦点），
 *  调用处只在 true 时显示「已复制」（2026-12-22 之前不管成败都显示） */
export function copyWithSources(payload: ChipPayload): Promise<boolean> {
  const { text } = payload
  const plain = (): Promise<boolean> => navigator.clipboard.writeText(text).then(() => true, () => false)
  if (!payload.sources.length) return plain()
  let done = false
  const onCopy = (e: ClipboardEvent): void => {
    if (!e.clipboardData) return
    writeToEvent(e.clipboardData, payload)
    e.preventDefault()
    e.stopImmediatePropagation()
    done = true
  }
  // 没有选区时 Chromium 默认认为「没东西可复制」：beforecopy 里 preventDefault = 我来给
  const before = (e: Event): void => e.preventDefault()
  document.addEventListener('beforecopy', before, true)
  document.addEventListener('copy', onCopy, true)
  try { document.execCommand('copy') } catch { /* 落到下面的纯文本 */ }
  document.removeEventListener('beforecopy', before, true)
  document.removeEventListener('copy', onCopy, true)
  return done ? Promise.resolve(true) : plain()
}
