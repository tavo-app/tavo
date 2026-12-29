// 「交给 agent」的全局互斥（模块级，useSyncExternalStore 订阅；node 里能直接测）。
// runHandoff 自己没有重入保护；选择器又是全局唯一的。按钮的忙态若只放组件 state，详情页被卸载再挂回
// （返回列表再点进来 / 面板关了再开）就会丢，再点一次就开出第二条对话——所以进行中的那一次放在这里，全局同一时刻只跑一个。
import type { HandoffMode } from './handoffText.ts'

export interface HandoffRunning { key: string; mode: HandoffMode }
let running: HandoffRunning | null = null
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of listeners) l() }

export const handoffKey = (spaceId: string, taskId: string): string => `${spaceId}\n${taskId}`
export const getHandoffRunning = (): HandoffRunning | null => running
export function subscribeHandoffRunning(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } }

/** 已经有一次在跑 → 不执行，回 { ran:false }；否则占住锁执行 fn，结束（含抛错）后一定放开 */
export async function runExclusive<T>(key: string, mode: HandoffMode, fn: () => Promise<T>): Promise<{ ran: false } | { ran: true; value: T }> {
  if (running) return { ran: false }
  running = { key, mode }; emit()
  try {
    return { ran: true, value: await fn() }
  } finally {
    running = null; emit()
  }
}

export function resetHandoffLockForTest(): void { running = null; listeners.clear() }
