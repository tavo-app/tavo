import type { ReactNode } from 'react'
import { useT } from '../../i18n'
import type { AssetFilter, PlanFilter } from '../../../../shared/conversationShelf'
import type { CrewFilter } from '../../../../shared/shelfCrew'
import type { FavoriteFolder } from '../../../../shared/browserFavorites'
import { favoriteFolderName, favoriteFolderShort } from '../web/favoriteFolderName.ts'
import { BellIcon, BriefcaseIcon, CheckIcon, ClockIcon, CodeIcon, FileIcon, GlobeIcon, GridIcon, ImageIcon, ListIcon, PaletteIcon, PlayIcon, PlugIcon, ServerIcon, SparkleIcon, StarIcon, SyncIcon } from '../../ui/Icons'

/** Where a page's controls outside its own section go: the strip under the rail and the panel heading's action slot. Both are
 *  elements of the panel (.cs-window), so ConversationShelf places the content in them; `shown` = this page is on screen */
export interface ShelfPageHosts {
  strip(content: ReactNode): ReactNode
  actions(content: ReactNode): ReactNode
  shown: boolean
}
export interface ShelfCategory<K extends string> {
  id: K
  icon: ReactNode
  /** Fits the 40px button (conversationShelf.css .cs-cats) */
  label: string
  /** The full name: tooltip and screen readers */
  name: string
}
/**
 * The categories of a directory, upright in the strip under the rail (2026-12-11). `value` null = the directory is not the
 * page on screen (a file or a plugin is), so nothing is selected; picking one goes back to it.
 */
export function ShelfCategories<K extends string>({
  attr,
  items,
  value,
  shown,
  onPick
}: {
  attr: 'data-shelf-filter' | 'data-plugin-filter' | 'data-shelf-fav' | 'data-crew-filter' | 'data-plan-filter'
  items: readonly ShelfCategory<K>[]
  value: K | null
  shown: boolean
  onPick(id: K): void
}): JSX.Element {
  const tr = useT()
  return (
    // data-few (3 or 4): so few keep their labels in a lower strip than five do (conversationShelf.css, the container queries)
    <div className="cs-cats" role="group" aria-label={tr('chat.shelf.categories')} data-few={items.length < 5 ? items.length : undefined} hidden={!shown}>
      {items.map((c) => (
        <button
          key={c.id}
          type="button"
          {...{ [attr]: c.id }}
          aria-pressed={value === c.id}
          aria-label={c.name}
          data-tip={c.name}
          onClick={() => onPick(c.id)}
        >
          {c.icon}
          <small aria-hidden="true">{c.label}</small>
        </button>
      ))}
    </div>
  )
}

export type PluginFilter = 'all' | 'used' | 'attached'
/** The plugin directory's categories; which one is on stays ConversationShelf's state (it filters ShelfPluginPages' list) */
export function ShelfPluginCategories(p: {
  value: PluginFilter | null
  shown: boolean
  onPick(id: PluginFilter): void
}): JSX.Element {
  const tr = useT()
  const items: ShelfCategory<PluginFilter>[] = [
    { id: 'all', icon: <GridIcon size={16} />, label: tr('chat.shelf.all'), name: tr('chat.shelf.all') },
    { id: 'used', icon: <ClockIcon size={16} />, label: tr('chat.shelf.usedFilter'), name: tr('chat.shelf.usedFilter') },
    { id: 'attached', icon: <PlugIcon size={16} />, label: tr('chat.shelf.attachedShort'), name: tr('chat.shelf.attachedFilter') }
  ]
  return <ShelfCategories attr="data-plugin-filter" items={items} value={p.value} shown={p.shown} onPick={p.onPick} />
}

/** The asset directory's categories: a personal chat's page and a Bot's use the same five */
export function ShelfAssetCategories(p: {
  value: AssetFilter | 'code' | null
  shown: boolean
  onPick(id: AssetFilter | 'code'): void
}): JSX.Element {
  const tr = useT()
  const items: ShelfCategory<AssetFilter | 'code'>[] = [
    { id: 'all', icon: <GridIcon size={16} />, label: tr('chat.shelf.all'), name: tr('chat.shelf.all') },
    { id: 'code', icon: <CodeIcon size={16} />, label: tr('chat.shelf.codeShort'), name: tr('chat.workbar.code') },
    { id: 'docs', icon: <FileIcon size={16} />, label: tr('chat.shelf.docsShort'), name: tr('chat.shelf.docs') },
    { id: 'web', icon: <GlobeIcon size={16} />, label: tr('chat.shelf.web'), name: tr('chat.shelf.web') },
    { id: 'media', icon: <ImageIcon size={16} />, label: tr('chat.shelf.mediaShort'), name: tr('chat.shelf.media') }
  ]
  return <ShelfCategories attr="data-shelf-filter" items={items} value={p.value} shown={p.shown} onPick={p.onPick} />
}

