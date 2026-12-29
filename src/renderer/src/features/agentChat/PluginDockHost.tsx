// One conversation, two hosts: the project canvas workbar or a full-width tab switcher.
// Keep the chat shell and plugin documents mounted across tab/host changes (03b).
// An explicit user action reveals a page; automatic requests only signal it.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ChatPluginState } from '../../../../shared/chatPlugin'
import type { PluginInfo } from '../../../../shared/types'
import { brandVars } from '../../../../shared/cardBrand'
import type { DockState } from '../../layout'
import { PluginPanel } from '../plugins/PluginPanel'
import { useT, useLang } from '../../i18n.ts'
import { useStore } from '../../store'
import { collectLeaves } from '../../layout'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { dockTabsOf, sidePanelPresent, segmentsOf, type DockTab } from './pluginDock'
import { panelBusyKey } from '../plugins/panelBusy'
import { busyRemoveLine, confirmPanelInterrupt } from '../plugins/panelBusyConfirm'
import { attachPlugins, chatStarting, detachPlugin, pluginChatDeps } from './pluginChatActions'
import { confirmRemovePlugin, pluginMenuItems, PluginNoteLine, usePluginNote } from './PluginBadgeBar'
import { pluginBadges } from './pluginBadges'
import { DOCK_FLASH_EVENT, openPluginForChat, movePluginToCanvas, useMovedOnCanvas, type DockFlashDetail } from './pluginPanelEntry'
import { DockActivityContext } from './DockActivityContext'
import { DOCK_PLAN } from './dockState'
import { PlanSideContext, PlanSidePanelContext } from './PlanSideContext'
import { PLAN_WRITE_RPC, planFlashDecision, planTabSpinning, samePlanSummary, segAfterPlanGone, type PlanState, type PlanSummary } from './planSide'
import { shelfOwner } from './shelfOwner'
import { DockPageBank, DockPageContent, DockPageSlot } from './RetainedDockPage'
import { stillHere } from '../canvas/placeConversationAsset'
import { ConversationShelfContext, ShelfFeed } from './conversationShelfFeed'
import { ConversationShelf } from './ConversationShelf'
import { SectionBoundary } from '../../ui/SectionBoundary'
import './pluginDock.css'

const NO_IDS: ReadonlySet<string> = new Set()
const NO_INFOS: readonly PluginInfo[] = []
const NO_STATES: readonly ChatPluginState[] = []
/** 清单页签里的面板：内置系统插件「执行清单」的 main 面板（与「查看详情」弹窗同一个，AgentChatView 的 planOverlay） */
const PLAN_PLUGIN = 'eas:execution-plan'
const PLAN_PANEL = 'main'
/** 插件列表（plugins:list）首次到达前最多压住执行清单浮卡多久（ms）。依据：plugins:list 是主进程内存里的一次 IPC，平时几十毫秒就回；
 *  1.5 秒留给冷启动 / 高负载，再晚就当拉不到、浮卡照常显示（宁可偶尔闪一下，也不能让列表拉取失败时浮卡永远不出） */
const PLAN_HOLD_MS = 1500
/** 页签「闪一下」多久：与 pluginDock.css 的 plugin-dock-flash 动画时长 calc(var(--dur-xslow) * 1.8) 同值 */
const DOCK_FLASH_MS = 900
/** ⋯ 菜单与按钮之间留的缝（px，同徽标条） */
const MENU_GAP = 4

type CanvasNodeRef = { frameId: string; nodeId: string } | undefined

