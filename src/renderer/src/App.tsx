import { announceBoardShown } from './boardShown'
import { workbenchModalOpen } from './ui/workbenchModal'
import {CloudReceiptNavigation} from './features/agentChat/CloudReceiptNavigation'
import {ownedWarmMountReady,markOwnedColdHydrated} from './runtime/ownedWarmMount'
import {recoveryRegistry} from './runtime/rendererRecovery'
import {consumeRecoveryWorkspace,installWorkspaceRecovery} from './runtime/workspaceRecoveryAdapter'
import {createSaveBarrier} from './runtime/saveBarrier'
import { registerCanvasSaver } from './store/canvas/canvasSaver'
import { StartOptions } from './features/canvas/FrameStart'
import { useBackgroundVisuals } from './ui/motion/useBackgroundVisuals'
import { useEffect, useState } from 'react'
import { setAssistantTab } from './features/assistant/assistantUi'

import { bindPhoneProvider } from './features/phone/provider'
import { useStore } from './store'
import { t as tGlobal, useT } from './i18n.ts'
import { panelAllowedInView } from './store/rightPanel.ts'
import { RightPanelButtons } from './features/workspace/RightPanelButtons'
import { useTitlebarReserve } from './features/workspace/useTitlebarReserve.ts'
import { syncFirstRunMenu } from './features/workspace/firstRunMenuSync.ts'
import { AssistantPanel } from './features/assistant/AssistantPanel'
import { TaskPanel } from './features/teamspace/tasks/TaskPanel'
import { AssistantDango } from './features/assistant/AssistantDango'
import { isAssistantTab } from './features/assistant/assistantChat.ts'
import { watchLegacyTracked } from './features/assistant/legacyTrackedToast.ts'
import { confirmCanvasLeave, setViewModeConfirmed, switchSpaceConfirmed } from './features/plugins/panelBusyConfirm'
import { serializeCurrentCanvas } from './store/canvas/persist'
import { shortcutHit } from './shortcutHit'
import { Sidebar } from './features/workspace/Sidebar'
import { TabBar } from './features/workspace/TabBar'
import { QuotaBar, QuotaBarToggle } from './features/quota/QuotaBar'
import { TitlebarAlert } from './features/workspace/TitlebarAlert'
import { FootprintPanel } from './features/workspace/FootprintPanel'
import { SecretsPanel } from './features/workspace/SecretsPanel'
import { SettingsPanel } from './features/workspace/SettingsPanel'
import { AccountMenu } from './features/account/AccountMenu'
import { UpdateBadge } from './features/workspace/UpdateBadge'
import { SecretRequestHost } from './features/workspace/SecretRequestModal'
import { RevokedGate } from './features/workspace/RevokedGate'
import { JevJudgeHost } from './features/jev/JevJudgePopover'
import { TeamBatchHost } from './features/team/TeamBatchModal'
import { TeamBudgetWatcher } from './features/team/TeamBudgetWatcher'
import { MemberFloat } from './features/team/MemberFloat'
import { ProjectBoardHost } from './features/team/ProjectBoard'
import { closeProjectBoard } from './features/team/openProjectBoard'
import { TeamAutoTuckHost } from './features/team/AutoTuck'
import { CliSetupHost } from './features/agentChat/CliSetupPanel'
import { AgentOnboarding } from './features/workspace/AgentOnboarding'
import { GettingStarted } from './features/workspace/firstRun/GettingStarted'
import { CrashReportCard } from './features/workspace/CrashReportCard'
import { CliUpdateNotice } from './features/workspace/CliUpdateNotice'
import { ImproveAsk } from './features/improve/ImproveAsk'
import { VoiceModelNotice } from './features/voice/VoiceModelNotice'
import { DesktopNotice } from './features/desktop/DesktopNotice'
import { ModeSwitch } from './features/workspace/ModeSwitch'
import { ArchivePlanPanel } from './features/wiki/ArchivePlanPanel'
import { VectorSurfaceHost } from './features/vector/VectorSurfaceHost'
import { PaneLayer } from './features/workspace/PaneLayer'
import { CanvasStage } from './features/canvas/CanvasStage'
import { CanvasShapeLayer } from './features/canvas/CanvasShapeLayer'
import { TeamCardLayer } from './features/teamspace/cards/TeamCardLayer'
import { editTeamCard } from './features/teamspace/cards/composerStore'
import { BoardStage } from './features/board/BoardStage'
import { GanttStage } from './features/gantt/GanttStage'
import { GanttErrorBoundary } from './features/gantt/GanttErrorBoundary'
import { CanvasDrawer } from './features/canvas/CanvasDrawer'
import { CanvasWikiDrawer } from './features/canvas/CanvasWikiDrawer'
import { CanvasDictBubble } from './features/canvas/CanvasDictBubble'
import { useIslandFeed } from './features/status/useIslandFeed'
import { installIslandVoice } from './features/voice/islandVoice'
import { useNoticeSound, useFocusApprovalReminder } from './features/notify/useNoticeSound'
import { loadFocusMode, useFocusMode } from './features/status/focusMode'
import { useStatusLedger, restoreStatusLedger } from './features/status/useStatusLedger'
import { useRecentChatLog } from './features/status/recentStore.ts'
import { useEdgeGlow } from './ui/motion/useEdgeGlow'
import './ui/motion/glow.css'
import { BotEntryHost } from './features/projectBot/BotEntryHost'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { SpaceTitle } from './features/spaces/SpaceTitle'
import { StatusCapsule } from './features/spaces/StatusCapsule'
import { SpaceToast } from './features/spaces/SpaceToast'
import { SpacesManager } from './features/spaces/SpacesManager'
import { PairRequestHost } from './features/phone/PairRequestHost'
import { TeamSpaceHost } from './features/teamspace/TeamSpaceHost'
import { Tooltip } from './ui/Tooltip'
import { EditContextMenu } from './ui/EditContextMenu'
import { BuildStamp } from './ui/BuildStamp'
import { useAutoOpenPanels } from './features/plugins/autoOpenPanel'
import { useScheduleHost } from './features/schedule/useScheduleHost'
import { noteLaunch } from './features/agentChat/StarterChips'

