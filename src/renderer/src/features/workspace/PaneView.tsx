import { WORKBENCH_MODAL_REGION } from '../../ui/workbenchModal'
import {BotActivityTag} from '../projectBot/BotActivityTag'
import {botTaskId} from '../status/botActivity.ts'
import {BotIdentityMark} from '../projectBot/BotPortrait'
import {BotMemberPanel} from '../projectBot/BotMemberPanel'
import { BotConversationPanel } from '../projectBot/BotConversationPanel'
import {isBotPane,orderInHost} from '../projectBot/orderPane'
import {projectIdOfFrame} from '../../store/canvas/frameProjectId'
import { BotOrderPanel } from '../projectBot/BotOrderPanel'
import { UsersIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import { memo, lazy, Suspense, useCallback, useEffect, useRef, useState, useLayoutEffect, useMemo} from 'react'
import { useMaximizeFlip } from './useFlip.ts'
import { useBornMotion } from '../canvas/bornMotion'
import { asideStyle, canvasBox, useAsideMaximizeFade } from './paneAside'
import { PaneAsideContext } from '../agentChat/PaneAsideContext'
import type { CSSProperties } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useBoundOwner } from '../accounts/boundOwner'
import { useStore } from '../../store'
import type { LeafNode, PaneKind, Rect } from '../../layout'
import { useCanvasDrag, useResizeDrag } from '../canvas/useResizeDrag.ts'
import { TerminalView } from '../terminal/TerminalView'
import { CodeView } from '../editor/CodeView'
import { DiffView } from '../editor/DiffView'
import { ImageView } from '../image/ImageView'
import { HistoryView } from '../git/HistoryView'
import { ChatNavView } from '../chat/ChatNavView'
import { AgentChatView } from '../agentChat/AgentChatView'
import { PaneHeadSlotContext } from '../agentChat/PaneHeadSlotContext'
import { PluginDockHost } from '../agentChat/PluginDockHost'
import { WebView } from '../web/WebView'
import { PaneHiddenContext, PaneKeyContext } from './paneVisibility'
import { useCanvasWheelPassthrough } from '../canvas/wheelPassthrough'
import { handleModuleMouseDown } from '../canvas/dblClickMaximize'
import { armBlankDeselect } from '../canvas/blankClickDeselectRun'
import { makeSubframeDrop } from '../canvas/subframeDrop'
import { pressSelect, startGroupDrag } from '../canvas/groupDragRun.ts'
import { AgentCmdBar } from '../canvas/AgentCmdBar'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { useTruncated } from '../../ui/useTruncated.ts'
import { nameTip } from '../../../../shared/names.ts'
import { agentFaceText } from '../../ui/AgentAvatar'
import { ConvStatusChip, statusIconId } from '../../ui/ConversationRow'
import { SmoothWidth } from '../../ui/motion/SmoothWidth'
import { SwapIcon } from '../../ui/motion/SwapIcon.tsx'
import { useTermRow } from '../status/useStatus'
import { termStatusLook, rowStatusOf } from './sessionRows.ts'
import { chatRowMetaOf, type ChatRowMeta } from '../agentChat/chatRowMeta.ts'
import { useChatLiveOf, type ChatLive } from '../agentChat/chatLive.ts'
import { useTeamBrief } from '../team/useTeamBriefs'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import './paneHeadingMeta.css'

// 词典懒加载：242 词条的内联 SVG bundle 有 368KB，不该进主包，首次打开词典面板才拉取
const DictView = lazy(() =>
  import('../dict/DictView').then((m) => ({ default: m.DictView }))
)
// 代码可视化同样懒加载：只有真打开这个面板才需要它
const CodeGraphView = lazy(() =>
  import('../codegraph/CodeGraphView').then((m) => ({ default: m.CodeGraphView }))
)
const WikiView = lazy(() => import('../wiki/WikiView').then((m) => ({ default: m.WikiView })))
import { useContentLod, useFocusWithin } from '../canvas/contentLod'
import { LodCover } from '../canvas/LodCover'
import {
  TerminalIcon,
  CodeIcon,
  ImageIcon,
  GitBranchIcon,
  MessageIcon,
  DictIcon,
  ChevronDownIcon,
  CloseIcon,
  MaximizeIcon,
  RestoreIcon,
  SplitHIcon,
  SplitVIcon,
  CheckIcon,
  GlobeIcon,
  FilesIcon,
  SparkleIcon
} from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'

const PANE_GAP = 3

// 下拉框可切换到的面板类型（不含 history —— 它只从侧栏「版本」打开）
const KIND_OPTIONS: { kind: PaneKind; Icon: typeof TerminalIcon }[] = [
  { kind: 'terminal', Icon: TerminalIcon },
  // AI 对话排在终端后面：它是新建 Frame 时的默认节点，但已有节点要换成它得能选得到
  { kind: 'agent', Icon: SparkleIcon },
  { kind: 'code', Icon: CodeIcon },
  { kind: 'image', Icon: ImageIcon },
  { kind: 'web', Icon: GlobeIcon },
  { kind: 'dict', Icon: DictIcon },
  { kind: 'wiki', Icon: FilesIcon }
]

// 显示当前类型用（含 history/agent，供头部展示）
const KIND_ICON: Record<PaneKind, typeof TerminalIcon> = {
  terminal: TerminalIcon,
  code: CodeIcon,
  image: ImageIcon,
  history: GitBranchIcon,
  codegraph: GitBranchIcon,
  chat: MessageIcon,
  agent: SparkleIcon,
  botMember: MessageIcon,
  botOrder: UsersIcon,
  botConversation: UsersIcon,
  dict: DictIcon,
  web: GlobeIcon,
  wiki: FilesIcon
}
/** 面板类型名在渲染时按当前语言取，不在模块顶层固化 */
function kindLabel(tr: T, kind: PaneKind): string {
  return tr(`settings.pane.kind.${kind}` as const)
}

