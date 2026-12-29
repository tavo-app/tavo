import { useT } from '../../i18n.ts'
import { restoredId } from '../status/restored'
import {orderProjectMenu} from './projectMenuOrder.ts'
import { frameLatest } from './frameLatest'
import { useHidingHolder } from '../workspace/useFlip'
// 画布装饰层：viewport（点阵背景 + 平移缩放捕获）→ world（transform 变换）→ Frame 卡片。
// 这一层只画「死内容」（Frame 边框/标题/点阵/缩放条），可随意位图缩放。
// 活终端由 PaneLayer 渲染、浮在此层之上按同一视口变换对齐（实现规划 §5-A 双层渲染）。

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { startGlobalRecorder, watchCanvasWorld } from '../diagnostics/flickerRecorder'
import { driveCanvas, holdWheel, zoomContent, clampContent, SCALE_MIN, SCALE_MAX } from './wheelPassthrough'
import { canvasWheeling } from './canvasWheel.ts'
import { wheelOwner } from './gestureOwner.ts'
import { wheelAxis } from './wheelAxis.ts'
import { shortcutHit } from '../../shortcutHit'
import { isTeamSpace, spaceOfProject } from '../../../../shared/spaces.ts'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { overlayOwnsKeyboard } from '../../store/overlayKeyboard'
import { workbenchModalOpen } from '../../ui/workbenchModal'
import { useSpaceFrames, useSpaceFreeNodes, visibleFrameIdsOf, inActiveSpaceOf } from '../spaces/useSpaceView'
import { openPluginChat } from './openPluginChat'
import type { CanvasFrame, CanvasShape } from '../../store'
import type { ProjectMenuSort } from '../../store/uiSlice'
import { attachBlurGuard } from '../../blurGuard'
import { useCanvasDrag } from './useResizeDrag.ts'
import { pressSelect, startGroupDrag } from './groupDragRun.ts'
import { deleteSelection, duplicateSelection, focusSelection } from './selectionActions.ts'
import { switchSpaceConfirmed, toggleFrameCollapseConfirmed } from '../plugins/panelBusyConfirm'
import {
  PlusIcon,
  MinusIcon,
  TerminalIcon,
  CopyIcon,
  GlobeIcon,
  ClockIcon,
  TidyIcon,
  CameraIcon,
  SparkleIcon, MoveInIcon } from '../../ui/Icons'
import { CanvasFileNode } from './CanvasFileNode'
import { FrameStart } from './FrameStart'
import { ClickSpark, type ClickSparkHandle } from '../../ui/motion/ClickSpark'
import { CanvasFreeFileNode } from './CanvasFreeFileNode'
import { CanvasMiniMap } from './CanvasMiniMap'
import { CanvasComponentNode } from './CanvasComponentNode'
import { playBorn } from './bornMotion'
import { hasPendingBorn, isPendingBorn, takeBorn } from '../../store/canvas/born'
import { stageMenuItems } from './stageMenu'
import { CanvasContextMenu, type CanvasMenuItem, type MenuHeader, type MenuRail } from '../../ui/CanvasContextMenu'
import { fuzzyPick } from '../../ui/fuzzy'
import { spaceName } from '../../store/spacesSlice'
import { spaceTallyNow } from '../spaces/StatusCapsule'
import { TeamInsertMenu, teamDblclickItems } from '../teamspace/cards/teamDblclickMenu.tsx'
import type { Project } from '../../../../shared/types'
import { CanvasFilePicker } from './CanvasFilePicker'
import { paneForFile, isHtmlPath } from './media'
import { HtmlOpenChoice } from './HtmlOpenChoice'
import type { PaneState } from '../../layout'
import { FrameStatusPicker } from './FrameStatusPicker'
import { FrameProjectNotice } from './FrameProjectNotice'
import { FrameBotEntryButton } from '../projectBot/FrameBotEntryButton'
import { frameProjectState } from './frameProjectState'
import { statusLabel, statusColor, statusOfFrame } from './frameStatus'
import { useProjectRows, focusTerminal, projectMenuStatus } from '../status/useStatus.ts'
import { StatusIcon } from '../status/StatusIcon'
import { getChatTitles } from '../agentChat/chatTitles.ts'
import { getChatLive, subscribeChatLive } from '../agentChat/chatLive.ts'
import { chatRowMetaOf } from '../agentChat/chatRowMeta.ts'
import { getTeamBriefs, subscribeTeamBriefs } from '../team/useTeamBriefs'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import { isBotTaskId } from '../status/botActivity.ts'
import { listProjectChats, splitProjectChats, hasActiveChat, type ChatEntry } from './projectChats.ts'
import { remoteTaskSnapshot, subscribeRemoteTasks } from '../agentChat/useRemoteTasks.ts'
import { cloudMachineViewsNow, machineNameOf, subscribeCloudMachineViews } from '../agentChat/useCloudMachineViews.ts'
import { remoteRunningRows, type RemoteRunningRow } from '../agentChat/remoteRunning.ts'
import { openRemoteTask } from '../agentChat/remoteTaskOpen.ts'
import { CLI_LABEL } from '../workspace/cloudMachinesModel.ts'
import { focusChatEntry } from './focusChat.ts'
import { chatLead, botLead, chatMeta } from './projectChatLead.tsx'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { isImeComposing } from '../../ui/imeEnter.ts'

/** 把列的颜色变成 CSS 认的 `"r, g, b"`（用法是 rgba(var(--dot-rgb), α)，
 *  所以要的是三个数，不是 #rrggbb）。没颜色就不设，回落主题色。
 *
 *  ── 2026-08-31：只染色点，不再染整个 Frame ──────────────────────
 *  原来这个值注在 `.cframe` 上，于是**整个框**（边框、标题栏渐变、
 *  状态高亮）都跟着看板分类的颜色走。用户要的是反过来：
 *  **框一律主题色，分类色只出现在标题栏那颗圆点上。**
 *
 *  理由是对的：画布上十几个 Frame 各染各的色，整体就散了 ——
 *  而「这个项目属于哪一类」是一条**次要信息**，一颗 9px 的点足够承载，
 *  不需要把整个容器都染上。 */
function dotTint(hex?: string): Record<string, string> {
  if (!hex) return {}
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim())
  if (!m) return {}
  return { '--dot-rgb': `${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}` }
}
import { collectLeaves } from '../../layout'
import { contentStat, CONTENT_CAP } from '../../store/canvas/nodeCap'
import './canvas.css'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { dropModuleOnTerminal } from './dropOnTerminal'
import { runCanvasSnapshot, setClearDialogOpen } from './snapshotRun'
import { useViewportDom } from './viewportDom'
import { noteCanvasMounted } from './cameraGlide'
import { STAGE_CONTROL_SELECTOR } from './blankClickDeselect.ts'
import { Dango } from '../../ui/mascot/Dango'
import { userPanels } from '../../../../shared/pluginPanelSurface'
import { PopExit } from '../../ui/PopExit'
import { RollingNumber } from '../../ui/motion/RollingNumber.tsx'
import type { StarterFailReason } from '../../store/canvas/types'
import type { I18nKey } from '../../../../shared/i18n'

const HEAD_H = 34
/** 首启起步项目没建成的原因 → 空画布标题下那一行（首启 C 期任务 10）。写成表而不是拼键名：缺一个 typecheck 就报 */
const STARTER_FAIL_KEY: Record<StarterFailReason, I18nKey> = {
  'no-permission': 'canvas.starter.fail.no-permission',
  'disk-full': 'canvas.starter.fail.disk-full',
  'name-taken': 'canvas.starter.fail.name-taken',
  'home-readonly': 'canvas.starter.fail.home-readonly',
  'home-redirected': 'canvas.starter.fail.home-redirected',
  'store-unreadable': 'canvas.starter.fail.store-unreadable',
  'generic': 'canvas.starter.fail.generic'
}
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

/** 键的定义在 src/shared/shortcuts.ts —— **不要在这里写死组合**。
 *  那份注册表同时喂给设置界面渲染，写死在组件里的键在设置里看不见。 */
const hitKey = shortcutHit

/** 「在当前 Frame 新建 X」里的**当前 Frame** 是哪个。
 *
 *  选中项所在的那个优先；没选中就取视口正中命中的那个。两级都落空返回 undefined ——
 *  画布上本来就没有「当前 Frame」这个概念，猜一个只会把东西建到用户没在看的地方。
 *
 *  读 DOM（`elementFromPoint` + `.cframe[data-fid]`）而不是拿 store 里的坐标反算：
 *  Frame 的实际位置经过画布的平移与缩放变换，反算等于把那套变换再实现一遍。 */
function targetFrame(): string | undefined {
  const sel = useStore.getState().canvasSel
  const selKey = [...sel].find((k) => k.startsWith('n:') || k.startsWith('f:'))
  if (selKey?.startsWith('n:')) return selKey.split(':')[1]
  if (selKey?.startsWith('f:')) return selKey.slice(2)
  const mid = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
  return (mid?.closest('.cframe') as HTMLElement | null)?.dataset.fid
}

/**
 * 有全屏覆盖层盖着时，画布的全局键盘监听一律让路。
 *
 * 画布有四条 window 级 keydown（Esc 还原最大化、Delete/⌘D、撤销、空格平移手势）。
 * 设计模块打开后是 portal 到 body 的 fixed 全屏层，画布在它下面看不见也够不着，
 * 但这四条照样在收键 —— 于是在设计模块里按 Delete 删掉的是画布上的节点，
 * 按空格切成了画布平移，按 Esc 两边一起响应。
 *
 * 判据不用 DOM 祖先：覆盖层 portal 出去了，closest() 够不着；判它自己的根 class
 * 又得逐个视图去认（.ua / .uc__… 各不相同，还是移植来的 jsx，同步上游会变）。
 * 状态与 DOM 结构无关，下一个全屏模块也能直接复用。
 *
 * 鼠标那几条不用管：contextmenu 和 mousedown 本来就有 `.canvas-viewport` /
 * `.pane-layer` 的范围守卫，wheel 直接挂在 viewport 元素上，都进不到覆盖层里。
 *
 * **首启层开着也算**（2026-11-26，首启 A 期 F6）：首启层同样 portal 到 body、盖住整个窗口，
 * 判据并成 `store/overlayKeyboard.ts` 的 `overlayOwnsKeyboard`（全屏模块 或 首启层），看板也用它。
 */
function overlayHasKeyboard(): boolean {
  return overlayOwnsKeyboard(useStore.getState()) || workbenchModalOpen()
}

