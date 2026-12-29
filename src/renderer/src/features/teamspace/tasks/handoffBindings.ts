// 「任务 ↔ 本机对话」的对应，以及项目选择器「上次选的项目」——**只存本机**（localStorage），不进房间、别的成员都不知道（D-U1）。
// 2b 的「任务 ↔ 空间」本机绑定以这里为种子扩字段，不另建（规格 §七）。任务终态 / 消失时由 TaskPanel 调 sweepHandoffFor 清理（同 seenStore）。
import type { HarnessId } from '../../../../../shared/types.ts'
import { AGENT_KEYS, parseAgentMemory } from './handoffAgents.ts'
import { isTerminal, type Task } from '../../../../../shared/roomTasks.ts'

/** leafId 是会话相关的（canvas/persist.ts 落盘剥掉、重启后 materialize 重新生成），所以画布路径开的对话另记 nodeId（画布节点 id，跨重启不变），
 *  用时经 resolveBinding 按 frameId + nodeId 找回节点当前的 leafId。分屏里开的对话没有画布节点 → nodeId = null，绑定不跨重启（重启后回选择器）。 */
export interface HandoffBinding { spaceId: string; projectId: string; frameId: string | null; nodeId: string | null; leafId: string }
/** resolveBinding 只读的画布形状（store 的 canvas.frames 直接满足） */
export interface BindingFrames { readonly id: string; readonly nodes: ReadonlyArray<{ readonly id: string; readonly leafId?: string }> }
export type BindingMap = Record<string, HandoffBinding>

export type BindingKind = 'work' | 'review'
const KEY = { work: 'eas-task-handoff', review: 'eas-task-review-handoff' } as const
const KINDS: readonly BindingKind[] = ['work', 'review']
const LAST_KEY = 'eas-task-handoff-last'
const keyOf = (spaceId: string, taskId: string): string => `${spaceId}:${taskId}`
const str = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

/** 读盘宽松：坏条目逐条丢 */
export function parseBindings(raw: string | null): BindingMap {
  if (!raw) return {}
  let x: unknown
  try { x = JSON.parse(raw) } catch { return {} }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {}
  const out: BindingMap = {}
  for (const [k, v] of Object.entries(x as Record<string, unknown>).slice(0, 2000)) {
    if (!str(k, 400) || !v || typeof v !== 'object') continue
    const b = v as Record<string, unknown>
    if (!str(b.spaceId) || !str(b.projectId) || !str(b.leafId) || !(b.frameId === null || str(b.frameId))) continue
    // nodeId：旧格式没有这个键 → null（向后兼容）；有键但不是 null / 合法字符串 → 坏条目
    if (!(b.nodeId === undefined || b.nodeId === null || str(b.nodeId))) continue
    out[k] = { spaceId: b.spaceId, projectId: b.projectId, frameId: b.frameId as string | null, nodeId: (b.nodeId as string | null | undefined) ?? null, leafId: b.leafId }
  }
  return out
}
/** 按 frameId + nodeId 找回这条对话当前的 leafId（重启后 leafId 变了、节点还在）：先在原 Frame 里找，没有再在所有 Frame 里找（节点被挪到别的 Frame）。
 *  节点找到且已有 leafId → 换成节点当前的 leafId / frameId；没 nodeId、节点不在了、节点还是占位（没 leafId）→ 原样返回（调用方再按 leafId 判断死活）。
 *  没变化返回原对象（调用方据此决定要不要重新落盘） */
export function resolveBinding(b: HandoffBinding, frames: readonly BindingFrames[]): HandoffBinding {
  if (!b.nodeId) return b
  const hit = (f: BindingFrames): { frameId: string; leafId: string } | null => {
    const n = f.nodes.find((x) => x.id === b.nodeId)
    return n && n.leafId ? { frameId: f.id, leafId: n.leafId } : null
  }
  const own = b.frameId ? frames.find((f) => f.id === b.frameId) : undefined
  let at = own ? hit(own) : null
  for (const f of frames) { if (at) break; if (f !== own) at = hit(f) }
  if (!at || (at.leafId === b.leafId && at.frameId === b.frameId)) return b
  return { ...b, frameId: at.frameId, leafId: at.leafId }
}

/** 清理：这个团队空间里已终态的任务一律清；快照完整（complete）时，已不存在的任务也清 */
export function sweepBindings(m: BindingMap, spaceId: string, tasks: readonly Task[], complete: boolean): BindingMap {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  let changed = false
  const out: BindingMap = {}
  for (const [k, v] of Object.entries(m)) {
    const split = k.lastIndexOf(':')
    if (k.slice(0, split) === spaceId) {
      const t = byId.get(k.slice(split + 1))
      if (t ? isTerminal(t.state) : complete) { changed = true; continue }
    }
    out[k] = v
  }
  return changed ? out : m
}

/** 清理：按最后一个冒号拆团队空间 id，精确匹配；a 与 a:b 不互相保留或误清。 */
export function pruneBindingSpaces(m: BindingMap, alive: readonly string[]): BindingMap {
  const ids = new Set(alive)
  const keep = Object.entries(m).filter(([k]) => ids.has(k.slice(0, k.lastIndexOf(':'))))
  return keep.length === Object.keys(m).length ? m : Object.fromEntries(keep)
}

