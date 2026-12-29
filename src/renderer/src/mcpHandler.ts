import {applyAutoOpen} from './features/plugins/autoOpenPanel'
import {botToolPaneMatch,botToolPluginIds,botToolMountFor} from './features/projectBot/botToolCaller'
import { openArtifact, refreshArtifact } from './features/canvas/openArtifact'
import { paneForFile } from './features/canvas/media'
import {parseFavoriteRoute} from '../../shared/browserFavorites'
import { cleanGoal } from '../../shared/turnGoal'
import { clampName } from '../../shared/names'
// MCP 工具执行器（渲染层）：主进程把 AI 的调用转过来，这里落到 store action 再回结果。
//
// 上下文自动解析：调用方终端的 ptyId（PTY env 注入）→ 反查它挂在哪个 Frame / 哪个节点，
// 所以 AI 调 canvas_open_html 时不用指定 frame，产出直接开在「它自己所在的那个 Frame」里。
import { useStore } from './store'
import { visibleFrameIdsOf } from './features/spaces/useSpaceView'
import { spaceName } from './store/spacesSlice'
import { resolveSpaceId, spaceOfFrame } from '../../shared/spaces.ts'
import { teamBudgetOf, teamModeOf } from './features/canvas/teamMode'
import { checkBatch } from './features/team/batchSpec'
import { loadPluginRoles, parsePluginRoleId } from './features/team/pluginRoles'
import { askForBatch, askInTurn, type BatchDecision, type BatchRequest } from './features/team/batchRequest'
import { statusIdOf } from './features/status/botActivity'
import { uniqueRoleName } from './features/team/teamDnd'
import { autoReleaseVerdict, batchEstimateUsd, memberDelegationRefusal, rootOf, sliceOf, stillOnTask, subtreeOf, MAX_TEAM_DEPTH } from './features/team/delegation'
import { botPlace, clearedNote, crewInSight, crewRefusal, crewRow, crewStatusNote, declinedNote, foldedDocs, isolateWriters, nameClash, namesElsewhere, noSuchMember, oneToStop, openCrew, spawnedNote, STOP_WHO, stopWho, treeBlocker, uncommittedCount, untilListed, upstreamOf, waitingCrew, withoutBotCrews, writersRefusal } from './features/team/botDispatch'
import { stopMembers } from './features/team/teamStop'
import { t } from './i18n.ts'
import { picksOwnModel } from '../../shared/agentIds'
import { priceTableStale } from '../../shared/modelPrice'
import { expandTemplate } from '../../shared/teamTemplates'
import { asOnCard, memberModels, pickTeamCli } from './features/team/teamCli'
import { harnessModelFor } from './features/team/harnessModel'
import { probeTeamReadiness } from './features/team/teamCliProbe'
import { readLastCli } from './features/agentChat/pickCli'
import { isSettled, keepWaiting } from './features/team/agentAge'
import { deliveredOf, deliveredHint } from '../../shared/teamFindings'
import { fmtCost, fmtTokens, shownCost } from '../../shared/teamCost'
import { parseRoster, recentSummary, type WaitingPick } from '../../shared/teamRoster'
import { isolationOf, worktreePath, worktreeBranch, worktreeHint, belongsToProject } from '../../shared/teamWorktree'
import { teamPlacementOf, placementMark, isolatedRelOf } from '../../shared/teamPlacement'
import { BOARD_REL } from '../../shared/board'
import { projectRootOf } from '../../shared/roleWorktree'
import { todosOfFrame } from '../../shared/todoOwner'
import { briefFor } from './features/team/brief'
import { collectLeaves } from './layout'
import { panelCaller } from './features/plugins/autoOpenTarget'
import { openPanelAt } from './features/plugins/autoOpenPanel'
import { flashDockTab, openPluginForChat, panelOpenDecision } from './features/agentChat/pluginPanelEntry'
import { dockPanelOf, dockTabsOf, sidePanelPresent } from './features/agentChat/pluginDock'
import { DOCK_PLAN } from './features/agentChat/dockState'
import { userPanels } from '../../shared/pluginPanelSurface'
import { shelfHasPanel } from './features/agentChat/RetainedDockPage'
import { shelfOwner } from './features/agentChat/shelfOwner'
import { describePluginForList, pluginListHint } from './pluginListView'
import { fileUrlOf, isWebFile } from './store/shared'
import { safeArtifactPath, artifactPathFromFileUrl } from '../../shared/artifactPath'
import type { CanvasFrame, CanvasNode } from './store/canvasSlice'
import type { PaneState } from './layout'
import type { DirEntry } from '../../shared/types'
import type { SessionBrief } from '../../shared/agentChat'
import { askForSecret } from './features/workspace/secretRequest'
import { vaultStateForUse } from './features/workspace/vaultCheck'
import { liveMaximizedNode } from './store/canvas/selectors'
import { contentStat } from './store/canvas/nodeCap'
import { runCanvasSnapshot, snapshotBlockedReason } from './features/canvas/snapshotRun'
import { dispatchQuestion, emitDispatch } from './features/agentChat/shelfDispatchBus'
import { emitTurnOutput, makeCanvasOutput } from './features/agentChat/turnOutputs.ts'
import { runWikiTool } from './mcpWikiTools.ts'
import { openInShelf, shelfWebTarget } from './features/agentChat/shelfWeb.ts'
import { PRODUCT_NAME } from '../../shared/brand.ts'

interface Ctx {
  botConversation?:import('../../shared/botConversation.ts').BotConversationKey
  /** 团队派生的会话自报的角色名。有值 = 调用方确实是成员（不是猜的） */
  teamRole?: string
  ptyId?: string
  /** 主进程受管会话租约提供的内部身份，不是 CLI resumeId */
  agentSessionId?: string
  /** 启动前已存在的 agent leaf，覆盖首轮 sessionId 尚未写回的窗口 */
  agentLeafId?: string
  /** Existing canvas agent node; independent of split-pane leaf identity. */
  agentNodeId?: string
  project?: string
  /** 宿主替上级派的（P2b）：只有主进程的派活桥会填（team:hostSpawn），模型调工具填不进 ctx。
   *  handoff = 交活被验收后按角色卡 handoffTo 叫人；after = 同一批里等的人被验收了，起待开工的那几个 */
  hostTrigger?: 'handoff' | 'after' | 'user'
}

/** 告诉用户去哪儿看派出去的人：那段对话右侧有「协作」页的就说它 —— 项目 Bot 的对话一直有，普通对话只在画布上有。
 *  终端派的、分屏里的普通对话没有那一页，走项目的右键菜单（画布的 Frame、分屏侧栏的项目都有） */
const crewPlace = (ctx: Ctx): string =>
  ctx.agentSessionId && (ctx.botConversation || useStore.getState().viewMode === 'canvas') ? '这段对话右侧的「协作」' : '项目右键菜单里的「项目协作看板」'

/**
 * 这次 MCP 调用是不是团队派生的 agent 发起的。
 *
 * **判据是事实，不是猜测**：`EAS_TEAM_ROLE` 由 `mcpEnv` 在起会话时注入，
 * 只有 `owner:'team'` 的会话才有（见 main/agentChat/session.ts 那行）。
 *
 * 此前这里是靠「这个 cwd 下有没有活的 team 会话」反推的，注释里也承认会误伤 ——
 * 当时的论证是「误伤无害：那种时候主 agent 本来也派不了活（限流闸会先拒）」。
 * **那个论证只对 team_spawn 成立。** 2026-08-19 隔离环境实测撞到：
 * `team_send` 恰恰要在「有 agent 在跑」时用，而那正是误伤必然发生的时刻 ——
 * 主 agent 想给成员追加一条指令，被自己的拦截挡了回来，返回
 * 「你是团队里的一个 agent —— 不能给别人追加指令」。100% 挡住合法调用。
 *
 * 换成注入之后那条猜测就不需要了：注入是进程级的，app 重启会杀掉所有会话，
 * 所以升级之后活着的会话必然都带着这个变量。漏放的唯一情形是老 shim +
 * 新 app，那时 team_spawn 还有限流闸兜着，而 team_send 顶多被多用一次。
 */
function isTeamOwnedCaller(ctx: Ctx): boolean {
  return !!ctx.teamRole
}

/** 把「AI 放进画板的文件」汇到对话的这一轮产出物（回复末尾的产出物图标）。
 *  不再另挂状态栏待审阅：对应会话窗口已经直接展示产出。这里随这一轮的历史落盘。 */
function recordOutput(ctx: Ctx, absPath: string, frameId: string, nodeId: string, reused: boolean): void {
  if (!ctx.agentSessionId) return
  // 只记「新增到画板」的：复用已有节点不算（makeCanvasOutput 返回 null）
  const o = makeCanvasOutput(absPath, { frameId, nodeId, reused })
  if (o) {emitTurnOutput(ctx.agentSessionId, o);if(ctx.botConversation)window.api.agentChat.noteOutput(ctx.agentSessionId,o)}
}

/* AI 把产物放进 Frame 之后一律不抢镜头：不切视图、不移视野、不选中 —— 用户自己从对话底部的「会话文件」/
   每次回复末尾的「本次产出」/ 灵动岛 / 手机端导航过去，免得打断他在别处的操作。
   这是 openArtifact 的**默认行为**，所以下面调它时什么都不用传。
   显式的 canvas_focus_node / canvas_maximize_node 是 AI 被要求导航，走自己的路径，不在此列。
   （2026-11-24 起：后台空间里放了新内容，不再往状态栏塞「新内容」提醒 —— 状态栏只显示对话 / 终端自己的运行 / 完成 / 等你。） */
function spaceInfoOf(s: ReturnType<typeof useStore.getState>, vis: Set<string>, frameId: string): { space: string; inActiveSpace: boolean } {
  const id = spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces)
  const sp = s.spaces.find((x) => x.id === id) ?? s.spaces[0]
  return { space: spaceName(sp), inActiveSpace: vis.has(frameId) }
}

/** 项目 Bot 的派工落点，**只给 team_* 三个工具用**：窗格不在画布上（分屏里、切走了）、或者是它的成员在往下派时，
 *  resolveFrame 会说找不到。画布类工具照旧走 resolveFrame —— 往哪块画布放东西不能靠猜 */
function botFrame(at: { projectId?: string; cwd?: string }): { frameId: string; nodeId?: string; projectPath: string } | null {
  const s = useStore.getState()
  return botPlace(at, s.projects, s.canvas.frames)
}

// 显式调用身份必须定位到真实节点；失效身份不能借同项目/活动 Frame 兜底。
function resolveFrame(ctx: Ctx): { frameId: string; nodeId?: string; projectPath: string } | null {
  const s = useStore.getState()
  if (ctx.agentNodeId) {
    // Phone-created nodes carry their own pane before materialization. An explicit
    // node is authoritative: never search another node by session or project.
    const leaves = s.tabs.flatMap((t) => collectLeaves(t.root))
    for (const frame of s.canvas.frames) {
      const node = frame.nodes.find((candidate) => candidate.id === ctx.agentNodeId)
      if (!node) continue
      if (ctx.agentLeafId && node.leafId !== ctx.agentLeafId) return null
      const pane = node.leafId ? leaves.find((leaf) => leaf.id === node.leafId)?.pane : node.pane
      if(ctx.botConversation&&frame.projectId!==ctx.botConversation.projectId)return null
      if (ctx.botConversation?!botToolPaneMatch(pane,ctx.botConversation):(pane?.kind !== 'agent' || (pane.sessionId && pane.sessionId !== ctx.agentSessionId))) return null
      const project = s.projects.find((candidate) => candidate.id === frame.projectId)
      return { frameId: frame.id, nodeId: node.id, projectPath: project?.path ?? ctx.project ?? '' }
    }
    return null
  }
  if (ctx.agentLeafId || ctx.agentSessionId || ctx.ptyId) {
    const leaves = s.tabs.flatMap((t) => collectLeaves(t.root))
    const leaf = ctx.agentLeafId
      ? leaves.find((l) => l.id === ctx.agentLeafId && (ctx.botConversation?botToolPaneMatch(l.pane,ctx.botConversation):l.pane.kind === 'agent' &&
          (!l.pane.sessionId || l.pane.sessionId === ctx.agentSessionId)))
      : leaves.find((l) => ctx.agentSessionId
          ? l.pane.kind === 'agent' && l.pane.sessionId === ctx.agentSessionId
          : l.pane.kind === 'terminal' && l.pane.ptyId === ctx.ptyId)
    // 显式启动 leaf 已移除/换会话时，绝不转认其他节点。
    if (ctx.agentLeafId && !leaf) return null
    for (const f of s.canvas.frames) {
      const n = f.nodes.find((x) => leaf
        ? x.leafId === leaf.id
        // 自带 pane 的内存节点可能尚未 materialize；有 leafId 时只认 live leaf。
        // 磁盘存档不保留内部 sessionId，resumeId 不能作为调用身份。
        : !ctx.agentLeafId && !!ctx.agentSessionId && !x.leafId &&
          x.pane?.kind === 'agent' && x.pane.sessionId === ctx.agentSessionId)
      if (n) {
        if(ctx.botConversation&&f.projectId!==ctx.botConversation.projectId)return null
        const proj = s.projects.find((p) => p.id === f.projectId)
        return { frameId: f.id, nodeId: n.id, projectPath: proj?.path ?? ctx.project ?? '' }
      }
    }
    // A split Bot need not already have a canvas node. Its authenticated key + live pane
    // can address its ONE project frame, never an active/nearest/foreign frame fallback.
    if(ctx.botConversation&&leaf&&botToolPaneMatch(leaf.pane,ctx.botConversation)){
      const project=s.projects.find(p=>p.id===ctx.botConversation!.projectId)
      const frames=s.canvas.frames.filter(f=>f.projectId===ctx.botConversation!.projectId&&!f.parentId)
      if(project&&ctx.project&&belongsToProject(ctx.project,project.path)&&frames.length===1)return {frameId:frames[0].id,projectPath:project.path}
    }
    return null
  }
  // **调用方说了自己在哪个项目，就信它。**
  //
  // ctx.project 来自 mcpEnv 注入的 EAS_PROJECT（我们自己写进去的，可信）。
  // 此前这里直接跳到 activeProjectId，把它当成最后一个兜底字符串用 ——
  // 后果是：一个没有 ptyId 的调用方（agentChat 会话走的就是这条路）问 team_status，
  // 拿到的是**用户当时正看着的那个 Frame** 的项目，而不是它自己所在的项目。
  // 于是去读了别人家的 .plans/team.json，报「没有派活记录」，而记录就在自己项目里躺着。
  // 2026-08-19 在隔离环境里跑功能验证时抓到：ctx.project 是 terminal，
  // 它却定位到了「命运呐」。
  //
  // **相等判断不够 —— 隔离 agent 的 EAS_PROJECT 是它那棵工作树的路径**
  // （`<项目>/.worktrees/<批次>-<role>`，见 team_spawn 里 agentCwd = r.absPath；
  // session.ts 拿 opts.cwd 去 mcpEnv，注进去的就是它）。
  // 那个路径不等于任何已注册项目的 path，于是 byCtx 必然 undefined，
  // 静默回落到「用户当时正看着的那个 Frame」——
  // 2026-08-19 的 ae03989 修的正是这个失明，当天晚些的 42d4b80（worktree）
  // 又把它的前提打掉了：**两个 commit 单独看都对，合起来错**（.plans/silent-fail S-01）。
  //
  // 后果不止是「读错 .plans」：safePath 的 allow 列表是 [ctxProject, projectPath]，
  // 认错项目 = 把一个跟它毫无关系的项目目录整个加进这个 agent 的可读写白名单。
  // 所以这里用 belongsToProject（工作树也算这个项目），不是字符串相等。
  const byCtx = ctx.project
    ? s.canvas.frames.find((f) => {
        if (f.parentId) return false
        const path = s.projects.find((p) => p.id === f.projectId)?.path
        return !!path && belongsToProject(ctx.project as string, path)
      })
    : undefined
  // **认不出来时不要回落到「用户正看着的」那个项目。** 调用方明确说了自己在哪
  // （ctx.project 是我们自己注入的，可信），认不出来说明那个项目没有 Frame ——
  // 那就该说找不到，而不是拿另一个项目顶上：顶上的后果是往别人的画布上加节点、
  // 读别人的 .plans、把别人的目录加进白名单。
  const vis = visibleFrameIdsOf(s)
  const fallback =
    byCtx ??
    (ctx.project
      ? undefined
      : s.canvas.frames.find((f) => !f.parentId && vis.has(f.id) && f.projectId === s.activeProjectId) ??
        s.canvas.frames.find((f) => !f.parentId && vis.has(f.id)))
  if (!fallback) return null
  const proj = s.projects.find((p) => p.id === fallback.projectId)
  return { frameId: fallback.id, projectPath: proj?.path ?? ctx.project ?? '' }
}

