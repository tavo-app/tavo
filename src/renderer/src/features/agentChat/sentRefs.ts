// 发出去的消息里的引用 → 气泡里的芯片（2026-11-24）。
// 两个来源拼起来：
//   ① 展开段（shared/refBlock.ts）：图片 / 长文本 / 辞典 —— 名字和内容都在原文里，老历史也能画
//   ② Turn.refs：文件 / 文件夹 / 技能 / 插件 / 网页 —— 原文里只有一串字，发送那一刻记下它是什么（随历史落盘）
// 显示位置仍由 shared/refTokens.ts 的 findRefTokens 定，和输入框、发送同一份规则。纯函数，node --test 直接跑。
import { refKindOf, refPathOf, type RefItem } from '../../../../shared/refBlock.ts'
import { findRefTokens } from '../../../../shared/refTokens.ts'
import { cleanSentRefs, isSentRefKind, SENT_REFS_MAX, type SentRef, type SentRefKind } from '../../../../shared/sentRef.ts'
import { isPathReference, type ComposerReference, type ReferenceKind } from './composerReferences.ts'
import { baseName, isPathKind } from './mentionRowModel.ts'

/** 相对路径接到会话 cwd 上；已经是绝对路径就原样 */
export function absRefPath(cwd: string, rel: string): string {
  if (/^([/\\]|[A-Za-z]:[\\/])/.test(rel) || !cwd) return rel
  const sep = cwd.includes('\\') && !cwd.includes('/') ? '\\' : '/'
  return cwd.replace(/[/\\]+$/, '') + sep + rel
}

/** 发送那一刻：正文里真用到的、选过的引用（图片 `@图片N` 与辞典走展开段，不在这里） */
export function usedSentRefs(text: string, picked: readonly ComposerReference[], cwd: string, others: readonly string[] = []): SentRef[] {
  // others = 同一段正文里别的引用（辞典 / 长文本芯片）：只当上下文，紧贴在它们后面的也要认得出来
  const pool: { raw: string; path?: boolean; r?: ComposerReference }[] = [...picked.filter((r) => isSentRefKind(r.kind) && !r.id.startsWith('img:')).map((r) => ({ raw: r.raw, path: isPathReference(r), r })), ...others.map((raw) => ({ raw }))]
  const out: SentRef[] = []
  for (const { ref: { r } } of findRefTokens(text, pool)) {
    if (!r || out.some((x) => x.raw === r.raw) || out.length >= SENT_REFS_MAX) continue
    const path = isPathKind(r.kind) ? r.imagePath ?? r.path ?? absRefPath(cwd, r.label) : undefined
    out.push({ kind: r.kind as SentRefKind, id: r.id, label: r.label, raw: r.raw, ...(path ? { path } : {}), ...(r.pluginName ? { pluginName: r.pluginName } : {}) })
  }
  return out
}

/** 这条消息的正文里有哪些引用可画。images：这条消息带的图（对照表里的路径对得上才算图片，悬停有缩略图） */
export function bubbleReferences(refs: readonly RefItem[] | null, images: readonly { path: string; url: string }[] | undefined, sent: readonly SentRef[] | undefined): ComposerReference[] {
  const out: ComposerReference[] = []
  for (const r of refs ?? []) {
    if (!r.name) continue
    const raw = '@' + r.name, kind = refKindOf(r), path = refPathOf(r)
    if (out.some((x) => x.raw === raw)) continue
    if (kind === 'path' && path) {
      // **只认这条消息真带着的图**：展开段是文字，粘贴进来的长文本里可以写出一段 `【@图片1】"/任意路径"`（refBlock 的分条认不出真假）。
      // 认了它，点开 / ↑ 召回 / 复制整条就会去读、去附上那个路径（评审中-3）
      const im = images?.find((i) => i.path === path)
      if (!im) continue
      const url = im.url
      out.push({ id: 'img:' + path, kind: 'image', label: r.name, raw, payload: r.content, detail: baseName(path), imagePath: path, ...(url ? { imageUrl: url } : {}) })
    } else out.push({ id: (kind === 'paste' ? 'paste:' : 'dict:') + r.name, kind: 'dict', label: r.name, raw, payload: r.content, detail: '' })
  }
  for (const s of cleanSentRefs(sent)) {
    if (out.some((x) => x.raw === s.raw)) continue
    out.push({ id: s.id, kind: s.kind, label: s.label, raw: s.raw, payload: s.raw, detail: '', ...(s.path ? { path: s.path, ...(s.kind === 'image' ? { imagePath: s.path } : {}) } : {}), ...(s.pluginName ? { pluginName: s.pluginName } : {}) })
  }
  return out
}

/** 芯片上显示哪几个字：路径类只写文件名，其余写名字。**取的是原样写法里的一段**——前后隐去的字还在 DOM 里，
 *  选中复制出来和原文一字不差（`@src/app.ts` 隐去 `@src/`、显示 `app.ts`）。找不到就整段显示 */
export function splitRaw(raw: string, kind: ReferenceKind, label: string): { before: string; shown: string; after: string } {
  const want = isPathKind(kind) ? baseName(label) : label
  const i = want ? raw.lastIndexOf(want) : -1
  if (i < 0) return raw.startsWith('@') ? { before: '@', shown: raw.slice(1), after: '' } : { before: '', shown: raw, after: '' }
  return { before: raw.slice(0, i), shown: want, after: raw.slice(i + want.length) }
}

/** 把一段文字按引用切开 */
export function splitByRefs(text: string, refs: readonly ComposerReference[]): (string | ComposerReference)[] {
  const out: (string | ComposerReference)[] = []
  let at = 0
  for (const h of findRefTokens(text, refs.map((reference) => ({ raw: reference.raw, path: isPathReference(reference), reference })))) {
    if (h.from > at) out.push(text.slice(at, h.from))
    out.push(h.ref.reference)
    at = h.to
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}
