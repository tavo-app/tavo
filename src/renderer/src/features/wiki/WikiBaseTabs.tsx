import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { WikiBaseView } from '../../../../shared/wikiBases.ts'
import { useT } from '../../i18n.ts'
import { GearIcon, PlusIcon } from '../../ui/Icons'
import { AddBaseFlow } from './AddBaseFlow'
import { WikiBaseMenu } from './WikiBaseMenu'
import { WikiBaseNotice } from './WikiBaseNotice'
import { WikiBaseOverviewPanel } from './WikiBaseOverview'
import { WikiBaseSettings } from './WikiBaseSettings'
import { tabDot, tabTipParts } from './wikiBasesModel.ts'
import { useBaseController } from './useBaseController.ts'
import './wikiBases.css'

export function WikiBaseTabs({ active, setupRevision, onChanged, onActiveChange }: {
  /** 抽屉开着 */
  active: boolean
  /** 旧单库建库入口成功后，让同屏标签条也重读连接表。 */
  setupRevision: number
  /** 连接表 / 默认库变了：让抽屉重读 wiki:status、刷新文件树 */
  onChanged(): void
  /** 当前标签是不是默认本地库（或一个库都没有）：抽屉据此决定要不要显示下面的单库界面 */
  onActiveChange(showLocal: boolean): void
}): JSX.Element {
  const tr = useT()
  const [bases, setBases] = useState<WikiBaseView[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [pop, setPop] = useState<'set' | 'add' | null>(null)
  const gearRef = useRef<HTMLButtonElement>(null)
  const itemRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  /** 添加流程里：刷新后出现的新库自动选中 */
  const selectNew = useRef<Set<string> | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    let list: WikiBaseView[]
    try { list = await window.api.wiki.bases() } catch { list = [] }
    setBases(list)
    if (selectNew.current) {
      const fresh = list.find((b) => !selectNew.current!.has(b.id))
      if (fresh) { setActiveId(fresh.id); selectNew.current = null }
    }
    setActiveId((cur) => (cur && list.some((b) => b.id === cur) ? cur : (list.find((b) => b.kind === 'local') ?? list[0])?.id ?? null))
  }, [])
  useEffect(() => { if (active) void refresh() }, [active, refresh, setupRevision])
  const changed = useCallback((): void => { void refresh(); onChanged() }, [refresh, onChanged])

  const defaultId = bases?.find((b) => b.kind === 'local')?.id ?? null
  const cur = bases?.find((b) => b.id === activeId) ?? null
  const c = useBaseController(cur, { active, isDefault: !!cur && cur.id === defaultId, onChanged: changed, onRefresh: () => void refresh() })

  // 抽屉下面的单库界面只对默认本地库：选中别的库就藏起来；一个库都没有（建库引导页）照旧显示
  const showLocal = !cur || cur.id === defaultId
  useEffect(() => {
    onActiveChange(active && bases !== null && showLocal)
    return () => onActiveChange(false)
  }, [active, bases, showLocal, onActiveChange])

  // 标签多到放不下：条自己横向滚动，边缘渐隐；当前标签保证看得见
  const [overflow, setOverflow] = useState(false)
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const measure = (): void => setOverflow(el.scrollWidth > el.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [bases])
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>('.wkt-item.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [activeId, bases?.length])

  const select = (id: string): void => { if (id !== activeId) { setActiveId(id); setPop(null) } }
  const onKey = (e: React.KeyboardEvent): void => {
    if (!bases || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
    const i = bases.findIndex((b) => b.id === activeId)
    const n = e.key === 'ArrowRight' ? Math.min(bases.length - 1, i + 1) : Math.max(0, i - 1)
    if (n === i) return
    e.preventDefault()
    setActiveId(bases[n].id)
    setPop(null)
    window.requestAnimationFrame(() => stripRef.current?.querySelector<HTMLElement>('.wkt-item.active .wkt-tab')?.focus())
  }

  const n = bases?.length ?? 0
  const items = useMemo(() => bases ?? [], [bases])
  return (
    <section className="wkt" aria-label={tr('wikiBases.title')} data-count={bases ? n : undefined}>
      <div className="wkt-bar">
        <div ref={stripRef} className={`wkt-tabs${overflow ? ' is-overflow' : ''}`} role="tablist" aria-label={tr('wikiBases.tab.list')} onKeyDown={onKey}>
          {items.map((b) => {
            const on = b.id === activeId
            const dot = tabDot(b, on ? c?.live : null)
            const tip = tabTipParts(b, on ? c?.live : null).map((m) => tr(m.key, m.params)).join(' · ')
            return (
              <div
                key={b.id} ref={on ? itemRef : undefined} className={`wkt-item${on ? ' active' : ''}`} data-base-id={b.id} data-kind={b.kind} data-perm={b.perm}
                data-default={b.id === defaultId || undefined}
                onContextMenu={(e) => { e.preventDefault(); setActiveId(b.id); setPop('set') }}
              >
                <button
                  type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="wkt-tab" data-tip={tip}
                  onClick={() => select(b.id)}
                >
                  <span className="wkt-nm">{b.name}</span>
                  {dot && <i className="wkt-dot" data-status={dot} aria-hidden="true" />}
                </button>
                {on && (
                  <button
                    ref={gearRef} type="button" className="wkt-gear" aria-haspopup="dialog" aria-expanded={pop === 'set'}
                    aria-label={tr('wikiBases.pop.settings')} data-tip={pop === 'set' ? undefined : tr('wikiBases.pop.settings')}
                    onClick={() => setPop((v) => (v === 'set' ? null : 'set'))}
                  ><GearIcon size={12} /></button>
                )}
              </div>
            )
          })}
        </div>
        {bases && (
          <button
            ref={addRef} type="button" className={`wkt-add${n === 0 ? ' is-text' : ''}`} aria-haspopup="dialog" aria-expanded={pop === 'add'}
            data-tip={tr('wikiBases.addTip')} aria-label={tr('wikiBases.addShort')}
            onClick={() => {
              if (pop === 'add') { setPop(null); selectNew.current = null; return }
              selectNew.current = new Set(bases.map((b) => b.id))
              setPop('add')
            }}
          >
            <PlusIcon size={14} />{n === 0 && <span>{tr('wikiBases.addShort')}</span>}
          </button>
        )}
      </div>

      {pop === 'set' && c && (
        <WikiBaseMenu anchor={gearRef} placeOn={itemRef} align="start" label={c.base.name} onClose={() => setPop(null)}>
          <WikiBaseSettings c={c} onClose={() => setPop(null)} />
        </WikiBaseMenu>
      )}
      {pop === 'add' && (
        <WikiBaseMenu anchor={addRef} label={tr('wikiBases.addFlow.title')} onClose={() => { setPop(null); selectNew.current = null }}>
          <AddBaseFlow hasLocal={defaultId !== null} onAdded={changed} onClose={() => { setPop(null); selectNew.current = null }} />
        </WikiBaseMenu>
      )}

      {c && <WikiBaseNotice c={c} />}
      {cur && cur.id !== defaultId && <WikiBaseOverviewPanel base={cur} />}
    </section>
  )
}
