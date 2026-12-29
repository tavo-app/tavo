// 对话右侧插件侧面板的界面状态（P2，spec 7.6 / D4）：纯函数，store 的 applyAgentDock 在一个 set 里同步调用它（读改写原子，没有 await 竞态）。
// 规矩：清单页签（DOCK_PLAN）固定在首位，不能关、不能移到画布；不在 pluginIds 里的插件 id 一律忽略；
// 没变化返回同一个对象（zustand 按引用判变化）；全空返回 undefined（不往 pane 上写空壳）。
// 对 layout.ts 只能 import type：node --test 加载不了 store 链，agentPanePersist.ts 的单测要直接 import 这个文件。
import type { DockState } from '../../layout'

export const DOCK_PLAN = 'plan'
export type DockOp =
  | { k: 'open'; id: string } | { k: 'close'; id: string } | { k: 'activate'; id: string }
  | { k: 'collapse'; value: boolean } | { k: 'move'; id: string } | { k: 'dockBack'; id: string } | { k: 'forget'; id: string }

export function emptyDock(): DockState { return { closed: [], moved: [] } }

function pack(d: DockState): DockState | undefined {
  return !d.closed.length && !d.moved.length && d.active === undefined && !d.collapsed ? undefined : d
}
function make(closed: string[], moved: string[], active: string | undefined, collapsed: boolean | undefined): DockState {
  return { closed, moved, ...(active !== undefined ? { active } : {}), ...(collapsed ? { collapsed: true } : {}) }
}
function same(a: DockState | undefined, b: DockState | undefined): boolean {
  if (!a || !b) return a === b
  return a.active === b.active && !!a.collapsed === !!b.collapsed
    && a.closed.length === b.closed.length && a.closed.every((x, i) => x === b.closed[i])
    && a.moved.length === b.moved.length && a.moved.every((x, i) => x === b.moved[i])
}

export function dockReduce(dock: DockState | undefined, op: DockOp, pluginIds: readonly string[]): DockState | undefined {
  const d = dock ?? emptyDock()
  const has = (id: string): boolean => pluginIds.includes(id)
  const without = (a: string[], id: string): string[] => a.filter((x) => x !== id)
  let next: DockState
  switch (op.k) {
    case 'collapse': next = make(d.closed, d.moved, d.active, op.value); break
    case 'activate': {
      const ok = op.id === DOCK_PLAN || (has(op.id) && !d.closed.includes(op.id) && !d.moved.includes(op.id))
      if (!ok) return dock
      next = make(d.closed, d.moved, op.id, false); break
    }
    case 'open':
      if (!has(op.id) || d.moved.includes(op.id)) return dock
      next = make(without(d.closed, op.id), d.moved, op.id, false); break
    case 'close':
      if (!has(op.id)) return dock
      next = make(d.closed.includes(op.id) ? d.closed : [...d.closed, op.id], d.moved, d.active === op.id ? undefined : d.active, d.collapsed); break
    case 'move':
      if (!has(op.id)) return dock
      next = make(without(d.closed, op.id), d.moved.includes(op.id) ? d.moved : [...d.moved, op.id], d.active === op.id ? undefined : d.active, d.collapsed); break
    case 'dockBack':
      if (!has(op.id)) return dock
      next = make(without(d.closed, op.id), without(d.moved, op.id), op.id, false); break
    case 'forget':
      next = make(without(d.closed, op.id), without(d.moved, op.id), d.active === op.id ? undefined : d.active, d.collapsed); break
  }
  const packed = pack(next)
  return same(packed, dock) ? dock : packed
}

export function sanitizeDock(raw: unknown, pluginIds: readonly string[]): DockState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const list = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== DOCK_PLAN && pluginIds.includes(x)))] : [])
  const active = typeof r.active === 'string' && (r.active === DOCK_PLAN || pluginIds.includes(r.active)) ? r.active : undefined
  return pack(make(list(r.closed), list(r.moved), active, r.collapsed === true))
}
