// 渲染层「接上 / 移除插件」的唯一入口（P2，spec 7.1 / 7.4）：征询卡、兜底入口、@、徽标菜单都经 pluginChatActions 调这里。
// 有会话：一次投递给主进程插件操作队列，只写它回传的整份列表（按 rev 丢乱序旧包）——渲染层不读改写列表，旧调查 §7.1 的覆盖竞态不存在；
// 主进程忙也收（本轮结束再停进程），所以不再需要 30 秒空闲等待器。
// 空态（还没起会话）：直接改 pane（spec 7.1 唯一例外），起会话时随 agentChat:start 带过去。
// **启动中（已调 agentChat:start、sessionId 还没到手）不直写**（终审 I1）：start 已带着旧列表走了，主进程在第一条消息里发 rev 0 的整份状态，
// 回放后 AgentChatView 的同步 effect 把 pane 盖回去——移除了的插件过一会儿又回来；@ 接上的插件徽标在、会话却没有它的工具，@ 里还显示「已接」接不了。
// 这一次不执行，结果带 reason 'starting'，界面说一句 chat.plug.starting。
// 这个文件不 import store / window（node --test 加载不了 store 链，见 agentPanePersist.ts 文件头），依赖全由调用方注入；
// 绑定 store 与 window.api 的真实现在 pluginChatActions.ts（它 re-export 本文件，组件只 import 那边）。
import type { PluginListReply } from '../../../../shared/agentChat'
import { attachEligibility, type AttachKind } from '../../../../shared/attachEligibility.ts'
import type { AttachablePlugin } from './cardAttach'

export interface PluginChatDeps {
  attach: (sessionId: string, ids: string[]) => Promise<PluginListReply>
  detach: (sessionId: string, id: string) => Promise<PluginListReply>
  getIds: () => readonly string[]
  setIds: (ids: readonly string[]) => void | Promise<void>
  /** 同一会话只收不小于已见过的 rev（IPC 回包与 plugin.status 事件共用一张表） */
  acceptRev: (sessionId: string, rev: number) => boolean
  list: () => Promise<readonly AttachablePlugin[]>
  /** 接上之后的界面副作用（P2 Task 13：逐个走统一的开面板入口 openPluginForChat，主动打开）。
   *  ids = 这次请求里**接上了的**插件，含主进程回 already 的（本来就接着）——不然再选一个已接着、但面板被关掉的应用，
   *  回「已打开面板」却什么都没出来（Task 8 审查）。所以实现必须幂等（开着的页签只切过去闪一下，不开第二个）。
   *  节点首次拉宽 + 让开邻居由 PluginDockHost 在侧面板第一次出现时做（Task 12），这里不管尺寸 */
  afterAttach: (ids: readonly string[]) => void
  /** 这条对话正在启动（已调 agentChat:start、sessionId 还没到手）：空态不直写 pane（终审 I1）。真实现查 chatStarting(leafId) */
  starting?: () => boolean
}
export interface AttachResult { id: string; ok: boolean; reason?: string; name: string; kind?: AttachKind }
/** 启动中没执行的结果原因（终审 I1） */
export const PLUGIN_STARTING = 'starting'

// 正在启动的对话（按 leafId）：AgentChatView 的 starting 状态报到这里。PluginDockHost 包在对话外面、拿不到 AgentChatView 的局部状态，
// 坏插件页签「从对话移除」也要查它，所以放模块级、按 leafId 查（只在内存，不落盘）
const startingLeaves = new Set<string>()
export function markChatStarting(leafId: string, on: boolean): void {
  if (on) startingLeaves.add(leafId)
  else startingLeaves.delete(leafId)
}
export function chatStarting(leafId: string): boolean {
  return startingLeaves.has(leafId)
}

const seenRev = new Map<string, number>()
/** rev ≥ 已见过的才收（乱序到达的旧回包 / 旧事件被丢）。同一个 rev 再来也收：每条消息重发状态时列表没变、rev 不动 */
export function acceptPluginRev(sessionId: string, rev: number): boolean {
  if (rev < (seenRev.get(sessionId) ?? -1)) return false
  seenRev.set(sessionId, rev)
  return true
}

export async function attachPlugins(sessionId: string | undefined, ids: readonly string[], d: PluginChatDeps): Promise<AttachResult[]> {
  const list = await d.list().catch(() => [] as AttachablePlugin[])
  const meta = (id: string): { name: string; kind?: AttachKind } => {
    const p = list.find((x) => x.id === id)
    return { name: p?.displayName ?? id, kind: attachEligibility(p, {}).kind ?? undefined }
  }
  const before = d.getIds()
  if (!sessionId) {
    // 启动中：不直写（会被第一份状态事件撤销），每个 id 回一行「没执行」，交给界面说人话
    if (d.starting?.()) return ids.map((id) => ({ id, ok: false, reason: PLUGIN_STARTING, ...meta(id) }))
    const next = [...before, ...ids.filter((id, i) => !before.includes(id) && ids.indexOf(id) === i)]
    try { await d.setIds(next) } catch { return ids.map(id => ({ id, ok: false, reason: 'error', ...meta(id) })) }
    // 空态每个都算接上（本来就接着的也算）：去重、按请求顺序交给界面副作用
    const ok = ids.filter((id, i) => ids.indexOf(id) === i)
    if (ok.length) d.afterAttach(ok)
    return ids.map((id) => ({ id, ok: true, ...meta(id) }))
  }
  let r: PluginListReply
  try { r = await d.attach(sessionId, [...ids]) } catch { return ids.map((id) => ({ id, ok: false, reason: 'error', ...meta(id) })) }
  // reason 'none' = 会话已不在主进程 / 没传有效 id：回的 pluginIds 与 rev 都是占位（会话不在时是 [] 和 0），照写会把 pane 上的列表清空
  if (r.reason !== 'none' && d.acceptRev(sessionId, r.rev)) {
    try { await d.setIds(r.pluginIds) } catch { return ids.map(id => ({ id, ok: false, reason: 'error', ...meta(id) })) }
    // 接上了的（含 already）且确实在回传列表里：旧 rev 的包、没接上的都不碰界面（不然不在列表里的插件会被当成「没接」旁开到画布上）
    const ok = r.results.filter((x) => x.ok && r.pluginIds.includes(x.id)).map((x) => x.id).filter((id, i, a) => a.indexOf(id) === i)
    if (ok.length) d.afterAttach(ok)
  }
  // 回包没有逐个结果（会话不在了）：每个请求的 id 都要有一行说明，不能让调用方拿到空数组就当成功
  if (!r.results.length) return ids.map((id) => ({ id, ok: false, reason: r.reason ?? 'error', ...meta(id) }))
  return r.results.map((x) => ({ ...x, ...meta(x.id) }))
}

/** 启动中（空态、starting）回 false 且不改 pane：界面在确认前 / 确认时先查 starting 给 chat.plug.starting（confirmRemovePlugin 的 starting 参数），这里是兜底 */
export async function detachPlugin(sessionId: string | undefined, id: string, d: PluginChatDeps): Promise<boolean> {
  if (!sessionId) {
    if (d.starting?.()) return false
    try { await d.setIds(d.getIds().filter((x) => x !== id)); return true } catch { return false }
  }
  let r: PluginListReply
  try { r = await d.detach(sessionId, id) } catch { return false }
  if (r.reason !== 'none' && d.acceptRev(sessionId, r.rev)) { try { await d.setIds(r.pluginIds) } catch { return false } }
  return r.ok
}
