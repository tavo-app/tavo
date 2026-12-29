import {PluginConfigurationControls} from '../canvas/PluginConfigurationControls'
import type {PluginInfo} from '../../../../shared/types'
import { hostActionAllowed, splitRequestOf, chatOpenAllowed, CHAT_OPEN_FRAME_ERROR, chatSendTextOf, chatSendFinalText, chatSendGapOk, CHAT_SEND_NO_PERMISSION_ERROR, CHAT_SEND_TOO_FAST_ERROR } from '../../../../shared/panelHostActions'
import { openPluginChat } from '../canvas/openPluginChat'
import { frameRoot } from '../canvas/pluginChatFrame'
import type {SecretsStatus} from '../../../../shared/types'
import {VaultGate} from '../workspace/VaultGate'
import { vaultStateForUse } from '../workspace/vaultCheck'
// 插件面板：画布组件 `plugin-panel` 的渲染体。**插件身份在 ctx.props**（pluginId / panelId），
// 组件只注册这一个（设计稿决定 #5）。
//
// 生命周期：mount → plugin:panelOpen（主进程起/复用插件进程、取 HTML）→ sandbox iframe 指向
// eas-plugin://<panelSession>/ → 面板发 ui/initialize → 这里回握手结果 → 之后：
//   · 面板的请求经 appsProtocol 路由：本地能答的（ping / eas/panel.resize / size-changed）就地答，
//     其余转 plugin:panelRpc 给主进程（tools/call / resources/read / eas/canvas.call / open-link）
//   · 主进程的通知（tool-result / host-context-changed / teardown）经 onPanelNotify 转进 iframe
// unmount → plugin:panelClose（主进程减引用，归零宽限 30s 再回收进程）。
//
// 安全判据：只处理 `event.source === iframe.contentWindow` 的消息 —— iframe 是 sandbox 且没有
// allow-same-origin，origin 是 opaque（"null"），**不能拿 origin 当判据**（2026-09-05 核对 §八.3）。
import { ReceiptDialog } from '../canvas/ReceiptDialog'
import type { ReceiptContent } from '../canvas/receiptReport'
import { timelineReceipt } from './timelineReceipt'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { useT, useLang, t } from '../../i18n.ts'
import { localeOf } from '../../../../shared/i18n/index.ts'
// 只引类型：registry 要 import 本组件，这里再引它的值就成了运行时 import 环（2026-12-06 拆掉）
import type { CanvasComponentCtx } from '../canvas/components/registry'
import {
  clampPanelSize,
  errorResponse,
  initializeResult,
  panelMaySplit,
  methodNotFound,
  notification,
  resultResponse,
  routeViewMessage,
  type PanelCtx
} from './appsProtocol.ts'
import { JSONRPC_INVALID_PARAMS } from '../../../../shared/pluginProtocol.ts'
import {
  uiMessageChip,
  uiMessageAllowed,
  frameInjectTargets,
  NO_TARGET_ERROR,
  PICK_BUSY_ERROR,
  PICK_CANCELLED_ERROR,
  AGENT_NOT_READY_ERROR,
  TERMINAL_EXITED_ERROR,
  terminalSafeText,
  terminalPastePlan,
  focusInjectTarget,
  dockInjectTarget,
  type FocusDeps,
  type InjectTarget
} from './uiMessage.ts'
import { collectLeaves } from '../../layout'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { PopExit } from '../../ui/PopExit'
import { bracketedPasteOf } from '../terminal/pasteModes.ts'
import { focusInputOf } from '../../store/inputFocusTargets.ts'
import {
  canvasPanStartAllowed,
  canvasSelectDecision,
  canvasWheelAllowed,
  iframePointToHost,
  mergePanelWheel,
  panPointFromScreen,
  parsePanelPan,
  parsePanelSelect,
  parsePanelWheel,
  type PanelPan,
  type PanelSelect,
  type PanelWheel
} from './panelPointerBridge.ts'
import { cancelBlankDeselect, deselectAfterPanelBlank } from '../canvas/blankClickDeselectRun'
import { attachHostPointerTracker, hostPointerGate, releaseHostPointerLatch } from './hostPointerTracker.ts'
import { PanelDropZone, fileDragTracker } from './PanelDropZone'
import { PANEL_BUSY_NOTIFICATION, panelBusyKey, panelBusyOf, setPanelBusy } from './panelBusy.ts'

// ui/message 注入成功后「聚焦过去」的三步，全部复用现成能力（同 runtimeLocateActions.locateService）：
// 选中 + focusCanvasNode（MCP canvas_focus_node 背后那个，同步改 viewport、无动画）；
// 键盘焦点等两帧——第一帧 React 提交新 viewport / 选中，第二帧再聚焦，不被画布那一轮渲染抢走。
const injectFocusDeps: FocusDeps = {
  reveal: (frameId, nodeId) => {
    const s = useStore.getState()
    if (!s.canvas.frames.find((f) => f.id === frameId)?.nodes.some((n) => n.id === nodeId)) return false
    if (s.viewMode !== 'canvas') s.setViewMode('canvas')
    useStore.getState().setCanvasSel(['n:' + frameId + ':' + nodeId])
    useStore.getState().focusCanvasNode(frameId, nodeId)
    return true
  },
  nextFrame: (cb) => { requestAnimationFrame(() => requestAnimationFrame(cb)) },
  focusInput: focusInputOf
}

/** 某个面板把已停掉的插件重新启动起来后广播，detail.pluginId 是哪个插件；同插件停在出错态的别的面板据此自动重开 */
const PLUGIN_REOPENED_EVENT = 'eas:plugin-reopened'
type State =
  | { k: 'loading' }
  | { k: 'error'; msg: string }
  | { k: 'ready'; session: string; url: string; canvasAllow: string[]; title: string; version: string; media: boolean; /** 外部文件拖入规则（清单 drop，本地插件）；null = 不接收拖入，面板一切照旧 */ drop: { ext: string[]; maxBytes: number }[] | null }

function themeNow(): 'dark' | 'light' {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'
}

