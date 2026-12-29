// 输入框上那一行「创作参考 / 长文本」芯片（普通对话与 Bot 对话共用）。只产芯片，外面那行 .ac-attach-row 由调用方画（它还要放快照）。
import { useT } from '../../i18n.ts'
import { CloseIcon, DictIcon, ListIcon } from '../../ui/Icons'
import { chipIconKind, type DictChip } from './chips.ts'
import { ReferenceHover } from './ReferencePreview'

export function ComposerChipRow({ chips, usedIds, onDropChip }: {
  chips: readonly DictChip[]
  /** 正文里这一刻 @ 到的；没 @ 到的画淡一档 */
  usedIds: readonly string[]
  onDropChip: (id: string) => void
}): JSX.Element {
  const tr = useT()
  return <>{chips.map((c) => (
    <ReferenceHover key={c.id} reference={{ id: c.id, kind: 'dict', label: c.label, raw: '@' + c.label, payload: c.text, detail: tr('chat.slash.dictPrompt') + ' · ' + (usedIds.includes(c.id) ? tr('chat.tb.chipUsed') : tr('chat.tb.chipAlt')) }}>
      <span className={`ac-chip${usedIds.includes(c.id) ? '' : ' idle'}`} data-kind="dict" data-icon={chipIconKind(c)}>
        {chipIconKind(c) === 'paste' ? <ListIcon size={12} /> : <DictIcon size={12} />}
        <span className="ac-chip-label">{c.label}</span>
        <button
          type="button"
          className="ac-chip-x"
          aria-label={tr('chat.tb.chipDropAria', { label: c.label })}
          onMouseDown={(e) => {
            // mousedown 而不是 click：click 要等抬手，那时输入框已经失焦，跟图片附件那颗 X 保持同一种手感
            e.preventDefault()
            onDropChip(c.id)
          }}
        >
          <CloseIcon size={10} />
        </button>
      </span>
    </ReferenceHover>
  ))}</>
}
