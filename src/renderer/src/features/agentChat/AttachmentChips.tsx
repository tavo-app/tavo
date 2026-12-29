import { Fragment } from 'react'
import { useT } from '../../i18n.ts'
import { chipLabel, quotePath } from '../../../../shared/attachments.ts'
import { attachChipIconKind } from './chips.ts'
import { CloseIcon } from '../../ui/Icons'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { fileIconKind } from '../../ui/semanticIconKinds'
import { ReferenceHover } from './ReferencePreview'
import type { AttachmentItem } from './useAttachments'

export function AttachmentChips({
  items,
  busy,
  disabled,
  onRemove,
  refLabelOf,
  onInsertRef
}: {
  items: readonly AttachmentItem[]
  /** 有文件正在复制 */
  busy: boolean
  disabled?: boolean
  onRemove: (id: string) => void
  /** 图片的 `@图片N` 名字（imageRefs.ts）：有就在芯片上显示序号，并让芯片可点 */
  refLabelOf?: (id: string) => string | undefined
  /** 点芯片：把这张图的引用插到输入框光标处 */
  onInsertRef?: (id: string) => void
}): JSX.Element | null {
  const tr = useT()

  if (!items.length && !busy) return null
  return (
    <>
        {items.map((a) => {
          const iconKind = attachChipIconKind(a)
          const refLabel = a.kind === 'image' ? refLabelOf?.(a.id) : undefined
          const insertable = !!refLabel && !!onInsertRef && !disabled
          const tip = [a.name, a.srcPath ? '' : a.path !== a.name ? a.path : '', insertable ? tr('chat.attach.insertTip', { label: refLabel! }) : '', a.staged && a.srcPath ? tr('chat.attach.copyTip', { path: a.srcPath }) : '', a.warn === 'sensitive' ? tr('chat.attach.sensitiveTip') : '']
            .filter(Boolean)
            .join('\n')
          const chip = (
            <span
              data-chip=""
              className="ac-attach-chip"
              data-kind={a.kind}
              data-icon={iconKind}
              data-staged={a.staged ? '' : undefined}
              data-warn={a.warn}
              data-tip={tip}
              {...(!insertable && a.kind !== 'image' ? { tabIndex: 0 } : {})}
              {...(insertable
                ? {
                    'data-insertable': '',
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': tr('chat.attach.insertAria', { label: refLabel!, name: a.name }),
                    // mousedown 阻止默认：不让输入框失焦，光标位置才还在（同 ×）
                    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
                    onClick: () => onInsertRef!(a.id),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.target !== e.currentTarget) return // × 上的回车 / 空格归 ×
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onInsertRef!(a.id) } // ime-allow: 芯片是按钮语义的键盘激活，不是文本输入
                    }
                  }
                : {})}
            >
              {/* 图标按文件类型走（和左侧文件树同一张表 fileIconKind）：有缩略图的图片仍用缩略图 */}
              {a.thumb ? <img src={a.thumb} alt="" /> : <SemanticIcon kind={fileIconKind(a.name)} size={14} />}
              <span className="ac-attach-chip-label">{refLabel ?? chipLabel(a.name, 16)}</span>
              {a.staged && <span className="ac-attach-chip-copy" aria-hidden="true" />}
              <button
                type="button"
                className="ac-attach-chip-x"
                aria-label={tr('chat.attach.removeAria', { name: a.name })}
                disabled={disabled}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => { e.stopPropagation(); onRemove(a.id) }}
              >
                <CloseIcon size={10} />
              </button>
            </span>
          )
          // 图片芯片保留悬停大图预览（原先的图片芯片就有）；其余类型没有可预览的内容
          return a.kind === 'image' ? (
            <ReferenceHover
              key={a.id}
              reference={{ id: a.id, kind: 'image', label: a.name, raw: a.path, payload: quotePath(a.path), detail: tr('chat.tb.imageAttachment'), imagePath: a.path, imageUrl: a.thumb }}
            >
              {chip}
            </ReferenceHover>
          ) : (
            <Fragment key={a.id}>{chip}</Fragment>
          )
        })}
        {busy && <span className="ac-attach-busy">{tr('chat.attach.copying')}</span>}
    </>
  )
}
