// 接主进程的问询，从 store 取数、交给 collect.ts 算，回给主进程。
//
// **这一层不做任何判断。** 挑什么给手机看全在 collect.ts（有 17 个单测），
// 谁能进来全在 main/phone/pairing.ts（有 18 个）。这里只是搬运 ——
// 有判断的地方必须能单测，这条是整个手机端功能的分层依据。
//
// **第 7 道锁「密钥永不出机器」在这里是结构性的**：本文件只调 collect 的三个
// 函数，它们的返回类型里没有任何密钥字段；secrets.json / keychain / MCP token
// 这条路上一次都不会被读到。不是「记得别传」，是根本没有能传的东西。
import { checkAdd, checkToggle, collectTodos } from './todos.ts'
import { orderProjectMenu } from '../canvas/projectMenuOrder.ts'
import { openPluginChat } from '../canvas/openPluginChat.ts'
import { projectMenuStatus } from '../status/useStatus.ts'
import { needsYouIds } from '../status/machine.ts'
import { t as tr } from '../../i18n.ts'
import { spaceName } from '../../store/spacesSlice'
import { spaceOfProject } from '../../../../shared/spaces.ts'
import { useStore } from '../../store'
import { serializeCurrentCanvas } from '../../store/canvas/persist'
import { collectLeaves, type PaneState } from '../../layout'
import { collectChatCatalog, loadRecentAsks, snapshotFromStore } from '../assistant/chatCatalog'
import { targetSnapshotOf } from '../assistant/targetSnapshot'
import { requestAssistantFile } from '../assistant/assistantUi.ts'
import { startupApprovalChoiceOf, startupSandboxChoiceOf } from '../agentChat/startupSandbox'
import { preparePaneStart } from '../agentChat/paneStartPrep.ts'
import { personalRoleDrafts } from '../agentChat/personalRoleDraft.ts'
import { isPluginRoleId } from '../team/pluginRoles'
import { phoneStartContext, phoneStartError } from './phoneStartContext.ts'
import type { AgentChatStartParams, CliInfo } from '../../../../shared/agentChat'
import { todosOfFrame } from '../../../../shared/todoOwner.ts'
import type { LeafInfo, StatusSignals } from './collect'
import { chatScopeOf, collectFiles, collectProjects, collectSessions, collectSpaces, collectStatus, resolveFile, sessionNodeOf, type SpaceOf } from './collect'
import { clearsOnSeen } from './seen'
import { collectHandoffs } from './handoffs.ts'
import { animalSvg, createBotFaces } from './botFaces.ts'
import { readSavedPicture } from '../projectBot/botAppearanceCache'
import animalArt from '../projectBot/animals/geometry.json'
import animalInk from '../projectBot/animals/palette.json'
import { statusIdOf } from '../status/botActivity.ts'
import { chatDockOf } from './chatDock.ts'
import { chatTerm } from '../agentChat/quickTerm.ts'
import { buildBoardChats } from '../board/boardTree.ts'
import { getChatTitles } from '../agentChat/chatTitles.ts'
import { getChatLive } from '../agentChat/chatLive.ts'
import { chatRowMetaOf } from '../agentChat/chatRowMeta.ts'
import { brandAssetOf } from '../../ui/ProviderBrandIcon'
import { rasterizeBrand } from './brandPng.ts'
import { launchParams, phoneAgents, planStart, startCliIdOf } from './startPlan.ts'
import { startPhoneBot, type PhoneBot, type PhoneBotResult } from './newBot.ts'
import { answerBot, sayToBot, stopBot, type BotChatResult } from './botChat.ts'
import { parseBotTaskId } from '../../../../shared/botConversation.ts'
import { conversationPane } from '../projectBot/orderPane.ts'
import { botToolMountFor } from '../projectBot/botToolCaller.ts'
import { valueOf } from '../projectBot/botReplies.ts'
import { probeCliAuth, setupEntries } from '../agentChat/setupEntries.ts'
import { supportsBotToolChat } from '../../../../shared/botToolConversation.ts'
import { DEFAULT_BOT_PICTURE } from '../../../../shared/botAvatar.ts'
import { buildAssistantStart, assistantSwitchArg } from './asstPhone.ts'
import type { CardAnswer } from '../../../../shared/chatCard.ts'
import type { MentionRef } from '../../../../shared/assistantMention.ts'
import { buildDropTargets } from '../island/dropTargets.ts'
import { ensureAssistantChat, findAssistantLeaf } from '../assistant/assistantChat.ts'
import { readAssistantCli } from '../assistant/assistantCli.ts'
import { BRAND_ID, brandIdOf } from '../../../../shared/phoneParams.ts'

/**
 * leafId → 那个 leaf 的种类 / 会话 id / 标题。
 *
 * **这张表是手机能不能看见桌面会话的关键。** 画布上正常开的终端和 AI 对话
 * 都只有 leafId、没有 pane（节点引用的是分屏那边的共享 leaf），
 * 所以种类和会话 id 只能从这里查 —— 本机实测 21 个这种节点对 3 个自带 pane 的。
 *
 * 标题跟甘特图用同一个信源（tab.title 是 shell OSC 写的，
 * agent 干活时会同步写入当前任务，比另起一套命名新鲜）。
 */
function leafMap(): Map<string, LeafInfo> {
  const m = new Map<string, LeafInfo>()
  for (const tab of useStore.getState().tabs) {
    for (const leaf of collectLeaves(tab.root)) {
      const p = leaf.pane
      if (p.kind === 'terminal') m.set(leaf.id, { kind: 'terminal', sessionId: p.ptyId || null, title: tab.title })
      else if (p.kind === 'agent') m.set(leaf.id, { kind: 'agent', sessionId: p.sessionId || null, title: tab.title })
    }
  }
  return m
}

function agentPaneOfLeaf(leafId: string): Extract<PaneState, { kind: 'agent' }> | null {
  for (const tab of useStore.getState().tabs) for (const leaf of collectLeaves(tab.root)) if (leaf.id === leafId) return leaf.pane.kind === 'agent' ? leaf.pane : null
  return null
}

/** 手机上「在等你」的会话 id：电脑三态是待审批 / 完成待看的（machine.needsYouIds）。
 *  还在跑但叫了你（含后台运行中）不算——它在电脑上是「在跑」，手机放进在跑组、行上带小点（2026-10-21） */
function waitingIds(s: ReturnType<typeof useStore.getState>): string[] {
  return needsYouIds({ runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyTiming: s.ptyTiming, ptyAsking: s.ptyAsking })
}

/** 电脑状态机那几路信号（同状态栏 StatusCapsule 取的那份）：手机上的三态、提示、时刻都从这里来 */
function statusSignals(s: ReturnType<typeof useStore.getState>): StatusSignals {
  return {
    attention: s.attentionPtys,
    approval: s.ptyApproval,
    asking: s.ptyAsking,
    timing: s.ptyTiming,
    background: s.ptyBackground,
    unreadCounts: Object.fromEntries(Object.entries(s.ptyArtifacts).map(([k, v]) => [k, v.length]))
  }
}