const listeners = new Set<() => void>()
let version = 0
export const getBindingsVersion = (): number => version
export function subscribeBindings(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } }
const emit = (): void => { version++; for (const cb of listeners) cb() }

const mem: Record<BindingKind, BindingMap | null> = { work: null, review: null }
const read = (kind: BindingKind): BindingMap => (mem[kind] ??= parseBindings((() => { try { return localStorage.getItem(KEY[kind]) } catch { return null } })()))
let beforeBindingsChange: (bindings: readonly HandoffBinding[]) => void = () => {}
export function setBeforeBindingsChange(sink: typeof beforeBindingsChange): void { beforeBindingsChange = sink }
const write = (kind: BindingKind, m: BindingMap): void => {
  const old = read(kind)
  const changed: HandoffBinding[] = []
  for (const k of new Set([...Object.keys(old), ...Object.keys(m)])) if (JSON.stringify(old[k]) !== JSON.stringify(m[k])) { if (old[k]) changed.push(old[k]); if (m[k]) changed.push(m[k]) }
  if (changed.length) beforeBindingsChange(changed)
  mem[kind] = m; try { localStorage.setItem(KEY[kind], JSON.stringify(m)) } catch { /* 存不了就只在本次有效 */ } emit() }

export interface LeafBinding { kind: BindingKind; spaceId: string; taskId: string; binding: HandoffBinding }
/** 供 React render 使用的纯读取：用节点找回当前 leaf，但不在查询时写盘 / 广播。 */
export function bindingsOfLeaf(leafId: string, frames: readonly BindingFrames[]): LeafBinding[] {
  const found: LeafBinding[] = []
  for (const kind of KINDS) for (const [key, b] of Object.entries(read(kind))) {
    const split = key.lastIndexOf(':')
    if (split <= 0 || split === key.length - 1) continue
    const binding = resolveBinding(b, frames)
    if (binding.leafId === leafId) found.push({ kind, spaceId: key.slice(0, split), taskId: key.slice(split + 1), binding })
  }
  return found
}

export const bindingOf = (kind: BindingKind, spaceId: string, taskId: string): HandoffBinding | null => read(kind)[keyOf(spaceId, taskId)] ?? null
/** 读绑定并按当前画布找回 leafId（resolveBinding）；换了就只向对应模式重新落盘。 */
export function resolvedBindingOf(kind: BindingKind, spaceId: string, taskId: string, frames: readonly BindingFrames[]): HandoffBinding | null {
  const b = bindingOf(kind, spaceId, taskId)
  if (!b) return null
  const r = resolveBinding(b, frames)
  if (r !== b) bindHandoff(kind, spaceId, taskId, r)
  return r
}
export function bindHandoff(kind: BindingKind, spaceId: string, taskId: string, b: HandoffBinding): void { write(kind, { ...read(kind), [keyOf(spaceId, taskId)]: b }) }
export function unbindHandoff(kind: BindingKind, spaceId: string, taskId: string): void {
  const cur = read(kind)
  if (!(keyOf(spaceId, taskId) in cur)) return
  const next = { ...cur }; delete next[keyOf(spaceId, taskId)]; write(kind, next)
}
export function sweepHandoffFor(spaceId: string, snap: { ready: boolean; synced: boolean; stale: boolean; truncated: boolean; error: boolean; gone: boolean; tasks: readonly Task[] }): void {
  if (!snap.ready) return
  for (const kind of KINDS) {
    const cur = read(kind)
    const next = sweepBindings(cur, spaceId, snap.tasks, snap.synced && !snap.stale && !snap.truncated && !snap.error && !snap.gone)
    if (next !== cur) write(kind, next)
  }
}
/** 空间表确实读出来之后调用（spacesLoadedOk）：两份绑定一起清掉已不存在的空间。 */
export function pruneHandoffFor(alive: readonly string[]): void {
  for (const kind of KINDS) {
    const cur = read(kind)
    const next = pruneBindingSpaces(cur, alive)
    if (next !== cur) write(kind, next)
  }
}
/** agent 选择仅存本机、按工作 / 审阅分键；不改全局默认 CLI。 */
export function lastPickedAgent(kind: BindingKind): HarnessId | null { try { return parseAgentMemory(localStorage.getItem(AGENT_KEYS[kind])) } catch { return null } }
export function rememberPickedAgent(kind: BindingKind, cli: HarnessId): void { if (!parseAgentMemory(cli)) return; try { localStorage.setItem(AGENT_KEYS[kind], cli) } catch { /* 存不了不影响本次选择 */ } }
/** 项目选择器里上次选的项目（跨任务，本机记住） */
export function lastPickedProject(): string | null { try { const v = localStorage.getItem(LAST_KEY); return str(v) ? v : null } catch { return null } }
export function rememberPickedProject(projectId: string): void { try { localStorage.setItem(LAST_KEY, projectId) } catch { /* 忽略 */ } }
export function resetHandoffBindingsForTest(): void { mem.work = null; mem.review = null; version = 0; listeners.clear() }
