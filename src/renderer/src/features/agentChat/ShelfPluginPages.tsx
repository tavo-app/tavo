import { useId, useRef, type ReactNode } from 'react'
import { useT } from '../../i18n'
import type { DockTab } from './pluginDock'
import { ShelfTabStrip, panelDomId, tabDomId, type ShelfTab } from './ShelfTabStrip'
import { DIR_TAB, NEW_TAB, orderDockTabs, reorderOpened } from './shelfTabOrder'
import { closeTarget } from './shelfTabGeometry'
import { useShelfPageSwap } from './shelfPageSwap'

export interface ShelfPluginPagesProps {
  /** tablist 的读屏名（调用方给 label('plugins')） */
  label: string
  /** 已开且有页签的插件，接入顺序（各插件页按这个顺序挂，永不重排——挪 DOM 会让 iframe 重载） */
  tabs: readonly DockTab[]
  /** 已开页签的先后（页签条按它排） */
  opened: readonly string[]
  /** 选中的插件 id；NEW_TAB = 新页签；null = 目录 */
  current: string | null
  /** 插件组此刻看得见 */
  active: boolean
  onSelect(id: string | null): void
  onClose(id: string): void
  /** 换位后的新 opened */
  onReorder(opened: string[]): void
  more(id: string): ReactNode
  renderPlugin(tab: DockTab): ReactNode
  /** 分类：钮在窄轨下面那块凸起里（ConversationShelf 渲染 ShelfCategories），这里只按它出列表 */
  filter: 'all' | 'used' | 'attached'
  usageError: boolean
  used: readonly string[]
  attached: readonly string[]
  notUsed: readonly string[]
  /** 目录里的一行（调用方的 pluginRow） */
  row(id: string, actual: boolean): ReactNode
  extras: ReactNode
  /** 「+」：不给就没有。page = 新页签开着时它那一页（关着是 null） */
  fresh?: { page: ReactNode; open(): void; close(next: string | null): void }
}

export function ShelfPluginPages(p: ShelfPluginPagesProps): JSX.Element {
  const tr = useT(),
    idBase = useId(),
    host = useRef<HTMLDivElement>(null)
  const ordered = orderDockTabs(p.tabs, p.opened)
  const pageKey = p.current ?? DIR_TAB
  const hasNew = !!p.fresh?.page
  const order = [DIR_TAB, ...ordered.map((t) => t.id), ...(hasNew ? [NEW_TAB] : [])]
  const { leaving } = useShelfPageSwap({ host, current: pageKey, data: null, order, kind: 'page', active: p.active })
  const out = leaving?.key
  const strip: ShelfTab[] = [
    { id: DIR_TAB, label: tr('chat.shelf.directory'), fixed: true, attrs: { 'data-shelf-dir': 'plugins' } },
    ...ordered.map((t) => ({
      id: t.id,
      label: t.name,
      closeLabel: tr('chat.dock.close', { name: t.name }),
      more: p.more(t.id), // 页签条只在选中那一个里画它
      attrs: { 'data-shelf-plugin-tab': t.id }
    })),
    ...(hasNew ? [{ id: NEW_TAB, label: tr('chat.shelf.newTab'), closeLabel: tr('chat.dock.close', { name: tr('chat.shelf.newTab') }) }] : [])
  ]
  const rest = p.filter === 'attached' ? p.attached : p.notUsed
  return (
    <>
      <ShelfTabStrip
        name="plugins"
        label={p.label}
        idBase={idBase}
        tabs={strip}
        selected={pageKey}
        onSelect={(id) => p.onSelect(id === DIR_TAB ? null : id)}
        onClose={(id) => {
          if (id !== NEW_TAB) return p.onClose(id)
          const next = closeTarget(order, id, pageKey)
          p.fresh?.close(next === DIR_TAB ? null : next)
        }}
        onReorder={(ids) => p.onReorder(reorderOpened(p.opened, ids))}
        add={p.fresh && { label: tr('chat.shelf.addPlugin'), run: p.fresh.open }}
      />
      <div className="cs-pages">
        <div className="cs-pages-body" ref={host}>
          <div
            className="cs-library cs-plugin-library cs-page"
            role="tabpanel"
            id={panelDomId(idBase, DIR_TAB)}
            aria-labelledby={tabDomId(idBase, DIR_TAB)}
            hidden={pageKey !== DIR_TAB && out !== DIR_TAB}
            data-cs-page={DIR_TAB}
            data-cs-leaving={out === DIR_TAB ? '' : undefined}
          >
            {p.usageError && <p role="status">{tr('chat.assetShelf.unavailable')}</p>}
            {p.filter !== 'attached' && (
              <>
                <h4>{tr('chat.shelf.used')}</h4>
                {p.used.length ? (
                  <div className="cs-row-group">{p.used.map((id) => p.row(id, true))}</div>
                ) : (
                  <p className="cs-copy">{tr('chat.shelf.noUsed')}</p>
                )}
              </>
            )}
            {p.filter !== 'used' && (
              <>
                <h4>{tr(p.filter === 'attached' ? 'chat.shelf.attachedFilter' : 'chat.shelf.attached')}</h4>
                {rest.length ? (
                  <div className="cs-row-group">{rest.map((id) => p.row(id, p.used.includes(id)))}</div>
                ) : (
                  <p className="cs-copy">{tr('chat.shelf.noAttached')}</p>
                )}
              </>
            )}
          </div>
          {/* 遍历接入顺序的 p.tabs（不是 ordered）：页永远挂着、不挪 DOM，切换只改 hidden */}
          {p.tabs.map((t) => (
            <div
              key={t.id}
              className="cs-plugin-page cs-page"
              role="tabpanel"
              id={panelDomId(idBase, t.id)}
              aria-labelledby={tabDomId(idBase, t.id)}
              hidden={p.current !== t.id && out !== t.id}
              data-shelf-plugin-page={t.id}
              data-cs-page={t.id}
              data-cs-leaving={out === t.id ? '' : undefined}
            >
              {p.renderPlugin(t)}
            </div>
          ))}
          {hasNew && (
            <div
              className="cs-page"
              role="tabpanel"
              id={panelDomId(idBase, NEW_TAB)}
              aria-labelledby={tabDomId(idBase, NEW_TAB)}
              hidden={pageKey !== NEW_TAB && out !== NEW_TAB}
              data-cs-page={NEW_TAB}
              data-cs-leaving={out === NEW_TAB ? '' : undefined}
            >
              {p.fresh?.page}
            </div>
          )}
        </div>
        {p.extras}
      </div>
    </>
  )
}
