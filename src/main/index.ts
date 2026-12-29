import {isIslandLab} from './verifyBoot/islandLabPolicy.ts'
import './verifyBoot/verifyOwnedMode.ts'
import './verifyBoot/islandLabMode.ts'
import {rolePreviewIdentity} from './verifyBoot/rolePreviewBootstrap.ts'
import { registerCloudExecutionHandlers } from './cloudExecution/index.ts'
import { hardenWebviewPreferences } from './web/webviewGuard.ts'
import { registerPasswordFillHandlers } from './web/passwordFill.ts'
import { registerLocalPageScheme, localPageAttach, installLocalPages, installLocalPageGuest, blockLocalFiles, isLocalPageSession, browserFileNav, registerLocalPageHandlers, installBrowserGuest, watchGooglePopup } from './web/localPageSession.ts'
import { devRendererUrl, isAppNavigation } from './web/navigationGuard.ts'
import { webviewOpenAction, popupWebPreferences } from './web/webviewPopup.ts'
import { hardenSessionPermissions, permissionAllowed, type PermissionProfile } from './web/webPermissions.ts'
import { stripAppTokens } from './web/webUserAgent.ts'
import { registerRuntimeMonitor } from './runtime/ipc.ts'
import { registerPerfTierHandlers } from './runtime/perfTierService.ts'
import { registerWebSnapshotHandlers } from './web/webSnapshot.ts'
import { registerCanvasLodCaptureHandlers } from './canvas/canvasLodCapture.ts'
import { installIdleWatchdog } from './runtime/idleWatchdog.ts'
import { createJankWatch } from './runtime/jankWatch.ts'
import { disposeAppEmbedder } from './memoryEmbed/host.ts'
import { ownedSessions } from './runtime/ownedSessions.ts'
import { sharedServices } from './runtime/sharedServices.ts'
import { registerUsageHandlers } from './usage/index.ts'
import { app, BrowserWindow, Menu, dialog , shell, session, protocol } from 'electron'
import path from 'path'
import fs from 'fs'
import { registerPtyHandlers, killPtysForWebContents, killAllPtys, anyPtyBusy, anyPtyAlive, spawnDirectPty } from './pty'
import { registerBoardHandlers } from './tracking/board'
import { registerSpaceHandlers } from './projects/spaces'
import { registerGanttHandlers } from './tracking/gantt'
import { registerCliAuthHandlers } from './cliAuth'
import { registerAccountsHandlers } from './accounts/ipc.ts'
import { registerGpuInfo } from './gpuInfo'
import { registerCliInstallHandlers } from './cliAuth/install'
import { registerAccountHandlers } from './account'
import { registerPhoneHandlers } from './phone'
import { registerTodoHandlers } from './tracking/todos'
import { registerProjectHandlers, loadProjects } from './projects/projects'
import { registerFsHandlers } from './fileAccess/fs'
import { registerPasteImageHandlers, sweepPasteImages } from './chatImages/pasteImages'
import { registerAttachmentHandlers } from './attachments/ipc.ts'
import { registerBrowserFavorites, registerFavoritePreviewScheme } from './web/browserFavorites'
import { confirmScheduleClose, registerScheduleService } from './schedule/service'
import { registerRulesSyncHandlers } from './rulesSync/runtime'
import { registerPrefsHandlers, setOnDesktopPrefChanged, onFocusGuardPref, getPrefs, onPrefsPushed, onFirstRunChosen } from './prefs'
import { guardedHandle, guardedOn, setIpcAdmission } from './ipcGuard'
import { beforeFirstRun, firstRunChosen } from './firstRunAdmission'
import { appMenuTemplate, type MenuCommand } from './appMenu.ts'
import { shouldShowFirstRunChoice } from '../shared/firstRunChoice.ts'
import { PRODUCT_NAME } from '../shared/brand.ts'
import { runRenameMigration, warnIfLegacyHoldsLock } from './renameMigrationRuntime.ts'
import { configureProductHomePin, createProductHomePin } from './productHome.ts'
import { registerStatusLedgerHandlers, freezeStatusLedger } from './tracking/statusLedgerIpc.ts'
import { isVerifyQuiet, setQuietState, quietState, downgradeForeground, isHarnessInstance, islandHidden, setIslandHiddenState } from './verifyBoot/verifyQuiet.ts'
import { allowLocalPluginDecl } from '../shared/pluginDeclLocal.ts'
import { setAllowLocalPluginDecl } from './plugins/pluginDeclGuidance.ts'
import { readForegroundGrant } from './verifyBoot/instanceGrant.ts'
import { planLifecycle, parentAlive, createLifecycleTicker } from './verifyBoot/instanceLifecycle.ts'
import { registerInstance, unregisterInstance } from './verifyBoot/instanceRegistry.ts'
import { initFocusGuard, applyFocusGuardMarker } from './focusGuardRuntime'
import { attachStartupIntro, dismissStartupIntro } from './startupIntro/startupIntro.ts'
import { registerSnapshotHandlers } from './fileAccess/snapshot'
import { registerUpdaterHandlers, schedule as scheduleUpdateCheck } from './update/updater'
import { registerTelemetry } from './diagnostics/telemetry'
import { registerGitHandlers } from './git/git'
import { registerSessionHandlers } from './chatHistory/session'
import { registerExecutionPlanCardHandlers } from './executionPlan/executionPlanCardIpc.ts'
import { registerCanvasHandlers, registerMediaScheme } from './canvas/canvas'
import { registerViewerDepsHandlers } from './web/viewerDeps.ts'
import {confirmAppQuit} from './runtime/quitBoundary.ts'
import { installVectorGuest, registerVectorHandlers, vectorAttach, vectorDidAttach, requestVectorOwnerClose, requestAllVectorClose } from './vector/ipc.ts'
import { registerViewerScheme, registerViewerProtocol } from './web/viewerProtocol.ts'
import { guardViewerGuest } from './web/viewerGuest.ts'
import { VIEWER_PARTITION } from '../shared/filePreview.ts'
import { registerAgentHandlers } from './externalCli/agent'
import { applyLoginShellPath, getBundledCliPaths, setBundledCliPaths } from './probeEnv'
import { resolveBundledCodexDirs } from './externalCli/codexBundle'
import { ensureWorkingCodex } from './externalCli/codexFallback'
import { systemVersion } from './cliUpdates/packages'
import { checkContracts, registerCliContractHandlers } from './externalCli/cliContractRun'
import { registerStatuslineHandlers } from './agentInject/statuslineRuntime'
import { registerQuotaHandlers } from './quotaStore'
import { registerSttHandlers, dropVoicePreviewWorker } from './voice/stt'
import { registerDesktop, desktopPrefChanged } from './desktop/service'
import { registerDesignHandlers } from './design'
import { registerMcpBridge, invokeRenderer } from './mcpBridge'
import { registerPluginHandlers } from './plugins/plugins'
import { registerPluginMarketHandlers } from './plugins/pluginMarket.ts'
import { registerPluginHostHandlers, registerPluginScheme } from './plugins/pluginHost.ts'
import { onPluginChanged } from './plugins/pluginChangeHub.ts'
import { registerDiagHandlers, diag } from './diagnostics/diagLog.ts'
import { initCrashReports, registerCrashHandlers } from './diagnostics/crashReportsHost.ts'
import { registerDictClipScheme, registerDictClipHandlers } from './dictClips'
import { registerConversationAssets } from './chatHistory/conversationAssetsIpc'
import { registerAgentHistory, registerTeamFindings, registerTeamRoster } from './chatHistory/agentHistory'
import { archiveWriter } from './chatHistory/agentHistoryRole.ts'
import { registerSummaryDistill } from './agentChat/summaryDistillIpc'
import { registerTeamWorktree } from './teamWorktreeOps'
import { freezeDispatch, registerDispatch } from './agentChat/dispatchPane'
import { registerCollabBoardHandlers } from './git/collabBoard'
import { registerMergeHandlers } from './git/mergeTools'
import { registerWorktreeReclaim } from './git/worktreeReclaimIpc.ts'
import { registerSkillHandlers, hasCli } from './agentInject/agentSkill'
import { registerHookHandlers } from './agentInject/agentHook'
import { registerRoleHandlers } from './roles/roles'
import { registerWikiHandlers } from './wiki'
import { registerAssistantHandlers } from './assistant/ipc.ts'
import { legacyRecallPass } from './assistant/service.ts'
import { ASSISTANT_FILE_PARTITION, BROWSER_PARTITION } from '../shared/localPageUrl.ts'
import { registerSkillLibraryHandlers } from './skillLibrary'
import { registerSkillUsageHandlers, flushSkillUsage } from './skillLibrary/usageRuntime'
import { registerDictHandlers } from './dict'
import { registerRulesHandlers, purgeLegacyDsh, refreshInstalledRules } from './agentInject/agentRules'
import { registerAgentInstallHandlers } from './agentInject/agentInstall'
import { registerCliUpdateHandlers } from './cliUpdates'
import { registerBizoneScheme, registerBizoneHandlers } from './bizone/bizone'
import { registerSecretHandlers } from './secrets/secrets'
import { registerSpendAuthHandlers } from './secrets/spendAuthIpc'
import { registerIslandHandlers, installIslandDrop, nudgeIsland, isIslandWindow, destroyIsland, mainWindow } from './island/island'
import { createDropWiring } from './island/islandDropWiring'
import { installIpcProfiler, flushIpcProfile } from './ipcProfiler.ts'
import { registerOmpSetupHandlers } from './agentChat/omp/setup.ts'
import { registerCodeGraphHandlers } from './codeIntel/codeGraph.ts'
import { initI18n, onLangChanged, t, langArg, currentLang } from './i18n.ts'
import { commitPrivilegedSchemes } from './privilegedSchemes'
import {
  registerAgentChatHandlers,
  killAllAgentChatSessions,
  endAcpLoginsForWindow,
  disposeAcpChecks,
  killAgentChatSessionsForWebContents, anyAgentSessionBusy, promptSessionView } from './agentChat/session.ts'

