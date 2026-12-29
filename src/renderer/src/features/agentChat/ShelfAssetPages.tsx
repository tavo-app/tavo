import { useEffect, useId, useRef, useState } from 'react'
import type { AssetItem, AssetProblem, AssetRef } from '../../../../shared/assetTransfer'
import type { AssetFilter } from '../../../../shared/conversationShelf'
import type { OutputKind } from '../../../../shared/turnOutput'
import { outputKindOf } from '../../../../shared/turnOutputOps'
import type { ShelfFeed } from './conversationShelfFeed'
import type { ShelfContext } from '../canvas/placeConversationAsset'
import { placeConversationAsset, stillHere } from '../canvas/placeConversationAsset'
import { useStore } from '../../store'
import { useT } from '../../i18n'
import { ShelfCodeLog } from './ShelfCodeLog'
import type { CrewFileRef } from '../../../../shared/shelfCrew'
import { ChevronLeftIcon, RefreshIcon } from '../../ui/Icons'
import { SwapText } from '../../ui/motion/SwapText'
import { AssetTransferPanel, openFailKey, openFailNote, placedNote, type AssetNote } from './AssetTransferPanel'
import { OutputPreviewBody } from './OutputPreviewDialog'
import { useShelfFullOpen, type FullOpen } from './shelfFullOpen'
import { ShelfTabStrip, panelDomId, tabDomId, type ShelfTab } from './ShelfTabStrip'
import { ProjectFilePage, ProjectFileStart, isProjectFile, projectFileKey, type ProjectFile, type ShelfFile } from './shelfProjectFiles'
import { CREW_TAB, DIR_TAB, NEW_TAB, assetStripIds, sortByKeys, splitAssetOrder } from './shelfTabOrder'
import { closeTarget } from './shelfTabGeometry'
import { useShelfPageSwap } from './shelfPageSwap'
import { ShelfAssetCategories, type ShelfPageHosts } from './ShelfCategories'
const keyOf = (a: ShelfFile) =>
  isProjectFile(a) ? projectFileKey(a.path) : JSON.stringify([a.ref?.moduleId, a.ref?.historyKey, a.ref?.receipt, a.ref?.expectedFile])