export function PluginPanel({ ctx, popup = false, onPopupResize, embedded, dock, onUnavailable, onAvailable, onPanelRpc, params }: { ctx: CanvasComponentCtx; popup?: boolean; onPopupResize?: (w: number, h: number) => void; embedded?: { params: Record<string, unknown> }; /** 停靠在某个 AI 对话旁（2b）：面板就挨着 leafId 这个对话，chat.open / ui/message 都归它。blocked：那个对话的 AI 接不了插件时给用户看的原因（新加的 agent）——chat.send / ui/message 回失败、chat.open 改开新对话 */ dock?: { leafId: string; name: string; blocked?: string }; onUnavailable?: () => void; /** 出过错的嵌入面板自己重开成功了（reloadKey 重载不会重挂载）：宿主据此撤掉「没打开」占位层 */ onAvailable?: () => void
  /** 面板经默认转发支路发给主进程的 RPC 成功后回调方法名（P2 Task 14：清单页签据此在面板里 panel/update|archive|accept 之后让 PlanCard 重读——
   *  主进程只把这几个方法广播给「其它」面板，宿主自己的 PlanCard 不知道）。只报方法名，不报参数与结果 */
  onPanelRpc?: (method: string) => void
  /** 握手参数（hostContext._meta.eas.context.params），不是嵌入形态：弹窗也能带（执行清单详情弹窗带 planId 默认选中这份对话的清单，
   *  Task 8 修补轮 Ruling 22 ①）。弹窗照旧有自己的「启动中 / 出错」界面（embedded 那两种返回 null）；与 embedded.params 同名时 embedded 优先 */
  params?: Record<string, unknown> }): JSX.Element | null {
  const tr = useT()
  const lang = useLang()
  const langRef = useRef(lang)
  langRef.current = lang
  const pluginId = typeof ctx.props?.pluginId === 'string' ? ctx.props.pluginId : ''
  const panelId = typeof ctx.props?.panelId === 'string' ? ctx.props.panelId : 'main'
  const resizeNode = useStore((s) => s.resizeNode)
  const renameNode = useStore((s) => s.renameNode)
  const nodeName = useStore((s) => s.canvas.frames.find((x) => x.id === ctx.frameId)?.nodes.find((x) => x.id === ctx.nodeId)?.name)
  // ⚠️ **两个原始值 selector，不返回对象。** 返回 `{w,h}` 会让 zustand 每次都判「变了」→
  // 无限重渲染 → React #185（Maximum update depth）→ 整个界面进错误边界。2026-09-05 真机撞到：
  // 症状是「节点挂上就卸掉、30s 后插件进程被回收」，第一眼完全看不出是 selector 的锅。
  const nodeW = useStore((s) => s.canvas.frames.find((x) => x.id === ctx.frameId)?.nodes.find((x) => x.id === ctx.nodeId)?.w ?? 460)
  const nodeH = useStore((s) => s.canvas.frames.find((x) => x.id === ctx.frameId)?.nodes.find((x) => x.id === ctx.nodeId)?.h ?? 340)
  const nodeSize = { w: nodeW, h: nodeH }
  const [state, setState] = useState<State>({ k: 'loading' })
  const [configuration,setConfiguration]=useState<PluginInfo|null>(null)
  const configurationPending=useRef(false)
  const [report,setReport]=useState<ReceiptContent|null>(null)
  const [vaultGate,setVaultGate]=useState<SecretsStatus|null>(null)
  const reportPending=useRef(false)
  const [reloadKey, setReloadKey] = useState(0)
  // 同一插件的别的面板实例重新把插件启动起来了（2026-11-25）：本实例停在出错态时跟着重开，且不再问第二次「重新启动」
  // （插件已经在跑，再带 resumeStopped 会被主进程以「已在运行」拒掉，面板就一直是「没打开」）
  const peerReopened = useRef(false)
  const stateKindRef = useRef<State['k']>('loading')
  stateKindRef.current = state.k
  useEffect(() => {
    if (!pluginId) return
    const onPeer = (ev: Event) => {
      if ((ev as CustomEvent<{ pluginId?: string }>).detail?.pluginId !== pluginId || stateKindRef.current !== 'error') return
      peerReopened.current = true
      setReloadKey((k) => k + 1)
    }
    window.addEventListener(PLUGIN_REOPENED_EVENT, onPeer)
    return () => window.removeEventListener(PLUGIN_REOPENED_EVENT, onPeer)
  }, [pluginId])
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const initializedRef = useRef(false)
  // 面板「我在忙」（eas/panel.busy，panelBusy.ts）：停靠的按「对话 + 插件」记，画布节点按节点 id 记。
  // 换会话（重开 / 重载）、出错 / 进程退出（state 离开 ready）、卸载都清掉——忙的是那一个 iframe，它没了忙也就没了
  const busyKey = panelBusyKey({ dockLeafId: dock?.leafId, nodeId: ctx.nodeId, pluginId })
  const busySession = state.k === 'ready' ? state.session : ''
  useEffect(() => () => setPanelBusy(busyKey, null), [busyKey, busySession])
  // 「面板 → 宿主」的 effect 不随回调重订阅：放 ref，转发成功时读当下那一份
  const onPanelRpcRef = useRef(onPanelRpc)
  onPanelRpcRef.current = onPanelRpc
  const selKey = 'n:' + ctx.frameId + ':' + ctx.nodeId
  const nodeSelected = useStore((s) => s.canvasSel.includes(selKey))
  const selectedForBridge = popup || nodeSelected
  const selectedRef = useRef(selectedForBridge)
  selectedRef.current = selectedForBridge
  const lastSelectAt = useRef<number | null>(null)
  const pendingWheel = useRef<PanelWheel | null>(null)
  const wheelRaf = useRef<number | null>(null)
  const postSelected = (): void => {
    iframeRef.current?.contentWindow?.postMessage(notification('ui/notifications/canvas-selected', { selected: selectedRef.current }), '*')
  }
  /** 复用画布现有滚轮入口：在 iframe 元素上派发一个合成 wheel，冒泡进 CanvasStage 的 onWheel
   *  （平移 / 以光标为锚缩放 / 最大化时缩内容，全是那一份）。这里不写任何平移/缩放算法。
   *  等到下一帧才派发，期间可能刚被选中：平移就不再交给画布，缩放照旧（缩放永远归画布） */
  const dispatchWheel = (w: PanelWheel): void => {
    const f = iframeRef.current
    if (!f || popup || (selectedRef.current && !w.ctrlKey)) return
    const p = iframePointToHost({ x: w.clientX, y: w.clientY }, f.getBoundingClientRect(), { w: f.offsetWidth, h: f.offsetHeight })
    f.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true, cancelable: true, deltaX: w.deltaX, deltaY: w.deltaY, deltaMode: w.deltaMode,
      ctrlKey: w.ctrlKey, metaKey: w.metaKey, clientX: p.x, clientY: p.y
    }))
  }
  const flushWheel = (): void => {
    wheelRaf.current = null
    const w = pendingWheel.current
    pendingWheel.current = null
    if (w) dispatchWheel(w)
  }
  // 选中状态变了 → 告诉桥（未选中才拦滚轮）
  useEffect(() => {
    if (state.k === 'ready') postSelected()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedForBridge, state])
  // 插件脚本能自己 post 这些消息（与桥同一个 contentWindow），所以宿主另要外部证据（修复轮 1）：
  // 选中要求 iframe 已拿到焦点（真实点击的 mousedown 默认动作）；消息万一先到，下一帧再看一次。
  /** press：注入桥报的那一下的上下文（空白与否、修饰键、第几下）。recheck 时沿用第一次那一份 */
  const handleSelect = (recheck: boolean, press?: PanelSelect): void => {
    const f = iframeRef.current
    if (!f) return
    const d = canvasSelectDecision({ popup, selected: selectedRef.current, focused: document.activeElement === f, recheck, lastAt: lastSelectAt.current, now: performance.now(), press })
    if (d === 'recheck') { requestAnimationFrame(() => handleSelect(true, press)); return }
    if (d === 'deselect') { deselectAfterPanelBlank(selKey, f.closest<HTMLElement>('.cfile-node, .pane')); return }
    if (d !== 'accept') return
    lastSelectAt.current = performance.now()
    // 与 CanvasStage 给节点的 onSelect 同一套动作（非累加选中）
    useStore.getState().toggleCanvasSel(selKey, false)
  }
  // ── 中键平移（修复轮 1）：画布的中键平移挂在 document 捕获阶段（CanvasStage），iframe 吞掉了中键。
  // 桥报 pan-start → 在 iframe 元素上派发合成 mousedown(button 1)，由 CanvasStage 原有监听起 beginPan；
  // 之后桥报的 pan-move / pan-end 换成 document 上的合成 mousemove / mouseup，交给 beginPan 自己的监听。
  // beginPan 走共用画布拖拽，期间 body 挂 canvas-dragging 让 .plg-frame 不接指针：若 Chromium 因此把后续移动交回宿主，
  // 走的就是真实事件；若仍按按下时的帧路由给 iframe，走桥转发。两者不会同时发生。
  const panRef = useRef<{ hostX: number; hostY: number; screenX: number; screenY: number; stop: () => void } | null>(null)
  const endIframePan = (): void => {
    const p = panRef.current
    if (!p) return
    panRef.current = null
    p.stop()
    // beginPan 的 onUp 挂在 document 上；它已经收过尾（真实 mouseup）时这是空操作
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 1 }))
  }
  const startIframePan = (p: PanelPan): void => {
    const f = iframeRef.current
    if (!f) return
    endIframePan()
    const h = iframePointToHost({ x: p.clientX, y: p.clientY }, f.getBoundingClientRect(), { w: f.offsetWidth, h: f.offsetHeight })
    const onRealUp = (ev: MouseEvent): void => { if (ev.isTrusted) endIframePan() }
    const onBlur = (): void => endIframePan()
    document.addEventListener('mouseup', onRealUp, true)
    window.addEventListener('blur', onBlur)
    panRef.current = {
      hostX: h.x, hostY: h.y, screenX: p.screenX, screenY: p.screenY,
      stop: () => { document.removeEventListener('mouseup', onRealUp, true); window.removeEventListener('blur', onBlur) }
    }
    f.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1, buttons: 4, clientX: h.x, clientY: h.y }))
  }
  const moveIframePan = (p: PanelPan): void => {
    const start = panRef.current
    if (!start) return
    if ((p.buttons & 4) === 0) { endIframePan(); return }
    const pt = panPointFromScreen(start, p)
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 4, clientX: pt.x, clientY: pt.y }))
  }
  // 「指针在这个面板里」（修复轮 3，取代 `:hover`：它在 OOPIF 里恒为假）：宿主最后一次看到的指针
  // 落在包住 iframe 的节点框（外扩 48px，修复轮 4 真机：快速甩入一次 move 跨 30–50px）内。指针在 iframe 里时父文档没有更新的 move，见 pointerInNode。
  // 修复轮 4：首次命中即给本面板上闩（createPointerLatch）—— 转发的滚轮会挪动节点，而记录点停在进场处，
  // 只比实时框几格后就漂出去了。闩在下一次真实宿主 move / 失焦 / 离开窗口 / 卸载 / 被选中时解开。
  const latchId = useRef({}).current
  const pointerInPanel = (f: HTMLIFrameElement): boolean =>
    hostPointerGate(latchId, (f.closest('.cfile-node') ?? f).getBoundingClientRect())
  useEffect(() => attachHostPointerTracker(), [])
  useEffect(() => () => releaseHostPointerLatch(latchId), [latchId])
  useEffect(() => {
    if (selectedForBridge) releaseHostPointerLatch(latchId)
  }, [selectedForBridge, latchId])
  useEffect(() => () => {
    if (wheelRaf.current !== null) cancelAnimationFrame(wheelRaf.current)
    endIframePan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const sessionRef = useRef<string | null>(null)
  // ui/message 有多个目标时弹的「注入到哪个？」菜单。state 管渲染，ref 给 onMsg 闭包读
  //（onMsg 的 effect 不随它重订阅）；resolve 只认自己那一份，点选后 onClose 再调一次是空操作。
  type Pick = { x: number; y: number; targets: InjectTarget[]; resolve: (t: InjectTarget | null) => void }
  const [pick, setPick] = useState<Pick | null>(null)
  const pickRef = useRef<Pick | null>(null)
  const chatSendAtRef = useRef(0) // panel/chat.send 上次发送时刻（限频用）
  // 面板开着时旁边那个对话可以换 agent，onMsg 的 effect 不随它重订阅：放 ref，用的时候读当下那一份
  const dockBlockedRef = useRef(dock?.blocked)
  dockBlockedRef.current = dock?.blocked
  const pickTarget = (targets: InjectTarget[]): Promise<InjectTarget | null> =>
    new Promise((done) => {
      const b = iframeRef.current?.getBoundingClientRect()
      const p: Pick = {
        x: b ? b.left + b.width / 2 : window.innerWidth / 2,
        y: b ? b.top + b.height / 2 : window.innerHeight / 2,
        targets,
        resolve: (t) => {
          if (pickRef.current !== p) return
          pickRef.current = null
          setPick(null)
          done(t)
        }
      }
      pickRef.current = p
      setPick(p)
    })
  // 卸载时关菜单，挂起的请求回「已取消」
  useEffect(() => {
    return () => pickRef.current?.resolve(null)
  }, [])
  // 面板进程退出 / 重开时菜单会随 iframe 一起消失，挂起的请求也回「已取消」
  useEffect(() => {
    if (state.k !== 'ready' || configuration) pickRef.current?.resolve(null)
  }, [state, configuration])
  const panelCtx: PanelCtx = { nodeId: ctx.nodeId, frameId: ctx.frameId, projectId: ctx.projectId, cwd: ctx.cwd, ...(popup ? { surface: 'popup' } : {}), ...(embedded || dock || params ? { params: { ...(params ?? {}), ...(embedded?.params ?? {}), ...(dock ? { dock: true } : {}) } } : {}) }

  // 打开 / 关闭
  useEffect(() => {
    if (!pluginId) {
      setState({ k: 'error', msg: tr('pluginShell.noPlugin') })
      return
    }
    let live = true
    setReport(null)
    setVaultGate(null)
    initializedRef.current = false
    setState({ k: 'loading' })
    // 停靠在对话侧面板里的面板带上那条对话的 leafId（P2 Task 13）：主进程「工具调用后自动开」据此认出它已开在调用者的对话里，不再重复开。
    // 放在 ctx 外面：ctx 会作为 _meta.eas.context 交给插件，leafId 是宿主内部的身份，不给插件
    const resumeStopped = reloadKey > 0 && !peerReopened.current
    peerReopened.current = false
    void window.api.plugins.panelOpen({ pluginId, panelId, ctx: (({ params: _params, ...rest }) => rest)(panelCtx), resumeStopped, ...(dock ? { dockLeafId: dock.leafId } : {}) }).catch(() => ({ ok: false as const, error: t('viewer.common.unknownError') })).then((r) => {
      if (!live) {
        if (r.ok) void window.api.plugins.panelClose(r.panelSession)
        return
      }
      if (r.ok) {
        sessionRef.current = r.panelSession
        // 是我把已停掉的插件重新启动起来的：通知同一插件还停在出错态的别的面板跟着重开
        if (resumeStopped) window.dispatchEvent(new CustomEvent(PLUGIN_REOPENED_EVENT, { detail: { pluginId } }))
        setState({ k: 'ready', session: r.panelSession, url: r.url, canvasAllow: r.canvasAllow, title: r.title, version: r.version, media: r.media === true, drop: Array.isArray(r.drop) && r.drop.length ? r.drop : null })
        // 老节点（建的时候还没命名）补上面板标题，别顶着「插件面板」四个字
        // 没名字、或还顶着组件的默认名「插件面板」（节点创建时可能已被填上默认名）都补
        // 组件默认名就是 registry 里 'plugin-panel' 的 name，它取的是同一个文案键；直接读文案，不为一个名字回头引 registry
        if (!popup && !embedded && (!nodeName || nodeName === t('canvas.comp.plugin.name'))) renameNode(ctx.frameId, ctx.nodeId, r.title)
      } else setState({ k: 'error', msg: r.error })
    })
    return () => {
      live = false
      const s = sessionRef.current
      sessionRef.current = null
      if (s) void window.api.plugins.panelClose(s)
    }
    // ctx 里的 nodeId/frameId 变了（节点被挪去别的 Frame）不重开，走下面的 host-context-changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginId, panelId, reloadKey])

  // 面板 → 宿主
  useEffect(() => {
    if (state.k !== 'ready') return
    const onMsg = async (e: MessageEvent): Promise<void> => {
      const f = iframeRef.current
      if (!f || e.source !== f.contentWindow) return
      const msg = e.data as { jsonrpc?: unknown; method?: unknown; params?: unknown } | null
      if (!popup && msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-select') {
        // 每一条进来都先作废上一条待执行的取消选中：面板里紧接着的第二下（双击）宿主文档收不到，
        // blankClickDeselectRun 自己那些 window 监听兜不住它
        cancelBlankDeselect()
        handleSelect(false, parsePanelSelect(msg.params)) // 焦点闸门 + 100ms 去抖 + 空白判定，见 handleSelect
        return
      }
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-pan-start') {
        const p = parsePanelPan(msg.params)
        if (p && canvasPanStartAllowed({ popup, pointerIn: () => pointerInPanel(f) })) startIframePan(p)
        return
      }
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-pan-move') {
        const p = parsePanelPan(msg.params)
        if (p) moveIframePan(p)
        return
      }
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-pan-end') {
        endIframePan()
        return
      }
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-wheel') {
        // 已选中时桥只转发缩放（ctrlKey）——缩放永远归画布；平移发来了也不理。弹窗形态没有画布，一律不理。
        // 指针不在本面板里 = 不是用户在滚（插件伪造），丢弃。每帧最多派发一次，同类滚轮合并 delta
        const w = parsePanelWheel(msg.params)
        if (!w) return
        if (!canvasWheelAllowed({ popup, selected: selectedRef.current, ctrlKey: w.ctrlKey, pointerIn: () => pointerInPanel(f) })) return
        const m = mergePanelWheel(pendingWheel.current, w)
        if (m.flush) dispatchWheel(m.flush)
        pendingWheel.current = m.pending
        if (wheelRaf.current === null) wheelRaf.current = requestAnimationFrame(flushWheel)
        return
      }
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-select') return
      // 外部文件拖入：文件从窗口边缘直接拖进 iframe 时宿主收不到拖拽事件，注入桥（DROP_BRIDGE，只给声明了 drop 的面板）报一声，
      // 这里盖上投放区。插件伪造它最多让投放区出现一下，真正的复制只认宿主投放区上 isTrusted 的 drop
      if (msg?.jsonrpc === '2.0' && msg.method === 'ui/notifications/canvas-file-drag') {
        if (state.drop) fileDragTracker().ping()
        return
      }
      const modifier = e.data as { jsonrpc?: unknown; method?: unknown; params?: { pressed?: unknown } } | null
      if (!popup && modifier?.jsonrpc === '2.0' && modifier.method === 'ui/notifications/canvas-zoom-modifier') {
        if (typeof modifier.params?.pressed === 'boolean') f.classList.toggle('plg-zoom-modifier', modifier.params.pressed)
        return
      }
      const post = (m: unknown): void => f.contentWindow?.postMessage(m, '*')
      const r = routeViewMessage(e.data, initializedRef.current)
      if (r.kind === 'drop') {
        if (r.id !== undefined) post(methodNotFound(r.id, String((e.data as { method?: unknown })?.method ?? '')))
        return
      }
      if (r.kind === 'notification') {
        if (r.method === 'ui/notifications/initialized') initializedRef.current = true
        if (r.method === PANEL_BUSY_NOTIFICATION) {
          const b = panelBusyOf(r.params)
          if (b) setPanelBusy(busyKey, b.busy ? (b.label ? { label: b.label } : {}) : null)
          return
        }
        // 嵌入网页节点头条：高度由宿主固定 44，节点尺寸归网页节点，面板发 size-changed 也不改（同 eas/panel.resize）
        if (r.method === 'ui/notifications/size-changed' && !embedded) {
          const p = (r.params ?? {}) as { width?: unknown; height?: unknown }
          const size = clampPanelSize({ w: p.width, h: p.height }, nodeSize)
          if (popup) onPopupResize?.(size.w, size.h)
          else resizeNode(ctx.frameId, ctx.nodeId, size.w, size.h)
        }
        return
      }
      switch (r.method) {
        case 'ui/initialize': {
          // 新文档握手（面板自己 reload / 文档被换，会话没变）：上一个文档报的「忙」作废——新文档的 hostBusy 从 false 开始，不会再发 busy:false（审查 2026-10-19）
          setPanelBusy(busyKey, null)
          // __easVerifyNoSplit：仅验收（preload 要求 EAS_VERIFY=1 且 EAS_SPLIT_DISABLED=1），模拟不声明分屏的旧宿主
          const noSplit = (window as unknown as { __easVerifyNoSplit?: boolean }).__easVerifyNoSplit === true
          // chatSend：清单声明了 permissions.chatSend 的本地插件才声明（panel/chat.send，见下）；查不到插件就当没有
          let chatSend = false
          try { const pl = (await window.api.plugins.list()).find((item) => item.id === pluginId); chatSend = pl?.permissions?.chatSend === true && !pl.remote } catch { chatSend = false }
          post(resultResponse(r.id, initializeResult(panelCtx, themeNow(), state.canvasAllow, state.version, { split: !noSplit, chatSend, locale: localeOf(langRef.current), media: state.media, drop: state.drop })))
          // 按规范面板随后会发 notifications/initialized；有的实现不发，这里就当握手完成
          initializedRef.current = true
          postSelected()
          return
        }
        case 'panel/configuration': {
          if(configurationPending.current){post(errorResponse(r.id,-32602,'设置已在打开'));return}
          configurationPending.current=true
          try{
            const result=await window.api.plugins.panelRpc(state.session,r.method,{})
            if(!result.ok)throw Error(result.error)
            const plugin=(await window.api.plugins.list()).find(item=>item.id===pluginId)
            if(!plugin?.config)throw Error('插件已移除或配置已改变')
            setConfiguration(plugin)
            post(resultResponse(r.id,{opened:true}))
          }catch(error){post(errorResponse(r.id,-32603,String(error)))}
          finally{configurationPending.current=false}
          return
        }
        case 'panel/timeline-report': {
          if(pluginId!=='eas:timeline'||reportPending.current||report){post(errorResponse(r.id,-32602,'无法重复打开成果周报'));return}
          reportPending.current=true
          try {
            const res=await window.api.plugins.panelRpc(state.session,r.method,r.params)
            if(sessionRef.current!==state.session)return
            if(!res.ok)throw new Error(res.error)
            setReport(timelineReceipt(res.result))
            post(resultResponse(r.id,{opened:true}))
          }catch(error){post(errorResponse(r.id,-32603,String(error)))}
          finally{reportPending.current=false}
          return
        }
        case 'panel/clipboard.write':
        case 'panel/reveal': {
          // 2026-09-29 发布台：一键复制 / 在访达中显示。焦点与点击状态必须在 await 之前取（量的是请求到达那一刻）
          const focused = document.activeElement === f
          const activated = navigator.userActivation?.isActive === true
          let remote: boolean | null = null
          try {
            const plugin = (await window.api.plugins.list()).find((item) => item.id === pluginId)
            remote = plugin ? !!plugin.remote : null
          } catch { remote = null }
          const gate = hostActionAllowed({ remote, focused, activated })
          if (!gate.ok) { post(errorResponse(r.id, -32603, gate.error)); return }
          const res = await window.api.plugins.panelRpc(state.session, r.method, r.params)
          post(res.ok ? resultResponse(r.id, res.result) : errorResponse(r.id, res.code, res.error))
          return
        }
        case 'panel/split.open': {
          // 2026-10-02 发布台分屏：同 clipboard.write 的闸门（本地插件 + 焦点 + 真实点击），再要清单 permissions.split
          const focused = document.activeElement === f
          const activated = navigator.userActivation?.isActive === true
          let plugin: PluginInfo | undefined
          try { plugin = (await window.api.plugins.list()).find((item) => item.id === pluginId) } catch { plugin = undefined }
          const gate = hostActionAllowed({ remote: plugin ? !!plugin.remote : null, focused, activated })
          if (!gate.ok) { post(errorResponse(r.id, -32603, gate.error)); return }
          // 挂在对话右边的页签侧面板（dock，不是嵌入头条）：画布里走画布子 Frame；分屏模式（popup，没有画布 Frame）落到当前分屏标签里并排开网页格子
          const dockPanel = !!dock && (!embedded || Object.keys(embedded.params ?? {}).length === 0)
          const workspaceDock = dockPanel && popup
          if (!plugin || plugin.permissions?.split !== true || (!dockPanel && (popup || embedded))) { post(errorResponse(r.id, -32603, '这个插件没有分屏权限')); return }
          const req = splitRequestOf(r.params, (plugin.panels ?? []).map((x) => x.id))
          if (!req.ok) { post(errorResponse(r.id, -32602, req.error)); return }
          const st = useStore.getState()
          if (workspaceDock) {
            const wres = st.openWebPanes(dock.leafId, { pluginId: plugin.id, cells: req.value.cells, published: req.value.published, max: req.value.max })
            if (!wres) { post(errorResponse(r.id, -32603, '面板所在的对话不在了')); return }
            post(resultResponse(r.id, wres))
            return
          }
          const res = st.openSplit({ pluginId: plugin.id, parentFrameId: ctx.frameId, ...req.value })
          if (!res) { post(errorResponse(r.id, -32603, '面板所在的 Frame 不在了')); return }
          if (!res.opened.length && !res.replaced.length && res.reused.length) {
            const frame = useStore.getState().canvas.frames.find((x) => x.id === res.frameId)
            const node = frame?.nodes.find((n) => n.pane?.kind === 'web' && n.pane.companion?.key === res.reused[0])
            if (frame && node) { st.focusCanvasNode(frame.id, node.id, { fit: true }); st.flashNode(node.id) }
          }
          post(resultResponse(r.id, { opened: res.opened, reused: res.reused, replaced: res.replaced }))
          return
        }
        case 'panel/chat.open': {
          // 2026-10-05：面板里点「开始」→ 在面板所在 Frame 新开一个接好这个插件的 AI 对话（草稿预填 defaultPrompt，不自动发送）。
          // 闸门同 split.open（本地插件 + 焦点 + 真实点击）；弹窗面板没有所在 Frame，退回 openPluginChat 自己挑 Frame。
          const focused = document.activeElement === f
          const activated = navigator.userActivation?.isActive === true
          let plugin: PluginInfo | undefined
          try { plugin = (await window.api.plugins.list()).find((item) => item.id === pluginId) } catch { plugin = undefined }
          const gate = hostActionAllowed({ remote: plugin ? !!plugin.remote : null, focused, activated })
          if (!gate.ok) { post(errorResponse(r.id, -32603, gate.error)); return }
          const allowed = chatOpenAllowed(plugin)
          if (!allowed.ok || !plugin) { post(errorResponse(r.id, -32603, allowed.ok ? '' : allowed.error)); return }
          // 停靠：对话就在旁边，不再新开一个，把键盘焦点还给它。旁边那家 AI 接不了插件的除外——「开始」要开的是接得了的对话，照没停靠的走
          if (dock && !dockBlockedRef.current) { requestAnimationFrame(() => requestAnimationFrame(() => { try { focusInputOf(dock.leafId) } catch { /* 静默 */ } })); post(resultResponse(r.id, {})); return }
          const st = useStore.getState()
          const frame = popup ? undefined : st.canvas.frames.find((x) => x.id === ctx.frameId)
          const root = frame ? frameRoot(frame, st.projects) : undefined
          const res = await openPluginChat(plugin, frame && root ? { frameId: frame.id, root } : undefined)
          post(res.ok ? resultResponse(r.id, {}) : errorResponse(r.id, -32603, CHAT_OPEN_FRAME_ERROR))
          return
        }
        case 'ping':
          post(resultResponse(r.id, {}))
          return
        case 'eas/panel.resize': {
          // 嵌入网页节点头条：高度由宿主固定 44，面板不得改节点尺寸
          if (embedded) { post(resultResponse(r.id, { w: 0, h: 44 })); return }
          const size = clampPanelSize((r.params ?? {}) as { w?: unknown; h?: unknown }, nodeSize)
          if (popup) onPopupResize?.(size.w, size.h)
          else resizeNode(ctx.frameId, ctx.nodeId, size.w, size.h)
          post(resultResponse(r.id, size))
          return
        }
        case 'ui/message': {
          // 面板要往本 Frame 里的 AI 对话 / 终端塞一段话（Task 7：按 Frame 找目标，不再取「最后聚焦的对话框」）。
          // 就地处理不绕主进程——chip 入口只在渲染层；弹窗面板也允许，它不碰画布节点。
          // 闸门（最终审查 I-1）：只放行本地插件 + 请求到达时焦点就在本面板 iframe 里。
          // 焦点必须在 await 之前取：量的是「请求到达那一刻」，不是查完列表之后。
          const focused = document.activeElement === f
          let remote: boolean | null = null
          try {
            const plugin = (await window.api.plugins.list()).find((item) => item.id === pluginId)
            remote = plugin ? !!plugin.remote : null
          } catch { remote = null }
          const gate = uiMessageAllowed({ remote, focused })
          if (!gate.ok) { post(errorResponse(r.id, -32603, gate.error)); return }
          const res = uiMessageChip(r.params, { id: pluginId ?? '', title: state.title })
          if (!res.ok) { post(errorResponse(r.id, JSONRPC_INVALID_PARAMS, res.error)); return }
          // 旁边那家 AI 接不了插件：和 panel/chat.send 同一份判断、同一句失败——放进它的输入框，用户按了发送它也做不了。不放、不给焦点
          const blocked = dockBlockedRef.current
          if (blocked) { post(errorResponse(r.id, -32603, t('chat.dock.notSent', { reason: blocked }))); return }
          if (pickRef.current) { post(errorResponse(r.id, -32603, PICK_BUSY_ERROR)); return }
          const leavesNow = (): ReturnType<typeof collectLeaves> => useStore.getState().tabs.flatMap((t) => collectLeaves(t.root))
          const frame = useStore.getState().canvas.frames.find((x) => x.id === ctx.frameId)
          // 停靠：目标固定为本节点旁的那个对话（不弹选择菜单、不往别的对话 / 终端塞）；分屏模式没有 Frame，直接用 dock 给的 leafId
          const dockTarget: InjectTarget | null = dock ? (dockInjectTarget(frame ? frameInjectTargets(frame, leavesNow()) : [], ctx.nodeId) ?? { nodeId: ctx.nodeId, leafId: dock.leafId, kind: 'agent', name: dock.name }) : null
          const targets = dockTarget ? [dockTarget] : frame ? frameInjectTargets(frame, leavesNow()) : []
          if (!targets.length) { post(errorResponse(r.id, -32603, NO_TARGET_ERROR)); return }
          const target = targets.length === 1 ? targets[0] : await pickTarget(targets)
          if (!target) { post(errorResponse(r.id, -32603, PICK_CANCELLED_ERROR)); return }
          if (target.kind === 'agent') {
            // 输入框挂载时按 leafId 登记（AgentChatView 空态 / ChatToolbar 对话态），没挂载就没有
            const addTo = useStore.getState().chipTargets[target.leafId]
            if (!addTo) { post(errorResponse(r.id, -32603, AGENT_NOT_READY_ERROR)); return }
            addTo(res.chip)
            post(resultResponse(r.id, { target: { kind: 'agent', name: target.name } }))
            // 停靠：不平移画布，只把键盘焦点给旁边的对话
            if (dock) requestAnimationFrame(() => requestAnimationFrame(() => { try { focusInputOf(target.leafId) } catch { /* 静默 */ } }))
            else focusInjectTarget(ctx.frameId, target, injectFocusDeps)
            return
          }
          // 终端：选菜单期间可能关掉了 —— 照 DictView 现查 ptyId 是否还在某个面板里
          //（pty 死后 write 是静默 no-op，会假装成功）。
          const ptyId = target.ptyId
          const alive = !!ptyId && leavesNow().some((l) => l.pane.kind === 'terminal' && l.pane.ptyId === ptyId)
          if (!ptyId || !alive) { post(errorResponse(r.id, -32603, TERMINAL_EXITED_ERROR)); return }
          // 第三方文本：先去掉 ESC / 控制符（否则夹一个 ESC[201~ 就能提前结束粘贴、后面的行被执行），
          // 再按前台程序此刻的 bracketed paste 模式决定：开着 → 包住全文；没开 → 拒（换行就是回车）；
          // 读不到（终端没挂载）→ 换行压成空格。**绝不追加回车** —— 发不发由用户看过后自己按。
          const plan = terminalPastePlan(terminalSafeText(res.chip.text), bracketedPasteOf(ptyId))
          if (!plan.ok) { post(errorResponse(r.id, -32603, plan.error)); return }
          window.api.pty.write(ptyId, plan.data)
          post(resultResponse(r.id, { target: { kind: 'terminal', name: target.name } }))
          focusInjectTarget(ctx.frameId, target, injectFocusDeps)
          return
        }
        case 'panel/chat.send': {
          // 2026-11-02 自媒体助手闭环：面板里点「采纳 / 进入下一阶段」→ 宿主把一条消息自动发给面板绑定的 AI 对话（走共用发送队列：AI 在忙就排队，不丢）。
          // 闸门同 clipboard.write（本地插件 + 焦点在本面板 + 真实点击，取值在任何 await 之前）+ 清单 permissions.chatSend + 限频；
          // 文本清洗与前缀由宿主加（shared/panelHostActions.chatSend*），对话里显示成「【面板操作 · 插件名】」开头的一条用户消息。
          // 对话还没开始（没有 sessionId）/ 入队没成：退回 ui/message 那种放进输入框的 chip，由用户自己按发送——响应里 delivery 说清楚是哪一种。
          const focused = document.activeElement === f
          const activated = navigator.userActivation?.isActive === true
          let plugin: PluginInfo | undefined
          try { plugin = (await window.api.plugins.list()).find((item) => item.id === pluginId) } catch { plugin = undefined }
          const gate = hostActionAllowed({ remote: plugin ? !!plugin.remote : null, focused, activated })
          if (!gate.ok) { post(errorResponse(r.id, -32603, gate.error)); return }
          if (!plugin || plugin.permissions?.chatSend !== true || !panelMaySplit(panelCtx)) { post(errorResponse(r.id, -32603, CHAT_SEND_NO_PERMISSION_ERROR)); return }
          const sentAt = Date.now()
          if (!chatSendGapOk(chatSendAtRef.current, sentAt)) { post(errorResponse(r.id, -32603, CHAT_SEND_TOO_FAST_ERROR)); return }
          const body = chatSendTextOf(r.params)
          if (!body.ok) { post(errorResponse(r.id, JSONRPC_INVALID_PARAMS, body.error)); return }
          // 旁边那家 AI 接不了插件：不发、不入队、也不放进输入框，回失败——面板的 rpc 变成 reject，它停止等待并把这句话显示出来。不占限频
          const blocked = dockBlockedRef.current
          if (blocked) { post(errorResponse(r.id, -32603, t('chat.dock.notSent', { reason: blocked }))); return }
          if (pickRef.current) { post(errorResponse(r.id, -32603, PICK_BUSY_ERROR)); return }
          const leavesNow = (): ReturnType<typeof collectLeaves> => useStore.getState().tabs.flatMap((t) => collectLeaves(t.root))
          const frame = useStore.getState().canvas.frames.find((x) => x.id === ctx.frameId)
          const dockTarget: InjectTarget | null = dock ? (dockInjectTarget(frame ? frameInjectTargets(frame, leavesNow()) : [], ctx.nodeId) ?? { nodeId: ctx.nodeId, leafId: dock.leafId, kind: 'agent', name: dock.name }) : null
          const targets = (dockTarget ? [dockTarget] : frame ? frameInjectTargets(frame, leavesNow()) : []).filter((x) => x.kind === 'agent')
          if (!targets.length) { post(errorResponse(r.id, -32603, NO_TARGET_ERROR)); return }
          const target = targets.length === 1 ? targets[0] : await pickTarget(targets)
          if (!target) { post(errorResponse(r.id, -32603, PICK_CANCELLED_ERROR)); return }
          const finalText = chatSendFinalText(plugin.displayName ?? state.title, body.value)
          chatSendAtRef.current = sentAt
          const leaf = leavesNow().find((l) => l.id === target.leafId)
          const sessionId = leaf?.pane.kind === 'agent' ? leaf.pane.sessionId : undefined
          if (sessionId) {
            try {
              const res = await window.api.agentChat.enqueue(sessionId, finalText, { text: finalText, images: [], files: [] }, { ref: crypto.randomUUID(), kind: 'message', origin: 'host' }) // 文字是插件拼的、不是用户亲手打的
              if (res.ok) { post(resultResponse(r.id, { delivery: res.released ? 'sent' : 'queued', position: res.position, target: { kind: 'agent', name: target.name } })); return }
            } catch { /* 入队没成：退回 chip */ }
          }
          const label = typeof (r.params as { label?: unknown } | null)?.label === 'string' ? String((r.params as { label: string }).label) : ''
          const chip = uiMessageChip({ role: 'user', content: [{ type: 'text', text: finalText }], _meta: { eas: { label } } }, { id: pluginId ?? '', title: state.title })
          const addTo = useStore.getState().chipTargets[target.leafId]
          if (!chip.ok || !addTo) { post(errorResponse(r.id, -32603, AGENT_NOT_READY_ERROR)); return }
          addTo(chip.chip)
          post(resultResponse(r.id, { delivery: 'chip', target: { kind: 'agent', name: target.name } }))
          if (dock) requestAnimationFrame(() => requestAnimationFrame(() => { try { focusInputOf(target.leafId) } catch { /* 静默 */ } }))
          return
        }
        default: {
          if(pluginId==='eas:jev' && r.method==='panel/grant' && (r.params as {action?:unknown}|null)?.action==='connect'){
            try{
              // 真检查而不是展示态：信任设备首用验证前 status() 说「已解锁」，照它放行会白跑一次（见 vaultCheck.ts）
              const vault=await vaultStateForUse(window.api.secrets)
              if(sessionRef.current!==state.session)return
              if(vault.needsUnlock){setVaultGate(vault.status);post(errorResponse(r.id,-32603,'请先解锁密钥柜，然后再次点击验证连接'));return}
            }catch(error){post(errorResponse(r.id,-32603,String(error)));return}
          }
          const res = await window.api.plugins.panelRpc(state.session, r.method, r.params)
          post(res.ok ? resultResponse(r.id, res.result) : errorResponse(r.id, res.code, res.error))
          if (res.ok) onPanelRpcRef.current?.(r.method)
        }
      }
    }
    window.addEventListener('message', onMsg)
    return () => { iframeRef.current?.classList.remove('plg-zoom-modifier'); window.removeEventListener('message', onMsg) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, nodeW, nodeH, ctx.frameId, ctx.nodeId, report])

  // 宿主 → 面板
  useEffect(() => {
    if (state.k !== 'ready') return
    return window.api.plugins.onPanelNotify((p) => {
      if (p.panelSession !== state.session) return
      if (p.method === 'ui/resource-teardown') {
        setReport(null)
        setState({ k: 'error', msg: tr('pluginShell.exited') })
        return
      }
      iframeRef.current?.contentWindow?.postMessage({ jsonrpc: '2.0', method: p.method, params: p.params }, '*')
    })
  }, [state])

  // 节点被挪到别的 Frame / 主题变了 → host-context-changed
  useEffect(() => {
    if (state.k !== 'ready' || !initializedRef.current) return
    iframeRef.current?.contentWindow?.postMessage(
      { jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: themeNow(), _meta: { eas: { context: panelCtx } } } },
      '*'
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.frameId, ctx.cwd, ctx.projectId])

  // 主题变了 → host-context-changed。上面那个只在节点换 Frame / 目录时发，主题切换从来没送到已开的面板：
  // 所有插件面板都停在打开那一刻的主题，切到亮色后还是深色的字和底（2026-10-02 发布台改版时实测）。
  // 盯 <html data-theme> 而不是 store：applyTheme 和「跟随系统」最后都落在这个属性上。
  useEffect(() => {
    if (state.k !== 'ready') return
    let last = themeNow()
    const mo = new MutationObserver(() => {
      const now = themeNow()
      if (now === last || !initializedRef.current) return
      last = now
      iframeRef.current?.contentWindow?.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: now } }, '*')
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [state])

  // 界面语言变了 → host-context-changed 带新 locale（2026-10-05 视频导演台：面板按界面语言出中英文）
  const sentLang = useRef(lang)
  useEffect(() => {
    if (state.k !== 'ready' || !initializedRef.current || sentLang.current === lang) return
    sentLang.current = lang
    iframeRef.current?.contentWindow?.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { locale: localeOf(lang) } }, '*')
  }, [state, lang])

  // 嵌入头条：插件不可用（禁用/卸载/崩溃）时通知宿主收起头条，面板自己不画任何错误
  const onUnavailableRef = useRef(onUnavailable)
  onUnavailableRef.current = onUnavailable
  const onAvailableRef = useRef(onAvailable)
  onAvailableRef.current = onAvailable
  useEffect(() => {
    if (embedded && state.k === 'error') onUnavailableRef.current?.()
    if (embedded && state.k === 'ready') onAvailableRef.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.k, !!embedded])

  if(configuration)return <PluginConfigurationControls plugin={configuration} initialOpen onClose={()=>{setConfiguration(null);setReloadKey(k=>k+1)}}/>
  if (state.k === 'loading') return embedded ? null : <div className="plg-state">{tr('pluginShell.starting')}</div>
  if (state.k === 'error') {
    if (embedded) return null
    return (
      <div className="plg-state plg-err">
        <div>{state.msg}</div>
        {pluginId && (
          <button type="button" className="plg-retry ui-btn ui-btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
            {tr('pluginShell.retry')}
          </button>
        )}
      </div>
    )
  }
  const frame = (
      <iframe
        key={state.session}
        ref={iframeRef}
        className={`plg-frame${embedded ? ' plg-embedded' : ''}`}
        title={state.title}
        src={state.url}
        // 文档刚载入时桥默认「未选中」；已选中的节点重载后要立刻补发一次
        onLoad={postSelected}
        // **只有 allow-scripts。** 不给 allow-same-origin（否则它能读父页）、不给 popups /
        // top-navigation / forms。这是设计稿第五节的第 1 条验收项。
        sandbox="allow-scripts"
      />
  )
  return (
    <>
    {vaultGate&&<PopExit><div className="plg-vault-gate" data-pop-scrim="" role="dialog" aria-modal="true" aria-label={tr('pluginShell.vaultGateLabel')}><div className="plg-vault-gate-inner" data-pop="panel"><p>{tr('pluginShell.vaultGateText')}</p><VaultGate status={vaultGate} onUnlocked={()=>setVaultGate(null)}/><button type="button" onClick={()=>setVaultGate(null)}>{tr('pluginShell.vaultGateCancel')}</button></div></div></PopExit>}
    {pick && (
      <CanvasContextMenu
        x={pick.x}
        y={pick.y}
        header={{ placeholder: tr('pluginShell.pickPlaceholder') }}
        items={pick.targets.map((t) => ({ label: t.name, hint: t.kind === 'agent' ? tr('pluginShell.agentKind') : tr('pluginShell.terminalKind'), onClick: () => pick.resolve(t) }))}
        onClose={() => pick.resolve(null)}
      />
    )}
    {report&&<ReceiptDialog title={report.title} initialContent={report} privacy={tr('pluginShell.receiptPrivacy')} onClose={()=>setReport(null)}/>}
    {/* 声明了 drop 的面板：外面多包一层定位容器放投放区；没声明的面板 DOM 一字不变（不拦截任何拖放） */}
    {state.drop ? <div className="plg-drop-host">{frame}<PanelDropZone session={state.session} title={state.title} rules={state.drop} /></div> : frame}
    </>
  )
}
