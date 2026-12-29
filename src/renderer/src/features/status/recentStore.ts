// 「最近结束」的存储与记账（口径见 recentDone.ts）。纯界面记录，和待办一样放 localStorage，重启保留。
import { useSyncExternalStore } from 'react'
import { collectLeaves, type LayoutNode } from '../../layout.ts'
import { useStore } from '../../store'
import { useSubscription } from '../../ui/effects.ts'
import { getChatLive } from '../agentChat/chatLive.ts'
import { getChatTitles } from '../agentChat/chatTitles.ts'
import { addRecent, justFinished, openChats, parseRecent, syncNames, type OpenChat, type RecentChat } from './recentDone.ts'

export const RECENT_LS_KEY = 'eas-term-recent-chats'

const read = (): RecentChat[] => {
  try { return parseRecent(JSON.parse(localStorage.getItem(RECENT_LS_KEY) ?? '[]')) } catch { return [] }
}
let list: readonly RecentChat[] = read()
const listeners = new Set<() => void>()
const subscribe = (cb: () => void): (() => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export const useRecentChats = (): readonly RecentChat[] => useSyncExternalStore(subscribe, () => list)

type Snap = ReturnType<typeof useStore.getState>
export const openChatsOf = (s: Pick<Snap, 'tabs' | 'canvas'>): OpenChat[] =>
  openChats({ tabs: s.tabs, frames: s.canvas.frames }, (root) => collectLeaves(root as LayoutNode))
/** 还没完：在跑，或停下来等用户批准 / 回应 */
export const chatBusy = (s: Pick<Snap, 'runningPtys' | 'ptyAsking' | 'ptyApproval'>, id: string): boolean =>
  s.runningPtys.includes(id) || !!s.ptyAsking[id] || !!s.ptyApproval[id]

function note(s: Snap, before: Snap): void {
  const ids = s.runningPtys === before.runningPtys ? [] : justFinished(before.runningPtys, s.runningPtys, (id) => chatBusy(s, id))
  // 改名会同步到 tabs（canvasSlice.renameNode），拖动、缩放不会：只在 tabs 变了时对一次名字
  if (!ids.length && (s.tabs === before.tabs || !list.length)) return
  const chats = openChatsOf(s), now = Date.now()
  let next = syncNames(list, chats)
  for (const id of ids) {
    const c = chats.find((x) => x.taskId === id)
    if (!c) continue
    const cli = getChatLive().get(c.leafId)?.cli || c.resumeCli || c.paneCli
    next = addRecent(next, {
      key: c.key, projectId: c.projectId, title: c.name || getChatTitles().get(c.leafId) || '', at: now, ...(c.name ? { name: c.name } : {}),
      ...(cli && !c.bot ? { cli } : {}), ...(c.roleId ? { roleId: c.roleId } : {}), ...(c.bot ? { bot: c.bot } : {})
    })
  }
  if (next === list) return
  list = next
  try { localStorage.setItem(RECENT_LS_KEY, JSON.stringify(list)) } catch { /* 存不下就只在本次运行里有 */ }
  for (const l of [...listeners]) l()
}

/** 挂在 App 顶层：哪个视图开着都要记 */
export function useRecentChatLog(): void {
  useSubscription(useStore.subscribe, note)
}
