import { createContext } from 'react'
import type { ShelfFile } from './shelfProjectFiles'
import type { AssetFilter } from '../../../../shared/conversationShelf'
import type { ShelfContext } from '../canvas/placeConversationAsset'
import { readGroup, receive, receiptState, type ShelfGroup } from '../../../../shared/conversationShelf.ts'
import type { TurnOutput } from '../../../../shared/turnOutput'
// Per-window LRU. Holds lightweight receipts/tabs only (a file opened from the project is its path); never file contents, URLs, media, prompts or plugin payloads.
const memory = () => ({
  receipts: receiptState(),
  used: new Set<string>(),
  opened: [] as string[],
  plugin: null as string | null,
  pluginFilter: 'all' as 'all' | 'used' | 'attached',
  file: null as string | null,
  files: [] as ShelfFile[],
  /** 资产页有没有一个还没选文件的新页签 */
  fresh: false,
  filter: 'all' as AssetFilter | 'code'
})
const recent = new Map<string, ReturnType<typeof memory>>()
function prefs(key: readonly string[]) {
  const k = JSON.stringify(key)
  const v = recent.get(k) ?? memory()
  recent.delete(k)
  recent.set(k, v)
  if (recent.size > 32) recent.delete(recent.keys().next().value!)
  return v
}
/** View state only. The identity tuple is never sent to the host. */
export class ShelfUiFeed {
  readonly prefs: ReturnType<typeof memory>
  constructor(scope: readonly string[]) {
    this.prefs = prefs(scope)
  }
  private get receipts() {
    return this.prefs.receipts
  }
  private get ids() {
    return this.prefs.used
  }
  private listeners = new Set<() => void>()
  private serial = 0
  open: ShelfGroup | null = null
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.serial
  protected notify() {
    this.serial++
    for (const f of this.listeners) f()
  }
  get unread() {
    return this.receipts.unread
  }
  get used() {
    return this.ids
  }
  select(group: ShelfGroup | null) {
    this.open = group
    if (group && readGroup(this.receipts, group)) this.notify()
  }
  note(group: ShelfGroup, key: string) {
    if (receive(this.receipts, group, key, this.open)) this.notify()
  }
}
// Only this subtype carries a personal chat's authorized IPC/history context.
export class ShelfFeed extends ShelfUiFeed {
  constructor(readonly ctx: ShelfContext) {
    super(['personal',ctx.projectId,ctx.moduleId,ctx.historyKey])
  }
  hasCrew = false
  crewRevision = 0
  private dirtyCrew = false
  restoredCrew() {
    if (!this.hasCrew) {
      this.hasCrew = true
      this.notify()
    }
  }
  checkpoint = 0
  private durable = 0
  revision = 0
  history(ids: string[]) {
    let changed = false
    for (const id of ids)
      if (!this.used.has(id)) {
        this.used.add(id)
        changed = true
      }
    if (changed) this.notify()
  }
  plugin(id: string, call: string) {
    this.history([id])
    this.note('plugins', call)
  }
  dispatches: import('../../../../shared/shelfCrew').ArchivedBatch[] = []
  dispatched(batch: import('../../../../shared/shelfCrew').DispatchRecord) {
    if (this.dispatches.some((b) => b.id === batch.id)) return
    this.hasCrew = true
    this.dirtyCrew = true
    this.dispatches = [{ ...batch, round: 0 }, ...this.dispatches]
    this.checkpoint++
    this.note('crew', 'dispatch:' + batch.id)
    this.notify()
  }
  code(key: string) {
    this.checkpoint++
    this.note('assets', 'code:' + key)
  }
  output(output: TurnOutput) {
    // Keep no paths in the attention ledger. A changed receipt for the same file is new work.
    let h = 0
    for (const c of output.path) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0
    this.checkpoint++
    this.note('assets', output.at + ':' + h)
  }
  saved(stamp: number) {
    if (stamp > this.durable) {
      if (this.dirtyCrew) {
        this.crewRevision++
        this.dirtyCrew = false
      }
      this.durable = stamp
      this.revision++
      this.notify()
    }
  }
}
export const ConversationShelfContext = createContext<ShelfFeed | null>(null)
