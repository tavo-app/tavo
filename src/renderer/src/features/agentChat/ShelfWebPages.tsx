// 工作栏的「浏览器」页：这段对话打开的网页，一个一个页签。网页本体就是画布浏览器那个 WebView（地址栏、后退、收藏、密码、休眠都是它的），
// 这里只管页签、关闭、「移到画布」，和窄轨下面凸起里的收藏分类（2026-12-28，之前是网页上方横着一排）。页签条与页的盒子同插件页。
import { useId, useRef, useState } from 'react'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { CanvasIcon, GlobeIcon, SearchIcon, StarIcon } from '../../ui/Icons'
import { useRequest, useSubscription } from '../../ui/effects'
import { FavoritesPanel } from '../web/FavoritesPanel'
import { WebView } from '../web/WebView'
import { addressOf } from '../web/webAddress.ts'
import type { FavoriteSite } from '../../../../shared/browserFavorites'
import { ShelfWebCategories, type ShelfPageHosts, type WebPick } from './ShelfCategories'
import { ShelfTabStrip, panelDomId, tabDomId } from './ShelfTabStrip'
import { ShelfNewTab, type NewTabGroup } from './ShelfNewTab'
import { mentionedIn, pickMentioned } from './shelfMentioned.ts'
import { blankInShelf, shelfWeb, useShelfWeb } from './shelfWeb.ts'
import { SHELF_WEB_MAX, type ShelfWebPage } from './shelfWebRegistry.ts'

type Props = {
  webKey: string
  /** 哪段对话的：新页签列它提到过的网址 */
  leafId: string
  /** 对话所在的 Frame：「移到画布」放到哪 */
  frameId?: string
  /** 人此刻就在这一页 */
  active: boolean
  /** 标题行的动作槽与窄轨下面的凸起；shown = 面板此刻是不是浏览器页（退场动画期间也算） */
  hosts: ShelfPageHosts
}
const hostOf = (url: string): string => {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}
/** 新页签的起始页：输入框去哪儿 + 这段对话提到的 + 收藏。选了哪个，这个页签自己就变成那个网页 */
function StartPage(p: { leafId: string; open: readonly string[]; sites: readonly FavoriteSite[]; active: boolean; onGo(url: string): void }): JSX.Element {
  const tr = useT(),
    [q, setQ] = useState('')
  // 每次露出来读一次
  const links = useRequest(p.active ? p.leafId : null, async () => mentionedIn(p.leafId)).data ?? []
  const to = addressOf(q),
    kw = q.trim().toLowerCase(),
    hit = (...texts: string[]): boolean => !kw || texts.some((x) => x.toLowerCase().includes(kw))
  const go = (url: string) => (): void => p.onGo(url)
  const groups: NewTabGroup[] = [
    {
      id: 'go',
      rows: to.url
        ? [
            {
              id: 'go',
              icon: to.search ? <SearchIcon size={16} /> : <GlobeIcon size={16} />,
              name: to.search ? tr('chat.shelf.webSearch', { q: q.trim() }) : tr('chat.shelf.webGo', { url: q.trim() }),
              run: go(to.url)
            }
          ]
        : []
    },
    {
      id: 'mentioned',
      title: tr('chat.shelf.webMentioned'),
      rows: pickMentioned(links, p.open)
        .filter((l) => hit(l.url, l.text))
        .map((l) => ({ id: l.url, icon: <GlobeIcon size={16} />, name: l.text || hostOf(l.url), detail: l.url, run: go(l.url) }))
    },
    {
      id: 'favorites',
      title: tr('chat.shelf.favShort'),
      rows: p.sites.flatMap((s) =>
        s.url && hit(s.name, s.url) ? [{ id: s.id, icon: <StarIcon size={16} />, name: s.name, detail: hostOf(s.url), run: go(s.url) }] : []
      )
    }
  ]
  return (
    <ShelfNewTab
      kind="web"
      icon={<GlobeIcon size={12} />}
      placeholder={tr('chat.shelf.webFind')}
      query={q}
      onQuery={setQ}
      groups={groups}
      active={p.active}
    />
  )
}