// 不再全局关闭 Chromium 后台节流：网页节点应遵守默认后台预算。
// 主工作台单独保留事件/解析调度，终端输出不再依赖 rAF；装饰层由可见性暂停。

// 崩溃 / 错误报告：本机记录、下次启动由用户确认后再发（无新出站端点，见 crashReports.ts 文件头）。要尽早调用。
initCrashReports()

// 主进程兜底:任一未捕获异常/拒绝都不让 Node 默认 process.exit(1) 打掉整个 app(全窗口瞬灭)。
// 只记录、不退出——白屏根因之一就是这里缺兜底,一个 EPIPE/EIO 就能整死主进程。
process.on('uncaughtException', (err) => {
  console.error('[main:uncaughtException]', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[main:unhandledRejection]', reason)
})

let pendingWebviewPopups = 0
// 助理文件的 HTML 预览（v2 D17A；分区名 ASSISTANT_FILE_PARTITION 定义在 shared/localPageUrl.ts，AssistantFiles.tsx 也引用它）：权限按默认档全拒；
// 挂载换成 eas-page://a-files/…、自己的协议处理器 ＋ 网络闸 ＋ 死代理（localPageSession.installAssistantPreview，任务 8），
// 页面不许跳走、不许开窗、WebRTC 只走代理（web-contents-created）
// 非默认 session 一律默认拒绝网页权限（webPermissions.ts）。在 web-contents-created 里按 session 装，
// 而不是只装那两个已知 partition：被攻破的渲染层可以给 <webview> 随便起个新 partition，
// 那个新 session 没人装 handler 就是全放行。默认 session 归主窗口那套 handler（createWindow），不碰。
function permissionProfileOf(sess: Electron.Session): PermissionProfile {
  if (sess === session.fromPartition(BROWSER_PARTITION)) return 'browser'
  if (isLocalPageSession(sess)) return 'local'
  return 'none'
}
app.on('web-contents-created', (_e, contents) => {
  if (contents.session !== session.defaultSession) hardenSessionPermissions(contents.session, permissionProfileOf(contents.session))
  // S2（2026-09-14 评审）：宿主 webContents 上强制加固每一个将要挂上的 <webview>：
  // 剥 preload、关 nodeIntegration、开 contextIsolation。渲染层设了也不算数。
  // 本机网页（任务 6）：`file:` 的 webview 在这里换成 eas-page:// ＋ 离线会话（localPageSession.ts），渲染层给的分区不算数
  contents.on('will-attach-webview', (_ev, webPreferences, params) => {
    hardenWebviewPreferences(webPreferences as unknown as Record<string, unknown>)
    const vector = vectorAttach(contents.id, webPreferences, params as unknown as Record<string, string>)
    if (vector === false) _ev.preventDefault()
    if (vector === null) localPageAttach(webPreferences as unknown as Record<string, unknown>, params as unknown as Record<string, string>)
  })
  contents.on('did-attach-webview', (_ev, guest) => vectorDidAttach(contents, guest))
  if (contents.getType() === 'webview' && installVectorGuest(contents)) return
  const external = (url: string): void => { if (/^https?:$/.test((() => { try { return new URL(url).protocol } catch { return '' } })())) void shell.openExternal(url) }
  if (contents.getType() === 'window') {
    if (pendingWebviewPopups > 0) {
      pendingWebviewPopups--
      // webview 开出来的受控弹窗（OAuth / 新标签）：webPreferences 已在下面 override 成无 preload + 沙箱。
      // **不装主窗口那套 external** —— 让它自己导航（OAuth 要跳 accounts.google.com 等），
      // 否则 will-navigate 会把登录跳转踢到系统浏览器、弹窗停在 about:blank。
      // 弹窗内部若再 window.open（罕见），才交给系统浏览器。
      contents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
      return
    }
    // 2026-09-14 审查：带 preload 的窗口只许应用内导航。拖进来的链接 / window.open 一律交给系统浏览器，
    // 否则远程页面在主窗口里跑起来就拿到了 window.api 和全部 IPC。
    const env = { devUrl: devRendererUrl(process.env, app.isPackaged), rendererDir: path.join(__dirname, '../renderer') }
    contents.on('will-navigate', (event, url) => { if (!isAppNavigation(url, env)) { event.preventDefault(); external(url) } })
    contents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
    return
  }
  if (contents.getType() !== 'webview') return
  // 助理文件预览：页面自己发起的跳转（链接 / location / 表单）一律不准，也不准开窗；联网另由 session 的 onBeforeRequest ＋ 死代理拦，
  // WebRTC 只走代理（= 走不通，和本机网页 guest 同一句）
  if (contents.session === session.fromPartition(ASSISTANT_FILE_PARTITION)) {
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    contents.on('will-navigate', event => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    return
  }
  // 文件预览查看器（easview，viewerProtocol.ts / viewerGuest.ts）：住自己的内存分区，会话（死代理、网络闸、拒权限 / 下载、协议）在
  // registerViewerProtocol 里装好了。guest：WebRTC 只走（连不上的）代理、页面自己发起的跳转只放行原地重进同一页、不许开窗。
  // **必须在下面通用分支之前 return**：通用分支的 blockLocalFiles 会占掉这个会话唯一的 onBeforeRequest（viewerSandboxWiring.test.ts 钉着）
  if (contents.session === session.fromPartition(VIEWER_PARTITION)) {
    guardViewerGuest(contents)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    return
  }
  // Internal routes only open UI. No website can silently create a bookmark or publish.
  const routeFavorites = (url: string): boolean => {
    if (!url.startsWith('eas-favorites:')) return false
    const host = contents.hostWebContents
    if (host && !host.isDestroyed()) host.send('browser:route', { guestId: contents.id, url })
    return true
  }
  // 本机网页：只许同根跳转、不许开窗、WebRTC 只走（连不上的）代理；放行依据是挂载时登记的根，不是 getURL()
  if (isLocalPageSession(contents.session)) {
    installLocalPageGuest(contents, routeFavorites)
    return
  }
  // 普通网页会话（persist:browser 已在 ready 时装过；渲染层随便起的分区在这里补）不许加载 file: / eas-page:
  if (contents.session !== session.defaultSession) blockLocalFiles(contents.session)
  // 网页节点（persist:browser）：认出 Google 登录页 / 拦截页 → 提示用系统浏览器登录；它开的小窗走到拦截页就关（localPageSession.ts）
  if (contents.session === session.fromPartition(BROWSER_PARTITION)) {
    installBrowserGuest(contents)
    contents.on('did-create-window', (win) => watchGooglePopup(contents, win))
  }
  // 网页会话里要去 file:（拖进来的本机文件）：不在网页会话里开，提示「想打开」，点了在本节点重建成本机网页（任务 7）。
  // 注意 Electron 默认 navigateOnDragDrop=false：今天拖文件进网页节点根本不导航，这条是「哪天打开了」时的闸（真机没验到，见 03b）
  contents.on('will-navigate', (event, url) => { if (routeFavorites(url)) event.preventDefault(); else if (browserFileNav(contents, url)) event.preventDefault() })
  contents.setWindowOpenHandler(({ url }) => {
    if (webviewOpenAction(url) === 'favorites') { routeFavorites(url); return { action: 'deny' } }
    // OAuth / 新标签：开成受控子窗口（无 preload/api、沙箱、共享会话）。父页面不动。
    pendingWebviewPopups++
    return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: popupWebPreferences(BROWSER_PARTITION) as Electron.WebPreferences } }
  })
})