// 密钥请求弹窗的「请求来自」上下文：哪个项目、哪个节点在要。
// **项目名取自 ctx（EAS_PROJECT，我们注入的、不可伪造）/ 所在 Frame，绝不让 AI 自报** ——
// 不然它能谎称来自别的项目骗用户点解锁。origin 是发起请求的画布节点标题（node.name）。
function secretRequestContext(ctx: Ctx): { project?: string; origin?: string } {
  const s = useStore.getState()
  const loc = resolveFrame(ctx)
  const frame = loc ? s.canvas.frames.find((f) => f.id === loc.frameId) : undefined
  let project = frame ? s.projects.find((p) => p.id === frame.projectId)?.name : undefined
  if (!project && ctx.project) {
    project = s.projects.find((p) => !!p.path && belongsToProject(ctx.project as string, p.path))?.name
  }
  const node = loc?.nodeId && frame ? frame.nodes.find((n) => n.id === loc.nodeId) : undefined
  return { project, origin: node?.name }
}

// 路径白名单：只允许项目目录内（防止把 ~/.ssh/id_rsa 之类渲染出来）
function safePath(input: string, projectPath: string, ctxProject?: string): string {
  return safeArtifactPath(input, projectPath, ctxProject, window.api.platform)
}

// nodeId 全局唯一（uid('cnode')），所以 AI 只用给 node_id，不必再指定 frame。
// frame:null 表示这是个自由节点（不属于任何 Frame，用户从知识库拖出来的只读预览）。
function findNode(nodeId: string): { frame: CanvasFrame | null; node: CanvasNode } | null {
  for (const f of useStore.getState().canvas.frames) {
    const node = f.nodes.find((n) => n.id === nodeId)
    if (node) return { frame: f, node }
  }
  const free = useStore.getState().canvas.freeNodes.find((n) => n.id === nodeId)
  return free ? { frame: null, node: free } : null
}

// 按 leafId 取当前 pane：终端节点可能已被切成图片/代码/网页，kind 得看实时 pane
function paneOfLeaf(leafId: string): PaneState | undefined {
  for (const t of useStore.getState().tabs) {
    const leaf = collectLeaves(t.root).find((l) => l.id === leafId)
    if (leaf) return leaf.pane
  }
  return undefined
}

// 给 AI 看的节点描述：类型 + 可读标题（它据此决定聚焦/关闭谁）
/** 某个 Frame 当前的节点 id 集合（用来算「这次开完挤掉了谁」） */
function idsOfFrame(frameId: string): Set<string> {
  const f = useStore.getState().canvas.frames.find((x) => x.id === frameId)
  return new Set(f?.nodes.map((n) => n.id) ?? [])
}

