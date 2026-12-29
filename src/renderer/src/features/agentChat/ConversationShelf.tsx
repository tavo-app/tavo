import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref
} from 'react'
import { createPortal } from 'react-dom'
import { usePopOrigin } from '../../ui/popOrigin.ts'
import { usePresence } from '../../ui/usePresence'
import { aimFocusedRow } from '../../ui/slideHighlight'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter'
import type { PluginInfo } from '../../../../shared/types'
import {
  railAfter,
  moreUnread,
  planMeterText,
  shelfView,
  shelfHasFin,
  onRail,
  type RailState,
  type PlanFilter,
  type ShelfView,
  type ShelfGroup
} from '../../../../shared/conversationShelf'
import { useT } from '../../i18n'
import {
  CheckIcon,
  CloseIcon,
  FilesIcon,
  GlobeIcon,
  ChevronDownIcon,
  MoreIcon,
  ListIcon,
  PlugIcon,
  TerminalIcon,
  UsersIcon
} from '../../ui/Icons'
import { ShelfWebPages } from './ShelfWebPages'
import { useSubscription } from '../../ui/effects'
import { blankInShelf, shelfWeb, shelfWebKeyOf, useShelfWeb } from './shelfWeb.ts'
import { ShelfTerminal, TermMark, useQuickTermMark } from './ShelfTerminal'
import { stillHere } from '../canvas/placeConversationAsset'
import { PluginLogo } from '../canvas/pluginLogos'
import { ShelfPlanHistory } from './ShelfPlanHistory'
import { BoardSketch, ShelfCrewPanel, useShelfCrew } from './ShelfCrewPanel'
import { ShelfAssetPages, type CrewPreview } from './ShelfAssetPages'
import { ShelfPluginPages } from './ShelfPluginPages'
import { ShelfPluginStart, type ShelfPluginAdd } from './ShelfPluginStart'
import { NEW_TAB } from './shelfTabOrder'
import { ShelfCrewCategories, ShelfPlanCategories, ShelfPluginCategories, type ShelfPageHosts } from './ShelfCategories'
import { ShelfGroupSwap } from './shelfPageSwap.ts'
import { crewAsking, type CrewFileRef, type CrewFilter } from '../../../../shared/shelfCrew'
import { ShelfFeed, ShelfUiFeed } from './conversationShelfFeed'
import { PaneAsideContext } from './PaneAsideContext'
import { revealShelfFor, type ShelfAnchor } from './shelfReveal'
import {
  pluginPageKind,
  shelfPanelKind,
  useShelfPanelResize,
  useShelfPanelSize,
  useShelfSizeGlide
} from './shelfPanelSize'
import { dockWheelReleasesToContent, scrollNodeOf } from './planDockWheel'
import { useCanvasWheelPassthrough } from '../canvas/wheelPassthrough'
import { useShelfOutside, useShelfPeek } from './shelfQuiet.ts'
import { followRailPointer, railPointerKind, useMeterTypeFlip, useShelfRailMotion } from './shelfRailMotion'
import { effectiveChatTier, loadChatTier, subscribeChatTier } from '../../chatSizeDom'
import { chatHasPlugin } from '../plugins/autoOpenPanel'
import { DOCK_FLASH_EVENT, type DockFlashDetail } from './pluginPanelEntry'
import { dockPanelOf, type DockTab } from './pluginDock'
import type { PlanSummary, PlanState } from './planSide'
import { RollingNumber } from '../../ui/motion/RollingNumber.tsx'
import { SmoothWidth } from '../../ui/motion/SmoothWidth.tsx'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { SectionBoundary } from '../../ui/SectionBoundary'
import './conversationShelf.css'

