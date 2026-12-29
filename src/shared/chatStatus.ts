// 看板上每段对话自己的状态（2026-12-23）。值 = BoardColumn.id；null = 用户明确放进「未分类」。
//
// **没有记录 ≠ 未分类**：没有就跟着派它的那段对话、再跟着项目的状态走（features/board/boardTree.ts 的 effectiveOf）。
// 所以旧数据一条都不用迁：升级后每段对话都落在它项目原来那一列。
//
// 键 = 对话的存档名（画布节点的 chatId ?? 节点 id，见 status/recentDone.ts 的 openChats），重启后不变。
// 以 `run:` 开头的是派出去的成员：会话号每次启动从头编，存下来会贴到别人身上，**只在内存里，永不落盘**。
export type ChatStatusMap = Record<string, string | null>
export interface ChatStatusPatch { set?: ChatStatusMap; clear?: string[] }

/** 文件里最多留多少条。超了丢最早设的：那些对话多半早就关了 */
export const CHAT_STATUS_MAX = 5000
const KEY_MAX = 200
const ID_MAX = 64

export const isRunKey = (key: string): boolean => key.startsWith('run:')
const okKey = (k: unknown): k is string => typeof k === 'string' && k !== '' && k.length <= KEY_MAX && k !== '__proto__'
const okVal = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v !== '' && v.length <= ID_MAX)

export function sanitizeChatStatus(raw: unknown): ChatStatusMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const ok = Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string | null] => okKey(e[0]) && !isRunKey(e[0]) && okVal(e[1]))
  return Object.fromEntries(ok.slice(-CHAT_STATUS_MAX))
}

/** 改过的键挪到最后（= 最近设的），截断时先丢最早的 */
export function patchChatStatus(map: ChatStatusMap, patch: ChatStatusPatch): ChatStatusMap {
  const next = { ...map }
  for (const k of patch.clear ?? []) if (okKey(k)) delete next[k]
  for (const [k, v] of Object.entries(patch.set ?? {})) if (okKey(k) && okVal(v)) { delete next[k]; next[k] = v }
  return next
}

/** 把 patch 动到的键恢复成 map 里现在的样子（撤销用） */
export function inversePatch(map: ChatStatusMap, patch: ChatStatusPatch): ChatStatusPatch {
  const set: ChatStatusMap = {}, clear: string[] = []
  for (const k of new Set([...(patch.clear ?? []), ...Object.keys(patch.set ?? {})])) {
    if (Object.hasOwn(map, k)) set[k] = map[k]
    else clear.push(k)
  }
  return { set, clear }
}

/** 对话第一次放上画布，存档名从窗格 id 换成节点 id：状态跟着换过去。没有要换的回 null */
export function rekeyPatch(map: ChatStatusMap, nodes: Iterable<{ id: string; leafId?: string; chatId?: string }>): ChatStatusPatch | null {
  const set: ChatStatusMap = {}, clear: string[] = []
  for (const n of nodes) {
    const key = n.chatId ?? n.id
    if (!n.leafId || n.leafId === key || !Object.hasOwn(map, n.leafId)) continue
    if (!Object.hasOwn(map, key)) set[key] = map[n.leafId]
    clear.push(n.leafId)
  }
  return clear.length ? { set, clear } : null
}
