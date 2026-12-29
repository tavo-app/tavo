// 协作看板与对话右侧「协作」页的数据源：主进程推的会话快照（main/agentChat/briefPush.ts），替代原来每 2 秒 listSessions 轮询。
//
// **全应用只挂一个 preload 订阅**，组件经 useSyncExternalStore 读同一份 —— 看板、「协作」页、自动收起
// 同时在的时候不会各挂各的。第一次用时主动拉一次（推送只在有变化时才来，冷启动那刻可能还没有）。
// 「多久没动」要的「现在」用本地时钟（useNowTick），不再靠轮询顺带刷新。

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { BotConversationKey } from '../../../../shared/botConversation'

let snapshot: SessionBrief[] | null = null
const subs = new Set<() => void>()
let unsubscribePreload: (() => void) | null = null

function set(list: SessionBrief[]): void {
  snapshot = list
  subs.forEach((f) => f())
}

function subscribe(fn: () => void): () => void {
  subs.add(fn)
  if (!unsubscribePreload) {
    unsubscribePreload = window.api.agentChat.onBriefs(set)
    if (!snapshot) void window.api.agentChat.listSessions().then((l) => { if (!snapshot) set(l) }).catch(() => set([]))
  }
  return () => {
    subs.delete(fn)
    if (!subs.size && unsubscribePreload) {
      unsubscribePreload()
      unsubscribePreload = null
    }
  }
}

/** null = 还没拿到第一份 */
export function useTeamBriefs(): SessionBrief[] | null {
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** 不在渲染里读的地方用（P2c-1 任务 8：双击项目菜单建菜单项那一刻现读；CanvasStage 只在项目菜单开着时订阅、关着时不订阅）：此刻这份快照，null = 还没拿到第一份 */
export function getTeamBriefs(): SessionBrief[] | null {
  return snapshot
}

/** 同上：不经 React 订阅推送（和 useTeamBriefs 共用这一个 preload 订阅；第一次订阅时照样主动拉一次）。返回退订 */
export function subscribeTeamBriefs(fn: () => void): () => void {
  return subscribe(fn)
}

const noSubscribe = (): (() => void) => () => {}
/** 会话 id → 上次交出去的那条快照与它的指纹。主进程每次推的都是整份新数组，同一条会话的对象每次都换，
 *  按引用比的话任何一次推送都会让所有挂着的节点重渲染——指纹没变就交回上次那个对象 */
const briefSeen = new Map<string, { key: string; brief: SessionBrief }>()

/** 此刻这条会话的快照，指纹没变就交回上次那个对象（`useTeamBrief` 的取值函数；导出给 useTeamBriefs.test.ts 直接钉） */
export function teamBriefOf(id: string): SessionBrief | undefined {
  const b = snapshot?.find((x) => x.id === id)
  if (!b) { briefSeen.delete(id); return undefined }
  // 只放节点头用得上的三样（P2c-1 终审 B-M2：节点头不显示时间，lastActiveAt 进指纹会让跑着的对话每次活动推送都重渲染一次节点头）
  const key = `${b.alive ? 1 : 0}|${b.cli}|${b.model ?? ''}`
  const seen = briefSeen.get(id)
  if (seen && seen.key === key) return seen.brief
  briefSeen.set(id, { key, brief: b })
  return b
}

/** 只取一条会话的快照（按会话 id；画布对话节点标题用，P2c-1 任务 7）。没有 id 就不订阅、也不触发第一次拉取（终端 / 文件这类面板不订阅）；
 *  有 id 时只在这条会话的 alive / cli / model 变了才换对象（别的会话推送、这条只是又活动了一下都不让它重渲染）——
 *  所以交出去的对象里这三项以外的字段（含 lastActiveAt）可能是旧的，要读别的字段请用 useTeamBriefs */
export function useTeamBrief(id: string | undefined): SessionBrief | undefined {
  return useSyncExternalStore(id ? subscribe : noSubscribe, () => (id ? teamBriefOf(id) : undefined))
}

/** 这段对话的「先别投递」此刻开着没有（SessionBrief.inboxHeld）。只交出真假，别的推送不让它重渲染 */
export const inboxHeldOf = (id: string): boolean => !!snapshot?.find((b) => b.id === id)?.inboxHeld
export function useInboxHeld(id: string | undefined): boolean {
  return useSyncExternalStore(id ? subscribe : noSubscribe, () => !!id && inboxHeldOf(id))
}

/** 项目 Bot 那段对话此刻的会话（Bot 的窗格不记会话号，按对话认；会话不在 = undefined） */
export function botLeadOf(key: BotConversationKey, briefs = snapshot): SessionBrief | undefined {
  return briefs?.find(
    ({ owner, botKey: k }) =>
      owner === 'bot' && k?.projectId === key.projectId && k.botId === key.botId && k.conversationId === key.conversationId
  )
}

/** 它派出去的队伍此刻怎样（SessionBrief.crew，主进程算的）。只交出这一个值：别的会话推送不让 Bot 的整个对话面板重渲染 */
export function useBotCrewPulse(key: BotConversationKey): SessionBrief['crew'] {
  return useSyncExternalStore(subscribe, () => botLeadOf(key)?.crew)
}
/** 它此刻的会话号（同上，只交出这一个值） */
export function useBotLeadId(key: BotConversationKey): string | undefined {
  return useSyncExternalStore(subscribe, () => botLeadOf(key)?.id)
}

/** 派他们出去的 Bot 会话关了、还没有人接手：这段对话发下一句话就接着管（stuck: false），还是人就是这段对话派的、它却接不回来了，
 *  得另开一段（stuck: true）。n = 还没收尾的人数。
 *  真正由谁接手在主进程定（projectBot/toolConversation.ts 的 heirTo），这里只决定面板上那一句提示；
 *  `open` = 这段对话发下一句话会新起会话（现在没开着，也不是接不回的旧对话） */
export function leftCrewOf(key: BotConversationKey, engine: string | undefined, open: boolean, briefs = snapshot): { stuck: boolean; n: number } | undefined {
  const crews = new Map<string | undefined, NonNullable<SessionBrief['leftBy']>>()
  for (const { parentId, leftBy } of briefs ?? []) if (leftBy?.projectId === key.projectId && leftBy.botId === key.botId) crews.set(parentId, leftBy)
  let stuck = 0, next = 0
  for (const c of engine ? crews.values() : []) {
    const mine = c.conversationId === key.conversationId, gone = !c.resumable || c.cli !== engine
    if (mine && gone) stuck += c.n
    else if (mine || (gone && open)) next += c.n
  }
  return stuck || next ? { stuck: stuck > 0, n: stuck || next } : undefined
}

/** 同上，只交出一个数（负的 = 得另开一段），别的会话推送不让整个面板重渲染 */
export function useLeftCrew(key: BotConversationKey, engine: string | undefined, open: boolean): { stuck: boolean; n: number } | undefined {
  const n = useSyncExternalStore(subscribe, () => {
    const c = leftCrewOf(key, engine, open)
    return c ? (c.stuck ? -c.n : c.n) : 0
  })
  return n ? { stuck: n < 0, n: Math.abs(n) } : undefined
}

/** 本地时钟：每 ms 毫秒刷新一次「现在」 */
export function useNowTick(ms = 5_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [ms])
  return now
}