/** The crew page's categories, a personal chat's and a Bot's; what falls in each is shared/shelfCrew.ts crewFits */
export function ShelfCrewCategories(p: { value: CrewFilter; shown: boolean; onPick(id: CrewFilter): void }): JSX.Element {
  const tr = useT()
  const items: ShelfCategory<CrewFilter>[] = [
    { id: 'all', icon: <GridIcon size={16} />, label: tr('chat.shelf.all'), name: tr('chat.shelf.all') },
    { id: 'doing', icon: <SyncIcon size={16} />, label: tr('chat.shelf.crewDoingShort'), name: tr('chat.shelf.crewDoing') },
    { id: 'asking', icon: <BellIcon size={16} />, label: tr('chat.shelf.crewAskingShort'), name: tr('chat.shelf.crewAsking') },
    { id: 'done', icon: <CheckIcon size={16} />, label: tr('chat.shelf.crewDoneShort'), name: tr('chat.shelf.crewDone') }
  ]
  return <ShelfCategories attr="data-crew-filter" items={items} value={p.value} shown={p.shown} onPick={p.onPick} />
}

/** The checklist page's: which steps, and the earlier checklists (they were a row under the list; a Bot has none) */
export function ShelfPlanCategories(p: { value: PlanFilter; history: boolean; shown: boolean; onPick(id: PlanFilter): void }): JSX.Element {
  const tr = useT()
  const items: ShelfCategory<PlanFilter>[] = [
    { id: 'all', icon: <GridIcon size={16} />, label: tr('chat.shelf.all'), name: tr('chat.shelf.all') },
    { id: 'todo', icon: <ListIcon size={16} />, label: tr('chat.shelf.planTodoShort'), name: tr('chat.shelf.planTodo') },
    { id: 'done', icon: <CheckIcon size={16} />, label: tr('chat.shelf.planDoneShort'), name: tr('chat.shelf.planDone') }
  ]
  if (p.history)
    items.push({ id: 'history', icon: <ClockIcon size={16} />, label: tr('chat.shelf.planHistoryShort'), name: tr('chat.shelf.planHistory') })
  return <ShelfCategories attr="data-plan-filter" items={items} value={p.value} shown={p.shown} onPick={p.onPick} />
}

/** What the browser page shows: the open web page, all favourites ('') or one folder */
export type WebPick = 'page' | '' | string
const FOLDER_ICON: Record<string, ReactNode> = {
  motion: <SparkleIcon size={16} />,
  design: <PaletteIcon size={16} />,
  office: <BriefcaseIcon size={16} />,
  servers: <ServerIcon size={16} />,
  media: <PlayIcon size={16} />,
  spec: <FileIcon size={16} />,
  dev: <CodeIcon size={16} />
}
/** The browser's strip (2026-12-28): back to the web page, then the favourites and their folders (they were a row across the top of
 *  the page). A folder the user made keeps the sticker they picked for it. */
export function ShelfWebCategories(p: {
  folders: readonly FavoriteFolder[]
  value: WebPick
  shown: boolean
  onPick(id: WebPick): void
}): JSX.Element {
  const tr = useT()
  const items: ShelfCategory<WebPick>[] = [
    { id: 'page', icon: <GlobeIcon size={16} />, label: tr('chat.shelf.webPageShort'), name: tr('chat.shelf.webPage') },
    { id: '', icon: <StarIcon size={16} />, label: tr('chat.shelf.favShort'), name: tr('web.fav.all') },
    ...p.folders.map((f) => ({
      id: f.id,
      icon: (f.builtin && FOLDER_ICON[f.id]) || <span className="cs-cat-sticker" aria-hidden="true">{f.sticker}</span>,
      label: favoriteFolderShort(tr, f),
      name: favoriteFolderName(tr, f)
    }))
  ]
  return <ShelfCategories attr="data-shelf-fav" items={items} value={p.value} shown={p.shown} onPick={p.onPick} />
}

/** Things to do rather than categories (the terminal's clear / restart), in the same strip: same buttons, none of them ever selected */
export function ShelfStripActions({
  attr,
  label,
  items,
  shown
}: {
  attr: 'data-shelf-term-act'
  label: string
  items: readonly (ShelfCategory<string> & { run(): void })[]
  shown: boolean
}): JSX.Element {
  return (
    <div className="cs-cats" role="group" aria-label={label} hidden={!shown}>
      {items.map((c) => (
        <button key={c.id} type="button" {...{ [attr]: c.id }} aria-label={c.name} data-tip={c.name} onClick={c.run}>
          {c.icon}
          <small aria-hidden="true">{c.label}</small>
        </button>
      ))}
    </div>
  )
}
