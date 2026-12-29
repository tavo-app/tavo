import {ownedWarmMountReady} from './runtime/ownedWarmMount'
import {bootWithRecovery} from './runtime/recoveryBridge'
import {prepareRendererRecovery,restoreRendererRecovery} from './runtime/workspaceRecoveryAdapter'
import {setRecoveryTransferring,recoveryTransferring,recoveryRegistry} from './runtime/rendererRecovery'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { useStore } from './store'
import { applyTheme, loadTheme } from './themes'
import { applyChatTier, loadChatTier } from './chatSizeDom'
import { applyCardSize, loadCardSize } from './cardSizeDom'
import { applyAvCursor, loadAvCursor } from './avCursorDom'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { registerMcpHandler } from './mcpHandler'
import { askForSecret } from './features/workspace/secretRequest'
import { askForBatch } from './features/team/batchRequest'
import { handoffMember } from './features/team/handoff'
import { hydrationProbe } from './features/workspace/paneVisibility'
import { runCanvasTool } from './mcpHandler'
import { applyStatus as applyRoomStatus } from './features/teamspace/roomStatusStore.ts'
import { setPinned as setPinnedTodo } from './features/status/pinsStore.ts'
import { scheduleStartupMark } from './perfStartupMark'
import { installPopOrigin } from './ui/popOrigin.ts'
import { installSlideHighlight } from './ui/slideHighlight.ts'
import './styles/base.css'
import './styles/ui-controls.css'
import './styles/av-cursor.css'

// 渲染前先套用持久化的主题，避免首帧闪默认色
applyTheme(loadTheme())
// 对话字号同理：首帧就按用户的选择（没选过就按显示器宽度）排版，别先按默认大小画一遍再跳
applyChatTier(loadChatTier())
// 卡片大小同理：首帧就按用户的选择画（默认紧凑），别先画大卡再缩
applyCardSize(loadCardSize())
// TAVO 指针（默认开）：首帧就写好根节点标记，样式在 styles/av-cursor.css
applyAvCursor(loadAvCursor())

// MCP：接住主进程转来的 AI 工具调用（画板能力对 Claude/Codex 开放）
registerMcpHandler()

// 菜单 / 候选列表换行时高亮滑过去（登记表在 ui/slideHighlightModel.ts）
installSlideHighlight()

// 弹层从鼠标点的地方长出来（15a「弹层动效契约」）
installPopOrigin()

// 全局错误兜底:渲染侧未捕获异常/拒绝不再静默丢失(白屏时至少能在控制台看到根因)
window.addEventListener('error', (e) => console.error('[window:error]', e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => console.error('[window:unhandledrejection]', e.reason))

// 开发调试入口：可在 DevTools 控制台直接操作全局状态。
// **验证实例也要有** —— scripts/verify-app.mjs 跑的是构建产物（DEV 为 false），
// 没有这个入口就只能查 DOM 反推状态，「leaf 挂没挂在 Frame 上」这类判断绕得很远。
// 它由 preload 读 EAS_VERIFY 决定，正式打包不带那个环境变量，用户版本照旧没有。
if (import.meta.env.DEV || (window as unknown as { __easVerify?: boolean }).__easVerify) {
  ;(window as unknown as Record<string, unknown>).__store = useStore
  // 验证密钥请求弹窗（含「请求来自」上下文块）用：正式打包不带 EAS_VERIFY，用户版没有它。
  ;(window as unknown as Record<string, unknown>).__askForSecret = askForSecret
  // 验证派子代理确认弹窗（含档位 P3 的「再同时跑 N 个比较稳」建议行）用：同上，只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__askForBatch = askForBatch
  // 验证启动分批每批放几个（档位 P4：低 2 / 标准 3 / 高 4）：只读探针，同上只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__hydration = hydrationProbe
  // 验证协作（team_spawn → 批次确认 → 「协作」页 / 看板）用：走与 MCP 工具同一条执行路径，同上只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__mcpCall = runCanvasTool
  // 验证成员换手（换一家 CLI / 改派到同一家）用：接手的要落在原来那棵工作树里、不能再套一棵（scripts/verify-team-placement.mjs）。
  // 面板上的入口是成员详情与拖专家卡，这里直接调同一个函数，同上只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__teamHandoff = handoffMember
  // 验证状态面板里「团队加入申请」行用：把一份房间状态直接灌进共享快照（真实来源是主进程推送），同上只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__roomStatusApply = applyRoomStatus
  // 验证待办小条用：直接挂 / 摘一个待办（真实入口是画布右键与状态面板行右键），同上只在验证实例里有。
  ;(window as unknown as Record<string, unknown>).__setPinned = setPinnedTodo
}

// 根级 ErrorBoundary:任一组件渲染抛错只落到兜底 UI,不再卸载整树成永久白屏
let root=ReactDOM.createRoot(document.getElementById('root')!)
const mount=(ownedWarmRemount=false)=>root.render(
  <ErrorBoundary label="root">
    <App ownedWarmRemount={ownedWarmRemount} />
  </ErrorBoundary>
)

void bootWithRecovery(mount)
// 本机档位的「启动到能操作」打点（启动太慢会自动降档，见 perfStartupMark.ts）
scheduleStartupMark()
if(import.meta.env.DEV || (window as unknown as {__easVerify?:boolean}).__easVerify){
  let captured:Awaited<ReturnType<typeof prepareRendererRecovery>>=null
  ;(window as unknown as Record<string,unknown>).__recoveryVerify={
    ...((window as unknown as {__easOwnedVerification?:boolean}).__easOwnedVerification === true ? {
      remountWithoutCheckpoint:()=>{
        if(captured || recoveryTransferring())throw Error('owned remount refuses checkpoint or transfer')
        if(!ownedWarmMountReady())throw Error('owned cold startup not ready')
        const element=document.getElementById('root')
        if(!element)throw Error('missing owned root')
        root.unmount()
        root=ReactDOM.createRoot(element);mount(true)
        return {checkpointAbsent:true,transferInactive:true,ownedColdReady:true}
      }
    } : {}),
    prepare:async()=>{captured=await prepareRendererRecovery();return captured?.snapshot??null},
    remount:()=>{
      if(!captured||!recoveryRegistry.current(captured.token))throw Error('stale or missing checkpoint')
      const snapshot=captured.snapshot;captured=null
      setRecoveryTransferring(true)
      try{root.unmount()}finally{setRecoveryTransferring(false)}
      restoreRendererRecovery(snapshot)
      root=ReactDOM.createRoot(document.getElementById('root')!);mount()
    }
  }
}
