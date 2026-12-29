import {BotIdentityMark} from '../projectBot/BotPortrait'
import { showBotEntry } from '../projectBot/entry'
import { UsersIcon } from '../../ui/Icons'
import { openSidebarHistoryOnce } from './roleHistoryPane.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { StatusTiles } from './StatusTiles'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { useT, useLang } from '../../i18n.ts'
import { ConversationRow, fmtChatRowTime } from '../../ui/ConversationRow'
import { chatRowMetaOf, type ChatRowMeta } from '../agentChat/chatRowMeta.ts'
import { useChatLive } from '../agentChat/chatLive.ts'
import { useTeamBriefs, useNowTick } from '../team/useTeamBriefs'
import { chatRowTime } from '../../../../shared/chatRowTime.ts'
import { usePerfTier } from '../../perfTierLive'
import { collectLeaves } from '../../layout'
import type { Project } from '../../../../shared/types'
import { spaceOfProject, resolveSpaceId } from '../../../../shared/spaces.ts'
import { FileTree } from '../files/FileTree'
import { SidebarGit } from '../git/SidebarGit'
import { PlusIcon, CloseIcon, TerminalIcon, RefreshIcon, GitBranchIcon, FilesIcon, FilePlusIcon, FolderPlusIcon, FolderOpenIcon, ChevronLeftIcon, ChevronRightIcon, ChevronDownIcon, MessageIcon, SearchIcon, SparkleIcon } from '../../ui/Icons'
import { useSessionSelectionMotion } from './useSessionSelectionMotion.ts'
import { NO_SESSIONS, openSessionHistoryKeys, ownedSessionRows, splitSessionGroups, type OwnedSessionRow } from './splitSessionGroups.ts'
import { historyRowsOf, sessionRowLook, rowStatusOf, HISTORY_FIRST, HISTORY_STEP } from './sessionRows.ts'
import type { HistorySummary } from '../../../../shared/historyCatalog'
import { chatTitleFrom } from '../agentChat/chatTitle.ts'
import { TabRenameInput, TabTitle } from './TabBar'
import { isAssistantTab } from '../assistant/assistantChat.ts'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { SidebarFoot } from './SidebarFoot'
import { SidebarSearch } from './SidebarSearch'
import { setAssistantTab } from '../assistant/assistantUi.ts'
import { useScheduleReports } from '../assistant/assistantReports.ts'
import { badgeOf, badgeText } from '../assistant/reportsFacts.ts'
import { SwipeRow } from '../../ui/SwipeRow'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { projectMenuItems } from './projectMenu'
import { useProjectRows, useTabRows, useBackgroundOnlyProjects, useInterruptedOnlyProjects } from '../status/useStatus.ts'
import { statusTagOf, statusCountOf } from '../status/statusTag.ts'
import { ProjectPrefix, ProjectStatus } from './ProjectPrefix'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { isPluginRoleId } from '../team/pluginRoles'
import { SpaceList } from '../spaces/SpaceTitle'
import { useSpaceTally } from '../spaces/StatusCapsule'
import { JoinTeamDialog } from '../teamspace/JoinTeamDialog'
import { spaceName } from '../../store/spacesSlice'
import type { TabRow, TermState } from '../status/machine.ts'
import './workspace.css'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { useTruncated } from '../../ui/useTruncated.ts'
import { nameTip } from '../../../../shared/names.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { offCanvasProjectIds, onCanvasProjectKey } from './projectPresence.ts'
import { PopExit } from '../../ui/PopExit'
import { useRunningRemoteTasks } from '../agentChat/useRemoteTasks.ts'
import { remoteRunningRows } from '../agentChat/remoteRunning.ts'
import { RemoteTaskList } from './RemoteTaskList'