// GPU/工具进程崩溃 → 若拖垮了某个窗口渲染,重载该窗口(节流防崩溃循环)
app.on('child-process-gone', (_e, details) => {
  console.error('[main:child-process-gone]', details.type, details.reason)
  if (details.type === 'GPU' && details.reason !== 'clean-exit') {
    for (const w of BrowserWindow.getAllWindows()) reloadWindowThrottled(w)
  }
})

// 渲染/GPU 崩溃自动重载的节流:同一窗口 3s 内不重复 reload,避免「崩溃—重载—再崩」死循环
const lastReloadAt = new WeakMap<BrowserWindow, number>()
function reloadWindowThrottled(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  const now = Date.now()
  if (now - (lastReloadAt.get(win) ?? 0) < 3000) return
  lastReloadAt.set(win, now)
  win.reload()
}

registerBizoneScheme()
// 插件面板的私有协议（eas-plugin://）。同样必须在 ready 之前注册
registerPluginScheme()
// 词典动效短片的私有协议。**和 bizone 一样必须在 ready 之前注册**
registerDictClipScheme()
registerMediaScheme()
// 文件预览的查看器协议 easview://（viewerProtocol.ts）：PDF / 3D 查看器页、主文件与伴随资源、查看器包（旧 3D 查看器的协议已随它删掉）
registerViewerScheme()
registerFavoritePreviewScheme()
// 本机网页 eas-page://（任务 6，localPageSession.ts）
registerLocalPageScheme()
// 上面几个只是登记；Electron 只认最后一次 registerSchemesAsPrivileged，必须合成一次注册（见 privilegedSchemes.ts）
commitPrivilegedSchemes((schemes) => protocol.registerSchemesAsPrivileged(schemes))

