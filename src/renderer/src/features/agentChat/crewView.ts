// 这段对话的协作数据给正文用：工作栏已经在算「派过哪几批、每人此刻怎样」（ShelfCrewPanel 的 useCrewModel），正文里的协作块和时间线
// 直接用同一份，不另起一套轮询。按面板的 leafId 对上；每位成员的每一步另从主进程取（agentChat.teamTrace）。
import { useSyncExternalStore } from 'react'
import { crewLane, laneKey, laneRef, type CrewLane, type CrewTrace } from '../../../../shared/crewTimeline.ts'
import type { ShelfBatch } from '../../../../shared/shelfCrew.ts'
import { useInterval, useRequest, useSubscription } from '../../ui/effects'

const NONE: readonly ShelfBatch[] = []
const views = new Map<string, readonly ShelfBatch[]>()
const listeners = new Set<() => void>()
const tell = (): void => { for (const f of [...listeners]) f() }
const serials = new WeakMap<object, number>()
let serial = 0
const serialOf = (o: object): number => {
  const n = serials.get(o) ?? ++serial
  serials.set(o, n)
  return n
}
/** 工作栏那边调：把算好的批次放出来；卸载时收回 */
export function usePublishCrew(leafId: string, batches: readonly ShelfBatch[]): void {
  useSubscription(() => {
    views.set(leafId, batches)
    tell()
    return () => { if (views.get(leafId) === batches) { views.delete(leafId); tell() } }
  }, () => {}, `${leafId}:${serialOf(batches)}`)
}
const subscribe = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export function useCrewBatches(leafId: string | undefined): readonly ShelfBatch[] {
  const read = (): readonly ShelfBatch[] => (leafId ? views.get(leafId) : undefined) ?? NONE
  return useSyncExternalStore(subscribe, read, read)
}

const POLL_MS = 1000
/** 这几批里每个人的一条线。`on` = 看得见；有人在干活时每秒补一次步骤，都收工后再补几次就停（收工那一刻主进程可能还没落完最后一步） */
export function useCrewLanes(batches: readonly ShelfBatch[], now: number, on: boolean): CrewLane[] {
  const refs = batches.flatMap((b) => b.roles.map((r) => laneRef(b, r)))
  // key 只认是哪些人：状态变了不换 key，已经取到的步骤不会闪没
  const got = useRequest<Map<string, CrewTrace>>(on && refs.length ? refs.map(laneKey).join('|') : null, async () => {
    const list = await window.api.agentChat.teamTrace(refs)
    return new Map(refs.map((r, i) => [laneKey(r), list[i]]))
  })
  const lanes = batches.flatMap((b) => b.roles.map((r) => crewLane(b, r, got.data?.get(laneKey(laneRef(b, r))), now)))
  const busy = lanes.some((l) => l.from !== undefined && l.to === undefined)
  const settled = Math.max(0, ...lanes.map((l) => l.to ?? 0))
  useInterval(() => { if (busy || Date.now() - settled < POLL_MS * 5) got.reload() }, on ? POLL_MS : null)
  return lanes
}
