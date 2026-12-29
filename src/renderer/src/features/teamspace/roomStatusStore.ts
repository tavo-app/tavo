// 渲染层共享的 RoomStatus 快照：全应用只订阅一次（引用计数），状态胶囊 / 空间按钮圆点 / 团队面板共用。
// 刷新来源：room:changed、room:joinRequest（只刷新，绝不弹窗）、phone:status（隧道上下线只推它）。
import { useSyncExternalStore } from 'react'
import type { RoomStatus } from '../../../../shared/roomStatus.ts'

let snapshot: RoomStatus | null = null
const listeners = new Set<() => void>()
let stop: (() => void) | null = null
let seq = 0

export const getRoomStatusSnapshot = (): RoomStatus | null => snapshot

/** 纯：写入快照并通知订阅者（测试用，也是 refresh 的落点） */
export function applyStatus(st: RoomStatus | null): void {
  snapshot = st
  for (const l of [...listeners]) l()
}
/** 测试用：清空快照与订阅状态 */
export function reset(): void {
  snapshot = null
  listeners.clear()
  if (stop) { stop(); stop = null }
  seq++
}

function refresh(): void {
  const room = (globalThis as { window?: { api?: { room?: { status?: () => Promise<RoomStatus> } } } }).window?.api?.room
  if (!room?.status) return
  const my = ++seq
  // 乱序回包只认最后一次请求
  void room.status().then((st) => { if (my === seq) applyStatus(st) }).catch(() => undefined)
}

function start(): void {
  const api = (globalThis as { window?: { api?: { room?: { onChanged?: (cb: () => void) => () => void; onJoinRequest?: (cb: () => void) => () => void }; phone?: { onStatus?: (cb: () => void) => () => void } } } }).window?.api
  if (!api?.room) return // 测试 / 无 preload 的网页环境：什么都不做
  refresh()
  const offs: Array<() => void> = []
  if (api.room.onChanged) offs.push(api.room.onChanged(refresh))
  if (api.room.onJoinRequest) offs.push(api.room.onJoinRequest(refresh))
  if (api.phone?.onStatus) offs.push(api.phone.onStatus(refresh))
  stop = () => { for (const o of offs) o() }
}

/** useSyncExternalStore 用：首个订阅者拉起全局订阅，最后一个走后撤掉 */
export function subscribeRoomStatus(cb: () => void): () => void {
  listeners.add(cb)
  if (listeners.size === 1 && !stop) start()
  return () => {
    listeners.delete(cb)
    if (listeners.size === 0 && stop) { stop(); stop = null }
  }
}

/** React 钩子：读共享快照 */
export function useRoomStatusSnapshot(): RoomStatus | null {
  return useSyncExternalStore(subscribeRoomStatus, getRoomStatusSnapshot)
}
