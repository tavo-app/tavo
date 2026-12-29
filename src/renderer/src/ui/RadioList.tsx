import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { rlFilter, rlKeyPlan, rlMove, rlTabStop, type RlOption } from './radioListModel.ts'

type Option = RlOption & { label: ReactNode; leading?: ReactNode; sub?: ReactNode; hook?: Record<string, string> }
export interface RadioListProps {
  options: readonly Option[]
  value: string | null
  onChange: (v: string) => void
  onCommit?: (v: string) => void
  ariaLabel?: string
  ariaLabelledBy?: string
  search?: { label: string; placeholder: string; empty: string; count: (n: number) => string }
  className?: string
}

/** APG radiogroup：一处 Tab 停靠、方向键移动即选中；文案全由调用方给。 */
export function RadioList({ options, value, onChange, onCommit, ariaLabel, ariaLabelledBy, search, className }: RadioListProps): JSX.Element {
  const id = useId()
  const listId = `${id}:list`
  const [query, setQuery] = useState('')
  const rows = useRef(new Map<string, HTMLDivElement>())
  const shown = useMemo(() => rlFilter(options, search ? query : ''), [options, query, search])
  const tab = rlTabStop(shown, value)
  // 只在相邻分组边界插标题，不重排 fuzzy 的结果顺序。
  const groups: Array<{ name: string | undefined; options: Option[] }> = []
  for (const o of shown) {
    const last = groups[groups.length - 1]
    if (last && last.name === o.group) last.options.push(o)
    else groups.push({ name: o.group, options: [o] })
  }
  const focusRow = (next: string): void => {
    const row = rows.current.get(next)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }
  const pick = (o: Option): void => { if (o.disabled) return; onChange(o.value) }
  const rowOf = (o: Option): JSX.Element => (
    <div key={o.value} {...o.hook} ref={(el) => { if (el) rows.current.set(o.value, el); else rows.current.delete(o.value) }}
      className="ui-option-row" role="radio" aria-checked={value === o.value} aria-disabled={o.disabled || undefined} tabIndex={tab === o.value ? 0 : -1}
      onClick={() => { if (o.disabled) return; onChange(o.value); focusRow(o.value) }}
      onKeyDown={(e) => {
        const plan = rlKeyPlan(e, 'row')
        // 迟到探测可禁用仍持焦点的 div：允许导航离开，但绝不激活禁用行。
        // 不在 props 更新时追焦点，避免抢走搜索框 / 别处控件的焦点。
        if (plan === 'none' || (o.disabled && plan !== 'move')) return
        e.preventDefault(); e.stopPropagation()
        if (plan === 'move') {
          const next = rlMove(shown, o.value, e.key)
          if (next) { onChange(next); focusRow(next) }
        } else if (plan === 'select') pick(o)
        else if (plan === 'commit') { pick(o); onCommit?.(o.value) }
      }}>
      <span className="ui-rl-dot" aria-hidden="true" />
      {o.leading}
      <span className="ui-rl-tx"><span className="ui-rl-l">{o.label}</span>{o.sub && <span className="ui-rl-s">{o.sub}</span>}</span>
    </div>
  )
  return (
    <div className={`ui-rl${className ? ` ${className}` : ''}`}>
      {search && <input className="ui-input" aria-label={search.label} aria-controls={listId} placeholder={search.placeholder} value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          const plan = rlKeyPlan(e, 'search')
          if (plan !== 'enterList' && plan !== 'pickFirst') return
          e.preventDefault(); e.stopPropagation()
          const next = plan === 'pickFirst' ? shown.find((o) => !o.disabled)?.value : tab
          if (!next) return
          onChange(next)
          if (plan === 'pickFirst') onCommit?.(next)
          else focusRow(next)
        }} />}
      <div id={listId} className="ui-rl-list" role="radiogroup" aria-label={ariaLabel} aria-labelledby={ariaLabelledBy}>
        {groups.map((group, i) => group.name ? (
          <div key={`${i}:${group.name}`} className="ui-rl-g" role="group" aria-labelledby={`${id}:g${i}`}>
            <div className="ui-rl-gh" id={`${id}:g${i}`}>{group.name}</div>
            {group.options.map(rowOf)}
          </div>
        ) : <div key={i} className="ui-rl-g">{group.options.map(rowOf)}</div>)}
      </div>
      {search && <><p className="ui-rl-empty" hidden={shown.length > 0}>{search.empty}</p><p className="ui-rl-status" role="status">{search.count(shown.length)}</p></>}
    </div>
  )
}
