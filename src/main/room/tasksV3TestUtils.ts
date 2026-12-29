// Test-only fixtures; no production callers.
import assert from 'node:assert/strict'
import { parseTaskMsg, type TaskMsg } from '../../shared/roomTasks.ts'
import { applyTaskMsg, emptyTasks, type TaskActor, type TasksState } from './tasksCore.ts'
export const HOST: TaskActor = { id: 'host', name: 'Host', role: 'host' }
export const A: TaskActor = { id: 'a', name: 'Alice', role: 'collab' }
export const B: TaskActor = { id: 'b', name: 'Bob', role: 'collab' }
export const V: TaskActor = { id: 'v', name: 'Viewer', role: 'viewer' }
export const ctx = { closed: false, roster: [HOST, A, B, V], mintId: () => 'task' }
export function canonical(x: unknown): TaskMsg { const r = parseTaskMsg(x, 'v3'); assert.ok(r.ok, JSON.stringify(r)); return r.msg }
export function apply(s: TasksState, actor: TaskActor, msg: TaskMsg, now = 100): TasksState {
  const r = applyTaskMsg(s, actor, msg, now, ctx); assert.ok(r.ok, JSON.stringify(r)); return r.state
}
export function fixture(): TasksState {
  let s = apply(emptyTasks(), A, canonical({ id: 'assign', type: 'assign', payload: { assignee: 'b', title: 'Task', brief: 'secret brief', refs: [], project: { kind: 'git', remote: 'https://example.com/secret-repo.git', branch: 'secret-project' } } }), 1)
  s = apply(s, B, { id: 'start', type: 'start', task: 'task', payload: {} }, 2)
  return apply(s, B, canonical({ id: 'deliver', type: 'deliver', task: 'task', payload: { summary: 'delivery one', refs: [], git: { branch: 'secret-delivery', commit: 'abcdef1234' } } }), 3)
}
export const batch = (id = 'batch'): TaskMsg => canonical({ id, type: 'comment-batch', task: 'task', payload: { via: 'agent', items: [{ text: 'first' }, { text: 'second' }] } })