type Props = {
  feed: ShelfFeed
  cwd: string
  sid?: string
  shown: boolean
  max: boolean
  plan: PlanSummary | null
  state: PlanState
  planContent: ReactNode
  ids: readonly string[]
  closed?: readonly string[]
  infos: readonly PluginInfo[]
  tabs: DockTab[]
  renderPlugin: (tab: DockTab) => ReactNode
  openPlugin: (id: string) => void
  closePlugin: (id: string) => void
  more: (id: string) => ReactNode
  extras: ReactNode
  /** 插件页的「+」怎么接；不给就没有「+」 */
  pluginAdd?: ShelfPluginAdd
}
/** 协作页的分类归 ConversationShelf 放，页面自己按选中的那一类筛；页面要把人带到某一位时也由它改回「全部」 */
export type CrewHosts = Pick<ShelfPageHosts, 'actions' | 'shown'> & { filter: CrewFilter; onFilter: (f: CrewFilter) => void }
type CustomPages = {
  crew: (hosts: CrewHosts) => ReactNode; assets: (hosts: ShelfPageHosts) => ReactNode; planEmpty?:string
  /** 这段对话真用过的插件；接入的走 ids。只列名字：面板归个人对话，这里点不开 */
  usedPlugins: readonly string[]
  /** 有几位成员停下来等用户（窄轨上的提醒色圆点） */
  asking?: number
}
/** Share the rail, panel, motion, focus, attention ledger and persisted sizing, not personal-chat IPC authority. */
type SurfaceProps = Omit<Props,'feed'|'cwd'> & {
  feed:ShelfUiFeed; leafId:string; owner:string; history:string; anchor?:ShelfAnchor
  crew:ReturnType<typeof useShelfCrew>|null; pages?:CustomPages; insetSplit?:boolean; dismissPanelRef?:Ref<()=>void>
  /** 快捷终端起在哪个目录：这个对话的项目目录，个人对话与 Bot 对话（2026-12-28 起）都给；给了窄轨「更多」里才有「终端」钮 */
  termCwd?:string
}
export function ConversationShelf(p:Props):JSX.Element {
  useSyncExternalStore(p.feed.subscribe,p.feed.snapshot)
  const crew=useShelfCrew(p.feed,p.cwd,p.sid,p.shown),ctx=p.feed.ctx
  return <ShelfSurface {...p} leafId={ctx.leafId} owner={ctx.moduleId} history={ctx.historyKey} anchor={ctx} crew={crew} termCwd={p.cwd}/>
}
type SuppliedProps = Pick<SurfaceProps,'feed'|'leafId'|'owner'|'history'|'anchor'|'shown'|'max'|'state'|'plan'|'planContent'|'insetSplit'|'dismissPanelRef'|'ids'|'infos'|'termCwd'|'pluginAdd'> & { pages:CustomPages }
const NO_TABS:DockTab[] = []
const none = () => null
export function SuppliedConversationShelf(p:SuppliedProps):JSX.Element {
  useSyncExternalStore(p.feed.subscribe,p.feed.snapshot)
  return <ShelfSurface {...p} crew={null} tabs={NO_TABS} renderPlugin={none} openPlugin={none} closePlugin={none} more={none} extras={null}/>
}
function ShelfSurface({
  feed,leafId,owner,history,anchor,crew,pages,insetSplit,dismissPanelRef,sid,shown,max,plan,state,planContent,
  ids,closed,infos,tabs,renderPlugin,openPlugin,closePlugin,more,extras,termCwd,pluginAdd
}: SurfaceProps): JSX.Element | null {
  const personal = feed instanceof ShelfFeed ? feed : null
  const tr = useT(),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null)
  // The pane's own aside slot (PaneView, features/workspace/paneAside.ts): same box as the chat, carried by the
  // layer transform — no measuring, no per-frame writes. The element is stable for the leaf's lifetime.
  const { el: aside, setShelfOpen } = useContext(PaneAsideContext)
  const [rail, setRail] = useState<RailState>({
    expanded: false,
    group: null
  })
  const { expanded, group } = rail
  const view = shelfView(rail)
  // 这段对话打开的网页。「网页」钮常驻（2026-12-28 起，之前有网页才出）：一个都没有时点它，直接开一个新页签
  const webKey = shelfWebKeyOf(owner, history),
    web = useShelfWeb(webKey)
  const { nav, arm } = useShelfRailMotion(shown, expanded, view)
  // 「更多」expands the asset / plugin / crew shortcuts in the rail itself (Task 5, 2026-11-30: no directory any more).
  // MotionDisclosure mounts them only after its own effect, so a keyboard expand can't focus the first one from a layout
  // effect here: the request waits in `pendingFocus` and the first shortcut's stable callback ref takes it on mount.
  const squaresId = useId(),
    planListId = useId(),
    planEmptyId = useId(),
    planNoneId = useId(),
    pendingFocus = useRef(false)
  const firstSquare = useCallback((el: HTMLButtonElement | null) => {
    if (el && pendingFocus.current) {
      pendingFocus.current = false
      el.focus({ preventScroll: true })
    }
  }, [])
  const [crewReturn, setCrewReturn] = useState<CrewFileRef | null>(null)
  // Maximized, the canvas's Escape (leave maximize) yields to any [data-esc-claim]. The shelf only takes an Escape
  // pressed inside it (Ruling 20), so it claims only while focus is inside — otherwise an Escape in the chat would neither
  // reach the shelf nor leave maximize. Focus is tracked by the DOM, not React (final review I-1): see the effect below
  const [focusInside, setFocusInside] = useState(false)
  const claimEsc = shown && max && !!(group || expanded)
  const [crewPreview, setCrewPreview] = useState<CrewPreview | null>(null)
  // Same subscription as the settings page's size picker: the effective tier, also when the display decides it
  const tier = useSyncExternalStore(subscribeChatTier, () => effectiveChatTier(loadChatTier())),
    meterRef = useRef<HTMLSpanElement>(null)
  const hasCrew = !!pages || !!crew?.batches.length
  // 「终端」排在插件后面、协作前面：协作只在有派发证据时才出现、照旧总在最后，终端钮的位置不随它变
  const hasTerm = termCwd !== undefined
  const groups = (['assets', 'plugins', 'term', 'crew'] as const).filter(
    (g) => (g !== 'term' || hasTerm) && (g !== 'crew' || hasCrew)
  )
  // 快捷终端的小记号（转圈 = 有命令在跑；蓝点 = 人不在终端页时跑完了）：「更多」收着挂在「更多」上，展开后挂在「终端」钮上
  const termMark = useQuickTermMark(hasTerm ? leafId : null)
  const secondaryUnread = moreUnread(feed.unread, hasCrew)
  // 成员停下来等用户时，「协作」与收起来的「更多」亮提醒色圆点，处理完才灭（不是看过就灭的那种）
  const asking = pages?.asking ?? (crew ? crewAsking(crew.batches) : 0)
  const withAsking = (text: string): string => (asking ? text + ' · ' + tr('teamUi.tree.statWaiting', { n: asking }) : text)
  const motion = usePresence(view !== null)
  const [lastView, setLastView] = useState<ShelfView | null>(null)
  // The panel sits next to the rail: nearer while the rail is in its quiet (folded, narrow) state. Kept through the exit,
  // so folding and closing in one go doesn't slide the panel that is fading out
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    if (view) {
      setLastView(view)
      setNarrow(!expanded)
    }
  }, [view, expanded])
  // The checklist opened by hovering the quiet ring (shelfQuiet.ts): a preview that goes when the pointer does, until it is
  // pinned. Nothing renders from it, so a ref
  const peek = useRef(false)
  const viewGroup = view ?? (motion.mounted ? lastView : null)
  // The strip under the rail (categories) and the heading's action slot: ShelfAssetPages keeps its own filter and refresh and
  // hands the buttons over to be placed there. A Bot's shelf has the same strip (2026-12-23)
  const fin = shelfHasFin(viewGroup)
  const [stripHost, setStripHost] = useState<HTMLElement | null>(null),
    [actionsHost, setActionsHost] = useState<HTMLElement | null>(null)
  const placeIn = (host: HTMLElement | null) => (content: ReactNode) => (host ? createPortal(content, host) : null)
  const [visitedCrew, visitCrew] = useState(false)
  const [visitedPlan, visitPlan] = useState(false),
    [visitedAssets, visitAssets] = useState(false),
    [visitedTerm, visitTerm] = useState(false),
    [visitedWeb, visitWeb] = useState(false)
  const [opened, setOpened] = useState<string[]>(feed.prefs.opened),
    [selected, setSelected] = useState<string | null>(feed.prefs.plugin),
    // 插件页的新页签：选中它时 selected = NEW_TAB，别处一换选中就自然离开它；不记进 prefs
    [pluginNew, setPluginNew] = useState(false)
  const [pluginFilter, setPluginFilter] = useState(feed.prefs.pluginFilter),
    [libraryTick, resetLibrary] = useState(0)
  // These two start over at「全部」each time their page opens: a filter left on would hide the member who just stopped to ask
  const [crewFilter, setCrewFilter] = useState<CrewFilter>('all'),
    [planFilter, setPlanFilter] = useState<PlanFilter>('all')
  useEffect(() => {
    Object.assign(feed.prefs, { opened, plugin: selected === NEW_TAB ? null : selected, pluginFilter })
  }, [feed, opened, selected, pluginFilter])
  useEffect(() => {
    const keep = (id: string) => ids.includes(id) && !closed?.includes(id)
    const rest = opened.filter(keep)
    if (rest.length !== opened.length) setOpened(rest)
    if (selected && selected !== NEW_TAB && !keep(selected)) {
      const at = opened.indexOf(selected)
      setSelected(rest[Math.min(Math.max(0, at), rest.length - 1)] ?? null)
    }
  }, [ids, closed, opened, selected])
  const lastIds = useRef(ids)
  useEffect(() => {
    for (const id of ids) if (personal && !lastIds.current.includes(id)) feed.note('plugins', 'attached:' + id)
    lastIds.current = ids
  }, [feed, personal, ids])
  const [usageError, setUsageError] = useState(false)
  const panel = useRef<HTMLElement>(null)
  usePopOrigin(panel, view !== null)
  // `aside` too: the root first renders once PaneView hands over its slot (one render after the chat mounts). The
  // shortcuts' inert / aria-hidden belong to their MotionDisclosure.
  useLayoutEffect(() => {
    if (root.current) root.current.inert = !shown
    if (panel.current) panel.current.inert = !view || !shown
  }, [shown, view, aside])
  // Is focus inside the shelf — by the DOM (final review I-1): the checklist list is PlanCard's, portalled in from the
  // chat's own React tree, and React focus events follow the component tree, so its buttons never reached a React
  // onFocus / onBlur here (an Escape after「查看详情」went to the canvas; rail → list → composer kept the claim). focusin is
  // heard on the document, so focus arriving anywhere counts, also straight from a button that was unmounted under it; a
  // focusout to nowhere (relatedTarget null: the window lost focus, the focused button went away or inert) is checked again
  // in the next task against document.activeElement (T5-r1). Only while the claim can matter (maximized, something open),
  // starting from where focus is right then.
  useEffect(() => {
    const el = root.current
    if (!el || !claimEsc) {
      setFocusInside(false)
      return
    }
    let recheck = 0
    const sync = () => setFocusInside(el.contains(document.activeElement))
    const into = (e: FocusEvent) => {
      clearTimeout(recheck)
      setFocusInside(e.target instanceof Node && el.contains(e.target))
    }
    const out = (e: FocusEvent) => {
      clearTimeout(recheck)
      if (e.relatedTarget === null) recheck = window.setTimeout(sync)
    }
    sync()
    document.addEventListener('focusin', into, true)
    el.addEventListener('focusout', out)
    return () => {
      clearTimeout(recheck)
      document.removeEventListener('focusin', into, true)
      el.removeEventListener('focusout', out)
    }
  }, [claimEsc, aside])
  const liveTabs = tabs.filter((t) => opened.includes(t.id)),
    currentTab = liveTabs.find((t) => t.id === selected) ?? null,
    current = currentTab?.id ?? (selected === NEW_TAB && pluginNew ? NEW_TAB : null)
  // Q1 = B (2026-11-29): the user's own open, from no panel to a panel, not maximized, may slide the camera once so the
  // panel is fully shown (shelfReveal.ts measures, this component never does). Automatic opens,
  // restored history and switching between open panels never call it. The box is the one of the kind about to open
  // (its remembered size, Task 4B). Expanding「更多」opens no panel and never calls it (Task 5); a shortcut picked from it
  // is the open.
  const opening = useRef({ view, max, tab: currentTab, tabs, infos })
  useLayoutEffect(() => {
    opening.current = { view, max, tab: currentTab, tabs, infos }
  })
  // A DOCK_FLASH may name a plugin whose tab is not listed (just attached, or a closed tab being reopened): its page id
  // then comes from the plugin's panels (same pick as dockTabsOf), or the remembered page of that plugin — never the
  // plugin directory's size (review 4B M-2)
  const flashKind = (id: string): string => {
    const tab = opening.current.tabs.find((t) => t.id === id),
      info = opening.current.infos.find((i) => i.id === id)
    return pluginPageKind(id, tab?.panelId ?? (info ? dockPanelOf({ ...info, enabled: true }) : null))
  }
  // Opening the plugins group with unread news shows its directory (pick clears the selection), otherwise the open tab
  const kindOf = useCallback(
    (g: ShelfGroup) => shelfPanelKind(g, g === 'plugins' && !feed.unread.has('plugins') ? opening.current.tab : null),
    [feed]
  )
  const revealOnOpen = useCallback(
    (kind: string | null) => {
      // Hovering never moves the camera; clicking the ring to keep that preview is the user's own open
      if (anchor && (opening.current.view === null || peek.current) && !opening.current.max) revealShelfFor(anchor, kind, shelfHasFin(kind))
    },
    [anchor]
  )
  // Task 14 (Ruling P10): only the user's own switch on the rail (click or keyboard) plays the panel's group swap
  // (ShelfGroupSwap); automatic switches (a plugin flash, a crew file opening its asset page) land directly
  const switchByUser = useRef(false)
  const pick = useCallback(
    (g: ShelfGroup | null, byUser = false) => {
      switchByUser.current = byUser
      if (byUser && g) revealOnOpen(kindOf(g))
      peek.current = false
      arm(byUser ? g : null)
      if (g && feed.unread.has(g)) {
        if (g === 'assets') resetLibrary((n) => n + 1)
        if (g === 'plugins') {
          setSelected(null)
          setPluginFilter('all')
        }
      }
      if (g !== opening.current.view) {
        if (g === 'crew') setCrewFilter('all')
        if (g === 'plan') setPlanFilter('all')
      }
      feed.select(g)
      setRail((s) => railAfter(s, g))
      if (g) {
        if (g === 'crew') visitCrew(true)
        if (g === 'plan') visitPlan(true)
        if (g === 'assets') visitAssets(true)
        if (g === 'term') visitTerm(true)
        if (g === 'web') {
          visitWeb(true)
          if (!shelfWeb.of(webKey).pages.length) blankInShelf(webKey)
        }
      }
    },
    [feed, arm, revealOnOpen, kindOf, webKey]
  )
  // Task 4B (Q4, 2026-11-30): the panel's size is the user's per kind (all chats share it), dragged by the bottom-right
  // handle (shelfPanelSize.ts holds the pointer logic and the storage). Maximized: no handle, no remembered size — the
  // maximized rule (and its composer clearance) owns the size. No panel has no kind.
  const sizeKind = shelfPanelKind(viewGroup, currentTab),
    userSize = useShelfPanelSize(max ? null : sizeKind),
    glide = useShelfSizeGlide(motion.mounted),
    resize = useShelfPanelResize({ root, panel, kind: max ? null : sizeKind, owned: userSize })
  // An open panel means the chat is in use: PaneView keeps it live (no low-zoom LOD) while the slot exists, and lifts the
  // slot one layer so a neighbour's rail never draws over the panel (Ruling 19, paneAside.ts ASIDE_Z_OPEN). Through the
  // exit animation too: dropping the layer at the start of the exit would put the closing panel under that rail
  const panelUp = (!!view || motion.mounted) && shown
  useEffect(() => {
    setShelfOpen(panelUp)
    return () => setShelfOpen(false)
  }, [panelUp, setShelfOpen])
  // The slot is not inside `.pane`, so PaneView's wheel passthrough never sees it. Over the open panel every scroll is the
  // panel's, also at the end of its list and where nothing scrolls (user 2026-12-10: reading to the end must not start
  // moving the canvas); over the rail it drives the canvas, like the docked checklist card (planDockWheel.ts). Pinching
  // still zooms the canvas. Waits for the slot (the root only renders inside it); maximized, wheelOwner already gives it to
  // the content
  useCanvasWheelPassthrough(
    root,
    shown && !!aside && !insetSplit,
    (e) =>
      !!panel.current?.contains(e.target as Node) ||
      dockWheelReleasesToContent(scrollNodeOf(e.target as HTMLElement), (n) => n.raw === root.current, e.deltaY)
  )
  // Quiet again as soon as the user goes back to anything else (user 2026-12-10): panel and options fold together. Focus
  // is wherever that press puts it
  useShelfOutside(root, shown && (expanded || !!group), () => {
    pendingFocus.current = false
    pick(null)
    setRail({ expanded: false, group: null })
  })
  useShelfPeek(root, panel, shown && !!aside, {
    can: () => !expanded && !group,
    peeking: () => peek.current,
    show: () => {
      pick('plan')
      peek.current = true
    },
    hide: () => pick(null),
    pin: () => {
      peek.current = false
    }
  })
  useEffect(() => {
    if (!shown) {
      pendingFocus.current = false
      pick(null)
      setRail({ expanded: false, group: null })
    } else feed.select(group)

    return () => {
      feed.select(null)
    }
  }, [shown, pick, feed])
  useEffect(() => {
    if (shown && group === 'crew' && !hasCrew) pick(null)
  }, [shown, group, hasCrew, pick])
  // 浏览器页：用户点了对话里的网址 → 展开到它；最后一个网页关掉 → 面板跟着收；人就在这一页 → 灭点
  useSubscription(
    shelfWeb.follow,
    () => {
      const now = shelfWeb.of(webKey)
      if (!shown) return
      if (now.reveal && group !== 'web') {
        revealOnOpen('web')
        pick('web')
      } else if (group === 'web' && !now.pages.length) pick(null)
      else if (group === 'web' && (now.unread || now.reveal)) shelfWeb.seen(webKey)
    },
    `${shown}|${group}|${webKey}`
  )
  // The picked steps are none: said under the list's own head. Kept for the fold, so the words don't change on the way out
  const planNone = plan && (planFilter === 'done' ? !plan.done : planFilter === 'todo' && plan.done >= plan.total) ? planFilter : null
  const [lastNone, setLastNone] = useState<PlanFilter>('todo')
  if (planNone && planNone !== lastNone) setLastNone(planNone)
  const planStamp =
    state === 'unknown'
      ? undefined
      : plan
        ? JSON.stringify([plan.planId, plan.version, plan.done, plan.total, plan.tone])
        : 'none'
  // History changes only when a checklist leaves「in progress」: a new one (createPlan archives the old) or none any more —
  // not on every tick, so the history row re-reads on the checklist's identity
  const historyStamp = state === 'unknown' ? undefined : plan ? plan.planId : 'none'
  const lastPlan = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (planStamp === undefined) return
    if (lastPlan.current !== undefined && lastPlan.current !== planStamp) feed.note('plan', planStamp)
    lastPlan.current = planStamp
  }, [feed, planStamp])
  const remember = useCallback(
    (id: string) => setOpened((prev) => (prev.includes(id) ? prev : [...prev, id])),
    []
  )
  useEffect(() => {
    if (!personal) return
    const flash = (e: Event) => {
      const d = (e as CustomEvent<DockFlashDetail>).detail
      if (d?.leafId !== leafId) return
      const attached = d.id !== 'plan' && chatHasPlugin(leafId, d.id)
      if (attached) remember(d.id)
      if (!d.reveal && attached) feed.note('plugins', 'panel:' + d.id)
      if (!d.reveal || !stillHere(personal.ctx) || (d.id !== 'plan' && !attached)) return
      // `reveal` = the user clicked an entry (badge, chip, link): their own open, same reveal as the rail.
      // Without it (AI / tool-call opens) the panel only lights up and the camera stays.
      revealOnOpen(d.id === 'plan' ? 'plan' : flashKind(d.id))
      if (d.id === 'plan') {
        pick('plan')
        setPlanFilter('all') // Already open on「做完」or「历史」: what the entry points at must be on screen
      } else {
        pick('plugins') // Opening an unread directory clears selection; select the requested tab last.
        setSelected(d.id)
      }
    }
    window.addEventListener(DOCK_FLASH_EVENT, flash)
    return () => window.removeEventListener(DOCK_FLASH_EVENT, flash)
  }, [personal, leafId, feed, pick, remember, revealOnOpen])
  useEffect(() => {
    if (!personal || group !== 'plugins' || !shown) return
    let live = true
    setUsageError(false)
    void window.api.assetShelf.usage(personal.ctx).then(
      (r) => {
        if (!live || !stillHere(personal.ctx)) return
        if (!r.ok) {
          setUsageError(r.reason !== 'missing')
          return
        }
        personal.history([
          ...r.value.ids,
          ...infos
            .filter((i) => r.value.servers.some((s) => s === i.name || Object.hasOwn(i.mcpServers ?? {}, s)))
            .map((i) => i.id)
        ])
      },
      () => {
        if (live) setUsageError(true)
      }
    )
    return () => {
      live = false
    }
  }, [personal, group, shown, infos])
  const fold = () => {
    // 「更多」only expands / folds the rail in place (Task 5): it opens no panel, so it never moves the camera. Folding
    // hands focus to the trigger first when it sits on a shortcut (or in the asset / plugin / crew panel this closes):
    // those go inert in the commit and focus would fall to the page.
    if (expanded) {
      pendingFocus.current = false
      const active = document.activeElement
      if (
        active &&
        (document.getElementById(squaresId)?.contains(active) ||
          (group && !onRail(group) && panel.current?.contains(active)))
      )
        trigger.current?.focus({ preventScroll: true })
    }
    // A checklist that was only being previewed goes: the click asked for the options
    if (peek.current) pick(null)
    arm('more')
    if (expanded && !onRail(group)) feed.select(null)
    setRail((s) => railAfter(s, 'more'))
  }
  const foldToTrigger = () => {
    fold()
    trigger.current?.focus({ preventScroll: true })
  }
  // Reversing a fold mid-exit keeps the shortcuts mounted (their ref is not called again): take a keyboard request here
  useLayoutEffect(() => {
    if (expanded && pendingFocus.current)
      firstSquare(document.getElementById(squaresId)?.querySelector<HTMLButtonElement>('button') ?? null)
  }, [expanded, squaresId, firstSquare])
  // Focus the new, committed view, never a hidden shortcut from the outgoing one.
  const focusIn = (selector: string, expected: ShelfView | null) => {
    const from = document.activeElement
    requestAnimationFrame(() => {
      const el = root.current
      if (!el || el.dataset.panel !== (expected ?? '') || el.inert) return
      // A closing view can drop focus to body. A different focused control is a newer choice.
      const active = document.activeElement
      if (active !== from && active !== document.body) return
      const next = el.querySelector<HTMLButtonElement>(selector)
      if (next && !next.closest('[hidden],[inert]')) next.focus({ preventScroll: true })
    })
  }
  // focusIn, and when focus is inside the panel that is about to hide, hand it over now: the panel goes inert in the
  // commit, so focus would sit on the page until the next frame and a second quick Escape would land on body and be
  // dropped (the 4A review's double Escape; Task 5). The destination is on screen before and after the change.
  const handBack = (selector: string, expected: ShelfView | null) => {
    const active = document.activeElement,
      next = root.current?.querySelector<HTMLButtonElement>(selector)
    if (active && panel.current?.contains(active) && next && !next.closest('[hidden],[inert]'))
      next.focus({ preventScroll: true })
    focusIn(selector, expected)
  }
  // Closing a panel never folds the rail (Task 5). Focus goes back to the launcher of the panel just closed — the
  // checklist button or the shortcut, both still on screen — unless `stay` (ArrowLeft on the rail keeps its place).
  const leave = (stay = false) => {
    arm(null)
    const next = railAfter(rail, 'close')
    if (!stay) handBack(group ? '[data-shelf-group="' + group + '"]' : '[data-shelf-trigger]', shelfView(next))
    feed.select(null)
    setRail(next)
  }
  // The owner can hand focus to a real chat target without leaving this pane's shelf over it.
  useImperativeHandle(dismissPanelRef,()=>()=>{if(view)leave(true)})
  const back = () => {
    const visible = (sel: string) =>
      [...(panel.current?.querySelectorAll<HTMLButtonElement>(sel) ?? [])].find(
        (b) => !b.closest('[hidden],[inert]')
      )
    // The「预览不了」notice (shelfFullOpen.tsx) folds first, through its own ×: its transition, focus back to the row that
    // opened it — the next Escape lands in the shelf again (final fix B4, review M-4). Only Notice's own × (its
    // `data-note-dismiss`), never "the first button in the action area": Notice renders `actions` before the ×, and
    //「在文件夹中显示 / 用系统应用打开」moved there must never run on Escape (Ruling 27 m1)
    if (group === 'assets') {
      const note = visible('.cs-reveal[data-open="true"] [data-note-dismiss]')
      if (note) {
        note.click()
        return
      }
    }
    if (group === 'assets' || group === 'crew') {
      const inner = visible(group === 'assets' ? '[data-cs-back]' : '[data-crew-role][aria-expanded="true"]')
      if (inner) {
        inner.click()
        if (inner.isConnected) inner.focus({ preventScroll: true })
        return
      }
    }
    // 浏览器页正看着收藏：先回到网页，再按才关面板
    if (group === 'web') {
      const page = visible('[data-shelf-fav="page"][aria-pressed="false"]')
      if (page) {
        page.click()
        page.focus({ preventScroll: true })
        return
      }
    }
    if (group === 'plugins' && current) {
      handBack('[data-shelf-dir="plugins"]', 'plugins')
      setSelected(null)
      return
    }
    // The checklist list's two-step clear (PlanCard StaleClearButton, Task 8): an open「确认清除？」backs out first. Focus
    // moves to「查看详情」now (a stable button in the list) — the confirm resets on that blur and the second Escape still
    // lands inside the shelf — then back on the restored「清除这份清单」next frame
    if (group === 'plan') {
      const cancel = visible('[data-plan-clear-cancel]')
      if (cancel) {
        visible('[data-plan-details]')?.focus({ preventScroll: true })
        if (cancel.isConnected) cancel.click()
        focusIn('[data-plan-clear]', 'plan')
        return
      }
      // 正看着历史清单：先回到这份清单，再按才关面板
      const all = planFilter === 'history' && visible('[data-plan-filter="all"]')
      if (all) {
        all.click()
        all.focus({ preventScroll: true })
        return
      }
    }
    leave()
  }
  // Escape, one layer at a time (Task 5): inside a panel → out of it → close the panel → fold「更多」to its trigger.
  // Only an Escape pressed inside the shelf (Ruling 20, review I-1): the expanded rail is a resting state now, and in the
  // chat Escape belongs to the composer (its @ / slash picker, stopping a turn…) — taking it there from the window capture
  // phase swallowed the picker's Escape and pulled focus to「更多」. A panel is closed from the chat with × / the rail button.
  // Never while an input method is composing (Escape there cancels the composition), nor while a native modal is open.
  // This chat's checklist details dialog open (fix round 1, M-2): an Escape in the dialog is the dialog's own (its onKeyDown);
  // one pressed in the shelf — focus came back here, the dialog still open — closes the dialog first through its ×, which
  // also hands focus back to「查看详情」; the shelf stays as it is (final fix C2, T8-N1: before, nobody heard that Escape).
  useEffect(() => {
    if (!(expanded || group) || !shown) return
    const key = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        isImeComposing(e) ||
        e.defaultPrevented ||
        document.body.classList.contains('asset-shelf-carrying') ||
        // 页签拖到一半按 Esc 是「放回原位」（shelfTabDrag.ts 自己听），不是退一层
        document.body.classList.contains('cs-tab-dragging') ||
        // 正在改的输入框（协作预算）自己用这一下：只收起输入框，不退一层
        (e.target instanceof Element && e.target.closest('[data-esc-local]')) ||
        // 上下文菜单（插件页签的 ⋯ 等）开着：这个 Esc 归菜单关自己。菜单也挂在 window 捕获阶段、注册得比这里晚，这里一截它就收不到——
        // 原来菜单不关、插件页反而退回目录（任务 8 真机 tabs-more）。退场幽灵里的副本（[data-pop-ghost] 下）不算开着
        document.querySelector('.canvas-ctxmenu:not([data-pop-ghost] *)') ||
        document.querySelector('dialog[open]')
      )
        return
      if (!(e.target instanceof Node) || !root.current?.contains(e.target)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      const details = document.querySelector<HTMLButtonElement>(
        '.agent-chat-view[data-leaf-id="' + CSS.escape(leafId) + '"] .ac-plan-overlay:not([data-pop-ghost] *) [data-plan-dialog-close]'
      )
      if (details) details.click()
      else if (group) back()
      else foldToTrigger()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [expanded, shown, group, current, leafId, planFilter])
  const label = (g: ShelfGroup) =>
    tr(g === 'crew' ? 'chat.workbar.crew' : g === 'web' ? 'chat.shelf.browser' : (('chat.shelf.' + g) as 'chat.shelf.assets'))
  const navKeys = (e: React.KeyboardEvent<HTMLElement>) => {
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')].filter(
      (b) => !b.closest('[inert]')
    )
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    if (at < 0) return
    if (isCommitEnter(e) || e.key === ' ') {
      aimFocusedRow(buttons[at])
      return // Keep the native button activation (Space on release).
    }
    let next: number | undefined
    if (e.key === 'ArrowDown') next = Math.min(at + 1, buttons.length - 1)
    else if (e.key === 'ArrowUp') next = Math.max(0, at - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = buttons.length - 1
    else if (e.key === 'ArrowRight') {
      if (buttons[at] === trigger.current) {
        // Expand, then the first shortcut: now if it is already there, else as soon as it mounts (firstSquare)
        const first = expanded ? buttons[at + 1] : undefined
        if (first) first.focus({ preventScroll: true })
        else {
          pendingFocus.current = true
          if (!expanded) fold()
        }
      } else pick(buttons[at].dataset.shelfGroup as ShelfGroup, true)
    } else if (e.key === 'ArrowLeft') {
      // On the trigger: fold, or back out of the checklist when folded (as before Task 5). On a rail button: close the
      // open panel, else fold to the trigger
      if (buttons[at] === trigger.current) {
        if (expanded) fold()
        else if (group) back()
      } else if (group) leave(true)
      else if (expanded) foldToTrigger()
    } else return
    e.preventDefault()
    e.stopPropagation()
    if (next !== undefined) {
      const b = buttons[next]
      if (b === document.activeElement) aimFocusedRow(b)
      else b?.focus({ preventScroll: true })
    }
  }
  const used = [...(pages?.usedPlugins ?? feed.used)].filter((id) => id !== 'eas:execution-plan')
  const notUsed = ids.filter((id) => !used.includes(id))
  // One threshold at every chat size: the ring's type stops at the medium size (conversationShelf.css), so it never grows
  const meter = plan ? planMeterText(plan.done, plan.total) : null,
    planUnread = feed.unread.has('plan')
  useMeterTypeFlip(meterRef, meter?.long ?? null, tier)
  const pluginRow = (id: string, actual: boolean) => {
    const info = infos.find((i) => i.id === id),
      attached = ids.includes(id),
      name = info?.displayName || id
    const exists = attached && !!info && info.enabled !== false && !!dockPanelOf(info)
    const detail = !attached
      ? 'detached'
      : !info
        ? 'uninstalled'
        : info.enabled === false
          ? 'disabled'
          : exists
            ? 'connected'
            : 'noPanel'
    return (
      <button
        type="button"
        key={id}
        className="cs-plugin-row"
        disabled={!exists || !!pages}
        data-shelf-plugin={id}
        data-usage={actual ? 'used' : 'attached'}
        onClick={() => {
          if (!exists) return
          openPlugin(id)
        }}
      >
        {info ? (
          <PluginLogo
            name={name}
            brandColor={info.brandColor}
            iconDataUrl={info.iconDataUrl}
            size={24}
            radius={6}
          />
        ) : (
          <PlugIcon size={20} />
        )}
        <span>
          <b>{name}</b>
          <small>{tr(('chat.shelf.' + detail) as 'chat.shelf.connected')}</small>
        </span>
      </button>
    )
  }
  // Lives in the pane's aside slot (no slot = not a canvas personal chat yet / tests: render nothing). Never
  // gated on `shown`: hidden is CSS (aria-hidden → visibility), so the subtree and its iframes stay alive
  return aside ? createPortal(
    <div
      ref={root}
      className="conversation-shelf"
      data-shelf-owner={owner}
      data-bot-shelf={pages ? history : undefined}
      data-shelf-history={history}
      data-open={expanded ? '1' : '0'}
      data-panel={view ?? ''}
      // 有「终端」钮时「协作」往下排一格：选中底板的位置按这个算（conversationShelf.css，不量）
      data-term={hasTerm ? '' : undefined}
      // How many shortcuts「更多」shows: the rail's height, so where the strip under it starts (CSS, nothing measured)
      data-plate-web={viewGroup === 'web' ? '' : undefined}
      style={{ '--cs-n': groups.length + 1 } as React.CSSProperties}
      // Maximized or not is the slot's `data-max` (PaneView): styles, tests and scripts read only that one (final fix C6)
      data-esc-claim={claimEsc && focusInside ? 'workbar' : undefined}
      aria-hidden={!shown}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <nav
        ref={nav}
        className="cs-rail"
        aria-label={tr('chat.shelf.launch')}
        onKeyDown={navKeys}
        onPointerOver={railPointerKind}
        onPointerDown={railPointerKind}
        onMouseMove={followRailPointer}
        onKeyDownCapture={(e) => e.currentTarget.removeAttribute('data-touch')}
        onFocusCapture={(e) => {
          if (e.target.dataset.hl === 'key') e.currentTarget.removeAttribute('data-touch')
        }}
      >
        <button
          type="button"
          className="cs-square cs-plan-root"
          data-rail-key="plan"
          data-shelf-group="plan"
          aria-expanded={group === 'plan'}
          aria-pressed={group === 'plan'}
          aria-label={label('plan')}
          data-unread={planUnread ? '1' : '0'}
          onClick={() => pick(group === 'plan' && !peek.current ? null : 'plan', true)}
        >
          <span className="cs-rail-glyph" aria-hidden="true">
            {/* Quiet (folded) the rail shows only this small hollow ring, no number, also before there is a checklist; the
                numbered ring / list icon below cross-fades in when the options open (conversationShelf.css) */}
            <span
              className="cs-quiet-ring"
              style={
                {
                  '--cs-progress': (plan?.total ? Math.min(1, plan.done / plan.total) : 0) * 360 + 'deg'
                } as React.CSSProperties
              }
            >
              {planUnread && <i className="cs-dot" />}
            </span>
            {meter && plan ? (
              <span
                ref={meterRef}
                className="cs-plan-meter"
                data-long={meter.long ? '1' : undefined}
                style={
                  {
                    '--cs-progress': (plan.total ? Math.min(1, plan.done / plan.total) : 0) * 360 + 'deg'
                  } as React.CSSProperties
                }
              >
                {/* 进度数字变了是滚过去的（ui/motion/RollingNumber，15a「状态过渡小件」）；页面文字仍是「2/5」，
                    数字连同 / 是一个不换行的词。4 个字符起环变胶囊（字号降一档：useMeterTypeFlip 用缩放过渡），宽度变化走
                    SmoothWidth 过渡；超过门槛只显示已完成数（planMeterText；环里字号封在中档，门槛不随字号档变）。
                    未读圆点挂在环自己的框上，胶囊变宽时跟着右沿走、贴在右上外沿，不压数字 */}
                <b>
                  <SmoothWidth>
                    <RollingNumber className="cs-plan-num" text={meter.text} />
                  </SmoothWidth>
                </b>
                {planUnread && <i className="cs-dot" aria-label={tr('chat.shelf.new')} />}
              </span>
            ) : (
              <ListIcon size={16} />
            )}
          </span>
          <small>{tr('chat.workbar.planShort')}</small>
          {planUnread && !meter && <i className="cs-dot" aria-label={tr('chat.shelf.new')} />}
        </button>
        <button
          type="button"
          className="cs-square"
          data-rail-key="web"
          data-shelf-group="web"
          data-tip={expanded ? undefined : label('web')}
          aria-label={label('web')}
          aria-expanded={group === 'web'}
          aria-pressed={group === 'web'}
          data-unread={web.unread ? '1' : '0'}
          onClick={() => pick(group === 'web' ? null : 'web', true)}
        >
          <span className="cs-rail-glyph" aria-hidden="true">
            <GlobeIcon size={16} />
          </span>
          <small>{tr('chat.workbar.webShort')}</small>
          <RailDot asking={false} unread={web.unread} />
        </button>
        <button
          type="button"
          ref={trigger}
          className="cs-handle"
          data-rail-key="more"
          data-shelf-trigger=""
          data-tip={expanded ? undefined : withAsking(tr('chat.workbar.more'))}
          aria-label={expanded ? tr('chat.shelf.fold') : withAsking(tr('chat.workbar.expand'))}
          aria-expanded={expanded}
          aria-controls={squaresId}
          data-unread={!expanded && (asking || secondaryUnread) ? '1' : '0'}
          onClick={fold}
        >
          <span className="cs-rail-glyph cs-more-glyph" aria-hidden="true">
            <MoreIcon size={16} className="cs-more-dots" />
            <ChevronDownIcon size={16} className="cs-more-arrow" />
          </span>
          {/* The label swaps with a fade (ui/motion/SwapText; instant under reduced motion), never a hard cut */}
          <small>
            <SwapText text={tr(expanded ? 'chat.workbar.fold' : 'chat.workbar.more')} />
          </small>
          {!expanded &&
            (termMark && !asking ? (
              <TermMark mark={termMark} />
            ) : (
              <RailDot asking={asking > 0} unread={secondaryUnread} />
            ))}
        </button>
        {/* 「更多」expands these in place (Task 5, 2026-11-30: no directory): the height glides both ways and folded they
            unmount (ui/motion/MotionDisclosure, which also owns their inert / aria-hidden). The separator and spacing sit
            on the inner body: a 0fr row can't collapse the disclosure's own padding / margin */}
        <MotionDisclosure open={expanded} id={squaresId} className="cs-squares">
          <div className="cs-squares-body">
            {groups.map((g, i) => (
              <button
                type="button"
                key={g}
                ref={i === 0 ? firstSquare : undefined}
                className="cs-square"
                data-rail-key={g}
                aria-label={g === 'crew' ? withAsking(label(g)) : label(g)}
                aria-expanded={group === g}
                aria-pressed={group === g}
                data-shelf-group={g}
                data-shelf-term-btn={g === 'term' ? '' : undefined}
                data-unread={feed.unread.has(g) || (g === 'crew' && asking) ? '1' : '0'}
                onClick={() => pick(group === g ? null : g, true)}
              >
                <span className="cs-rail-glyph" aria-hidden="true">
                  {g === 'crew' ? (crew ? <BoardSketch model={crew} /> : <UsersIcon size={16}/>) : g === 'term' ? <TerminalIcon size={16} /> : <RailToolGlyph group={g} />}
                </span>
                <small>{g === 'crew' ? tr('chat.workbar.crewShort') : g === 'term' ? tr('chat.workbar.termShort') : label(g)}</small>
                {g === 'term' ? (
                  <TermMark mark={termMark} />
                ) : (
                  <RailDot asking={g === 'crew' && asking > 0} unread={feed.unread.has(g)} />
                )}
              </button>
            ))}
          </div>
        </MotionDisclosure>
      </nav>
      <section
        className="cs-window"
        data-pop={motion.mounted ? 'panel' : undefined}
        data-view={viewGroup ?? ''}
        data-narrow={narrow ? '' : undefined}
        data-fin={fin ? '' : undefined}
        data-plan-show={planFilter}
        data-present={motion.mounted ? '1' : '0'}
        data-state={motion.dataState}
        data-glide={glide ? '' : undefined}
        onAnimationEnd={motion.onAnimationEnd}
        aria-label={group ? label(group) : undefined}
        ref={panel}
        aria-hidden={!view || !shown}
        style={
          userSize && !max
            ? ({ '--cs-user-w': userSize.w + 'px', '--cs-user-h': userSize.h + 'px' } as React.CSSProperties)
            : undefined
        }
      >
        <header className="cs-heading">
          <span className="cs-heading-icon">
            {viewGroup === 'plan' ? (
              <ListIcon size={16} />
            ) : viewGroup === 'crew' ? (
              <UsersIcon size={16} />
            ) : viewGroup === 'plugins' ? (
              <PlugIcon size={16} />
            ) : viewGroup === 'term' ? (
              <TerminalIcon size={16} />
            ) : viewGroup === 'web' ? (
              <GlobeIcon size={16} />
            ) : (
              <FilesIcon size={16} />
            )}
          </span>
          <div className="cs-heading-copy">
            <h3>{viewGroup && label(viewGroup)}</h3>
            {/* The checklist's count lives on the list's own head (ring + n/N + title, Task 8) — not repeated here.
                终端起在哪个目录写在它自己的页签上（文件夹名，悬停看全路径） */}
            <small>
              {viewGroup === 'plan'
                ? tr('chat.shelf.modulePlan')
                : viewGroup === 'crew'
                  ? null
                  : tr('chat.workbar.thisChat')}
            </small>
          </div>
          <span className="cs-heading-acts" ref={setActionsHost} />
          <button
            type="button"
            aria-label={tr('chat.shelf.close')}
            data-shelf-close=""
            onClick={() => leave()}
          >
            <CloseIcon size={16} />
          </button>
        </header>
        <div className="cs-fin" ref={setStripHost} hidden={!fin}>
          <ShelfPluginCategories
            value={current ? null : pluginFilter}
            shown={viewGroup === 'plugins'}
            onPick={(f) => {
              setPluginFilter(f)
              setSelected(null)
            }}
          />
          <ShelfCrewCategories value={crewFilter} shown={viewGroup === 'crew'} onPick={setCrewFilter} />
          <ShelfPlanCategories value={planFilter} history={!!personal} shown={viewGroup === 'plan'} onPick={setPlanFilter} />
        </div>
        {/* Switching groups on the rail (Task 14): the old group fades out where it was (under the heading, data-cs-leaving),
            the new one comes in from below — shelfPageSwap.ts. Every group only toggles `hidden` (the plugin pages stay
            mounted, 03b「当前布局」①); the earlier-checklists row is not part of it and hides with the checklist at once */}
        <ShelfGroupSwap panel={panel} group={viewGroup} active={shown && motion.mounted && switchByUser.current}>
          {(g) => (
            <>
        {/* The checklist page (Task 8, Q6 2026-11-30): PlanCard's compact list, portalled by PlanCard into the slot that
            `planContent` renders (PluginDockHost) — no plugin iframe. The panel is as tall as this content (CSS).
            List and empty state are two MotionDisclosures (fix round 1, I-3): the list ↔ empty switch (cleared, stopped,
            finished) glides the height instead of cutting it. The slot stays through the list's exit, PlanCard drawing the
            last list in it; it is mounted from the start (not on first visit), so opening the page never animates it in. */}
        <div className="cs-section" {...g.attrs('plan')} data-plan-void={!plan && planFilter !== 'history' ? '' : undefined}>
          <MotionDisclosure open={!!plan} id={planListId} className="cs-plan-list">
            <SectionBoundary label="shelf-plan">{planContent}</SectionBoundary>
          </MotionDisclosure>
          <MotionDisclosure open={!!planNone} id={planNoneId} className="cs-plan-empty">
            <p className="cs-plan-none" role="status">{tr(lastNone === 'done' ? 'chat.shelf.planNoneDone' : 'chat.shelf.planNoneTodo')}</p>
          </MotionDisclosure>
          <MotionDisclosure open={!plan && planFilter !== 'history'} id={planEmptyId} className="cs-plan-empty is-alone">
            <div className="cs-empty">
              <CheckIcon size={20} />
              <p>{pages?.planEmpty ?? tr(state === 'unknown' ? 'chat.shelf.planWaiting' : 'chat.shelf.planEmpty')}</p>
            </div>
          </MotionDisclosure>
        </div>
        {/* Earlier checklists: their own entry in the strip (2026-12-28; before, a row under the list). The list above folds away
            by CSS (`data-plan-show`), never unmounted: PlanCard would take a missing slot for a chat without a shelf */}
        {personal && visitedPlan && (
          <div className="cs-plan-history-slot" hidden={viewGroup !== 'plan'}>
            <SectionBoundary key={personal.ctx.historyKey} label="shelf-plan-history">
              <ShelfPlanHistory open={planFilter === 'history'} moduleId={personal.ctx.moduleId} sid={sid} version={historyStamp} />
            </SectionBoundary>
          </div>
        )}
        <div className="cs-section" {...g.attrs('assets')}>
          {pages && shown && g.shows('assets') && <SectionBoundary label="shelf-assets">{pages.assets({ strip: placeIn(stripHost), actions: placeIn(actionsHost), shown: viewGroup === 'assets' })}</SectionBoundary>}
          {personal && visitedAssets && (
            <SectionBoundary label="shelf-assets">
            <ShelfAssetPages
              feed={personal}
              cwd={termCwd}
              hosts={{ strip: placeIn(stripHost), actions: placeIn(actionsHost), shown: viewGroup === 'assets' }}
              libraryTick={libraryTick}
              crewPreview={crewPreview}
              returnToCrew={(ref) => {
                if (!stillHere(personal.ctx) || !hasCrew) return
                setCrewReturn({ ...ref })
                pick('crew')
              }}
              active={g.shows('assets') && shown}
              revision={personal.revision}
            />
            </SectionBoundary>
          )}
        </div>
        <div className="cs-section" {...g.attrs('crew')}>
          {pages && shown && g.shows('crew') && (
            <SectionBoundary label="shelf-crew">{pages.crew({ actions: placeIn(actionsHost), shown: viewGroup === 'crew', filter: crewFilter, onFilter: setCrewFilter })}</SectionBoundary>
          )}
          {crew && hasCrew && visitedCrew && (
            <SectionBoundary label="shelf-crew">
            <ShelfCrewPanel
              model={crew}
              filter={crewFilter}
              onFilter={setCrewFilter}
              frameId={anchor?.frameId}
              actions={viewGroup === 'crew' ? placeIn(actionsHost) : undefined}
              returnTo={crewReturn}
              openFile={(ref, name) => {
                pick('assets')
                setCrewPreview({ ref, name, visit: Date.now() })
              }}
            />
            </SectionBoundary>
          )}
        </div>
        <div className="cs-section" {...g.attrs('plugins')}>
          <ShelfPluginPages
            label={label('plugins')}
            tabs={liveTabs}
            opened={opened}
            current={current}
            active={g.shows('plugins') && shown}
            onSelect={setSelected}
            onClose={closePlugin}
            onReorder={setOpened}
            more={more}
            renderPlugin={renderPlugin}
            filter={pluginFilter}
            usageError={usageError}
            used={used}
            attached={ids}
            notUsed={notUsed}
            row={pluginRow}
            extras={extras}
            fresh={
              pluginAdd && {
                page: pluginNew && (
                  <ShelfPluginStart
                    add={pluginAdd}
                    attached={ids}
                    active={current === NEW_TAB && view === 'plugins' && shown}
                    onDone={() => {
                      setPluginNew(false)
                      setSelected((s) => (s === NEW_TAB ? null : s))
                    }}
                  />
                ),
                open: () => {
                  setPluginNew(true)
                  setSelected(NEW_TAB)
                },
                close: (next) => {
                  setPluginNew(false)
                  setSelected(next)
                }
              }
            }
          />
        </div>
        {/* 快捷终端（2026-12-21）：第一次点开才挂（那一刻才起 shell）。终端本身不归这棵树管——xterm、它的宿主节点和 pty
            按对话存在 quickTerm.ts 的注册表里，这里卸载只把宿主节点摘下来，进程与输出都留着（03b「工作栏的快捷终端」） */}
        {/* 浏览器（2026-12-23）：第一次点开才挂，网页那一刻才加载；切到别的组只是藏起来 */}
        <div className="cs-section" {...g.attrs('web')}>
          {visitedWeb && (
            <SectionBoundary label="shelf-web">
              <ShelfWebPages
                webKey={webKey}
                leafId={leafId}
                frameId={anchor?.frameId}
                active={g.shows('web') && shown && view === 'web'}
                hosts={{ strip: placeIn(stripHost), actions: placeIn(actionsHost), shown: viewGroup === 'web' }}
              />
            </SectionBoundary>
          )}
        </div>
        {hasTerm && (
          <div className="cs-section" {...g.attrs('term')}>
            {visitedTerm && (
              <SectionBoundary label="shelf-term">
                <ShelfTerminal
                  convId={leafId}
                  cwd={termCwd}
                  active={g.shows('term') && shown && view === 'term'}
                  strip={placeIn(stripHost)}
                  shown={viewGroup === 'term'}
                  onEmpty={() => leave()}
                />
              </SectionBoundary>
            )}
          </div>
        )}
            </>
          )}
        </ShelfGroupSwap>
        {/* Bottom-right resize handle: same look and feel as the chat's own .pane-rz, not a button. Drag = this kind's size
            for every chat; double-click = back to the default. Last child so it paints over the page (no z-index).
            Mouse only (there is no keyboard resize) and a div without a role: hidden from screen readers, which would not
            read a label on it anyway; the tooltip stays (final fix C8). The tooltip is the app's own data-tip (ui/Tooltip:
            same look and delay as every other control), not the native title (0.7.1 review #11) */}
        {!max && sizeKind && (
          <div
            className="cs-window-rz"
            aria-hidden="true"
            data-tip={tr('chat.shelf.resize')}
            data-shelf-resize=""
            {...resize}
          />
        )}
      </section>
    </div>,
    aside
  ) : null
}

/** The dot on a rail button: somebody waits for the user (stays until handled; the button's own name says how many) or
 *  something new (goes once seen). */
function RailDot({ asking, unread }: { asking: boolean; unread: boolean }): JSX.Element | null {
  const tr = useT()
  if (asking) return <i className="cs-dot" data-tone="wait" />
  return unread ? <i className="cs-dot" aria-label={tr('chat.shelf.new')} /> : null
}

// Articulated versions of the existing folder and plug at the same resting silhouette.
// Only the rail needs independently moving parts; everything else keeps the shared static icons.
function RailToolGlyph({ group }: { group: 'assets' | 'plugins' }): JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {group === 'assets' ? (
        <>
          <path d="M4 20a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2" />
          <path
            data-rail-part="lid"
            d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4"
          />
        </>
      ) : (
        <>
          <path data-rail-part="pins" d="M9 3v5m6-5v5" />
          <path d="M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />
        </>
      )}
    </svg>
  )
}
