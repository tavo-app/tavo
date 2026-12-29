import { botTaskId } from '../status/botActivity.ts'
import type { LayoutNode } from '../../layout.ts'
import { collectLeaves } from '../../layout.ts'
import { sessionTitle } from '../agentChat/chatTitle.ts'
import { statusTagOf, statusCountOf, type StatusTagSpec } from '../status/statusTag.ts'
import type { TabRow } from '../status/machine.ts'
import type { ConversationRowStatus } from '../../ui/ConversationRow'
import type { T } from '../../../../shared/i18n/index.ts'

/** 标签里这里用到的几项（TermTab 的子集，测试好造） */
export interface RowTab {
  id: string
  title: string
  customTitle?: boolean
  projectId: string | null
  /** 悬停提示里的工作目录 */
  cwd?: string
  root: LayoutNode
  activeLeafId: string
}

export interface SessionRow {
  botId?: string
  botTaskId?: string
  botConversation?: true
  tabId: string
  cwd: string
  /** 标题取自哪个对话叶子（活动叶子是对话就用它，否则标签里第一个对话叶子） */
  chatLeafId: string
  title: string
  /** 那个对话套的角色（侧栏在状态图标后面画它的头像）；没套角色就不带这一项 */
  roleId?: string
  botOrder?: true
  /** 项目 Bot 的成员会话（今天是「状态 · 角色头像 · 标题」，不画 agent 图标；侧栏按它走 lead） */
  botMember?: true
  /** 行上是哪家 agent / 什么模型 / 多久前的三样原料（P2c-1 任务 6）：原样照抄那个对话叶子的 pane.cli / pane.resumeCli / pane.sessionId，
   *  **只对 kind === 'agent' 填**（项目 Bot 的三种行不填，长相与今天相同）；空串不带。先后不在这里挑——侧栏一律交给 chatRowMetaOf */
  paneCli?: string
  resumeCli?: string
  sessionId?: string
}

export interface ProjectSessions<T extends RowTab = RowTab> {
  /** 会话行：按标签原来的先后 */
  chats: SessionRow[]
  /** 不是会话的标签（终端 / 文件 / 网页 …）：交给细标签条。原样返回传进来的标签对象 */
  others: T[]
}

export function sessionRowsOf<T extends RowTab>(
  tabs: readonly T[],
  projectId: string | null,
  titles: ReadonlyMap<string, string>,
  isAssistant: (tab: T) => boolean,
  fallback: string
): ProjectSessions<T> {
  const chats: SessionRow[] = []
  const others: T[] = []
  for (const tab of tabs) {
    if (tab.projectId !== projectId || isAssistant(tab)) continue
    const leaves = collectLeaves(tab.root)
    const agents = leaves.filter((l) => l.pane.kind === 'agent' || l.pane.kind === 'botOrder' || l.pane.kind === 'botConversation' || l.pane.kind === 'botMember')
    if (agents.length === 0) {
      others.push(tab)
      continue
    }
    const chat = agents.find((l) => l.id === tab.activeLeafId) ?? agents[0]
    const roleId = chat.pane.kind === 'agent' ? chat.pane.roleId : chat.pane.kind==='botMember'&&chat.pane.projectId===projectId ? chat.pane.role : undefined
    const p = chat.pane
    chats.push({
      tabId: tab.id,
      cwd: tab.cwd ?? '',
      chatLeafId: chat.id,
      ...(chat.pane.kind === 'botConversation' && chat.pane.projectId === projectId ? {botId:chat.pane.botId,botTaskId:botTaskId(chat.pane)} : {}),
      ...(chat.pane.kind === 'botOrder' ? { botOrder: true as const } : chat.pane.kind === 'botConversation' ? { botConversation: true as const } : chat.pane.kind === 'botMember' ? { botMember: true as const } : {}),
      title: chat.pane.kind !== 'agent' ? tab.title : sessionTitle({ customTitle: tab.customTitle ? tab.title : undefined, chatTitle: titles.get(chat.id), fallback }),
      ...(roleId ? { roleId } : {}),
      ...(p.kind === 'agent' && p.cli ? { paneCli: p.cli } : {}),
      ...(p.kind === 'agent' && p.resumeCli ? { resumeCli: p.resumeCli } : {}),
      ...(p.kind === 'agent' && p.sessionId ? { sessionId: p.sessionId } : {})
    })
  }
  return { chats, others }
}

/** 侧栏一条会话行怎么画（P2c-1 任务 6 复核从 Sidebar 抽出的判据；行为测试在 sessionRows.test.ts） */
export interface SessionRowLook {
  /** 项目 Bot 的三种行之一：行上不画 agent / 模型 / 时间，排版用 ConversationRow 的 fit（长相与今天相同） */
  bot: boolean
  /** 头像位：avatar = AgentAvatar（普通对话行，套了角色时角色头像叠 agent 角标）；botMark = BotIdentityMark（Bot 对话行，
   *  项目对得上才有 botId）；botOrder = UsersIcon（工单行）；memberFace = 角色 RoleFace（成员行、找得到角色卡时）；none = 什么都不画 */
  lead: 'avatar' | 'botMark' | 'botOrder' | 'memberFace' | 'none'
  /** 执行状态：statusTagOf 的档位 / 语气 / 图形 + 个数；null = 不画 */
  status: (StatusTagSpec & { n: number }) | null
  /** 头像在不在跑（还在跑但叫了你，算「轮到你」，不算在跑） */
  faceState: 'run' | 'idle'
}