export function PluginDockHost({ personal, pluginIds, dock, cwd, tabId, leafId, sessionId, children }: {
  /** 这条对话接着的插件（pane.pluginIds，接入顺序） */
  personal?:boolean
  pluginIds: readonly string[]
  /** 侧面板界面状态（pane.dock） */
  dock: DockState | undefined
  cwd: string
  tabId: string
  /** 被停靠的那个 AI 对话的 leafId */
  leafId: string
  /** pane.sessionId：坏插件页签「从对话移除」要它（空 = 会话还没起，只改 pane） */
  sessionId?: string
  children: ReactNode
}): JSX.Element {
  const tr = useT()
  // 页签名是主进程按界面语言给的 displayName；切语言时主进程不发 plugins:changed，所以语言也进依赖、切了就重拉（同徽标条）
  const lang = useLang()
  const applyDock = useStore((s) => s.applyAgentDock)
  // 面板要带的是这个对话在画布里的**节点身份**（canvas.call 需要它，popup 形态会被宿主拒绝）。
  // 从 store 按 leafId 查，**不用 PaneView 的 canvasRect**：那个在节点还没摆好 / 切视图时会短暂为空，面板会先以 popup 形态开出来，
  // 而面板会话的 ctx 是打开那一刻定的，之后再拿到身份也改不回来（真机 E5 抓到：预览报「弹窗面板没有画布节点权限」）。
  // 两个原始值 selector，不返回对象（返回对象会无限重渲染，见 PluginPanel 里的 #185 注释）
  const nodeFrameId = useStore((st) => st.canvas.frames.find((f) => f.nodes.some((n) => n.leafId === leafId))?.id ?? '')
  const nodeId = useStore((st) => st.canvas.frames.find((f) => f.nodes.some((n) => n.leafId === leafId))?.nodes.find((n) => n.leafId === leafId)?.id ?? '')
  const canvasNode: CanvasNodeRef = nodeFrameId && nodeId ? { frameId: nodeFrameId, nodeId } : undefined

  // Eligibility is independent of visibility: a background space must not fall back to the old resizing dock.
  const address=useStore(s=>{
    const owner=shelfOwner(s,leafId,!!personal)
    return owner?JSON.stringify(owner):''
  })
  const bank=useMemo(()=>address ? new DockPageBank(leafId):null,[address,leafId])
  useEffect(()=>()=>{bank?.dispose()},[bank])
  const canvasMode=useStore(s=>s.viewMode==='canvas')
  const ownerFeed=useMemo(()=>address? new ShelfFeed(JSON.parse(address)):null,[address])
  const shelf=canvasMode?ownerFeed:null
  const shelfShown=useStore(()=>!!shelf && stillHere(shelf.ctx))
  const paneCli=useStore(s=>{for(const x of s.tabs)for(const l of collectLeaves(x.root))if(l.id===leafId&&l.pane.kind==='agent')return l.pane.cli;return undefined})
  const shelfMax=useStore(s=>!!shelf && s.maximizedNode?.nodeId===nodeId)

  // 插件清单：停用 / 卸载 / 更新时主进程推 plugins:changed（Task 7），重拉一次——坏插件页签立即标红、装回来立即恢复
  const idsKey = pluginIds.join('\u0000')
  const [infos, setInfos] = useState<readonly PluginInfo[]>(NO_INFOS)
  // Delay the floating plan until the first plugin inventory resolves (bounded below).
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!pluginIds.length && !shelf) { setInfos(NO_INFOS); setLoaded(true); return }
    let live = true
    const load = (): void => { void window.api.plugins.list().then((l) => { if (live) { setInfos(l); setLoaded(true) } }).catch(() => {}) }
    load()
    const off = window.api.plugins.onChanged(load)
    return () => { live = false; off() }
    // 依赖用稳定键：pane 上的数组内容不变时引用也不变，但别依赖这一点
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, lang, !!shelf])
  const pluginPresent = sidePanelPresent(infos, pluginIds)
  const present = !shelf && pluginPresent
  const hasPlanHome=!!shelf||present
  const tabs = useMemo(() => (pluginPresent || bank ? dockTabsOf(infos, pluginIds, dock) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pluginPresent, infos, idsKey, dock, bank])
  useEffect(()=>{bank?.prune(new Set(tabs.map(t=>t.id)))},[bank,tabs])

  // 执行清单页签（Task 14）：PlanCard 发布的最后一次摘要 + 三态。publish / context value 必须稳定，否则 PlanCard 每次渲染都重新发布
  const [planSummary, setPlanSummary] = useState<PlanSummary | null>(null)
  const [planState, setPlanState] = useState<PlanState>('unknown')
  const [refreshTick, setRefreshTick] = useState(0)
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  // 工作栏的清单页（Task 8）：PlanCard 把紧凑列表 portal 进这个槽（PlanSideContext.ts 的 listSlot）
  const [listSlot, setListSlot] = useState<HTMLElement | null>(null)
  const publish = useCallback((s: PlanSummary | null) => {
    setPlanState(s ? 'active' : 'none')
    setPlanSummary((cur) => (samePlanSummary(cur, s) ? cur : s))
  }, [])
  // 插件列表首次到达前（重启 / 新开带插件的对话）侧面板在不在还不知道：最多压住浮卡 PLAN_HOLD_MS，免得执行清单先读回时浮卡闪一下又收进页签；
  // 到点照常显示（列表拉取失败时浮卡不能永远不出）。只进 PlanSideContext.sidePanel；PlanSidePanelContext 仍严格按 present
  const [holdExpired, setHoldExpired] = useState(false)
  useEffect(() => {
    if (loaded) return
    const timer = setTimeout(() => setHoldExpired(true), PLAN_HOLD_MS)
    return () => clearTimeout(timer)
  }, [loaded])
  const holding = pluginIds.length > 0 && !loaded && !holdExpired
  const planSide = useMemo(() => ({ sidePanel: hasPlanHome || holding, headerSlot, listSlot, publish, refreshTick }), [hasPlanHome, holding, headerSlot, listSlot, publish, refreshTick])
  const onPlanRpc = useCallback((method: string) => { if (PLAN_WRITE_RPC.test(method)) setRefreshTick((x) => x + 1) }, [])
  const planTab = hasPlanHome && planState === 'active' && planSummary ? planSummary : null
  const planLabel = planTab ? tr('chat.dock.plan', { done: planTab.done, total: planTab.total }) : ''
  const planInfo = infos.find((p) => p.id === PLAN_PLUGIN)
  // 纯分屏「新对话」（换了会话）：分屏对话的清单归属是 session:<id>，旧会话那份不再属于这条对话——收掉页签。置 none 不置 unknown
  // （unknown 时 active==='plan' 照旧算清单，侧面板会是空的）。画布对话的归属是节点 node:<id>，换会话还是同一份，不收（收了页签闪、iframe 重挂）
  const onCanvas = !!canvasNode
  const lastSession = useRef(sessionId)
  useEffect(() => {
    if (lastSession.current === sessionId) return
    lastSession.current = sessionId
    if (onCanvas) return
    setPlanSummary(null)
    setPlanState('none')
  }, [sessionId, onCanvas])

  const host = useRef<HTMLDivElement>(null)
  const [seg, setSeg] = useState('chat')
  const segs = present ? segmentsOf(tabs, { chat: tr('chat.dock.chat'), plan: planTab ? planLabel : undefined }) : []
  // 选中的分段被关掉 / 移除了（清单确实没了也算）：回到「聊天」，别让对话和面板一起消失
  const segId = segs.some((s) => s.id === seg) ? seg : 'chat'

  // When a plan ends, the next plan must not take over the conversation.
  useEffect(() => {
    setSeg((s) => segAfterPlanGone(s, planState))
  }, [planState])
  useEffect(() => {
    if (dock?.closed.includes(seg) || dock?.moved.includes(seg)) setSeg('chat')
  }, [dock, seg])

  // 「闪一下」：给页签（窄形态是分段）加 data-flash 0.9 秒。先清再在下一帧设上，同一个页签连着被请求两次也会重新播一遍
  const [flash, setFlash] = useState<string | null>(null)
  const flashRaf = useRef(0)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const blink = useCallback((id: string): void => {
    setFlash(null)
    cancelAnimationFrame(flashRaf.current)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashRaf.current = requestAnimationFrame(() => {
      setFlash(id)
      flashTimer.current = setTimeout(() => setFlash((cur) => (cur === id ? null : cur)), DOCK_FLASH_MS)
    })
  }, [])
  useEffect(() => () => { cancelAnimationFrame(flashRaf.current); if (flashTimer.current) clearTimeout(flashTimer.current) }, [])

  // 新清单出现（换了一份 / 从无到有）且当前看的不是清单：清单页签（窄形态是分段）闪一下，不切过去（AI 建的清单不抢用户正在看的页签）。
  const prevPlanId = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (planState === 'unknown') return
    const next = planState === 'active' ? planSummary?.planId ?? null : null
    if (present && planFlashDecision(prevPlanId.current, next, segId)) blink(DOCK_PLAN)
    prevPlanId.current = next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planState, planSummary?.planId])

  // Keep the user's explicit choice even if the plugin inventory hasn't arrived yet.
  useEffect(() => {
    const on = (e: Event): void => {
      const d = (e as CustomEvent<DockFlashDetail>).detail
      if (!d || d.leafId !== leafId) return
      if (shelf) return // ConversationShelf handles its own event without changing the fallback tab.
      if (d.reveal) setSeg(d.id)
      blink(d.id)
    }
    window.addEventListener(DOCK_FLASH_EVENT, on)
    return () => window.removeEventListener(DOCK_FLASH_EVENT, on)
  }, [leafId, blink, shelf])

  // 活动小圆点：AgentChatView 经 context 把「正被调用」报上来（它在 children 里，这里拿不到 view）。value 必须稳定，否则每次都重渲染整个对话
  const [running, setRunning] = useState<ReadonlySet<string>>(NO_IDS)
  // 插件状态同一条路报上来（P2c-2 任务 9）：只有新 agent 的对话里不为空（逐个「接不了」）。喂 ⋯ 菜单和下面的 blockedOf——页签红不红仍按清单判（pluginDock.ts），面板照常能用
  const [states, setStates] = useState<readonly ChatPluginState[]>(NO_STATES)
  const [agentName, setAgentName] = useState('')
  const activity = useMemo(() => ({ setRunning, setStates, setAgentName }), [])
  /** 旁边这个对话的 AI 用不了这个插件时给用户看的原因（和徽标悬停同一句）；用得了是 undefined。判据只有报上来的 states（pluginStatesForCli），别在这里按 agent 另判。
   *  两种：这家 agent 接不了（unsupported）；第三方会话里角色关了这类能力（role，P2e）——各说各的原因 */
  const blockedOf = (id: string): string | undefined => {
    const status = states.find((s) => s.id === id)?.status
    return status === 'unsupported' ? tr('chat.plug.status.unsupported', { agent: agentName }) : status === 'role' ? tr('chat.plug.status.role') : undefined
  }

  // 坏插件页签「从对话移除」：与徽标菜单同一份二次确认。成功时页签连同这行提示一起消失（徽标也没了，就是反馈），所以只把失败说出来
  const [note, showNote, clearNote] = usePluginNote()
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // 会话还没起（sessionId 空）且正在启动时不执行（终审 I1）：空态直写会被第一份状态事件撤销，说一句 chat.plug.starting
  // 面板「我在忙」（panelBusy.ts）：关闭 / 移到画布 / 移除都会卸载停靠的 iframe，面板说在忙就先确认（移除本来就有确认框，只加一句）
  const busyKeyOf = (id: string): string => panelBusyKey({ dockLeafId: leafId, pluginId: id })
  const nameOf = (id: string): string => infos.find((p) => p.id === id)?.displayName ?? id
  const remove = (id: string, name: string): void => {
    confirmRemovePlugin(name, tr, () => detachPlugin(sessionId, id, pluginChatDeps({ tabId, leafId, cwd })),
      (text, fail) => { if (fail && alive.current) showNote(text, true) }, () => !sessionId && chatStarting(leafId), busyRemoveLine(busyKeyOf(id), tr))
  }
  const closeTab = (id: string): void => confirmPanelInterrupt(busyKeyOf(id), nameOf(id), 'close', tr, () => applyDock(tabId, leafId, { k: 'close', id }))
  // 移到画布：成功的反馈是页签消失、画布上出现节点（徽标带 ↗）；没开出来页签原样留着，说一句人话
  const move = (id: string): void => confirmPanelInterrupt(busyKeyOf(id), nameOf(id), 'move', tr, () => {
    void movePluginToCanvas({ tabId, leafId, cwd }, id).then((ok) => { if (!ok && alive.current) showNote(tr('chat.plug.moveFail'), true) })
  })

  // 页签旁的 ⋯：当前页签插件的菜单（与徽标菜单同一份条目、同一套判断 pluginBadges；statuses 用 AgentChatView 报上来的那份，内置三家是空的——坏插件按清单判，够用）。
  const movedOnCanvas = useMovedOnCanvas(leafId)
  // 对话分段与清单页签不出 ⋯（清单不能关、不能移到画布）
  const moreId = segId
  const activeBadge = useMemo(() => (moreId && moreId !== DOCK_PLAN && moreId !== 'chat' ? pluginBadges([moreId], infos, states, dock, running, movedOnCanvas)[0] : undefined),
    [moreId, infos, states, dock, running, movedOnCanvas])
  const [menu, setMenu] = useState<{ x: number; y: number; up: boolean; id?:string } | null>(null)

  const showChat = !present || segId === 'chat'
  const pageShown = (id: string): boolean => segId === id
  const light = document.documentElement.dataset.theme === 'light'

  const brandStyle = (hex: string | undefined): CSSProperties | undefined => {
    const v = brandVars(hex, light)
    return v ? ({ '--b-rgb': v.rgb, '--b-ink': v.ink } as CSSProperties) : undefined
  }
  // 品牌色：清单页签用内置清单插件自己的 brandColor（它不在 tabs 里）
  const brandOf = (id: string): string | undefined => (id === DOCK_PLAN ? planInfo?.brandColor : tabs.find((t) => t.id === id)?.brandColor)
  // 清单页签里那个面板的「页签」描述：只给 DockPanelSlot 画标注条 / 「没打开 + 重试」与开面板用（pluginId = 内置清单插件）
  const planPanelTab: DockTab = { id: PLAN_PLUGIN, name: planInfo?.displayName || tr('chat.plan.entryLabel'), panelId: PLAN_PANEL, broken: false }
  // Shared more menu, immediately alongside the selected plugin.
  const moreButton = (name: string, size: 'sm' | 'md', id?:string): JSX.Element => (
    <button type="button" className={`ui-btn ui-btn--${size} ui-btn--icon ui-btn--ghost plugin-dock-more`} data-dock-more="1"
      aria-label={tr('chat.plug.more', { name })} data-tip={tr('chat.plug.more', { name })}
      aria-haspopup="menu" aria-expanded={!!menu}
      onClick={(e) => {
        // 页签栏在侧面板顶上，多半往下弹；节点贴着窗口底边时才往上
        const r = e.currentTarget.getBoundingClientRect()
        const up = r.top > window.innerHeight / 2
        setMenu({ id, x: r.left, y: up ? r.top - MENU_GAP : r.bottom + MENU_GAP, up })
      }}>⋯</button>
  )

  return (
    <PlanSideContext.Provider value={planSide}>
    <PlanSidePanelContext.Provider value={present}>
    <div ref={host} className="plugin-dock" data-dock={present ? '1' : '0'}>
      {/* 对话工作栏（每个对话一份；本体住在对话的附属槽）出错：在对话顶上留一行「这一块没显示出来 + 重试」，对话照常；
          排在最前面是为了这行落在节点头部下面、看得见（排在对话后面会被挤到输入框下面、常在节点可见区外）。边界跟着归属换（key）。
          清单页是空槽：PlanCard 把旧浮卡那张紧凑列表 portal 进来（Task 8，2026-11-30 Q6），不挂清单插件的面板。
          槽不跟 planTab 走：挂不挂由工作栏的收合（MotionDisclosure）决定，清单没了时它还留到收起动画放完，PlanCard 在里面画最后那张（修补轮 I-3） */}
      {shelf && <SectionBoundary key={address} label="shelf">
        <ConversationShelf key={address} feed={shelf} cwd={cwd} sid={sessionId} shown={shelfShown} max={shelfMax}
        ids={pluginIds} infos={infos} tabs={tabs} closed={dock?.closed} state={planState} plan={planTab}
        planContent={<div ref={setListSlot} className="cs-plan-slot" data-shelf-plan-list="" />}
        openPlugin={id=>{void openPluginForChat({tabId,leafId,cwd},id,undefined,{reveal:true}).catch(()=>showNote(tr('chat.plug.moveFail'),true))}}
        closePlugin={closeTab} more={id=>moreButton(nameOf(id),'sm',id)}
        pluginAdd={{cli:paneCli,running:!!sessionId,panels:true,attach:id=>attachPlugins(sessionId,[id],pluginChatDeps({tabId,leafId,cwd})).then(r=>r[0])}}
        renderPlugin={tab=><DockPageSlot bank={bank!} id={tab.id}/>}
        extras={<>{note&&<PluginNoteLine note={note} onDismiss={clearNote}/>}
          {menu?.id&&pluginIds.includes(menu.id)&&<CanvasContextMenu x={menu.x} y={menu.y} upward={menu.up} onClose={()=>setMenu(null)}
            items={pluginMenuItems(pluginBadges([menu.id],infos,states,dock,running,movedOnCanvas)[0],tr,{onClose:closeTab,onRemove:remove,onMove:move})}/>}</>}/>
      </SectionBoundary>}
      {present && (
        <div role="tablist" className="plugin-dock-tabs" data-dock-tabs="1">
          {/* 选中态用共享的 .is-selected（15a「分段 / 导航 / 菜单项」：强选中 --sel-bg + --sel-fg、不加粗，不自写底色） */}
          {segs.map((s) => (
            <span key={s.id} role="presentation" className="plugin-dock-seg-wrap">
              <button type="button" role="tab" aria-selected={segId === s.id} className={`ui-btn ui-btn--md ui-btn--ghost plugin-dock-seg${segId === s.id ? ' is-selected' : ''}`}
                data-dock-tab={s.id} data-flash={flash === s.id ? '1' : '0'} style={brandStyle(brandOf(s.id))} title={s.title} onClick={() => setSeg(s.id)}>
                <span className="plugin-dock-seg-label">{s.label}</span>
                {s.id === DOCK_PLAN && planTabSpinning(planTab) && <i className="plugin-dock-plan-spin" aria-hidden="true" />}
                {running.has(s.id) && <i className="plugin-dock-tab-dot" aria-hidden="true" />}
              </button>
              {segId === s.id && activeBadge && moreButton(activeBadge.name, 'md')}
            </span>
          ))}
        </div>
      )}
      <div className="plugin-dock-body">
        <div className="plugin-dock-chat" data-dock-chat="1" data-hidden={showChat ? '0' : '1'}>
          <DockActivityContext.Provider value={activity}><ConversationShelfContext.Provider value={shelf}>{children}</ConversationShelfContext.Provider></DockActivityContext.Provider>
        </div>
        {present && (
          <div className="plugin-dock-side" data-dock-panel="1" data-hidden={showChat ? '1' : '0'}>
            {/* 局部错误边界（2026-11-28）：抽屉里出错只坏抽屉，对话正文（上面的 children）不在里面、不跟着重挂 */}
            <SectionBoundary label="plugin-dock">
            {/* 清单页：页签头（PlanCard portal 进来的终止 / 未保存 / 错误条，宿主控件）在上，标注条 + 清单面板在下（DockPanelSlot，同插件页签）。
                只在清单确实存在时挂载；同一份清单期间切页签只 data-hidden，换了一份（planId 变）整页按 key 重挂——面板只在握手时读 params */}
            {planTab && (
              <div className="plugin-dock-page" data-dock-page={DOCK_PLAN} data-hidden={pageShown(DOCK_PLAN) ? '0' : '1'}>
                <div ref={setHeaderSlot} className="plugin-dock-plan-head" data-dock-plan-head="1" />
                <DockPanelSlot key={planTab.planId} tab={planPanelTab} canvasNode={canvasNode} leafId={leafId} cwd={cwd}
                  params={{ planId: planTab.planId, dock: true }} onPanelRpc={onPlanRpc} />
              </div>
            )}
            {tabs.map((tab) => (
              <div key={tab.id} className="plugin-dock-page" data-dock-page={tab.id} data-hidden={pageShown(tab.id) ? '0' : '1'}>
                {bank ? <DockPageSlot bank={bank} id={tab.id}/> : tab.broken ? (
                  // 停用的插件：没有插件内容，只有宿主自己的「已停用 + 从对话移除」——不画「插件提供的内容」标注条（别让宿主控件看着像插件画的）
                  <div className="plugin-dock-panel-body">
                    <div className="plugin-dock-broken" data-dock-broken="1">
                      <span>{tr('chat.dock.disabled', { name: tab.name })}</span>
                      <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" onClick={() => remove(tab.id, tab.name)}>{tr('chat.plug.remove')}</button>
                    </div>
                  </div>
                ) : (
                  <DockPanelSlot tab={tab} canvasNode={canvasNode} leafId={leafId} cwd={cwd} blocked={blockedOf(tab.id)} />
                )}
              </div>
            ))}
            {note && <div className="plugin-dock-note"><PluginNoteLine note={note} onDismiss={clearNote} /></div>}
            {menu && activeBadge && (
              <CanvasContextMenu x={menu.x} y={menu.y} upward={menu.up} onClose={() => setMenu(null)}
                items={pluginMenuItems(activeBadge, tr, { onClose: closeTab, onRemove: remove, onMove: move })} />
            )}
            </SectionBoundary>
          </div>
        )}
      </div>
      {bank&&tabs.map(tab=><DockPageContent key={tab.id} bank={bank} id={tab.id}>
        <SectionBoundary label="plugin-dock-page">
        {tab.broken?<div className="plugin-dock-broken" data-dock-broken="1"><span>{tr('chat.dock.disabled',{name:tab.name})}</span>
          <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" onClick={()=>remove(tab.id,tab.name)}>{tr('chat.plug.remove')}</button></div>:
          <DockPanelSlot tab={tab} canvasNode={canvasNode} leafId={leafId} cwd={cwd} blocked={blockedOf(tab.id)}/>}
        </SectionBoundary>
      </DockPageContent>)}
    </div>
    </PlanSidePanelContext.Provider>
    </PlanSideContext.Provider>
  )
}