export function CanvasStage(): JSX.Element {
  const tr = useT()
  const viewportRef = useRef<HTMLDivElement>(null)
  // 所有画布拖拽（平移 / 框选 / 画图形 / 拖图形 / 拖 Frame）共用 resizeDrag.ts 的起止：
  // 期间 body.canvas-dragging 让 iframe/webview 不接鼠标（2026-09-29 插件 iframe 始终接收指针后，
  // 划过插件面板会丢 mousemove/mouseup），并在 mouseup / 真失焦 / Escape / 丢了 mouseup / 卸载时收尾。
  const beginDrag = useCanvasDrag()
  const frames = useSpaceFrames()
  // 切空间时世界层淡入 180ms（只动 opacity；状态与输入照常立刻生效，不等动画）。
  // 用「加 class → animationend 摘掉」，不 remount、不改子树（终端 / xterm 不能重挂载）
  const worldRef = useRef<HTMLDivElement>(null)
  const spaceFadeKey = useStore((s) => s.canvas.activeSpaceId)
  // 团队空间的空态提示由 TeamCardLayer 接管（避免两个提示叠在一起）
  const inTeamSpace = useStore((s) => isTeamSpace(s.spaces.find((x) => x.id === s.canvas.activeSpaceId)))
  const starterFail = useStore((s) => s.starterFail)
  const spaceFadePrev = useRef(spaceFadeKey)
  useEffect(() => {
    if (spaceFadePrev.current === spaceFadeKey) return
    spaceFadePrev.current = spaceFadeKey
    const el = worldRef.current
    if (!el) return
    el.classList.remove('sp-fade')
    void el.offsetWidth // 重启动画（连续快速切换时）
    el.classList.add('sp-fade')
    const done = (): void => el.classList.remove('sp-fade')
    el.addEventListener('animationend', done, { once: true })
  }, [spaceFadeKey])
  // 新建 Frame 的出生动画（bornMotion.ts）。信号只来自新建 action 的登记（store/canvas/born.ts），
  // 恢复存档 / 切空间 / 折叠 / 拖动都不登记，所以只播一次。frames 每次变化都会跑到这里
  // （拖 Frame 时每帧一次），没有待出生的 id 就 O(1) 早退 —— 不加订阅、不加 state、不重渲染。
  useLayoutEffect(() => {
    if (!hasPendingBorn()) return
    const world = worldRef.current
    if (!world) return
    for (const f of frames) {
      if (!isPendingBorn(f.id)) continue
      const el = world.querySelector<HTMLElement>(`:scope > .cframe[data-fid="${CSS.escape(f.id)}"]`)
      if (el && takeBorn(f.id)) playBorn(el, 'frame')
    }
  }, [frames])
  // 镜头不订阅：世界层 transform 与点阵背景由 useViewportDom 直接写 DOM（viewportDom.ts，P3）——
  // 订阅它 = 平移 / 缩放每帧整棵画布世界走一遍 React 重渲染。缩放百分比是下面的 ZoomPct 小组件。
  useViewportDom([worldRef], viewportRef, { zoomPin: true })
  // 镜头滑行：刚挂载的画布不滑 —— 从甘特 / 看板跳过来时没有「从哪滑过来」
  useEffect(() => noteCanvasMounted(), [])
  const setViewport = useStore((s) => s.setViewport)
  const moveFrame = useStore((s) => s.moveFrame)
  const projects = useStore((s) => s.projects)
  const missingProjectIds = useStore((s) => s.missingProjectIds)
  const addTerminalNode = useStore((s) => s.addTerminalNode)
  const addAgentNode = useStore((s) => s.addAgentNode)

  // 闪烁黑匣子：看世界层的直接子级（Frame）与每个 Frame 的直接子级（节点）的增删。
  // 挂在 mount 后的下一帧（世界层此时才在 DOM 里）；视图切走时 unmount 摘掉。
  useEffect(() => {
    startGlobalRecorder()
    let off: (() => void) | null = null
    let tries = 0
    const tryHook = (): void => {
      const world = document.querySelector('.canvas-world')
      if (world) off = watchCanvasWorld(world)
      else if (++tries < 60) requestAnimationFrame(tryHook)
    }
    tryHook()
    return () => off?.()
  }, [])
  const addBrowserNode = useStore((s) => s.addBrowserNode)
  const tidyFrame = useStore((s) => s.tidyFrame)
  // 注意：这里不再读 canvas.shapes——成品标记的渲染搬去了 CanvasShapeLayer（它自己订阅）。
  // 留着这个订阅会让 CanvasStage 在每次拖动/编辑标记时跟着空转重渲染一次。
  const addShape = useStore((s) => s.addShape)
  // 待办清单同理：成品渲染在 CanvasShapeLayer，这里只需要「新建」这一个写操作
  const addTodoBoard = useStore((s) => s.addTodoBoard)
  const updateShape = useStore((s) => s.updateShape)
  // 有模块在「最大化沉浸」时，右下角那两条要让位（见下面 .on-max 的注释）。
  // 用 liveMaximizedNode 而不是直接读 store：它指的节点可能已经被关掉了。
  const liveMax = useStore(liveMaximizedNode)
  const maximized = !!liveMax
  const worldHidden = !!useHidingHolder(liveMax ?? null)
  /** 双击迸发。**只在这一处触发** —— 用户给规格时一并给了坑：
   *  「全站包裹会让每次点击都放烟花，严肃的后台界面容易显吵。」
   *  所以组件本身不监听事件，由这里在「双击空白」那一下手动放。 */
  const sparkRef = useRef<ClickSparkHandle>(null)
  const freeNodes = useSpaceFreeNodes()
  // tool / editingSticky 提到 store 了（修复轮 1 的 Important 1/2）：CanvasShapeLayer
  // 要读同一份 tool 才知道选着绘图工具时该不该把 mousedown 让给画布视口穿透过去；
  // editingSticky 要是两份各起一份，CanvasStage 这边 onViewportDown 的守卫
  // （下面 588 行附近）永远读不到 CanvasShapeLayer 那边真实的编辑态，形同虚设。
  // 变量名保持不变，下面几十处用法不用跟着改。
  const tool = useStore((s) => s.canvasTool)
  const setTool = useStore((s) => s.setCanvasTool)
  const [draft, setDraft] = useState<Omit<CanvasShape, 'id'> | null>(null)
  const editingSticky = useStore((s) => s.editingSticky)
  const setEditingSticky = useStore((s) => s.setEditingSticky)
  const [editingFrame, setEditingFrame] = useState<string | null>(null)
  const [menu, setMenu] = useState<{
    x: number
    y: number
    items: CanvasMenuItem[]
    header?: MenuHeader
    rail?: MenuRail
    searchAll?: (q: string) => CanvasMenuItem[]
    fab?: { tip: string; onClick: () => void }
  } | null>(null)
  /** 团队空间双击空白的「插入卡片」菜单（TeamInsertMenu） */
  const [teamMenu, setTeamMenu] = useState<{ x: number; y: number; items: CanvasMenuItem[] } | null>(null)
  const closeTeamMenu = useCallback(() => setTeamMenu(null), [])
  /** 项目菜单此刻选中的空间分类（换分类、刷新状态时重建列表要用） */
  const menuSpace = useRef('')
  // 点标题栏色点 → 状态色板（只记 frameId，当前状态每次渲染从 frames 现取，免得色板开着时被改脏）
  const [statusPop, setStatusPop] = useState<{ x: number; y: number; frameId: string } | null>(null)
  // Frame 内双击 → 「插入文件」选择器（wx/wy 是双击处的世界坐标，插进来的节点就落在那儿）
  const [picker, setPicker] = useState<{
    pluginsOnly?: boolean
    x: number
    y: number
    frameId: string
    root: string
    rootName: string
    wx: number
    wy: number
  } | null>(null)
  /** 挑到 .html 时的「渲染还是源码」选择。place 把落点包起来，等选完再建节点 */
  const [htmlPick, setHtmlPick] = useState<{
    x: number
    y: number
    path: string
    place: (pane: PaneState) => void
  } | null>(null)
  // 快照失败提示（点一下消失，同 Sidebar 的 ws-inline-error 那种）
  const [snapErr, setSnapErr] = useState<string | null>(null)
  // 拍完之后待确认「要不要清掉标记」——数字是拍照那一刻画布上的标记数，弹窗由 Task 5 接手渲染
  const [pendingClear, setPendingClear] = useState<number | null>(null)
  // 「记住这次选择」勾选框——每次弹窗重新出现都要从未勾选开始，不能继承上一次
  const [remember, setRemember] = useState(false)
  // 防连点：主进程虽已有并发互斥，但重复点击仍会排出多张几乎相同的图、
  // 也可能让后一次调用把前一次还没走完的 .snapshotting 提前摘掉——按钮层必须自己挡一道
  const [snapBusy, setSnapBusy] = useState(false)
  const addProject = useStore((s) => s.addProject)
  const addProjectFrame = useStore((s) => s.addProjectFrame)
  // 状态指纹变化时刷新已打开的项目菜单；实际列表从最新快照构建。
  const rows = useProjectRows()
  const runningKey = useStore((s) => JSON.stringify(s.runningPtys))
  const projectMenuRefresh = useRef<(() => void) | null>(null)
  useEffect(() => { projectMenuRefresh.current?.() }, [rows, runningKey])
  // 项目菜单对话子菜单的行（P2c-1 任务 8）。订阅都放在这一层、只在项目菜单开着时挂：菜单关着时不订阅、不扫标签树，CanvasStage 不为它们多重渲染；
  // 开着时下面几份一变就重建菜单（setMenu 会让本组件重渲染一次，同上一行「状态变了刷新菜单」）。CanvasStage 重渲染贵，别顺手加常驻订阅
  // （同 03 历史修复区：它故意不订阅 canvas.shapes）：
  //   · 角色卡：useRoleCardOf 一张列表用一次；needPlugins = 各标签的 agent 面板里有没有插件岗位（同 ProjectBoard 的写法），菜单关着时不扫标签树；
  //     菜单项在点开那一刻建好，所以卡变了（插件岗位异步取回）经 ref 交给下次重建，并当场重建一次
  //   · agent 与模型：菜单项里 chatRowMetaOf 现读 chatLive 表与会话快照（见 projectItem）。chatLive 一变就重建；会话快照只比行上用得到的
  //     alive / cli / model——活动推送（每会话至多 20 秒一次）只改 lastActiveAt，菜单里不显示时间，不为它重建
  const projectMenuOpen = menu?.header?.placeholder === tr('canvas.stage.searchProjects')
  const needPluginRoles = useStore((s) => projectMenuOpen && s.tabs.some((t) => collectLeaves(t.root).some((l) => l.pane.kind === 'agent' && isPluginRoleId(l.pane.roleId))))
  const roleCardOf = useRoleCardOf(needPluginRoles)
  const roleCardRef = useRef(roleCardOf)
  useEffect(() => { roleCardRef.current = roleCardOf; projectMenuRefresh.current?.() }, [roleCardOf])
  useEffect(() => {
    if (!projectMenuOpen) return
    const refresh = (): void => projectMenuRefresh.current?.()
    const briefKey = (): string => (getTeamBriefs() ?? []).map((b) => `${b.id}|${b.alive ? 1 : 0}|${b.cli}|${b.model ?? ''}`).join(',')
    let seen = briefKey()
    const onBriefs = (): void => { const k = briefKey(); if (k === seen) return; seen = k; refresh() }
    // 远程 AI 子任务（Task 9）：菜单开着时才订阅，账本 / 机器名一变就重建（和上面同一个口径：不加常驻订阅）
    const offs = [subscribeChatLive(refresh), subscribeTeamBriefs(onBriefs), subscribeRemoteTasks(refresh), subscribeCloudMachineViews(refresh)]
    return () => { for (const off of offs) off() }
  }, [projectMenuOpen])
  const addFileNode = useStore((s) => s.addFileNode)
  const renameFrame = useStore((s) => s.renameFrame)
  // 选中集合提到 store（含浮层终端节点）：这里派生成 Set 供读取，写用 store action
  const canvasSel = useStore((s) => s.canvasSel)
  const setCanvasSel = useStore((s) => s.setCanvasSel)
  const toggleCanvasSel = useStore((s) => s.toggleCanvasSel)
  const clearCanvasSel = useStore((s) => s.clearCanvasSel)
  const sel = useMemo(() => new Set(canvasSel), [canvasSel])
  const clearAttention = useStore((s) => s.clearAttention)
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const spaceHeld = useRef(false)
  // 单选一个终端节点 → 视为已知晓，清除该终端的「需处理」呼吸标记。
  //
  // **只在单选、且选中对象就是节点本身时才清——不再随框选/多选/整帧选中级联。**
  // 原来 canvasSel 里每个 key 都会触发清除，'f:' 开头（选中整个 Frame）还会连带清掉
  // Frame 下所有终端。这和 focusTerminal「只清被点的那一个」是同一类不对称：框选
  // 一片节点多半是要挪一挪/对齐/编组，不代表每个都被看过了；Frame 折叠时里面的
  // 终端节点根本没渲染，选中一个折叠的 Frame（比如拖它挪位置）就把看不见的终端也
  // 一并清掉，更站不住脚。只有单选且选的是节点本身，才是无歧义的「我在看这一个」——
  // 单击一个节点、或 MCP canvas_maximize_node（也是把 canvasSel 置成唯一一个 'n:' key）
  // 都落在这个形状。这条效果也是 Task 6 doneOpen 泄漏最容易被触发的路径，收紧触发面
  // 顺带把它的暴露面也收窄了。
  useEffect(() => {
    if (canvasSel.length !== 1 || canvasSel[0][0] !== 'n') return
    const st = useStore.getState()
    const [, fid, nid] = canvasSel[0].split(':')
    const n = st.canvas.frames.find((f) => f.id === fid)?.nodes.find((x) => x.id === nid)
    if (!n?.leafId) return
    // 重启后恢复回来的「上次没处理完」挂在节点上（对话可能还没起会话）：点选节点就算看过
    clearAttention(restoredId(`${fid}|${nid}`))
    const leaf = st.tabs.flatMap((t) => collectLeaves(t.root)).find((x) => x.id === n.leafId)
    // 终端认 ptyId，AI 对话节点认它的会话 id —— 两者在通知系统里都是「任务 id」
    //（见 machine.ts 的 locate）。不认 agent 的话，点开一个跑完的对话节点，
    // 呼吸标记会一直亮着，因为它没有终端那条 focusin → clearAttention 的路。
    if (leaf?.pane.kind === 'terminal') clearAttention(leaf.pane.ptyId)
    else if (leaf?.pane.kind === 'agent' && leaf.pane.sessionId) clearAttention(leaf.pane.sessionId)
  }, [canvasSel, clearAttention])

  // ── 不依赖选中的画布快捷键：工具切换 与 ⌘T ──────────────────────
  //
  // **为什么单开一个 effect**：上面那个 keydown 的守卫末尾是 `!sel.size` —— 删除 /
  // 复制 / 聚焦都是针对选中物的，没选中就该放行。而切工具和开终端跟选中无关，
  // 塞进去会被那道闸挡掉。
  //
  // 单字母键（V/R/A/N/T）**必须让开输入场景**，否则在便签里打个 "r" 就换成了矩形工具。
  // xterm 的输入代理也是 textarea，同样被这行守住。
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null
      const tag = el?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return
      if (useStore.getState().viewMode !== 'canvas') return
      // 首启层开着：工具键与 ⌘T 不作用到底下的画布（F6）。只加首启这一条 —— 这组键今天不看全屏模块，别顺手改它们的行为
      if (useStore.getState().firstRunOpen) return
      if (workbenchModalOpen()) return

      const TOOLS: [string, 'select' | 'rect' | 'arrow' | 'sticky' | 'todo'][] = [
        ['canvas.tool-select', 'select'],
        ['canvas.tool-rect', 'rect'],
        ['canvas.tool-arrow', 'arrow'],
        ['canvas.tool-sticky', 'sticky'],
        ['canvas.tool-todo', 'todo']
      ]
      for (const [id, tool] of TOOLS) {
        if (hitKey(e, id)) {
          e.preventDefault()
          useStore.getState().setCanvasTool(tool)
          return
        }
      }

      // 缩放三档 + 适应全部。**经 zoomRef 拿最新闭包**，理由见它的声明处。
      const ZOOM: [string, () => void][] = [
        ['canvas.zoom-in', () => zoomRef.current.setScale(useStore.getState().canvas.viewport.scale * 1.15)],
        ['canvas.zoom-out', () => zoomRef.current.setScale(useStore.getState().canvas.viewport.scale / 1.15)],
        ['canvas.zoom-reset', () => zoomRef.current.setScale(1)],
        ['canvas.zoom-fit', () => zoomRef.current.fitAll()]
      ]
      // 最大化时画板被盖住，缩它用户看不见、还原后画面却变了：这几个键让给下面的 onZoomKey（缩模块显示比例）
      if (!liveMaximizedNode(useStore.getState())) for (const [id, run] of ZOOM) {
        if (!hitKey(e, id)) continue
        e.preventDefault()
        run()
        return
      }

      // 左侧资源抽屉的开合（状态在 store 的 resDrawerOpen，直接翻，不用去够组件）。
      // 右侧「更多」抽屉的快捷键（canvas.drawer-wiki）2026-10-22 搬到 App.tsx 的全局 keydown 了：
      // 它要在分屏里也生效，而这个组件只在画布视图渲染。
      if (hitKey(e, 'canvas.drawer-files')) {
        e.preventDefault()
        const st = useStore.getState()
        st.setResDrawerOpen(!st.resDrawerOpen)
        return
      }

      // 整理排列。跟新建节点一样要先知道「当前是哪个 Frame」，共用 targetFrame()。
      if (hitKey(e, 'canvas.tidy')) {
        const fid = targetFrame()
        if (!fid) return
        e.preventDefault()
        useStore.getState().tidyFrame(fid)
        return
      }

      // 新建终端 / 新建 AI 对话 —— 只有建出来的东西不同，**落在哪个 Frame 是同一套判断**，
      // 所以共用 targetFrame()。抄一份的代价这仓库刚付过（5f37651「两份漂移的缩放算法」）。
      const NEW_NODE: [string, (fid: string) => void][] = [
        ['canvas.new-terminal', (fid) => void useStore.getState().addTerminalNode(fid)],
        ['canvas.new-agent', (fid) => void useStore.getState().addAgentNode(fid, { manualRoleChoice: true })]
      ]
      for (const [id, run] of NEW_NODE) {
        if (!hitKey(e, id)) continue
        const fid = targetFrame()
        // 没有 Frame 就什么都不做，**别 preventDefault** —— 这次按键我们没接住，
        // 该让它继续走（比如冒泡到别处，或交给系统）
        if (!fid) return
        e.preventDefault()
        run(fid)
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Ctrl+滚轮落在选中的插件 iframe 内时，独立 browsing context 会先消费事件。
  // 按住 Ctrl 暂时释放 iframe 命中，让现有画板 wheel 路由继续负责缩放。
  useEffect(() => {
    const onDown = (e: KeyboardEvent): void => { if (e.key === 'Control') document.body.classList.add('canvas-zoom-modifier') }
    const onUp = (e: KeyboardEvent): void => { if (e.key === 'Control') document.body.classList.remove('canvas-zoom-modifier') }
    const clear = (): void => document.body.classList.remove('canvas-zoom-modifier')
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', clear)
    return () => { clear(); window.removeEventListener('keydown', onDown); window.removeEventListener('keyup', onUp); window.removeEventListener('blur', clear) }
  }, [])

  // 滚轮缩放 / 双指平移（原生监听以便 passive:false 阻止页面滚动）
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent, early = false): void => {
      // **缩放永远归画布，平移才看选中。**
      //
      // ctrl+滚轮 / 触控板捏合（macOS 把 pinch 合成为 ctrl+wheel）表达的是「我要看远看近」，
      // 那是对整块画布说的 —— 光标恰好停在哪个模块上是偶然。以前它跟平移共用同一套
      // 放行判定，于是选中一个模块之后就缩不动画布了，得先点空白处取消选中，很别扭。
      //
      // 平移相反：光标落在选中模块的可滚动区里，滚轮该滚它的内容（终端 scrollback、
      // 文件预览的长文），这是「未选中则保持画板平移，避免鼠标经过模块就抢走 pan」
      // 那条约定的另一半，保持不变。只有横着滑例外：选中了也归画布（2026-12-21，wheelAxis.ts）。
      //
      // 归谁由 gestureOwner.ts 判（和浮层那条路 wheelPassthrough 共用一份）。自带缩放的内容（图片）
      // 在自己身上用 useOwnedWheel 截住，根本到不了这里。
      const t = e.target as HTMLElement | null
      const st = useStore.getState()
      const released = (): boolean => {
        // 便签写长了要能翻。它比模块小得多，要求「先选中」反而别扭——
        // 光标已经落在一个真的溢出了的便签里，意图很明确，直接给它滚
        const sticky = t?.closest?.('.cshape-sticky-body') as HTMLElement | null
        if (sticky && sticky.scrollHeight - sticky.clientHeight > 1) return true
        if (!t?.closest?.('.cfile-body')) return false
        // 图片宫格是显式打开的浏览视图 → 滚轮始终交给它滚（不要求选中）
        const grid = t.closest('.civ-grid-scroll') as HTMLElement | null
        if (grid && grid.scrollHeight - grid.clientHeight > 1) return true
        const nodeEl = t.closest('.cfile-node[data-node-id]') as HTMLElement | null
        const nid = nodeEl?.dataset.nodeId
        const fid = nodeEl?.dataset.frameId
        // 有 fid 是 Frame 内节点（n:frameId:nodeId），没有则是自由节点（p:nodeId）。
        // 选中就归模块，不再看它此刻有没有东西可滚（2026-11-23）：以前「不可滚 / 只能横滚就平移画板」，
        // 同样是选中，终端与对话不动、短文本和图片却会带着画板跑，用户分不清。
        return !!nid && st.canvasSel.includes(fid ? 'n:' + fid + ':' + nid : 'p:' + nid)
      }
      const owner = wheelOwner({ zooming: e.ctrlKey, maximized: !!liveMaximizedNode(st), carrying: canvasWheeling(), scalable: true, released, sideways: () => wheelAxis(e, el) })
      if (owner === 'content') return
      // 捕获阶段只抢两种：画板正滑着、选中的模块里横着滑。图片会在自己身上把滚轮截住（useOwnedWheel），等冒泡上来就晚了；
      // 捏合要留给它，没选中的照旧等冒泡
      if (early && !canvasWheeling() && (e.ctrlKey || !released())) return
      // 平移与缩放画板**全项目只有 wheelPassthrough.ts 的 driveCanvas 一份** —— 这里曾经自己写一套，浮层那条路（终端 / 标记层）
      // 另写一套，结果这边修好了「鼠标滚轮一格就掉到 20%」，那边一直没跟上。
      if (owner === 'canvas') return driveCanvas(e)
      holdWheel(e)
      if (owner === 'content-scale') st.setMaxScale(zoomContent(st.maxScale, e))
    }
    const onEarly = (e: WheelEvent): void => onWheel(e, true)
    el.addEventListener('wheel', onEarly, { capture: true, passive: false })
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onEarly, { capture: true })
      el.removeEventListener('wheel', onWheel)
    }
  }, [])

  // 右键菜单：按目标（终端 / 文件·组件节点 / Frame / 图形 / 空白）构造统一 CRUD 菜单。
  // 菜单项的构造搬去了 stageMenu.ts —— 那 70 行的数据全部现取自 store，
  // 不依赖组件渲染态，留在这里只是把手势 effect 之间的距离拉远。
  useEffect(() => {
    const onCtx = (e: MouseEvent): void => {
      const items = stageMenuItems(e, {
        setEditingSticky,
        setEditingFrame,
        openPlugins: (fid, x, y) => {
          const st = useStore.getState()
          const frame = st.canvas.frames.find((f) => f.id === fid)
          const root = frame?.folderPath ?? st.projects.find((p) => p.id === frame?.projectId)?.path
          const r = viewportRef.current?.getBoundingClientRect()
          if (!frame || !root || !r) return
          const v = st.canvas.viewport
          setPicker({ x, y, frameId: fid, root, rootName: frame.name,
            wx: (x - r.left - v.x) / v.scale, wy: (y - r.top - v.y) / v.scale,
            pluginsOnly: true })
        },
        viewportEl: viewportRef.current
      })
      if (!items) return // 右键落在画布之外，让它走系统菜单
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, items })
    }
    document.addEventListener('contextmenu', onCtx)
    return () => document.removeEventListener('contextmenu', onCtx)
  }, [])

  // Esc：退出「最大化沉浸」，模块回到画布原位
  useEffect(() => {
    const onEsc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      if (overlayHasKeyboard()) return // 设计模块自己也认 Esc，别两边一起响应
      // 带 data-esc-claim 的弹层（如对话里的产出物弹窗）自己处理 Esc：这里让出，不然一按 Esc 弹窗没关、对话却先退出了最大化
      if (document.querySelector('[data-esc-claim]')) return
      // 捕获阶段先让出已展开输入候选的 Esc；React 的冒泡拦截晚于这里。
      const target = e.target
      if ((target instanceof HTMLElement && (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) && target.getAttribute('aria-expanded') === 'true') return
      if (liveMaximizedNode(useStore.getState())) {
        e.preventDefault()
        useStore.getState().setMaximizedNode(null)
      }
    }
    window.addEventListener('keydown', onEsc, true)
    return () => window.removeEventListener('keydown', onEsc, true)
  }, [])

  // 键盘：Delete 删除选中 / ⌘D 复制选中（画布模式；分屏快捷键已按 viewMode 屏蔽）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // 全屏覆盖层在的时候一律让路。**这条最要紧**：设计模块里按 Delete 想删的是
      // 它自己的图层，不该把画布上选中的节点删掉 —— 而且画布还是被盖住的，
      // 人根本看不见自己删了什么。
      if (overlayHasKeyboard()) return
      const el = e.target as HTMLElement | null
      // 原生模态框（<dialog> showModal，如对话工作栏点资产打开的全屏预览）里按的键也让路：焦点在框内按钮上时
      // Backspace 会删掉选中的对话（删除确认还在模态框底下，看不见也点不到）、⌘D 复制、F 在框底下挪镜头（终审修补 B1）
      if (el?.closest?.('dialog')) return
      // 工作栏的连体页签（2026-12-07）：页签上按 Delete / Backspace 是关这个页签，不是删选中的对话
      if (el?.closest?.('.cs-pagetabs')) return
      const tag = el?.tagName
      // contentEditable 也要放行：便签正文就是这种，不排除的话在里面按删除键会把节点删掉
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable || !sel.size) return
      // **Delete 和 Backspace 都认。**
      //
      // 原来只认 Delete，理由是「Backspace 留给文字编辑」——但 Mac 键盘上那个写着
      // delete 的键发的正是 Backspace，Delete 要按 Fn+delete。于是在 Mac 上
      // 框选一堆模块后按删除键**根本没反应**，而人不会想到去按 Fn。
      // 文字编辑的场景由上面那行守着（输入框 / textarea / contentEditable 一律放行），
      // 够了；xterm 的输入代理也是 textarea，同样不会误伤。
      if (hitKey(e, 'canvas.delete')) {
        if (deleteSelection(canvasSel)) e.preventDefault()
      } else if (hitKey(e, 'canvas.duplicate')) {
        e.preventDefault()
        duplicateSelection(canvasSel)
      } else if (hitKey(e, 'canvas.focus-selection')) {
        // 最大化时画板被盖住，别在底下挪镜头
        if (liveMaximizedNode(useStore.getState())) return
        // F：把画面聚焦到选中内容（fit + 居中）
        e.preventDefault()
        focusSelection(canvasSel, viewportRef.current)
      }
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [sel])

  // ── 撤销 / 重做：Cmd+Z / Cmd+Shift+Z ──────────────────────────────────
  //
  // **挂在冒泡阶段（不是 capture），这是刻意的。** 设计模块自己有一套 undo，
  // 它用 capture + stopPropagation 拦 Cmd+Z（DesignerView.jsx / AnimateView.jsx）——
  // 事件在 window 的 capture 阶段就被它截停，根本冒泡不回来，画布这层天然抢不到。
  // 下面那条 .design-node 守卫是第二道：万一哪天设计模块改了监听写法，
  // 也不至于变成「在设计模块里按撤销，画布上的节点被撤没了」。
  //
  // 输入框 / textarea / contentEditable 一律放行 —— xterm 的输入代理也是 textarea，
  // 所以在终端里按 Cmd+Z 走的还是终端自己那套，不会被画布截走。
  useEffect(() => {
    const onUndoKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      const el = e.target as HTMLElement | null
      const tag = el?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return
      // 设计模块有自己的 undo。它 portal 到了 body，closest('.design-node') 够不着，
      // 得靠状态判断（uiSlice.fullscreenOverlay）。
      if (overlayHasKeyboard()) return
      e.preventDefault()
      const st = useStore.getState()
      // 栈空时什么都不发生 —— 这是撤销的通行行为，不值得为它引一套提示 UI
      if (e.shiftKey) st.redoCanvas()
      else st.undoCanvas()
    }
    // ── 最大化时的显示比例：⌘+ / ⌘- / ⌘0 ────────────────────────────────
    //
    // **双指在 webview 上是通的，这里曾经写着相反的结论 —— 那是测错了。**
    //
    // 当时用 CDP 的 `Input.dispatchMouseEvent`（mouseWheel + ctrl）去测，
    // 宿主收到 0 次，于是判定「webview 是独立进程、滚轮被 guest 吃掉了」。
    // 改用 `Input.synthesizePinchGesture` 发**真的捏合手势**之后：
    // 最大化的 HTML 节点上 zoom 1 → 1.6 → 2.56，宿主收到 6 次 ctrl+wheel。
    //
    // 原因：macOS 的触控板捏合是 Chromium 在**合成器层**转成 ctrl+wheel 发给
    // 顶层页面的，压根不进 webview 的渲染进程；而 dispatchMouseEvent 发的滚轮
    // 走的是渲染进程路由，会被 guest 截走。**两者路由不同，不能互相代替**。
    //
    // 键盘这条留着不是因为双指不行，是因为它有独立价值：
    // 精确回到 100%（⌘0）、没有触控板的鼠标用户、以及可发现性（菜单里能列出来）。
    const onZoomKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return
      const st = useStore.getState()
      if (!st.maximizedNode) return
      // 首启层开着不缩底下的模块（F6）；同工具键，只加首启这一条、不改全屏模块下的行为
      if (st.firstRunOpen || workbenchModalOpen()) return
      const el = e.target as HTMLElement | null
      const tag = el?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return
      // `=` 是因为不按 shift 的 `+` 键报的就是 `=`
      const k = e.key
      if (k === '+' || k === '=') st.setMaxScale(clampContent(st.maxScale * 1.15))
      else if (k === '-' || k === '_') st.setMaxScale(clampContent(st.maxScale / 1.15))
      else if (k === '0') st.setMaxScale(1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onZoomKey)
    window.addEventListener('keydown', onUndoKey)
    return () => {
      // 两个都要摘：onZoomKey 以前漏摘，切走再切回画布就多挂一份，⌘+ 一次连缩好几档
      window.removeEventListener('keydown', onZoomKey)
      window.removeEventListener('keydown', onUndoKey)
    }
  }, [])

  // 空格键临时切换为平移手势（空白拖拽默认是框选）+ 抓手光标（.space-pan）
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (overlayHasKeyboard()) return
      // 空格按住平移。**这条刻意没走 shortcuts 注册表** —— 它是 hold 语义
      // （keydown 按住 / keyup 还原），而注册表表达的是「按下触发」；套过去要把
      // 一个 if 拧成两套状态机。定义仍登记在注册表里（canvas.pan）供设置界面显示，
      // 改键时两处都要动。用 e.code 而不是 e.key：布局无关，换键盘布局也认得准。
      if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA') {
        spaceHeld.current = true
        viewportRef.current?.classList.add('space-pan')
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') {
        spaceHeld.current = false
        viewportRef.current?.classList.remove('space-pan')
      }
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const endPanRef = useRef<(() => void) | null>(null)
  useEffect(() => () => endPanRef.current?.(), [])
  const beginPan = useCallback(
    (clientX: number, clientY: number): void => {
      if (liveMaximizedNode(useStore.getState())) return // 最大化：画板被盖住，空格 / 中键 / 插件转发的平移都不许动它
      endPanRef.current?.()
      const cur = useStore.getState().canvas.viewport
      const el = viewportRef.current
      el?.classList.add('panning')
      const motion = frameLatest(setViewport, requestAnimationFrame, cancelAnimationFrame)
      const onMove = (ev: MouseEvent): void =>
        motion.push({ x: cur.x + (ev.clientX - clientX), y: cur.y + (ev.clientY - clientY) })
      const onUp = (): void => {
        motion.flush()
        endPanRef.current = null
        el?.classList.remove('panning')
      }
      // 拖拽中真的失焦（灵动岛跳转、⌘Tab……）→ 当场收尾，别留悬空的拖拽状态；
      // blur 后很快又 focus 回来的抖动（见 attachBlurGuard 注释，灵动岛跳转失败重试
      // 时的 hide()/show() 会触发这种抖动）不算真失焦，拖拽照常继续。
      // 不加这个的话 mouseup 永远等不到，onMove 会一直挂在 document 上——
      // 同一个毛病 Gantt 那边（GanttStage/GanttNavigator）已经踩过一次并修了，见那两处注释。
      endPanRef.current = beginDrag(onMove, onUp, { blurGuard: attachBlurGuard })
    },
    [setViewport, beginDrag]
  )

  const startPan = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    beginPan(e.clientX, e.clientY)
  }

  // 鼠标中键拖动 → 平移画布。走 document 捕获阶段：在终端、模块上按下也照样能拖，
  // 不然一屏被终端占满时中键就没地方按（等价于空格+左键拖，但不用腾出一只手）。
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (e.button !== 1 || liveMaximizedNode(useStore.getState())) return
      const t = e.target as HTMLElement
      if (!t.closest?.('.canvas-viewport') && !t.closest?.('.pane-layer')) return
      e.preventDefault()
      e.stopPropagation()
      beginPan(e.clientX, e.clientY)
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [beginPan])

  const screenToWorld = (clientX: number, clientY: number): { wx: number; wy: number } => {
    const r = viewportRef.current!.getBoundingClientRect()
    const cur = useStore.getState().canvas.viewport
    return { wx: (clientX - r.left - cur.x) / cur.scale, wy: (clientY - r.top - cur.y) / cur.scale }
  }

  // ev 有值 = 从节点 / 图形的鼠标按下来的：走 pressSelect（已多选就保住整组，见 groupDragRun.ts）
  const selectElement = (key: string, additive: boolean, ev?: React.MouseEvent): void => {
    if (ev) pressSelect(key, ev)
    else toggleCanvasSel(key, additive)
  }

  const centerOnFrame = (f: CanvasFrame): void => {
    const el = viewportRef.current
    if (!el) return
    const sc = useStore.getState().canvas.viewport.scale
    setViewport(
      {
        x: el.clientWidth / 2 - (f.x + f.w / 2) * sc,
        y: el.clientHeight / 2 - (f.y + (f.collapsed ? HEAD_H : f.h) / 2) * sc
      },
      { glide: true }
    )
  }

  // 选文件夹加项目 → 直接把它的 Frame 落在双击的位置（否则用户还得再拖一次）
  //  spaceId：在哪个空间分类下点的。不是当前空间时，项目归那个空间，添加完切过去、Frame 建在那边镜头中间
  const addProjectAt = async (wx: number, wy: number, spaceId?: string): Promise<void> => {
    const before = new Set(useStore.getState().projects.map((p) => p.id))
    await addProject(spaceId)
    const added = useStore.getState().projects.find((p) => !before.has(p.id))
    if (!added) return
    const s = useStore.getState()
    if (!spaceId || spaceId === s.canvas.activeSpaceId) {
      await addProjectFrame(added.id, wx - 60, wy - 17)
      return
    }
    s.setActiveSpace(spaceId)
    const vp = useStore.getState().canvas.viewport
    const el = viewportRef.current
    await addProjectFrame(added.id, ((el?.clientWidth ?? window.innerWidth) / 2 - vp.x) / vp.scale - 60, ((el?.clientHeight ?? window.innerHeight) / 2 - vp.y) / vp.scale - 17)
  }

  // 双击空白：一级菜单选项目 → Frame 落在双击处
  // 双击 Frame 内空白：改为「插入项目文件」选择器 → 文件节点落在双击处
  const onViewportDblClick = (e: React.MouseEvent): void => {
    const t = e.target as HTMLElement
    // 这些各自有双击行为（模块头改名 / 终端选词 / 便签编辑 / Frame 标题改名），浮层控件也不是画布
    if (
      t.closest(STAGE_CONTROL_SELECTOR)
    )
      return
    // 放在上面那组 `return` **之后**：命中模块头 / 终端选词 / 便签编辑 / 浮层控件的
    // 双击各有各的意思，那些不是「在画布上双击」，不该有迸发。
    sparkRef.current?.fire(e.clientX, e.clientY)
    const st = useStore.getState()
    const { wx, wy } = screenToWorld(e.clientX, e.clientY)
    const fid = (t.closest('.cframe') as HTMLElement | null)?.dataset.fid
    if (fid) {
      const frame = st.canvas.frames.find((f) => f.id === fid)
      if (!frame) return
      // 子 Frame 认自己的文件夹，项目 Frame 认项目根
      const root = frame.folderPath ?? st.projects.find((p) => p.id === frame.projectId)?.path
      if (!root) {
        setMenu({
          x: e.clientX,
          y: e.clientY,
          items: [{ label: tr('canvas.stage.frameNoFolder'), disabled: true, onClick: () => {} }]
        })
        return
      }
      setPicker({ x: e.clientX, y: e.clientY, frameId: fid, root, rootName: frame.name, wx, wy })
      return
    }
    const mx = e.clientX
    const my = e.clientY
    const vpEl = viewportRef.current
    /** 切到某个空间后，在它当前镜头的正中间建 Frame（那边还没有这个项目的 Frame 时） */
    const openInSpace = (projectId: string, spaceId: string): void => {
      const s0 = useStore.getState()
      if (spaceId !== s0.canvas.activeSpaceId) s0.setActiveSpace(spaceId)
      const s1 = useStore.getState()
      const exist = s1.canvas.frames.find((f) => f.projectId === projectId)
      if (exist) {
        centerOnFrame(exist)
        return
      }
      const vp = s1.canvas.viewport
      const cw = vpEl?.clientWidth ?? window.innerWidth
      const ch = vpEl?.clientHeight ?? window.innerHeight
      void addProjectFrame(projectId, (cw / 2 - vp.x) / vp.scale - 60, (ch / 2 - vp.y) / vp.scale - 17)
    }
    /** 「移到这里」：搬进当前空间，Frame 落在双击处（不是排到右侧 —— 用户就是冲着这个位置双击的） */
    const moveHere = async (projectId: string): Promise<void> => {
      const s0 = useStore.getState()
      await s0.moveProjectsToSpace([projectId], s0.canvas.activeSpaceId, { place: false })
      st.touchProject(projectId)
      const s1 = useStore.getState()
      const exist = s1.canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
      // 双击处本来就在视野里，不用再挪镜头
      if (exist) s1.moveFrame(exist.id, wx - 60, wy - 17)
      else void addProjectFrame(projectId, wx - 60, wy - 17)
    }
    /** 一个项目在菜单里的那一行。inSpace = 它属于哪个空间（不是当前空间时点了就切过去） */
    const projectItem = (p: Project, inSpace: string, hint?: string): CanvasMenuItem => {
      const current = useStore.getState()
      const here = inSpace === current.canvas.activeSpaceId
      const { rows, raw } = projectMenuStatus()
      const row = rows.find((r) => r.projectId === p.id)
      // hover 出这个项目的 AI 对话子菜单（2026-11-23）：至少有一个对话在运行 / 等批准才出（判据与分组见 projectChats.ts）。
      // 行本身仍然能点（hoverSub 不抑制 onClick），子菜单只是 hover 才有。
      const chatEntries = listProjectChats(p.id, {
        tabs: current.tabs, frames: current.canvas.frames, raw,
        chatTitleOf: (leafId) => getChatTitles().get(leafId),
        fallbackTitle: tr('status.machine.aiChat')
      })
      let hoverSub: CanvasMenuItem[] | undefined
      // 这个项目在跑的远程 AI 子任务：算进「运行中 (n)」，排在本机对话后面；点一下跳到对话里那张子任务卡
      const remote = remoteRunningRows(remoteTaskSnapshot().tasks.values(), [p])
      if (hasActiveChat(chatEntries) || remote.length) {
        const { done, active, rest } = splitProjectChats(chatEntries)
        // 行上的 agent 与模型只经 chatRowMetaOf 合（P2c-1 任务 8；不许自己拼 pane.cli ?? pane.resumeCli）。chatLive 表与会话快照在建菜单项这一刻现读
        // （同上面 projectMenuStatus 的现读口径），菜单开着时它们一变就重建（组件层 projectMenuOpen 那个 effect）；角色卡用组件层 useRoleCardOf 查好的
        const live = getChatLive(), briefs = getTeamBriefs(), cardOf = roleCardRef.current
        // 起过名的对话，把对话标题放进悬停说明：名字和内容两样都看得到
        const tipOf = (c: ChatEntry): string | undefined => c.name && c.chatTitle && c.chatTitle !== c.name ? c.chatTitle : undefined
        // 项目 Bot 的对话（botConversation）：标题 + 右侧状态图标照旧，不画头像、不带模型（listProjectChats 也不给它填 agent 字段）；
        // 左边只给 agent 行同宽的空占位（aria-hidden、不画东西），混排时标题左沿对齐——改版前所有行都从行 padding 起，是齐的
        const botRow = (c: ChatEntry): CanvasMenuItem => ({
          label: c.title,
          tip: tipOf(c),
          leadingIcon: botLead(),
          icon: c.state ? <StatusIcon state={c.state} size={14} /> : undefined,
          onClick: () => focusChatEntry(c, p.id)
        })
        // agent 对话（样子照 demo 第 2 屏）：左边 状态格 · 头像（套了角色 = 角色头像叠 agent 角标），标签是标题，标签右边等宽灰字是模型（常驻：不知道时是空串、0 宽，模型来了从空串滑出，见 projectChatLead.tsx 的 chatMeta）；
        // 状态从右挪到了左，右边不再放 icon。怎么画、为什么按 leafId 做 key、换组挪位置这条已知局限，见 projectChatLead.tsx
        const chatRow = (c: ChatEntry): CanvasMenuItem => {
          if (isBotTaskId(c.sessionId ?? '')) return botRow(c)
          const m = chatRowMetaOf({ leafId: c.leafId, sessionId: c.sessionId, paneCli: c.paneCli, resumeCli: c.resumeCli, live, briefs })
          return {
            label: c.title,
            tip: tipOf(c),
            leadingIcon: chatLead({ leafId: c.leafId, state: c.state, cliId: m.cli, card: cardOf(c.roleId), model: m.model }),
            meta: chatMeta(c.leafId, m.model),
            onClick: () => focusChatEntry(c, p.id)
          }
        }
        const groupRow = (label: string): CanvasMenuItem => ({ label, group: true, onClick: () => {} })
        // 远程子任务行：样子同 agent 对话行（状态格「在跑」+ CLI 图标），模型那格写「<机器名> · <CLI>」
        const machines = cloudMachineViewsNow()
        const remoteRow = (r: RemoteRunningRow): CanvasMenuItem => ({
          label: r.title,
          tip: tr('cloud.task.runningTip'),
          leadingIcon: chatLead({ leafId: 'remote:' + r.taskId, state: 'running', cliId: r.cli }),
          meta: chatMeta('remote:' + r.taskId, tr('cloud.task.runningSub', { machine: machineNameOf(machines, r.machine), cli: CLI_LABEL[r.cli] })),
          onClick: () => openRemoteTask(r)
        })
        hoverSub = [
          ...(done.length ? [groupRow(tr('canvas.stage.chatsDone', { n: done.length })), ...done.map(chatRow)] : []),
          groupRow(tr('canvas.stage.chatsRunning', { n: active.length + remote.length })),
          ...active.map(chatRow),
          ...remote.map(remoteRow),
          ...(rest.length ? [{
            label: tr('canvas.stage.chatsOther', { n: rest.length }),
            fold: rest.map(chatRow),
            onClick: () => {}
          }] : [])
        ]
      }
      // frames 是全部空间共用一个数组，别的空间的项目也能判断
      const offCanvas = !current.canvas.frames.some((f) => !f.parentId && f.projectId === p.id)
      return {
        label: p.name,
        hint,
        hoverSub,
        // testId 给展开着的子菜单认「我是哪一行」用（菜单随状态刷新重建 items 后，子菜单据此取最新内容）
        testId: 'project-row:' + p.id,
        // 不在画布上：只淡化标签 + 悬停说明，点击行为不变（点了照旧新建 Frame）
        dim: offCanvas || undefined,
        tip: offCanvas ? tr('misc.project.offCanvasTip') : undefined,
        // 右侧不再提示"是否在画布上"——那是位置信息不是任务状态（同 CanvasDrawer 那处的理由），
        // 换成状态 icon，没有状态就不显示任何东西。
        icon: row ? <StatusIcon state={row.top} size={14} /> : undefined,
        action: here ? undefined : { label: tr('canvas.stage.moveHere'), tip: tr('canvas.stage.moveHereTip'), icon: <MoveInIcon size={14} />, onClick: () => void moveHere(p.id) },
        onClick: () => {
          // 用户主动打开/聚焦了这个项目 —— recent 档就是按这个排的
          st.touchProject(p.id)
          // 两档，先判上面这档，不是叠加：
          // 有终端在等你（attn > 0，含「还在跑但 agent 叫了你一声」）就聚焦到最该看的
          // 那一个（这本身会把视图挪过去，也会切到它所在的空间），并按规格 §1.2 清掉它的状态。
          // 判据用 attn 不用 `top !== 'running'`，理由见 machine.ts 的 ProjectRow。
          if (row && row.attn > 0) {
            focusTerminal(row.focusPtyId)
            return
          }
          if (!here) {
            // 切空间会卸掉当前空间画布上的插件面板：有报忙的先确认
            switchSpaceConfirmed(inSpace, () => openInSpace(p.id, inSpace))
            return
          }
          // 已经在画布上就不重复建，改为把视图挪过去；不在就新建
          const exist = current.canvas.frames.find((f) => f.projectId === p.id)
          if (exist) centerOnFrame(exist)
          else void addProjectFrame(p.id, wx - 60, wy - 17)
        }
      }
    }
    const projectsIn = (spaceId: string, mode: ProjectMenuSort): Project[] => {
      const current = useStore.getState()
      const { running } = projectMenuStatus()
      return orderProjectMenu(
        current.projects.filter((p) => spaceOfProject(p, current.spaces) === spaceId),
        mode, current.projectMru, running)
    }
    const buildItems = (mode: ProjectMenuSort, spaceId: string): CanvasMenuItem[] => {
      const list: CanvasMenuItem[] = projectsIn(spaceId, mode).map((p) => projectItem(p, spaceId))
      if (!list.length) {
        const key = useStore.getState().spaces.length > 1 ? 'canvas.stage.spaceEmpty' : 'canvas.stage.noProjects'
        list.push({ label: tr(key), group: true, onClick: () => {} })
      }
      return list
    }
    const makeFab = (): { tip: string; onClick: () => void } => ({
      tip: tr('canvas.stage.addWorkspaceTip'),
      // 加到别的空间 = 添加完切过去：有报忙的面板先确认，再开选文件夹（取消就什么都不做）
      onClick: () => { const sid = menuSpace.current; switchSpaceConfirmed(sid, () => void addProjectAt(wx, wy, sid)) }
    })
    /** 搜索跨所有空间：当前空间在前，每组上面一行空间名 */
    const searchAll = (q: string): CanvasMenuItem[] => {
      const current = useStore.getState()
      const mode = current.projectMenuSort
      const order = [current.canvas.activeSpaceId, ...current.spaces.map((x) => x.id).filter((id) => id !== current.canvas.activeSpaceId)]
      const out: CanvasMenuItem[] = []
      for (const sid of order) {
        const hits = fuzzyPick(projectsIn(sid, mode), q, (p) => p.name)
        if (!hits.length) continue
        const sp = current.spaces.find((x) => x.id === sid)
        if (sp && current.spaces.length > 1)
          out.push({
            label: sid === current.canvas.activeSpaceId ? tr('canvas.stage.spaceCurrent', { name: spaceName(sp) }) : spaceName(sp),
            group: true,
            onClick: () => {}
          })
        for (const p of hits) out.push(projectItem(p, sid))
      }
      return out
    }
    const makeRail = (selected: string): MenuRail | undefined => {
      const current = useStore.getState()
      if (current.spaces.length < 2) return undefined
      const tally = spaceTallyNow()
      return {
        active: selected,
        items: current.spaces.map((sp) => {
          const w = tally.get(sp.id)?.waitingDot
          return {
            id: sp.id,
            label: spaceName(sp),
            count: current.projects.filter((p) => spaceOfProject(p, current.spaces) === sp.id).length,
            dot: w === 'approval' ? 'approval' : w ? 'done' : undefined
          }
        }),
        onPick: (id) => {
          menuSpace.current = id
          setMenu((previous) => previous && previous.rail
            ? { ...previous, items: buildItems(useStore.getState().projectMenuSort, id), rail: makeRail(id) }
            : previous)
        },
        create: {
          label: tr('spaces.list.new'),
          placeholder: tr('canvas.stage.spaceNamePh'),
          submit: async (name) => {
            const id = await useStore.getState().createSpace(name)
            if (!id) return name.trim() ? tr('spaces.err.duplicate') : tr('spaces.err.empty')
            menuSpace.current = id
            setMenu((previous) => previous && previous.rail
              ? { ...previous, items: buildItems(useStore.getState().projectMenuSort, id), rail: makeRail(id) }
              : previous)
            return null
          }
        }
      }
    }
    /** 顶部那一条：搜索框 + 两个排序图标。
     *
     *  排序原来是**一行文字**（「排序：最近使用 · 点击切换」）——
     *  它混在项目行之间，点错的代价是白跳一个项目，而且占掉一整行。
     *  改成右上角两个图标：当前档位亮着，hover 才说明它是什么。 */
    const makeHeader = (mode: ProjectMenuSort): MenuHeader => ({
      placeholder: tr('canvas.stage.searchProjects'),
      actions: [
        {
          icon: <TidyIcon size={14} />,
          tip: tr('canvas.stage.sortByAdded'),
          active: mode !== 'recent',
          onClick: () => switchSort('default')
        },
        {
          icon: <ClockIcon size={14} />,
          tip: tr('canvas.stage.sortByRecent'),
          active: mode === 'recent',
          onClick: () => switchSort('recent')
        }
      ]
    })
    /** 每次打开都从当前空间开始（不记上次停在哪个分类） */
    menuSpace.current = st.canvas.activeSpaceId
    const open = (mode: ProjectMenuSort): void =>
      setMenu({
        x: mx,
        y: my,
        items: buildItems(mode, menuSpace.current),
        header: makeHeader(mode),
        rail: makeRail(menuSpace.current),
        searchAll,
        fab: makeFab()
      })
    const switchSort = (next: ProjectMenuSort): void => {
      st.setProjectMenuSort(next)
      // CanvasContextMenu 在 onClick 之后一定会 onClose()，同一批 setState
      // 里重开会被它盖掉 —— 排到下一个宏任务再开，用户才当场看得到新顺序，
      // 而不是得再双击一遍
      setTimeout(() => open(next), 0)
    }
    projectMenuRefresh.current = () => {
      setMenu((previous) => previous?.header?.placeholder === tr('canvas.stage.searchProjects')
        ? { ...previous, items: buildItems(useStore.getState().projectMenuSort, menuSpace.current), rail: makeRail(menuSpace.current) }
        : previous)
    }
    // 团队空间：先弹「插入卡片」菜单（逻辑在 teamspace/cards/teamDblclickMenu.tsx），最后一项「打开项目…」才开上面这份个人项目菜单；
    // 个人空间 teamDblclickItems 返回 null，照旧直接开项目菜单
    const teamItems = teamDblclickItems(st.canvas.activeSpaceId, { wx, wy }, () => setTimeout(() => open(useStore.getState().projectMenuSort), 0))
    if (teamItems) { setTeamMenu({ x: mx, y: my, items: teamItems }); return }
    open(st.projectMenuSort)
  }

  const rectsIntersect = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number }
  ): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y

  // 空白拖拽：橡皮筋框选（相交即选中 图形 / Frame / 文件·组件节点）
  const startBoxSelect = (e: React.MouseEvent): void => {
    const start = screenToWorld(e.clientX, e.clientY)
    const shift = e.shiftKey
    const base = shift ? new Set(sel) : new Set<string>()
    setCanvasSel([...base])
    let moved = false
    const onMove = (ev: MouseEvent): void => {
      const p = screenToWorld(ev.clientX, ev.clientY)
      const rect = {
        x: Math.min(start.wx, p.wx),
        y: Math.min(start.wy, p.wy),
        w: Math.abs(p.wx - start.wx),
        h: Math.abs(p.wy - start.wy)
      }
      if (rect.w + rect.h > 3) moved = true
      if (moved) setBand(rect)
      const cv = useStore.getState().canvas
      const next = new Set(base)
      cv.shapes.forEach((sh) => {
        if (!inActiveSpaceOf(useStore.getState(), sh)) return
        const box = {
          x: Math.min(sh.x, sh.x + sh.w),
          y: Math.min(sh.y, sh.y + sh.h),
          w: Math.abs(sh.w),
          h: Math.abs(sh.h)
        }
        if (rectsIntersect(box, rect)) next.add('s:' + sh.id)
      })
      // 框选只选「模块（节点）」，不波及 Frame；Frame 唯一选中方式是点它的 top bar
      const vis = visibleFrameIdsOf(useStore.getState())
      cv.frames.forEach((f) => {
        if (!vis.has(f.id)) return
        if (f.collapsed) return
        f.nodes.forEach((n) => {
          // 含终端节点（leafId）在内，全部可被框选
          if (rectsIntersect({ x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }, rect))
            next.add('n:' + f.id + ':' + n.id)
        })
      })
      // 自由节点已经是世界坐标，直接比较，不用叠加 Frame 偏移
      cv.freeNodes.forEach((n) => {
        if (!inActiveSpaceOf(useStore.getState(), n)) return
        if (rectsIntersect({ x: n.x, y: n.y, w: n.w, h: n.h }, rect)) next.add('p:' + n.id)
      })
      setCanvasSel([...next])
    }
    const onUp = (): void => {
      setBand(null)
      if (!moved && !shift) clearCanvasSel()
    }
    // 框选中途真失焦 → 当场收尾（同 beginPan 的注释：不加会留下悬空的 mousemove 监听；
    // hide/show 抖动引起的假 blur 由 attachBlurGuard 过滤掉，不会误伤框选）
    beginDrag(onMove, onUp, { blurGuard: attachBlurGuard })
  }

  // 空白按下：select 模式框选（空格+拖为平移）；图形工具模式绘制
  const onViewportDown = (e: React.MouseEvent): void => {
    if (e.button !== 0 || editingSticky) return
    // 在缩略图等浮层控件上按下不启动画布框选/平移。.ctoolbar-mini 必须在这——
    // 它是 .canvas-viewport 的直接子节点，工具按钮 disabled 时浏览器不会调用
    // 按钮自身的 mousedown 监听（只拦 activation，不拦冒泡），事件会绕过按钮上那句
    // stopPropagation、径直冒泡到这里，被当成一次空白框选清空 canvasSel。
    // 但这条只挡得住"按钮还在但 disabled"这一种情况——真机复测发现光这条不够：
    // .ctoolbar-mini 本身也在 .snapshotting 隐藏清单里，而 takeSnapshot 里
    // classList.add('snapshotting') 和 setSnapBusy(true) 几乎同一时刻生效，
    // 等外部这一下点击真落地时，工具条往往已经 visibility:hidden、不参与命中测试了——
    // 点击直接穿透到画布本身，e.target 压根不在 .ctoolbar-mini 子树里，
    // closest 这条防线形同虚设。所以下面单独再加 snapBusy 兜底：
    // 拍照过程中（不管工具条这一刻是可见还是已经被藏起来）画布一律不接受新的
    // 框选/平移/画图操作，从根上堵住这条路径，不用管点击具体落在哪个元素上。
    if (
      snapBusy ||
      (e.target as HTMLElement).closest?.('.canvas-minimap') ||
      (e.target as HTMLElement).closest?.('.ctoolbar-mini')
    )
      return
    if (tool === 'select') {
      if (spaceHeld.current) startPan(e)
      else startBoxSelect(e)
      return
    }
    const { wx, wy } = screenToWorld(e.clientX, e.clientY)
    if (tool === 'sticky') {
      addShape({ type: 'sticky', x: wx, y: wy, w: 190, h: 96, text: tr('canvas.stage.stickyPlaceholder') })
      setTool('select')
      return
    }
    if (tool === 'todo') {
      // 待办清单不是 CanvasShape（原因见 canvas/types.ts 的 TodoBoard 注释），单独一支落点逻辑，
      // 单击即建、不用像矩形/箭头那样拖出尺寸——默认宽度够用，高度随内容自增
      addTodoBoard(wx, wy)
      setTool('select')
      return
    }
    const type = tool
    let d: Omit<CanvasShape, 'id'> = { type, x: wx, y: wy, w: 0, h: 0 }
    setDraft(d)
    const onMove = (ev: MouseEvent): void => {
      const p = screenToWorld(ev.clientX, ev.clientY)
      d = { ...d, w: p.wx - d.x, h: p.wy - d.y }
      setDraft(d)
    }
    const onUp = (): void => {
      let { x, y, w, h } = d
      if (type === 'rect') {
        if (w < 0) {
          x += w
          w = -w
        }
        if (h < 0) {
          y += h
          h = -h
        }
        if (w < 8 && h < 8) {
          w = 160
          h = 90
        }
      }
      addShape({ type, x, y, w, h })
      setDraft(null)
      setTool('select')
    }
    // 画到一半真失焦 → 按当前尺寸收尾（等同松开鼠标），不留悬空监听；
    // hide/show 抖动引起的假 blur 由 attachBlurGuard 过滤掉，不会打断正在画的图形
    beginDrag(onMove, onUp, { blurGuard: attachBlurGuard })
  }

  const startShapeDrag = (sh: CanvasShape, e: React.MouseEvent): void => {
    if (e.button !== 0 || tool !== 'select') return
    e.stopPropagation()
    selectElement('s:' + sh.id, e.shiftKey, e)
    // 多选里的一个：整组一起拖（groupDragRun.ts）
    if (startGroupDrag('s:' + sh.id, e, beginDrag)) return
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const x0 = sh.x
    const y0 = sh.y
    const onMove = (ev: MouseEvent): void =>
      updateShape(sh.id, { x: x0 + (ev.clientX - sx) / scale, y: y0 + (ev.clientY - sy) / scale })
    // 拖拽中真失焦 → 当场收尾，不留悬空监听；hide/show 抖动引起的假 blur 由
    // attachBlurGuard 过滤掉（见该文件注释），不会误伤正在进行的拖拽
    beginDrag(onMove, () => {}, { blurGuard: attachBlurGuard })
  }

  /** 图形的右下角缩放。便签原来只能在新建时拖出大小，之后就定死了 ——
   *  写长了的便签既看不全也改不了尺寸。 */
  const startShapeResize = (sh: CanvasShape, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const w0 = sh.w
    const h0 = sh.h
    const onMove = (ev: MouseEvent): void =>
      updateShape(sh.id, {
        w: Math.max(120, w0 + (ev.clientX - sx) / scale),
        h: Math.max(60, h0 + (ev.clientY - sy) / scale)
      })
    // 拖拽中真失焦 → 当场收尾，不留悬空监听；hide/show 抖动引起的假 blur 由
    // attachBlurGuard 过滤掉（见该文件注释），不会误伤正在进行的拖拽
    beginDrag(onMove, () => {}, { blurGuard: attachBlurGuard })
  }

  const startFrameDrag = (f: CanvasFrame, e: React.MouseEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    selectElement('f:' + f.id, e.shiftKey)
    const scale = useStore.getState().canvas.viewport.scale
    const sx = e.clientX
    const sy = e.clientY
    const fx = f.x
    const fy = f.y
    const onMove = (ev: MouseEvent): void =>
      moveFrame(f.id, fx + (ev.clientX - sx) / scale, fy + (ev.clientY - sy) / scale)
    // 失焦兜底收尾和真正松手分开：blur 时没有落点可言，不该去碰 elementFromPoint；
    // 只有真的 mouseup（beginDrag 把它传给 onEnd）才判定「有没有落在终端上」。
    const onUp = (ev?: MouseEvent): void => {
      if (!ev) return
      // 落点不是终端、或这个 Frame 没绑定项目时 dropModuleOnTerminal 直接返回 false，
      // 不影响上面 onMove 已经做的移动——移动本身不受这里影响，插路径只是附加动作
      const proj = useStore.getState().projects.find((p) => p.id === f.projectId)
      dropModuleOnTerminal(ev, proj?.path)
    }
    // 拖拽中真失焦 → 当场收尾，不留悬空监听；hide/show 抖动引起的假 blur 由
    // attachBlurGuard 过滤掉（见该文件注释），不会误伤正在进行的拖拽
    beginDrag(onMove, onUp, { blurGuard: attachBlurGuard })
  }

  const setScale = (s2: number): void => {
    const cur = useStore.getState().canvas.viewport
    const el = viewportRef.current
    const cx = (el?.clientWidth ?? 0) / 2
    const cy = (el?.clientHeight ?? 0) / 2
    const sc = clamp(s2, SCALE_MIN, SCALE_MAX)
    setViewport({
      scale: sc,
      x: cx - (cx - cur.x) * (sc / cur.scale),
      y: cy - (cy - cur.y) * (sc / cur.scale)
    })
  }

  // 缩放这两个闭包**每次渲染都会重建**（fitAll 读 frames），而快捷键的 effect 是 []
  // 依赖、只订阅一次 —— 直接引用会永远拿到首帧那份，frames 停在初始那批，
  // 「适应全部」算出来的框会越来越不对。用 ref 兜住最新的一份，调用时才取。
  const zoomRef = useRef<{ setScale: (s: number) => void; fitAll: () => void }>({
    setScale: () => undefined,
    fitAll: () => undefined
  })

  const fitAll = (): void => {
    const el = viewportRef.current
    if (!el || !frames.length) return
    const x1 = Math.min(...frames.map((f) => f.x)) - 60
    const y1 = Math.min(...frames.map((f) => f.y)) - 70
    const x2 = Math.max(...frames.map((f) => f.x + f.w)) + 60
    const y2 = Math.max(...frames.map((f) => f.y + (f.collapsed ? HEAD_H : f.h))) + 60
    const sw = el.clientWidth
    const sh = el.clientHeight
    const sc = clamp(Math.min(sw / (x2 - x1), sh / (y2 - y1)), SCALE_MIN, 1.3)
    setViewport(
      {
        scale: sc,
        x: (sw - (x2 - x1) * sc) / 2 - x1 * sc,
        y: (sh - (y2 - y1) * sc) / 2 - y1 * sc
      },
      { glide: true }
    )
  }
  zoomRef.current = { setScale, fitAll }

  // 选中的工作区属于哪个项目。没选中 → null → 按钮禁用
  const snapProject = useMemo(() => {
    const fid =
      canvasSel.find((k) => k.startsWith('f:'))?.slice(2) ??
      canvasSel.find((k) => k.startsWith('n:'))?.split(':')[1]
    if (!fid) return null
    const f = frames.find((x) => x.id === fid)
    if (!f?.projectId) return null
    return projects.find((p) => p.id === f.projectId) ?? null
  }, [canvasSel, frames, projects])

  const takeSnapshot = async (): Promise<void> => {
    if (!snapProject || snapBusy) return
    const el = viewportRef.current
    if (!el) return
    setSnapBusy(true)
    try {
      // 拍照前先结束绘制态：正在拖的草稿不该进图（正在编辑的便签由 runCanvasSnapshot
      // 统一收尾——它要先把文字存回 shape 再卸载，见那边的 commitEditingSticky）。
      // 上一次失败留下的红字提示也要在这清掉——不清的话："失败→用户没点掉→
      // 直接重试→这次成功"这条路径会让上一次的错误文案原样出现在这张成功的截图里
      // （.csnap-err 是 .canvas-viewport 的直接子元素，必在截图范围内）。
      setDraft(null)
      setSnapErr(null)
      // 藏浮层 / 等两帧 / 量 rect / 落盘 全在 runCanvasSnapshot 里，和 MCP 那条路共用
      // 同一份实现与同一个 .snapshotting 引用计数（见 snapshotRun.ts 顶部注释）
      const res = await runCanvasSnapshot(el, snapProject.path)
      if (!res.ok || !res.path) {
        setSnapErr(res.error ?? tr('canvas.stage.snapFailed'))
        return
      }
      useStore.getState().setLastSnapshot({ path: res.path, projectId: snapProject.id, at: Date.now() })
      // 已经记住过选择就直接执行、不弹窗；未设置（每次都问）才走下面的确认框
      const pref = (await window.api.prefs.get()).clearShapesAfterSnapshot
      const n = useStore.getState().canvas.shapes.length
      if (pref === 'clear') {
        useStore.getState().clearShapes()
        return
      }
      if (pref === 'keep') return
      if (n > 0) setPendingClear(n) // 一个标记都没有就没必要问
    } catch (e) {
      // 正常的业务失败走上面 res.ok 分支；这里接的是 IPC 本身抛出的意外情况，
      // 同样要给用户看得见的提示，不能只 console.error 完事
      setSnapErr(e instanceof Error ? e.message : tr('canvas.stage.snapFailed'))
    } finally {
      setSnapBusy(false)
    }
  }

  // 「拍完要不要清掉标记」确认框开着时，agent 那条 MCP 拍照路径也要停手：
  // 那个弹窗 portal 在 document.body 上、z-index 3500，16 条隐藏规则全是
  // `.app.snapshotting xxx` 的后代选择器，够不着它，硬拍会把弹窗原样拍进图。
  // 按钮自己有 disabled 挡着（下面那颗相机），MCP 只能靠这个模块级开关。
  useEffect(() => {
    setClearDialogOpen(pendingClear !== null)
    return () => setClearDialogOpen(false)
  }, [pendingClear])

  /** 「清掉标记」确认框的两个按钮共用这一个收尾：真正清不清、记不记，都在这一处判断 */
  const finishClear = (choice: 'keep' | 'clear'): void => {
    if (choice === 'clear') useStore.getState().clearShapes()
    // 记住的是他按的那个按钮，不是勾选框自带一个默认动作
    if (remember) void window.api.prefs.set('clearShapesAfterSnapshot', choice)
    setPendingClear(null)
    setRemember(false) // 勾选框每次弹出都从未勾选开始，不继承上次
  }

  // 这份 renderShape 不是 CanvasShapeLayer.tsx 那份的残留重复——两处都留着是有意的。
  // 这里只画 draft（正在拖出来的草稿，永远 isDraft=true，走不到选中/拖动/编辑分支）；
  // 成品标记已经搬去 CanvasShapeLayer，渲染在 PaneLayer 之后才压得住活终端（见该文件顶部注释）。
  // 下面 return 里只剩 `{draft && renderShape(draft, true)}` 一行调用，别看到两份同名函数就顺手合并掉。
  const renderShape = (sh: Omit<CanvasShape, 'id'> & { id?: string }, isDraft = false): JSX.Element => {
    const id = sh.id ?? '__draft__'
    const left = Math.min(sh.x, sh.x + sh.w)
    const top = Math.min(sh.y, sh.y + sh.h)
    const w = Math.abs(sh.w)
    const h = Math.abs(sh.h)
    const selCls = !isDraft && sel.has('s:' + id) ? ' sel' : ''
    const onDown = (e: React.MouseEvent): void => {
      if (!isDraft) startShapeDrag(sh as CanvasShape, e)
    }
    if (sh.type === 'sticky') {
      const sw = Math.max(w, 120)
      const shh = Math.max(h, 60)
      if (!isDraft && editingSticky === id) {
        return (
          <textarea
            key={id}
            className="cshape cshape-sticky editing"
            style={{ left, top, width: sw, height: shh }}
            defaultValue={sh.text}
            autoFocus
            onMouseDown={(e) => e.stopPropagation()}
            onBlur={(e) => {
              updateShape(id, { text: e.target.value })
              setEditingSticky(null)
            }}
          />
        )
      }
      return (
        <div
          key={id}
          className={`cshape cshape-sticky${selCls}`}
          data-sid={id}
          style={{ left, top, width: sw, height: shh }}
          onMouseDown={(e) => {
            // 按在滚动条上时不要启动拖拽 —— 否则想翻内容，结果整个便签跟着鼠标跑
            const b = (e.target as HTMLElement).closest('.cshape-sticky-body') as HTMLElement | null
            if (b && b.scrollHeight > b.clientHeight && e.nativeEvent.offsetX > b.clientWidth) return
            onDown(e)
          }}
          onDoubleClick={() => !isDraft && setEditingSticky(id)}
        >
          {/* 文字单独一层：便签本体不滚，滚的是这里。
              本体要是可滚的，拖动便签时鼠标一动就会先滚内容 */}
          <div className="cshape-sticky-body">{sh.text}</div>
          {!isDraft && <div className="cshape-rz" onMouseDown={(e) => startShapeResize(sh as CanvasShape, e)} />}
        </div>
      )
    }
    if (sh.type === 'rect') {
      return (
        <div
          key={id}
          className={`cshape cshape-rect${selCls}`}
          data-sid={id}
          style={{ left, top, width: w, height: h }}
          onMouseDown={onDown}
        />
      )
    }
    // arrow
    const ax1 = sh.w >= 0 ? 0 : w
    const ay1 = sh.h >= 0 ? 0 : h
    const ax2 = sh.w >= 0 ? w : 0
    const ay2 = sh.h >= 0 ? h : 0
    return (
      <svg
        key={id}
        className={`cshape cshape-arrow${selCls}`}
        data-sid={id}
        style={{ left, top, width: Math.max(w, 2), height: Math.max(h, 2), overflow: 'visible' }}
        onMouseDown={onDown}
      >
        <defs>
          <marker id={`ah-${id}`} markerWidth="10" markerHeight="8" refX="7" refY="3" orient="auto">
            <path d="M0,0 L7,3 L0,6 Z" fill="var(--accent)" />
          </marker>
        </defs>
        <line
          x1={ax1}
          y1={ay1}
          x2={ax2}
          y2={ay2}
          stroke="var(--accent)"
          strokeWidth="2"
          markerEnd={`url(#ah-${id})`}
        />
      </svg>
    )
  }

  return (
    <div
      ref={viewportRef}
      className={`canvas-viewport${tool !== 'select' ? ' drawing' : ''}`}
      onMouseDown={onViewportDown}
      onDoubleClick={onViewportDblClick}
    >
      {/* 空画布引导。挂在 viewport 而不是 canvas-world 里 —— 后者跟着缩放平移，
          提示会飘走还会被缩小；这条是「这里该怎么开始」，得一直在视野中央。
          pointer-events:none 是硬要求：它正上方就是双击热区，挡住等于把入口堵死。 */}
      {/* 判据只看 frames + freeNodes：shapes（便签/箭头）搬去 CanvasShapeLayer 自己订阅了，
          本组件刻意不订阅它（见上面第 58 行），不为一句引导把那次重渲染优化撤回来。
          画了便签但还没有项目的画布上仍然显示这句 —— 那时它说的也是实话。 */}
      {!inTeamSpace && !frames.length && !freeNodes.length && (
        <div className="canvas-empty-hint">
          <Dango state="idle" size={72} className="canvas-empty-dango" />
          <div className="canvas-empty-title">{tr('canvas.stage.emptyTitle')}</div>
          {starterFail && <div className="canvas-empty-line">{tr(STARTER_FAIL_KEY[starterFail])}</div>}
        </div>
      )}
      {/* 双击迸发。铺满视口但 `pointer-events:none`（见 canvas.css）——
          它正下方就是双击热区，接了点击等于把入口堵死。 */}
      <ClickSpark handleRef={sparkRef} />
      <div
        ref={worldRef}
        className={`canvas-world${worldHidden ? ' hidden-by-max' : ''}`}
      >
        {draft && renderShape(draft, true)}
        {band && (
          <div
            className="canvas-band"
            style={{ left: band.x, top: band.y, width: band.w, height: band.h }}
          />
        )}
        {frames.map((f) => (
          <div
            key={f.id}
            className={`cframe${f.parentId ? ' sub' : ''}${f.collapsed ? ' collapsed' : ''}${sel.has('f:' + f.id) ? ' sel' : ''}`}
            data-fid={f.id}
            style={
              {
                left: f.x,
                top: f.y,
                width: f.w,
                height: f.collapsed ? HEAD_H : f.h,
                // 状态配色**注入变量，不用写死的 st-* 类**：列是用户自己建的，
                // 新建一列不可能顺手去 canvas.css 里加一条规则。
                //
                // **注的是 `--dot-rgb`，只有那颗圆点读它**（见 .cframe-dot）——
                // 框本身一律走主题色。十几个 Frame 各染各的色，画布整体就散了，
                // 而「属于哪一类」是次要信息，一颗 9px 的点足够承载。
                ...dotTint(statusColor(statusOfFrame(frames, projects, f.id)))
              } as React.CSSProperties
            }
          >
            <div
              className="cframe-head"
              onMouseDown={(e) => startFrameDrag(f, e)}
              onDoubleClick={() => setEditingFrame(f.id)}
            >
              {/* 色点即状态入口：它本来就长在「状态灯」该在的位置，再加一个按钮只会挤标题栏 */}
              <button
                className="cframe-dot"
                data-tip={tr('canvas.stage.frameStatusTip', { status: statusLabel(statusOfFrame(frames, projects, f.id)) })}
                onMouseDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onClick={(e) => {
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                  setStatusPop({ x: r.left, y: r.bottom + 6, frameId: f.id })
                }}
              />
              {editingFrame === f.id ? (
                <InlineNameInput
                  className="cframe-rename"
                  initial={f.name}
                  onMouseDown={(e) => e.stopPropagation()}
                  onCommit={(v) => {
                    renameFrame(f.id, v || f.name) // 空 = 保留原名
                    setEditingFrame(null)
                  }}
                  onCancel={() => setEditingFrame(null)}
                />
              ) : (
                <b className="cframe-name">{f.name}</b>
              )}
              {!f.parentId && <FrameProjectNotice frame={f} />}
              {/* 内容模块的名额（web/code/image）。**做成「事前看得见」而不是「事后弹一句」**：
                  自动清理删掉的是用户眼睛正看着的东西，等它没了再提示，读起来就是「软件把我的图弄丢了」。
                  摆在这里，第 5 个开出来时数字就顶到上限，下一个要挤掉谁是可预期的。
                  只在有内容模块时出现 —— 一个终端 Frame 不该多一个永远是 0/5 的角标。
                  跟手机角标同类：信息不是按钮，所以折叠时也留着（那时更看不见里面）。 */}
              {contentStat(f.nodes).used > 0 && (
                <span
                  className={`cframe-slots${contentStat(f.nodes).used >= CONTENT_CAP ? ' full' : ''}`}
                  data-tip={
                    tr('canvas.stage.contentSlotsTip', { used: contentStat(f.nodes).used, cap: CONTENT_CAP }) +
                    (contentStat(f.nodes).pinned ? tr('canvas.stage.contentSlotsPinned', { n: contentStat(f.nodes).pinned }) : '') +
                    tr('canvas.stage.contentSlotsEnd')
                  }
                >
                  <RollingNumber text={`${contentStat(f.nodes).used}/${CONTENT_CAP}`} />
                </span>
              )}
              <span className="cframe-spacer" />
              {/* ── 折叠时这排全收掉，只留展开 ────────────────────────────
                  它们做的事都以「你看得见里面」为前提：整理排列看不到结果、
                  新建的节点会落进一个收起来的盒子里、复制路径跟展开与否无关
                  但混在一排里只会让折叠态显得没收干净。
                  折叠态该只剩三样：状态点、名字、展开。 */}
              {!f.collapsed && (
                <>
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={tr('canvas.stage.tidyTip')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => tidyFrame(f.id)}
              >
                <TidyIcon size={14} />
              </button>
              {/* 排在终端前面：新建 Frame 默认落的就是 AI 对话节点，它是更常走的那条路 */}
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={tr('canvas.stage.newChat')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void addAgentNode(f.id, { manualRoleChoice: true })}
              >
                <SparkleIcon size={14} />
              </button>
              <FrameBotEntryButton frameId={f.id} placement="canvas" />
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={tr('canvas.stage.newTerminal')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => void addTerminalNode(f.id)}
              >
                <TerminalIcon size={14} />
              </button>
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={tr('canvas.stage.newBrowser')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => addBrowserNode(f.id)}
              >
                <GlobeIcon size={14} />
              </button>
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={tr('canvas.stage.copyPath')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => {
                  // 子 Frame 复制其文件夹路径，项目 Frame 复制项目根路径
                  const path = f.folderPath ?? projects.find((p) => p.id === f.projectId)?.path
                  if (path) void window.api.clipboard.writeText(path)
                }}
              >
                <CopyIcon size={14} />
              </button>
                </>
              )}
              <button
                className="cframe-btn ui-btn ui-btn--icon ui-btn--sm"
                data-tip={f.collapsed ? tr('canvas.stage.expand') : tr('canvas.stage.collapse')}
                onMouseDown={(e) => e.stopPropagation()}
                // 折叠会卸掉 Frame 里的插件面板节点（下面 !f.collapsed 才画）：有面板报忙先确认（panelBusyConfirm）
                onClick={() => toggleFrameCollapseConfirmed(f.id)}
              >
                {f.collapsed ? <PlusIcon size={14} /> : <MinusIcon size={14} />}
              </button>
            </div>
            {/* 空造梦空间 → 引导（三颗 AI 按钮 + 先开个终端），不再是一行死字。
                「空 Frame」那句话只说了现状，没告诉人下一步该干什么。 */}
            {!f.collapsed && f.nodes.length === 0 && <FrameStart frameId={f.id} />}
            {!f.collapsed &&
              f.nodes
                // **有 leafId 就不画壳。** 那说明这个节点的内容已经由 PaneLayer
                // 接管（它按 leafId 把真实内容浮在画布上），这里再画一个文件节点的壳
                // 就是第二层：两套头部按钮叠着、边框错开几个像素露出两条线。
                // 正常的文件/图片/网页节点没有 leafId（materializeCanvas 里
                // 「文件/图片/网页 → 画布自带节点，不需要 leaf」那条直接 continue），
                // 组件节点同理，所以这条过滤不会误伤它们。
                .filter((n) => (n.pane || n.component) && !n.leafId)
                .map((n) =>
                  n.component ? (
                    <CanvasComponentNode
                      key={n.id}
                      frame={f}
                      node={n}
                      selected={sel.has('n:' + f.id + ':' + n.id)}
                      onSelect={(add, ev) => {
                        selectElement('n:' + f.id + ':' + n.id, add, ev)
                      }}
                    />
                  ) : (
                    <CanvasFileNode
                      key={n.id}
                      frameId={f.id}
                      node={n}
                      selected={sel.has('n:' + f.id + ':' + n.id)}
                      onSelect={(add, ev) => {
                        selectElement('n:' + f.id + ':' + n.id, add, ev)
                      }}
                    />
                  )
                )}
            {/* 终端占位（存档里有、这次没开成：项目文件夹找不到 / 项目已移除）。leaf 没建出来时 PaneLayer 什么都不画，
                不摆这张卡的话 Frame 看着是空的 —— 用户会再开一个，等文件夹回来两个都开出来。文件夹回来 / 重新定位 /
                重新添加后 materialize 会补开它（有了 leafId 这张卡自然消失） */}
            {!f.collapsed &&
              !f.parentId &&
              frameProjectState(f, projects, missingProjectIds) !== 'ok' &&
              f.nodes
                .filter((n) => !n.leafId && !n.pane && !n.component)
                .map((n) => (
                  <div
                    key={'wait:' + n.id}
                    className="cnode-waiting ui-card ui-card--compact"
                    data-testid="cnode-waiting"
                    style={{ left: n.x, top: n.y, width: n.w, height: n.h }}
                  >
                    {frameProjectState(f, projects, missingProjectIds) === 'missing'
                      ? tr('canvas.frame.termWaitMissing')
                      : tr('canvas.frame.termWaitRemoved')}
                  </div>
                ))}
          </div>
        ))}
        {/* 自由节点：拖知识库文件到画布任意位置生成，不属于任何 Frame——世界坐标，直接渲染在
            .canvas-world 下（跟 shapes 同级），随视口 transform 一起缩放平移，不用叠加 Frame 偏移。 */}
        {freeNodes.map((n) => (
          <CanvasFreeFileNode
            key={n.id}
            node={n}
            selected={sel.has('p:' + n.id)}
            onSelect={(add, ev) => selectElement('p:' + n.id, add, ev)}
          />
        ))}
      </div>

      {/* 基本操作收成一条紧凑图标栏（原来占着整个左抽屉，那个位置让给知识库了）。
          删掉的话「在画布上圈一下、写个便签」就无处可做，所以是搬家不是删除。 */}
      <div className={`ctoolbar-mini${maximized ? ' on-max' : ''}`}>
        <button
          className={`ctool${tool === 'select' ? ' on' : ''}`}
          data-tip={tr('canvas.stage.toolSelect')}
          onClick={() => setTool('select')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
            <path d="M5 3l6 16 2.5-6.5L20 10z" />
          </svg>
        </button>
        <button
          className={`ctool${tool === 'rect' ? ' on' : ''}`}
          data-tip={tr('canvas.stage.toolRect')}
          onClick={() => setTool('rect')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="4" y="5" width="16" height="14" rx="2" />
          </svg>
        </button>
        <button
          className={`ctool${tool === 'arrow' ? ' on' : ''}`}
          data-tip={tr('canvas.stage.toolArrow')}
          onClick={() => setTool('arrow')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 19L19 5M19 5h-7M19 5v7" />
          </svg>
        </button>
        <button
          className={`ctool${tool === 'sticky' ? ' on' : ''}`}
          data-tip={tr('canvas.stage.toolNote')}
          onClick={() => setTool('sticky')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 4h16v11l-5 5H4z" />
            <path d="M20 15h-5v5" />
          </svg>
        </button>
        <button
          className={`ctool${tool === 'todo' ? ' on' : ''}`}
          data-tip={tr('canvas.stage.toolTodo')}
          onClick={() => setTool('todo')}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M8 12.5l2.4 2.4L16 9.5" />
          </svg>
        </button>
        <button
          className="ctool"
          disabled={!snapProject || snapBusy || pendingClear !== null}
          data-tip={
            pendingClear !== null
              ? tr('canvas.stage.snapResolvePrompt')
              : snapProject
                ? tr('canvas.stage.snapCurrent')
                : tr('canvas.stage.snapPickWorkspace')
          }
          // 这颗按钮必须挡住 mousedown 冒泡：不挡的话会先落到 onViewportDown，
          // tool==='select' 时那边会当成一次空白框选、把 canvasSel 清空——
          // 等 click 真正触发 takeSnapshot 时 snapProject 已经变回 null，
          // 按钮形同虚设（真机测试实测到的坑：点了没反应，不报错也不截图）。
          // 同排其余四个工具按钮没这条是因为它们的行为不依赖 canvasSel，这颗必须有。
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => void takeSnapshot()}
        >
          <CameraIcon size={14} />
        </button>
      </div>

      {snapErr && (
        <div className="csnap-err" onClick={() => setSnapErr(null)}>
          {snapErr}
        </div>
      )}

      {/* 快照后「要不要清掉标记」确认框。不能用现成的 requestConfirm/ConfirmDialog——
          那个只有确定/取消两个按钮，装不下「保留 / 清掉 + 记住选择」。
          沿用它的 .confirm-overlay/.confirm-dialog/.confirm-message/.confirm-actions
          视觉样式（同一套危险操作确认弹窗体系，z-index 3500，见 base.css），
          并且同样 portal 到 body——.canvas-viewport 是 overflow: clip 的滚动端口，
          不 portal 出去会被裁到只剩画板那一块，盖不住左边的终端。 */}
      {pendingClear !== null &&
        createPortal(
          <PopExit><div
            className="confirm-overlay"
            onMouseDown={() => {
              setPendingClear(null)
              setRemember(false) // 点背景等于「这次不处理」，不该让下次弹窗继承勾选状态
            }}
          >
            <div className="confirm-dialog" onMouseDown={(e) => e.stopPropagation()}>
              <div className="confirm-message">
                {tr('canvas.stage.snapSaved')}
                <br />
                <br />
                {tr('canvas.stage.snapClearAsk', { n: pendingClear })}
              </div>
              <label className="cset-row">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span className="cset-rowname">{tr('canvas.stage.rememberChoice')}</span>
              </label>
              <div className="confirm-actions">
                <button className="csnap-keep-btn" onClick={() => finishClear('keep')}>
                  {tr('canvas.stage.keep')}
                </button>
                <button className="primary-btn" onClick={() => finishClear('clear')}>
                  {tr('canvas.stage.clear')}
                </button>
              </div>
            </div>
          </div></PopExit>,
          document.body
        )}

      <CanvasMiniMap />

      <div className={`canvas-zoombar${maximized ? ' on-max' : ''}`}>
        <button
          onClick={() => setScale(useStore.getState().canvas.viewport.scale / 1.15)}
          data-tip={tr('canvas.stage.zoomOut')}
        >
          <MinusIcon size={14} />
        </button>
        <button className="zoom-pct" onClick={() => setScale(1)} data-tip={tr('canvas.stage.zoomReset')}>
          <ZoomPct />
        </button>
        <button
          onClick={() => setScale(useStore.getState().canvas.viewport.scale * 1.15)}
          data-tip={tr('canvas.stage.zoomIn')}
        >
          <PlusIcon size={14} />
        </button>
        <button className="zoom-fit" onClick={fitAll} data-tip={tr('canvas.stage.zoomFit')}>
          ⤢
        </button>
      </div>

      {menu && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items}
          header={menu.header}
          rail={menu.rail}
          searchAll={menu.searchAll}
          fab={menu.fab}
          onClose={() => setMenu(null)}
        />
      )}

      {teamMenu && <TeamInsertMenu x={teamMenu.x} y={teamMenu.y} items={teamMenu.items} onClose={closeTeamMenu} />}

      {statusPop && (
        <FrameStatusPicker
          x={statusPop.x}
          y={statusPop.y}
          frameId={statusPop.frameId}
          current={statusOfFrame(frames, projects, statusPop.frameId)}
          onClose={() => setStatusPop(null)}
        />
      )}

      {picker && (
        <CanvasFilePicker
          key={picker.pluginsOnly ? 'plugins' : 'files'}
          pluginsOnly={picker.pluginsOnly}
          x={picker.x}
          y={picker.y}
          root={picker.root}
          rootName={picker.rootName}
          frameId={picker.frameId}
          onClose={() => setPicker(null)}
          onOpenPanel={(plug, panel) => {
            // 面板 = 组件节点 plugin-panel，身份在 props（设计稿决定 #5/#6）。不起会话。
            const frame = useStore.getState().canvas.frames.find((f) => f.id === picker.frameId)
            if (!frame) return
            const before = new Set(frame.nodes.map((n) => n.id))
            useStore
              .getState()
              .addComponentNode(
                picker.frameId,
                'plugin-panel',
                picker.wx - frame.x - panel.defaultSize.w / 2,
                picker.wy - frame.y - 15,
                panel.defaultSize.w,
                panel.defaultSize.h,
                { pluginId: plug.id, panelId: panel.id }
              )
            const after = useStore.getState().canvas.frames.find((f) => f.id === picker.frameId)
            const fresh = after?.nodes.find((n) => !before.has(n.id) && n.component?.type === 'plugin-panel')
            if (fresh) {
              const name = userPanels(plug.panels).length > 1 ? `${plug.displayName} · ${panel.title}` : plug.displayName
              useStore.getState().renameNode(picker.frameId, fresh.id, name)
            }
          }}
          onPickPlugin={(plug) => {
            // 插件插进画布 = 开一个**绑定了它**的 AI 对话节点（插件本身没有界面可渲染，能落在画布上的只有「带着它的工具的那个会话」）。
            // cli / pluginId / 预填提示与其余两个入口（抽屉卡片、配置完成后的「开始对话」）共用 openPluginChat，
            // 细节与「走 addAgentNode、不走 addFileNode」（2026-09-05 正式版事故）的理由见 openPluginChat.ts。
            void openPluginChat(plug, { frameId: picker.frameId, root: picker.root })
          }}
          onPick={(filePath) => {
            const place = (pane: PaneState): void => {
              // 重新取 Frame：菜单开着的这会儿它可能已被 reflow 挪过位置
              const frame = useStore.getState().canvas.frames.find((f) => f.id === picker.frameId)
              if (!frame) return
              addFileNode(picker.frameId, pane, picker.wx - frame.x - 90, picker.wy - frame.y - 15)
            }
            // .html 两种看法都合理（渲染 / 源码），不替用户定
            if (isHtmlPath(filePath)) {
              setHtmlPick({ x: picker.x, y: picker.y, path: filePath, place })
              return
            }
            place(paneForFile(filePath))
          }}
        />
      )}
      {htmlPick && (
        <HtmlOpenChoice
          x={htmlPick.x}
          y={htmlPick.y}
          fileName={htmlPick.path.split('/').pop() ?? ''}
          onPick={(as) => htmlPick.place(paneForFile(htmlPick.path, as))}
          onClose={() => setHtmlPick(null)}
        />
      )}
    </div>
  )
}

/** 缩放条上的百分比：只订阅取整后的数字，平移不重渲染、缩放每变 1% 才渲染这一小块 */
function ZoomPct(): JSX.Element {
  const pct = useStore((s) => Math.round(s.canvas.viewport.scale * 100))
  return <>{pct}%</>
}