export function App({ownedWarmRemount=false}: {ownedWarmRemount?:boolean} = {}): JSX.Element {
  const tr = useT()
  useAutoOpenPanels()
  useScheduleHost() // 定时任务：主进程到点发 fire，这里开后台对话去跑
  useBackgroundVisuals()
  // 灵动岛：把运行/待处理状态推给屏幕顶部那个独立窗口。
  // 放在 App 顶层而不是某个视图里——它跟分屏/画布哪个视图开着无关，两种模式都要报。
  useIslandFeed()
  useEffect(() => installIslandVoice(), []) // 灵动岛语音气泡的麦克风开在这边
  // 有任务完成 / 等审批时播提示音。和视图模式无关，分屏画布都响
  useNoticeSound()
  // 专注模式（状态面板底栏开关）：启动时从 prefs 读一次；开着时待审批等满 5 分钟响一次
  const focusMode = useFocusMode()
  useEffect(() => { void loadFocusMode() }, [])
  useFocusApprovalReminder(focusMode)
  useRecentChatLog() // 状态面板「最近结束」：一轮跑完记一笔
  useStatusLedger() // 状态账：重启后保留没消掉的状态（先读后写，见 features/status/useStatusLedger.ts）
  // 卡片的边缘光晕跟随鼠标。一个全局监听服务所有卡片，不经过 React（见 useEdgeGlow）
  useEdgeGlow()
  const tabs = useStore((s) => s.tabs)
  const projects = useStore((s) => s.projects)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const activeTabId = useStore((s) => s.activeTabId)
  const loadProjects = useStore((s) => s.loadProjects)
  const loadCanvas = useStore((s) => s.loadCanvas)
  const loadRoles = useStore((s) => s.loadRoles)
  const openTerminal = useStore((s) => s.openTerminal)
  const addProject = useStore((s) => s.addProject)
  const viewMode = useStore((s) => s.viewMode)
  const reconcileRightPanel = useStore((s) => s.reconcileRightPanel)
  // 标题栏中间的标题按右侧按钮区的实际宽度让位（按钮区会随语言 / 角标 / 提醒变宽）
  useTitlebarReserve()
  // 切视图：当前右侧面板在新视图里不存在就收起（不自动恢复）。放在这一处而不是各个 setViewMode 调用点，免得漏一个
  useEffect(() => { reconcileRightPanel() }, [viewMode, reconcileRightPanel])
  // 助理代发卡等你确认、你点了系统通知：打开助理面板的对话页（卡自己会滚到视野里，AssistantSendCard.tsx）
  useEffect(() => window.api.assistant.onOpenSendCard(() => { closeProjectBoard(); useStore.getState().openRightPanel('assistant', 'user'); setAssistantTab('chat') }), [])
  // 旧版召回库进了项目 git：窗口有焦点时出一次提示，出了才让主进程记账（legacyTrackedToast.ts）
  useEffect(() => watchLegacyTracked({
    pending: () => window.api.assistant.legacyTrackedPending(),
    onTracked: (cb) => window.api.assistant.onLegacyTracked(cb),
    shown: (n) => window.api.assistant.legacyTrackedShown(n),
    focused: () => document.hasFocus(),
    show: (n) => useStore.getState().showSpaceToast({ text: tGlobal('assistant.legacyTracked', { n }), actions: [] }),
    onFocus: (cb) => { window.addEventListener('focus', cb); return () => window.removeEventListener('focus', cb) },
    every: (cb, ms) => { const h = window.setInterval(cb, ms); return () => window.clearInterval(h) }
  }), [])
  const setViewMode = useStore((s) => s.setViewMode)
  const wikiDrawerOpen = useStore((s) => s.wikiDrawerOpen)
  const taskOpen = useStore((s) => s.taskOpen)
  const resDrawerOpen = useStore((s) => s.resDrawerOpen)

  // 启动：先载项目（画布 Frame 引用 projectId），再恢复画布场景；恢复完成后才挂保存订阅，
  // 避免空画布把持久化文件覆盖掉。之后画布/viewMode 变化防抖 500ms 落盘。
  // 关键：改动后 500ms 才落盘 → 若「改完就退/切走」这段没落盘会丢(如刚选的思考/模型档)。
  // 故失焦(blur)异步 flush、退出/刷新(beforeunload)同步 flush，杜绝这类丢失。
  useEffect(() => {
    let unsub = (): void => {}
    let startupReady=false,disposed=false
    const removeWorkspace=installWorkspaceRecovery()
    let removeCanvas=()=>{}
    let removeSaver=()=>{}
    let timer: number | undefined
    const saves = createSaveBarrier(() => serializeCurrentCanvas(useStore.getState()), scene => window.api.canvas.save(scene))

    const flush = (sync = false): void => {
      if (!saves.isDirty()) return
      clearTimeout(timer)
      if (sync) {
        // **看返回值。** 这条路是退出/刷新前最后一次机会，写失败就意味着
        // 这一整场画布改动没了。以前 saveSync 无条件回 true，失败时
        // 无提示、无日志（.plans/silent-fail S-08）。beforeunload 里弹不了窗，
        // 但至少要在控制台留下痕迹 —— 主进程那边还会把这次的场景
        // 另存成 canvas.json.emergency。
        if (!saves.flushSync(scene => window.api.canvas.saveSync(scene))) {
          console.error('[canvas] 退出前保存失败：这次的改动可能没落盘，找 canvas.json.emergency')
        }
      } else void saves.flush().then(ok => {
        if (!ok) console.error('[canvas] 保存未成功，保留待保存状态；下次修改、失焦或退出时重试')
      })
    }
    removeCanvas=recoveryRegistry.register('canvas',{ready:()=>startupReady,flush:()=>saves.flush()})
    const onBlur = (): void => flush(false) // 失焦：还有时间，异步落盘
    const onBeforeUnload = (): void => flush(true) // 退出/刷新：同步落盘，阻塞到写完

    void (async () => {
      // 启动加载失败也不能吞掉后续:务必挂上保存订阅,否则整会话只出不进(数据不落盘)
      try {
        const ownedWarm = ownedWarmRemount && (window as unknown as {__easOwnedVerification?:boolean}).__easOwnedVerification === true && ownedWarmMountReady()
        if(ownedWarm){startupReady=true}
        else {
        const restored = consumeRecoveryWorkspace()
        if(!restored){await loadProjects()}
        // 空间要在画布之前：画布渲染与 PaneLayer 都按空间算可见集合
        const spacesOk = await useStore.getState().loadSpaces()
        // 参与者空间启动对账（两处入口之二，另一处是 TeamSpaceHost 的 room:joined）：空间表到齐后拉一次房间状态，
        // 给还没绑定 / 空间丢了的已加入房间补建或绑定（幂等，按 team.key）。不阻塞启动；之后的轮询永远不再走这里
        // 恢复中的窗口没有写权限（见 loadSpaces 的迁移注释），不对账；空间表没读出来（手里只是默认单空间兜底）也不对账，
        // 否则会把 [默认, 参与者…] 写回、盖掉真实的空间表（syncPeerSpaces 里按 spacesLoadedOk 再挡一道）
        if (!spacesOk) console.warn('[teamspace] 空间表没读出来，跳过参与者空间启动对账')
        else if (!restored) void window.api.room.status()
          .then((st) => useStore.getState().syncPeerSpaces(st.joined.map((j) => ({ tunnelId: j.tunnelId, hostName: j.hostName, spaceId: j.spaceId }))))
          .catch((e) => console.warn('[teamspace] 启动对账失败', e))
        if(!restored){await loadCanvas()}
        useStore.getState().normalizeCanvasSpaces()
        announceBoardShown() // 启动动画等的就是这一下
        // 两份都到齐了才能迁移：它要拿 canvas 的 frame.status 去写 projects
        if(!restored) await useStore.getState().migrateFrameStatus()
        startupReady=true
        // 恢复现场那条路不走 loadProjects（它末尾会查一遍），这里补查「哪些项目文件夹不见了」
        if(restored) void useStore.getState().refreshMissingProjects()
        // 画布与标签都到齐了，才能把账里的节点找回来；失败（上面抛了）就不置 ledgerReady，宁可不写也别把账盖掉
        await restoreStatusLedger(!!restored)
        void loadRoles() // 角色表：不阻塞首屏，读到就有
        void useStore.getState().loadBoardColumns() // 看板列定义，同上
        if((window as unknown as {__easOwnedVerification?:boolean}).__easOwnedVerification === true)markOwnedColdHydrated()
        }
      } catch (e) {
        console.error('[App:startup] 加载项目/画布失败', e)
        announceBoardShown()
      }
      if(disposed)return
      unsub = useStore.subscribe((s, prev) => {
        // paneSaveTick：agent pane 上要落盘的字段（worktree / resumeId / cli / roleId）
        // 只住在 `tabs` 里，不碰 canvas —— 不看这个计数器的话，删完 worktree 直接退出
        // 就丢了这次改动，重启后徽标复活指向一个已经不存在的目录（2026-09-06 真机撞到）。
        if (
          s.canvas === prev.canvas &&
          s.viewMode === prev.viewMode &&
          s.paneSaveTick === prev.paneSaveTick
        )
          return
        saves.markDirty()
        clearTimeout(timer)
        timer = window.setTimeout(() => flush(false), 500)
      })
      // 「现在就存一次」也走这道屏障（首启落地用，store/canvas/canvasSaver.ts）：先记脏 —— 落地的 set 可能早于上面这条订阅 ——
      // 再撤掉防抖、flush，回真的写成没有
      removeSaver = registerCanvasSaver(() => { saves.markDirty(); clearTimeout(timer); return saves.flush() })
      // 开关是存在 localStorage 里的，主进程重启后默认 true —— 不同步一次的话，
      // 用户上次关掉的 MCP 在这次启动里对 /secret-env 仍然是「开」
      window.api.mcp.setEnabled(useStore.getState().mcpEnabled)
      window.addEventListener('blur', onBlur)
      window.addEventListener('beforeunload', onBeforeUnload)
    })()
    return () => {
      disposed=true
      removeCanvas();removeWorkspace();removeSaver()
      flush(true) // 卸载(如热更/切路由)前也落一次,别丢
      clearTimeout(timer)
      unsub()
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [loadProjects, loadCanvas, ownedWarmRemount])

  // 全屏时 macOS 把红绿灯收起来了，而标题栏左边一直给它们留着 90px ——
  // 那块就成了一条谁也用不上的死白。拿到状态后挂个类，CSS 把留白收掉。
  const [fullscreen, setFullscreen] = useState(false)
  useEffect(() => window.api.win.onFullscreen(setFullscreen), [])
  // 窗口缩放到铺满屏幕时，顶栏不再是拖动区（macOS 双击拖动区 = 系统标题栏双击，会把窗口收回小窗口；见 main/index.ts pushZoomed）。
  // 挂在 <html> 上
  useEffect(
    () =>
      window.api.win.onZoomed((on) => {
        if (on) document.documentElement.dataset.zoomed = ''
        else delete document.documentElement.dataset.zoomed
      }),
    []
  )

  // 手机端的取数监听。**挂在这里而不是 PhonePanel 里** —— 面板只有打开设置那一页
  // 才挂载，而手机随时可能来请求；挂在面板上会变成「设置页没打开就取不到数据」。
  // 功能没开时主进程根本不会推 phone:query，所以这个监听是零成本的。
  useEffect(() => {
    bindPhoneProvider()
  }, [])

  // 窗口重新拿到焦点 → 再查一遍哪些项目文件夹不见了 / 回来了（用户多半是刚在访达里动过）。
  // 只挂冒泡阶段的 window 'focus'：元素的 focus 事件不冒泡，这里只收窗口本身的获焦，
  // 不碰任何元素级焦点逻辑（下面灵动岛那段、TerminalView 的 focusin 都不受影响）。2 秒节流，切来切去不刷屏
  useEffect(() => {
    let last = 0
    const h = (): void => {
      const now = Date.now()
      if (now - last < 2000) return
      last = now
      void useStore.getState().refreshMissingProjects()
    }
    window.addEventListener('focus', h)
    return () => window.removeEventListener('focus', h)
  }, [])

  useEffect(() => {
    const h = (): void => window.api.island.collapse()
    window.addEventListener('mousedown', h, { capture: true })
    return () => window.removeEventListener('mousedown', h, { capture: true })
  }, [])

  // 终端里的 CLI 调 `open <url>`（AI 工具弹网页等）被 open shim 劫持 → 这里在画板内嵌浏览器打开，
  // 而不是弹系统 Safari。没有任何画布 Frame 时才回落系统浏览器。
  useEffect(() => {
    return window.api.shell.onOpenInCanvas((url) => {
      const s = useStore.getState()
      const frame =
        s.canvas.frames.find((f) => !f.parentId && f.projectId === s.activeProjectId) ??
        s.canvas.frames.find((f) => !f.parentId)

      // **不把人踢去系统浏览器。**
      //
      // 原来「画布上没有 Frame」时会 openExternal，于是终端里的 CLI 一调 open，
      // Safari 就抢到前台 —— 你正打着字，整个应用被顶掉了。而这条路是自动触发的
      // （agent 跑着跑着自己调 open），不是你点了什么，所以格外突兀。
      //
      // 现在一律留在软件内：画布里有 Frame 就放进去，没有就在分屏开个网页面板。
      // 真想用系统浏览器，内嵌浏览器上有「在系统浏览器打开」。
      if (s.viewMode === 'canvas' && frame) {
        s.addWebNode(frame.id, url)
        return
      }
      if (s.viewMode === 'canvas') {
        // 画布模式但一个 Frame 都没有：分屏面板在画布下看不见，得先切回去
        s.setViewMode('split')
      }
      s.openWeb(url)
    })
  }, [])

  // MCP 开关：启动时把渲染层这份状态推给主进程对齐。
  //
  // **不推的话两侧会一直对不上**：渲染层这份从 localStorage 恢复（关过就一直是关的，
  // 那是刻意的——见 uiSlice.setMcpEnabled 的注释），而主进程那份是硬编码
  // `let mcpEnabled = true`，且只在用户**手动拨动开关**时才收到同步。于是
  // 「上次关了 MCP → 这次重开软件」= 渲染层照旧拒绝所有工具调用，主进程却以为开着。
  //
  // 方向还是危险的那一侧：主进程那份正是 `/secret-env`（密钥注入）的闸门，
  // setMcpEnabled 的注释明写了同步给主进程就是为了让它也能被关掉，
  // 而这条路在启动时是断的——界面显示「已关闭」，密钥注入却仍被放行。
  //
  // 主进程的默认值保持 true 不动：它是「还没收到同步时」的取值，而终端由渲染层创建，
  // 渲染层挂载之前不可能有人来调 /secret-env，这个窗口期是空的。改成 false 反而会
  // 让启动早期的密钥注入偶发失败。
  useEffect(() => {
    window.api.mcp.setEnabled(useStore.getState().mcpEnabled)
  }, [])

  // 引导计数 eas.guide.v1（首启 C 期任务 11）：启动那一刻 firstRunFlow 已是 done 才记一次启动。落地那次启动 flow 还是 started、不记，
  // 所以落地那次 launches = 0（起手句番茄钟）、下一次启动 = 1（换「每天早上」＋「在手机上用」）。一次运行只记一次，见 StarterChips.noteLaunch
  useEffect(() => {
    void window.api.prefs.get().then((p) => noteLaunch(p.firstRunFlow)).catch(() => noteLaunch(undefined))
  }, [])

  // 用户改过的键位从 prefs 灌进来一次。**读失败就用默认键位** ——
  // 快捷键读不出来不该拦住 app 启动，最坏是「改的键这次没生效」。
  useEffect(() => {
    void window.api.prefs
      .get()
      .then((p) => {
        if (p.shortcutOverrides) useStore.getState().loadShortcutOverrides(p.shortcutOverrides)
      })
      .catch((e) => console.error('[shortcuts] 读取改键失败，本次用默认键位', e))
  }, [])

  // 系统菜单「设置…」（F4，2026-11-26；「打开文件夹…」2026-11-27 撤掉，画布只靠双击）。
  // 首启层开合报给主进程（开着时「设置…」置灰）：**订阅 store 的 firstRunOpen，不另立一份状态**。
  // 什么时候报（挂载不报、变了才报、闲置恢复提升时补报）见 firstRunMenuSync.ts
  useEffect(() => {
    const stopSync = syncFirstRunMenu({
      get: () => useStore.getState().firstRunOpen,
      subscribe: (fn) => useStore.subscribe((s) => fn(s.firstRunOpen)),
      onActivate: (fn) => window.api.idleRecovery.onActivate(fn),
      report: (open) => window.api.appMenu.setFirstRunOpen(open)
    })
    const off = window.api.appMenu.onCommand((c) => {
      if (c === 'settings' && workbenchModalOpen()) return
      // 菜单在首启期间是灰的；这里再拦一道（主进程那份镜像可能慢一拍）
      if (useStore.getState().firstRunOpen) return
      if (c === 'settings') window.dispatchEvent(new CustomEvent('eas:open-settings'))
    })
    return () => {
      stopSync()
      off()
    }
  }, [])

  // 全局快捷键。**键的定义在 src/shared/shortcuts.ts，不要在这里写死组合** ——
  // 那份注册表同时喂给设置界面渲染，写死在这儿的键在设置里看不见。
  //
  // 作用域 'split'：这几条只在分屏视图生效。画布有自己的 ⌘D / Delete
  // （复制 / 删除选中），语义不同，不能让分屏这套盖过去。
  useEffect(() => {
    const isMac = window.api.platform === 'darwin'
    const hit = shortcutHit
    const onKeyDown = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      // 首启层（选择页 / 装 AI 页）开着：切视图、切空间、⌘, 设置、分屏键一律不作用到底下（F6，2026-11-26）。
      // 只加首启这一条 —— 这组键今天不看 fullscreenOverlay，别顺手改了别的全屏层下的行为
      if (s.firstRunOpen) return
      if (workbenchModalOpen()) return
      // ── 作用域 global：在哪个视图下都要能按（它们本身就是用来换视图的）──
      const VIEWS: [string, 'split' | 'canvas' | 'board' | 'gantt'][] = [
        ['view.split', 'split'],
        ['view.canvas', 'canvas'],
        ['view.board', 'board'],
        ['view.gantt', 'gantt']
      ]
      // 从画布切走 / 切空间会卸掉画布上的插件面板节点：有面板报忙先确认（panelBusyConfirm），不忙照旧直接切。
      // 有模态 <dialog> 开着（市场抽屉的面板弹窗、插件设置…）时这两组键不生效：切走会把弹窗连同里面的面板一起卸掉，
      // 而宿主确认框画在模态 dialog（顶层）下面，看不见也点不到（审查 2026-10-19）
      const modalOpen = !!document.querySelector('dialog:modal')
      for (const [id, mode] of VIEWS) {
        if (!modalOpen && hit(e, id)) {
          e.preventDefault()
          setViewModeConfirmed(mode)
          return
        }
      }
      // ── 空间（作用域 global）──
      // 只有「真有可切的空间」才吞键：单空间时 Alt+Mod+N 该让给输入法 / 系统（Windows 的 AltGr 组合等）
      if (s.spaces.length > 1 && !modalOpen) {
        // 前后切：至少两个空间，目标一定是别的空间
        if (hit(e, 'space.prev')) { e.preventDefault(); confirmCanvasLeave('space', () => useStore.getState().cycleActiveSpace(-1)); return }
        if (hit(e, 'space.next')) { e.preventDefault(); confirmCanvasLeave('space', () => useStore.getState().cycleActiveSpace(1)); return }
        for (let n = 1; n <= 9; n++) {
          const target = s.spaces[n - 1]
          if (target && hit(e, `space.${n}`)) {
            e.preventDefault()
            switchSpaceConfirmed(target.id, () => useStore.getState().setActiveSpace(target.id))
            return
          }
        }
      }
      // 打开设置。**发自定义事件而不是把面板的 open 提到 store** ——
      // SettingsPanel 的开合是它自己的 useState，那是刻意的（提到全局会让每个订阅
      // store 的组件因为「有人开了设置」白重渲染一次，见那个文件里的说明）。
      // `eas:open-settings` 本来就是它对外开放的入口，标题栏的 MCP 指示灯也走这条。
      //
      // **不做 toggle**：⌘, 在各家都是「打开」，关它是 Escape 的事；
      // 做成 toggle 的话，面板开着时再按一下会关掉，而人多半是想跳到某个分区。
      if (hit(e, 'app.settings')) {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('eas:open-settings'))
        return
      }
      // 「更多」抽屉的快捷键（⇧⌘B）。原来挂在 CanvasStage 里，只在画布视图生效（那个组件只在画布渲染）；
      // 搬到这里是因为分屏也要有「更多」抽屉（2026-10-22 个人助理 D10）。
      // 只在画布、分屏生效（D11）；看板、甘特没有这个抽屉，按了给一句提示而不是静默没反应。
      if (hit(e, 'canvas.drawer-wiki')) {
        e.preventDefault()
        if (panelAllowedInView(s.viewMode, 'more')) s.toggleRightPanel('more', 'user')
        else s.showSpaceToast({ text: tGlobal('shell.rightPanel.moreUnavailable'), actions: [] })
        return
      }
      // ── 以下是作用域 split ──
      if (s.viewMode !== 'split') return
      // 顺序在这里不重要：matchesDef 对修饰键是**全等**比对，
      // ⌘D 不会把 ⇧⌘D 一起吃掉（早先只判「有没有按 Mod」时会）。
      if (hit(e, 'split.new-terminal')) {
        e.preventDefault()
        void s.openTerminal({})
      } else if (hit(e, 'split.new-agent')) {
        // 跟上面那条逐条对齐：`openAgentPane` 和 `openTerminal` 是同一套流程，
        // 唯一差别是它不 spawn pty（建一个带「启动」按钮的空闲面板）。
        // 不传 projectId → 落到 activeProjectId，与点工具栏那个按钮同义。
        e.preventDefault()
        void s.openAgentPane({ manualRoleChoice: true })
      } else if (hit(e, 'split.close-pane')) {
        e.preventDefault()
        const tab = s.tabs.find((t) => t.id === s.activeTabId)
        if (tab) void s.closeLeafSafely(tab.id, tab.activeLeafId)
      } else if (hit(e, 'split.split-down')) {
        e.preventDefault()
        const tab = s.tabs.find((t) => t.id === s.activeTabId)
        if (tab) void s.splitLeaf(tab.id, tab.activeLeafId, 'column')
      } else if (hit(e, 'split.split-right')) {
        e.preventDefault()
        const tab = s.tabs.find((t) => t.id === s.activeTabId)
        if (tab) void s.splitLeaf(tab.id, tab.activeLeafId, 'row')
      } else if (hit(e, 'split.next-tab') || hit(e, 'split.prev-tab')) {
        const pid = s.tabs.find((t) => t.id === s.activeTabId)?.projectId ?? s.activeProjectId
        const projectTabs = s.tabs.filter((t) => t.projectId === pid && !isAssistantTab(t))
        if (projectTabs.length > 1) {
          e.preventDefault()
          const cur = projectTabs.findIndex((t) => t.id === s.activeTabId)
          const step = hit(e, 'split.next-tab') ? 1 : -1
          // 绕回去而不是停在两端：翻标签是循环手势，停住会让人以为按键失灵
          const next = (cur + step + projectTabs.length) % projectTabs.length
          s.setActiveTab(projectTabs[next].id)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])

  // 当前项目是否有标签；没有则显示空状态（其他项目的标签仍挂载但隐藏）
  // 空态显不显示，判据必须与 **PaneLayer 的显示判据一致** ——
  // 它按 `tabId === activeTabId` 决定画哪个面板（PaneLayer.tsx），压根不看 activeProjectId。
  //
  // 早先这里按 `t.projectId === activeProjectId` 过滤，两个判据在
  // 「激活的标签属于另一个项目」时会打架：PaneLayer 照常把终端画出来，
  // 空态却认为这个项目没有标签，于是「没有打开的终端」透在跑着的终端底下。
  //
  // 那个状态是真会出现的：`canvasSlice.ts` 的 `followSel()` 在画布上单选一个 Frame 时
  // 会把 activeProjectId 跟过去，但**不同步 activeTabId**（正规路径 setActiveProject
  // 会调 pickActiveTab 同步，那条没有）。
  const hasVisibleTab = tabs.some((t) => t.id === activeTabId)

  // 兜底：任何「设计上不该滚」的容器被滚了就复位。
  //
  // 主力防线是 CSS 的 `overflow: clip`（见 .tab-stack / #root / .canvas-viewport）——
  // 它不产生滚动端口，程序性滚动根本无从发生。这里是第二道，防的是还没改到 clip、
  // 或者以后新加的容器。
  //
  // 背景：`overflow: hidden` **不阻止程序性滚动**。浏览器在退出 HTML5 全屏、
  // focus()、scrollIntoView() 时会去滚祖先滚动容器，画布世界比视口大得多
  // （实测可滚 4700x7100），一滚整块 UI 就顶上去、顶部被裁，而 viewport 状态没变，
  // 用户平移也拉不回来。
  //
  // **判据是结构性的，不再枚举选择器。** 上一版写的是白名单
  // （.canvas-viewport, .canvas-world, .pane-layer, .app, #root），
  // 漏掉了夹在中间的 .tab-stack —— 于是同一个毛病复发了一次。
  // 白名单这种东西，漏一个就复发一次；「overflow 是 hidden 却被滚了」才是问题本身。
  useEffect(() => {
    // 判过一次就记住：正常滚动容器（终端、看板列、文件树）每帧都在触发 scroll，
    // 每次都 getComputedStyle 太浪费
    const verdict = new WeakMap<HTMLElement, boolean>()
    const neverScrolls = (el: HTMLElement): boolean => {
      let v = verdict.get(el)
      if (v === undefined) {
        const cs = getComputedStyle(el)
        v = /hidden|clip/.test(cs.overflowX) && /hidden|clip/.test(cs.overflowY)
        verdict.set(el, v)
      }
      return v
    }
    const onScroll = (e: Event): void => {
      const t = e.target
      // 文档级滚动的 target 是 **document 而不是元素** —— 上一版的
      // `instanceof HTMLElement` 判断会把这种情况整个放过
      if (t === document || t === document.documentElement || t === document.body) {
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0)
        return
      }
      if (!(t instanceof HTMLElement)) return
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return
      // 先看便宜的：没被滚就什么都不用做（绝大多数事件走到这里就结束）
      if (!t.scrollTop && !t.scrollLeft) return
      if (!neverScrolls(t)) return
      t.scrollTop = 0
      t.scrollLeft = 0
    }
    // 捕获阶段：scroll 不冒泡，只有 capture 能听到子元素的
    document.addEventListener('scroll', onScroll, true)
    return () => document.removeEventListener('scroll', onScroll, true)
  }, [])

  return (
    <div
      data-view={viewMode}
      className={`app${viewMode === 'split' ? ' split-mode' : ''}${viewMode === 'canvas' ? ' canvas' : ''}${viewMode === 'board' ? ' board-mode' : ''}${wikiDrawerOpen ? ' wiki-open' : ''}${taskOpen ? ' task-open' : ''}${resDrawerOpen ? ' res-open' : ''}${fullscreen ? ' fs' : ''}`}
    >
      <CloudReceiptNavigation/>
      <div className="titlebar">
        <SpaceTitle capsule={<StatusCapsule />} />
        <div className="titlebar-actions">
          <QuotaBarToggle />
          <RightPanelButtons />
          <TitlebarAlert />
          {/* 「扩展能力」的按钮搬进设置 →「隐私」了（2026-08-31）。
              这个实例留着只为**一次性的启动提示** —— 它不能跟着搬进设置，
              它的意义就是在你还没想到要去设置里翻的时候拦你一下。 */}
          <FootprintPanel />
          {/* 「密钥」「设置」2026-10-03 收进右上角头像菜单（AccountMenu）：面板照常常驻，只是不再画按钮 */}
          <SecretsPanel trigger={false} />
          {/* 常驻但平时不渲染任何东西，AI 调 request_secret 时才弹出来 */}
          <SecretRequestHost />
          <RevokedGate />
          {/* Jev 就地判断浮层：终端 / AI 回复右键「用 Jev 判断…」时才弹出，平时不渲染 */}
          <JevJudgeHost />
      <TeamBatchHost />
      <TeamBudgetWatcher />
      <MemberFloat />
          {/* 项目协作看板：平时不渲染，从对话右侧「协作」页或 Frame 右键菜单打开 */}
          <ProjectBoardHost />
          {/* 不渲染任何东西，只负责把干完活的 agent 会话窗口收起来。
              常驻是必需的：写在看板里的话，看板关着就不工作，
              而没在看它的时候恰恰最需要 */}
          <TeamAutoTuckHost />
          <ModeSwitch />
          {/* 平时不渲染，只有查到新版本才冒出来 */}
          <UpdateBadge />
          <SettingsPanel trigger={false} />
          {viewMode !== 'split' && <AccountMenu />}
        </div>
      </div>
      <div className="body">
        {viewMode === 'split' && <Sidebar />}
        <main className="main">
          {viewMode === 'split' && <TabBar />}
          <div className="tab-stack">
            {viewMode === 'split' && !hasVisibleTab && (
              <div className="empty-state">
                <div className="empty-card">

                  {projects.length === 0 ? (
                    <button className="primary-btn" onClick={() => void addProject()}>
                      {tr('dialogs.app.addProjectFolder')}
                    </button>
                  ) : (
                    <StartOptions key={activeProjectId} splitProjectId={activeProjectId} title={tr('dialogs.app.startTitle')} terminalLabel={tr('dialogs.app.startTerminal')}
                      // handPicked：分屏空态的按钮同空 Frame 那三颗，算亲手选中（P2c-1 任务 16）——没配好的那家直接弹它的配置
                      onStart={(cli, scenarioPackId) => useStore.getState().openAgentPane({ cli, scenarioPackId, manualRoleChoice: true, ...(cli ? { handPicked: true as const } : {}) })}
                      onTerminal={() => openTerminal({})} />
                  )}
                  <div className="empty-hint">
                    <span>{tr('dialogs.app.hintKeys')}</span>
                    <span>{tr('dialogs.app.hintPreview')}</span>
                    <span>{tr('dialogs.app.hintSwitch')}</span>
                  </div>
                </div>
              </div>
            )}
            {viewMode === 'canvas' && <CanvasStage />}
            <QuotaBar />
            {viewMode === 'gantt' && (
              // 独立边界：甘特图渲染或数据崩溃只掉这一块，不连累根级边界把整个
              // App（含 PaneLayer 里的终端）一起卸载。见 GanttErrorBoundary.tsx 顶部注释。
              <GanttErrorBoundary>
                <GanttStage />
              </GanttErrorBoundary>
            )}
            {viewMode === 'board' && <BoardStage />}
            <PaneLayer />
            <VectorSurfaceHost />
            {/* 标记层必须在 PaneLayer 之后：它要压在活终端之上（见 CanvasShapeLayer 顶部注释） */}
            <CanvasShapeLayer />
            <TeamCardLayer onEdit={editTeamCard} />
            {/* 三个抽屉/浮层跟着画布一起给看板 —— 看板也是「在项目里干活」的视图，
                在这儿想查知识库、看文件信息的需求和画布里没有区别 */}
            {viewMode !== 'split' && <CanvasDrawer />}
            {/* 「更多」抽屉只在画布、分屏挂载（2026-10-22 D10 / D11）。看板原来也有，按用户决定去掉；甘特本来就没有 */}
            {(viewMode === 'canvas' || viewMode === 'split') && <CanvasWikiDrawer />}
            {/* 个人助理面板：同样只在画布、分屏挂载（D12），与「更多」抽屉共用右侧位置、互斥（store/rightPanel.ts） */}
            {(viewMode === 'canvas' || viewMode === 'split') && <AssistantPanel />}
            {/* 团队任务半屏面板：同样只在画布、分屏挂载，与「更多」「助理」互斥（store/rightPanel.ts 的 'task'） */}
            {(viewMode === 'canvas' || viewMode === 'split') && <TaskPanel />}
            {/* 助理入口：画布模式是右下角的 3D 团子；分屏模式改由左侧栏置顶的「助理」常驻行打开（Sidebar.tsx），看板 / 甘特没有助理，团子也不出现。与 AssistantPanel 同层，点它不会穿到画布 */}
            {viewMode === 'canvas' && <AssistantDango />}
            {/* 首启 v2 的「上手」入口：画布在内容区右上（右下角是上面的团子）；分屏挂在侧栏底部（SidebarFoot）。没走过 v2 首启 / 全做完了不出 */}
            {viewMode === 'canvas' && <GettingStarted placement="canvas" />}
            {viewMode !== 'split' && <CanvasDictBubble />}
          </div>
        </main>
      </div>
      <BotEntryHost />
      <ConfirmDialog />
      <SpaceToast />
      <SpacesManager />
      {/* 有手机要连这台电脑：任何页面都弹（A3 定稿 D2） */}
      <PairRequestHost />
      {/* 团队空间宿主：批准弹窗只在用户点「查看」后开（store.teamReview）；room:joined 建参与者空间；通知点击切空间开面板 */}
      <TeamSpaceHost />
      <AgentOnboarding />
      <CrashReportCard />
      {/* CLI 有新版本 / 正在更新 / 已就绪：右下角通知卡（首启页与崩溃卡在场时不出） */}
      <CliUpdateNotice />
      {/* 点了麦克风但语音模型没下载：同一个角落的通知卡（在场时 CLI 更新卡让它） */}
      <VoiceModelNotice />
      <DesktopNotice />
      {/* 老用户升级后用上几分钟，问一次统计要不要带设备编号 */}
      <ImproveAsk />
      <CliSetupHost />
      <ArchivePlanPanel />
      <Tooltip />
      <EditContextMenu />
      <BuildStamp />
    </div>
  )
}
