// 工作栏页签条「+」开出来的新页签：上面一个输入框，下面几组能直接点的东西。网页 / 资产 / 插件三页共用，各页只给自己的几组行。
// 打字就筛（筛由调用方做）；有字时第一行点亮，回车 = 点第一行。外观借现成的：输入框是地址栏那条，行是插件目录的行。
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { useOnElement } from '../../ui/effects'
import { focusSoon } from './focusSoon.ts'
import '../web/web.css'

export interface NewTabRow {
  id: string
  icon: ReactNode
  name: string
  detail?: string
  /** 行尾一句：点了会怎样（「接入并打开」…） */
  go?: string
  disabled?: boolean
  run(): void
}
export interface NewTabGroup {
  id: string
  title?: string
  rows: readonly NewTabRow[]
  /** 这一组没有行时的一句话；不给 = 整组不出 */
  empty?: string
}
type Props = {
  /** 哪一页的（data-shelf-new，验收脚本认它） */
  kind: 'web' | 'assets' | 'plugins'
  icon: ReactNode
  placeholder: string
  query: string
  onQuery(q: string): void
  groups: readonly NewTabGroup[]
  /** 人此刻就在这一页：输入框拿焦点 */
  active: boolean
  /** 输入框下面的一行状态（没接上的原因…） */
  note?: ReactNode
}
export function ShelfNewTab({ kind, icon, placeholder, query, onQuery, groups, active, note }: Props): JSX.Element {
  const root = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null)
  // 点「+」就能打字；焦点在对话输入框 / 别处时不抢
  useOnElement(
    input,
    (el) => {
      let left = false
      if (active) focusSoon(el, undefined, () => left)
      return () => {
        left = true
      }
    },
    { key: String(active), afterPaint: true }
  )
  const typed = !!query.trim(),
    first = typed ? groups.flatMap((g) => g.rows).find((r) => !r.disabled) : undefined
  const move = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const stops = [input.current, ...(root.current?.querySelectorAll<HTMLButtonElement>('[data-new-row]:not(:disabled)') ?? [])]
    const next = stops[stops.indexOf(e.target as HTMLInputElement) + (e.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    e.preventDefault()
    next.focus()
  }
  return (
    <div className="web-view is-shelf cs-newtab" data-shelf-new={kind} ref={root} onKeyDown={move}>
      <div className="web-bar">
        <label className="web-addr">
          {icon}
          <input
            ref={input}
            value={query}
            placeholder={placeholder}
            aria-label={placeholder}
            spellCheck={false}
            // 有字时的 Esc 是清空，不是退一层（工作栏认这个标记）
            data-esc-local={query ? '' : undefined}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) onQuery('')
              if (isCommitEnter(e) && first) {
                e.preventDefault()
                first.run()
              }
            }}
          />
        </label>
      </div>
      {note}
      <div className="cs-library">
        {groups.map((g) =>
          g.rows.length || g.empty ? (
            <section key={g.id} data-new-group={g.id}>
              {g.title && <h4>{g.title}</h4>}
              {g.rows.length ? (
                <div className="cs-row-group">
                  {g.rows.map((r) => (
                    <button
                      type="button"
                      key={r.id}
                      className="cs-plugin-row"
                      data-new-row={r.id}
                      data-first={r === first ? '' : undefined}
                      disabled={r.disabled}
                      onClick={r.run}
                    >
                      <span className="cs-newtab-icon">{r.icon}</span>
                      <span className="cs-newtab-copy">
                        <b dir="auto">{r.name}</b>
                        {r.detail && <small dir="auto">{r.detail}</small>}
                      </span>
                      {r.go && <small className="cs-newtab-go">{r.go}</small>}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="cs-copy" role="status">
                  {g.empty}
                </p>
              )}
            </section>
          ) : null
        )}
      </div>
    </div>
  )
}