function createWindow(options?:{hidden:boolean;onCreated:(win:BrowserWindow)=>void}): BrowserWindow {
  const isMac = process.platform === 'darwin'
  // 验收 / 冒烟实例：不抢用户的前台（见 verifyQuiet.ts）。窗口先不显示，加载好后 showInactive()
  const quiet = quietState()
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 520,
    title: PRODUCT_NAME,
    show: !options?.hidden && !quiet,
    // **非活动窗口的第一次点击直接传给内容。** macOS 默认要「先点一下激活、
    // 再点一下才算数」—— 从灵动岛跳回来时正好撞上：窗口刚被 focus，
    // 你伸手去点画布上的模块，那一下被系统吃掉当成激活用了，表现成「模块点不动」。
    // 对一个工作台来说，看见什么就该能点什么，不该有这道空转。
    acceptFirstMouse: true,
    // mac：隐藏式标题栏 + vibrancy 透出桌面模糊；Windows/Linux：系统标题栏 + 不透明深色底
    // （vibrancy/hiddenInset/红绿灯定位是 macOS 专属，在其他平台会导致背景异常或缺少窗口按钮）
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 13 },
          backgroundColor: '#00000000',
          vibrancy: 'under-window' as const,
          visualEffectState: 'active' as const
        }
      : {
          backgroundColor: '#111111'
        }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      // 显式写死三项安全默认值（2026-10-11）：Electron 42 的默认本来就是这样，但「靠默认」
      // 一升级或一行 spread 就可能变；windowSecurity.test.ts 钉着。preload 只用 electron 的
      // contextBridge / ipcRenderer / webUtils 与 process.argv/env/platform，沙箱下都可用（真机验过）。
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 只对主工作台保留调度：xterm异步解析/IPC状态接收不停；不恢复全局禁节流。
      // 视觉动画由 useBackgroundVisuals 暂停，终端后台写入由数据事件驱动。
      backgroundThrottling: false,
      // 画布「迷你浏览器」节点用 <webview>（唯一能跟随画布 CSS transform 缩放的真 Chromium 内核）
      webviewTag: true,
      // 版本号走 additionalArguments 而不是 IPC：这样 preload 能**同步**拿到，
      // 界面右下角那个水印首帧就是对的。走 IPC 的话会先渲染成空再补上，
      // 而这个水印存在的意义恰恰是「一眼确认自己开的是哪个包」——闪一下就削弱了它。
      additionalArguments: [
        `--eas-version=${app.getVersion()}`,
        `--eas-packaged=${app.isPackaged ? '1' : '0'}`,
        langArg(),
        ...(options?.hidden?['--eas-recovery=1']:[])
      ]
    }
  })

  options?.onCreated(win)
  // 启动开场（独立进程的一层，播完就拆）。要在加载页面之前盖上，首帧才不会先闪一下空窗口
  if (!options?.hidden) attachStartupIntro(win)
  // 页面刷新/导航时回收该窗口名下所有 PTY，避免泄漏。
  // 注意：closed 触发时 win.webContents 已销毁，必须提前取 id
  const wcId = win.webContents.id
  // agent 会话跟 PTY 挂在同样这两个钩子上（2026-08-17 全分支最终评审 I6）：
  // 页面被换掉之后，新页面对旧 sessionId 一无所知，旧的 claude/codex 子进程会无人看管
  // 地继续跑（emitEvent 因 wc.isDestroyed() 静默丢弃，再没有代码会调 stop），而 15 分钟
  // 空闲回收对"还在吐 stdout 的长任务"根本不触发——那是真在花 token。
  // 这个 app 自带崩溃自愈（下面的 render-process-gone → reloadWindowThrottled），
  // 所以"窗口还在、页面被换掉"不是罕见路径。
  win.webContents.on('did-navigate', () => {
    killPtysForWebContents(wcId)
    killAgentChatSessionsForWebContents(wcId)
    endAcpLoginsForWindow(wcId, false)
  })
  win.on('closed', () => {
    killPtysForWebContents(wcId)
    killAgentChatSessionsForWebContents(wcId)
    // 这个窗口发起的 agent 登录；放在终端之后（登录终端已经在关了，不再补一次信号）。没有别的窗口了就不再检测
    endAcpLoginsForWindow(wcId, mainWindow() === null)
    // 灵动岛是主窗口状态的投影，主窗口没了就没有可投的东西。
    // 更要紧的是：留着它，window-all-closed 永远不会触发，app 退不掉，
    // 屏幕顶上只剩一条连不上任何东西的幽灵胶囊。
    destroyIsland()
  })

  // 渲染进程崩溃/被杀(OOM 等)→ 自动重载,避免永久白屏(白屏根因之一:崩了没恢复机制)。
  // clean-exit(正常导航/关闭)不处理;节流防崩溃循环。画布存档已持久化,重载能还原布局。
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[render-process-gone]', details.reason)
    if (details.reason !== 'clean-exit') reloadWindowThrottled(win)
  })
  // 页面卡死无响应 → 记录(暂不强制处理,交给用户或后续等待 responsive)
  win.on('unresponsive', () => console.error('[window:unresponsive]'))

  // 放行渲染进程的麦克风/媒体请求(语音输入用 getUserMedia)、以及全屏请求(画布视频节点
  // 原生 <video controls> 的全屏按钮)。Electron 默认拦截 getUserMedia,不设 handler 则采麦
  // 直接失败;'fullscreen' 同样是这个 handler 管的权限类型之一(见 electron.d.ts
  // setPermissionRequestHandler 的 permission 联合类型)——当初只想放行 media,
  // 结果 cb(permission === 'media') 把 fullscreen 一并拒了:按钮点击触发的
  // requestFullscreen() 请求被拒绝后 Promise 既不 resolve 也不 reject,表现成「点了没反应」,
  // 且没有任何 console 报错。web 节点浏览器用 persist:browser 独立 session,不受此影响。
  // 放行名单在 web/webPermissions.ts 的 main 档（还放写剪贴板：渲染层的「复制」按钮用 navigator.clipboard.writeText，
  // Electron 42 起它也走这个 handler，2026-12-22 之前被拒、按钮却显示「已复制」）。
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permissionAllowed('main', permission))
  })


  // 退出/关窗口前：若仍有终端在运行命令，弹窗确认，避免误杀进程。
  // 覆盖红绿灯关闭按钮与 ⌘Q（before-quit 会触发窗口的 close）
  let allowClose = false
  win.on('close', (e) => {
    if (allowClose || quitting) return
    e.preventDefault()
    void anyPtyBusy().then(async busy => {
      if (busy) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('dialogs.cancel'), t('dialogs.quit.stillQuit')],
          defaultId: 0,
          cancelId: 0,
          message: t('dialogs.quit.message'),
          detail: t('dialogs.quit.detail')
        })
        if (response !== 1) return
      }
      // 还有已启用的定时任务：关窗 = 退出，提醒一次。⌘Q / 更新重启走的是 quitting 分支（用户已明确要退出），不再问
      if (!quitting && !(await confirmScheduleClose(win))) return
      // Native save/discard releases the guest, so it must be the LAST cancellable gate.
      if(!await requestVectorOwnerClose(win.webContents))return
      allowClose = true
      win.close()
    })
  })

  // 灵动岛的出现条件是「主窗口不在前台」。这四个事件覆盖了所有离开/回来的路径：
  // 切到别的 app（blur/focus）、最小化到 Dock、⌘H 隐藏后再点 Dock 图标（hide/show 走 focus）。
  win.on('blur', nudgeIsland)
  win.on('focus', nudgeIsland)
  win.on('minimize', nudgeIsland)
  win.on('restore', nudgeIsland)
  win.on('show', nudgeIsland)
  win.on('hide', nudgeIsland)

  // 全屏时 macOS 把红绿灯收起来了，而标题栏左边一直给它们留着 90px ——
  // 那块就成了一条谁也用不上的死白，顶栏也「不通天」。渲染层得知道自己在不在全屏
  // 才能把那块收掉，所以这里把状态推过去。
  // did-finish-load 也推一次：重载后渲染层是新的，光靠 enter/leave 事件它拿不到当前值。
  const pushFullscreen = (): void => {
    if (!win.isDestroyed()) win.webContents.send('win:fullscreen', win.isFullScreen())
  }
  win.on('enter-full-screen', pushFullscreen)
  win.on('leave-full-screen', pushFullscreen)
  win.webContents.on('did-finish-load', pushFullscreen)
  // 窗口被「缩放」到铺满屏幕（macOS 绿灯 / 双击标题栏）的状态也推过去：
  // 顶栏是 `-webkit-app-region: drag`，macOS 把它当系统标题栏——双击会走系统的缩放动作，
  // 原生层处理、渲染层收不到 dblclick、Electron 也没有关掉它的开关（实测 setMaximizable(false) / AppleActionOnDoubleClick 都拦不住）。
  // 唯一拦得住的办法是别让它是拖动区：缩放铺满时顶栏改成 no-drag（见 base.css `[data-zoomed]`），双击就不会把窗口「收起」回小窗口。
  const pushZoomed = (): void => {
    if (!win.isDestroyed()) win.webContents.send('win:zoomed', win.isMaximized())
  }
  win.on('maximize', pushZoomed)
  win.on('unmaximize', pushZoomed)
  win.webContents.on('did-finish-load', pushZoomed)

  // 开发服务器地址只在没打包时认（navigationGuard.ts 的 devRendererUrl），正式包一律加载包里的页面
  const devUrl = devRendererUrl(process.env, app.isPackaged)
  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  // 安静模式：加载好了显示但不激活 app（show() 会把前台从用户正在用的软件抢走）
  if (quiet && !options?.hidden) win.once('ready-to-show', () => win.showInactive())
  // 窗口标题（调度中心、窗口菜单、读屏）固定是产品名。页面自己的 <title> 故意还是 Eas-Term：
  // 三百多个验收脚本按 CDP 的页面标题找主窗口，那是内部把手不是显示名（2026-11-30 改名 TAVO，见 shared/brand.ts）。
  // 不拦的话页面加载完 Electron 会用 <title> 把窗口标题改回 Eas-Term。
  win.on('page-title-updated', (e) => e.preventDefault())
  return win
}

/** 官网页面地址：英文界面开 /en/ 下的同名页 */
const siteUrl = (page: string): string => `https://eas.biily.top/${currentLang() === 'en' ? 'en/' : ''}${page}`

/** 首启选择确认之后才做的事（首启 C 期任务 6；设计稿 4.1「挪到确认之后」）：已经有版本号的（老用户 / 验收实例）当场调；
 *  没有的等 `applyFirstRunChoices` 那一下。每个 fn 至多调一次 —— 版本升高重弹再确认一次不会重排定时器 */
function whenFirstRunChosen(fn: () => void): void {
  if (firstRunChosen(getPrefs())) { fn(); return }
  let done = false
  onFirstRunChosen(() => {
    if (done) return
    done = true
    fn()
  })
}

/** 首启层（选择页 / 装 AI 页）开着没有：系统菜单的「设置…」据此置灰。
 *  初值按偏好猜（没选过 = 选择页会弹）；之后**只听渲染层报的** `app:firstRunOpen`（它的 store 里的 firstRunOpen 才是事实，这里只是镜像） */