/** 一个页签里的面板。每个页签一个、全部同时挂载（未选中的只是外层 data-hidden）。
 *  embedded 形态下加载中 / 出错 PluginPanel 都返回 null、只经 onUnavailable 通知（PluginPanel.tsx「嵌入头条」那段）——
 *  出错时这里盖一层「没打开 + 重试」；重试 = 换 key 重挂（新的一次 panelOpen）。popup 形态（纯分屏）PluginPanel 自己画错误与重试，不会走到这里。
 *  页签关掉 / 插件停用时整个槽卸载，重试次数与失败标记一起清掉。
 *  标注条在槽里画：面板没打开时盖上去的「没打开 + 重试」是宿主自己的控件，那一刻标注条藏起来（data-hidden，不卸载、面板也不动），
 *  别让宿主控件顶着「插件提供的内容」那行字（Task 12 审查）。
 *  清单页签（Task 14）也用它：params = 握手参数 { planId, dock }。只有 embedded 形态会把 params 交给面板，所以带了 params 的纯分屏也用 embedded，
 *  同时带 popup——保留「永远算选中」：embedded 没有节点身份时注入桥按「未选中」拦滚轮转给画布，面板就滚不动了。 */
function DockPanelSlot({ tab, canvasNode, leafId, cwd, params, onPanelRpc, blocked }: { tab: DockTab; canvasNode: CanvasNodeRef; leafId: string; cwd: string
  params?: Record<string, unknown>; onPanelRpc?: (method: string) => void
  /** 旁边这个对话的 AI 用不了这个插件：标注条另起一行说一句（悬停是完整原因），面板照常能用，它要找 AI 的两个动作由 PluginPanel 按它改道 */
  blocked?: string }): JSX.Element {
  const tr = useT()
  const [retry, setRetry] = useState(0)
  // 打不开的是哪一次挂载（形态 + 重试次数）：重试或换形态就是新的一次挂载，提示自动消失
  const [failed, setFailed] = useState<string | null>(null)
  const attempt = `${canvasNode ? 'node' : 'popup'}:${retry}`
  const down = failed === attempt
  return (
    <>
      <div className="plugin-dock-label" data-dock-label="1" data-hidden={down ? '1' : '0'}>{tr('chat.dock.label', { name: tab.name })}
        {blocked && <span className="plugin-dock-unsupported" data-dock-unsupported="" title={`${tr('chat.dock.unsupported')} · ${blocked}`}>{tr('chat.dock.unsupported')}</span>}</div>
      <div className="plugin-dock-panel-body">
        {down && (
          <div className="plugin-dock-broken" data-dock-unavailable="1">
            <span>{tr('chat.dock.unavailable', { name: tab.name })}</span>
            <button type="button" className="ui-btn ui-btn--sm" onClick={() => setRetry((r) => r + 1)}>{tr('chat.dock.retry')}</button>
          </div>
        )}
        <PluginPanel key={`${tab.id}:${tab.panelId}:${attempt}`} dock={{ leafId, name: tr('chat.dock.chat'), blocked }}
          {...(canvasNode ? { embedded: { params: params ?? {} } } : params ? { popup: true, embedded: { params } } : { popup: true })}
          onUnavailable={() => setFailed(attempt)} onAvailable={() => setFailed(null)} onPanelRpc={onPanelRpc}
          ctx={{ nodeId: canvasNode?.nodeId ?? '', frameId: canvasNode?.frameId ?? '', projectId: null, cwd, props: { pluginId: tab.id, panelId: tab.panelId } }} />
      </div>
    </>
  )
}
