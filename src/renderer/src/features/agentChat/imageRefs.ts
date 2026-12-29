// src/renderer/src/features/agentChat/imageRefs.ts
// 输入框里图片的 `@图片N` 引用（2026-10-28）：图片进输入框时在光标处插一个 `@图片N`，用户的话里就有了「哪句话指哪张图」；
// 发送时由 chips.ts 的 expandChips 在消息末尾附一张对照表（`【@图片1】"路径"`），正文原样不动。
// 序号只在这一条草稿里有意义：分配后固定（删掉前一张不重排，否则正文里已有的引用会对错图），新图取最小的空号——
// 「空」还要求正文里没写着这个号：召回 / 粘贴来的旧 `@图片1` 没有图与之对应，新图若拿了 1 号，那句旧话就悄悄指到新图上了（2026-11-24）。
// 纯函数，node --test 直接跑。
import { leadingCommand, quotePath } from '../../../../shared/attachments.ts'
import { findRefTokens, imageRefNames } from '../../../../shared/refTokens.ts'
import type { DictChip } from './chips.ts'

/** 附件 id → 序号（从 1 起）。只记图片 */
export type ImageRefMap = Readonly<Record<string, number>>

export const NO_IMAGE_REFS: ImageRefMap = Object.freeze({})

const NO_RESERVED: ReadonlySet<number> = new Set()

/** 最小的还没被占的序号；reserved = 正文里写着但没有图的序号，也要避开 */
export function nextRefNumber(map: ImageRefMap, reserved: ReadonlySet<number> = NO_RESERVED): number {
  const used = new Set(Object.values(map))
  let n = 1
  while (used.has(n) || reserved.has(n)) n++
  return n
}

/** 给新加的图片依次分配序号；已经有的不动。返回新表与这次新分配的 { id, n } */
export function assignRefs(map: ImageRefMap, ids: readonly string[], reserved: ReadonlySet<number> = NO_RESERVED): { map: ImageRefMap; fresh: { id: string; n: number }[] } {
  let cur: Record<string, number> = { ...map }
  const fresh: { id: string; n: number }[] = []
  for (const id of ids) {
    if (cur[id] !== undefined) continue
    const n = nextRefNumber(cur, reserved)
    cur = { ...cur, [id]: n }
    fresh.push({ id, n })
  }
  return { map: cur, fresh }
}

/** 只留还在输入框里的图片（附件被清空 / 发送后）的序号 */
export function pruneRefs(map: ImageRefMap, liveIds: readonly string[]): ImageRefMap {
  const live = new Set(liveIds)
  const keys = Object.keys(map)
  if (keys.every((k) => live.has(k))) return map
  return Object.fromEntries(keys.filter((k) => live.has(k)).map((k) => [k, map[k]]))
}

export interface RefItem { id: string; kind: string; path: string; name: string; thumb?: string; origin?: string }
export interface ImageRef { id: string; n: number; label: string; path: string; name: string; thumb?: string }

/** 输入框里现有图片的引用清单（按序号排）。label 是界面语言的名字（`图片1` / `Image 1`） */
export function imageRefsOf(items: readonly RefItem[], map: ImageRefMap, label: (n: number) => string): ImageRef[] {
  return items
    .filter((a) => a.kind === 'image' && map[a.id] !== undefined)
    .map((a) => ({ id: a.id, n: map[a.id], label: label(map[a.id]), path: a.path, name: a.name, ...(a.thumb ? { thumb: a.thumb } : {}) }))
    .sort((x, y) => x.n - y.n)
}

/** 发送时的对照表条目：只给 expandChips 当 refOnly（被 @ 到才定义、不进兜底）。内容就是带引号的路径——和消息开头那串路径同一个写法 */
export function refChips(refs: readonly ImageRef[]): DictChip[] {
  return refs.map((r) => ({ id: `img:${r.id}`, label: r.label, text: quotePath(r.path), aliases: imageRefNames(r.n).filter((x) => x !== r.label) }))
}

/** 删掉一张图：把正文里它的 `@图片N` 也删掉（连着后面一个空格；前面紧贴的空格留给上下文）。边界同 shared/refTokens.ts（`@图片1` 不会削到 `@图片12`） */
export function stripRef(text: string, label: string | readonly string[]): string {
  const refs = (typeof label === 'string' ? [label] : label).map((l) => ({ raw: '@' + l }))
  let out = '', at = 0
  for (const h of findRefTokens(text, refs)) {
    out += text.slice(at, h.from)
    at = text[h.to] === ' ' ? h.to + 1 : h.to
  }
  return out + text.slice(at)
}

/** 开头自动插进去的 `@图片N` 会把后面的 `/命令` 挤到第二位——原生 skill 命令要求整条消息以 `/` 开头（shared/attachments.ts 的 leadingCommand），
 *  命令就失效了（拖图再打 /pingprobe 那种）。发送时把「开头的若干个图片引用 + 紧跟的 /命令」换成「/命令 + 那些引用」：命令回到最前面，引用还在正文里。
 *  只认开头的、确实是现有图片的引用；中间的 `/` 不是命令，不碰。`known`：对方报的命令名，见 shared/attachments.ts 的 leadingCommand */
export function hoistCommand(text: string, labels: readonly string[], known: readonly string[] = []): string {
  let i = 0
  const refs: string[] = []
  for (;;) {
    const hit = labels.find((l) => text.startsWith('@' + l, i) && /\s/.test(text[i + 1 + l.length] ?? ''))
    if (!hit) break
    refs.push('@' + hit)
    i += 1 + hit.length
    while (i < text.length && /\s/.test(text[i])) i++
  }
  if (!refs.length) return text
  const cmd = leadingCommand(text.slice(i), known)
  if (!cmd) return text
  return `${cmd} ${refs.join(' ')}${text.slice(i + cmd.length)}`
}
