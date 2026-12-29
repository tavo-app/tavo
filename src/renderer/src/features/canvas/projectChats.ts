// 双击画布空白弹出的「项目菜单」里，hover 一个项目时展开的 AI 对话子菜单的数据层。
// **纯函数，不碰 store / React / i18n** —— 状态快照、对话标题、兜底名全部由调用方递进来，
// 所以能直接用 node --test 钉住（写错了不会崩、只会让某个在跑的对话从子菜单里消失，只有测试抓得住）。
//
// 口径：
//   · 「AI 对话模块」= 画布上有节点的 agent 面板（节点的 leafId 指向一个 kind==='agent' 的叶子）。
//     没有画布节点的（助理对话、只在分屏里开的）不算「模块」，不列。
//   · 属于哪个项目看**所在标签页的 projectId**（和状态机 locate 同一口径，状态行才对得上）。
//   · 在不在运行**逐个对话**用状态机的 statusOf 算，不读 ProjectRow.top ——
//     项目同时有「等你批准」和「在跑」时 top 显示的是前者（03b 2026-09-28「双击项目菜单排序例外」写着这条）。
//   · 「运行中」= running，或 approval（它卡在等你批准 / 回应上，对话本身是 busy 的）。
//   · done（跑完了你还没看）单独一组，排在运行中**上面**；没有任何状态的归「其他」（默认折叠）。
import { botTaskId } from '../status/botActivity.ts'
import { collectLeaves } from '../../layout.ts'
import { statusOf, urgencyCmp, type RawSignals, type TermState } from '../status/machine.ts'

export interface ChatEntry {
  /** 它在哪个标签页里（聚焦时要 setActiveLeaf(tabId, leafId)，和状态机 locate 的落点一致） */
  tabId: string
  leafId: string
  frameId: string
  nodeId: string
  /** 会话 id（ac-N）；还没起过会话的对话是 undefined —— 状态信号是按它记的，聚焦时也靠它清提醒 */
  sessionId?: string
  /** 节点上手动起的名字（可能没有） */
  name?: string
  /** 对话标题（最新摘要，没有就是第一句话）；对话没挂载 / 没说过话是 undefined */
  chatTitle?: string
  /** 显示的名字：手动名字 > 对话标题 > 兜底 */
  title: string
  state: TermState | null
  /** 最近一次变化的时刻，同档排序用（和状态机口径一致） */
  at: number
  /** 建面板时钉的 CLI（pane.cli）、续接会话的签发者（pane.resumeCli）、套的角色（pane.roleId）——P2c-1 任务 8，**只对 agent 叶子填**，
   *  项目 Bot 的对话一样都不填（子菜单里它的长相与今天相同）；pane 上没写的不留 undefined 键。
   *  行上是哪家 agent 只经 `chatRowMetaOf` 合（这两个 CLI 只是它的兜底，pane.cli 下拉换过也不变），别拿它们自己拼 */
  paneCli?: string
  resumeCli?: string
  roleId?: string
}

export interface ChatTab { id: string; title?: string; projectId?: string | null; root: unknown }
export interface ChatFrame { id: string; projectId?:string|null; nodes: { id: string; leafId?: string; name?: string }[] }

export interface ProjectChatDeps {
  tabs: readonly ChatTab[]
  frames: readonly ChatFrame[]
  raw: RawSignals
  /** leaf → 对话标题（chatTitles 注册表） */
  chatTitleOf: (leafId: string) => string | undefined
  /** 没名字也没标题时的兜底（「AI 对话」） */
  fallbackTitle: string
}

/** 一个项目下所有「在画布上有节点的 AI 对话」，不分状态。顺序 = 标签页顺序 × 叶子顺序（稳定、和画布里的先后一致）。 */
export function listProjectChats(projectId: string, deps: ProjectChatDeps): ChatEntry[] {
  const out: ChatEntry[] = []
  for (const tab of deps.tabs) {
    if (tab.projectId !== projectId) continue
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const leaf of collectLeaves(tab.root as any)) {
      const bot=leaf.pane.kind==='botConversation'?leaf.pane:null
      if (leaf.pane.kind !== 'agent' && (!bot || bot.projectId!==projectId)) continue
      const frame = deps.frames.find((f) => f.nodes.some((n) => n.leafId === leaf.id))
      const node = frame?.nodes.find((n) => n.leafId === leaf.id)
      if (!frame || !node || (bot && frame.projectId!==undefined && frame.projectId!==projectId)) continue
      const sessionId = bot ? botTaskId(bot) : (leaf.pane as { sessionId?: string }).sessionId || undefined
      const name = node.name?.trim() || undefined
      const chatTitle = (bot?tab.title:deps.chatTitleOf(leaf.id))?.trim() || undefined
      const state = sessionId ? statusOf(sessionId, deps.raw) : null
      const timing = sessionId ? deps.raw.ptyTiming[sessionId] : undefined
      const agent = bot ? null : (leaf.pane as { cli?: string; resumeCli?: string; roleId?: string })
      out.push({
        tabId: tab.id,
        leafId: leaf.id,
        frameId: frame.id,
        nodeId: node.id,
        sessionId,
        name,
        chatTitle,
        title: name ?? chatTitle ?? deps.fallbackTitle,
        state,
        at: timing?.lastDoneAt ?? timing?.roundStart ?? 0,
        ...(agent?.cli ? { paneCli: agent.cli } : {}),
        ...(agent?.resumeCli ? { resumeCli: agent.resumeCli } : {}),
        ...(agent?.roleId ? { roleId: agent.roleId } : {})
      })
    }
  }
  return out
}

export function splitProjectChats(entries: readonly ChatEntry[]): { done: ChatEntry[]; active: ChatEntry[]; rest: ChatEntry[] } {
  const isActive = (e: ChatEntry): boolean => e.state === 'running' || e.state === 'approval'
  const done = entries.filter((e) => e.state === 'done').sort((a, b) => b.at - a.at)
  const active = entries.filter(isActive).sort((a, b) => urgencyCmp(a.state!, a.at, b.state!, b.at))
  const rest = entries.filter((e) => !isActive(e) && e.state !== 'done')
  return { done, active, rest }
}

export function hasActiveChat(entries: readonly ChatEntry[]): boolean {
  return entries.some((e) => e.state === 'running' || e.state === 'approval')
}
