import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { useT } from '../../i18n.ts'
import { AtSignIcon, DictIcon, EyeIcon, MoreIcon, PaperclipIcon, SlashIcon } from '../../ui/Icons'
import { composeAttachmentPayload } from '../../../../shared/attachments.ts'
import { ComposerPopover } from './ComposerPopover'
import { expandChips, type DictChip } from './chips'
import type { SlashPickerState } from './SlashPicker'
import type { ComposerDict } from './useComposerDict'

/** 五个辅助入口统一收进「更多」：附件 / @ / 命令 / 创作参考 / 发送预览。
 *  dict / onAttach 不给时不显示对应菜单项；预览弹层读 composeAttachmentPayload，所见即所发。
 *  本组件不碰全局 store —— composerLight.test 在 node 里直接渲染它 */
export function ComposerActions({ picker, text, chips, attachments = [], known, onAttach, dict, compact = false,items=[],previewNote,anchorRef,onMenuOpen }: { picker?: SlashPickerState; text: string; chips: readonly DictChip[]; attachments?: readonly { path: string }[]; /** 对方报的命令名（预览要和真发出去的一样，shared/attachments.ts 的 leadingCommand） */ known?: readonly string[]; onAttach?: () => void; dict?: ComposerDict
  items?:readonly {id:string;label:string;icon:ReactNode;disabled?:boolean;onSelect:(anchor:HTMLButtonElement)=>void}[]
  onMenuOpen?:()=>void
  previewNote?:ReactNode
  anchorRef?:RefObject<HTMLButtonElement>
  /** 分屏模式的紧凑尺寸；只改按钮尺寸，不再有另一套入口逻辑。个人助理不渲染本组件。 */
  compact?: boolean }): JSX.Element {
  const t = useT()
  // data-dict-toggle 别删 —— 创作参考面板「点外面收起」靠它放行，不然一点等于先关后开
  const [preview, setPreview] = useState(false)
  const ownAnchor = useRef<HTMLButtonElement>(null),moreAnchor=anchorRef??ownAnchor
  const [menu, setMenu] = useState(false)
  const explicit = expandChips(text, chips, false).usedIds
  const body = expandChips(text, chips).text
  const payload = composeAttachmentPayload(body, attachments, { known })
  // 先还焦点再接力到选择器 / 面板，避免它们记下一个即将卸载的菜单项作为打开者。
  const pick = (fn: () => void) => () => { moreAnchor.current?.focus({ preventScroll: true }); setMenu(false); fn() }
  return <div className={`ac-composer-extras${compact ? ' is-compact' : ''}`}>
    {/* plus 类名保留给既有验收脚本定位；所有模式都是同一个「更多」按钮与菜单。 */}
    <button ref={moreAnchor} type="button" className="ac-composer-more ac-composer-plus" aria-label={t('chat.composer.moreAria')} aria-haspopup="menu" aria-expanded={menu}
      data-tip={t('chat.composer.moreAria')} data-dict-toggle={dict ? '' : undefined} onMouseDown={e => e.preventDefault()} onClick={() => { picker?.close();if(!menu)onMenuOpen?.(); setPreview(false); setMenu(v => !v) }}><MoreIcon size={16} /></button>
    <ComposerPopover open={menu} anchor={moreAnchor} onClose={() => setMenu(false)} title={t('chat.composer.moreAria')} variant="menu">
      <div className="ac-plus-menu">
        {onAttach && <button type="button" role="menuitem" data-composer-action="attach" data-tip={t('chat.attach.paperclipTip')} onClick={pick(onAttach)}><PaperclipIcon size={14} />{t('chat.attach.paperclipAria')}</button>}
        {picker&&<><button type="button" role="menuitem" data-composer-action="mention" data-tip={t('chat.composer.mentionTip')} onClick={pick(() => picker.activate('@'))}><AtSignIcon size={14} />{t('chat.composer.mentionLabel')}</button>
        <button type="button" role="menuitem" data-composer-action="slash" disabled={!!text.trim()} title={text.trim() ? t('chat.composer.slashEmptyOnly') : t('chat.composer.slashAria')} onClick={pick(() => picker.activate('/'))}><SlashIcon size={14} />{t('chat.composer.slashLabel')}</button></>}
        {dict && <button type="button" role="menuitem" data-composer-action="dict" data-dict-toggle="" data-composer-dict="" className={dict.open ? 'on' : undefined} aria-pressed={dict.open}
          data-tip={dict.open ? t('canvas.dict.toggleCollapse') : t('canvas.dict.toggleTip')} onClick={pick(() => { picker?.close(); dict.toggle() })}><DictIcon size={14} />{t('canvas.dict.title')}</button>}
        {items.map(item=><button key={item.id} type="button" role="menuitem" data-composer-action={item.id} disabled={item.disabled} onClick={pick(()=>{if(moreAnchor.current)item.onSelect(moreAnchor.current)})}>{item.icon}{item.label}</button>)}
        <button type="button" role="menuitem" data-composer-action="preview" data-tip={t('chat.composer.previewTip')} onClick={pick(() => { picker?.close(); setPreview(true) })}><EyeIcon size={14} aria-hidden="true" />{t('chat.composer.previewLabel')}</button>
      </div>
    </ComposerPopover>
    <ComposerPopover open={preview} anchor={moreAnchor} onClose={() => setPreview(false)} title={t('chat.composer.previewAria')}>
      {chips.length > 0 && <p className="ac-preview-note">{explicit.length ? t('chat.composer.previewNoteExplicit', { n: explicit.length }) : t('chat.composer.previewNoteAll', { n: chips.length })}</p>}
      {previewNote}
      <pre>{payload || t('chat.composer.previewEmpty')}</pre>
    </ComposerPopover>
  </div>
}