/** 画布 AI 对话模块左上角的白框。平时是类型图标；对话已经绑定了某位使用者（有第二位使用者时）就可以点一下：
 *  临时换成这位使用者的头像（首字母），旁边弹一个几秒就自己消失的气泡「本对话绑定：xx」，然后还原。没有绑定信息时和以前一模一样（不可点）。 */
function AgentBadge({ leafId, icon, label }: { leafId: string; icon: JSX.Element; label: string }): JSX.Element {
  const tr = useT()
  const bound = useBoundOwner(leafId)
  const [show, setShow] = useState(false)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!show) return
    const id = setTimeout(() => setShow(false), 2600)
    return () => clearTimeout(id)
  }, [show])
  useEffect(() => { if (!bound) setShow(false) }, [bound])
  const name = bound ? (bound.missing ? tr('accounts.removed') : bound.owner || tr('accounts.me')) : ''
  const reveal = (): void => {
    if (!bound) return
    const r = ref.current?.getBoundingClientRect()
    if (r) setPos({ x: r.right + 8, y: r.top + r.height / 2 })
    setShow(true)
  }
  return (
    <>
      <span
        ref={ref}
        className={`cfile-badge${bound ? ' is-clickable' : ''}`}
        {...(bound ? { role: 'button', tabIndex: 0, 'aria-label': tr('accounts.boundBubble', { name }), onClick: reveal, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reveal() } } } : {})} // ime-allow: 白框是 role=button 的可点元素，回车 / 空格是按钮的键盘激活，不是文本输入
      >
        {show && bound ? <span className="cfile-badge-av">{[...name][0]}</span> : icon}
      </span>
      {show && bound && createPortal(<PopExit><div className="cfile-bound-tip" role="status" style={{ left: pos.x, top: pos.y }}>{tr('accounts.boundBubble', { name })}</div></PopExit>, document.body)}
      <span className="cfile-title">{label}</span>
    </>
  )
}

