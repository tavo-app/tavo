// 渲染层读机器列表的一处（@机器候选、输入框 / 气泡里的机器芯片共用）：整个窗口只有一份缓存与一路 cloudMachines:changed 订阅，
// 有人用才拉、没人用就退订——气泡成百上千条，不能每条各拉一次。
import { useSyncExternalStore } from 'react'
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'

const NONE: readonly CloudMachineView[] = []
let views: readonly CloudMachineView[] = NONE
let readSeq = 0
let off: (() => void) | null = null
const listeners = new Set<() => void>()

function read(): void {
  const api = typeof window === 'undefined' ? undefined : window.api?.cloudMachines
  if (!api) return
  const seq = ++readSeq
  void api.list().then((list) => {
    if (seq !== readSeq) return
    const next = Array.isArray(list) ? list : NONE
    if (JSON.stringify(next) === JSON.stringify(views)) return
    views = next
    for (const l of listeners) l()
  }).catch(() => {})
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (listeners.size === 1) {
    off = window.api?.cloudMachines?.onChange(read) ?? null
    read()
  }
  return () => {
    listeners.delete(l)
    if (!listeners.size) { off?.(); off = null; readSeq++ }
  }
}

export function useCloudMachineViews(): readonly CloudMachineView[] {
  return useSyncExternalStore(subscribe, () => views, () => NONE)
}

/** 不在 React 里（画布项目菜单建菜单项那一刻）现读：订阅照样要有人挂（subscribeCloudMachineViews），不然缓存不跟着变 */
export const cloudMachineViewsNow = (): readonly CloudMachineView[] => views
export const subscribeCloudMachineViews = subscribe
/** 机器 id → 显示名（不认得就原样给 id） */
export const machineNameOf = (list: readonly CloudMachineView[], id: string): string => list.find((v) => v.id === id)?.machine?.name ?? id
