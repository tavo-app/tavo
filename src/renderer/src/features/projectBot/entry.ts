import { useSyncExternalStore } from 'react'
import { useStore } from '../../store'
import { projectIdOfFrame } from '../../store/canvas/frameProjectId'
export interface BotEntry {
  projectId: string
  frameId?: string
  botId?: string
  /** Explicit human-entered goal; used only for a new, unsent conversation in this window. */
  initialGoal?:string
  /** Welcome card only: a first-time project skips the empty Bot list. */
  createIfEmpty?: true
}
let current: BotEntry | null = null
const watchers = new Set<() => void>()
export const dismissBotEntry = () => {
  current = null
  watchers.forEach((f) => f())
}
export const currentBotEntry = () => current
export function showBotEntry(entry: BotEntry) {
  const s = useStore.getState()
  if (
    !s.projects.some((p) => p.id === entry.projectId) ||
    (entry.frameId && projectIdOfFrame(s.canvas.frames, entry.frameId) !== entry.projectId)
  )
    return
  current = { ...entry }
  watchers.forEach((f) => f())
}
export function showFrameBotEntry(frameId: string) {
  const id = projectIdOfFrame(useStore.getState().canvas.frames, frameId)
  if (id) showBotEntry({ projectId: id, frameId })
}
const subscribe = (cb: () => void) => {
  watchers.add(cb)
  return () => {
    watchers.delete(cb)
  }
}
export const useBotEntry = () => useSyncExternalStore(subscribe, currentBotEntry)