/** 「在画布打开」in the full-screen dialog for an asset: the manual hand-off into this Frame (Task 6B) */
type Locate = (ref: AssetRef, say: (m: AssetNote) => void) => Promise<true | string>
function FilePage({
  ctx,
  item,
  open,
  locate
}: {
  ctx: ShelfContext
  item: AssetItem
  open: FullOpen
  locate: Locate
}): JSX.Element {
  const tr = useT(),
    [file, setFile] = useState<{ path: string; at: number; kind: OutputKind } | null>(null),
    [err, setErr] = useState<AssetProblem | null>(null),
    // This tab has no status row of its own: after a hand-off behind a maximized chat the bar says where it went
    [note, setNote] = useState('')
  useEffect(() => {
    let live = true
    if (item.ref && stillHere(ctx))
      void window.api.assetShelf.resolve(ctx.projectId, item.ref).then(
        (r) => {
          if (!live || !stillHere(ctx)) return
          if (r.ok) setFile({ path: r.value.path, at: Date.now(), kind: r.value.kind })
          else setErr(r.reason)
        },
        () => {
          if (live) setErr('unavailable')
        }
      )
    return () => {
      live = false
    }
  }, [ctx, item])
  const ref = item.ref
  const say = (m: AssetNote) =>
    setNote(m === 'placedBehind' || m === 'locatedBehind' ? tr(('chat.shelf.' + m) as 'chat.shelf.placedBehind') : '')
  return (
    <div className="cs-file-page" data-shelf-file={item.title}>
      {file ? (
        <>
          <div className="cs-file-bar">
            <button
              type="button"
              className="ui-btn ui-btn--sm"
              data-shelf-full=""
              onClick={() => ref && open({ path: file.path, title: item.title, kind: file.kind }, () => locate(ref, say))}
            >
              {tr('chat.shelf.openFullShort')}
            </button>
            <span className="cs-file-note" role="status">
              <SwapText text={note} />
            </span>
          </div>
          <OutputPreviewBody output={file} />
        </>
      ) : (
        // A preview that could not be read is an open that failed: its own sentence, not the placement one (final fix B2)
        <p role="status" className="cs-empty">
          {tr(err ? openFailKey(err) : 'chat.assetShelf.loading')}
        </p>
      )}
    </div>
  )
}
export type CrewPreview = { ref: CrewFileRef; name: string; visit: number }
/** 一页画什么：文件页签的条目 / 协作文件 / 都没有 = 目录。退场的旧页拿它离开那一刻的这一份（页签已关也画得出来） */
type AssetPage = { item: ShelfFile | null; crew: CrewPreview | null; fresh: boolean }
function CrewFilePage({ ctx, entry, open }: { ctx: ShelfContext; entry: CrewPreview; open: FullOpen }): JSX.Element {
  const tr = useT(),
    [file, set] = useState<string | null>(null),
    [problem, fail] = useState<AssetProblem | null>(null)
  useEffect(() => {
    let live = true
    window.api.assetShelf.crewFile(ctx, entry.ref).then(
      (r) => {
        if (live && stillHere(ctx)) {
          if (r.ok) set(r.value.path)
          else fail(r.reason)
        }
      },
      () => {
        if (live) fail('unavailable')
      }
    )
    return () => {
      live = false
    }
  }, [ctx, entry])
  return (
    <div className="cs-file-page">
      {file ? (
        <>
          {/* A crew handoff has no canvas hand-off here: the full-screen dialog shows no「在画布打开」(no locate) */}
          <div className="cs-file-bar">
            <button
              type="button"
              className="ui-btn ui-btn--sm"
              data-shelf-full=""
              onClick={() => open({ path: file, title: entry.name, kind: outputKindOf(file) })}
            >
              {tr('chat.shelf.openFullShort')}
            </button>
          </div>
          <OutputPreviewBody output={{ path: file, at: entry.visit }} />
        </>
      ) : (
        <p className="cs-empty" role="status">
          {tr(problem ? openFailKey(problem) : 'chat.assetShelf.loading')}
        </p>
      )}
    </div>
  )
}
export function ShelfAssetPages({
  feed,
  cwd,
  hosts,
  crewPreview,
  returnToCrew,
  active,
  revision,
  libraryTick
}: {
  feed: ShelfFeed
  /** 项目目录：「+」在这里面找文件；没有就不出「+」 */
  cwd?: string
  hosts: ShelfPageHosts
  crewPreview: CrewPreview | null
  returnToCrew: (ref: CrewFileRef) => void
  active: boolean
  revision: number
  libraryTick: number
}): JSX.Element {
  const { ctx, prefs } = feed,
    tr = useT(),
    [filter, setFilter] = useState<AssetFilter | 'code'>(prefs.filter),
    [tabs, setTabs] = useState<ShelfFile[]>(prefs.files),
    [fresh, setFresh] = useState(prefs.fresh),
    [key, select] = useState<string | null>(prefs.file),
    // The heading's refresh: re-read this page's list (the asset receipts or the code log) without a new receipt
    [tick, setTick] = useState(0)
  // Task 6B: every entry on this page opens full screen through one opener; its layer (the dialog, the「预览不了」notice)
  // is rendered once, under the tabs
  const { open, layer, fold } = useShelfFullOpen(ctx)
  // 「在画布打开」in the dialog: the same manual hand-off as the row button — keepMaximized, so a maximized chat stays
  // maximized and the status says the node is behind it. placeConversationAsset already focuses the node when nothing is
  // maximized (no second focus here). A failure stays in the dialog as its sentence — a placement, so the placement wording.
  const locate: Locate = async (ref, say) => {
    const r = await placeConversationAsset(
      ctx,
      ref,
      { kind: 'canvas', frameId: ctx.frameId },
      () => stillHere(ctx),
      { keepMaximized: true }
    )
    if (!r.ok) {
      say(r.reason)
      return tr(('chat.assetShelf.' + r.reason) as 'chat.assetShelf.full')
    }
    say(placedNote(r.value.reused, !!useStore.getState().maximizedNode))
    return true
  }
  // A row click (Q2): the guarded path first (the same resolve as placing — no file kind is refused), then the opener routes it
  // by previewOf. A failure says why in the open-failure words (final fix B2, review M-2: not「Nothing was placed」/「Cannot
  // place here」— nothing was being placed)
  const openAsset = (a: AssetItem, say: (m: AssetNote) => void) => {
    const ref = a.ref
    if (!ref || !stillHere(ctx)) return
    window.api.assetShelf.resolve(ctx.projectId, ref).then(
      (r) => {
        if (!stillHere(ctx)) return
        if (!r.ok) return say(openFailNote(r.reason))
        open({ path: r.value.path, title: a.title, kind: r.value.kind }, () => locate(ref, say))
      },
      () => say(openFailNote('unavailable'))
    )
  }
  // Switching tab (library / a file / the crew file) or filter folds the「预览不了」notice, with its own transition (m4)
  useEffect(() => fold(), [key, filter])
  useEffect(() => {
    if (libraryTick) {
      select(null)
      setFilter('all')
    }
  }, [libraryTick])
  useEffect(() => {
    Object.assign(prefs, { file: key, files: tabs, filter, fresh })
  }, [key, tabs, filter, fresh, prefs])
  const [crewPage, setCrewPage] = useState<CrewPreview | null>(null)
  useEffect(() => {
    if (crewPreview) {
      setCrewPage(crewPreview)
      select(CREW_TAB)
    }
  }, [crewPreview])
  // 连体页签（2026-12-07）：页签顺序写回现有的「已开文件」状态（tabs → prefs.files），不新增存储
  const idBase = useId(),
    pagesHost = useRef<HTMLDivElement>(null),
    // 协作文件页签排在第几个文件页签之前（0 = 紧跟「目录」，就是改版前的位置）；和 crewPage 同寿命，不进 prefs
    [crewAt, setCrewAt] = useState(0)
  const crewSelected = key === CREW_TAB && !!crewPage
  const item = tabs.find((a) => keyOf(a) === key)
  const freshSelected = key === NEW_TAB && fresh
  const pageKey = crewSelected ? CREW_TAB : freshSelected ? NEW_TAB : item ? keyOf(item) : DIR_TAB
  const stripIds = assetStripIds(tabs.map(keyOf), !!crewPage, crewAt, fresh)
  const page: AssetPage = { item: item ?? null, crew: crewSelected ? crewPage : null, fresh: freshSelected }
  const { leaving } = useShelfPageSwap({ host: pagesHost, current: pageKey, data: page, order: stripIds, kind: 'page', active })
  const preview = (a: ShelfFile) => {
    const id = keyOf(a)
    setTabs((prev) => (prev.some((t) => keyOf(t) === id) ? prev : [...prev.slice(-11), a]))
    // 满 12 个时新开一个会丢掉最前面那个：协作页签的「排在第几个文件页签之前」跟着少一格，它和别的页签的相对顺序不变
    if (!tabs.some((t) => keyOf(t) === id) && tabs.length >= 12 && crewAt > 0) setCrewAt((c) => Math.max(0, c - 1))
    select(id)
  }
  // 新页签自己变成选中的那个文件（已经开着的就跳过去）
  const openHere = (f: ProjectFile) => {
    setFresh(false)
    preview(f)
  }
  // 关掉选中的那个：右邻，没有就左邻（左邻是「目录」就回目录）；关的不是选中的，选中不动
  const close = (id: string) => {
    const next = closeTarget(stripIds, id, pageKey)
    if (id === CREW_TAB) {
      setCrewPage(null)
      setCrewAt(0)
    } else if (id === NEW_TAB) setFresh(false)
    else {
      // 关的文件页签在协作页签前面：协作页签的下标跟着减一（用渲染时的 tabs 算，不在 setTabs 更新函数里写别的状态）
      if (tabs.findIndex((t) => keyOf(t) === id) < crewAt) setCrewAt((c) => Math.max(0, c - 1))
      setTabs((prev) => prev.filter((t) => keyOf(t) !== id))
    }
    if (id === pageKey) select(next === DIR_TAB ? null : next)
  }
  const reorder = (ids: string[]) => {
    const next = splitAssetOrder(ids)
    setTabs((prev) => sortByKeys(prev, keyOf, next.fileKeys))
    setCrewAt(next.crewAt)
  }
  // 此刻挂着的页（与下面真正挂页的是同一对：面板看得见时只挂当前页与退场中的旧页）；别的页签不写 aria-controls（终审 M4）
  const mounted = new Set(active ? [pageKey, leaving?.key] : [])
  const stripTabs: ShelfTab[] = stripIds.map((id) => {
    if (id === DIR_TAB)
      return {
        id,
        label: tr('chat.shelf.directory'),
        fixed: true,
        attrs: { 'data-shelf-dir': 'assets', 'data-cs-back': pageKey === DIR_TAB ? undefined : '' },
        noPanel: !mounted.has(id)
      }
    const name = id === NEW_TAB ? tr('chat.shelf.newTab') : id === CREW_TAB ? (crewPage?.name ?? '') : (tabs.find((a) => keyOf(a) === id)?.title ?? '')
    return { id, label: name, closeLabel: tr('chat.dock.close', { name }), noPanel: !mounted.has(id) }
  })
  return (
    <>
      {/* The categories stand in the strip under the rail, the refresh in the panel heading (2026-12-11): the page below is
          all list. A file tab open: no category is on, picking one goes back to the library with it (open tabs stay) */}
      {hosts.strip(
        <ShelfAssetCategories
          value={pageKey === DIR_TAB ? filter : null}
          shown={hosts.shown}
          onPick={(f) => {
            setFilter(f)
            select(null)
          }}
        />
      )}
      {hosts.actions(
        <button
          type="button"
          className="ui-btn ui-btn--sm ui-btn--icon ui-btn--ghost cs-refresh"
          data-shelf-refresh=""
          aria-label={tr('chat.assetShelf.refresh')}
          data-tip={tr('chat.assetShelf.refresh')}
          hidden={!hosts.shown || pageKey !== DIR_TAB}
          onClick={() => setTick((n) => n + 1)}
        >
          <RefreshIcon size={14} />
        </button>
      )}
      <ShelfTabStrip
        name="assets"
        label={tr('chat.shelf.assets')}
        idBase={idBase}
        tabs={stripTabs}
        selected={pageKey}
        onSelect={(id) => select(id === DIR_TAB ? null : id)}
        onClose={close}
        onReorder={reorder}
        add={
          cwd
            ? {
                label: tr('chat.shelf.addFile'),
                run: () => {
                  setFresh(true)
                  select(NEW_TAB)
                }
              }
            : undefined
        }
      />
      <div className="cs-pages">
        {layer}
        <div className="cs-pages-body" ref={pagesHost}>
          {active &&
            // 当前页 + 正在退场的旧页（钩子给的 leaving，多留一个退场时长）。两页按键排序、不按谁在退场：
            // 途中折返时 React 不挪已挂着的页（挪 DOM 会让页里的网页预览重载）
            [leaving, { key: pageKey, data: page }]
              .filter((e): e is { key: string; data: AssetPage } => !!e)
              .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
              .map((e) => (
                <div
                  key={e.key}
                  className="cs-page cs-asset-page"
                  role="tabpanel"
                  id={panelDomId(idBase, e.key)}
                  aria-labelledby={tabDomId(idBase, e.key)}
                  data-cs-page={e.key}
                  data-cs-leaving={e.key === pageKey ? undefined : ''}
                >
                  {e.data.crew ? (
                    <>
                      <button
                        type="button"
                        data-shelf-return-crew=""
                        className="cs-link cs-origin"
                        onClick={() => e.data.crew && returnToCrew(e.data.crew.ref)}
                      >
                        <ChevronLeftIcon size={14} />
                        {tr('chat.workbar.backToRole')}
                      </button>
                      <CrewFilePage key={e.data.crew.visit} ctx={ctx} entry={e.data.crew} open={open} />
                    </>
                  ) : e.data.fresh && cwd ? (
                    <ProjectFileStart cwd={cwd} active={active && e.key === pageKey} onOpen={openHere} />
                  ) : e.data.item && isProjectFile(e.data.item) ? (
                    <ProjectFilePage file={e.data.item} open={open} />
                  ) : e.data.item ? (
                    <FilePage key={e.key + ':' + revision} ctx={ctx} item={e.data.item} open={open} locate={locate} />
                  ) : (
                    <div className="cs-library cs-asset-library">
                      {/* Task 6A: no project boxes here (Q3 = only in the shelf). Task 6B: a row click opens it full screen (the eye
                          button still previews it in this panel); `refresh` alone resets the status row (6A review M1) */}
                      {filter === 'code' ? (
                        <ShelfCodeLog feed={feed} revision={revision + tick} open={open} />
                      ) : (
                        <AssetTransferPanel
                          ctx={ctx}
                          filter={filter}
                          revision={revision + tick}
                          refresh={tick}
                          variant="shelf"
                          onPreview={preview}
                          onOpen={openAsset}
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
        </div>
      </div>
    </>
  )
}
