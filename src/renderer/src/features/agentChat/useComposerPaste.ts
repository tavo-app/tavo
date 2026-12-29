// 输入框的粘贴（对话态 ChatToolbar 与空态 AgentChatView 共用，2026-11-24；原来两边各写一份）：
//   文件 → 附件；我们自己复制出来的带芯片内容 → 还原芯片并把附件搬过来（chipClipboard / chipPaste）；长文本 → 折成芯片；其余走默认行为。
// 文字与芯片 / 序号必须同一批更新：输入框是受控的，分开更新会让它拿旧文本把刚插的内容冲掉（composerCaret.ts）。
import { useRef, type Dispatch, type SetStateAction } from 'react'
import { useT } from '../../i18n.ts'
import { ATTACH_LIMITS } from '../../../../shared/attachments.ts'
import { addChip, type DictChip } from './chips.ts'
import { CHIP_MIME, readPayload, type ChipPayload } from './chipClipboard.ts'
import { dropFailedRefs, insertPlanned, neutralizeImageRefs, planPaste, type PastePlan } from './chipPaste.ts'
import { commitComposerInsert } from './composerCaret'
import type { ComposerInputElement } from './ComposerInput'
import { PICKED_MAX } from './composerReferences'
import { insertRef, pasteChip, shouldChipPaste } from './pasteText'
import type { PickedReferences } from './SlashPicker'
import type { Attachments } from './useAttachments'
import type { ImageRefs } from './useImageRefs'

export interface ComposerPasteDeps {
  editor: () => ComposerInputElement | null
  setText: Dispatch<SetStateAction<string>>
  chips: readonly DictChip[]
  setChips: Dispatch<SetStateAction<DictChip[]>>
  attachments: Attachments
  imageRefs: ImageRefs
  picked: PickedReferences
  cwd: string
  /** 启动中：文件不收 */
  blocked?: boolean
  /** 程序把字放进来了（光标在 caret）：@ 菜单别当成用户在找东西 */
  onPlaced?: (text: string, caret: number) => void
}

export interface ComposerPaste {
  onPaste: (event: ClipboardEvent) => void
  /** 把一份带源数据的内容放进输入框（替换 start..end）。返回落成了什么；done = 附件搬完（搬过来的附件 id）。
   *  cancel：不要了——在搬的搬完就收走、不碰正文 */
  put: (payload: ChipPayload, start: number, end: number, opts?: { focus?: boolean }) => { plan: PastePlan; done: Promise<string[]>; cancel: () => void }
}

export function useComposerPaste(deps: ComposerPasteDeps): ComposerPaste {
  const tr = useT()
  const ref = useRef(deps)
  ref.current = deps
  /** 正在搬的附件数：连着快速粘两次，第二次的名额要把它们算进去 */
  const inFlight = useRef(0)

  const put: ComposerPaste['put'] = (payload, start, end, opts = {}) => {
    const d = ref.current
    const el = d.editor()
    const value = el?.value ?? ''
    const plan = planPaste(payload, {
      cwd: d.cwd, items: d.attachments.items, map: d.imageRefs.map, chips: d.chips,
      room: ATTACH_LIMITS.maxFiles - d.attachments.items.length - inFlight.current,
      // 正文里已经写着的旧序号也避开；要被替换掉的选区不算
      reserve: (n) => d.imageRefs.reserve(n, value.slice(0, start) + '\n' + value.slice(end)),
      nameOf: d.imageRefs.nameOf, newId: () => crypto.randomUUID().slice(0, 8)
    })
    if (plan.chips.length) d.setChips((cur) => plan.chips.reduce((acc, c) => addChip(acc, c), cur))
    if (plan.picked.length) d.picked.set((cur) => [...cur.filter((r) => !plan.picked.some((p) => p.id === r.id)), ...plan.picked].slice(-PICKED_MAX))
    const at = insertPlanned(value, start, end, plan.text)
    // 文字没变（↑ 召回放回原样）就不碰编辑器：设一次光标会让输入框以为用户挪了选区，接着按 ↑ 就不往前翻了
    if (at.text !== value) commitComposerInsert(el, d.setText, at.text, at.caret, { focus: opts.focus })
    d.onPlaced?.(at.text, at.caret)
    d.imageRefs.bind(plan.bind)
    if (plan.overflow) d.attachments.flash(tr('chat.attach.err.tooMany', { name: '', max: ATTACH_LIMITS.maxFiles }))
    let cancelled = false
    const numbers = plan.adopt.flatMap((a) => (a.n !== undefined ? [a.n] : []))
    inFlight.current += plan.adopt.length
    const done = !plan.adopt.length ? Promise.resolve([]) : d.attachments.adopt(plan.adopt, (items) => {
      inFlight.current -= plan.adopt.length
      if (cancelled) {
        for (const x of items) if (x) ref.current.attachments.remove(x.id)
        return []
      }
      // 和附件条目同一批：序号先有主，正文里的 @图片N 立刻成芯片
      const ok = plan.adopt.flatMap((a, i) => (items[i] && a.n !== undefined ? [{ id: items[i]!.id, n: a.n }] : []))
      const failed = plan.adopt.flatMap((a, i) => (!items[i] && a.n !== undefined ? [a.n] : []))
      ref.current.imageRefs.bind(ok)
      ref.current.imageRefs.release(failed)
      if (failed.length) ref.current.setText((cur) => dropFailedRefs(cur, failed))
      // 为什么没搬过来（原文件不在 / 超大 / 凭证…）adopt 已经逐条报了
      return items.flatMap((x) => (x ? [x.id] : []))
    })
    // 取消：号先还回去，别占着（连着翻 ↑ 时后一条才拿得到原来的号）
    const cancel = (): void => { if (cancelled) return; cancelled = true; ref.current.imageRefs.release(numbers) }
    return { plan, done, cancel }
  }

  const onPaste = (event: ClipboardEvent): void => {
    const d = ref.current
    const data = event.clipboardData
    if (!data) return
    const files = [...data.files]
    if (files.length) {
      event.preventDefault()
      if (!d.blocked) void d.attachments.take(files, 'paste')
      return
    }
    const el = d.editor()
    const start = el?.selectionStart ?? Infinity, end = el?.selectionEnd ?? Infinity
    const value = el?.value ?? ''
    let pasted = data.getData('text/plain')
    const got = readPayload(data.getData(CHIP_MIME), pasted)
    if (got.k === 'ok' && !d.blocked) {
      event.preventDefault()
      put(got.payload, Math.min(start, value.length), Math.min(end, value.length))
      return
    }
    const gone = got.k !== 'none' // 取不回（重启过）或此刻不收附件（启动中）
    if (gone) {
      pasted = neutralizeImageRefs(pasted)
      d.attachments.flash(tr('chat.paste.sourceGone'))
    }
    if (shouldChipPaste(pasted)) {
      // 纯文本：超过 3 行折成变量芯片（输入框里只留 @名字，发送时才附全文）
      event.preventDefault()
      const chip = pasteChip(pasted, d.chips, (n) => tr('chat.paste.chipLabel', { n }))
      d.setChips((cur) => addChip(cur, chip))
      const at = insertRef(value, start, end, `@${chip.label}`)
      commitComposerInsert(el, d.setText, at.text, at.caret)
      return
    }
    if (gone) {
      event.preventDefault()
      const at = insertPlanned(value, Math.min(start, value.length), Math.min(end, value.length), pasted)
      commitComposerInsert(el, d.setText, at.text, at.caret)
    }
  }
  return { onPaste, put }
}
