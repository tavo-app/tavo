import { Fragment, useMemo, type KeyboardEvent, type MouseEvent } from 'react'
import { brandLogoSvgFor } from '../canvas/pluginLogos'
import { semanticIconSvg } from '../../ui/SemanticIcons'
import { useT } from '../../i18n.ts'
import type { PluginInfo } from '../../../../shared/types'
import { splitMentions, type MentionChat } from '../../../../shared/assistantMention.ts'
import { chatPathOf } from '../assistant/mentionTree.ts'
import { useStore } from '../../store'
import { referenceIconKind } from './referenceIconKind.ts'
import { referenceLabel, type ComposerReference } from './composerReferences'
import { useReferenceHover } from './ReferencePreview'
import { registerChipSource } from './chipClipboard.ts'
import { splitByRefs, splitRaw } from './sentRefs.ts'
import { MachineChip } from './MachineChip'

const NO_CHATS: readonly MentionChat[] = []

export function UserText({ text, refs, chats = NO_CHATS, plugins, onPreviewImage, onOpenPlugin }: {
  text: string
  refs: readonly ComposerReference[]
  /** 个人助理：正文里的 @对话 按它们画成芯片 */
  chats?: readonly MentionChat[]
  plugins?: readonly PluginInfo[]
  onPreviewImage?: (v: { path: string; thumb: string; alt: string }) => void
  onOpenPlugin?: (id: string) => void
}): JSX.Element {
  const hover = useReferenceHover()
  const parts = useMemo(() => (chats.length ? splitMentions(text, chats) : [text]), [text, chats])
  if (!refs.length && !chats.length) return <>{text}</>

  /** 点这枚芯片做什么；没有可做的（辞典、长文本、技能）返回 null，只有悬停预览 */
  const actionOf = (r: ComposerReference): (() => void) | null => {
    if (r.kind === 'image' && r.imagePath && onPreviewImage) return () => onPreviewImage({ path: r.imagePath!, thumb: r.imageUrl ?? '', alt: r.label })
    if ((r.kind === 'file' || r.kind === 'folder') && r.path) return () => void window.api.fs.showInFolder(r.path!)
    const pid = r.kind === 'plugin' || r.kind === 'app' ? r.id.replace(/^plugin:/, '') : ''
    return pid && onOpenPlugin && plugins?.some((p) => p.id === pid && p.enabled !== false) ? () => onOpenPlugin(pid) : null
  }

  return (
    <>
      {parts.map((p, i) => typeof p === 'string'
        ? <Fragment key={i}>{splitByRefs(p, refs).map((x, j) => typeof x === 'string' ? x
          : x.kind === 'machine' ? <MachineChip key={j} reference={x} />
          : <RefChip key={j} reference={x} action={actionOf(x)} show={(el) => hover.show(x, el)} hide={hover.close} />)}</Fragment>
        : <ChatChip key={i} raw={p.raw} chat={p.chat} />)}
      {hover.preview}
    </>
  )
}

function RefChip({ reference: r, action, show, hide }: { reference: ComposerReference; action: (() => void) | null; show: (el: HTMLElement) => void; hide: () => void }): JSX.Element {
  const tr = useT()
  const { before, shown, after } = splitRaw(r.raw, r.kind, r.label)
  const logo = r.kind === 'plugin' || r.kind === 'app' ? (r.pluginName ? brandLogoSvgFor(r.pluginName) : null) ?? brandLogoSvgFor(r.label) : null
  const onClick = (e: MouseEvent): void => {
    // 正在拖选文字时松手落在芯片上，不算点
    if (!action || (window.getSelection()?.toString().length ?? 0) > 0) return
    e.stopPropagation()
    hide()
    action()
  }
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!action || (e.key !== 'Enter' && e.key !== ' ')) return // ime-allow: 焦点在芯片（非输入区）上的键盘激活
    e.preventDefault()
    hide()
    action()
  }
  return (
    <span ref={(el) => registerChipSource(el, r)} className="ac-user-ref" data-kind={r.kind} data-ref-raw={r.raw} tabIndex={0} role={action ? 'button' : 'note'}
      aria-label={tr('chat.input.refAria', { kind: referenceLabel(r.kind), label: r.label })}
      onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={hide} onFocus={(e) => show(e.currentTarget)} onBlur={hide} onClick={onClick} onKeyDown={onKeyDown}>
      <span className="ac-user-ref-glyph" aria-hidden="true" data-logo={logo ? '' : undefined}
        dangerouslySetInnerHTML={{ __html: logo ?? semanticIconSvg(referenceIconKind(r.kind, r.path ?? r.imagePath ?? r.label), 12) }} />
      {before && <span className="ac-user-ref-raw">{before}</span>}{shown}{after && <span className="ac-user-ref-raw">{after}</span>}
    </span>
  )
}

function ChatChip({ raw, chat }: { raw: string; chat: MentionChat }): JSX.Element {
  const open = chat.frameId ? (): void => { const st = useStore.getState(); st.setViewMode('canvas'); st.focusCanvasNode(chat.frameId!, chat.nodeId) } : undefined
  // 读屏念成按钮，键盘就得到得了（2026-11-28 发版前修复）：保留 span（换 button 要重写芯片样式），能打开时进 Tab 顺序、Enter / 空格打开；
  // 焦点环是现成的 .ac-reference-chip:focus-visible（--focus-ring）
  const onKey = (e: KeyboardEvent): void => {
    if (!open || (e.key !== 'Enter' && e.key !== ' ')) return // ime-allow: 焦点在芯片（非输入区）上的键盘激活
    e.preventDefault()
    open()
  }
  return (
    <span className="ac-reference-chip ac-mention-chip" data-kind="chat" title={chatPathOf(chat)} role={open ? 'button' : undefined} tabIndex={open ? 0 : undefined} onKeyDown={open ? onKey : undefined} onClick={open}>
      <span className="ac-reference-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: semanticIconSvg(referenceIconKind('chat'), 12) }} />
      {raw}
    </span>
  )
}
