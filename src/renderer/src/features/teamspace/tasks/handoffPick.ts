// 项目选择器的「请求 ↔ 回答」桥（模块级，useSyncExternalStore 订阅；node 里能直接测）。
// handoffToAgent 发起 requestHandoffPick 并等待；HandoffPicker 组件显示当前请求，用户选 / 取消后 answerHandoffPick。
// 同一时刻只有一个请求：新请求进来时旧的按「取消」结束。没有任何选择器挂着（没人订阅）→ 立刻按「取消」结束，不让流程永远等着。
// 每个请求带递增序号 seq（选择器组件按它换 key 重挂，两次请求文字相同也会重置选中项）。
import type { HarnessId } from '../../../../../shared/types.ts'
import type { BindingKind } from './handoffBindings.ts'
import { parseAgentMemory } from './handoffAgents.ts'
import type { HandoffProject } from './handoffCore.ts'

export interface PickRequest { kind: BindingKind; candidates: HandoffProject[]; preselect: string | null; text: string }
export interface PickAnswer { project: HandoffProject; cli: HarnessId }
export type PickRequestSnap = PickRequest & { seq: number }
let cur: { req: PickRequestSnap; resolve: (p: PickAnswer | null) => void } | null = null
let seq = 0
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of listeners) l() }

export function requestHandoffPick(req: PickRequest): Promise<PickAnswer | null> {
  const prev = cur
  if (prev) { cur = null; prev.resolve(null) }
  if (listeners.size === 0) { if (prev) emit(); return Promise.resolve(null) }
  return new Promise((resolve) => { cur = { req: { ...req, seq: ++seq }, resolve }; emit() })
}
export function answerHandoffPick(p: PickAnswer | null): void {
  const c = cur
  if (!c) return
  cur = null
  emit()
  const project = p && c.req.candidates.find((x) => x.projectId === p.project?.projectId)
  const cli = p && parseAgentMemory(p.cli)
  c.resolve(project && cli ? { project, cli } : null)
}
export const currentHandoffPick = (): PickRequestSnap | null => cur?.req ?? null
export function subscribeHandoffPick(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } }
export function resetHandoffPickForTest(): void { cur = null; listeners.clear() }