// 资源管理器区：顶部标签在「文件」(文件树) 与「版本」(Git) 间切换。
function WorkspacePanel({ project }: { project: Project }): JSX.Element {
  const tr = useT()
  const [tab, setTab] = useState<'files' | 'git'>('files')
  const [filesRefresh, setFilesRefresh] = useState(0)
  const [createReq, setCreateReq] = useState<{ kind: 'file' | 'dir'; nonce: number } | undefined>()

  return (
    <div className="workspace">
      <div className="workspace-tabs">
        <button
          className={`ws-tab${tab === 'files' ? ' active' : ''}`}
          onClick={() => setTab('files')}
        >
          <FilesIcon size={14} />
          <span>{tr('settings.sidebar.files')}</span>
        </button>
        <button
          className={`ws-tab${tab === 'git' ? ' active' : ''}`}
          onClick={() => setTab('git')}
        >
          <GitBranchIcon size={14} />
          <span>{tr('settings.sidebar.git')}</span>
        </button>
        <span className="pane-spacer" />
        {/* 两个图标而不是一个 + 加下拉：照 IDE 惯例，各自说清建的是什么，
            少一次「点开菜单再选」。和画布抽屉「文件」节头部的那两个是同一套 */}
        {tab === 'files' && (
          <>
            <button
              className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('settings.sidebar.newFile')}
              onClick={() => setCreateReq((p) => ({ kind: 'file', nonce: (p?.nonce ?? 0) + 1 }))}
            >
              <FilePlusIcon size={14} />
            </button>
            <button
              className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('settings.sidebar.newFolder')}
              onClick={() => setCreateReq((p) => ({ kind: 'dir', nonce: (p?.nonce ?? 0) + 1 }))}
            >
              <FolderPlusIcon size={14} />
            </button>
          </>
        )}
        {tab === 'files' && (
          <button
            className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
            data-tip={tr('settings.sidebar.refreshTree')}
            onClick={() => setFilesRefresh((k) => k + 1)}
          >
            <RefreshIcon size={14} />
          </button>
        )}
      </div>
      <div className="workspace-body">
        {/* 两个面板常挂载、display 切换：卸载会丢文件树的滚动位置和选中态 */}
        <div className="ws-keep" style={{ display: tab === 'files' ? undefined : 'none' }}>
          {/* editable：项目文件树是唯一开 IDE 式文件操作的地方。
              画布的资源/知识库抽屉不开——那两处的外层已经用 mousedown 做「拖到画布」了 */}
          <FileTree
            key={project.id}
            rootPath={project.path}
            projectId={project.id}
            refreshKey={filesRefresh}
            editable
            createRequest={createReq}
          />
        </div>
        <div className="ws-keep" style={{ display: tab === 'git' ? undefined : 'none' }}>
          <SidebarGit key={project.id} cwd={project.path} active={tab === 'git'} />
        </div>
      </div>
    </div>
  )
}

function SidebarSpaceButton(): JSX.Element {
  const tr = useT()
  const spaces = useStore((s) => s.spaces)
  const activeId = useStore((s) => s.canvas.activeSpaceId)
  const [open, setOpen] = useState(false)
  const [joining, setJoining] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const single = spaces.length < 2
  const tally = useSpaceTally()
  // 当前空间以外最急的那档：别的空间有事等你，这里也要看得见（口径同 SpaceTitle）
  const otherWorst = [...tally].filter(([id, t]) => id !== activeId && t.waitingDot).map(([, t]) => t.waitingDot!)
    .sort((a, b) => (a === 'approval' ? -1 : b === 'approval' ? 1 : 0))[0]
  const active = spaces.find((x) => x.id === activeId) ?? spaces[0]
  return (
    <>
      <button
        ref={btnRef}
        className={`sp-btn sidebar-space${open ? ' on' : ''}${single ? ' quiet' : ''}`}
        data-tip={open ? undefined : single ? tr('spaces.switchTip') : spaceName(active)}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sp-name">{single ? tr('settings.sidebar.projects') : spaceName(active)}</span>
        {!single && otherWorst && <i className={`sp-dot ${otherWorst}`} />}
        <svg className="sp-chev" viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && createPortal(<PopExit><SpaceList anchor={btnRef} onClose={() => setOpen(false)} onJoin={() => setJoining(true)} /></PopExit>, document.body)}
      {joining && <JoinTeamDialog onClose={() => setJoining(false)} />}
    </>
  )
}

/** 项目名：被截断才在悬停里把名字放最前面、换行再接项目路径（行上本来就给路径）；没截断不加 */
function ProjectName({ name, path }: { name: string; path: string }): JSX.Element {
  const t = useTruncated<HTMLSpanElement>(name)
  return (
    <span ref={t.ref} className="project-name" data-tip={t.truncated ? nameTip(name, true, path) : undefined}>
      {name}
    </span>
  )
}

/**
 * 项目下面的会话行（2026-11-01，分屏向 Codex 看齐一期）：这个项目里含 AI 对话的标签，一个标签一行。
 * 原来它们是主区顶上的横排标签；交互整套搬过来——点击切换、双击改名（空 = 恢复自动标题）、中键关闭、
 * 悬停才出现 ×、关闭时有运行中的终端先确认（closeTabSafely）。标题规则与分类在 sessionRows.ts。
 */