/**
 * 状态判据和项目行同一套映射（statusTag.ts），口径也一样——attn 优先于 top；项目行说「这个项目里最急的那档」，
 * 这里说「这个标签里最急的那档」，两级对得上才看得出是谁在等你。Bot 任务行和别的行同一条：有状态就画（侧栏 Bot 行不再挂活动标签，
 * 状态由这一格说——Bot 协作流程那次合并定的，P2c-1 合进来时以它为准）。`hasCard` = 列表层按 roleId 找到了角色卡（成员行有卡才画 RoleFace）。
 */
export function sessionRowLook(row: SessionRow, st: Pick<TabRow, 'top' | 'attn' | 'count'> | undefined, hasCard: boolean): SessionRowLook {
  const bot = !!(row.botConversation || row.botOrder || row.botMember)
  const lead: SessionRowLook['lead'] = !bot ? 'avatar'
    : row.botConversation ? (row.botId ? 'botMark' : 'none')
    : row.botOrder ? 'botOrder'
    : hasCard ? 'memberFace' : 'none'
  const look = termStatusLook(st)
  return { bot, lead, status: look.status, faceState: look.faceState }
}

/**
 * 一条对话此刻的状态长什么样、头像跑不跑——侧栏会话行与画布对话节点头共用这一份判据（P2c-1 任务 7 复核：节点头原先只按 statusOf，
 * 「在跑但叫了你」只显示在跑，提醒丢了）。attn 优先于 top（statusTag.ts）：叫了你就是「轮到你」、头像不跑；没状态 = null。
 * 节点头传的是单个任务的 { top, attn: 叫没叫你 ? 1 : 0, count: 1 }（useStatus.useTermRow）。
 */
export function termStatusLook(st: Pick<TabRow, 'top' | 'attn' | 'count'> | null | undefined): Pick<SessionRowLook, 'status' | 'faceState'> {
  return {
    status: st ? { ...statusTagOf(st.top, st.attn), n: statusCountOf(st.top, st.attn, st.count) } : null,
    faceState: st && st.attn === 0 && st.top === 'running' ? 'run' : 'idle'
  }
}

/** 状态格要的那份（ConversationRow 的 status）：档位 / 语气 / 图形照搬（「轮到你」是 decision 实心档），读屏名与悬停提示按个数挑词条 */
export function rowStatusOf(s: SessionRowLook['status'], t: T): ConversationRowStatus | null {
  if (!s) return null
  return { tier: s.tier, tone: s.tone, glyph: s.glyph, label: s.n > 1 ? t(s.labelKeyN, { n: String(s.n) }) : t(s.labelKey) }
}

/** 侧栏里一条历史会话行（还没打开的存档） */
export interface HistoryRow {
  hasPersonalRoleSnapshot?: true
  /** 存档名（= 对话节点的 chatId / 节点 id），采用时按它读 */
  leafId: string
  resumeId: string | null
  resumeCli: string | null
  title: string
  savedAt: number
}

/** 历史条目里这几项就够（HistorySummary 的子集，测试好造） */
export interface HistoryItem {
  hasPersonalRoleSnapshot?: true
  leafId: string
  resumeId: string | null
  resumeCli: string | null
  savedAt: number
  preview: string
  pinned: boolean
}

/** 历史会话行默认露几条、「展开显示」每次再加几条（一期方案 1c） */
export const HISTORY_FIRST = 5
export const HISTORY_STEP = 10

/**
 * 把项目的存档列表整理成侧栏历史行：去掉已经开着的（按存档名）、置顶优先、其余按保存时间倒序，再按「已显示几条」截断。
 * 标题用第一条用户消息（titleOf 由调用方给，便于测试）；空预览用兜底。
 */
export function historyRowsOf(
  items: readonly HistoryItem[],
  openKeys: ReadonlySet<string>,
  shown: number,
  titleOf: (preview: string) => string | null,
  fallback: string
): { rows: HistoryRow[]; hasMore: boolean; remaining: number } {
  const all = items
    .filter((h) => !openKeys.has(h.leafId))
    .slice()
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.savedAt - a.savedAt)
  const rows = all.slice(0, Math.max(0, shown)).map((h) => ({
    leafId: h.leafId,
    ...(h.hasPersonalRoleSnapshot ? {hasPersonalRoleSnapshot:true as const} : {}),
    resumeId: h.resumeId,
    resumeCli: h.resumeCli,
    savedAt: h.savedAt,
    title: titleOf(h.preview) ?? fallback
  }))
  return { rows, hasMore: all.length > rows.length, remaining: all.length - rows.length }
}