function describeNode(n: CanvasNode): Record<string, unknown> {
  let kind = 'unknown'
  let title = n.name ?? ''
  if (n.leafId) {
    kind = 'terminal'
    const pane = paneOfLeaf(n.leafId)
    if (pane && pane.kind !== 'terminal') kind = pane.kind
    if (!title) title = kind === 'terminal' ? '终端' : ''
  } else if (n.component) {
    kind = 'component:' + n.component.type
  } else if (n.pane) {
    kind = n.pane.kind
    if (!title) {
      const p = n.pane as { filePath?: string; url?: string | null; title?: string }
      // 网址只给到路径：`?token=…` 这类参数不跟着画布清单交给模型（看画布对新 agent 不用点头，P2d）
      title = p.title || p.filePath?.split('/').pop() || p.url?.split(/[?#]/)[0] || ''
    }
  }
  return { id: n.id, kind, title, x: n.x, y: n.y, w: n.w, h: n.h }
}

// canvas_snapshot 落地后 CanvasStage 才会挂载 .canvas-viewport（见 App.tsx：只有
// viewMode==='canvas' 才渲染 <CanvasStage/>）。切视图触发的是一次 React 渲染，
// 不会在下一行同步生效，轮询到出现为止，比赌固定帧数稳（首次挂载可能比切换慢）。
async function waitForCanvasViewport(maxMs = 1000): Promise<Element | null> {
  const first = document.querySelector('.canvas-viewport')
  if (first) return first
  const start = Date.now()
  while (Date.now() - start < maxMs) {
    await new Promise((r) => requestAnimationFrame(r))
    const el = document.querySelector('.canvas-viewport')
    if (el) return el
  }
  return null
}

// stamp = snapshotTarget 写的完整时间戳（YYYYMMDD-HHmmss，见 src/main/fileAccess/snapshotPaths.ts），
// 转成人读得懂的样子，不要把原始文件名甩给用户
function humanStamp(stamp: string): string {
  const m = stamp.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/)
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : stamp
}

// 找一个项目下最新的一张快照。目录按天分层（screenshot/<YYYY-MM-DD>/），文件名自带
// 完整时间戳 + 当日序号（snapshotTarget 的约定）——从最新日期目录开始找，
// 撞到第一个有 png 的目录就是最新，不用把所有日期目录都扫一遍。
// 序号没有补零：字符串直接比较在两位数序号出现时会错（"...-10.png" < "...-9.png"），
// 必须拆成 stamp + 数字序号分别比。
async function latestSnapshotIn(projectPath: string): Promise<{ path: string; stamp: string } | null> {
  const root = projectPath.replace(/\/$/, '') + '/screenshot'
  let dateDirs: DirEntry[]
  try {
    dateDirs = await window.api.fs.readDir(root)
  } catch {
    return null // 目录都不存在 = 这个项目还没拍过任何快照
  }
  const dates = dateDirs
    .filter((d) => d.isDir && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
    .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
  for (const dd of dates) {
    let files: DirEntry[]
    try {
      files = await window.api.fs.readDir(dd.path)
    } catch {
      continue
    }
    let best: { path: string; stamp: string; n: number } | null = null
    for (const f of files) {
      if (f.isDir) continue
      const m = f.name.match(/^(\d{8}-\d{6})-(\d+)\.png$/i)
      if (!m) continue
      const stamp = m[1]
      const n = parseInt(m[2], 10)
      if (!best || stamp > best.stamp || (stamp === best.stamp && n > best.n)) {
        best = { path: f.path, stamp, n }
      }
    }
    if (best) return { path: best.path, stamp: best.stamp }
  }
  return null
}

/** team_status 的等待模式挂多久。**必须比主进程那层短** ——
 *  链路是 shim（15 分钟）> 主进程 mcpBridge（10 分钟）> 这里。
 *  排在最里面的那层要先醒，否则外层先超时，返回的就是一条没有信息的报错，
 *  而不是「等了 8 分钟，它们还在跑」。 */
const TEAM_WAIT_MS = 8 * 60 * 1000
const TEAM_POLL_MS = 2000

type Args = Record<string, unknown>

async function runTool(tool: string, args: Args, ctx: Ctx): Promise<unknown> {
  const s = useStore.getState()

  if (tool === 'canvas_get_state') {
    const cur = resolveFrame(ctx)
    const vis = visibleFrameIdsOf(s)
    return {
      viewMode: s.viewMode,
      maximized: liveMaximizedNode(s)?.nodeId ?? null,
      currentFrameId: cur?.frameId ?? null,
      currentNodeId: cur?.nodeId ?? null,
      frames: s.canvas.frames.map((f) => ({
        id: f.id,
        name: f.name,
        isSub: !!f.parentId,
        collapsed: f.collapsed,
        project: s.projects.find((p) => p.id === f.projectId)?.path ?? null,
        ...spaceInfoOf(s, vis, f.id),
        nodes: f.nodes.map(describeNode)
      })),
      // 不属于任何 Frame 的自由模块（用户从知识库拖出来的只读预览）；node_id 一样能聚焦/最大化/关闭/重命名
      freeNodes: s.canvas.freeNodes.map(describeNode)
    }
  }

  if (tool === 'canvas_snapshot') {
    // 和拍照按钮同一套「选中工作区 → 项目」判定（见 CanvasStage.tsx 的 snapProject）——
    // 故意不用 resolveFrame(ctx)：那算的是「调用方终端挂在哪个 Frame」，是猜；
    // 这里必须是用户在画板上真选中的，猜错项目会把图写进别人的目录。
    const fid =
      s.canvasSel.find((k) => k.startsWith('f:'))?.slice(2) ??
      s.canvasSel.find((k) => k.startsWith('n:'))?.split(':')[1]
    const frame = fid ? s.canvas.frames.find((f) => f.id === fid) : undefined
    const project = frame?.projectId ? s.projects.find((p) => p.id === frame.projectId) : undefined
    // canvasSel 不只被用户点选改动——canvas_maximize_node 最大化某个模块时会顺手把它换成
    // 那个模块所在的 Frame（这是有意为之，见 canvasSlice.ts setMaximizedNode 的注释：为了让
    // 滚轮正确路由到内容），还原最大化也不会把它换回来。审查复现过一条真实路径：用户选中 A →
    // agent 为了给用户看东西调 canvas_maximize_node 打开 B 的某个节点 → 还原 → 此后任何一次
    // canvas_snapshot 都会静默存进 B——用户从没点过 B。canvasSelFromMaximize 就是防这个的：
    // 只要 canvasSel 最后一次变化是最大化的副作用（不是 setCanvasSel/toggleCanvasSel/
    // clearCanvasSel 这类真实选中手势），一律当没有真实选中处理，不能因为"凑巧解得出项目"
    // 就相信它。
    if (!project || s.canvasSelFromMaximize) {
      return {
        taken: false,
        hint: s.canvasSelFromMaximize
          ? '当前的画布选中状态是「最大化模块」操作遗留下来的，不代表用户真的点过这个工作区' +
            '（有可能是你自己或之前调用 canvas_maximize_node 时顺带换掉的）。' +
            '告诉用户先在画板上点一下某个工作区（Frame 标题栏或其中的模块），再重新调用这个工具——不要自己猜一个项目。'
          : '用户还没在画板上选中一个工作区，不知道该把快照存进哪个项目。' +
            '告诉用户先在画板上点一下某个工作区（Frame 标题栏或其中的模块），再重新调用这个工具——不要自己猜一个项目。'
      }
    }

    // 用户那边正开着「拍完要不要清掉标记」的确认框时不能拍：那个弹窗 portal 在
    // document.body 上、z-index 3500，藏浮层的 16 条规则够不着它（相机按钮有 disabled
    // 挡这一下，MCP 这条路原来没有对应守卫）。等他处理完再说。
    const blocked = snapshotBlockedReason()
    if (blocked) {
      return {
        taken: false,
        hint: blocked + '告诉用户先在画板上把那个确认框处理掉（保留 / 清掉），再重新调用这个工具。'
      }
    }

    if (s.viewMode !== 'canvas') s.setViewMode('canvas')
    const el = await waitForCanvasViewport()
    if (!el) throw new Error('画板视口还没准备好，请重试一次')

    // 藏浮层 / 等两帧 / 量 rect / 落盘 与相机按钮共用同一份实现（snapshotRun.ts）：
    // 那里的 .snapshotting 是引用计数的，两条路同时拍也不会互相把浮层提前放出来。
    // 正在编辑的便签也在那里收尾（先把文字写回 shape 再卸载，别让这次编辑白打）。
    const res = await runCanvasSnapshot(el, project.path)
    if (!res.ok || !res.path) throw new Error(res.error ?? '快照失败')
    useStore.getState().setLastSnapshot({ path: res.path, projectId: project.id, at: Date.now() })
    // 只在用户明确设过「每次都清」时才清标记——这是他自己的既有选择，agent 拍的这张同样算数；
    // 没设过、或设的是「每次都留」都不碰标记，agent 这条路不弹「清不清」的确认框（那是按钮专属的 UI）
    const pref = (await window.api.prefs.get()).clearShapesAfterSnapshot
    let shapesCleared = 0
    if (pref === 'clear') {
      // 清了几个要如实报出去：clearShapes 明确「不做撤销」，而用户当初勾「记住 + 清掉」
      // 时的语境是「**我**按快门时」，不是「agent 拍照时」。返回值不提这件事的话，
      // agent 连告诉用户一句「你的标记被这次拍照清掉了」的依据都没有。
      shapesCleared = useStore.getState().canvas.shapes.length
      useStore.getState().clearShapes()
    }
    return {
      taken: true,
      path: res.path,
      project: project.name,
      shapesCleared,
      ...(shapesCleared > 0
        ? {
            hint:
              `用户设过「拍完清掉标记」，所以这次顺带把画板上的 ${shapesCleared} 个标记清掉了（不可撤销）。` +
              '在回复里跟用户说一句，别让他以为标记还在。'
          }
        : {})
    }
  }

  if (tool === 'canvas_latest_snapshot') {
    const rawProject = String(args.project ?? '').trim()
    let projectPath: string
    let projectName: string
    if (rawProject) {
      // 只认注册过的项目根，不做前缀/模糊匹配——agent 传来的应该是 canvas_get_state
      // 里 frames[].project 那个原样路径，不该猜它「大概是哪个项目」
      const norm = rawProject.replace(/\/$/, '')
      const proj = s.projects.find((p) => p.path.replace(/\/$/, '') === norm)
      if (!proj) throw new Error(`不是已注册的项目：${rawProject}——先用 canvas_get_state 查实际的项目路径`)
      projectPath = proj.path
      projectName = proj.name
    } else {
      const loc = resolveFrame(ctx)
      if (!loc?.projectPath) throw new Error('没有当前活动项目，也没有传 project 参数——先问清楚要看哪个项目')
      projectPath = loc.projectPath
      projectName = s.projects.find((p) => p.path === projectPath)?.name ?? projectPath
    }

    const found = await latestSnapshotIn(projectPath)
    if (!found) {
      return {
        found: false,
        project: projectName,
        hint:
          `「${projectName}」这个项目下还没有任何画板快照。可以建议用户拍一张` +
          '（画板工具条的相机按钮），或者你自己调 canvas_snapshot（需要用户已经在画板上选中这个工作区）。'
      }
    }
    return { found: true, project: projectName, path: found.path, takenAt: humanStamp(found.stamp) }
  }

  if (tool === 'canvas_focus_node' || tool === 'canvas_maximize_node' || tool === 'canvas_close_node' || tool === 'canvas_rename_node') {
    // 还原最大化不需要 node_id
    if (tool === 'canvas_maximize_node' && args.restore) {
      s.setMaximizedNode(null)
      return { restored: true }
    }
    const nodeId = String(args.node_id ?? '')
    if (!nodeId) throw new Error('缺少 node_id（先用 canvas_get_state 查）')
    const hit = findNode(nodeId)
    if (!hit) throw new Error(`找不到节点 ${nodeId}`)
    if (s.viewMode !== 'canvas') s.setViewMode('canvas')
    const frameId = hit.frame?.id // undefined = 自由节点

    if (tool === 'canvas_focus_node') {
      if (frameId) s.focusCanvasNode(frameId, nodeId)
      else s.focusFreeNode(nodeId)
      return { focused: nodeId, frameId: frameId ?? null }
    }
    if (tool === 'canvas_maximize_node') {
      // 后台空间的节点：先切到它所在的空间（切空间会还原已有的最大化），否则全屏是空白
      if (frameId) s.ensureSpaceForFrame(frameId)
      else {
        const n = s.canvas.freeNodes.find((x) => x.id === nodeId)
        if (n) s.setActiveSpace(resolveSpaceId(n.spaceId, s.spaces))
      }
      s.setMaximizedNode(frameId ? { frameId, nodeId } : { nodeId })
      return { maximized: nodeId }
    }
    if (tool === 'canvas_rename_node') {
      const name = clampName(String(args.name ?? '')) // 先归一化 + 截断再判空；返回的是实际写入的名字
      if (!name) throw new Error('缺少 name')
      if (frameId) s.renameNode(frameId, nodeId, name)
      else s.renameFreeNode(nodeId, name)
      return { renamed: nodeId, name }
    }
    // canvas_close_node：终端一律不给关（自由节点不可能是终端，天然跳过这条）。
    // AI 判断不了里面有没有在跑的活，关错代价太大（用户已因误删终端吃过亏）
    if (hit.node.leafId) {
      const pane = paneOfLeaf(hit.node.leafId)
      if (!pane || pane.kind === 'terminal') {
        throw new Error('终端节点不允许由 AI 关闭，请让用户手动关')
      }
    }
    if (frameId) s.removeNode(frameId, nodeId)
    else s.removeFreeNode(nodeId)
    return { closed: nodeId }
  }

  if (tool === 'canvas_tidy_frame' || tool === 'canvas_new_terminal' || tool === 'canvas_add_note') {
    const loc = resolveFrame(ctx)
    const frameId = String(args.frame_id ?? '') || loc?.frameId
    if (!frameId) throw new Error('画布里还没有 Frame')
    const frame = s.canvas.frames.find((f) => f.id === frameId)
    if (!frame) throw new Error(`找不到 Frame ${frameId}`)
    // 整理 / 新终端 / 便签同样不替用户切视图（口径同 openArtifact 的默认值）

    if (tool === 'canvas_tidy_frame') {
      s.tidyFrame(frameId)
      return { tidied: frameId, nodes: frame.nodes.length }
    }
    if (tool === 'canvas_new_terminal') {
      // AI 代开：不弹确认框（只有用户发起的才弹），文件夹缺失就明说让 AI 知道
      let missingPath: string | null = null
      await s.addTerminalNode(frameId, undefined, { background: true, quietMissing: true, onMissing: (p) => { missingPath = p } })
      if (missingPath) throw new Error(`没能新开终端：项目文件夹不存在（${missingPath}）。它可能被删除、改名或移动了，或在没插上的磁盘里；请让用户在界面里处理这个项目文件夹。`) // i18n-allow: 发给 AI 的原文
      const after = useStore.getState().canvas.frames.find((f) => f.id === frameId)
      const added = after?.nodes[after.nodes.length - 1]
      return { opened: added?.id ?? null, frameId }
    }
    // 便签贴在 Frame 右侧外，已有的往下顺延，不互相盖
    const text = String(args.text ?? '').trim()
    if (!text) throw new Error('缺少 text')
    const nx = frame.x + frame.w + 24
    let ny = frame.y
    // 便签落在 Frame 自己所在的空间（后台 Frame 也一样），避让只看同一空间的物件
    const noteSpace = spaceOfFrame(frameId, s.canvas.frames, s.projects, s.spaces)
    const sameSpace = s.canvas.shapes.filter((sh) => resolveSpaceId(sh.spaceId, s.spaces) === noteSpace)
    while (sameSpace.some((sh) => Math.abs(sh.x - nx) < 8 && Math.abs(sh.y - ny) < 8)) ny += 110
    s.addShape({ type: 'sticky', x: nx, y: ny, w: 190, h: 96, text, color: String(args.color ?? '') || undefined }, noteSpace)
    return { noted: text, at: { x: nx, y: ny } }
  }

  // ── 插件：列表 + 开面板（2026-10-13）──────────────────────────────────────────
  // 三家 CLI 共用这一份（eas-term MCP 对 Claude / Codex / omp 都在）。面板是 UI，和「工具有没有接进这条对话」无关：
  // 开面板不接工具，所以 plugin_list 如实标出「已接在当前对话」，不让 AI 以为开了面板就有工具。
  if (tool === 'plugin_list' || tool === 'plugin_open_panel') {
    const all = (await window.api.plugins.list()).filter((p) => p.cli === 'eas' && p.enabled !== false)
    const st = useStore.getState()
    const caller = panelCaller(st.canvas.frames, ctx)
    if (!caller) throw new Error('调用方节点已失效，请从当前对话重新打开。')
    const leafId = caller.leafId
    const agentLeaf = (() => {
      const tab = st.tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
      const pane = tab ? collectLeaves(tab.root).find((l) => l.id === leafId)?.pane : undefined
      return tab && pane?.kind === 'agent' ? { tabId: tab.id, pane } : undefined
    })()
    const botLeaf=leafId?st.tabs.flatMap(t=>collectLeaves(t.root)).find(l=>l.id===leafId&&botToolPaneMatch(l.pane,ctx.botConversation)):undefined
    const botMount=botLeaf&&ctx.botConversation?botToolMountFor(ctx.botConversation,{leafId:botLeaf.id,nodeId:ctx.agentNodeId}):undefined
    const botView=botMount&&ctx.botConversation?await window.api.projectBots.readToolConversation(ctx.botConversation,botMount):undefined
    const botIds = ctx.botConversation && botView?.ok ? botToolPluginIds(ctx.botConversation, botView.value, ctx.agentSessionId) : null
    const ownBot = botIds !== null
    if (ctx.botConversation ? !ownBot : leafId && (!agentLeaf || (agentLeaf.pane.sessionId && agentLeaf.pane.sessionId !== ctx.agentSessionId))) throw new Error('调用方对话已变更，不能打开其他会话的面板。')
    const agentPane = agentLeaf?.pane
    // 普通会话按 pane；Bot 只读经 main 证明仍活着的本会话插件状态。
    const boundIds = agentPane?.pluginIds ?? botIds ?? []
    // 这条对话的 CLI：pane.cli 是用户钉的那个，没钉就取不到（attachable 此时不按 CLI 过滤；三家 CLI 现在都在验证名单里）
    // 「开着」= 画布上有这个面板节点，或（P2）这条对话的侧面板里有它的页签（没关、没移到画布；收起成窄轨也算——面板仍挂着）
    const callingFrame = resolveFrame(ctx)?.frameId
    const openSet = new Set(st.canvas.frames.flatMap((f) => f.nodes.filter((n) => {
      const p = n.component?.type === 'plugin-panel' ? n.component.props : undefined
      return p && (p.dockOf ? p.dockOf === leafId : f.id === callingFrame)
    })).map((n) => `${n.component?.props?.pluginId}\u0000${n.component?.props?.panelId}`))
    const personalShelf=leafId && st.viewMode==='canvas' && agentPane && shelfOwner(st,leafId,!agentPane.owner)
    for (const t of dockTabsOf(all, agentPane?.pluginIds ?? [], agentPane?.dock)) if(!personalShelf || shelfHasPanel(personalShelf.leafId,t.id))openSet.add(`${t.id}\u0000${t.panelId}`)
    const describe = (p: (typeof all)[number]) => describePluginForList(p, { boundIds, cli: agentPane?.cli, openSet })
    if (tool === 'plugin_list') {
      return {
        plugins: all.map(describe), total: all.length, attachedToThisChat: boundIds,
        hint: pluginListHint({ total: all.length, inChat: !!agentPane || ownBot, bot: ownBot })
      }
    }
    const pluginId = String(args.pluginId ?? '')
    const plugin = all.find((p) => p.id === pluginId)
    if (!plugin) throw new Error(`没有开启的插件「${pluginId}」。先用 plugin_list 拿 id。`)
    const panels = userPanels(plugin.panels)
    if (panels.length === 0) throw new Error(`插件「${plugin.displayName}」没有面板可开（它只提供工具）。`)
    const panelId = args.panelId ? String(args.panelId) : undefined
    if (panelId && !panels.some((p) => p.id === panelId)) throw new Error(`插件「${plugin.displayName}」没有面板「${panelId}」，可用：${panels.map((p) => p.id).join('、')}`)
    // 先走统一的开面板入口（P2 Task 13，spec 7.7）：这条对话已接、要开的就是它的停靠面板 → 落到对话右侧的页签（分屏里的对话也能用，不要 Frame）；
    // 只有落到画布的才需要 Frame。AI 开的不算用户主动：不传 reveal，窄形态只闪分段、不把用户正在打字的对话藏起来（Ruling 10）。
    // 对话身份同 resolveFrame：pane 已换了会话（sessionId 对不上）就不认，退回旧路径（那边同样会拒）
    const ref = agentLeaf && leafId && (!agentLeaf.pane.sessionId || agentLeaf.pane.sessionId === ctx.agentSessionId)
      ? { tabId: agentLeaf.tabId, leafId: leafId, cwd: agentLeaf.pane.cwd } : undefined
    // 执行清单（P2 Task 14，spec 7.9）：这条对话的侧面板出现时，清单是侧面板的固定首页签——点名开它就切到清单页签并闪一下
    // （AI 开的不算用户主动：窄形态只闪分段不切走），不在画布上另开一个清单面板节点。侧面板没出现时照旧（画布旁开）
    if (pluginId === 'eas:execution-plan' && ref && personalShelf) {
      flashDockTab(ref.leafId, DOCK_PLAN)
      return { opened:true,location:'workbar',...describe(plugin),note:'执行清单位于这条对话右侧的工作栏。后台请求不会替用户展开。' }
    }
    if (pluginId === 'eas:execution-plan' && ref && sidePanelPresent(all, boundIds)) {
      flashDockTab(ref.leafId, DOCK_PLAN)
      return { opened: true, location: 'conversation-tab', ...describe(plugin), note: '执行清单位于这条对话的「清单」标签；后台请求不会切走聊天。没有进行中的清单时，标签会在建立清单后出现。' }
    }
    const plan = ref ? await panelOpenDecision(ref.leafId, pluginId, panelId) : 'canvas'
    const loc = plan === 'canvas' ? resolveFrame(ctx) : null
    if (plan === 'canvas' && !loc) throw new Error('找不到这条对话所在的 Frame，开不了面板')
    const project = loc?.projectPath || ctx.project || ''
    const k = ref
      ? await openPluginForChat({ ...ref, cwd: project || ref.cwd }, pluginId, panelId)
      : ownBot
        ? await applyAutoOpen({pluginId,panelId:panelId??panels.find(p=>p.autoOpen)?.id??panels[0].id,project,
            agentLeafId:ctx.agentLeafId,agentNodeId:ctx.agentNodeId,agentSessionId:ctx.agentSessionId,botConversation:ctx.botConversation},plugin)
        : await openPanelAt(pluginId, { leafId: ctx.agentLeafId, project }, panelId)
    if (k === 'none') throw new Error('面板没能打开')
    const location = k === 'tab' || k === 'dock-back' ? (personalShelf ? 'workbar' : 'conversation-tab') : 'canvas'
    const where = location === 'workbar' ? '面板已在本对话右侧工作栏的「插件」中就绪，不会自动展开。'
      : location === 'conversation-tab' ? '面板已在本对话的插件标签中就绪，不会自动切走聊天。'
      : k === 'canvas-focus' ? '面板之前被移到了画布上，已提示原节点。' : '面板位于调用方的画布中。'
    const requested = panelId ?? dockPanelOf(plugin) ?? panels[0]?.id
    if (requested) openSet.add(pluginId + '\u0000' + requested)
    return { opened: true, location, ...describe(plugin), note: boundIds.includes(pluginId) ? where : where + '注意它的工具没有接进这条对话。' }
  }

  if (tool === 'todo_list') {
    const where = resolveFrame(ctx)
    if (!where) return { boards: [], note: '找不到你所在的 Frame，读不到待办' }
    const boards = todosOfFrame(where.frameId, s.canvas.todos ?? [], s.canvas.frames).map((b) => ({
      title: b.title || '待办',
      items: b.items.map((it) => ({
        title: it.title,
        body: it.body || undefined,
        done: it.done
      }))
    }))
    const open = boards.reduce((n, b) => n + b.items.filter((i) => !i.done).length, 0)
    return {
      boards,
      open,
      note:
        boards.length === 0
          ? '这个 Frame 里没有待办清单（清单按位置归属，摆在哪个 Frame 里就属于哪个）'
          : '只读：做完哪条就在回答里说清楚，由用户自己勾。'
    }
  }

  if (tool === 'board_read') {
    // 协同板（main/git/collabBoard.ts 现算、落在项目的 .eas/board.md）——起会话时系统提示
    // 里附的是那一刻的快照，这里读的是当前最新的一份，所以**先刷新再读**：别人这会儿
    // 可能已经动了同一处文件，模型改文件前应该拿到这份实时的，而不是启动时那张旧照片。
    //
    // **返回普通对象，不自己拼 `{ content: [...] }`** —— 跟 `todo_list` 同一套路，
    // 交给 `mcp/eas-mcp.mjs` 的通用封装统一 `JSON.stringify`。此前自己拼过一次
    // content 数组，被 eas-mcp.mjs 的通用封装又包了一层，模型收到的是转义过的
    // 嵌套 JSON 字符串而不是板文本身——2026-09-06 协调者裁定改回这条老路。
    const where = resolveFrame(ctx)
    const projectPath = where?.projectPath || ctx.project || ''
    if (!projectPath) throw new Error('找不到你所在的项目，读不了协同板')
    await window.api.board.refresh(projectPath)
    const { text, ledgers } = await window.api.board.read(projectPath)
    // 各分支台账的尾部（分支名 → 文本；板上有的和磁盘上留着的（会话已停的分支也在，集成工程师
    // 要的正是它们），头部由 app 维护，看「## 记录」段有没有内容）。**只在 `ledgers === true` 时带回** —— 集成工程师合并前靠它看目标分支的
    // 「合并注意」条目；写码角色每次读板不该为集成工程师付这份 token。
    const wantLedgers = args.ledgers === true
    return {
      board: text || '',
      ...(wantLedgers ? { ledgers } : {}),
      note: text ? undefined : '协同板是空的：这个项目现在没有活跃分支。',
      // **归一到项目根，且路径常量从 shared/board 来。** 板只有一份，在项目根的
      // `.eas/` 下（两个 handler 自己也都 projectRootOf 过一遍）。这里若原样回
      // `projectPath`，角色会话拿到的是它那棵 worktree 底下一个并不存在的路径 ——
      // 模型照着去 cat 就是 ENOENT，而它读到的板内容其实是对的。
      path: `${projectRootOf(projectPath)}/${BOARD_REL}`
    }
  }

  if (tool === 'board_note') {
    // 台账按**调用方的 cwd** 定位（ctx.project 是起会话时注进 MCP 环境的 cwd —— session.ts
    // 里 `mcpEnv({ project: opts.cwd })`，角色会话跑在 worktree 里时就是 worktree 路径）。
    // 不能用 resolveFrame 的 projectPath —— 那是项目根，会把每条分支的记录都写到「主工作区」去。
    const cwd = ctx.project || resolveFrame(ctx)?.projectPath || ''
    if (!cwd) throw new Error('找不到你所在的目录，写不了台账')
    if (typeof args.note !== 'string') throw new Error('note 必须是字符串')
    const note = args.note.trim()
    if (!note) throw new Error('缺少 note')
    // branch 传了但不是字符串 → 报错，不静默退回「自己那条」：主工作区里那会写到不该写的地方
    if (args.branch !== undefined && args.branch !== null && typeof args.branch !== 'string')
      throw new Error('branch 必须是字符串')
    const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim() : undefined
    const r = await window.api.board.note(cwd, note, branch)
    if (!r.ok) throw new Error(r.error)
    return { rel: r.rel }
  }

  if (tool === 'merge_preflight' || tool === 'repo_impact') {
    // 集成工程师的两个只读工具（主进程 main/git/mergeTools.ts 现算，不动工作区）。
    // 项目定位与 board_read 同一手法：先按调用方终端所在 Frame，再回落到 ctx.project。
    // 主进程那边会自己 projectRootOf —— 角色会话跑在 worktree 里时传上去的是 worktree 路径，
    // 预检算的仍是整个仓库的主干与分支。返回普通对象，交给 eas-mcp.mjs 统一 JSON.stringify。
    const where = resolveFrame(ctx)
    const projectPath = where?.projectPath || ctx.project || ''
    if (!projectPath) throw new Error('找不到你所在的项目')
    if (tool === 'merge_preflight') {
      const branch = String(args.branch ?? '').trim()
      if (!branch) throw new Error('缺少 branch')
      const r = await window.api.merge.preflight(projectPath, branch)
      if (!r.ok) throw new Error(r.error)
      return r
    }
    // 只收非空字符串：模型偶尔会塞 null / 数字 / 空串进数组，全滤掉了才算「空」
    const files = Array.isArray(args.files)
      ? (args.files as unknown[]).filter((f): f is string => typeof f === 'string' && !!f.trim())
      : []
    if (!files.length) throw new Error('files 不能为空')
    const r = await window.api.merge.impact(projectPath, files)
    if (!r.ok) throw new Error(r.error)
    return r
  }

  if (tool === 'canvas_list_frames') {
    const vis = visibleFrameIdsOf(s)
    return {
      frames: s.canvas.frames.map((f) => ({
        id: f.id,
        name: f.name,
        isSub: !!f.parentId,
        project: s.projects.find((p) => p.id === f.projectId)?.name ?? null,
        ...spaceInfoOf(s, vis, f.id),
        nodes: f.nodes.length
      })),
      current: resolveFrame(ctx)?.frameId ?? null
    }
  }

  if (tool === 'set_turn_goal') {
    // 只对 AI 对话会话有意义：灵动岛按会话 id 取标题（AgentChatView 每轮开始先用用户的话占位，这里改写得更准）
    const goal = cleanGoal(args.goal)
    if (!ctx.agentSessionId) return { ok: false, next: '只有 AI 对话会话需要设置目标，终端不用。' }
    if (!goal) return { ok: false, next: '目标是空的：请用一句话写出这一轮要做成什么。' }
    s.setPtyGoal(ctx.agentSessionId, goal, 'ai')
    return { ok: true, goal }
  }

  if (tool === 'notify') {
    const msg = String(args.message ?? '')
    const loc = resolveFrame(ctx)

    if (isTeamOwnedCaller(ctx)) {
      return {
        notified: false,
        message: msg,
        next:
          '你是团队里的一个 agent，系统通知留给主 agent 发 —— 五个人各响一次会把用户的提示区淹掉。' +
          '干完了就把结论写进你的 findings.md，用户在协作看板上看得到你的状态。'
      }
    }

    // 复用「任务完成」提醒的那个信号（flagAttention）：标题栏铃铛 + Sidebar 项目徽标 +
    // 画布抽屉呼吸点与右上角气泡 + 看板卡片 + 提示音 + 灵动岛通知卡。
    //
    // **这里几乎总是在终端「还在跑」的时候被调到**——agent 调工具那一刻 spinner 正转着。
    // 那些面判的是 `ProjectRow.attn`（有几个终端 ∈ attentionPtys），不是
    // `top !== 'running'`；后者曾短暂是判据，结果就是本工具打了标记却一处都不亮。
    // 为什么可以直接判 attn 而不怕「陈旧标记」误显示：进 runningPtys 的唯一入口是
    // uiSlice 的 setPtyRunning(ptyId, true)，它在同一次 set 里就把该 pty 从
    // attentionPtys 摘掉（连 ptyApproval / approvalSentAt 一起），而早退判据
    // `if (has === running) return s` 排在那段清除之前 —— 清除只发生在
    // 「非运行 → 运行」那一次跃迁上。所以一个还在 runningPtys 里的 pty 带着 attention，
    // 只可能是它跑起来**之后**被打上的，也就是本工具或 onBell，不可能是上一轮的残留。
    // AI 对话会话（天生没有 EAS_PTY_ID）：提醒就该落在这个会话自己身上（它在通知系统里是「任务 id」，见 status/machine.ts 的 locate）。
    // 以前这里只认终端叶子，对话调用 notify 要么一处不亮，要么把同 Frame 里无关的终端点亮（2026-10-15 状态栏审计 C3）。
    if (ctx.agentSessionId) {
      s.flagAttention(ctx.agentSessionId)
      return { notified: true, message: msg }
    }
    const leafIds = new Set(
      s.canvas.frames
        .find((f) => f.id === loc?.frameId)
        ?.nodes.map((n) => n.leafId)
        .filter(Boolean) as string[]
    )
    let flagged = 0
    for (const t of s.tabs) {
      for (const l of collectLeaves(t.root)) {
        if (l.pane.kind !== 'terminal') continue
        if (ctx.ptyId ? l.pane.ptyId === ctx.ptyId : leafIds.has(l.id)) {
          s.flagAttention(l.pane.ptyId)
          flagged++
        }
      }
    }
    return { notified: flagged > 0, message: msg }
  }

/**
 * 这段警告必须跟着每一条「用 eas-secret 跑」的指引走。
 *
 * 实测过的坑：当前终端里没有这个变量（这正是要用 eas-secret 的场景），
 * agent 照抄 `-- curl -H "Bearer $API_KEY"` 时，**外层 shell 会先把 $API_KEY 吃成空**，
 * 子命令收到的是 `Bearer `，服务返 401，agent 于是严格按指引调 report_secret_invalid，
 * 用户被要求重填一个完全正确的 key —— 唯一一条会让用户认定「这功能是坏的」的路径。
 * 值只在子进程里存在，所以引用它的那一层必须是子进程自己的 shell。
 */
const SHELL_TRAP =
  `值只在被包裹的那条命令里存在。**命令里如果要引用 $变量，必须让子进程自己展开**：\n` +
  `  对的：eas-secret run --vars API_KEY -- sh -c 'curl -H "Authorization: Bearer $API_KEY" ...'\n` +
  `  错的：eas-secret run --vars API_KEY -- sh -c "curl -H \\"Bearer $API_KEY\\" ..."  ← 双引号会被外层 shell 先吃掉，变成空\n` +
  `命令自己读环境变量的（aws / gh / docker 这类）直接写就行，不用管这条。`

// ── 密钥柜三件套 ──
  //
  // **详细规则全在这三个分支的返回值里，不在工具 description 里。**
  // description 是常驻成本（每个会话的 tools/list 都要发一遍，不管用不用得上密钥），
  // 返回值只有真的走到密钥场景才付。所以那边只留一句触发条件，
  // 「怎么做、红线是什么、下一步」这些字全部放在这儿按需给。
  if (tool === 'secret_check') {
    const vars = (Array.isArray(args.vars) ? args.vars : []).map((v) => String(v ?? '').trim()).filter(Boolean)
    // 真检查而不是展示态：信任设备首用验证前 status() 说「已解锁」，照它放行会白跑一次（见 vaultCheck.ts）
    const initial = await vaultStateForUse(window.api.secrets)
    if (initial.needsUnlock) {
      // 解锁弹窗带上「哪个项目 / 哪个节点 / 本次要检查哪些密钥」——它信息最少，尤其需要上下文
      const unlocked = await askForSecret({ name: '解锁密钥柜', vars, purpose: '继续检查本次任务所需的密钥；解锁不会授权额外的密钥组。', mode: 'unlock', ...secretRequestContext(ctx) }, ctx.agentSessionId ?? ctx.ptyId)
      if (!unlocked.saved) return { ready: false, locked: true, next: unlocked.reason ?? '用户取消解锁，请停止索要密钥。' }
    }


    // ── 不带参数 = 列出柜里有什么 ────────────────────────────────────────
    //
    // 为什么要有这条：带 vars 的那半是**按变量名查**，agent 得先猜一个名字。
    // 用户存的是 MY_ALIYUN_AK，agent 猜 ALIYUN_ACCESS_KEY_ID —— 查不到，
    // 于是走 missing 分支去弹窗要，而用户明明刚存过。用户的原话是
    // 「存入的时候 LLM 读不到」，根子就在这儿：**agent 从来没机会知道柜里叫什么。**
    //
    // 列出来的是元数据：组名、备注、变量名。**永远不含值**（secrets:list 这条 IPC
    // 本身就拿不到值，值只走 secrets:reveal 和主进程直接注入 PTY 两条路）。
    // 备注是用户写给 agent 看的「什么场景用哪条」，所以面板里那个输入框
    // 也照实写明了它会给 AI 看。
    if (!vars.length) {
      const st = await window.api.secrets.status()
      if (!st.configured) {
        return { locked: false, entries: [], next: '用户还没启用密钥柜。需要凭证就用 request_secret 弹 GUI 让他填。' }
      }
      if (st.locked) {
        // **这条必须说死。** 锁着时 secrets:list 返回空数组，跟「柜里真没有」
        // 长得一模一样 —— agent 一旦当成后者，就会去弹窗要一个已经存着的密钥，
        // 那正是这个功能最让人恼火的失败方式。
        return {
          locked: true,
          entries: [],
          next:
            '密钥柜锁着，现在看不到里面存了什么。请再调用 secret_check 唤起解锁弹窗。\n' +
            '**不要因为这里是空的就断定柜里没有**，更不要去 request_secret 弹窗要 —— ' +
            '他很可能早就存好了。'
        }
      }
      const credential = await window.api.secrets.has([], ctx.agentSessionId ?? ctx.ptyId)
      const list = await window.api.secrets.list()
      const entries = list.map((it) => ({
        name: it.name,
        note: it.note,
        vars: it.vars.map((v) => v.varName),
        // 文件型（SSH 私钥 / .p8）用法完全不同，不标出来 agent 会当成普通变量去 $ 引用
        files: it.vars.filter((v) => v.file).map((v) => v.varName),
        readable: it.vars.every((v) => v.readable),
        autoInject: it.autoInject
      }))
      return {
        locked: false,
        entries,
        hasCredential: credential.hasCredential,
        next: !credential.hasCredential ? '这个节点没有取密钥的凭证，请重新打开节点。' : entries.length
          ? '按备注挑出对得上你这次场景的那条，再 secret_check({vars:[...]}) 确认这个终端能不能直接用。' +
            '**柜里确实没有对得上的，才用 request_secret。**'
          : '柜子是空的。需要凭证就用 request_secret 弹 GUI 让用户填，别让他把密钥贴进对话。'
      }
    }

    const r = await window.api.secrets.has(vars, ctx.agentSessionId ?? ctx.ptyId)
    const ready = r.vars.filter((v) => v.inThisTerminal).map((v) => v.varName)
    const inVaultOnly = r.vars.filter((v) => v.inVault && !v.inThisTerminal)
    const missing = r.vars.filter((v) => !v.inVault).map((v) => v.varName)
    const broken = r.vars.filter((v) => v.inVault && !v.readable).map((v) => v.varName)

    // 指引按情况给，能不给就不给 —— 全都齐了的时候只回一个字段
    let next: string
    if (!r.hasCredential) {
      next = '这个节点没有取密钥的凭证，请重新打开节点后重试。'
    } else if (missing.length) {
      next =
        `密钥柜里没有 ${missing.join('、')}。\n` +
        // 存量用户绝大多数把 key export 在 .zshrc 里，那种情况密钥柜是空的但终端里其实有。
        // 不给这条自查，agent 就会去弹窗要一个用户早就配好的 key。
        `先确认一下是不是用户自己在 shell 配置里配过（这条不会打印值）：\n` +
        `  sh -c 'test -n "$${missing[0]}" && echo HAVE || echo NONE'\n` +
        `真没有的话用 request_secret 弹 GUI 让用户填 —— ` +
        '**别让他把密钥贴进对话**（会永久留在会话记录里，也会上行到模型那边），' +
        '也别去 cat .env / 翻配置文件找。成对的凭证一次把 vars 写全。'
    } else if (broken.length) {
      next = `${broken.join('、')} 在这台机器上解不开（密钥库可能是从别的机器同步来的），让用户重新录入。`
    } else if (inVaultOnly.length) {
      const g = r.groups[0]
      next =
        `柜里有，但**你这个终端启动时没带上它**（进程的环境变量在启动那一刻就定死了）。` +
        `不用开新终端，用包装命令直接跑：\n` +
        `  eas-secret run --vars ${inVaultOnly.map((v) => v.varName).join(',')} -- <你原本要跑的命令>\n` +
        SHELL_TRAP +
        (r.locked ? '\n另外密钥柜现在锁着，请再调用 secret_check 唤起解锁弹窗后再跑。' : '')
    } else {
      next = '都能直接用，照常跑。'
    }
    return {
      // ready 的含义是「现在就能直接写 $VAR」，所以必须是**全都注入到本终端**。
      // 原来写成「柜里有就 true」，于是会出现 ready:true 配 inThisTerminal:[] 的自相矛盾，
      // agent 照着 ready 直接用变量，拿到空值。
      ready: r.vars.length > 0 && r.vars.every((v) => v.inThisTerminal),
      inVault: !missing.length && !broken.length,
      inThisTerminal: ready,
      hasCredential: r.hasCredential,
      needsWrapper: inVaultOnly.map((v) => v.varName),
      missing,
      next
    }
  }

  if (tool === 'report_secret_invalid') {
    const credential = await window.api.secrets.has([], ctx.agentSessionId ?? ctx.ptyId)
    if (!credential.hasCredential) throw new Error('这个节点没有取密钥凭证，请重新打开节点')
    const vars = (Array.isArray(args.vars) ? args.vars : []).map((v) => String(v ?? '').trim()).filter(Boolean)
    const detail = String(args.detail ?? '').trim()
    if (!vars.length) throw new Error('vars 必填：哪些变量看起来不对')
    if (!detail) throw new Error('detail 必填：把服务返回的原话贴上，用户要靠它判断')
    const r = await askForSecret(
      {
        name: `修正：${vars.join('、')}`,
        vars,
        purpose: detail,
        mode: 'fix',
        ...secretRequestContext(ctx)
      },
      ctx.agentSessionId ?? ctx.ptyId
    )
    if (!r.saved) return { updated: false, reason: r.reason ?? '用户没有修改' }
    for (const group of r.groups ?? (r.group ? [r.group] : [])) await window.api.secrets.grantToPty(ctx.agentSessionId ?? ctx.ptyId, group, credential.credentialEpoch)
    return {
      updated: true,
      vars: r.vars,
      next:
        `用户改过了。新值同样不会给你 —— 重跑刚才那条命令验证。\n` +
        `**当前终端 env 里还是旧值**（进程启动时就定死了），必须走包装命令才拿得到新的：\n` +
        `  eas-secret run --vars ${vars.join(',')} -- <刚才那条命令>\n` +
        SHELL_TRAP
    }
  }

  // ── AI 索要密钥：弹 GUI 让用户自己填，值不经 AI ──
  if (tool === 'team_status') {
    // 项目 Bot 只看自己派出去的人（他们再往下派的也算）：同一个项目里别的对话、别的 Bot 派的不归它管
    const bot = ctx.botConversation && ctx.agentSessionId ? { id: ctx.agentSessionId, key: ctx.botConversation } : undefined
    const where = resolveFrame(ctx) ?? (bot ? botFrame({ projectId: bot.key.projectId }) : null)

    /** 这个项目里团队派生的会话。**从主进程的会话表取，不从画布节点取。**
     *  节点会被关掉而进程还在跑（owner:'team' 正是这么设计的），从节点取会让这个工具
     *  在那一刻失明 —— 主 agent 看不见它，会以为它已经结束了。2026-08-19 真机复现过。 */
    const roster = async (): Promise<SessionBrief[]> => {
      const all = await window.api.agentChat.listSessions().catch(() => [])
      return crewInSight(all, bot?.id, where?.projectPath)
    }

    /** 交活了没有。判据抽在 features/team/agentAge.ts，与协作看板同源、有单测盯着 ——
     *  面板说「已交活」而这里说「还在跑」是最难查的那种不一致。 */
    const settled = (x: SessionBrief): boolean => isSettled(x)

    let rows = await roster()

    // ── 等待模式 ──────────────────────────────────────────────────────
    // 派完活之后主 agent 面临的真问题：**没有任何完成信号会回到它手里。**
    // 不让轮询（那是白烧钱），又没有推送 —— 结果就是干完了没人知道。
    // 2026-08-19 实测过一次：agent 07:38 写完 findings，主 agent 直到 07:51
    // 被用户提醒才去查，中间 13 分钟完全空转。
    //
    // 所以给一条阻塞的路：调一次，挂到有人交活为止。**这不是轮询** ——
    // 一次调用一次返回，代价是主 agent 在这期间干不了别的，所以只在手上没别的事时用。
    //
    // 已经有人交活就立刻返回，不等 —— 有活可收的时候还挂着是纯粹的浪费。验收过的不算：那是收过的活（keepWaiting）。
    //
    // 项目 Bot 不等：它的成员交付会自己送到它手里，而它挂在这里的 8 分钟里用户没法跟它说话
    if (!bot && args.wait === true && keepWaiting(rows)) {
      const deadline = Date.now() + TEAM_WAIT_MS
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, TEAM_POLL_MS))
        rows = await roster()
        if (!keepWaiting(rows)) break
      }
    }

    // **顺便看一眼产出在不在**（错误矩阵 E-13）。只在有人交活时查 —— 还在跑的
    // 那些本来就该没有 findings，查了只会得到一堆 missing 的噪音。
    const settledRoles = rows.filter(settled).map((x) => x.role).filter((r): r is string => !!r)
    const sizes: Record<string, number | null> =
      where && settledRoles.length
        ? await window.api.agentChat
            .teamFindings(where.projectPath, settledRoles)
            .catch(() => ({}) as Record<string, number | null>)
        : {}

    const now = Date.now()
    const agents = rows.map((x) => {
      const idleMs = now - x.lastActiveAt
      return {
        role: x.role ?? '(没记角色名)',
        alive: x.alive,
        done: settled(x),
        // 「多久没动静」——对已经收尾的会话，这是「多久之前完成的」，仍然有用
        // 烧了多少。**主 agent 看得到这个数，才可能在派活时收敛规模** ——
        // 它是唯一能回答「这一批值不值」的信息，时长回答不了
        tokens: (x.tally?.tokensIn ?? 0) + (x.tally?.tokensOut ?? 0),
        // 报价优先；CLI 不报价（Codex）时给按单价表估的数，并标明是估算（shared/modelPrice.ts）
        costUsd: shownCost(x.tally).usd,
        costIsEstimate: shownCost(x.tally).estimated || undefined,
        idleSeconds: Math.round(idleMs / 1000),
        // 「跑了多久」。**停下来之后是定值**：拿 now 减的话，一个早就完成的 agent
        // 会显示一个一直在涨的数，读起来像它还在干活（面板那侧同一个坑，
        // 判据见 features/team/agentAge.ts 的 ageMsOf）
        ranSeconds: Math.round(((settled(x) ? x.lastActiveAt : now) - x.startedAt) / 1000),
        // 判据跟面板同源（features/team/agentAge.ts 的 STALL_MS），
        // 但这里给的是**给 agent 读的话**，不是给人看的标签
        // 交了活的，把「产出在不在」一并报出来 —— 光说「去读 findings 确认」不够，
        // 主 agent 大概率不会真去读；而它没写这件事我们查得到
        delivered: settled(x) && x.role ? deliveredOf(sizes[x.role] ?? null) : undefined,
        // Bot 那边按交付协议的状态说话（下面的 next 逐个写了该做什么），不给按进程猜的那套提示；under = 不是它直接派的，由谁验收
        ...(bot ? { state: x.teamTask?.state, ...(x.parentId !== bot.id ? { under: rows.find((p) => p.id === x.parentId)?.role } : {}) } : {}),
        hint: bot ? undefined : x.queued
          ? '在排队等名额，有空位就自动开工，不用重派'
          : x.recovering
          ? '刚才断了，宿主过一会儿会自动把它叫起来接着做，不用重派'
          : x.waking
          ? '这一轮说完了，它放在后台的命令还在跑，跑完会自己接着做，不用重派'
          : x.busy === true && !x.alive
          ? '正在起来，还没报到'
          : !x.alive
          ? '进程已退出。它写下的东西还在 .plans/ 里'
          : x.busy === false
            ? (x.role && deliveredHint(deliveredOf(sizes[x.role] ?? null), x.role)) ||
              '**这一轮跑完了，但不等于任务做完了** —— 去读它的 findings.md 确认：' +
                '真做完了，还是只说了一半就停下等下一条输入（实测两者在这个信号上一模一样）'
            : idleMs > 4 * 60 * 1000
              ? '超过 4 分钟没动静、而且这一轮还没跑完 —— 可能卡住或在等审批。' +
                `别替它做，告诉用户去${crewPlace(ctx)}看一眼`
              : '在跑'
      }
    })

    if (agents.length === 0) {
      // **进程都没了不等于没派过活。** 主 agent 的上下文可能被压缩过（E-11），
      // app 也可能重启过（E-12）—— 那时它对「刚才让谁去做什么」完全没有记忆，
      // 而产出就躺在 .plans/ 下没人去收。花名册是这两种情况唯一还在的线索。
      const raw = where ? await window.api.agentChat.teamRoster(where.projectPath).catch(() => null) : null
      const book = parseRoster(raw)
      const recent = recentSummary(bot
        ? { ...book, batches: book.batches.filter((b) => b.origin?.moduleId === bot.key.botId && b.origin.historyKey === bot.key.conversationId) }
        : withoutBotCrews(book, await window.api.agentChat.listSessions().catch(() => []), performance.timeOrigin), Date.now())
      return {
        agents: [],
        next: recent || (bot ? '这段对话还没派过人。' : '这个项目里没有团队派生的 agent，也没有派活记录。')
      }
    }
    const done = agents.filter((a) => a.done)
    const busy = agents.filter((a) => !a.done)
    const totTok = agents.reduce((n, a) => n + a.tokens, 0)
    const totCost = agents.reduce<number | undefined>(
      (n, a) => (a.costUsd === undefined ? n : (n ?? 0) + a.costUsd),
      undefined
    )
    const anyEstimate = agents.some((a) => a.costIsEstimate)
    const spent =
      totTok > 0
        ? `本批已烧 ${fmtTokens(totTok)} tok${totCost === undefined ? '' : ` · ${anyEstimate ? '≈' : ''}${fmtCost(totCost)}${anyEstimate ? '（含按单价估算的部分，不是账单）' : ''}`}。`
        : ''
    if (bot) {
      // 等着开工的人还没有会话，上面那张表里看不到；不说的话它会以为没派过、再派一遍。花名册跨重启留着，只认这次打开以来的
      const book = where ? parseRoster(await window.api.agentChat.teamRoster(where.projectPath).catch(() => null)) : { v: 1 as const, batches: [] }
      const mine = rows.filter((x) => x.parentId === bot.id).sort((a, b) => a.startedAt - b.startedAt)
      return { agents, next: spent + '\n' + crewStatusNote(mine.map((x) => crewRow(x, rows)), waitingCrew(book, bot.id, performance.timeOrigin)) }
    }
    return {
      agents,
      next:
        spent +
        (done.length > 0
          ? `${done.length} 个这一轮跑完了（${done.map((a) => a.role).join('、')}）—— ` +
            '去读它们的 .plans/<role>/findings.md。**先确认它真做完了** —— ' +
            'turn 结束也可能是「干了一半先说到这」，实测出现过。' +
            '**结论不一致时要显式呈现分歧**，不要替用户抹平。' +
            (busy.length > 0 ? `另外 ${busy.length} 个还在跑。` : '')
          : `${busy.length} 个都还在跑。**不要反复调这个工具轮询** —— 先去做别的；` +
            '手上确实没别的事了，就带 wait:true 再调一次，它会挂到有人交活为止。')
    }
  }

  // team_send 已搬到主进程（main/teamTools.ts，P2）：要进收件箱与消息账本，不再走 agentChat.send 直投

  if (tool === 'team_dissolve') {
    if (isTeamOwnedCaller(ctx)) {
      throw new Error('你是团队里的一个 agent —— 解散只有主 agent 能做。')
    }
    // 项目 Bot 只停自己派出去的人（他们再往下派的也一起），别的对话派的不碰；普通对话停这个项目里的，Bot 的队伍不碰
    const bot = ctx.botConversation ? ctx.agentSessionId : undefined
    const where = resolveFrame(ctx) ?? (bot ? botFrame({ projectId: ctx.botConversation!.projectId }) : null)
    const all = await window.api.agentChat.listSessions().catch(() => [])
    const crew = crewInSight(all, bot, where?.projectPath)
    /** 跟着不会再开工的人。还在等着开工的要一起作废：留着的话，他们等的人哪天又被验收了，旧的人会带着旧任务冒出来 */
    const gone = new Set<string>()
    const dropWaiting = async (id: string, pick: WaitingPick): Promise<void> => {
      if (where) for (const r of await window.api.agentChat.teamDropWaiting(where.projectPath, id, pick).catch(() => [])) gone.add(r)
    }
    // 只停一位（role，只有 Bot 的工具说明里有）：正在做的那位 → 还没开工的那位 → 最近派的那位
    const only = bot ? stopWho(args) : ''
    if (only === null) throw new Error(STOP_WHO)
    let mine = crew
    if (bot && only) {
      const { open, last } = oneToStop(all, bot, only)
      if (!open) await dropWaiting(bot, { role: only })
      const who = open ?? (gone.size ? undefined : last)
      mine = who ? [who, ...subtreeOf(who.id, all)] : []
      if (!who && !gone.size) {
        const book = where ? parseRoster(await window.api.agentChat.teamRoster(where.projectPath).catch(() => null)) : { v: 1 as const, batches: [] }
        throw new Error(noSuchMember(only, [...crew.filter((x) => x.parentId === bot).map((x) => x.role ?? x.id), ...waitingCrew(book, bot, performance.timeOrigin).map((w) => w.role)]))
      }
    } else {
      // 整队：自己名下的，和要停的每一位的上级名下的（普通对话停得到别的对话派的人，他们那边等着的也等不到了）
      for (const id of new Set([ctx.agentSessionId, ...crew.map((x) => x.parentId)])) if (id) await dropWaiting(id, {})
    }
    if (!mine.length) {
      return { dissolved: 0, next: clearedNote([...gone]) || (bot ? '你名下没有还开着的成员，不用解散。' : '这个项目里没有团队派生的 agent，不用解散。') }
    }

    // **先查产出再停进程。** 反过来的话，停掉之后再报「谁没交活」，
    // 那条信息就只能用来后悔了 —— 而这正是解散前最该看的一眼。
    const roles = mine.map((x) => x.role).filter((r): r is string => !!r)
    const sizes: Record<string, number | null> =
      where && roles.length
        ? await window.api.agentChat
            .teamFindings(where.projectPath, roles)
            .catch(() => ({}) as Record<string, number | null>)
        : {}
    // 隔离的那些，工作树里改了多少东西。**跑完了 ≠ 改了东西**：
    // 一个 agent 可能查了一圈得出「不用改」，那也是有效结论，但主 agent 得知道差别。
    // **树在哪看会话实际所在的目录，不按命名去猜**（2026-11-25）：原来回花名册找批次 id 再按小组工作树的命名拼路径，
    // 按卡建的那棵（`.worktrees/<roleId>-<id>`）名字对不上，这类成员改了多少在这里一直是看不见的
    const trees = await Promise.all(
      mine.map(async (x) => {
        if (!x.role || !where) return null
        const rel = isolatedRelOf(x.cwd, where.projectPath)
        if (!rel) return null
        const st = await window.api.agentChat.worktreeStat(where.projectPath, rel).catch(() => null)
        return st?.exists ? { role: x.role, rel, changed: st.changed } : null
      })
    )
    const treeMap = new Map(trees.filter(Boolean).map((t) => [t!.role, t!]))

    const report = mine.map((x) => ({
      role: x.role ?? '(没记角色名)',
      alive: x.alive,
      delivered: x.role ? deliveredOf(sizes[x.role] ?? null) : ('missing' as const),
      bytes: x.role ? (sizes[x.role] ?? null) : null,
      ...(x.role && treeMap.has(x.role)
        ? { worktree: treeMap.get(x.role)!.rel, changedFiles: treeMap.get(x.role)!.changed }
        : {})
    }))

    for (const r of await stopMembers(mine, 'dissolve')) gone.add(r)
    const cleared = clearedNote([...gone])

    const bad = report.filter((r) => r.delivered !== 'ok')
    return {
      dissolved: mine.length,
      agents: report,
      next:
        // **工作树一律不删。** `git worktree remove --force` 会连未提交的改动一起抹掉，
        // 而 agent 干完活多半没提交 —— 那就是把这一批的成果直接扔了。
        // 只报告、指路，删不删是人看过 diff 之后的决定。
        (treeMap.size
          ? [...treeMap.values()]
              .map((t) =>
                t.changed > 0
                  ? `\`${t.role}\` 在 \`${t.rel}/\` 改了 ${t.changed} 个文件（**没有自动合，也没删那棵树**）——` +
                    `\`git -C ${t.rel} diff\` 看它改了什么。`
                  : `\`${t.role}\` 的工作树 \`${t.rel}/\` 里没有任何改动。`
              )
              .join('\n') + '\n'
          : '') +
        (bad.length
          ? `⚠️ ${bad.length} 个**没有留下像样的产出**（${bad.map((b) => b.role).join('、')}）——` +
            '解散前最后确认一次：它们是真没做成，还是做完了没写盘。这一步跳过去就再也查不了了。\n'
          : '') +
        `已停掉 ${mine.length} 个 agent。产出都在 .plans/<role>/ 下，进程停了文件不受影响。` +
        (cleared ? `\n${cleared}` : '') +
        (only ? '' : '\n**收活时结论不一致要显式呈现分歧**，不要替用户抹平。')
    }
  }

  if (tool === 'team_spawn') {
    const allBriefs = await window.api.agentChat.listSessions().catch(() => [] as SessionBrief[])
    const caller = ctx.agentSessionId ? allBriefs.find((b) => b.id === ctx.agentSessionId) : undefined
    // 调用方是不是团队成员：环境变量（Codex / PTY 那侧）或主进程的会话记录（主进程替上级派的那条桥也走这里）
    const memberCaller = isTeamOwnedCaller(ctx) || caller?.owner === 'team'
    // 项目 Bot 的队伍（它本人派，或者它派出去的人再往下派）多守几条，规矩见 features/team/botDispatch.ts 文件头。
    // 认它只靠主进程给的身份：工具调用带的 ctx.botConversation；用户在面板上给 Bot 加人时没有它，看会话表里的 botKey
    const botKey = ctx.botConversation ?? (caller?.owner === 'bot' ? caller.botKey : undefined)
    if (caller?.owner === 'bot' && !botKey) throw new Error(t('teamUi.batch.botGone'))
    const botCrew = !!botKey || caller?.botCrew === true
    // 写码成员的树从哪拉（main/projectBot/botCrewTree.ts）：Bot 自己派的递它的键；它的成员再往下派的，沿上级链找到那个 Bot，
    // 再带上派活的是谁（via）—— 主进程会向上核对 via 真属于这个 Bot，树从 via 的分支拉
    let treeBot: (NonNullable<typeof botKey> & { via?: string }) | undefined = botKey
    if (!treeBot && memberCaller && caller?.botCrew) {
      for (let up = caller.parentId, i = 0; up && i < 6; i++) {
        const b = allBriefs.find((x) => x.id === up)
        if (b?.owner === 'bot') { if (b.botKey) treeBot = { ...b.botKey, via: caller.id }; break }
        up = b?.parentId
      }
    }
    /** 用户在面板上亲手派的：出错的话是给他看的，走词典；其余都是回给 AI 的 */
    const byUser = ctx.hostTrigger === 'user' && !ctx.botConversation
    // 成员故意不挂画布（只有隐藏窗格）：沿上级链找到编排者所在的 Frame（P2b；评审 · 正确性：不然成员一调就是「找不到 Frame」）
    let where = resolveFrame(ctx)
    for (let up = caller?.parentId, i = 0; !where && memberCaller && up && i < 4; i++) {
      where = resolveFrame({ agentSessionId: up } as Ctx)
      up = allBriefs.find((b) => b.id === up)?.parentId
    }
    if (!where && botCrew) where = botFrame({ projectId: botKey?.projectId, cwd: caller?.cwd })
    if (!where) throw new Error('找不到你所在的 Frame，没法派活')

    // ⓪ **成员往下派只按名册**（P2b 起，原来一律硬拒）：深度上限、只能派自己角色卡 delegates 里的岗位（delegation.ts）。
    //   失败模式仍是指数级的（每人再派 3 个，两层就是 9 个进程），所以：派谁写死在名册里、最多三层、
    //   自动放行要过宿主计价与三个硬上限（下面），主进程 teamIdentity 再兜一层深度。
    //   终端里的成员（PTY，没有会话记录）认不出身份：照旧拒
    if (memberCaller && !caller) {
      throw new Error('认不出你是团队里的哪一位，没法往下派。需要人手就用 team_report（type: ask）告诉上级。')
    }

    const st = useStore.getState()
    // Capture provenance BEFORE awaiting confirmation. Startup can route using only a leaf;
    // attribution is stricter: don't stamp a new chat on an unbound/stale caller.
    const dispatchNode = !memberCaller && ctx.agentSessionId && where.nodeId
      ? st.canvas.frames.find((f) => f.id === where.frameId)?.nodes.find((n) => n.id === where.nodeId)
      : undefined
    const dispatchPane = dispatchNode?.leafId
      ? st.tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.id === dispatchNode.leafId)?.pane
      : dispatchNode?.pane
    const chatOrigin = dispatchNode && dispatchPane?.kind === 'agent' && dispatchPane.sessionId === ctx.agentSessionId
      ? { moduleId: dispatchNode.id, historyKey: dispatchNode.chatId ?? dispatchNode.id }
      : undefined
    const userSeq = chatOrigin && ctx.agentSessionId ? dispatchQuestion(ctx.agentSessionId, chatOrigin) : undefined
    // 项目 Bot 派的归在这段 Bot 对话名下：会话号每次启动从 1 数，重开之后靠它认得出是谁派的
    const origin = botKey ? { moduleId: botKey.botId, historyKey: botKey.conversationId } : chatOrigin

    // ① 总闸。**事实查询，不依赖任何模型判断** —— 关着就是关着。成员往下派不看它：团队已经开着在跑了。
    //   项目 Bot 也不看：它本来就是管派工的，每次都弹确认卡就是它的闸
    if (!memberCaller && !botKey && !teamModeOf(st.canvas.frames, where.frameId)) {
      throw new Error(
        '这个项目的多 agent 开关是关的 —— 用户不想用多 agent。\n' +
          '**不要重试，也不要提议组队**，按单会话正常把这件事做完就好。\n' +
          '（用户主动问起怎么让几个 agent 一起做时，告诉用户：在项目 Frame 上右键 →「新建」→「新建 Bot」，由项目 Bot 来派。）'
      )
    }

    // ② 批次校验。一条不合格整批拒绝，别让用户看到一张荒唐的清单
    // knownRoleIds 传实际的角色卡列表 —— role_id 填了但对不上号，整批拒绝
    // 编排模板（P2b）：以模板的岗位与先后为底，agents 里同名的覆盖（shared/teamTemplates.ts）
    let agentsArg: unknown = args.agents
    if (args.template !== undefined && args.template !== '') {
      const ex = expandTemplate(args.template, typeof args.goal === 'string' ? args.goal : '', args.agents)
      if (!ex.ok) throw new Error(ex.error)
      agentsArg = ex.agents
    }
    // 插件岗位（P3 T35）：装着且启用的插件声明的岗位，现取现合 —— 不并进 st.roles（那份会存盘）
    const allRoles = [...st.roles, ...(await loadPluginRoles())]
    // 指了插件岗位、而那个插件没装 / 停用了：说清楚是哪个插件，别只回一句「role_id 不存在」（video 模板没装导演台时就走这里）
    for (const a of Array.isArray(agentsArg) ? (agentsArg as Record<string, unknown>[]) : []) {
      const rid = typeof a?.role_id === 'string' ? a.role_id : typeof a?.roleId === 'string' ? a.roleId : ''
      const pr = parsePluginRoleId(rid)
      if (pr && !allRoles.some((r) => r.id === rid)) {
        throw new Error(`「${String(a.role ?? rid)}」是插件「${pr.pluginId}」的岗位，这个插件没装或停用了。告诉用户先在插件市场装上并启用它再派；不要换个岗位硬派。`) // i18n-allow: 回给 AI 的工具结果
      }
    }
    const checked = checkBatch(
      {
        goal: args.goal,
        agents: agentsArg,
        estimateTokens: args.estimate_tokens
      },
      { knownRoleIds: allRoles.map((r) => r.id) }
    )
    if (!checked.ok) throw new Error(checked.error)
    // 项目 Bot 一次只带一批：自己派的人还没收尾就不再派新的。宿主替它接着派的、用户亲手加的不受这条限制
    if (botKey && ctx.agentSessionId && !ctx.hostTrigger) {
      const open = openCrew(ctx.agentSessionId, allBriefs)
      if (open.length) throw new Error(crewRefusal(open.map((x) => crewRow(x, allBriefs))))
    }
    // 项目 Bot 的队伍里要写文件的一律独立工作树，不看派活方写没写
    const isolated = botCrew ? isolateWriters(checked.spec.agents, (id) => allRoles.find((r) => r.id === id)) : { agents: checked.spec.agents, writers: [] }
    const spec = { ...checked.spec, agents: isolated.agents }
    // 开不出独立工作树就不派，说清原因；有没提交的改动照派，确认卡和回执里写明成员看不到
    let dirty = 0
    const lookAtRepo = async (): Promise<void> => {
      const repo = isolated.writers.length ? await window.api.git.status(where.projectPath).catch(() => null) : null
      const blocked = treeBlocker(repo)
      if (blocked) throw new Error(byUser ? t(`teamUi.batch.noTree.${blocked}`, { who: isolated.writers.join(' / ') }) : writersRefusal(blocked, isolated.writers))
      const docs = foldedDocs(repo)
      dirty = uncommittedCount(repo, docs && repo?.root ? await window.api.fs.readDir(`${repo.root}/${docs}`).then((l) => l.map((e) => e.name), () => undefined) : undefined)
    }
    // 等到点才起的那几个早就点过头，不再问一遍 git；换了一家要再弹卡的，弹之前照问（下面）
    if (ctx.hostTrigger !== 'after') await lookAtRepo()
    if (memberCaller && caller) {
      // 用户在面板上亲手指派（拖专家卡、从模板开始，P3）：名册限制不管（用户说了算），深度上限照旧
      const refusal = ctx.hostTrigger === 'user'
        ? ((caller.depth ?? 1) >= MAX_TEAM_DEPTH ? `第 ${caller.depth} 层的成员下面不能再加人（团队最多三层）` : null)
        : memberDelegationRefusal(caller, allRoles.find((r) => r.id === caller.roleId), spec.agents)
      if (refusal) throw new Error(refusal)
    }

    // ③ 弹清单等用户点头。抛异常 = 根本没弹（限流/已有一批在跑），
    //    错误信息里写清该怎么办，AI 才不会干等或反复重试。
    //
    // 「已经有一批在跑」**现算**：读真实的会话表，看这个项目里还有没有
    // owner:'team' 且活没收尾（在跑、正在起、在排队、交了等验收）的 agent。不自己存一份状态 —— 存过一版，
    // 结果 finishBatch 只在失败路径被调，派一批就永久锁死一个 Frame
    // （batchRequest.ts 文件头有完整的教训）。
    const briefs = allBriefs
    // Bot 的队伍不算：那是 Bot 在带的人，不挡用户在普通对话里另派一批
    const live = new Set(briefs.filter((x) => stillOnTask(x) && !x.botCrew).map((x) => x.id))
    // 占名额的口径同主进程 sessionBudget.countsTowardBudget：Codex 一轮一个进程，不计
    const occupying = briefs.filter((x) => x.alive && x.cli !== 'codex').length
    // 成员往下派：同一个成员一次只能有一批在跑（不再按整个项目算，不然子专员永远派不出去）。
    // 宿主替上级派的（交活触发 / 依赖满足）不受这条限制：它们本来就是这一批收尾的一部分。
    // 项目 Bot 上面已经按「自己名下」查过：同一个项目里别的对话派的人不挡它
    const alreadyRunning = ctx.hostTrigger || botKey ? false : memberCaller && caller ? allBriefs.some((b) => b.owner === 'team' && b.parentId === caller.id && stillOnTask(b)) : useStore
      .getState()
      .tabs.some((t) =>
        collectLeaves(t.root).some(
          (l) =>
            l.pane.kind === 'agent' &&
            l.pane.owner === 'team' &&
            l.pane.cwd === where.projectPath &&
            !!l.pane.sessionId &&
            live.has(l.pane.sessionId)
        )
      )
    // 名字撞了别的队伍的：不弹卡，让它换一个再来。宿主接着派的名字早就定了、用户加人时起名已经避开（ProjectBoard 的 takenRoles），都不查；
    // 项目里已经有一批在跑的也不查 —— 反正派不了，别让它白改一遍名字
    if (!ctx.hostTrigger && !alreadyRunning) {
      const taken = namesElsewhere(ctx.agentSessionId, where.projectPath, allBriefs, parseRoster(await window.api.agentChat.teamRoster(where.projectPath).catch(() => null)), performance.timeOrigin)
      const own = spec.agents.map((a) => a.role)
      const clash = own.filter((r) => taken.includes(r)).map((r) => [r, uniqueRoleName(r, [...taken, ...own])] as const)
      if (clash.length) throw new Error(nameClash(clash, agentsArg !== args.agents))
    }
    // 每个成员用哪家：显式 > 角色卡钉的 > 备选 > prefer > 上次用的，只挑装了且登录了的（teamCli.ts）。
    // **起之前就得定**：指定了没装的 CLI，后台成员会停在没人看得见的安装页上
    const readiness = await probeTeamReadiness()
    const lastUsed = readLastCli()
    const picks = spec.agents.map((a) => {
      const card = a.roleId ? allRoles.find((r) => r.id === a.roleId) : undefined
      return pickTeamCli({ explicit: a.cli, roleKind: card?.kind, roleFallback: card?.fallback, prefer: a.prefer, lastUsed }, readiness)
    })
    const stuck = spec.agents.filter((_, i) => !picks[i].cli).map((a) => a.role)
    if (stuck.length) {
      throw new Error(
        `本机没有能用的 CLI 给 ${stuck.join('、')}（Claude / Codex / TAVO harness 都没装或没登录）。` +
          '告诉用户先装好并登录一家，再派；不要换个参数重试。'
      )
    }
    const models = memberModels(spec.agents, picks, {
      card: (id, cli) => allRoles.find((r) => r.id === id)?.model?.[cli],
      follow: picks.some((p) => picksOwnModel(p.cli)) ? await harnessModelFor(caller) : undefined
    })

    // 宿主计价（P2b）：按岗位的单次预算 + 下派额度算，不信模型自报的 estimate_tokens
    const est = batchEstimateUsd(allRoles, spec.agents)
    // 成员往下派：已批预算内 + 名册内 + 硬上限内 → 自动放行，不弹卡（D7）；否则弹卡给用户，写明为什么要问
    let auto = false
    let memberAsk: BatchRequest['memberAsk']
    let remaining: number | undefined
    // 用户亲手指派一律弹确认卡（花钱的事每次都过目），不走自动放行
    if (memberCaller && caller && ctx.hostTrigger !== 'user' && alreadyRunning) throw new Error('你派出去的上一批还在跑，等它们交付再派下一批。')
    if (memberCaller && caller && ctx.hostTrigger !== 'user' && botCrew) {
      // 项目 Bot 的队伍不自动放行：答应过用户每次派工都让他点头
      memberAsk = { who: caller.role ?? caller.id, why: 'bot' }
    } else if (memberCaller && caller && ctx.hostTrigger !== 'user') {
      const rosterNow = parseRoster(await window.api.agentChat.teamRoster(where.projectPath).catch(() => null))
      const sliceUsd = rosterNow.batches.find((b) => b.id === caller.batchId)?.agents.find((a) => a.role === caller.role)?.budgetUsd
      const root = rootOf(caller.id, allBriefs)
      const autoCount = rosterNow.batches.filter((b) => b.auto && b.parentId && rootOf(b.parentId, allBriefs) === root).length
      const fb = teamBudgetOf(st.canvas.frames, where.frameId)
      const frameOver = fb.usd !== undefined && (await window.api.agentChat.teamSpendTotal(where.projectPath).catch(() => 0)) - fb.base >= fb.usd
      const v = autoReleaseVerdict({ caller, briefs: allBriefs, sliceUsd, estimateUsd: est.total, newCount: spec.agents.length, autoCount, priceStale: priceTableStale(Date.now()), frameOver })
      if (v.ok) { auto = true; remaining = v.remaining }
      else memberAsk = { who: caller.role ?? caller.id, why: v.why }
    }
    // 依赖满足后起的那几个（hostTrigger 'after'）：用户在原批次确认卡上已经点过头，不再问 —— 除非卡上写的那家这会儿用不了、得换一家
    if (ctx.hostTrigger === 'after' && asOnCard(spec.agents, picks)) auto = true
    else if (ctx.hostTrigger === 'after') await lookAtRepo()
    // 每个成员在哪干活：**派活这一刻定一次，只建一棵树**（卡说了算，判定在 shared/teamPlacement.ts）。
    // 确认卡逐行写明，④ 建树也按它来 —— 原来是两套隔离各建各的（卡那棵由成员窗格后来自己建，这里完全不知道）
    const places = spec.agents.map((a) => teamPlacementOf(a, a.roleId ? allRoles.find((r) => r.id === a.roleId) : undefined))
    // 确认卡上的标记写的是开工后实际会怎样：只套了卡的成员在不是 git 仓库的目录里建不出树，要如实写「在主工作区」。
    // 只在真要弹卡、且有人要按卡建树时才问一次 git（问不出来按「是仓库」算，建树那步会给出真实结果）
    let marks: BatchRequest['places']
    if (!auto) {
      // 项目 Bot 的队伍上面已经问过 git 了（开不出树的根本走不到这里）
      const isRepo = !botCrew && places.includes('role-tree')
        ? (await window.api.git.status(where.projectPath).catch(() => null))?.isRepo !== false
        : true
      marks = spec.agents.map((a, i) => placementMark(places[i], { isRepo, explicit: isolationOf(a.isolation) === 'worktree' }))
    }
    const top = allBriefs.find((b) => b.id === rootOf(ctx.agentSessionId ?? '', allBriefs))
    const card: BatchRequest = {
      ...(top ? { lead: statusIdOf(top) } : {}),
      spec, frameId: where.frameId, cwd: where.projectPath, liveSessions: occupying, picks, models, budget: est, ...(marks ? { places: marks } : {}), ...(memberAsk ? { memberAsk } : {}),
      ...(botKey ? { bot: botKey, ...(caller ? { botEngine: { cli: caller.cli, model: caller.model } } : {}) } : {}),
      ...(botCrew ? { botCrew: true as const } : {}),
      ...(dirty ? { uncommitted: dirty } : {}),
      // 「连着取消两次不再弹」按画布区记。Bot 的队伍不跟普通对话混着算：Bot 本人不计，它派的人记在自己头上；用户亲手加的不计；
      // 到点换了一家要再问的也不计：那是接着做他点过头的活，不是哪个 agent 又来要人
      ...(botKey || byUser || ctx.hostTrigger === 'after' ? { declineKey: null } : botCrew && caller ? { declineKey: `member:${caller.id}` } : {})
    }
    // 宿主接着派的，前面有卡就排队：它没有「等会儿再来一次」，当场回绝的话那个人再也没人叫
    const decision: BatchDecision = auto ? { go: true } : ctx.hostTrigger ? await askInTurn(card) : await askForBatch(card, alreadyRunning)
    /** 宿主接着派的：没点头是因为没人在（超时、没轮到）的话，主进程要照实告诉上级 */
    const unseen = ctx.hostTrigger && !decision.go && decision.reason ? { reason: decision.reason } : {}
    if (!decision.go && botKey) return { spawned: [], ...unseen, next: declinedNote(decision.reason) }
    // 点头可能是几分钟之后的事，Bot 的会话可能正好关了（改了权限、换了账号）：没人收活就不起人。
    // 主进程那边还会再拦一次（teamIdentity 认不出上级就不给起）；先在这里停，免得工作树建了一半
    if (botKey && !(await window.api.agentChat.listSessions().catch(() => [] as SessionBrief[])).some((b) => b.id === ctx.agentSessionId && b.botKey)) {
      const gone = t('teamUi.batch.botGone')
      if (!auto && !byUser) useStore.getState().requestConfirm({ message: gone, confirmLabel: t('teamUi.add.ok'), onConfirm: () => {} })
      throw new Error(gone)
    }
    if (!decision.go) {
      return {
        spawned: [], ...unseen,
        next: `用户没有同意组队${decision.reason ? `（${decision.reason}）` : ''}。按单会话继续做这件事，不要再问一次。`
      }
    }

    // ④ 真的起。**逐个起，一个失败就把已起的收掉** —— 半个团队比没有团队更糟（方案 E-03）
    // 批次 id 要在这里就定下来：worktree 的路径和分支名都从它派生，
    // 而那两样在起进程之前就得算出来
    const batchId = `b-${Date.now()}`
    // 这一批成员在第几层（P2b）：编排者派的是 1，成员派的是它的下一层。第二层的人简报里不教它下派
    const childDepth = memberCaller && caller ? (caller.depth ?? 1) + 1 : 1
    const spawned: { role: string; leafId: string }[] = []
    /** 这一批建出来的工作树。**失败时要连它们一起收拾** ——
     *  只收 agent 不收工作树的话，下次派同名角色会撞上「目录已存在」，
     *  而用户完全不知道那堆目录是哪来的 */
    const trees: { role: string; relPath: string; branch: string }[] = []
    /** 每个成员实际落在哪棵树（role → 相对路径与分支）。花名册记的就是它 —— 记实际建出来的，不按命名去推 */
    const placed = new Map<string, { relPath: string; branch: string }>()
    // 成员窗格归哪个项目：缺省是用户此刻正看着的那个。Bot 在分屏里、成员在后台，跟着它走会挂错项目
    const paneProjectId = botCrew ? st.projects.find((p) => p.path === where.projectPath)?.id : undefined
    /** 接的是谁的活（主进程替上级接着派时带来的）。模型自己调时写的一律不看 */
    const upstream = ctx.hostTrigger ? upstreamOf(args.upstream) : {}
    /** 之前的卡上等不到人、这次一并作废的 */
    let cleared: string[] = []

    try {
      for (const [i, a] of spec.agents.entries()) {
        // 等别人交付的先不起（P2b）：不建会话、不占名额，花名册里记成待开工；被等的人验收后主进程经派活桥起它
        if (a.after?.length) continue
        // 写码的角色各给一棵工作树（E-07：并发写同一个仓库是静默覆盖）。**落点上面已经定好（places），这里只建一棵**：
        //   · role-tree：卡上写了独立分支 → 现在就按卡建（`.worktrees/<roleId>-<id>`，分支 `eas/<roleId>/<id>`），
        //     连同分支交给成员窗格（下面 openAgentPane 的 worktree）。窗格认「已有工作区就复用」，不会再建第二棵。
        //     原来这棵要等成员发首条消息前由窗格自己建：简报、花名册、确认卡都不知道；卡和参数都写了隔离时还会树套树
        //   · team-tree：卡没要、派活参数写了 isolation → 小组工作树（原行为）
        let agentCwd = where.projectPath
        let tree: { relPath: string; branch: string; mainRoot: string } | undefined
        /** 只有按卡建的那棵交给窗格：窗格的会话目录 = 项目根 + 这个相对路径（和个人对话选角是同一条路） */
        let paneTree: { relPath: string; branch: string } | undefined
        if (places[i] === 'role-tree') {
          // Bot 队伍里的：从派活那位的分支拉（主进程按这个身份查起点，见 botCrewTree.ts）
          const r = await window.api.roles.worktreeAdd(where.projectPath, a.roleId!, treeBot)
          if (r.ok) {
            tree = { relPath: r.relPath, branch: r.branch, mainRoot: where.projectPath }
            paneTree = { relPath: r.relPath, branch: r.branch }
            trees.push({ role: a.role, relPath: r.relPath, branch: r.branch })
          } else if (r.reason !== 'not-git' || isolationOf(a.isolation) === 'worktree') {
            // 派活方明确要了隔离而建不出树：整批失败，不悄悄降级（同小组工作树那条）
            throw new Error(`给 ${a.role} 建工作树失败：${r.error ?? '未知原因'}`)
          }
          // 不是 git 仓库、成员只是套了要独立分支的卡：不在这里降级也不在这里拦 —— 交回成员窗格那道
          // 「这个目录不是 git 仓库，会直接改主工作区，要继续吗」的确认（原行为；确认卡上已如实标了「在主工作区」）
        } else if (places[i] === 'team-tree') {
          const relPath = worktreePath(batchId, a.role)
          const branch = worktreeBranch(batchId, a.role)
          if (!relPath || !branch) throw new Error(`${a.role} 的角色名没法拿来做工作树路径`)
          const r = await window.api.agentChat.worktreeAdd(where.projectPath, relPath, branch, treeBot)
          if (!r.ok || !r.absPath) throw new Error(`给 ${a.role} 建工作树失败：${r.error ?? '未知原因'}`)
          agentCwd = r.absPath
          tree = { relPath, branch, mainRoot: where.projectPath }
          trees.push({ role: a.role, relPath, branch })
        }
        if (tree) placed.set(a.role, { relPath: tree.relPath, branch: tree.branch })
        const leafId = await useStore.getState().openAgentPane({
          background: true,
          ...(paneProjectId ? { projectId: paneProjectId } : {}),
          owner: 'team',
          role: a.role,
          // 任务树：哪一批、谁派的（发起会话；终端里调的没有）。主进程会重新核对
          teamBatchId: batchId,
          ...(ctx.agentSessionId ? { teamParentId: ctx.agentSessionId } : {}),
          // 派的活（P2 消息账本的 assign）：有发起会话才记 —— 终端里调的没有上级，协议无从谈起
          ...(ctx.agentSessionId ? { teamAssign: { goal: spec.goal, task: a.task, ...(a.accept ? { accept: a.accept } : {}) } } : {}),
          // 上面已按本机情况挑好的那家（非空，stuck 已经挡过）和模型
          cli: picks[i].cli ?? undefined,
          ...(models[i] ? { model: models[i] } : {}),
          // 填了 role_id 就套那张角色卡的契约 / 能力边界 / 默认模型（对话视图按这个字段找卡）
          roleId: a.roleId,
          // 插件岗位（P3 T35）：起会话时自带那个插件（运行中挂插件对成员仍不开；主进程起会话时再按就地接上的判据核一遍）
          ...(parsePluginRoleId(a.roleId ?? '') ? { pluginIds: [parsePluginRoleId(a.roleId!)!.pluginId] } : {}),
          // 隔离的 agent 的 cwd 指向它自己那棵工作树，不是项目根。
          // 按卡建的那棵走窗格的 worktree 字段（cwd 留项目根，窗格自己拼出会话目录）—— 这样窗格知道树已经有了，不再建
          cwd: agentCwd,
          ...(paneTree ? { worktree: paneTree } : {}),
          // 首条消息是**唯一一次**能给它交代工作约定的机会 —— 跨进程之后没有
          // SendMessage 能补充。内容与理由见 features/team/brief.ts（有单测盯着
          // 那几处必须和代码保持一致的约定）。
          // 套了不许改文件的角色卡（scout / inspector…）：简报改成「结论写在最后一条回复里，宿主替你存」——
          // 不然它被拦着写不出 findings.md，一定交不了活（2026-10-20 真机验收撞到）
          initialMessage: briefFor({ role: a.role, goal: spec.goal, task: a.task, accept: a.accept, protocol: !!ctx.agentSessionId, delegates: childDepth < MAX_TEAM_DEPTH ? allRoles.find((r) => r.id === a.roleId)?.delegates : undefined, worktree: tree, readOnly: allRoles.find((r) => r.id === a.roleId)?.caps?.write === false, upstream: upstream[a.role] })
        })
        if (!leafId) throw new Error(`起 ${a.role} 时没能建出会话`)
        spawned.push({ role: a.role, leafId })
      }
      // 自己另起了一张卡：之前的卡上等不到人的作废（等的人没做成、停掉了）。**要赶在这一批记进花名册之前**：记进去以后，
      // 这一批刚起、会话还没登记的人也会被看成等不到。宿主接着派的、用户加人的不算改派，不清
      if (ctx.agentSessionId && !ctx.hostTrigger) cleared = await window.api.agentChat.teamDropWaiting(where.projectPath, ctx.agentSessionId, { stale: true }).catch(() => [])
      // 记进花名册。**在「全起来了」之后写** —— 半个团队不该留下记录，
      // 否则重启后主 agent 会以为有一批在跑，而它们早就被 catch 收掉了。
      // 写失败不影响这次派活（它是记录不是前提，见 teamRoster.ts）
      if (where) {
        // 只送「加一批」这个改动，读改写在主进程串行做（派活与换手不再互相覆盖）
        void window.api.agentChat
          .teamRosterApply(where.projectPath, {
            kind: 'addBatch',
            batch: {
              id: batchId,
              ...(origin ? { origin } : {}),
              at: Date.now(),
              goal: spec.goal,
              ...(ctx.agentSessionId ? { parentId: ctx.agentSessionId } : {}),
              // 成员往下派的没有 origin：记下它自己在哪一批，「协作」页把这些人列在它下面，重启后也认得
              ...(memberCaller && caller?.batchId && caller.role ? { under: { batchId: caller.batchId, role: caller.role } } : {}),
              // 宿主计价与是否自动放行（P2b）：成员往下派时按这里切的预算判自动放行，一棵树自动放行次数按 auto 数
              budgetUsd: est.total,
              ...(auto && !ctx.hostTrigger ? { auto: true } : {}),
              ...(ctx.hostTrigger ? { via: ctx.hostTrigger } : {}),
              // task 原文留着 —— 方案里「重派是一条命令」靠的就是它
              agents: spec.agents.map((a, i) => ({
                budgetUsd: sliceOf(allRoles, a.roleId).own + sliceOf(allRoles, a.roleId).allowance,
                ...(a.after?.length ? { after: a.after, pending: true } : {}),
                ...(a.accept ? { accept: a.accept } : {}),
                role: a.role,
                task: a.task,
                ...(picks[i].cli ? { cli: picks[i].cli } : {}),
                ...(models[i] ? { model: models[i] } : {}),
                // 实际建出来的那棵树与分支（按卡建的 / 小组工作树）。排队中的成员还没有树：
                // 只记派活参数里的隔离，被叫起时宿主原样带上（main/teamTriggers.ts；套了独立分支卡的不靠它）
                ...(placed.has(a.role) ? { worktree: placed.get(a.role)!.relPath, branch: placed.get(a.role)!.branch } : {}),
                ...(a.after?.length && isolationOf(a.isolation) === 'worktree' ? { isolation: 'worktree' as const } : {}),
                // 重派时要原样带上 roleId，不然重派出来的 agent 会丢掉契约与能力边界；
                // 存下来也不是只写不读 —— teamRoster.ts 的 recentSummary() 会把它带出来
                ...(a.roleId ? { roleId: a.roleId } : {})
              }))
            }
          })
          .catch(() => undefined)
      }
    } catch (e) {
      // 起到一半失败：把这一批已经起的收掉，别留半个团队。
      // **工作树也要收** —— 留着的话下次派同名角色会撞上「目录已存在」，
      // 而用户完全不知道那堆目录是哪来的
      for (const t of trees) {
        // 这里带 force：起到一半失败时那棵树是刚建的、一个改动都没有，
        // 而留着会让下次派同名角色撞上「目录已存在」
        void window.api.agentChat.worktreeRemove(where.projectPath, t.relPath, t.branch, true).catch(() => undefined)
      }
      for (const sp of spawned) {
        const t = useStore.getState().tabs.find((tab) => collectLeaves(tab.root).some((l) => l.id === sp.leafId))
        if (t) await useStore.getState().closeLeafSafely(t.id, sp.leafId)
      }
      // 不用再「解锁」——「有没有一批在跑」是现算的，节点收掉了它自然就为 false
      throw new Error(`起到第 ${spawned.length + 1} 个时失败了，已经把这一批全收掉：${(e as Error).message}`)
    }

    // 只有普通对话要这份回执（写进它自己的对话记录）；Bot 的协作页签按花名册的 origin 找
    if (chatOrigin && !botKey && ctx.agentSessionId) {
      emitDispatch(ctx.agentSessionId, chatOrigin, {
        id: batchId, at: Date.now(), goal: spec.goal,
        ...(userSeq !== undefined ? { userSeq } : {}),
        agents: spec.agents.map((a) => ({
          role: a.role, task: a.task, roleId: a.roleId,
          worktree: trees.find((t) => t.role === a.role)?.relPath,
          ...(a.after?.length ? { pending: true } : {})
        }))
      })
    }
    await untilListed(spawned.map((x) => x.leafId), (id) => { const p = paneOfLeaf(id); return p?.kind !== 'agent' || !!p.sessionId })
    if (botKey) {
      const waiting = spec.agents.flatMap((a) => (a.after?.length ? [{ role: a.role, after: a.after }] : []))
      return { spawned, next: spawnedNote({ started: spawned.map((x) => x.role), waiting, dirty, cleared }) }
    }
    const gone = clearedNote(cleared, spec.agents.map((a) => a.role))
    return {
      spawned,
      ...(auto ? { autoApproved: true, budgetUsd: est.total, remainingUsd: remaining } : {}),
      next:
        (auto ? `在你已批的预算内自动放行了（这批 $${est.total}，放行前你还剩 $${remaining}），没有打扰用户。\n` : '') +
        `已经起了 ${spawned.length} 个 agent，各自在跑。\n` +
        (spawned.length < spec.agents.length ? `另外 ${spec.agents.length - spawned.length} 个在等别人交付（after），被等的人验收通过后宿主会自动起它们，不用你再派。\n` : '') +
        (gone ? `${gone}\n` : '') +
        `**不要替它们干活，也不要一直轮询**：它们交付时宿主会把一条【团队消息】直接送到你这里（摘要 + 产物路径），` +
        `你现在可以先做别的，或者告诉用户「派下去了，进度看${crewPlace(ctx)}」。\n` +
        `收到交付后读产物、对照验收标准，用 team_send（action: accept / reject）验收或退回；某个 agent 卡住或跑偏，用户会在那里看到并处理。`
    }
  }

  if (tool === 'request_secret') {
    const credential = await window.api.secrets.has([], ctx.agentSessionId ?? ctx.ptyId)
    if (!credential.hasCredential) throw new Error('这个节点没有取密钥凭证，请重新打开节点')
    const name = String(args.name ?? '').trim()
    const purpose = String(args.purpose ?? '').trim()
    const rawVars = Array.isArray(args.vars) ? args.vars : []
    const vars = rawVars.map((v) => String(v ?? '').trim()).filter(Boolean)
    if (!name) throw new Error('name 必填：这组凭证叫什么（例：AWS 生产账号）')
    if (!purpose) throw new Error('purpose 必填：说清你要它干什么，用户要靠这句话判断该不该给')
    if (!vars.length) throw new Error('vars 必填：要哪些环境变量名（AK/SK 这类成对的一次都写上）')
    // 变量名先在这儿卡一道，别等用户填完值了才报错
    const bad = vars.find((v) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(v))
    if (bad) throw new Error(`「${bad}」不是合法环境变量名：只能用字母数字下划线，且不能以数字开头`)
    // 链接是 AI 给的，只放行 http(s)，免得变成一条任意 URL 的执行通道
    const docsUrl = /^https?:\/\//i.test(String(args.docs_url ?? '')) ? String(args.docs_url) : undefined

    // askForSecret 抛异常 = 压根没弹（限流/已有一个在等），要让 AI 明确知道而不是干等
    const r = await askForSecret({ name, vars, purpose, docsUrl, ...secretRequestContext(ctx) }, ctx.agentSessionId ?? ctx.ptyId)
    if (!r.saved) return { saved: false, reason: r.reason ?? '用户没有提供' }
    // 用户当场把这组给了这个终端 → 授权它用 eas-secret 取。
    // 少了这一步最荒唐：刚填的密钥反而是唯一取不到的（新组不在任何终端的默认授权里）
    for (const group of r.groups ?? [name]) await window.api.secrets.grantToPty(ctx.agentSessionId ?? ctx.ptyId, group, credential.credentialEpoch)
    return {
      saved: true,
      vars: r.vars,
      // 这句必须有：当前终端的 env 在 spawn 那一刻就定死了，改不了。
      // 不说清楚的话 AI 会立刻去读 $VAR，读到空值然后开始瞎猜。
      // 这段指引必须有：当前终端的 env 在 spawn 那刻就定死了，改不了。
      // 不说清楚的话 AI 会立刻去读 $VAR，读到空值然后开始瞎猜，
      // 最后多半绕回「你把 key 贴给我吧」—— 那就白做了。
      next:
        `已存好。**当前这个终端读不到它**（进程的环境变量在启动那一刻就定死了）。` +
        `不用开新终端，直接用包装命令跑：\n` +
        `  eas-secret run --vars ${vars.join(',')} -- <你原本要跑的命令>\n` +
        SHELL_TRAP +
        `\n别去 echo/cat 这些变量 —— 打印出来它就进对话记录了，这个功能就白做了。` +
        (r.autoInject ? '' : '\n（用户没开自动注入，所以以后新开的终端也不会自动带上它）')
    }
  }

  // ── 知识库（wiki_ 一族）：执行体在 mcpWikiTools.ts，这里只按名字分发 ──
  if (tool === 'wiki_query' || tool === 'wiki_inbox' || tool === 'wiki_lint' || tool === 'wiki_log' || tool === 'wiki_transcript' || tool === 'wiki_archive_plan' || tool === 'wiki_archive_exec') {
    return runWikiTool(tool, args, ctx, s)
  }

  if (tool === 'dict_add') {
    const list = Array.isArray((args as { terms?: unknown }).terms)
      ? ((args as { terms: unknown[] }).terms as unknown[])
      : []
    if (!list.length) throw new Error('terms 是空的')
    const r = await window.api.dict.add(list)
    // 被拒的原样回给模型，让它知道差在哪、能补一次；不然它只会以为写成功了
    return {
      added: r.added,
      rejected: r.rejected,
      hint: r.rejected.length
        ? '被拒的条目按 why 改好再提交一次。改不出来就跳过，不要硬凑。'
        : '写完了，在回复最末尾用一行提一句即可。'
    }
  }

  // 开完内容模块后，把「限额还剩几个 / 这次挤掉了谁」一起回给 AI。
  // 不回报的话，AI 开第 6 个时会以为一切正常，实际上自己前面开的那个已经没了。
  const capReport = (frameId: string, before: Set<string>): Record<string, unknown> => {
    const f = useStore.getState().canvas.frames.find((x) => x.id === frameId)
    if (!f) return {}
    const stat = contentStat(f.nodes)
    const gone = [...before].filter((id) => !f.nodes.some((n) => n.id === id))
    const out: Record<string, unknown> = { content_slots: `${stat.used}/${stat.cap}` }
    if (stat.pinned) out.pinned = stat.pinned
    if (gone.length)
      out.evicted = `超过上限，自动关掉了最早的 ${gone.length} 个内容模块。要留住某个，让用户点它右上角的图钉`
    return out
  }

  if (tool === 'browser_routes') return window.api.browser.routes()

  // 以下工具都要落到某个 Frame
  const loc = resolveFrame(ctx)
  if (!loc) throw new Error('画布里还没有 Frame，无法打开预览')

  if (tool === 'canvas_open_image') {
    if (typeof args.path !== 'string') throw new Error('缺少图片路径')
    const roots = [...new Set([ctx.project, loc.projectPath].filter((root): root is string => !!root))]
    const image = await window.api.fs.validateRasterImage(args.path, roots)
    // Re-resolve ownership after IO. Insertion and existing FIFO cap run synchronously.
    const currentLoc = resolveFrame(ctx)
    if (!currentLoc || currentLoc.frameId !== loc.frameId) throw new Error('图片验证期间会话 Frame 已变化')
    const current = useStore.getState()
    const frame = current.canvas.frames.find(f => f.id === currentLoc.frameId)
    if (!frame) throw new Error('目标 Frame 已关闭')
    const before = new Set(frame.nodes.map(node => node.id))
    const opened = openArtifact(frame.id, { kind: 'image', filePath: image.path })
    const after = useStore.getState().canvas.frames.find(f => f.id === frame.id)
    const node = after?.nodes.find(candidate => candidate.id === opened.nodeId)
    if (!node || !after) throw new Error('图片未能添加到目标 Frame')
    const stat = contentStat(after.nodes)
    const remaining = new Set(after.nodes.map(n => n.id))
    const evicted = [...before].filter(id => !remaining.has(id))
    recordOutput(ctx, image.path, frame.id, node.id, opened.reused)
    return { opened: image.path, as: 'image', frameId: frame.id, nodeId: node.id, reused: opened.reused, content_slots: `${stat.used}/${stat.cap}`, evicted_node_ids: evicted }
  }

  if (tool === 'canvas_open_url') {
    const url = String(args.url ?? '')
    if (!/^https?:\/\//i.test(url) && !parseFavoriteRoute(url)) throw new Error('只接受 http(s) 或收藏入口网址')
    const shelf = shelfWebTarget(s, { nodeId: loc.nodeId })
    if (shelf) return { opened: url, in: 'chat_browser', frameId: loc.frameId, reused: openInShelf(shelf.key, url, false).reused }
    const before = idsOfFrame(loc.frameId)
    s.addWebNode(loc.frameId, url, { focus: false })
    return { opened: url, frameId: loc.frameId, ...capReport(loc.frameId, before) }
  }

  if (tool === 'canvas_open_html' || tool === 'canvas_open_file') {
    const p = String(args.path ?? '')
    if (!p) throw new Error('缺少 path')
    const abs = safePath(p, loc.projectPath, ctx.project)
    // 校验文件真实存在：否则会开出一个空白预览节点，AI 还以为成功了
    const probe = await window.api.fs.probePaths([abs], loc.projectPath || ctx.project || '/')
    if (!probe[0]) throw new Error(`文件不存在：${abs}`)
    if (probe[0].isDir) throw new Error(`这是目录不是文件：${abs}`)
    // 只给插件面板用（握手能力位 canvasRefresh），没写进给 AI 的工具说明
    if (args.refresh_only === true) return { refreshed: refreshArtifact(paneForFile(abs)) }
    const currentLoc = resolveFrame(ctx)
    if (!currentLoc || currentLoc.frameId !== loc.frameId) throw new Error('文件验证期间会话 Frame 已变化')
    const before = idsOfFrame(loc.frameId)
    if (tool === 'canvas_open_html' || isWebFile(abs)) {
      const url = fileUrlOf(abs)
      const result = openArtifact(loc.frameId, { kind: 'web', url })
      recordOutput(ctx, abs, loc.frameId, result.nodeId, result.reused)
      return { opened: abs, as: 'browser', frameId: loc.frameId, ...result, ...capReport(loc.frameId, before) }
    }
    // 其它文件：扩展名只问 previewOf（经 paneForFile）——图片 / 视频 / 音频 / 3D / PDF 走预览节点（image pane），其余走 code。
    // 不在这里内联一份扩展名清单：曾经内联的那份漏了音频、也和别处对不上。html 已在上面那支处理，这里不会是 web。
    const pane = paneForFile(abs)
    const result = openArtifact(loc.frameId, pane)
    recordOutput(ctx, abs, loc.frameId, result.nodeId, result.reused)
    return { opened: abs, as: pane.kind, frameId: loc.frameId, ...result, ...capReport(loc.frameId, before) }
  }

  throw new Error(`未知工具：${tool}`)
}