export function ShelfWebPages({ webKey, leafId, frameId, active, hosts }: Props): JSX.Element {
  const tr = useT(),
    idBase = useId(),
    { pages, current, reveal } = useShelfWeb(webKey)
  const [pick, setPick] = useState<WebPick>('page'),
    fav = pick !== 'page'
  const nameOf = (p: ShelfWebPage): string => (p.url ? p.title || hostOf(p.url) : tr('chat.shelf.newTab'))
  const blank = pages.find((p) => p.id === current && !p.url)
  const openHere = useRef<(url: string) => void>(null)
  const favorites = useRequest('favorites', () => window.api.browser.favorites())
  useSubscription(window.api.browser.onFavorites, () => favorites.reload())
  // 又开了一个网页、切了页签、或人在对话里点了网址：回到网页
  const at = `${current}|${reveal}`,
    [seenAt, setSeenAt] = useState(at)
  if (seenAt !== at) {
    setSeenAt(at)
    setPick('page')
  }
  const move = (): void => {
    const page = pages.find((p) => p.id === current)
    if (!page?.url || !frameId) return
    useStore.getState().addWebNode(frameId, page.url, { focus: true })
    shelfWeb.close(webKey, page.id)
  }
  return (
    <>
      <ShelfTabStrip
        name="web"
        label={tr('chat.shelf.browser')}
        idBase={idBase}
        tabs={pages.map((p) => ({
          id: p.id,
          label: nameOf(p),
          closeLabel: tr('chat.dock.close', { name: nameOf(p) }),
          attrs: { 'data-shelf-web-tab': p.id }
        }))}
        // 看着收藏时没有页签算选中（同资产页开着文件时分类都不选中），点哪个页签就回到哪个网页
        selected={fav ? '' : (current ?? '')}
        onSelect={(id) => {
          setPick('page')
          shelfWeb.select(webKey, id)
        }}
        onClose={(id) => shelfWeb.close(webKey, id)}
        add={{
          label: tr('chat.shelf.addWeb'),
          full: pages.length >= SHELF_WEB_MAX && !pages.some((p) => !p.url) ? tr('chat.shelf.addFull', { n: SHELF_WEB_MAX }) : undefined,
          run: () => {
            setPick('page')
            blankInShelf(webKey)
          }
        }}
      />
      <div className="cs-pages" data-shelf-web="">
        <div className="cs-pages-body" data-fav={fav ? '' : undefined}>
          {pages.map((p) => (
            <div
              key={p.id}
              className="cs-plugin-page cs-page"
              role="tabpanel"
              id={panelDomId(idBase, p.id)}
              aria-labelledby={tabDomId(idBase, p.id)}
              hidden={p.id !== current}
              data-shelf-web-page={p.id}
            >
              {/* selected：露着的那一页可以直接操作、不休眠；藏着的按网页节点同一套离屏计时回收 */}
              {p.url ? (
                <WebView
                  shelf
                  openRef={p.id === current ? openHere : undefined}
                  url={p.url}
                  selected={active && p.id === current}
                  onPage={(patch) => shelfWeb.update(webKey, p.id, patch)}
                />
              ) : (
                <StartPage
                  leafId={leafId}
                  open={pages.map((x) => x.url)}
                  sites={favorites.data?.sites ?? []}
                  active={active && !fav && p.id === current}
                  onGo={(url) => shelfWeb.fill(webKey, p.id, url)}
                />
              )}
            </div>
          ))}
          {fav && (
            <FavoritesPanel
              bare
              list
              visible
              active={active}
              folder={pick}
              onFolder={setPick}
              onOpen={(url) => {
                if (blank) shelfWeb.fill(webKey, blank.id, url)
                else openHere.current?.(url)
                setPick('page')
              }}
              bookmark={null}
              onCloseBookmark={() => {}}
            />
          )}
        </div>
      </div>
      {hosts.strip(<ShelfWebCategories folders={favorites.data?.folders ?? []} value={pick} shown={hosts.shown} onPick={setPick} />)}
      {frameId &&
        hosts.actions(
          <button
            type="button"
            className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost"
            data-shelf-web-act="move"
            aria-label={tr('chat.plug.move')}
            data-tip={tr('chat.plug.move')}
            hidden={!hosts.shown || !!blank}
            onClick={move}
          >
            <CanvasIcon size={14} />
          </button>
        )}
    </>
  )
}
