// 对话工作栏「浏览器」页的收藏列表（2026-12-28）：行、分组卡都是资产页那一套，一行一个网站。
// 数据、弹窗与增删改仍在 FavoritesPanel，这里只画。
import type { FavoriteFolder, FavoriteSite } from '../../../../shared/browserFavorites'
import { useT } from '../../i18n'
import { GlobeIcon, PencilIcon, PlusIcon, TrashIcon } from '../../ui/Icons'
import '../agentChat/assetTransfer.css'

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
export function ShelfFavorites(p: {
  sites: readonly FavoriteSite[]
  folder: FavoriteFolder | undefined
  title: string
  query: string
  onQuery(q: string): void
  busy: boolean
  onOpen(url: string): void
  onRemove(site: FavoriteSite): void
  onAdd(): void
  onEdit(folder: FavoriteFolder): void
}): JSX.Element {
  const tr = useT(),
    { folder } = p
  return (
    <div className="cs-library cs-asset-library favorites-list">
      <div className="favorites-list-head">
        <strong dir="auto">{p.title}</strong>
        <input
          className="ui-input"
          aria-label={tr('web.fav.searchAria')}
          placeholder={tr('web.fav.searchAria')}
          value={p.query}
          onChange={(e) => p.onQuery(e.target.value)}
        />
        {folder && (
          <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" data-fav-act="edit" aria-label={tr('web.fav.editFolder')} data-tip={tr('web.fav.editFolder')} onClick={() => p.onEdit(folder)}>
            <PencilIcon size={14} />
          </button>
        )}
        <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" data-fav-act="add" aria-label={tr('web.fav.saveSite')} data-tip={tr('web.fav.saveSite')} onClick={p.onAdd}>
          <PlusIcon size={14} />
        </button>
      </div>
      <div className="asset-shelf-panel" data-variant="shelf">
        <div className="asset-shelf-items">
          {p.sites.length ? (
            <div className="cs-row-group">
              {p.sites.map((s) => (
                <div className="cs-asset-line" key={s.id}>
                  <button type="button" className="asset-shelf-row" data-fav-site={s.id} disabled={!s.url} onClick={() => s.url && p.onOpen(s.url)}>
                    <span className="asset-shelf-glyph">{s.preview ? <img src={s.preview} alt="" draggable={false} /> : <GlobeIcon size={20} />}</span>
                    <span className="asset-shelf-copy">
                      <b dir="auto">{s.name}</b>
                      <small>{s.url ? hostOf(s.url) : tr('web.fav.urlPending')}</small>
                    </span>
                  </button>
                  <button type="button" className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost" disabled={p.busy} aria-label={tr('web.fav.removeSite')} data-tip={tr('web.fav.removeSite')} onClick={() => p.onRemove(s)}>
                    <TrashIcon size={14} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p role="status">{tr(p.query ? 'web.fav.noMatch' : 'web.fav.emptyList')}</p>
          )}
        </div>
      </div>
    </div>
  )
}