/** 供 features/agentChat/openTurnOutput.ts 复用：和 MCP 工具同一条执行路径（路径校验、存在检查、Frame 归属）。 */
export function runCanvasTool(tool: string, args: Record<string, unknown>, ctx: { agentLeafId?: string; agentNodeId?: string; agentSessionId?: string; project?: string }): Promise<unknown> {
  return runTool(tool, args as Args, ctx)
}

/** 用户在协作看板上亲手派活（P3：拖专家卡、加下级、从模板开始）。走 team_spawn 同一条路，ctx.hostTrigger = 'user'：
 *  名册限制不管、深度上限照旧、批次确认卡一律照弹。只有界面代码能调到这里（MCP 工具的 ctx 由主进程给，填不进 hostTrigger） */
export function userTeamSpawn(args: Record<string, unknown>, ctx: { agentSessionId: string; agentNodeId?: string; project: string }): Promise<unknown> {
  return runTool('team_spawn', args as Args, { ...ctx, hostTrigger: 'user' })
}

// 指示灯上显示的一句话：优先展示这次动了什么（路径/网址/名字），不然只显示工具名
function detailOf(tool: string, args: Args): string {
  // 词典写入没有路径可显示，但它是「AI 往我硬盘里加东西」，指示灯上必须说清加了几个
  if (tool === 'dict_add') {
    const n = Array.isArray((args as { terms?: unknown[] }).terms)
      ? (args as { terms: unknown[] }).terms.length
      : 0
    return `${n} 个词条`
  }
  const a = args as {
    path?: string
    url?: string
    message?: string
    text?: string
    name?: string
    node_id?: string
    project?: string
  }
  const v = a.path ?? a.url ?? a.message ?? a.text ?? a.name ?? a.node_id ?? a.project ?? ''
  const short = String(v).split('/').pop() ?? ''
  return short.length > 40 ? short.slice(0, 40) + '…' : short
}

export function registerMcpHandler(): void {
  window.api.mcp.onInvoke(({ id, tool, args, ctx }) => {
    void (async () => {
      const a = (args ?? {}) as Args
      try {
        if (!useStore.getState().mcpEnabled) {
          throw new Error(`用户已在 ${PRODUCT_NAME} 里关闭 MCP 接入`)
        }
        const data = await runTool(tool, a, ctx ?? {})
        useStore.getState().logMcp({ tool, detail: detailOf(tool, a), ok: true })
        window.api.mcp.reply({ id, ok: true, data })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        useStore.getState().logMcp({ tool, detail: msg, ok: false })
        window.api.mcp.reply({ id, ok: false, error: msg })
      }
    })()
  })
}