function PaneKindSelect({
  kind,
  onChange,
  canvasMode,
  leafId,
  compact
}: {
  kind: PaneKind
  onChange: (kind: PaneKind) => void
  /** 白框点击要读这个节点的绑定使用者（按 leafId） */
  leafId: string
  /** 画布模式下排除「辞典」——它改由标题栏叫出的浮动面板承载（且作为画布节点会崩溃） */
  canvasMode?: boolean
  /** 分屏里的 AI 对话：只留图标 + ⌄（方案 B，头部让位给别的）；名字放进悬停提示 */
  compact?: boolean
}): JSX.Element {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const options = canvasMode ? KIND_OPTIONS.filter((o) => o.kind !== 'dict') : KIND_OPTIONS

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (e.target instanceof Node && btnRef.current?.contains(e.target)) return
      setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const current = { label: kindLabel(tr, kind), Icon: KIND_ICON[kind] }

  // Canvas nodes have a fixed identity, matching the file/web node header.
  // Keep the switcher for split panes only; never convert a running canvas session here.
  const fixedCanvasHeading = () => (
    <>
      <span className="cfile-badge"><current.Icon size={13} /></span>
      <span className="cfile-title">{current.label}</span>
    </>
  )
  // A Bot leaf never converts to another type, including in split view.
  if (kind === 'botOrder' || kind === 'botConversation' || kind === 'botMember') {
    return canvasMode ? fixedCanvasHeading() : <span className="pane-kind-btn"><current.Icon size={13}/>{current.label}</span>
  }
  if (canvasMode && (kind === 'terminal' || kind === 'agent')) {
    if (kind === 'agent') return <AgentBadge leafId={leafId} icon={<current.Icon size={13} />} label={current.label} />
    return fixedCanvasHeading()
  }

  return (
    <>
      <button
        ref={btnRef}
        className={`pane-kind-btn${open ? ' open' : ''}`}
        data-tip={compact ? `${current.label} · ${tr('settings.pane.switchTip')}` : tr('settings.pane.switchTip')}
        onClick={() => {
          const r = btnRef.current!.getBoundingClientRect()
          setMenuPos({ x: r.left, y: r.bottom + 6 })
          setOpen((v) => !v)
        }}
      >
        <current.Icon size={13} />
        {!compact && <span>{current.label}</span>}
        <ChevronDownIcon size={12} className="pane-kind-chevron" />
      </button>
      {open &&
        // Portal 到 body：玻璃面板的 backdrop-filter 会让 position:fixed
        // 相对面板定位并被 overflow:hidden 裁切，必须逃逸出去
        createPortal(
          <PopExit><div className="glass-menu" style={{ left: menuPos.x, top: menuPos.y }}>
            {options.map(({ kind: k, Icon }) => (
              <button
                key={k}
                className={`glass-menu-item${k === kind ? ' selected' : ''}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setOpen(false)
                  if (k !== kind) onChange(k)
                }}
              >
                <Icon size={14} />
                <span>{kindLabel(tr, k)}</span>
                {k === kind && <CheckIcon size={12} className="glass-menu-check" />}
              </button>
            ))}
          </div></PopExit>,
          document.body
        )}
    </>
  )
}

/** 画布模式下节点的屏幕像素定位（世界坐标 × 视口换算的结果 + 拖动所需上下文） */
export interface CanvasPlacement {
  /** Maximized sibling: keep geometry, suppress painting and interaction. */
  concealed?: boolean
  left: number
  top: number
  w: number
  h: number
  scale: number
  frameId: string
  nodeId: string
  nodeX: number
  nodeY: number
  /** 节点上手动起的名（画布节点重命名）；没起过 = undefined。**改名框初值只用它**（见 nodeTitle.ts 文件头） */
  name?: string
  /** 没手动起名时标题栏显示的名字（PaneLayer 按 nodeTitle.ts 的 nodeAutoName 算：AI 对话 = 标签自定义名 → 对话标题 → 标签标题，
   *  别的面板 = 标签标题）。显示 = name ?? autoName */
  autoName?: string
  /** 最大化沉浸：铺满画布视口、1:1 字号、盖住其它内容 */
  maximized?: boolean
  /** 看板模式：位置来自卡片里那个空槽位的实测坐标，不是画布世界坐标。
   *  复用同一套定位是为了**不换父容器** —— 换了 xterm 就重挂载，会话和滚动缓冲全丢。
   *  但画布特有的交互（拖节点、拉伸、选中）在看板里都不该有：卡片是被拖的那个，
   *  终端只是嵌在里面的内容。 */
  board?: boolean
  /** 成员对话浮窗（协作面板 P3 T37）：位置来自浮窗外壳里槽位的实测坐标（同 board 的做法，不换父容器），
   *  层级压过最大化的节点（派活的那段对话可能正最大化着） */
  floating?: boolean
}

interface Props {
  tabId: string
  leaf: LeafNode
  rect: Rect
  isActive: boolean
  /** 隐藏但保持挂载（非激活 tab 或画布模式下的 leaf）——终端不断连的关键 */
  hidden?: boolean
  /** 画布模式定位；存在时用像素 + transform 缩放，否则用分屏百分比 rect */
  canvasRect?: CanvasPlacement
  /** 面板层附属槽的容器（`PaneLayer` 的 `.pane-asides`，见 paneAside.ts）。画布 / 看板 / 分屏都传（助理窗格不传），
   *  这样切视图时槽不卸载；个人 agent 对话在里面 portal 自己的 `.pane-aside`，对话的附属件经 PaneAsideContext 住进去，
   *  画布以外的视图里槽 display:none */
  asideHost?: HTMLElement | null
}

// Position changes must not rerender heavy content with unchanged props.
// Default shallow comparison only: internal store/state updates still propagate.
const StableTerminalView = memo(TerminalView)
const StableAgentChatView = memo(AgentChatView)
/** 没接插件的对话给页签侧面板的空列表：模块级常量，别每次渲染新建一个 [] */
const NO_PLUGIN_IDS: readonly string[] = []

export function PaneView({ tabId, leaf, rect, isActive, hidden, canvasRect, asideHost }: Props): JSX.Element {
  const tr = useT()
  const setPaneKind = useStore((s) => s.setPaneKind)
  const moveNode = useStore((s) => s.moveNode)
  const settleNode = useStore((s) => s.settleNode)
  const resizeNode = useStore((s) => s.resizeNode)
  const settleResize = useStore((s) => s.settleResize)
  const splitLeaf = useStore((s) => s.splitLeaf)
  const closeLeaf = useStore((s) => s.closeLeafSafely)
  const setActiveLeaf = useStore((s) => s.setActiveLeaf)
  const openChat = useStore((s) => s.openChat)
  const tabCwd = useStore((s) => s.tabs.find((t) => t.id === tabId)?.cwd ?? '')
  const renameNode = useStore((s) => s.renameNode)
  const [editingName, setEditingName] = useState(false)
  /** 改名框的初值：双击进入编辑那一刻标题栏显示的名字（见下面 nodeName），编辑期间不跟着变 */
  const [renameFrom, setRenameFrom] = useState('')
  /** 分屏 AI 对话头里的槽（见 PaneHeadSlotContext）；用 state 存元素，挂上后触发一次渲染把它交给对话 */
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null)
  const [metaSlot, setMetaSlot] = useState<HTMLElement | null>(null)
  const headSlots = useMemo(() => ({ head: headSlot, meta: metaSlot }), [headSlot, metaSlot])
  // 节点标题显示的名字：手动名 → 自动名（P2c-1 任务 7：没改过名的对话节点显示对话标题，不再是项目名）。
  // 改名框从它起步（双击那一刻取一次存进 renameFrom）：原样回车 = 提交值等于初值，useInlineEdit 走取消、不调 renameNode，
  // 所以不会把对话标题冻成手动名；编辑期间对话摘要更新了也不换初值，免得「回车提交旧标题」被当成改动。终端 / 文件节点照旧带出标签标题
  const nodeName = canvasRect ? canvasRect.name ?? canvasRect.autoName ?? '' : ''
  // 标题栏名字被截断（省略号显示出来了）才在悬停里补名字
  const nameRef = useTruncated<HTMLSpanElement>(nodeName)
  // 画布 AI 对话节点标题上的状态（P2c-1 任务 7）；agent 与模型 2026-12-14 起不在标题上显示（用户：模块标题默认不出 agent 图标和模型名），只进名字的悬停提示。
  // 是哪家 agent、什么模型只经 chatRowMetaOf 取（先后表在 chatRowMeta.ts；不许自己拼 pane.cli ?? pane.resumeCli——下拉换过它不变）；
  // 状态与侧栏会话行同一份判据和样子（termStatusLook：在跑但叫了你 = 「轮到你」；芯片同 ConversationRow）；角色卡在这里查一次。
  // 订阅都收窄到这一个对话：useTermRow 是一个字符串指纹，useTeamBrief / useChatLiveOf 只在这个对话那一项变了才换值——
  // 别的对话推送、换模型不让画布上所有面板重渲染；不是对话的面板 useTeamBrief 不订阅
  const agentPane = leaf.pane.kind === 'agent' ? leaf.pane : null
  /** 只对画布上的个人对话（canvasRect && pane.kind === 'agent' && pane.owner !== 'assistant'）；Bot 对话的节点头走 canvasOwnsBotHeading 那支，不动 */
  const nodeHeadMeta = !!canvasRect && !!agentPane && agentPane.owner !== 'assistant'
  const headRow = useTermRow(agentPane?.sessionId)
  const headLook = termStatusLook(headRow)
  const headStatus = rowStatusOf(headLook.status, tr)
  const headBrief = useTeamBrief(agentPane?.sessionId)
  const liveOne = useChatLiveOf(leaf.id)
  const headLive = useMemo((): ReadonlyMap<string, ChatLive> => new Map(liveOne ? [[leaf.id, liveOne]] : []), [leaf.id, liveOne])
  const headMeta: ChatRowMeta = agentPane ? chatRowMetaOf({ leafId: leaf.id, sessionId: agentPane.sessionId, paneCli: agentPane.cli, resumeCli: agentPane.resumeCli, live: headLive, briefs: headBrief ? [headBrief] : null }) : {}
  const cardOf = useRoleCardOf(isPluginRoleId(agentPane?.roleId))
  const headCard = cardOf(agentPane?.roleId)
  /** 名字的悬停提示里那一行「角色 · agent · 模型」——和对话行同一个 agentFaceText（角色名走 roleText） */
  const headFace = agentFaceText(headCard, headMeta.cli, headMeta.model)
  const beginResize = useResizeDrag()
  // 拖动节点头同样要让 iframe 让出指针（2026-09-29：插件 iframe 始终接收指针后，划过面板会丢 mouseup）
  const beginDrag = useCanvasDrag()
  const paneRef = useRef<HTMLDivElement>(null)
  // 面板层附属槽（paneAside.ts）：槽元素用回调 ref 存进 state，挂上后渲染一次把它经 PaneAsideContext 交给对话的附属件。
  // 回调 ref 必须稳定（useCallback）——每次渲染换一个函数，React 会先给 null 再给元素，附属件的 portal 跟着拆了重建
  const asideRef = useRef<HTMLDivElement | null>(null)
  const [asideEl, setAsideEl] = useState<HTMLDivElement | null>(null)
  const setAside = useCallback((el: HTMLDivElement | null) => {
    asideRef.current = el
    setAsideEl(el)
  }, [])
  // 附属件（工作栏）的面板开着 = 这个对话「在用」，不进低倍 LOD（见下面 useContentLod）
  const [shelfOpen, setShelfOpen] = useState(false)
  // 输入区顶 → pane 底（布局像素）：对话的输入区在改尺寸时报上来（agentChat/composerClearance.ts），asideStyle 只在最大化时
  // 写成槽上的 --aside-composer，最大化的工作栏面板据此停在输入区上方（Ruling 12）。
  // 最新值总记在 ref 里；**只有最大化时**才提交成 state，而且在观察器回调里 flushSync 当场提交（Ruling 15：普通 setState 晚一个任务，
  // 输入区长高的那一帧面板压住输入区）。没最大化时不渲染这一层（4B 评审 I-2 / T4A-r1：每次换行都同步重渲染 PaneView 和整棵工作栏）；
  // 进最大化那一刻由下面 isMax 旁的 layout effect 从 ref 取初值，最大化后的第一帧就是对的
  const composerClearRef = useRef<number | null>(null),
    composerMaxRef = useRef(false)
  const [composerClear, setComposerClearState] = useState<number | null>(null)
  const setComposerClear = useCallback((px: number | null) => {
    composerClearRef.current = px
    if (composerMaxRef.current) flushSync(() => setComposerClearState(px))
  }, [])
  // 对话里开着自己的模态框（执行清单「查看详情」）：最大化时槽落到 pane 之下（asideStyle 的 underModal，Task 8 修补轮 I-2）
  const [asideUnderModal, setUnderModal] = useState(false)
  const asideCtx = useMemo(() => ({ el: asideEl, setShelfOpen, setComposerClear, setUnderModal }), [asideEl])

  // 最大化 / 还原的丝滑动画。**逻辑在 `useFlip.ts`，四个可最大化的模块共用一份** ——
  // 这里原来是内联的，画布上那三个节点想用只能抄，于是 2026-09-07 抽了出去。
  useMaximizeFlip(
    paneRef,
    canvasRect && !canvasRect.concealed ? { left: canvasRect.left, top: canvasRect.top, w: canvasRect.w * canvasRect.scale, h: canvasRect.h * canvasRect.scale } : null,
    !!canvasRect?.maximized
  )
  // 出生动画（features/canvas/bornMotion.ts）。PaneView 从 leaf 建出来就一直挂着，
  // 「出现在画布上」= 第一次拿到画布 placement 的那一刻，不是挂载 —— 所以判据是可见性 + 新建登记。
  // 只认画布节点（看板 / 最大化 / 被最大化藏起来的不算）；`.pane` 的原点是左上角，见 originTopLeft。
  // 附属槽和 pane 同一个盒子，同一次登记（takeBorn 只取一次）经 extra 一起播
  useBornMotion(
    paneRef,
    canvasRect && !canvasRect.board ? canvasRect.nodeId : null,
    !!canvasRect && !canvasRect.board && !canvasRect.concealed && !canvasRect.maximized && !hidden,
    'node',
    { originTopLeft: true, extra: asideRef }
  )
  // 画布模式下本终端节点的选中 key，供高亮 + 点选
  const selKey = canvasRect && !canvasRect.board ? 'n:' + canvasRect.frameId + ':' + canvasRect.nodeId : ''
  const selected = useStore((s) => (selKey ? s.canvasSel.includes(selKey) : false))
  const isCanvas = !!canvasRect

  // 画布模式：滚轮落在本模块上时——「选中」才让模块内部（终端/预览）自己滚动，
  // 「未选中」则拦下滚轮平移/缩放画板（与画板空白处一致，鼠标经过模块不再抢走 pan）。
  // 终端浮在 pane-layer、滚轮不经 canvas-viewport，故这里在 pane 上加原生捕获监听（passive:false 方可 preventDefault）。
  //
  // **看板模式必须排除掉。** 它跟画布共用 canvasRect 定位（为的是不换父容器、
  // xterm 不重挂载），于是 isCanvas 也跟着为真，这套拦截就一起挂上了 ——
  // 后果有两个，都很隐蔽：
  //   1. 看板里点开的终端翻不动 scrollback（滚轮在 capture 阶段就被 stopPropagation 掉，
  //      xterm 根本收不到）；
  //   2. 更糟的是它照旧去 setViewport 平移**画布**的视口 —— 你在看板里滚几下，
  //      切回画布发现整个画面跑掉了，而看板上什么都没发生，根本联想不到是这里。
  // 看板没有可平移的画布，这套逻辑在那儿没有任何意义。
  // 驱动画布那段（平移 / ctrl 缩放）已提到 canvas/wheelPassthrough.ts —— 标记层要用同一套，
  // 各写一份的话以后改缩放手感会漏改一处，而症状只是「有的地方手感不一样」，很难查。
  useCanvasWheelPassthrough(
    paneRef,
    isCanvas && !canvasRect?.board,
    // 铺满视口时画布已经被整个盖住，「滚轮平移画布」没有任何意义 —— 直接放行。
    // 最大化时 store 那边也会顺手选中它，这里是第二道：即使选中状态没同步上，
    // 滚轮该归内容还是归内容
    () =>
      !!canvasRect?.maximized ||
      (!!selKey && useStore.getState().canvasSel.includes(selKey)) // 选中 → 放行给模块内容
  )

  const pane = leaf.pane
  // 主 Bot 和个人对话共用槽；只给主 Bot 在分屏内也展示，不改变普通分屏与成员浮窗。
  // 槽随 leaf 保持（asideHost 在 PaneLayer 生命期内是同一个节点，三种视图都给），
  // **不看 placement / 看板 / 当前视图**：portal 目标与槽元素在 leaf 生命期内不许换（含切视图）——换了附属件的子树要重挂，
  // 清单面板的 iframe 会重载。被裁掉 / 看板 / 浮窗 / 分屏时槽 display:none，节点还在（asideStyle）
  const asideOn = !!asideHost && ((pane.kind === 'agent' && !pane.owner) || pane.kind === 'botConversation')
  const splitBot = useStore(s => pane.kind === 'botConversation' && s.viewMode === 'split')
  const botInScope = useStore((s) => !isBotPane(pane) || (
    s.projects.some((p) => p.id === pane.projectId) && orderInHost(pane,
      s.tabs.find((t) => t.id === tabId)?.projectId,
      canvasRect ? projectIdOfFrame(s.canvas.frames, canvasRect.frameId) : undefined)
  ))
  // Stored node geometry is authoritative. New nodes are viewport-capped at creation;
  // mount-time widening would undo that cap and mutate existing user layouts.
  const hasFile = pane.kind === 'code' || pane.kind === 'image'
  const fileName = hasFile && pane.filePath ? pane.filePath.split('/').pop() : null

  // 实时缩放比（每帧跟手）由 canvasBox 写成 pane 的 scale(canvasRect.scale)
  // ── canvasCommittedScale 这里不再用了（2026-08-30 改真缩放）──────────
  // 它原来的用途：画布终端按「落定的缩放比」重排字号，缩放手势中先用 transform
  // 做视觉预览，停定后再真正 fit。真缩放之后终端在自己的坐标系里恒为 1:1、
  // 视觉缩放全交给 pane 的 transform，**没有「落定」这件事了**。
  // store 里那个字段还在（画布场景要持久化它），PaneLayer 也还引着，
  // 但渲染这一侧不再依赖它 —— 别再从它推导终端该多大。
  const setMaximizedNode = useStore((s) => s.setMaximizedNode)
  const canvasTerm = !!canvasRect && pane.kind === 'terminal'
  // 还没探测出结果（null）时按「可用」渲染，避免启动瞬间控制条闪一下才出现
  const agentCli = useStore((s) => s.agentCli)
  const agentAvailable = !agentCli || agentCli.claude || agentCli.codex
  const isMax = !!canvasRect?.maximized
  // 输入区收口（见上面 setComposerClear）：进最大化时从 ref 取当前值、之后才同步提交；还原后不再提交
  useLayoutEffect(() => {
    composerMaxRef.current = isMax || splitBot
    if (composerMaxRef.current) setComposerClearState(composerClearRef.current)
  }, [isMax, splitBot])
  // 最大化：脱离画布缩放，按 1:1 渲染（字号正常，真沉浸）
  // 附属槽不套上面的 useMaximizeFlip（还原是非等比 scale(w, h)，附属件会被压扁）：翻转那刻藏起、FLIP 放完在终点淡入
  useAsideMaximizeFade(asideRef, isMax)

  // 画布模式：终端=按 committed 像素尺寸 + 缩放手势中 transform 预览；其它节点=像素定位 + 整体位图缩放；分屏=百分比 rect
  const paneStyle: CSSProperties = canvasRect
    ? canvasTerm
      ? {
          ...canvasBox(canvasRect, !!hidden),
          pointerEvents: canvasRect.concealed ? 'none' : undefined,
          zIndex: canvasRect.floating ? 400 : isMax ? 200 : undefined,
          // 浮窗里的对话要实色底：窗格本身是毛玻璃，浮在任务树上会把底下的卡片透出来
          background: canvasRect.floating ? 'var(--s-1)' : undefined
        }
      : {
          ...canvasBox(canvasRect, !!hidden),
          pointerEvents: canvasRect.concealed ? 'none' : undefined,
          zIndex: canvasRect.floating ? 400 : isMax ? 200 : undefined,
          background: canvasRect.floating ? 'var(--s-1)' : undefined
        }
    : {
        display: hidden ? 'none' : undefined,
        left: `calc(${rect.x * 100}% + ${PANE_GAP}px)`,
        top: `calc(${rect.y * 100}% + ${PANE_GAP}px)`,
        width: `calc(${rect.w * 100}% - ${PANE_GAP * 2}px)`,
        height: `calc(${rect.h * 100}% - ${PANE_GAP * 2}px)`
      }

  const canvasSession = !!canvasRect && !canvasRect.board && (pane.kind === 'terminal' || pane.kind === 'agent' || isBotPane(pane))

  // Board/floating slots can have frame coordinates but no visible node header.
  // The same leaf survives view switches; exactly one header owns identity and status.
  const canvasOwnsBotHeading = canvasSession && botInScope && pane.kind === 'botConversation'

  // 低倍缩放内容 LOD（canvas/contentLod.ts，画布流畅度 P2）：画布缩到 0.5 以下时内容区换快照，组件与会话全活着。
  // 选中 / 激活 / 最大化 / 被藏 / 含焦点 / 看板 / 浮窗不降级
  const bodyRef = useRef<HTMLDivElement>(null)
  const focusIn = useFocusWithin(paneRef)
  const lod = useContentLod(
    canvasSession && !canvasRect?.floating ? 'pane:' + leaf.id : null,
    bodyRef,
    // isActive：键盘 / canvas_focus_node 激活了它但没选中，content-visibility 里的东西聚焦不了，打字会落空
    // shelfOpen：附属件（工作栏）的面板开着 = 正在用这个对话，同「选中 / 含焦点」；只在槽还在时算数，
    // 使用者忘了复位也不会让这个对话永远不进 LOD
    selected || isActive || isMax || !!canvasRect?.concealed || !!hidden || focusIn || (shelfOpen && !!asideEl),
    canvasRect ? Math.min(canvasRect.w, canvasRect.h) * canvasRect.scale : Infinity
  )

  // 画布模式下拖动节点头部 → 改节点相对坐标（moveNode）
  const onCanvasHeadDown = (e: React.MouseEvent): void => {
    if (!canvasRect || canvasRect.board || e.button !== 0) return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    e.stopPropagation()
    // 选中由 pane 的 onMouseDownCapture 统一处理
    const { frameId, nodeId, nodeX, nodeY, scale } = canvasRect
    // 多选里的一个：整组一起拖（groupDragRun.ts）
    if (startGroupDrag('n:' + frameId + ':' + nodeId, e, beginDrag)) return
    const sx = e.clientX
    const sy = e.clientY
    const drop = makeSubframeDrop(frameId, nodeId)
    const onMove = (ev: MouseEvent): void => {
      drop.track(ev.clientX, ev.clientY) // 悬停子 Frame 1s → 移入
      if (drop.done) return
      moveNode(frameId, nodeId, nodeX + (ev.clientX - sx) / scale, nodeY + (ev.clientY - sy) / scale)
    }
    const onUp = (): void => {
      drop.end()
      if (!drop.done) settleNode(frameId, nodeId)
    }
    beginDrag(onMove, onUp)
  }

  // 画布模式下拖右下角 → 调节节点尺寸（终端会经 ResizeObserver 自动 fit 重算行列）
  const onCanvasResize = (e: React.MouseEvent): void => {
    if (!canvasRect || canvasRect.board || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const { frameId, nodeId, w, h, scale } = canvasRect
    const sx = e.clientX
    const sy = e.clientY
    const onMove = (ev: MouseEvent): void =>
      resizeNode(frameId, nodeId, w + (ev.clientX - sx) / scale, h + (ev.clientY - sy) / scale)
    beginResize(onMove, () => {
      settleResize(frameId, nodeId) // 松手让位，见 canvas/layout.ts 的 pushDownOverlaps
    })
  }

  return (
    <div
      ref={paneRef}
      // has-rz / is-agent：原来是 CSS 里的 `.pane:has(.pane-rz)` / `.pane:has(.agent-chat-view)`。:has() 以整个 .pane 为锚点，
      // 流式输出每次往里插节点，Blink 都要把 .pane 重新算一遍样式（真实画布 4 路流式：1 秒 860 次 `Affected by :has()`）。
      // 这两个条件 React 渲染时本来就知道（pane-rz 只在 canvasRect 存在时渲染、agent-chat-view 只在 kind==='agent' 时渲染），直接给类名。
      className={`pane${canvasSession ? ' cfile-node' : ''}${isActive ? ' active' : ''}${selected ? ' sel' : ''}${isMax && canvasSession ? ' pane-max' : ''}${canvasRect ? ' has-rz' : ''}${pane.kind === 'agent' ? ' is-agent' : ''}${!canvasRect && pane.kind === 'agent' && pane.owner !== 'assistant' ? ' has-slim-head' : ''}`}
      data-leaf-id={leaf.id}
      data-floating={canvasRect?.floating ? '' : undefined}
      // 助理对话窗格浮在助理面板的槽位上：它在面板的 DOM 外面，点它不能被「点外面收起」当成外面（store/rightPanel.ts）
      data-rp-region={leaf.pane.kind === 'agent' && leaf.pane.owner === 'assistant' ? '' : undefined}
      style={paneStyle}
      onMouseDown={canvasRect ? undefined : () => setActiveLeaf(tabId, leaf.id)}
      // 画布：点终端任意部分即选中该模块（捕获阶段，不 preventDefault 故仍可在终端里输入/选字）
      onMouseDownCapture={
        canvasRect && selKey
          ? (e) => {
              // 原生 <dialog>（工作栏的全屏预览框、会话文件预览框）portal 到 body，但在 React 树里挂在本对话底下，按下照样冒泡到
              // 这里：没选中时在框里双击会把对话最大化、点框里空白会取消选中——框里的按下一律不归对话（2026-11-30 Task 6B）。
              // 只认「不包着本 pane」的那个 dialog：哪天 pane 自己被渲染在 <dialog> 里，它自己的按下照常（修补轮 1 · m6）
              const dlg = (e.target as Element).closest?.('dialog')
              if (dlg && !dlg.contains(e.currentTarget)) return
              const modal = (e.target as Element).closest?.(WORKBENCH_MODAL_REGION)
              if (modal && !modal.contains(e.currentTarget)) return
              // 未选中时双击 → 最大化（口径见 canvas/dblClickMaximize.ts）；看板里的终端不参与
              if (!canvasRect.board && !isMax &&
                handleModuleMouseDown(e, selKey, selected, false, () => setMaximizedNode({ frameId: canvasRect.frameId, nodeId: canvasRect.nodeId }))) return
              armBlankDeselect(e, selKey, isMax) // 必须在选中之前：它要看「按下之前」的选中集合
              if (!(e.target as HTMLElement).closest('button, input'))
                pressSelect(selKey, e)
            }
          : undefined
      }
    >
      {/* 看板里卡片自己有头（项目名 + 状态点 + 终端下拉），终端再来一个头就是重复，
          而卡片本来就矮，省下这 28px 全给终端内容 */}
      <div
        className={canvasSession ? 'cfile-head' : 'pane-header'}
        hidden={!!canvasRect?.board}
        style={
          canvasRect
            ? // 改真缩放之后**不再需要 zoom 补偿**：面板本身按 1:1 布局、整体 transform 缩放，
              // 头部跟着一起缩就对了。留着 `zoom: effScale` 会缩两次（外层 transform 一次、
              // 这里再一次），节点越小头部越扁
              { cursor: 'move' }
            : undefined
        }
        onMouseDown={canvasRect ? onCanvasHeadDown : undefined}
      >
        {canvasOwnsBotHeading ? <><BotIdentityMark projectId={pane.projectId} botId={pane.botId} showName showBadge={false} framePortrait={(face) => <span className="cfile-badge cfile-badge--bot">{face}</span>}/><BotActivityTag taskId={botTaskId(pane)} surface="canvas"/></> : <PaneKindSelect
          kind={pane.kind}
          canvasMode={!!canvasRect}
          leafId={leaf.id}
          compact={!canvasRect && pane.kind === 'agent' && pane.owner !== 'assistant'}
          onChange={(k) => void setPaneKind(tabId, leaf.id, k)}
        />}
        {/* AI 对话节点：「AI 对话」之后、名字之前是状态（没有不占位；出现 / 消失时这一格宽度滑过去，换状态有图标级过渡；芯片与判据同侧栏会话行）。
            不可聚焦，提示走 data-tip。agent 头像与模型 2026-12-14 起不在标题上（进名字的悬停提示）。窄节点怎么让位见 paneHeadingMeta.css */}
        {nodeHeadMeta && (
          <span className="pane-head-who" data-st={headStatus ? '' : undefined}>
            {/* pane-head-stw 只横向裁切（终审 A-M5）：胶囊 --dur-fast 前 60% 就不透明、外层宽度要 --dur-med 才长开，不裁的话胶囊会伸到名字上；
                裁了胶囊只在已长开的宽度里露出。没状态时这一组 0 宽，它后面那道间距由 paneHeadingMeta.css 抵掉 */}
            <span className="pane-head-stw"><SmoothWidth><SwapIcon id={statusIconId(headStatus)}>{headStatus ? <span className="pane-head-st" role="img" aria-label={headStatus.label} data-tip={headStatus.label}><ConvStatusChip status={headStatus} /></span> : null}</SwapIcon></SmoothWidth></span>
          </span>
        )}
        {canvasRect && botInScope &&
          (editingName ? (
            <InlineNameInput
              className="pane-node-rename"
              // 双击那一刻显示的名字（手动名 → 自动名）；原样回车由 useInlineEdit 走取消，不保存成手动名（nodeTitle.ts 文件头）
              initial={renameFrom}
              placeholder={tr('settings.pane.namePlaceholder')}
              onMouseDown={(e) => e.stopPropagation()}
              onCommit={(v) => {
                renameNode(canvasRect.frameId, canvasRect.nodeId, v) // 空 = 恢复自动标题（store 里 trimmed || undefined）
                setEditingName(false)
              }}
              onCancel={() => setEditingName(false)}
            />
          ) : (
            <span
              ref={nameRef.ref}
              className="pane-node-name"
              data-tip={nameTip(nodeName, nameRef.truncated, [nodeHeadMeta ? headFace.tip : '', tr('settings.pane.renameTip')].filter(Boolean).join('\n'))}
              onDoubleClick={() => { setRenameFrom(nodeName); setEditingName(true) }}
            >
              {nodeName || tr('settings.pane.unnamed')}
            </span>
          ))}
        {fileName && (
          <span className="pane-file" data-tip={hasFile ? (pane.filePath ?? '') : ''}>
            {fileName}
          </span>
        )}
        {/* 分屏里 AI 对话的头：对话条（当前对话 / 历史 / 新对话）由 AgentChatView portal 进来，主区头合成一层 */}
        {!canvasRect && pane.kind === 'agent' && pane.owner !== 'assistant' && <><span className="pane-head-meta" ref={setMetaSlot} /><span className="pane-head-slot" ref={setHeadSlot} /></>}
        <span className="pane-spacer" />
        {/* 项目 Bot 的「协作详情」按钮由 BotConversationPanel portal 进来：标题栏已经写着是谁，下面不再为一颗按钮单占一行 */}
        {canvasOwnsBotHeading && <span className="pane-head-act" ref={setHeadSlot} />}
        {pane.kind === 'terminal' && !isMax && (
          <button
            className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
            data-tip={tr('settings.pane.chatNavTip')}
            onClick={() => openChat(tabCwd)}
          >
            <MessageIcon />
          </button>
        )}
        {canvasRect && (
          <button
            className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
            data-tip={isMax ? tr('settings.pane.restoreTip') : tr('settings.pane.maximizeTip')}
            onClick={() =>
              setMaximizedNode(
                isMax ? null : { frameId: canvasRect.frameId, nodeId: canvasRect.nodeId }
              )
            }
          >
            {isMax ? <RestoreIcon /> : <MaximizeIcon />}
          </button>
        )}
        {/* 分屏只在分屏模式给：画布模式的节点是自由摆放的，没有「向右/向下切一半」这回事，
            按钮点了也无处生效——摆着就是误导 */}
        {!canvasRect && (
          <>
            <button
              className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('settings.pane.splitRightTip')}
              onClick={() => void splitLeaf(tabId, leaf.id, 'row')}
            >
              <SplitHIcon />
            </button>
            <button
              className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('settings.pane.splitDownTip')}
              onClick={() => void splitLeaf(tabId, leaf.id, 'column')}
            >
              <SplitVIcon />
            </button>
          </>
        )}
        {!isMax && (
          <button
            className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
            data-tip={tr('settings.pane.closeTip')}
            data-bot-close={isBotPane(pane)?'':undefined}
            onClick={() => closeLeaf(tabId, leaf.id)}
          >
            <CloseIcon />
          </button>
        )}
      </div>
      {pane.kind === 'terminal' && <AgentCmdBar ptyId={pane.ptyId} />}
      <div ref={bodyRef} className={canvasSession ? 'pane-body cfile-body' : 'pane-body'} data-lod={lod.mode !== 'live' ? lod.mode : undefined}>
        <PaneKeyContext.Provider value={leaf.id}>
        <PaneHiddenContext.Provider value={!!hidden}>
        {pane.kind === 'terminal' && (
          <StableTerminalView
            key={pane.ptyId}
            tabId={tabId}
            leafId={leaf.id}
            ptyId={pane.ptyId}
            isActive={isActive}
            // **恒为 1**：真缩放之后终端在自己的坐标系里始终 1:1 排版，
            // 视觉缩放由 pane 的 transform 承担。传 committedScale 会让它
            // 再缩一次字号 —— 那是「裁剪」那条路的做法，两条叠加就是缩两次
            canvasScale={1}
          />
        )}
        {pane.kind === 'code' &&
          (pane.diff ? (
            <DiffView cwd={pane.diff.cwd} relPath={pane.diff.relPath} mode={pane.diff.mode} />
          ) : (
            <CodeView filePath={pane.filePath} />
          ))}
        {pane.kind === 'image' && <ImageView filePath={pane.filePath} cwd={tabCwd} />}
        {pane.kind === 'history' && <HistoryView cwd={pane.cwd} />}
        {pane.kind === 'chat' && <ChatNavView cwd={pane.cwd} />}
        {pane.kind === 'botConversation' && (botInScope?<PaneAsideContext.Provider value={asideCtx}><PaneHeadSlotContext.Provider value={headSlots}><BotConversationPanel key={pane.conversationId} conversation={pane} frameId={canvasRect?.frameId} canvasOwnsHeading={canvasOwnsBotHeading}
          shelfLeaf={leaf.id} shelfNode={canvasRect?.nodeId} shelfSplit={splitBot} shelfMax={isMax} shelfVisible={!hidden&&(splitBot||!!canvasRect&&!canvasRect.board&&!canvasRect.floating&&!canvasRect.concealed)}/></PaneHeadSlotContext.Provider></PaneAsideContext.Provider>:<div className="pane-placeholder">{tr('teamUi.bot.errGone')}</div>)}
        {pane.kind==='botMember' && (botInScope?<BotMemberPanel key={pane.run} pane={pane} frameId={canvasRect?.frameId}/>:<div className="pane-placeholder">{tr('teamUi.bot.errGone')}</div>)}
        {pane.kind === 'botOrder' && (botInScope?<BotOrderPanel key={pane.runId} order={pane} frameId={canvasRect?.frameId}/>:<div className="pane-placeholder">{tr('teamUi.bot.errGone')}</div>)}
        {pane.kind === 'agent' && (
          <PaneAsideContext.Provider value={asideCtx}>
            <PluginDockHost personal={!pane.owner} pluginIds={pane.pluginIds ?? NO_PLUGIN_IDS} dock={pane.dock} cwd={pane.cwd} tabId={tabId} leafId={leaf.id} sessionId={pane.sessionId}>
              <PaneHeadSlotContext.Provider value={headSlots}>
                <StableAgentChatView cwd={pane.cwd} tabId={tabId} leafId={leaf.id} />
              </PaneHeadSlotContext.Provider>
            </PluginDockHost>
          </PaneAsideContext.Provider>
        )}
        {pane.kind === 'wiki' && (
          <Suspense fallback={<div className="pane-placeholder">{tr('settings.pane.loadingWiki')}</div>}>
            <WikiView />
          </Suspense>
        )}
        {pane.kind === 'codegraph' && (
          <Suspense fallback={<div className="pane-placeholder">{tr('settings.pane.loadingCodeMap')}</div>}>
            <CodeGraphView root={pane.root} />
          </Suspense>
        )}
        {pane.kind === 'dict' && (
          <Suspense fallback={<div className="pane-placeholder">{tr('settings.pane.loadingReferences')}</div>}>
            <DictView />
          </Suspense>
        )}
        {pane.kind === 'web' && (
          <WebView url={pane.url} frameId={canvasRect?.frameId} nodeId={canvasRect?.nodeId} />
        )}
        </PaneHiddenContext.Provider>
        </PaneKeyContext.Provider>
      </div>
      {canvasSession && <LodCover bodyRef={bodyRef} mode={lod.mode} url={lod.url} name={nodeName || tr('settings.pane.unnamed')} />}
      {canvasRect && <div className="pane-rz" onMouseDown={onCanvasResize} />}
      {/* 面板层附属槽：portal 进 PaneLayer 的 .pane-asides，与 pane 同一个盒子（asideStyle = canvasBox + 槽自己的几项） */}
      {asideOn &&
        createPortal(
          <div
            ref={setAside}
            className="pane-aside"
            data-leaf-aside={leaf.id}
            data-max={isMax ? '' : undefined}
            data-bot-split={splitBot ? '' : undefined}
            style={asideStyle(canvasRect, !!hidden, composerClear, shelfOpen, asideUnderModal, splitBot ? paneStyle : undefined)}
          />,
          asideHost
        )}
    </div>
  )
}
