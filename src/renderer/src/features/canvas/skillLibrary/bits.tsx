// 技能库各页共用的小件。
import { useState, type FormEvent } from 'react'
import { useT } from '../../../i18n.ts'
import { isImeComposing } from '../../../ui/imeEnter.ts'
import { ChevronRightIcon, CloseIcon } from '../../../ui/Icons'
import { licenseInfo, type RemoteCatalogEntry } from '../../../../../shared/remoteSkillCatalog.ts'
import type { ConflictLevel } from '../../../../../shared/skillConflict.ts'

export const Chev = (): JSX.Element => <span className="sl-chev" aria-hidden="true"><ChevronRightIcon size={10} /></span>
/** 冲突程度的三格信号 */
export const Signal = ({ level }: { level: ConflictLevel | null }): JSX.Element => <span className={`sl-sig${level ? ` is-${level}` : ''}`} aria-hidden="true"><i /><i /><i /></span>
export const Spin = (): JSX.Element => <span className="sl-spin" aria-hidden="true" />
/** 描述里的加粗 / 斜体记号在一行预览里只是噪声 */
export const plain = (s: string): string => s.replace(/[*_]{1,2}(?=\S)|(?<=\S)[*_]{1,2}/g, '')

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }): JSX.Element {
  const t = useT()
  return (
    <div className="sl-search">
      <input className="ui-input" type="text" value={value} placeholder={placeholder} aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
        // 组字时的 Esc 是取消拼音，不是清空搜索框；有字时吃掉这次 Esc，别连抽屉一起关了
        onKeyDown={(e) => { if (e.key === 'Escape' && !isImeComposing(e) && value) { e.stopPropagation(); onChange('') } }} />
      {!!value && <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label={t('panels.skill.clear')} onClick={() => onChange('')}><CloseIcon size={10} /></button>}
    </div>
  )
}

/** 起名字的一行：新建分类 / 改名 / 新建场景包 */
export function NameForm({ initial = '', label, ok, onSubmit, onCancel }: { initial?: string; label: string; ok: string; onSubmit: (name: string) => void; onCancel: () => void }): JSX.Element {
  const t = useT()
  const [name, setName] = useState(initial)
  const submit = (e: FormEvent): void => { e.preventDefault(); if (name.trim()) onSubmit(name.trim()) }
  return (
    <form className="sl-name" onSubmit={submit}
      onKeyDown={(e) => {
        if (isImeComposing(e)) { if (e.key === 'Enter') e.preventDefault(); return } // ime-allow: 拼字途中的回车是选词，这里正是在拦它提交表单
        if (e.key === 'Escape') { e.stopPropagation(); onCancel() }
      }}>
      <input className="ui-input" autoFocus maxLength={40} value={name} placeholder={label} aria-label={label} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      <button className="ui-btn ui-btn--primary" disabled={!name.trim()}>{ok}</button>
      <button type="button" className="ui-btn ui-btn--ghost" onClick={onCancel}>{t('panels.skill.usage.no')}</button>
    </form>
  )
}

/** 勾几个 skill：放进分类、新建场景包都用它 */
export function PickRow({ name, desc, note, checked, onToggle }: { name: string; desc: string; note?: string; checked: boolean; onToggle: () => void }): JSX.Element {
  return (
    <label className="sl-row sl-pick">
      <input type="checkbox" className="ui-check" checked={checked} onChange={onToggle} />
      <span className="sl-grow">
        <span className="sl-l1"><b>{name}</b>{!!note && <span className="sl-dim">{note}</span>}</span>
        <span className="sl-l2">{plain(desc)}</span>
      </span>
    </label>
  )
}
export const toggled = <T,>(set: ReadonlySet<T>, v: T): Set<T> => { const n = new Set(set); if (!n.delete(v)) n.add(v); return n }

/** 开源候选的许可说明：短的那句给芯片，整句给悬停提示 */
export function licenseOf(entry: RemoteCatalogEntry, t: ReturnType<typeof useT>): { short: string; tip?: string; warn: boolean } {
  const l = licenseInfo(entry.license)
  if (l.cls === 'unknown') return { short: t('panels.skill.map.noLicense'), tip: t('scenarioPacks.remote.license.unknown'), warn: true }
  const tip = l.cls === 'noncommercial' ? t('scenarioPacks.remote.license.noncommercial') : l.cls === 'copyleft' ? t('scenarioPacks.remote.license.copyleft') : undefined
  return { short: l.label ?? tip ?? '', tip, warn: l.cls !== '' }
}
export const starsText = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n))