let menuFirstRunOpen: boolean | null = null

function buildMenu(): void {
  // 模板与「哪些项、什么时候灰」在 appMenu.ts（纯函数，有单测）
  if (menuFirstRunOpen === null) menuFirstRunOpen = shouldShowFirstRunChoice(getPrefs())
  // 「关于」面板默认用 app.name（内部名 Eas-Term）；Mac 读包里的名字所以看不出来，Windows 上会显示旧名
  app.setAboutPanelOptions({ applicationName: PRODUCT_NAME })
  const template = appMenuTemplate({
    // 显示名用 PRODUCT_NAME：app.name 是内部名 Eas-Term。Mac 顶层菜单读包里的名字看不出来，Windows 窗口菜单栏第一项会直接显示它
    appName: PRODUCT_NAME,
    t,
    firstRunOpen: menuFirstRunOpen,
    // 命令发给主窗口（island.ts 的 mainWindow，不认错成灵动岛 / 恢复中的候选窗口）；没有主窗口就什么都不做
    onCommand: (c: MenuCommand) => {
      const w = mainWindow()
      if (w && !w.webContents.isDestroyed()) w.webContents.send('app:menuCommand', c)
    },
    openManual: () => void shell.openExternal(siteUrl('manual.html')),
    openChangelog: () => void shell.openExternal(siteUrl('changelog.html'))
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function registerAppMenuHandlers(): void {
  // 渲染层报首启层开合；只认主窗口发的，变了才重建菜单
  guardedOn('app:firstRunOpen', (e, open: unknown) => {
    if (typeof open !== 'boolean' || e.sender !== mainWindow()?.webContents) return
    if (open) dismissStartupIntro()
    if (open === menuFirstRunOpen) return
    menuFirstRunOpen = open
    buildMenu()
  })
  // 主窗口整页重新加载（视图 › 重新加载 / 渲染层崩了重载）：镜像退回按偏好猜的初值。
  // 渲染层挂载时不报（见 renderer firstRunMenuSync.ts），不退回的话重载前开着装 AI 页、重载后不再弹，菜单会灰到重启。
  // 用 did-navigate（只在主框架跨文档导航**提交**之后发）而不是 did-start-navigation：被 will-navigate 拦下的导航
  // 也会先发 start，那时页面没换、首启层还开着，退回初值会把置灰错解开（2026-11-27 终审）
  app.on('web-contents-created', (_e, wc) => {
    wc.on('did-navigate', () => {
      if (wc !== mainWindow()?.webContents) return
      const guess = shouldShowFirstRunChoice(getPrefs())
      if (guess === menuFirstRunOpen) return
      menuFirstRunOpen = guess
      buildMenu()
    })
  })
}

// 验收 / 试用实例的静默判定只算一次（见 verifyQuiet.ts）：EAS_VERIFY / EAS_SMOKE / EAS_QUIET，或被调试端口驱动，且没打包。
// 前台要用户提出——EAS_VERIFY_FOREGROUND=1 还得有 instanceGrant 的有效授权。安静实例里所有 show() / focus() / app.focus 集中降级。
{
  const grantedUntil = readForegroundGrant()
  const quiet = isVerifyQuiet(process.env, app.isPackaged, { argv: process.argv, foregroundGrantedUntil: grantedUntil })
  setQuietState(quiet)
  if (quiet) downgradeForeground({ BrowserWindow, app })
  if (process.env.EAS_VERIFY_FOREGROUND === '1' && !app.isPackaged && !grantedUntil) console.log('[quiet] EAS_VERIFY_FOREGROUND=1 没有有效的前台授权，已忽略（要前台须用户先提出：node scripts/instances.mjs foreground on）')
  // 安静实例的灵动岛默认隐身（看不见、不接真鼠标），要在真屏幕上看 / 真鼠标点得 EAS_VERIFY_ISLAND_VISIBLE=1 + 前台授权（见 islandHidden）
  setIslandHiddenState(islandHidden(process.env, quiet, { foregroundGrantedUntil: grantedUntil }))
  if (quiet && process.env.EAS_VERIFY_ISLAND_VISIBLE === '1' && !grantedUntil) console.log('[quiet] EAS_VERIFY_ISLAND_VISIBLE=1 没有有效的前台授权，灵动岛照样隐身（要在真屏幕上看须用户先提出：node scripts/instances.mjs foreground on）')
  // 本地手装插件的声明要不要进提示词（2026-11-13，HOST-ASKS 第 3 条的开发期开关）：**正式包恒假**，
  // 未打包也要同时是被脚本 / agent 驱动的隔离实例才认。判定在 shared/pluginDeclLocal.ts。
  {
    const harness = isHarnessInstance(process.env, app.isPackaged, process.argv)
    const allow = allowLocalPluginDecl({ env: process.env, packaged: app.isPackaged, harness })
    setAllowLocalPluginDecl(allow)
    if (allow) console.log('[plugin-decl] 本地手装插件的 useWhen / cannotDo / guide / route 与指引索引这一轮也会注入提示词（只在隔离实例里；信任档仍是「本地手装」）')
  }
  // 验收 / 试用实例自己负责死（见 instanceLifecycle.ts）：父进程没了就退出 + 最长存活；登记到 ~/.eas-instances 供回收器核对。正式包与用户自己 npm run dev 不受影响。
  const plan = planLifecycle({ env: process.env, packaged: app.isPackaged, argv: process.argv, ppid: process.ppid, now: Date.now(), foregroundGranted: grantedUntil !== null })
  if (plan.enabled) {
    try { registerInstance({ pid: process.pid, ppid: process.ppid, purpose: plan.purpose!, userData: app.getPath('userData'), startedAt: Date.now(), expiresAt: plan.expiresAt!, appPath: app.getAppPath() }) } catch { /* 登记失败不影响运行 */ }
    app.on('will-quit', () => unregisterInstance(process.pid))
    const ticker = createLifecycleTicker({
      plan, now: Date.now, parentAlive, currentPpid: () => process.ppid,
      quit: (why) => {
        console.log('[instance] 自动退出：' + why)
        unregisterInstance(process.pid)
        app.quit()
        setTimeout(() => app.exit(0), 8000).unref() // before-quit 里有确认框之类拦住了：没人点，硬退（插件服务读到 stdin 关闭会自己退出）
      }
    })
    setInterval(ticker.tick, 3000).unref()
  }
}
// 单实例：两个实例会共用同一份 userData（canvas.json 尤其致命——后保存的直接覆盖
// 先保存的，画布互吞）。第二个实例直接退出，把已开的那个窗口唤到前台。
if (!app.requestSingleInstanceLock()) {
  // 改名 TAVO 后：占着锁的如果是旧的 Eas-Term（两个包内部名字相同、共用这把锁），先提示用户退出它，不然 TAVO 一闪就没
  warnIfLegacyHoldsLock()
  app.quit()
} else {
  app.on('second-instance', () => {
    // 不能随便挑一扇——灵动岛也是一个 BrowserWindow，但它 focusable:false，
    // 挑到它的话 restore()/focus() 全部落空，用户会觉得「叫了半天，应用没反应」。
    const win = mainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
      // 窗口 focus 不等于网页内容 focus —— 不补这句，用户从 Dock/命令行
      // 唤回来之后第一次点击只是在「把焦点收回页面」，看着像点不动
      win.webContents.focus()
    }
  })
}

app.whenReady().then(async () => {
  // 验收 / 冒烟实例不在 Dock 里冒图标、不弹跳（见 verifyQuiet.ts）
  if (process.platform === 'darwin' && quietState()) app.dock?.hide()
  // dev 下 dock 也显示项目图标（打包版的图标由 electron-builder 用 build/icon.icns 写进 .app）
  if (!app.isPackaged && process.platform === 'darwin') {
    const devIcon = path.join(app.getAppPath(), 'build', 'icon.png')
    try {
      if (fs.existsSync(devIcon)) app.dock?.setIcon(devIcon)
    } catch {
      /* 图标缺失不影响启动 */
    }
  }
  // **必须是这里的第一句。** 它替换的是 ipcMain.handle/on 本身，只包得到它之后
  // 注册的通道 —— 2026-09-01 之前它排在十几个 registerXxxHandlers() 后面，于是
  // mcp / plugins / secrets / skill / agentInstall / hook / roles / wiki /
  // skillLibrary / dict / rules 那一整批的耗时**根本不进 ipc-slow.log**，
  // 而排查卡顿的人会把「日志里没有」读成「它们不慢」。
  //
  // 图纸当时建议挪到 registerMcpBridge() 之**后**；放在**之前**更好，MCP 自己的
  // 通道也一并计时，而它唯一的约束（内部要读 app.getPath('userData')，必须在
  // whenReady 内）照样满足 —— whenReady 之前全仓没有任何 ipcMain 注册，查过。
  // 开销是一次 Date.now()，只有慢调用才写文件。
  //
  // ⚠️ **新增的 registerXxxHandlers() 一律放在这行之后**，不然那组 IPC 又会漏掉。
  installIpcProfiler()
  // 首启确认之前的主进程闸（C 期任务 6，firstRunAdmission.ts）：没有合法版本号时起会话 / 起终端 / 装插件 / 登记项目一律拒。
  // 每次调用现读偏好（确认那一下之后立刻放行）；**要在任何会起东西的 handler 登记之前**注入
  // 修订 1：只读查询（cliAuth:check 等，FIRST_RUN_QUIET）确认前回「还没查」的替身、不调 handler —— 所以把调用参数一起交给判定
  setIpcAdmission((channel, args) => beforeFirstRun(channel, args, getPrefs()))
  // 家目录下产品文件夹（~/Eas-Term 还是 ~/TAVO）的选择记在 userData/product-home.json：新用户降级到 0.4.149 再升回来，
  // 不再永久切到旧版建出来的 ~/Eas-Term（productHome.ts 文件头，数据兼容「下一版 1」）。纯配置，不读盘；用到时才取 userData
  configureProductHomePin(createProductHomePin(() => path.join(app.getPath('userData'), 'product-home.json')))

  // 问登录 shell 要一次真实的 $PATH，合进 PROBE_ENV。**不 await** —— 它要跑一个
  // 交互式 shell（读 .zshrc，p10k 之类的能拖到几百毫秒），拦在启动路上不值得。
  // 在它回来之前探测用的是写死候选目录，本来就够覆盖绝大多数装法；
  // 它兜的是「装在 volta / asdf / 自定义前缀」这类猜不到的位置。
  // 2026-09-01：claude 迁到 ~/.local/bin 后一直被判「未安装」，就是没有这一步。
  const loginPathSettled = isIslandLab(app.getName()) || rolePreviewIdentity(app.getName(),app.isPackaged) ? Promise.resolve(false) : applyLoginShellPath()
  // 渲染层（首启引导）等它回来再查一次三家（设计稿 4.1：登录 shell 的 PATH 晚于 1.5 秒合并进来，会把人误判进「连 AI」）。只读
  guardedHandle('app:loginPathSettled', () => loginPathSettled)
  // 随包的 Codex：排在 PATH 最后，用户自己装的 / 托管更新的版本一律优先。登录仍由用户自己走官方流程。
  setBundledCliPaths(resolveBundledCodexDirs({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }, (p) => fs.existsSync(p)))
  // 用户自己装的 Codex 跑不起来时，这一次启动改用随包的（等登录 shell 的 PATH 并进来之后再探，否则会误判）。
  // 它会起 `codex --version`：新装等首启确认之后再探（C 期任务 6；确认前起不了 Codex 会话，晚探没有损失）
  void loginPathSettled
    .then(() => new Promise<void>((resolve) => whenFirstRunChosen(resolve)))
    .then(() => ensureWorkingCodex({
      bundled: getBundledCliPaths(),
      probe: () => systemVersion('codex'),
      promote: () => setBundledCliPaths(getBundledCliPaths(), true),
      demote: () => setBundledCliPaths(getBundledCliPaths(), false)
    }))
    .then((r) => { if (r === 'promoted') console.warn('[codex] 用户安装的 Codex 无法运行，本次启动改用随包版本') })
    .catch(() => {})

  registerMcpBridge() // 先起 MCP 桥：PTY spawn 时要注入它的 port/token
  registerPluginHandlers()
  registerPluginMarketHandlers() // 插件市场：拉目录 + 两段式安装（确认权限后落盘）+ 卸载，只碰 ~/.eas/plugins
  // 插件面板宿主：画布透传走 mcpBridge 的 invokeRenderer，在这里注入（pluginHost 不 import mcpBridge，避免成环）
  // 第二个参数：插件面板自动打开（pluginAutoOpen.ts）只发给主窗口；灵动岛等别的窗口没有这个监听
  registerPluginHostHandlers((tool, args, ctx) => invokeRenderer(tool, args, ctx), (req) => { const w = mainWindow(); if (w && !w.webContents.isDestroyed()) w.webContents.send('plugin:autoOpenPanel', req) })
  // 插件启用 / 停用 / 安装 / 卸载 / 更新（pluginChangeHub，P2 spec 7.8）→ 渲染层：徽标条 / 侧面板页签重拉清单。没有监听的窗口（灵动岛）收到也无副作用
  onPluginChanged((c) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('plugins:changed', c) })
  registerDiagHandlers(createJankWatch({ window: () => mainWindow(), log: (what) => diag('m', 'jank', what) }))
  registerCrashHandlers()
  // 清掉 0.4.27–0.4.30 装过的 DeepSeek Harness 残留（AGENTS.md 常驻区 + skill 目录）。
  // MCP 那一半在 mcpBridge 的 setupAgents 里。装过的人升级即清，不必去点卸载。
  purgeLegacyDsh()
  // 密钥柜也必须排在 registerPtyHandlers 之前 —— 同理，PTY spawn 时要从它取值注入。
  // 另外它内部会断言 app.isReady()：safeStorage 在 ready 之前会**静默**用错密钥桶
  // （不报错，只是换成全局共享的那把），所以这个调用绝不能提到 whenReady 外面。
  registerSecretHandlers()
  registerSpendAuthHandlers() // 付费确认卡的口令授权（卡片二期）
  registerAccountHandlers() // SPB 认证：令牌只在主进程；启动时只注册，不碰钥匙串
  registerSkillHandlers()
  registerAgentInstallHandlers()
  // CLI 托管更新：启动就 refreshVersions（claude / codex --version），新装等首启确认（C 期任务 6 真机抓到的漏口）
  registerCliUpdateHandlers({ whenFirstRunChosen })
  registerHookHandlers(hasCli)
  registerRoleHandlers()
  registerWikiHandlers()
  registerAssistantHandlers({ whenFirstRunChosen }) // 个人助理记忆页的 IPC（记忆库本身懒创建，这里只注册）；每天汇总的定时（会起简报 claude -p）等首启确认
  registerSkillLibraryHandlers()
  registerSkillUsageHandlers()
  registerDictHandlers()
  registerDictClipHandlers()
  registerRulesHandlers()
  // 规则文件随 app 版本更新，但分发到用户机器上那份不会自己跟上 —— syncRules 只由
  // 「扩展能力」面板的按钮触发。于是升级完 agent 读到的还是上一版规则，且毫无提示
  // （2026-08-19 撞过：generate.md 补了三条关键缺口，分发出去的仍是没有它们的旧版）。
  // **只更新已经装了的，不主动安装** —— 卸载过的人不该被装回来（同 MCP 的 opt-out）。
  refreshInstalledRules()
  registerPtyHandlers()
  registerProjectHandlers()
  registerBoardHandlers()
  registerSpaceHandlers()
  registerGanttHandlers()
  // 手机端：**默认关**，enabled=false 时连端口都不开（见 phone/index.ts 文件头）
  // CLI 的安装/登录状态。**不起任何进程**，只在被问到时才 spawn 一次查询
  registerCliAuthHandlers()
  registerAccountsHandlers()
  registerGpuInfo()
  // 安装单独注册：install.ts 反过来引 cliAuth/index 的 checkAuth（装完要核实），
  // 让 index 再引它就成环了
  registerCliInstallHandlers()
  registerPhoneHandlers()
  registerTodoHandlers()
  registerFsHandlers()
  registerPasteImageHandlers()
  // 对话附件（暂存区 / 凭证拒收 / 异步清扫）。在 installIpcProfiler() 之后（02 号图纸启动顺序）；
  // 不参与「MCP 桥 → 密钥柜 → PTY」那条硬依赖链
  registerAttachmentHandlers()
  // 上次留下的粘贴图，过 24 小时的在这里清掉（见 pasteImages.ts 里为什么不发送后就删）
  sweepPasteImages()
  registerPrefsHandlers()
  registerRulesSyncHandlers()
  // 主进程自己改了偏好（额度被拒扣住，F8）→ 整份推给所有窗口，渲染层 prefsLive 当场更新
  onPrefsPushed((p) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('prefs:changed', p)
  })
  registerStatusLedgerHandlers() // 状态账：重启后恢复没消掉的状态（在 installIpcProfiler 之后）
  registerBrowserFavorites()
  registerScheduleService() // 定时任务 P1：没有已启用任务时只是一个空转的定时器
  registerSnapshotHandlers()
  registerUpdaterHandlers()
  // 检查更新：启动 12 秒后查第一次，之后每 6 小时。用户关掉开关就完全不发请求。
  // 首启确认之前（C 期任务 6）：这一次只跑版本作废检查，首查与轮询都等确认那一下再排（从确认起算 12 秒）
  scheduleUpdateCheck({ firstCheck: firstRunChosen(getPrefs()) })
  if (!firstRunChosen(getPrefs())) whenFirstRunChosen(() => scheduleUpdateCheck({ firstCheck: true }))
  // 匿名使用统计（默认开，设置里可关）。采集边界写在 telemetry.ts 顶部，改之前先读
  registerTelemetry()
  registerGitHandlers()
  registerSessionHandlers()
  registerCanvasHandlers()
  registerViewerDepsHandlers()
  registerVectorHandlers()
  registerViewerProtocol() // 查看器沙盒分区（死代理 / 网络闸 / 拒权限与下载 / easview 处理器）+ viewer:openTicket / viewer:probe
  registerAgentHandlers()
  registerStatuslineHandlers()
  registerQuotaHandlers({ whenFirstRunChosen }) // omp 额度的定时读取（会起 omp usage）等首启确认
  registerSttHandlers()
  registerDesktop({ session: id => { const v = promptSessionView(id); return v && { cli: v.cli, owner: v.owner, role: v.role, origin: v.desktopOrigin } } })
  setOnDesktopPrefChanged(desktopPrefChanged)
  registerDesignHandlers()
  registerBizoneHandlers()
  installIslandDrop(createDropWiring)
  registerIslandHandlers()
  registerAgentChatHandlers({ spawnLoginPty: spawnDirectPty }) // ACP 登录终端的直连 PTY 在这里注入：session.ts 运行时引 pty.ts 会成环
  registerCloudExecutionHandlers()
  registerExecutionPlanCardHandlers()
  registerUsageHandlers()
  // 本机档位（2026-10-19）：在 installIpcProfiler 之后（进计时与闲置恢复闸）、资源监控之前（它的压力回调要喂给档位服务）
  registerPerfTierHandlers()
  // 网页节点离屏截图（档位 P2：休眠 / 重建时盖一张，不露空白），同样在 installIpcProfiler 之后
  registerWebSnapshotHandlers()
  // 本机网页提示条（任务 7）：「允许联网」/「打开」。网页开窗那条和网页节点的 window.open 同一套受控小窗（计数让 web-contents-created 认出它）
  registerLocalPageHandlers({
    openPopup: (url) => {
      pendingWebviewPopups++
      const w = new BrowserWindow({ width: 1000, height: 760, show: false, webPreferences: popupWebPreferences(BROWSER_PARTITION) as Electron.WebPreferences })
      w.once('ready-to-show', () => { if (!w.isDestroyed()) w.show() })
      void w.loadURL(url).catch(() => {})
    }
  })
  // 网页节点密码填充（阶段 D）：地址栏钥匙按钮，账号来自用户自己的 1Password（本机 IPC，TAVO 不连外网）
  registerPasswordFillHandlers()
  registerCanvasLodCaptureHandlers()
  registerRuntimeMonitor(loadProjects,createWindow)
  // 空闲看门狗：没会话在跑、没采麦，渲染进程却连续一分钟 >20% 时，自己抓 5 秒 profile 进 diagnostics/
  // （2026-09-14 那次空闲 25% 烧了 25 分钟、事后复现不出，只有当场抓才有函数名）。
  // 两个环境变量只给 verify-app 用：EAS_IDLE_WATCHDOG_INTERVAL_MS / EAS_IDLE_WATCHDOG_THRESHOLD
  installIdleWatchdog({
    window: () => mainWindow(),
    anySessionBusy: anyAgentSessionBusy,
    voiceActive: () => ownedSessions.hasKind('voice') || sharedServices.hasPrefix('voice-'),
    log: (what) => diag('m', 'idle-watchdog', what),
    intervalMs: Number(process.env.EAS_IDLE_WATCHDOG_INTERVAL_MS) || undefined,
    threshold: process.env.EAS_IDLE_WATCHDOG_THRESHOLD !== undefined ? Number(process.env.EAS_IDLE_WATCHDOG_THRESHOLD) : undefined
  })
  // omp 的引导 IPC。**放在 registerAgentChatHandlers 之后、installIpcProfiler 之后**
  // （02-分层架构的启动顺序）：它不参与「MCP 桥 → 密钥柜 → PTY」那条硬依赖链，
  // 只是又一组 handler；放在 profiler 之前的话这组 IPC 不进 ipc-slow.log，而且不报错。
  registerOmpSetupHandlers({ whenFirstRunChosen, firstRunChosen: () => firstRunChosen(getPrefs()) })
  registerCodeGraphHandlers()
  registerAgentHistory()
  registerConversationAssets()
  // 对话摘要的「提炼」（气泡上的小钮）：旁路的一次性 AI 调用，不经会话
  registerSummaryDistill()
  registerTeamFindings()
  registerTeamRoster()
  registerTeamWorktree()
  registerDispatch()
  registerCollabBoardHandlers()
  // 集成工程师的两个只读工具（预检冲突 / 依赖波及）。要读协同板与项目表，放在两者之后
  registerMergeHandlers()
  registerWorktreeReclaim() // 用完的工作副本自动清理（起来 10 分钟后第一轮）
  initI18n()
  registerAppMenuHandlers()
  buildMenu()
  // 语言切换后菜单要按新语言重建（macOS 菜单栏不会自己刷新文案）
  onLangChanged(buildMenu)
  // 已知的两个网页 partition 在任何页面加载前先装好默认拒绝的权限 handler
  // （web-contents-created 里还会按 session 补装，这里是双保险，不依赖事件先后）
  for (const p of [BROWSER_PARTITION, ASSISTANT_FILE_PARTITION]) { const s = session.fromPartition(p); hardenSessionPermissions(s, permissionProfileOf(s)) }
  // 助理文件预览分区的网络闸 / 协议处理器 / 死代理在下面 installLocalPages 里装（localPageSession.installAssistantPreview）
  // 网页节点对外是普通 Chrome：视频号助手等站会把带应用名 / Electron 标记的 UA 当「第三方 App」，登录成功后又踢回登录页
  // （原因与真机证据见 main/web/webUserAgent.ts）。只改浏览器节点的 partition；OAuth 弹窗共用这个 partition，一并生效。
  { const s = session.fromPartition(BROWSER_PARTITION); s.setUserAgent(stripAppTokens(s.getUserAgent(), app.getName())) }
  // 专注模式：失焦监听要在主窗口建出来之前装好（browser-window-created 才抓得到它）
  initFocusGuard()
  onFocusGuardPref(applyFocusGuardMarker)
  // 浏览器节点的会话不许加载 file: / eas-page:（本机文件只走本机网页会话）
  blockLocalFiles(session.fromPartition(BROWSER_PARTITION))
  // 本机网页的两个会话（权限 / 协议 / 网络闸 / 离线会话封死代理）。**唯一的 await，紧挨 createWindow 之前**：
  // 窗口一建出来就会挂上画布里的本机网页，会话没封好之前不许挂；上面的登记顺序（02 图纸）不动
  await installLocalPages()
  createWindow()
  // 老版本留在项目里的召回库（.eas/assistant-memory.sqlite）：窗口起来 15 秒后串行处理项目表里的根 ＋ 助理目录。
  // 全程 fs.promises / 异步 git，不挡启动和界面；ragMemoryFor 已处理过的跳过（legacyRecall.ts）
  setTimeout(() => { void legacyRecallPass(((): string[] => { try { return loadProjects().map((p) => p.path).filter((p): p is string => typeof p === 'string' && p.length > 0) } catch { return [] } })()).catch((e) => console.warn('[assistant] 旧版召回库后台处理失败（原样留着）：', e instanceof Error ? e.message : e)) }, 15_000)

  // 改名 TAVO 后接上旧安装：全局配置里指向旧包的状态栏 / 钩子路径、还留着的旧 Eas-Term.app（只在正式包里跑，见 renameMigrationRuntime.ts）
  whenFirstRunChosen(() => setTimeout(runRenameMigration, 6000))
  // 记忆向量模型不在启动时预热（约 150MB，不用记忆的人不该付）：第一次真用到记忆才起，见 memoryEmbed/host.ts

  registerCliContractHandlers()
  // CLI 契约自检：**延迟到窗口起来之后再跑**，它要 spawn 三次 --help，
  // 放进启动路径会白白拖慢冷启动，而它的结论晚几秒到没有任何损失。
  //
  // 「少人为监管」的落点就是这里：不要求用户定期做任何事，自检自己跑，
  // 而且**只有「上次好好的、这次不对了」才出声**（shouldWarn 的判据）——
  // 一直坏着的每次启动都弹，用户很快学会无视，那比不做还糟。
  // 新装等首启确认之后再排（C 期任务 6：三次 --help / --version 不许出现在确认之前），从确认起算 8 秒
  whenFirstRunChosen(() => setTimeout(() => {
    void checkContracts()
      .then((rs) => {
        for (const r of rs) {
          if (r.verdict.k === 'drift') {
            const tag = r.warn ? '⚠ 接口漂移' : '· 仍不匹配'
            console.warn(`[cliContract] ${tag} ${r.id}@${r.verdict.version}：缺 ${r.verdict.missing.join('、')}`)
          }
          // 写进去 ≠ 生效：落点没了说明这个 CLI 的目录约定变了，我们写的东西没人读。
          // **只报哪一类落点，不打印路径** —— 路径里有用户名与项目名，日志常被贴去排查。
          for (const p of r.paths) {
            if (!p.exists) console.warn(`[cliContract] ${r.id} 的${p.what}落点不存在`)
          }
        }
      })
      .catch((e) => console.error('[cliContract] 自检本身失败（不影响任何功能）', e))
  }, 8000))

  // 点 Dock 图标：灵动岛不算「还有窗口开着」——它开着的时候主窗口恰恰是关掉/藏起来的，
  // 不排除它的话点 Dock 图标什么都不会发生，等于 app 打不开了。
  app.on('activate', () => {
    const win=mainWindow()
    if(!win)createWindow()
    else if(!win.isVisible()){win.show();win.focus()}
  })
})