async function answer(action: string, args: Record<string, unknown>): Promise<unknown> {
  const s = useStore.getState()
  const frames = s.canvas.frames
  const projectId = typeof args.projectId === 'string' ? args.projectId : ''
  // 项目 → 空间。**归属规则只有 shared/spaces.ts 的 spaceOfProject 这一份**：缺失 / 失效的 spaceId 落到第一个空间。
  // spaceId 永远给（哪怕只有一个空间，手机据此知道「只有一个」）；空间名只在 ≥2 个空间时给（0.4.126 起的老字段）
  const spaceOf: SpaceOf = (pid) => {
    const p = s.projects.find((x) => x.id === pid)
    if (!p) return undefined
    const sp = s.spaces.find((x) => x.id === spaceOfProject(p, s.spaces))
    return sp ? { id: sp.id, name: s.spaces.length < 2 ? undefined : spaceName(sp) } : undefined
  }

  switch (action) {
    case 'projects':
      // 顺序和电脑端项目菜单**同一个函数同一份输入**：在跑置顶，其余按菜单当前的「默认 / 最近使用」
      return collectProjects(frames, s.projects, leafMap(), s.runningPtys, waitingIds(s), spaceOf,
        orderProjectMenu(s.projects, s.projectMenuSort, s.projectMru, projectMenuStatus().running).map((p) => p.id))
    // 空间列表：id / 名字 / 颜色 + 电脑此刻所在的空间。手机自己选看哪个空间，这里只告诉它有哪些
    case 'spaces':
      return collectSpaces(s.spaces, s.canvas.activeSpaceId, spaceName)
    case 'sessions':
      return collectSessions(frames, projectId, leafMap(), s.runningPtys, waitingIds(s),
        Object.fromEntries(Object.entries(s.ptyArtifacts).map(([k, v]) => [k, v.length])), statusSignals(s))
    // 个人助理的画布概览 / 读对话：主进程的 assistant_* 工具经 phone 查询通道来问（外部够不着这条通道）
    case 'assistantChats': {
      const extra = await loadRecentAsks()
      return collectChatCatalog(snapshotFromStore(s, extra, (n) => tr('assistant.mention.untitled', { n })))
    }
    // 首页对话树（2026-12-23）：派出去的成员、Bot 对话、每段是哪家 AI。空的看板状态：这里只要层级，不看它在哪一列
    case 'handoffs': {
      const briefs = await window.api.agentChat.listSessions()
      const chats = buildBoardChats({
        tabs: s.tabs, frames, projects: s.projects, briefs, status: {}, columns: [], titles: getChatTitles(), leavesOf: collectLeaves as never,
        signals: { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyTiming: s.ptyTiming, ptyAsking: s.ptyAsking },
        untitled: { chat: tr('board.chat'), terminal: (n) => tr('board.terminalN', { n }), member: tr('board.member') }
      })
      const live = getChatLive()
      const faceOf = await botFaces.load(chats.filter((c) => c.kind === 'bot').map((c) => c.projectId))
      return collectHandoffs(chats, (c) => chatRowMetaOf({ leafId: c.leafId ?? '', sessionId: c.sessionId, paneCli: c.paneCli, resumeCli: c.resumeCli, live, briefs }).cli,
        (c) => (c.botId ? faceOf(c.projectId, c.botId) : undefined))
    }
    case 'assistantProject': {
      const pid = typeof args.projectId === 'string' ? args.projectId : ''
      const project = s.projects.find((p) => p.id === pid)
      if (!project) return null
      await window.api.board.refresh(project.path).catch(() => undefined)
      const { text } = await window.api.board.read(project.path)
      const top = s.canvas.frames.find((f) => !f.parentId && f.projectId === pid)
      const todos = top ? todosOfFrame(top.id, s.canvas.todos ?? [], s.canvas.frames).flatMap((b) => b.items.filter((i) => !i.done).map((i) => ({ frame: b.title || undefined, title: i.title }))) : []
      return { board: text || '', todos }
    }
    // 待办（2026-11-03，todos.ts）：读 / 勾选 / 新增。板与条目 id、标题都在 todos.ts 里按电脑上真有的数据校验——手机是不可信客户端
    case 'todos':
      return { boards: collectTodos(s.canvas.todos) }
    case 'todoToggle': {
      const c = checkToggle(s.canvas.todos ?? [], args)
      if (!c.ok) throw new Error(c.error)
      s.toggleTodoItemDone(c.boardId, c.itemId)
      const it = useStore.getState().canvas.todos.find((b) => b.id === c.boardId)?.items.find((i) => i.id === c.itemId)
      return { ok: true, done: !!it?.done }
    }
    case 'todoAdd': {
      const c = checkAdd(s.canvas.todos ?? [], args)
      if (!c.ok) throw new Error(c.error)
      const id = s.addTodoItem(c.boardId)
      s.updateTodoItem(c.boardId, id, { title: c.title })
      return { ok: true, id }
    }
    // 手机给对话改名：同画布标题栏双击改名（节点名与标签页一起改），空 = 恢复自动标题。回电脑上现在的名字；
    // 画布上没有这一段（派出去的成员、Bot 对话）回 null，手机就只改自己那边显示的
    case 'renameChat': {
      const hit = sessionNodeOf(frames, leafMap(), projectId, args)
      if (!hit || typeof args.title !== 'string') return null
      s.renameNode(hit.frameId, hit.node.id, args.title)
      return { title: sessionNodeOf(useStore.getState().canvas.frames, leafMap(), projectId, { nodeId: hit.node.id })?.title ?? '' }
    }
    case 'files':
      return collectFiles(frames, projectId, new Set(Object.values(s.ptyArtifacts).flat().map((a) => a.nodeId)))
    // 动态：跨项目的「现在怎么样了」。**「刚完成」直接读甘特图的记录** ——
    // 那份数据本来就在记「你发出去的话 → agent 干完」，不另造一套
    case 'status':
      return collectStatus(
        frames,
        s.projects,
        leafMap(),
        s.runningPtys,
        waitingIds(s),
        await window.api.gantt.list().catch(() => []),
        Date.now(),
        undefined,
        spaceOf,
        statusSignals(s)
      )
    // 手机点进对话 = 看过了（2026-10-27，seen.ts）：只清「完成待看」，同电脑点开对话的 clearAttention
    case 'seen': {
      const asked = typeof args.sessionId === 'string' ? args.sessionId : ''
      // Bot 对话在状态表里记的是它自己的号，不是会话号
      const brief = (await window.api.agentChat.listSessions()).find((b) => b.id === asked), sid = brief ? statusIdOf(brief) : asked
      const raw = { runningPtys: s.runningPtys, attentionPtys: s.attentionPtys, ptyApproval: s.ptyApproval, ptyTiming: s.ptyTiming, ptyAsking: s.ptyAsking }
      const cleared = clearsOnSeen(sid, raw)
      if (cleared) s.clearAttention(sid)
      return { cleared }
    }
    // 'resolve' 和 'createSession' 都**不是手机能请求的动作**（白名单里没有它们）——
    // 它们是主进程内部问的一步。手机那边发的是 'file' / 'newSession'，
    // 而 newSession 还必须先过电脑上的人工确认才会走到这里。
    case 'resolve':
{
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : ''
      const r = resolveFile(frames, projectId, nodeId)
      // 手机上打开了 AI 放进来的汇报文件 = 这一条已审阅（母项是否跟着清由 store 判）
      if (r && nodeId) for (const [pid, list] of Object.entries(s.ptyArtifacts)) if (list.some((a) => a.nodeId === nodeId)) s.dismissPtyArtifact(pid, nodeId)
      return r
    }
    // 手机看对话资产时主进程问的一步（不在手机白名单里）
    case 'chatScope':
      return chatScopeOf(frames, leafMap(), projectId, args)
    // 手机看这段对话的插件 / 终端时主进程问的一步（同上，不在白名单里）
    case 'chatDock':
      return chatDockOf(frames, leafMap(), projectId, args, { paneOf: agentPaneOfLeaf, term: chatTerm })
    case 'createSession':
      return createSession(projectId, args.cli)
    case 'agents':
      return phoneAgents(await window.api.agentChat.listClis()).map((c) => ({ id: c.id, name: c.displayName, brand: brandIdOf(c.id) }))
    // 手机「新建」选了 Bot（2026-12-23）：主进程先过了写权限和留痕。边界同 createSession：只落在这个项目已有的顶层 Frame 里
    case 'newBot':
      return newBot(projectId, args)
    // 手机上接着和 Bot 聊（2026-12-24）：主进程 phone/server.ts 从 send / stop / answerCard 转过来，**不在手机白名单里**
    case 'botSay':
    case 'botStop':
    case 'botAnswer':
      return botChat(action, args)
    // 手机上的插件面板点「新开一条对话」（P3，2026-11-12）：只有主进程 phone/server.ts 发得起，**不在手机白名单里**。
    // 走电脑上同一条 openPluginChat（新节点接好这个插件、预填 defaultPrompt、不自动发送），边界同 createSession：
    // 只往这个项目**已经有的**顶层 Frame 里加节点，cwd 用项目自己的路径，不新建 Frame / 项目、不启动进程
    case 'panelChatOpen': {
      const pid = typeof args.pluginId === 'string' ? args.pluginId : ''
      const plugin = (await window.api.plugins.list()).find((p) => p.id === pid)
      if (!plugin) return { ok: false, error: tr('misc.phone.nodeGone') }
      const top = s.canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
      const proj = s.projects.find((p) => p.id === projectId)
      if (!top) return { ok: false, error: tr('misc.phone.noFrame') }
      if (!proj?.path) return { ok: false, error: tr('misc.phone.noDir') }
      const r = await openPluginChat(plugin, { frameId: top.id, root: proj.path })
      return r.ok ? { ok: true } : { ok: false, error: tr('misc.phone.noFrame') }
    }
    // 个人助理代发要的几个查询（只有主进程发得起，外部够不着；第 3 份）
    case 'assistantTarget': {
      const extra = await loadRecentAsks()
      return targetSnapshotOf(snapshotFromStore(s, extra, (n) => tr('assistant.mention.untitled', { n })), typeof args.nodeId === 'string' ? args.nodeId : '')
    }
    case 'assistantCliAvailable': {
      const cli = typeof args.cli === 'string' ? args.cli : ''
      return (await window.api.agentChat.listClis()).some((c) => c.id === cli && c.available && c.chatSupported)
    }
    case 'assistantPanelOpen':
      return s.rightPanel === 'assistant'
    case 'assistantOpenChat':
      return assistantOpenChat(typeof args.nodeId === 'string' ? args.nodeId : '')
    case 'assistantOpen': {
      const kind = args.kind
      const id = typeof args.id === 'string' ? args.id : ''
      if (kind === 'chat') return { ok: assistantOpenChat(id) }
      if (kind === 'project') return { ok: assistantOpenProject(id) }
      if (kind === 'file' && id) {
        s.openRightPanel('assistant')
        requestAssistantFile(id)
        return { ok: true }
      }
      return { ok: false, error: tr('misc.phone.nodeGone') }
    }
    // 手机上的助理（P-A，只有主进程 phone/asstChat.ts 发得起，**不在手机白名单里**）：电脑上助理面板此刻的样子 / 切换 / 起会话
    case 'assistantCurrent':
      return assistantCurrentInfo()
    case 'assistantSwitch': {
      const arg = assistantSwitchArg(args)
      if (!arg) return { ok: false, error: 'bad-args' }
      try {
        await ensureAssistantChat('fresh' in arg ? { fresh: true, incognito: false } : 'ensure' in arg ? { incognito: false } : { open: arg.open, incognito: false })
        return { ok: true }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
    case 'assistantMentionables': {
      const extra = await loadRecentAsks()
      return collectChatCatalog(snapshotFromStore(s, extra, (n) => tr('assistant.mention.untitled', { n }))).chats
    }
    case 'assistantPhoneStart':
      return assistantPhoneStart(typeof args.message === 'string' ? args.message : '', args.params, args.mentions)
    case 'assistantResumeChat':
      return assistantResumeChat(
        typeof args.nodeId === 'string' ? args.nodeId : '',
        typeof args.cli === 'string' ? args.cli : '',
        typeof args.resumeId === 'string' ? args.resumeId : undefined,
        typeof args.message === 'string' ? args.message : ''
      )
    case 'startSession':
      return startSession(
        projectId,
        typeof args.nodeId === 'string' ? args.nodeId : '',
        typeof args.message === 'string' ? args.message : '',
        args.params
      )
    // 灵动岛投递（2026-12-21）：两个动作都不在手机白名单里，只有主进程的 islandDropWiring 会问。
    // 起会话单开一个动作、不在 startSession 上加「来源」参数：server.ts 把手机传来的参数原样铺进去，加了参数手机就能自称是电脑
    case 'dropTargets': {
      const cat = collectChatCatalog(snapshotFromStore(s, await loadRecentAsks(), (n) => tr('assistant.mention.untitled', { n })))
      const order = orderProjectMenu(s.projects, s.projectMenuSort, s.projectMru, projectMenuStatus().running).map((p) => p.id)
      const goals = Object.fromEntries(Object.entries(s.ptyGoal).map(([k, v]) => [k, v.goal]))
      return buildDropTargets(cat.chats, s.projects.map((p) => ({ id: p.id, name: p.name, space: spaceOf(p.id)?.name })), order,
        new Set(frames.filter((f) => !f.parentId && f.projectId).map((f) => f.projectId as string)), goals)
    }
    // 投递那一刻目标的事实：会话 id（在跑才有）、项目、目录。对话不在了 = null
    case 'dropResolve': {
      const c = collectChatCatalog(snapshotFromStore(s, { asks: {}, lastAt: {} }, () => '')).chats.find((x) => x.nodeId === args.nodeId)
      return c?.projectId && c.projectPath ? { projectId: c.projectId, cwd: c.projectPath, ...(c.sessionId ? { sessionId: c.sessionId } : {}) } : null
    }
    case 'islandStart':
      return startSession(projectId, typeof args.nodeId === 'string' ? args.nodeId : '', typeof args.message === 'string' ? args.message : '', undefined, 'desk')
    // 模型键：没启动的对话起会话会用哪个 CLI（共用 startSession 的判断，不让手机猜）
    case 'startPlan':
      return startPlanQuery(projectId, typeof args.nodeId === 'string' ? args.nodeId : '')
    // 模型键：供应商 Logo。素材在渲染层的打包产物里，主进程读不到原文件，所以转问这里；每个 id 栅格化成 96×96 PNG
    case 'brands':
      return brandsQuery(args.ids)
    default:
      return null
  }
}

/**
 * 在某个项目的 Frame 里新建一个 AI 对话节点。
 *
 * **配过对的手机一次调用就会走到这里，电脑上不再点「允许」**（2026-08-29 拆掉了那道确认：
 * 它假设人碰得到电脑，而这个功能就是给不在电脑前的人用的；主进程的 phone:allowRequest 当时已删）。
 * 这个函数本身不做任何权限判断 —— 兜底是配对那一步的人工确认、每次操作的留痕，和下面三条边界。
 *
 * 三条边界：
 * · **只能建在已有的顶层 Frame 里** —— 不新建 Frame、不新建项目。
 *   手机能拉起的东西必须落在你已经摆出来的范围内。
 * · **cwd 用项目自己的路径**，不接受手机传路径（那等于让它选在哪跑）。
 * · 项目没有 Frame 就如实失败，不悄悄找个别的地方建。
 */
/** 顺序与判断在 newBot.ts，这里只接电脑面板用的那几样 */
function newBot(projectId: string, args: Record<string, unknown>): Promise<PhoneBotResult> {
  const api = window.api.projectBots
  const store = () => useStore.getState()
  const top = () => store().canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
  const keyOf = (b: PhoneBot, conversationId: string) => ({ projectId, botId: b.id, conversationId })
  const placeOf = (b: PhoneBot, id: string) => {
    const leafId = store().tabs.flatMap((t) => collectLeaves(t.root)).find((l) => l.pane.kind === 'botConversation' && l.pane.botId === b.id && l.pane.conversationId === id)?.id
    const nodeId = leafId && store().canvas.frames.flatMap((f) => f.nodes).find((n) => n.leafId === leafId)?.id
    return leafId ? { leafId, ...(nodeId ? { nodeId } : {}) } : null
  }
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
  return startPhoneBot(args, {
    project: () => { const p = store().projects.find((x) => x.id === projectId); return p ? { id: p.id, name: p.name, frame: !!top(), dir: !!p.path } : null },
    bots: async () => valueOf(await api.list(projectId)),
    engine: async () => {
      for (const cli of await window.api.agentChat.listClis()) {
        if (!cli.available || !cli.chatSupported || !supportsBotToolChat(cli.id)) continue
        if (setupEntries([cli], { [cli.id]: await probeCliAuth(cli, window.api) }, cli.id)[0]?.state === 'ready') return cli.id
      }
      return null
    },
    create: async (d) => {
      const v = valueOf(await api.create({ projectId, name: d.name, mission: '', coordinatorCliId: d.engine, avatarPreset: DEFAULT_BOT_PICTURE }))
      window.dispatchEvent(new CustomEvent('eas-bot-created', { detail: projectId }))
      return v.identity
    },
    open: (b, id) => {
      const pane = conversationPane(keyOf(b, id), true)
      if (!pane || !store().showBotPane(pane, b.name, top()?.id, true)) return null
      return { nodeId: placeOf(b, id)?.nodeId }
    },
    mount: async (b, id) => {
      for (let i = 0; i < 32; i++) {
        const at = placeOf(b, id)
        const m = at && botToolMountFor(keyOf(b, id), at)
        if (m) return m
        await wait(250)
      }
      return null
    },
    send: async (b, id, mountId) => { const r = await api.sendToolConversation(keyOf(b, id), id, String(args.message).trim(), {}, mountId, false); return r.ok ? { ok: true } : { ok: false, code: r.code } },
    session: async (b, id, mountId) => { const r = await api.readToolConversation(keyOf(b, id), mountId); return r.ok ? r.value?.sessionId : undefined },
    wait
  })
}

/** 顺序与判断在 botChat.ts */
async function botChat(action: 'botSay' | 'botStop' | 'botAnswer', args: Record<string, unknown>): Promise<BotChatResult> {
  const key = parseBotTaskId(args.historyKey), api = window.api.projectBots
  if (!key) return { ok: false, reason: 'bad-args' }
  const store = (): ReturnType<typeof useStore.getState> => useStore.getState()
  const steps: Parameters<typeof sayToBot>[1] = {
    asked: async () => { const r = await api.readConversation(key); return r.ok ? r.value?.turns ?? null : null },
    mounts: () => {
      const nodes = store().canvas.frames.flatMap((f) => f.nodes)
      return store().tabs.flatMap((t) => collectLeaves(t.root))
        .filter((l) => l.pane.kind === 'botConversation' && l.pane.projectId === key.projectId && l.pane.botId === key.botId && l.pane.conversationId === key.conversationId)
        .flatMap((l) => { const nodeId = nodes.find((n) => n.leafId === l.id)?.id, m = botToolMountFor(key, { leafId: l.id, ...(nodeId ? { nodeId } : {}) }); return m ? [m] : [] })
    },
    open: async () => {
      const bots = await api.list(key.projectId), bot = bots.ok ? bots.value.find((b) => b.id === key.botId) : undefined
      const pane = conversationPane(key), top = store().canvas.frames.find((f) => !f.parentId && f.projectId === key.projectId)
      return !!pane && !!bot && !!top && store().showBotPane(pane, bot.name, top.id, true)
    },
    now: async (mountId) => {
      const r = await api.readToolConversation(key, mountId), v = r.ok ? r.value : null
      return v && { sessionId: v.sessionId, requestId: v.requestId, requests: v.requests, interactive: v.interactive, busy: v.interactive && v.view.busy,
        card: v.interactive && v.view.turns.some((t) => t.cards?.some((c) => c.status === 'pending')) }
    },
    send: async (id, text, params, mountId) => { const r = await api.sendToolConversation(key, id, text, params, mountId, true); return r.ok ? { ok: true } : { ok: false, code: r.code } },
    stop: async (id, mountId) => { const r = await api.stopToolConversation(key, id, mountId); return r.ok && r.value },
    answer: async (mountId, cardId, status, answer) => { const r = await api.answerToolConversation(key, mountId, cardId, status, answer as CardAnswer | undefined); return r.ok && r.value.ok },
    wait: (ms) => new Promise((r) => setTimeout(r, ms))
  }
  return action === 'botSay' ? sayToBot(args, steps) : action === 'botStop' ? stopBot(steps) : answerBot(args, steps)
}

/** cli：手机点名的 agent，只认 phoneAgents 里的；没带 = 默认那家（老手机） */
async function createSession(projectId: string, cli?: unknown): Promise<{ ok: boolean; nodeId?: string; error?: string }> {
  const s = useStore.getState()
  const top = s.canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
  if (!top) return { ok: false, error: tr('misc.phone.noFrame') }
  const proj = s.projects.find((p) => p.id === projectId)
  if (!proj?.path) return { ok: false, error: tr('misc.phone.noDir') }
  const pick = cli === undefined ? undefined : phoneAgents(await window.api.agentChat.listClis()).find((c) => c.id === cli)?.id
  if (cli !== undefined && !pick) return { ok: false, error: tr('misc.phone.agentGone') }
  const before = new Set(top.nodes.map((n) => n.id))
  await s.addAgentNode(top.id, { cwd: proj.path, ...(pick ? { cli: pick } : {}) })
  const after = useStore.getState().canvas.frames.find((f) => f.id === top.id)
  const added = after?.nodes.find((n) => !before.has(n.id))
  if (!added) return { ok: false, error: tr('misc.phone.nodeNotCreated') }
  return { ok: true, nodeId: added.id }
}

async function startSession(
  projectId: string,
  nodeId: string,
  message: string,
  params?: unknown,
  /** desk = 灵动岛投的（人在电脑前）：子 Frame 里的对话也能起；手机照旧只认顶层 Frame */
  origin: 'phone' | 'desk' = 'phone'
): Promise<{ ok: boolean; sessionId?: string; error?: string; reason?: 'bad-model' | 'bad-effort' }> {
  const s = useStore.getState()
  const top = s.canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
  if (!top) return { ok: false, error: tr('misc.phone.noFrame') }
  const host = origin === 'desk' ? s.canvas.frames.find((f) => f.nodes.some((n) => n.id === nodeId)) : top
  const node = host?.nodes.find((n) => n.id === nodeId)
  if (!host || !node) return { ok: false, error: tr('misc.phone.nodeGone') }
  const proj = s.projects.find((p) => p.id === projectId)
  if (!proj?.path) return { ok: false, error: tr('misc.phone.noDir') }

  // **已经起来了就不许再起**：会话 id 可能挂在节点自己的 pane 上，
  // 也可能挂在它引用的 leaf 上（画布节点有这两种形态），两处都要看
  const leafSid = node.leafId
    ? (() => {
        for (const t of s.tabs) {
          const found = findLeaf(t.root, node.leafId as string)
          if (found?.pane.kind === 'agent') return found.pane.sessionId || null
        }
        return null
      })()
    : null
  // pane 是联合类型（terminal 没有 sessionId），先收窄再读
  const paneSid = node.pane && node.pane.kind === 'agent' ? node.pane.sessionId : undefined
  if (paneSid || leafSid) return { ok: false, error: tr('misc.phone.chatRunning') }

  const clis = await window.api.agentChat.listClis()
  const pane = agentPaneOf(s.tabs, node)
  if (!pane) return { ok: false, error: tr('misc.phone.nodeGone') }
  const plan = planStart(clis, pane)
  if (!plan) return { ok: false, error: tr('misc.phone.noCli') }
  // 手机先选好的模型 / 强度：按「起会话的那个 CLI」的清单校验（边界在渲染层，主进程只做形状检查）。不过 = 不起会话，回机读码
  const cliId = startCliIdOf(plan)
  let launch: { model?: string; effort?: string } = {}
  if (params !== undefined && params !== null) {
    const cat = await window.api.agentChat.modelCatalog(cliId, false, true)
    const lp = launchParams(params, cat.models, clis.find((c) => c.id === cliId)?.capabilities.effortLevels)
    if (!lp.ok) return { ok: false, error: lp.reason, reason: lp.reason }
    launch = lp.launch
  }

  // **参数不在这里拼**（2026-12-15）：走电脑点发送的同一条准备流程（agentChat/paneStartPrep.ts，经 prepareLikeDesk）。
  // 节点上绑的角色（契约 / 只读 / 默认模型）、工作树、插件、账号、沙箱、「先问再做」、不装审批钩子，都由那一份流程决定——
  // 以前这里手拼，角色 / 插件 / 账号全被忽略（只读角色在手机上变成能写），启动守卫也漏过一次（手机新对话逐次卡在电脑的审批卡上）。
  // 流程里顺带做的两件事原来也在这里：启动前先把画布落盘（主进程按磁盘上的 canvas.json 核对节点归属，2026-10-02 真机回归）、
  // 要在电脑上点确认的（写码角色遇到非 git 项目）手机一律不起。
  // **接得上就接**（2026-10-02 真机回归）：只在稳的时候带 resumeId——记了签发者（resumeCli）且那个 CLI 现在能用
  //（一个 resumeId 只有签发它的 harness 认得，不猜：2026-09-04 事故把 Claude 的 id 递给 omp，对话永久报废）。
  // 带着 resumeId 起不来（CLI 那边已清理）→ 清掉它当全新会话再起一次，跟电脑端同一个兜底；存档里记着个人角色的不兜底（同电脑）
  const go = (cli: CliInfo, resumeId: string | undefined, l: { model?: string; effort?: string }) =>
    startLikeDesk({ nodeId, leafId: node.leafId, histKey: node.chatId ?? node.id, cwd: proj.path as string, cli, resumeId, launch: l }, { origin, message })
  let r = plan.resume ? await go(plan.resume.cli, plan.resume.resumeId, launch) : await go(plan.usable, undefined, launch)
  if (!r.ok && plan.resume && r.retryFresh) {
    clearResume(node.leafId)
    // 回退到另一个 CLI 时**不带**选的模型 / 强度：它们是按「接旧对话的那个 CLI」的清单校验的（终审 I4）——带过去会变成
    // `claude --model gpt-…` 这类起不来的参数，还会被记进 rec，之后每次重启都带着、对话一直坏着。回退到同一个 CLI 才保留
    r = await go(plan.usable, undefined, plan.usable.id === cliId ? launch : {})
  }
  if (!r.ok) return { ok: false, error: r.error }

  // **把 sessionId 写回画布**，否则电脑上打开这个节点时接不回这个会话，
  // 手机下一次也认不出它已经起来了
  const st = useStore.getState()
  for (const t of st.tabs) {
    if (node.leafId && findLeaf(t.root, node.leafId)) {
      st.setAgentSessionId(t.id, node.leafId, r.sessionId)
      break
    }
  }
  // **自带 pane 形态的走另一条**（2026-08-30 补上）。
  //
  // 我原来在这儿写「实际影响很小，手机新建的是 leafId 形态」—— **那句是错的**，
  // 实测 `addFileNode` 建出来的节点带 `pane`、没有 `leafId`：
  // 也就是说**每一个手机新建的对话都落在这个洞里**，启动之后 sessionId 写不回，
  // 电脑上打开那个节点接不回这个会话。不是边角，是主路径。
  //
  // 补的是一个**只能写 sessionId 的窄动作**，不是通用的「改节点」——
  // 给手机一个能改画布任何东西的入口是另一个决定。
  if (!node.leafId) st.setNodeAgentSession(host.id, nodeId, r.sessionId)
  return { ok: true, sessionId: r.sessionId }
}

/** 助理叶子上挂着的会话 id（没有 / 还没起 = null） */
function assistantSessionIdOf(leafId: string): string | null {
  for (const t of useStore.getState().tabs) {
    const f = findLeaf(t.root, leafId)
    if (f?.pane.kind === 'agent') return f.pane.sessionId || null
  }
  return null
}

/** 电脑上助理面板此刻的样子；没有面板 = null（助理面板没开过 / 记忆库起不来） */
function assistantCurrentInfo(): { leafId: string; key?: string; incognito: boolean; sessionId: string | null } | null {
  const leaf = findAssistantLeaf(useStore.getState().tabs)
  if (!leaf) return null
  return { leafId: leaf.leafId, ...(leaf.key ? { key: leaf.key } : {}), incognito: leaf.incognito, sessionId: assistantSessionIdOf(leaf.leafId) }
}

/** 手机发给助理的第一条消息（当前助理对话还没有会话）：克隆 startSession 的做法起会话——选 CLI / 守卫 / 模型都走同一套，
 *  只把助理特有的几项换成 buildAssistantStart（owner / assistantChatKey / attachKey = 助理叶子 id），并把 sessionId 写回助理叶子（电脑面板才接得上）。 */
async function assistantPhoneStart(message: string, params?: unknown, mentions?: unknown): Promise<{ ok: boolean; sessionId?: string; error?: string; reason?: 'bad-model' | 'bad-effort' }> {
  const s = useStore.getState()
  const leaf = findAssistantLeaf(s.tabs)
  if (!leaf) return { ok: false, error: 'no-pane' }
  if (leaf.incognito) return { ok: false, error: 'incognito' }
  if (assistantSessionIdOf(leaf.leafId)) return { ok: false, error: tr('misc.phone.chatRunning') }
  const root = await window.api.assistant.root()
  if (!root) return { ok: false, error: 'no-root' }
  const clis = await window.api.agentChat.listClis()
  const plan = planStart(clis, { resumeId: leaf.resumeId, resumeCli: leaf.resumeCli })
  if (!plan) return { ok: false, error: tr('misc.phone.noCli') }
  // 新的一段用电脑上「⋯ → 用哪个 AI」记下的那个（同 ensureAssistantChat 开新对话）；它现在用不了就退回 planStart 挑的；接旧的一段按签发者（plan.resume）走
  const pref = plan.resume ? undefined : clis.find((c) => c.id === readAssistantCli() && c.available && c.chatSupported && !c.acp)
  const usableId = pref?.id ?? plan.usable.id
  const cliId = plan.resume ? plan.resume.cli.id : usableId
  let launch: { model?: string; effort?: string } = {}
  if (params !== undefined && params !== null) {
    const cat = await window.api.agentChat.modelCatalog(cliId, false, true)
    const lp = launchParams(params, cat.models, clis.find((c) => c.id === cliId)?.capabilities.effortLevels)
    if (!lp.ok) return { ok: false, error: lp.reason, reason: lp.reason }
    launch = lp.launch
  }
  // 守卫 / 沙箱 / 账号 / 插件走电脑同一条准备流程（同 startSession）；助理特有的几项（owner / 存档键 / 点名 / 来源）仍由 buildAssistantStart 盖上去
  const asst = { root, message, leaf: { leafId: leaf.leafId, key: leaf.key, incognito: false }, mentions: Array.isArray(mentions) ? (mentions as MentionRef[]) : undefined }
  const go = async (cli: CliInfo, resumeId: string | undefined, l: { model?: string; effort?: string }): Promise<StartOutcome> => {
    const prepared = await prepareLikeDesk({ leafId: leaf.leafId, histKey: leaf.key ?? leaf.leafId, cwd: root, cli, resumeId, launch: l })
    if (!prepared.ok) return prepared
    return { ...(await window.api.agentChat.start(buildAssistantStart({ ...asst, cli: cli.id, guards: prepared.params, launch: l, ...(resumeId ? { resumeId } : {}) }))), retryFresh: true }
  }
  const usable = pref ?? plan.usable
  let r = plan.resume ? await go(plan.resume.cli, plan.resume.resumeId, launch) : await go(usable, undefined, launch)
  if (!r.ok && plan.resume && r.retryFresh) {
    // 同 startSession：旧 resumeId 起不来就当全新一段再起一次（回退到别的 CLI 时不带选的模型 / 强度）
    r = await go(plan.usable, undefined, plan.usable.id === cliId ? launch : {})
  }
  if (!r.ok) return { ok: false, error: r.error }
  // **把 sessionId 写回助理叶子**，电脑上的助理面板才接得回这个会话
  for (const t of useStore.getState().tabs) {
    if (findLeaf(t.root, leaf.leafId)) { useStore.getState().setAgentSessionId(t.id, leaf.leafId, r.sessionId); break }
  }
  return { ok: true, sessionId: r.sessionId }
}

/** 手机问「这个还没启动的节点，起会话会用哪个 CLI」（模型键按它取清单 / 校验）。与 startSession 共用 planStart，不另猜 */
async function startPlanQuery(projectId: string, nodeId: string): Promise<{ ok: boolean; cli?: string; error?: string }> {
  const s = useStore.getState()
  const top = s.canvas.frames.find((f) => !f.parentId && f.projectId === projectId)
  if (!top) return { ok: false, error: tr('misc.phone.noFrame') }
  const node = top.nodes.find((n) => n.id === nodeId)
  if (!node) return { ok: false, error: tr('misc.phone.nodeGone') }
  const plan = planStart(await window.api.agentChat.listClis(), agentPaneOf(s.tabs, node) ?? undefined)
  return plan ? { ok: true, cli: startCliIdOf(plan) } : { ok: false, error: tr('misc.phone.noCli') }
}

/** 手机要供应商 Logo：{ <id>: { mime:'image/png', b64, mono? } }。没有素材的 id 不在结果里（手机画中性芯片图标）；一个 id 失败不连累别的 */
const botFaces = createBotFaces(async (projectId) => { const r = await window.api.projectBots.list(projectId); if (!r.ok) throw Error(r.code); return r.value })
/** Bot 头像的图源：动物头像现画，自己传的从电脑存的那份读 */
async function botFaceSrc(id: string): Promise<string | undefined> {
  const from = botFaces.source(id)
  if (!from) return undefined
  if (!('preset' in from)) return readSavedPicture(from.projectId, from.botId, from.version)
  return 'data:image/svg+xml,' + encodeURIComponent(animalSvg(from.preset, animalArt as never, animalInk as never))
}
async function brandsQuery(ids: unknown): Promise<Record<string, { mime: 'image/png'; b64: string; mono?: true }>> {
  const out: Record<string, { mime: 'image/png'; b64: string; mono?: true }> = {}
  for (const id of Array.isArray(ids) ? ids.slice(0, 12) : []) {
    if (typeof id !== 'string' || !BRAND_ID.test(id)) continue
    const face = id.startsWith('bot-') ? await botFaceSrc(id) : undefined
    const a = face ? { src: face, mono: false } : brandAssetOf(id)
    if (!a) continue
    const png = await rasterizeBrand(a.src, 96)
    if (png) out[id] = { mime: png.mime, b64: png.b64, ...(a.mono ? { mono: true as const } : {}) }
  }
  return out
}

/** 助理代发：用户点了「打开对话」——切到画布、聚焦那个节点（面板开着时助理面板占着右边，聚焦由画布自己避让）。分屏里没摆上画布的对话没有节点，不处理 */
function assistantOpenChat(nodeId: string): boolean {
  const s = useStore.getState()
  for (const f of s.canvas.frames) {
    if (!f.nodes.some((n) => n.id === nodeId)) continue
    if (s.viewMode !== 'canvas') s.setViewMode('canvas')
    s.ensureSpaceForFrame(f.id)
    s.focusCanvasNode(f.id, nodeId)
    return true
  }
  return false
}

function assistantOpenProject(projectId: string): boolean {
  const s = useStore.getState()
  const frame = s.canvas.frames.find((f) => f.projectId === projectId)
  if (!frame) return false
  const first = frame.nodes[0]
  if (first) return assistantOpenChat(first.id)
  if (s.viewMode !== 'canvas') s.setViewMode('canvas')
  s.ensureSpaceForFrame(frame.id)
  return true
}

/** 助理代发：目标对话没有活会话时，用**节点自己的 CLI**（主进程已核过能用）拉起它，第一条消息就是代发的那句。
 *  仿 startSession，但：CLI / resumeId 由主进程给（不取「本机第一个可用 CLI」）、不打「手机碰过」、不限顶层 Frame；
 *  只启动画布上已有的节点、已经起来了的拒绝、带角色 / 工作树 / 插件的主进程路由时已拒（这里再挡一次 worktree）。 */
/** 正在拉起的节点：两张卡几乎同时点发送、或代发拉起的同时用户自己发了第一句，不能把同一个节点起两次（审查 I5） */
const resumingNodes = new Set<string>()
async function assistantResumeChat(nodeId: string, cli: string, resumeId: string | undefined, message: string): Promise<{ ok: boolean; sessionId?: string; error?: string }> {
  if (resumingNodes.has(nodeId)) return { ok: false, error: tr('misc.phone.chatRunning') }
  resumingNodes.add(nodeId)
  try { return await resumeChatNow(nodeId, cli, resumeId, message) } finally { resumingNodes.delete(nodeId) }
}
async function resumeChatNow(nodeId: string, cli: string, resumeId: string | undefined, message: string): Promise<{ ok: boolean; sessionId?: string; error?: string }> {
  const s = useStore.getState()
  if (!nodeId || !cli || !message) return { ok: false, error: tr('misc.phone.nodeGone') }
  let node: { id: string; leafId?: string; chatId?: string; pane?: PaneState } | undefined
  let frameId = ''
  for (const f of s.canvas.frames) { const n = f.nodes.find((x) => x.id === nodeId); if (n) { node = n; frameId = f.id; break } }
  if (!node) return { ok: false, error: tr('misc.phone.nodeGone') }
  const pane = agentPaneOf(s.tabs, node)
  if (!pane) return { ok: false, error: tr('misc.phone.nodeGone') }
  if (pane.sessionId) return { ok: false, error: tr('misc.phone.chatRunning') }
  if (pane.worktree || pane.roleId || (pane.pluginIds?.length ?? 0) > 0) return { ok: false, error: tr('misc.phone.noDir') }
  const cat = collectChatCatalog(snapshotFromStore(s, { asks: {}, lastAt: {} }, (n) => tr('assistant.mention.untitled', { n })))
  const cwd = pane.cwd || cat.chats.find((c) => c.nodeId === nodeId)?.projectPath
  if (!cwd) return { ok: false, error: tr('misc.phone.noDir') }
  // 和用户自己在启动页点发送带的一样（审查 I3）：参数走电脑同一条准备流程（同 startSession）——不装审批钩子、「先问再做」、沙箱按页上手动选的 ?? 权限档默认、启动前画布落盘
  const cliInfo = (await window.api.agentChat.listClis()).find((c) => c.id === cli)
  if (!cliInfo) return { ok: false, error: tr('misc.phone.noCli') }
  const go = (rid: string | undefined) => startLikeDesk({ nodeId, leafId: node.leafId, histKey: node.chatId ?? node.id, cwd, cli: cliInfo, resumeId: rid }, { origin: 'assistant', message })
  let r = await go(resumeId)
  if (!r.ok && resumeId && r.retryFresh) { clearResume(node.leafId); r = await go(undefined) } // 续不上就当全新会话再起一次（同电脑端）
  if (!r.ok) return { ok: false, error: r.error }
  const st = useStore.getState()
  if (node.leafId) { for (const t of st.tabs) if (findLeaf(t.root, node.leafId)) { st.setAgentSessionId(t.id, node.leafId, r.sessionId); break } }
  else st.setNodeAgentSession(frameId, nodeId, r.sessionId)
  return { ok: true, sessionId: r.sessionId }
}

type AgentPane = Extract<PaneState, { kind: 'agent' }>
/** 节点上的 AI 对话 pane：自带 pane 的直接读，引用 leaf 的去 tabs 里找 */
function agentPaneOf(tabs: ReadonlyArray<{ root: unknown }>, node: { pane?: PaneState; leafId?: string }): AgentPane | null {
  if (node.pane) return node.pane.kind === 'agent' ? node.pane : null
  if (!node.leafId) return null
  for (const t of tabs) {
    const found = findLeaf(t.root, node.leafId)
    if (found?.pane.kind === 'agent') return found.pane as AgentPane
  }
  return null
}

type StartOutcome = ({ ok: true; sessionId: string } | { ok: false; error: string }) & { retryFresh?: boolean }
interface DeskStartTarget { nodeId?: string; leafId?: string; histKey: string; cwd: string; cli: CliInfo; resumeId?: string; launch?: { model?: string; effort?: string } }

/** 这个对话此刻的 pane：有叶子按叶子找（画布节点、助理面板），很老的「自带 pane」节点按节点找 */
function paneOfTarget(t: { nodeId?: string; leafId?: string }): AgentPane | null {
  const st = useStore.getState()
  if (t.leafId) return agentPaneOf(st.tabs, { leafId: t.leafId })
  for (const f of st.canvas.frames) { const n = f.nodes.find((x) => x.id === t.nodeId); if (n) return agentPaneOf(st.tabs, n) }
  return null
}

/** 用电脑点发送的同一条准备流程（agentChat/paneStartPrep.ts）拼 start 参数：角色 / 工作树 / 插件 / 账号 / 沙箱 / 守卫只在那里判一次。
 *  手机这边只回答「此刻手上有什么」（phoneStartContext.ts）。失败回一句手机上看得懂的话，不起会话 */
async function prepareLikeDesk(t: DeskStartTarget): Promise<{ ok: true; params: Omit<AgentChatStartParams, 'message'> } | { ok: false; error: string }> {
  const pane = paneOfTarget(t)
  if (!pane) return { ok: false, error: tr('misc.phone.nodeGone') }
  try {
    const leafId = t.leafId
    const tabOf = (): string | undefined => (leafId ? useStore.getState().tabs.find((x) => findLeaf(x.root, leafId))?.id : undefined)
    const [accounts, hist] = await Promise.all([
      window.api.accounts.get(),
      // 个人角色的草稿 / 恢复只属于用户自己的对话；助理、团队、定时的不读
      pane.owner ? null : window.api.agentChat.loadHistory(t.histKey, pane.resumeId || undefined).catch(() => null)
    ])
    const ctx = phoneStartContext({
      pane, leafId, nodeId: t.nodeId, histKey: t.histKey, cwd: t.cwd, cli: t.cli, resumeId: t.resumeId, launch: t.launch,
      history: hist ? { turns: Array.isArray(hist.turns) ? hist.turns.length : 0, resumeId: hist.resumeId, snapshot: hist.hasPersonalRoleSnapshot ? { roleId: hist.personalRoleSnapshotRoleId, blocked: hist.personalRoleRestoreBlocked } : null } : null,
      accounts, askFirst: useStore.getState().agentApprovalHook === true,
      sandboxChoice: startupSandboxChoiceOf(leafId), approvalChoice: startupApprovalChoiceOf(leafId) ?? null
    }, {
      api: {
        roles: () => window.api.roles.list(), prefs: () => window.api.prefs.get(), accounts: () => window.api.accounts.get(),
        loadHistory: (key, resumeId) => window.api.agentChat.loadHistory(key, resumeId), worktreeAdd: (dir, id) => window.api.roles.worktreeAdd(dir, id),
        saveCanvas: () => window.api.canvas.save(serializeCurrentCanvas(useStore.getState()))
      },
      paneNow: () => paneOfTarget(t) ?? undefined,
      // 工作树 / 账号只能记在叶子上；没有叶子的老节点记不了 = 起不了，请到电脑上启动
      setWorktree: (wt) => { const tab = tabOf(); if (!tab || !leafId) throw Error('not-ready'); return useStore.getState().setAgentWorktree(tab, leafId, wt) },
      setAccount: (id) => { const tab = tabOf(); if (!tab || !leafId) throw Error('not-ready'); return useStore.getState().setAgentAccount(tab, leafId, id) },
      tr: (key, vars) => tr(key as Parameters<typeof tr>[0], vars), drafts: personalRoleDrafts, isPluginRoleId
    })
    // 准备途中节点被删、或被别处先起了：作废
    const alive = (): boolean => { const now = paneOfTarget(t); return !!now && !now.sessionId }
    const params = await preparePaneStart(ctx, alive, async (action) => { await action() })
    if (!leafId) delete (params as { agentLeafId?: string }).agentLeafId
    return { ok: true, params }
  } catch (e) {
    return { ok: false, error: phoneStartError(e, (key) => tr(key as Parameters<typeof tr>[0])) }
  }
}

/** 准备 + 起会话。retryFresh：这次失败后可以清掉 resumeId 当全新会话再起一次（准备阶段就失败的、存档里记着个人角色的不行，同电脑） */
async function startLikeDesk(t: DeskStartTarget, extra: { origin: 'phone' | 'assistant' | 'desk'; message: string }): Promise<StartOutcome> {
  const prepared = await prepareLikeDesk(t)
  if (!prepared.ok) return prepared
  const r = await window.api.agentChat.start({ ...prepared.params, origin: extra.origin, message: extra.message })
  return { ...r, retryFresh: !prepared.params.personalRoleRestore && !(!r.ok && r.personalRoleRestoreBlocked) }
}

/** resumeId 续不上了 → 清掉，免得下次电脑上打开还拿它去试（同 AgentChatView 的兜底） */
function clearResume(leafId: string | undefined): void {
  if (!leafId) return
  const st = useStore.getState()
  for (const t of st.tabs) if (findLeaf(t.root, leafId)) { st.setAgentResumeId(t.id, leafId, ''); return }
}

/** 在一棵分屏树里找某个 leaf。**递归而不是 collectLeaves** —— 这里只要一个，
 *  不值得为它把整棵树摊平 */
function findLeaf(node: unknown, leafId: string): { pane: { kind: string; sessionId?: string } } | null {
  const n = node as { type?: string; id?: string; pane?: { kind: string; sessionId?: string }; children?: unknown[] }
  if (!n) return null
  if (n.type === 'leaf') return n.id === leafId && n.pane ? { pane: n.pane } : null
  for (const c of n.children ?? []) {
    const f = findLeaf(c, leafId)
    if (f) return f
  }
  return null
}

let bound = false

/** 挂上监听。App 挂载时调一次；重复调用是空操作（HMR 下会重入）。 */
export function bindPhoneProvider(): void {
  if (bound) return
  bound = true
  window.api.phone.onQuery(({ id, action, args }) => {
    // **异步了**（status 要读甘特图），但仍然一定要 reply ——
    // 不 reply 主进程会一直等到超时，用户看到「电脑正忙」而真实原因埋在这里
    void answer(action, args ?? {})
      .catch((e) => {
        console.error('[phone] provider 出错', action, e)
        return null
      })
      .then((data) => window.api.phone.reply(id, data))
  })
}