function SessionList({ projectId, groupKey, rows, allOpen = NO_SESSIONS, tabStates, activateProject }: {
  projectId?: string
  groupKey: string
  rows: readonly OwnedSessionRow[]
  /** 按存档键去重用（同一份存档不再出一行历史）。磁贴清单不给：那里不列历史 */
  allOpen?: readonly OwnedSessionRow[]
  tabStates: ReadonlyMap<string, TabRow>
  activateProject: (id: string) => void
}): JSX.Element | null {
  const tr = useT()
  const tabs = useStore((s) => s.tabs)
  const activeTabId = useStore((s) => s.activeTabId)
  const setActiveTab = useStore((s) => s.setActiveTab)
  const closeTab = useStore((s) => s.closeTabSafely)
  const [editingTabId, setEditingTabId] = useState<string | null>(null)
  const untitled = tr('settings.sidebar.untitledChat')
  // 行上的角色头像按 id 找角色卡。只有哪一行真套了插件岗位才去取插件列表（侧栏常驻，别让每次切项目都白扫一遍插件目录）
  const cardOf = useRoleCardOf(rows.some((r) => isPluginRoleId(r.roleId)))
  // ---- 历史会话行（1c）：存档里还没开着的对话，默认 5 条，「展开显示」每次再加 10 条 ----
  const cwd = useStore((s) => s.projects.find((p) => p.id === projectId)?.path ?? '')
  const frames = useStore((s) => s.canvas.frames)
  const openAgentPane = useStore((s) => s.openAgentPane)
  const [history, setHistory] = useState<HistorySummary[]>([])
  const [shown, setShown] = useState(HISTORY_FIRST)
  // 按真实存档键去重，不按标题或当前可见的行去重。
  const openKeys = useMemo(() => openSessionHistoryKeys(allOpen, tabs, frames), [allOpen, tabs, frames])
  // 项目换了 / 开着的对话数变了（新建、关闭、采用）就重读一次；读盘走主进程的 mtime 缓存
  useEffect(() => {
    if (!cwd) { setHistory([]); return }
    let alive = true
    void window.api.agentChat.listHistory(cwd, '').then((list) => { if (alive) setHistory(list) }).catch(() => { if (alive) setHistory([]) })
    return () => { alive = false }
  }, [cwd, allOpen.length])
  useEffect(() => setShown(HISTORY_FIRST), [projectId])
  const hist = useMemo(
    () => historyRowsOf(history, openKeys, shown, chatTitleFrom, untitled),
    [history, openKeys, shown, untitled]
  )
  /** 点历史行：新开一个对话，把这份存档名当作它的历史键——挂载时按普通的「读回存档」恢复，之后发的消息继续写进同一份 */
  const adopt = (h: Parameters<typeof openSidebarHistoryOnce>[1]): void => {
    if (!projectId) return
    void openSidebarHistoryOnce(projectId, h, window.api.agentChat.loadHistory, openAgentPane)
      .catch(() => useStore.getState().showSpaceToast({text:tr('chat.view.personalRoleRestoreBlocked'),actions:[]}))
  }
  const selection = useSessionSelectionMotion(groupKey, activeTabId, rows)
  // 行上的 agent / 模型 / 时间（P2c-1 任务 6，样子照 demo 第 1 屏）：agent 与模型只经 chatRowMetaOf 合（不许自己拼 pane.cli ?? pane.resumeCli——
  // pane.cli 只在建面板时写一次，下拉换过它不变，行上会冒充别家）；整张列表用同一个「现在」，一分钟走一次
  const live = useChatLive()
  const briefs = useTeamBriefs()
  const now = useNowTick(60_000)
  const lang = useLang()
  // 低性能档头像停在静止帧（同 ProjectBoard 的判据；离屏那半条侧栏用不上：侧栏只在分屏里出现，出现就在屏上）
  const still = usePerfTier()?.tier === 'low'
  const timeOf = (at: number | undefined): string => at === undefined ? '' : fmtChatRowTime(chatRowTime(at, now), tr, lang)
  if (rows.length === 0 && hist.rows.length === 0) return null
  return (
    <div className="session-list" role="list" ref={selection.list}>
      {rows.map((row) => {
        const st = tabStates.get(row.tabId)
        const card = cardOf(row.roleId)
        // 这一行怎么画（判据是纯函数 sessionRowLook）：项目 Bot 的三种行不画 agent / 模型 / 时间，头像位走 lead，
        // fit 让格子随内容（没状态不占状态格、没时间不留空格子，× 照今天在行尾出现、出来时标题让位）；
        // 执行状态和项目行同一套映射、保住档位（「轮到你」实心高亮）。Bot 对话行和别的行一样只有一行：通用的纯图标状态 + Bot 头像（不带角标）+ 标题，
        // 不再挂活动标签、不再有第二行（Bot 协作流程那次合并定的，P2c-1 合进来时以它为准）。
        // 套了角色的普通行：AgentAvatar 画角色头像叠 agent 角标，在跑时灯闪；角色卡不在了退回 agent 图标，格子尺寸不变
        const look = sessionRowLook(row, st, !!card)
        // 悬停时行尾的状态图标让位给 ×，状态那句话写进行的提示里
        const status = rowStatusOf(look.status, tr)
        const hint = [status?.label, tr('settings.tabs.renameTip', { cwd: row.cwd })].filter(Boolean).join('\n')
        const meta: ChatRowMeta = look.bot ? {} : chatRowMetaOf({ leafId: row.chatLeafId, sessionId: row.sessionId, paneCli: row.paneCli, resumeCli: row.resumeCli, live, briefs })
        const lead = look.lead === 'botMark' && row.botId ? <BotIdentityMark projectId={row.projectId} botId={row.botId} showBadge={false}/>
          : look.lead === 'botOrder' ? <UsersIcon size={14} aria-hidden="true" />
          : look.lead === 'memberFace' && card ? <RoleFace {...roleFaceOf(card)} className="session-face" state={look.faceState} />
          : undefined
        const titleNode = editingTabId === row.tabId
          ? <TabRenameInput tabId={row.tabId} initial={row.title} onDone={() => setEditingTabId(null)} />
          : <TabTitle title={row.title} hint={hint} />
        return (
          <ConversationRow
            key={row.tabId}
            density="sidebar"
            className={`session-item${row.tabId === activeTabId ? ' active' : ''}`}
            rootProps={{
              role: 'listitem',
              'data-tab-id': row.tabId,
              'data-tip': hint,
              tabIndex: 0,
              onKeyDown: (e) => {
                if (e.target === e.currentTarget && (isCommitEnter(e) || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() }
              },
              onClick: () => { activateProject(row.projectId); setActiveTab(row.tabId); if (row.botTaskId) useStore.getState().clearAttention(row.botTaskId) },
              onDoubleClick: () => setEditingTabId(row.tabId),
              onAuxClick: (e) => { if (e.button === 1) void closeTab(row.tabId) }
            }}
            status={status}
            cliId={meta.cli}
            card={card}
            faceState={look.faceState}
            still={still}
            lead={lead}
            fit={look.bot}
            titleNode={titleNode}
            titleExtra={!projectId && <span className="sidebar-search-project" data-tip={row.projectName}>{row.projectName}</span>}
            model={meta.model}
            time={timeOf(meta.lastActiveAt)}
            trailing={
              <span className="session-actions">
                <button
                  className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
                  data-tip={tr('settings.sidebar.chatCloseTip')}
                  onClick={(e) => {
                    e.stopPropagation()
                    void closeTab(row.tabId)
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </span>
            }
          />
        )
      })}
      {/* 历史行：存档目录不带会话与角色，只画 agent 图标（resumeCli 为空时 AgentAvatar 退成对话图标）、保存时间、淡一档；没有模型 */}
      {hist.rows.map((h) => (
        <ConversationRow
          key={'h-' + h.leafId}
          density="sidebar"
          className="session-item is-history"
          rootProps={{ role: 'listitem', 'data-history-key': h.leafId, 'data-tip': tr('settings.sidebar.historyTip'), onClick: () => adopt(h) }}
          status={null}
          cliId={h.resumeCli ?? undefined}
          titleNode={<TabTitle title={h.title} hint={tr('settings.sidebar.historyTip')} />}
          time={timeOf(h.savedAt)}
          muted
        />
      ))}
      {hist.hasMore && (
        <button className="session-more" onClick={() => setShown((n) => n + HISTORY_STEP)}>
          {tr('settings.sidebar.historyShowMore')}
        </button>
      )}
      <i ref={selection.marker} className="session-selection-plate" aria-hidden="true" />
    </div>
  )
}

const FILES_OPEN_KEY = 'eas.sidebarFilesOpen'

export function Sidebar(): JSX.Element {
  const tr = useT()
  // 「文件与版本」折叠区（D2A）：默认收起，展开状态记在本机
  const [searchOpen, setSearchOpen] = useState(false)
  const searchTrigger = useRef<HTMLButtonElement>(null)
  const searchPrepare = useRef<(() => void) | null>(null)
  const assistantOpen = useStore((st) => st.rightPanel === 'assistant')
  const reportBadge = badgeOf(useScheduleReports())
  const [filesOpen, setFilesOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(FILES_OPEN_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggleFiles = (): void =>
    setFilesOpen((v) => {
      try {
        localStorage.setItem(FILES_OPEN_KEY, v ? '0' : '1')
      } catch {
        /* 存不进去不影响本次展开 */
      }
      return !v
    })
  const allProjects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const activeSpaceId = useStore((s) => s.canvas.activeSpaceId)
  // 只列当前空间的项目；别的空间的项目从标题栏切空间过去（规格 §六）
  const projects = useMemo(
    () => allProjects.filter((p) => spaceOfProject(p, spaces) === resolveSpaceId(activeSpaceId, spaces)),
    [allProjects, spaces, activeSpaceId]
  )
  const othersCount = allProjects.length - projects.length
  const activeProjectId = useStore((s) => s.activeProjectId)
  const setActiveProject = useStore((s) => s.setActiveProject)
  const tabs = useStore((s) => s.tabs)
  const titles = useChatTitles()
  const tabRows = useTabRows()
  const untitled = tr('settings.sidebar.untitledChat')
  const allOpen = useMemo(() => ownedSessionRows(tabs, projects, titles, isAssistantTab, untitled), [tabs, projects, titles, untitled])
  // 顶上两块磁贴的清单；在跑的远程 AI 子任务也进运行中（只留当前空间的项目，splitSessionGroups 按 allOpen 的项目筛）
  const remoteTasks = useRunningRemoteTasks()
  const remoteRows = useMemo(() => remoteRunningRows(remoteTasks, projects), [remoteTasks, projects])
  const groups = useMemo(() => splitSessionGroups(allOpen, tabRows, remoteRows), [allOpen, tabRows, remoteRows])
  const tabStates = useMemo(() => new Map(tabRows.map(row => [row.tabId, row])), [tabRows])
  const [foldedProjectId, setFoldedProjectId] = useState<string | null>(null)
  const beforeRename = useRef<{ id: string; folded: boolean } | null>(null)
  // Folding is presentation state only. Switching to a different owner restores its controls.
  const activateOwner = (id: string): void => {
    if (id === activeProjectId) return
    setFoldedProjectId(null)
    useStore.getState().touchProject(id)
    setActiveProject(id)
  }
  const clickProject = (id: string): void => {
    if (id === activeProjectId) setFoldedProjectId(prev => prev === id ? null : id)
    else activateOwner(id)
  }
  const addProject = useStore((s) => s.addProject)
  // 走带确认的那条 —— 这个 × 就挨着「打开终端」，一次误点会杀掉这个项目下
  // 所有正在跑的终端，并且画布上的节点摆放找不回来（.plans/data-safety H0）
  const removeProject = useStore((s) => s.requestRemoveProject)
  const openTerminal = useStore((s) => s.openTerminal)
  const renameProject = useStore((s) => s.renameProject)
  const setProjectTestCmd = useStore((s) => s.setProjectTestCmd)
  const missingProjectIds = useStore((s) => s.missingProjectIds)
  const projectsDamaged = useStore((s) => s.projectsDamaged)
  // 只订阅「哪些项目摆在画布上」这一个字符串：订阅整个 frames 的话拖一下 Frame 侧栏就整片重渲染
  const onCanvasKey = useStore((s) => onCanvasProjectKey(s.canvas.frames))
  const offCanvasIds = useMemo(() => offCanvasProjectIds(onCanvasKey, allProjects), [onCanvasKey, allProjects])
  const relocateProject = useStore((s) => s.relocateProject)
  /** 项目行右键菜单的落点 */
  const [projMenu, setProjMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  /** 正在内联编辑的项目（双击/菜单进入）。mode 区分改的是显示名、文件夹，还是回归命令 */
  const [editingProject, setEditingProject] = useState<{
    id: string
    mode: 'name' | 'folder' | 'testCmd'
  } | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const renameProjectFolder = useStore((s) => s.renameProjectFolder)
  const rows = useProjectRows()
  /** 等你的全是「后台运行中」的项目：红点提示不说「有任务完成」（2026-09-29） */
  const bgOnly = useBackgroundOnlyProjects()
  const interruptedOnly = useInterruptedOnlyProjects()

  // 真改文件夹：有终端在跑就先把后果说清楚，让人决定
  const startFolderRename = (projectId: string, newName: string): void => {
    const s = useStore.getState()
    const running = s.tabs
      .filter((t) => t.projectId === projectId)
      .flatMap((t) => collectLeaves(t.root))
      .filter((l) => l.pane.kind === 'terminal').length
    const go = async (): Promise<void> => {
      const err = await renameProjectFolder(projectId, newName)
      setRenameError(err)
    }
    if (running > 0) {
      s.requestConfirm({
        message: tr('settings.sidebar.confirmRename', { name: newName, n: running }),
        confirmLabel: tr('settings.sidebar.rename'),
        onConfirm: () => void go()
      })
    } else {
      void go()
    }
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null
  const collapsed = useStore((s) => s.sidebarCollapsed)
  const setCollapsed = useStore((s) => s.setSidebarCollapsed)

  // 收起后**留一条窄边**，不彻底消失：没有入口的隐藏等于藏起来，
  // 下次想调出来只能靠记快捷键。
  //
  // ── 2026-08-31：窄边上列**全部项目**，不只是当前那个 ────────────────
  // 原来只放当前项目的首字 —— 收着的时候你只知道「自己在哪」，
  // 不知道「别处怎么样了」。而收起侧栏恰恰是「专心在一个终端里干活」的时候，
  // 那时候最想知道的就是别的项目有没有在等你。
  //
  // 状态直接读状态机（useProjectRows，跟展开态、看板、甘特图同一份）：
  //   approval  有人在等你确认   —— 最急，必须最显眼
  //   running   正在跑           —— 呼吸
  //   done      跑完了           —— 高亮
  // 点方块直接切项目（不展开侧栏）；点箭头才展开。
  if (collapsed) {
    const stateOf = (id: string): TermState | null =>
      rows.find((r) => r.projectId === id)?.top ?? null
    return (
      <aside className="sidebar collapsed">
        <button
          className="sidebar-rail-btn"
          aria-label={tr('settings.sidebar.expand')}
          data-tip={tr('settings.sidebar.expand')}
          onClick={() => setCollapsed(false)}
        >
          <ChevronRightIcon size={14} />
        </button>
        <div className="sidebar-rail-list">
          {projects.map((p) => {
            const st = stateOf(p.id)
            return (
              <button
                key={p.id}
                className={`sidebar-rail-proj${p.id === activeProjectId ? ' on' : ''}${st ? ' st-' + st : ''}`}
                // **状态写进提示里**：一个会呼吸的方块本身说不清「它在跑」还是
                // 「它在等你」，而这两件事你的下一步动作完全不同
                data-tip={
                  p.name +
                  (st === 'approval'
                    ? tr('settings.sidebar.stApproval')
                    : st === 'running'
                      ? tr('settings.sidebar.stRunning')
                      : st === 'done'
                        ? tr('settings.sidebar.stDone')
                        : '')
                }
                onClick={() => setActiveProject(p.id)}
              >
                {[...p.name][0] ?? '·'}
              </button>
            )
          })}
        </div>
        <SidebarFoot rail />
      </aside>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        {/* 助理：分屏里常驻在所有项目上的固定入口（不随项目切换），开合的是右侧助理面板。悬浮团子只在画布模式出现（App.tsx） */}
        <button
          type="button"
          className={`sidebar-new sidebar-asst${assistantOpen ? ' on' : ''}`}
          data-tip={tr('assistant.btnTip')}
          aria-pressed={assistantOpen}
          data-rp-region
          onClick={() => {
            // 与团子同一套：有未读汇报时点开直接落在「汇报」页；data-rp-region 避免「点外面收起」在按下时先关、松手又被 toggle 打开（R1）
            if (!assistantOpen && reportBadge.count > 0) setAssistantTab('reports')
            useStore.getState().toggleRightPanel('assistant', 'user')
          }}
        >
          <SparkleIcon size={14} />
          <span>{tr('assistant.title')}</span>
          {reportBadge.count > 0 && (
            <span className={`sidebar-asst-badge${reportBadge.failed ? ' is-warn' : ''}`} aria-label={tr('assistant.reports.badgeAria', { count: reportBadge.count })}>{badgeText(reportBadge.count)}</span>
          )}
        </button>
        <button
          ref={searchTrigger}
          type="button"
          className={`sidebar-search-toggle icon-btn ui-btn ui-btn--icon ui-btn--sm${searchOpen ? ' on' : ''}`}
          data-tip={tr('settings.sidebar.searchTip')}
          aria-label={tr('settings.sidebar.searchTip')}
          aria-expanded={searchOpen}
          onClick={() => { searchPrepare.current?.(); setSearchOpen((v) => !v) }}
        >
          <SearchIcon size={14} />
        </button>
      </div>
      <SidebarSearch projects={projects} open={searchOpen} trigger={searchTrigger} prepareRef={searchPrepare}
        onClose={(reason) => {
          searchPrepare.current?.(); setSearchOpen(false)
          if (reason === 'dismiss') searchTrigger.current?.focus({ preventScroll: true })
        }} />
      {/* 状态磁贴（2026-12-22）：跨项目，所以在「项目」标题上面自成一区，不随项目列表滚走 */}
      <StatusTiles
        waiting={{ count: groups.waiting.length, rows: <SessionList groupKey={`waiting:${activeSpaceId}`} rows={groups.waiting} tabStates={tabStates} activateProject={activateOwner} /> }}
        running={{ count: groups.running.length + groups.remote.length, rows: <>
          <SessionList groupKey={`running:${activeSpaceId}`} rows={groups.running} tabStates={tabStates} activateProject={activateOwner} />
          <RemoteTaskList rows={groups.remote} />
        </> }}
      />
      <div className="sidebar-section projects-section">
        <div className="sidebar-header">
          <SidebarSpaceButton />
          <div className="sidebar-header-acts">
            <button className="icon-btn ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('settings.sidebar.addProject')} onClick={() => void addProject()}>
              <PlusIcon size={14} />
            </button>
            <button
              className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('settings.sidebar.collapse')}
              onClick={() => setCollapsed(true)}
            >
              <ChevronLeftIcon size={14} />
            </button>
          </div>
        </div>
        {renameError && (
          <div className="ws-inline-error" onClick={() => setRenameError(null)}>
            {renameError}
          </div>
        )}
        <div className="project-list">
          {projects.length === 0 && othersCount === 0 && projectsDamaged && (
            // 列表文件坏了、原文已留底（主进程 projects:state）：说清楚项目为什么不见了，免得以为被删了
            <div className="tree-msg" data-projects-damaged>{tr('settings.sidebar.damaged')}</div>
          )}
          {projects.length === 0 && othersCount === 0 && (
            <div className="tree-msg">{tr('settings.sidebar.empty')}</div>
          )}
          {projects.map((p) => {
            // 执行状态（2026-11-18）：轮到你 / 在跑 / 已完成，**attn 优先于 top**——
            // 后者会把「agent 还在跑但响铃 / 调了 MCP notify」整类漏掉，而那正是 notify 最常见的调用时机
            // （见 machine.ts 的 ProjectRow 注释）。等你的时候沿用原先那三条更细的提示文案，信息不降级。
            const row = rows.find((r) => r.projectId === p.id)
            const spec = row ? statusTagOf(row.top, row.attn) : null
            const n = row ? statusCountOf(row.top, row.attn, row.count) : 0
            const label = !row || !spec ? '' : row.top==='approval' ? (n>1?tr(spec.labelKeyN,{n:String(n)}):tr(spec.labelKey)) : row.attn > 0
              ? (interruptedOnly.includes(p.id) ? tr('status.interrupted') : bgOnly.includes(p.id) ? tr('settings.sidebar.attnTipBg') : tr('settings.sidebar.attnTip'))
              : n > 1 ? tr(spec.labelKeyN, { n: String(n) }) : tr(spec.labelKey)
            const current = p.id === activeProjectId, expanded = current && foldedProjectId !== p.id
            return (
            // 当前项目和它的对话、新建入口收成一块（is-current 的底），其余项目平铺。
            // 每个项目都套同一层、只换类名：切项目时行不重建，双击改名的第二下才落在同一个元素上
            <div key={p.id} className={`project-group${current ? ' is-current' : ''}`}>
            {/* 这里左键没被别的手势占，鼠标拖和触控板横滑都能用 */}
            <SwipeRow
              pointer
              data-project-id={p.id}
              onRemove={(restore) => void removeProject(p.id, restore)}
              className={`project-item${p.id === activeProjectId ? ' active' : ''}${missingProjectIds.includes(p.id) ? ' is-missing' : ''}${offCanvasIds.has(p.id) ? ' is-offcanvas' : ''}`}
              data-tip={[label, p.path, offCanvasIds.has(p.id) && tr('misc.project.offCanvasTip')].filter(Boolean).join('\n')}
              // 只切项目，不清提醒。setActiveProject 原来会顺手把该项目**全部**终端的
              // 提醒清掉，而这一下只会把其中一个标签摆到眼前——别的标签里那个卡在
              // 权限确认框上的 CLI 就此没了任何指示。真正落地的那个终端由
              // TerminalView 的 focusin → clearAttention 逐个清（切标签会让它拿到
              // 输入焦点），够用且精确。详见 projectsSlice.ts 的说明。
              onClick={(e) => {
                if (e.detail > 1 || (e.target as Element).closest('button, input')) return
                beforeRename.current = { id: p.id, folded: p.id === activeProjectId && foldedProjectId === p.id }
                clickProject(p.id)
              }}
              onDoubleClick={(e) => {
                if ((e.target as Element).closest('button, input')) return
                if (beforeRename.current?.id === p.id) setFoldedProjectId(beforeRename.current.folded ? p.id : null)
                setEditingProject({ id: p.id, mode: 'name' })
              }}
              onContextMenu={(e) => {
                // 行内改名框里右键要的是编辑菜单（复制 / 粘贴…），不是项目菜单——放行给 ui/EditContextMenu
                if ((e.target as HTMLElement).closest('input, textarea')) return
                e.preventDefault()
                setProjMenu({ x: e.clientX, y: e.clientY, id: p.id })
              }}
            >
              <ProjectPrefix />
              {editingProject?.id === p.id ? (
                <InlineNameInput
                  className="project-rename"
                  // 改显示名时预填显示名；改文件夹时预填**目录名**（那才是要改的东西）；
                  // 回归命令预填已设的那条（没设就是空，留空提交 = 回落到 package.json 推断）
                  initial={
                    editingProject.mode === 'folder'
                      ? baseName(p.path)
                      : editingProject.mode === 'testCmd'
                        ? (p.testCmd ?? '')
                        : p.name
                  }
                  placeholder={
                    editingProject.mode === 'testCmd' ? tr('settings.sidebar.testCmdPlaceholder') : undefined
                  }
                  // 回归命令是要落进 preflight 返回、再由集成工程师报给用户去跑的一行命令，200 字够写任何 npm/pnpm/make 组合；
                  // 没上限的话一段粘错的日志也会被存成「命令」
                  maxLength={editingProject.mode === 'testCmd' ? 200 : undefined}
                  // 改磁盘目录名：失焦 = 取消（组字中点走、或没按回车就点走，都不该动磁盘）；其余失焦即提交（现状）
                  blur={editingProject.mode === 'folder' ? 'cancel' : 'commit'}
                  // 显示名沿用主进程的老上限 60；回归命令 / 文件夹名不是「名字」，不套这个上限
                  max={editingProject.mode === 'name' ? 60 : Infinity}
                  // SwipeRow 用 pointer 事件做横滑删除，不挡住就会一边打字一边把行滑走
                  onMouseDown={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onCommit={(val) => {
                    const mode = editingProject.mode
                    setEditingProject(null)
                    if (mode === 'name') {
                      void renameProject(p.id, val)
                      return
                    }
                    if (mode === 'testCmd') {
                      void setProjectTestCmd(p.id, val)
                      return
                    }
                    const cur = baseName(p.path)
                    if (!val.trim() || val === cur) return
                    startFolderRename(p.id, val)
                  }}
                  onCancel={() => setEditingProject(null)}
                />
              ) : (
                <ProjectName name={p.name} path={p.path} />
              )}
              {missingProjectIds.includes(p.id) && editingProject?.id !== p.id && (
                <span className="ui-chip ui-chip--warn project-missing-chip" data-tip={tr('misc.project.missingTip')}>
                  {tr('misc.project.missingBadge')}
                </span>
              )}
              <button type="button" className="project-disclosure"
                aria-expanded={expanded}
                aria-label={tr(expanded ? 'settings.sidebar.foldProject' : 'settings.sidebar.expandProject', { name: p.name })}
                onClick={(e) => { e.stopPropagation(); if (e.detail < 2) clickProject(p.id) }}>
                <ChevronRightIcon size={12} aria-hidden="true" />
              </button>
              <span className="project-actions">
                {missingProjectIds.includes(p.id) && (
                  <button
                    className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
                    data-tip={tr('misc.project.relocate')}
                    onClick={(e) => {
                      e.stopPropagation()
                      void relocateProject(p.id)
                    }}
                  >
                    <FolderOpenIcon size={12} />
                  </button>
                )}
                <button
                  className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
                  data-tip={tr('settings.sidebar.openTerminal')}
                  onClick={(e) => {
                    e.stopPropagation()
                    useStore.getState().touchProject(p.id)
                    void openTerminal({ projectId: p.id })
                  }}
                >
                  <TerminalIcon size={12} />
                </button>
                <button
                  className="icon-btn ui-btn ui-btn--icon ui-btn--sm"
                  data-tip={tr('settings.sidebar.removeTip')}
                  onClick={(e) => {
                    e.stopPropagation()
                    void removeProject(p.id)
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </span>
              <ProjectStatus spec={spec} label={label} />
            </SwipeRow>
            <MotionDisclosure open={expanded} id={`project-chats-${p.id}`}>
              <SessionList projectId={p.id} groupKey={p.id} rows={allOpen.get(p.id) ?? NO_SESSIONS}
                allOpen={allOpen.get(p.id)} tabStates={tabStates} activateProject={activateOwner} />
              <div className="session-create-actions" data-project-actions={p.id} role="group" aria-label={tr('teamUi.bot.createInProject', { name: p.name })}>
                <button type="button" className="session-create" data-project-new-chat
                  onClick={() => void useStore.getState().openAgentPane({ projectId: p.id, manualRoleChoice: true })}>
                  <MessageIcon size={14} aria-hidden="true" /><span>{tr('settings.sidebar.newChat')}</span>
                </button>
                <button type="button" className="session-create" aria-haspopup="dialog" data-bot-entry="split"
                  onClick={() => showBotEntry({ projectId: p.id })}>
                  <UsersIcon size={14} aria-hidden="true" /><span>{tr('teamUi.bot.newBot')}</span>
                </button>
              </div>
            </MotionDisclosure>
            </div>
            )
          })}
          {spaces.length > 1 && othersCount > 0 && (
            <div className="sp-others">{tr('spaces.othersN', { n: othersCount })}</div>
          )}
        </div>
      </div>
      {activeProject && (
        <div className={`sidebar-section tree-section${filesOpen ? ' open' : ''}`}>
          {/* 文件 / 版本收进底部折叠区，默认收起（D2A）。**收起只是藏起来、不卸载**（display:none，同 .ws-keep 的做法）：
              卸载会丢文件树的滚动位置和选中态，Git 页签的刷新状态也一并没了 */}
          <button type="button" className="sidebar-files-toggle" aria-expanded={filesOpen} onClick={toggleFiles}>
            <ChevronDownIcon size={12} className="sidebar-files-chev" />
            <span>{tr('settings.sidebar.filesToggle')}</span>
          </button>
          <div className="sidebar-files-body" style={{ display: filesOpen ? undefined : 'none' }}>
            <WorkspacePanel project={activeProject} />
          </div>
        </div>
      )}
      <SidebarFoot />
      {projMenu && (
        <CanvasContextMenu
          x={projMenu.x}
          y={projMenu.y}
          items={projectMenuItems(projMenu.id, (id, mode) => setEditingProject({ id, mode }))}
          onClose={() => setProjMenu(null)}
        />
      )}
    </aside>
  )
}