app.on('window-all-closed', () => {
  app.quit()
})


// 退出时清场：把所有终端连同它们底下跑的进程（claude / 构建 / dev server）一起收掉。
// 分两拍是为了给 CLI 存会话的机会：先 SIGTERM，300ms 后仍活着的一律 SIGKILL。
// 不这么做的话，app 退了那些进程还在，变成占着 CPU 和端口的孤儿。
// agent-chat 会话（session.ts 直接 spawn 的 claude/codex 进程，不经过 PTY）跟着同一个
// 两拍节奏一起收——同样是"进程管理"的题中之义，漏了这条，agent-chat 相关的 CLI 进程
// 会在 app 退出后变成孤儿。
let quitting = false
let quitPermissionPending = false
app.on('before-quit', (e) => {
  if (quitting) return
  e.preventDefault()
  if(quitPermissionPending)return
  quitPermissionPending=true
  void requestAllVectorClose().then(allowed=>{
  quitPermissionPending=false
  if(!allowed)return
  quitting = true
  flushSkillUsage() // 用量表防抖里还没落盘的先写下去（吞异常）
  freezeStatusLedger() // 必须最先：下面杀进程会让渲染层的在跑 / 待处理信号塌空
  freezeDispatch() // 同上：退出弄停的活不能记成「用户停下的」
  confirmAppQuit() // 原 before-quit 清理也必须等草稿确认，取消不得关闭 MCP/调度/插件。
  destroyIsland() // 先收掉灵动岛：它会拦住 window-all-closed，退出流程会卡在这儿
  killAllPtys() // 软的
  disposeAcpChecks() // 软的：新 agent 的检测与登录，之后不再起（放在终端之后：登录终端的那一遍信号上一行刚发过，这里认得出它已经在关、不再来一遍）
  killAllAgentChatSessions() // 软的
  setTimeout(() => {
    if (anyPtyAlive()) killAllPtys(true) // 硬的
    disposeAcpChecks(true) // 硬的：早先关掉、已经不在终端表里的登录终端只有这里还找得到
    killAllAgentChatSessions(true) // 硬的
    app.quit()
  }, 300)
  }).catch(()=>{quitPermissionPending=false})
})

app.on('will-quit', () => {
  dropVoicePreviewWorker() // 常驻的流式识别 worker 随应用退出
  archiveWriter.close() // 还在存档线程里的对话保存当场写完
  disposeAppEmbedder() // 记忆向量 worker 同理
  // 把 IPC 耗时的累计统计落一份 —— 单看慢调用会漏掉「每次 30ms 但被调一千次」那种
  flushIpcProfile()
  killAllPtys(true) // 兜底：任何路径走到这里都确保清干净
  disposeAcpChecks(true)
  killAllAgentChatSessions(true)
})
