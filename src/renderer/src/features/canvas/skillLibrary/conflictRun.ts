// 让 AI 写分工的进行状态（2026-12-21）。放在组件外面：一次「全部改好」要跑几分钟，用户切到别的页、收起抽屉都不该断。
// 只存草稿和进度，不落盘；用户点「采用」才走 skillConflicts:apply 写文件。
import type { ConflictAgent, ConflictAiCode, ConflictProposeResult, ConflictSplit } from '../../../../../shared/skillConflictTypes.ts'
import { pairKey } from '../../../../../shared/skillConflict.ts'

export interface ConflictRunState {
  drafts: Readonly<Record<string, ConflictSplit>>
  busy: Readonly<Record<string, true>>
  errors: Readonly<Record<string, ConflictAiCode>>
  run: { done: number; n: number } | null
}
export interface ConflictRunApi {
  propose: (p: { a: string; b: string; cli: ConflictAgent; note?: string; previous?: ConflictSplit }) => Promise<ConflictProposeResult>
  cancel: () => Promise<void>
}
/** 换一对重试也不会好的错：碰到就停下整批，不让用户看着它一对一对地失败 */
const FATAL: ReadonlySet<ConflictAiCode> = new Set(['notInstalled', 'notLoggedIn', 'modelUnavailable'])
/** 同时写几对。再多就和用户自己开着的对话抢资源 */
const LANES = 3

export type ConflictRun = ReturnType<typeof createConflictRun>
export function createConflictRun(api: () => ConflictRunApi) {
  let state: ConflictRunState = { drafts: {}, busy: {}, errors: {}, run: null }
  let batch = 0
  const subs = new Set<() => void>()
  const set = (patch: Partial<ConflictRunState>): void => { state = { ...state, ...patch }; subs.forEach((f) => f()) }
  const without = <T>(o: Readonly<Record<string, T>>, keys: readonly string[]): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))

  async function propose(a: string, b: string, cli: ConflictAgent, note?: string): Promise<ConflictAiCode | null> {
    const key = pairKey(a, b)
    if (state.busy[key]) return null
    const previous = state.drafts[key]
    set({ busy: { ...state.busy, [key]: true }, errors: without(state.errors, [key]) })
    const r = await api().propose({ a, b, cli, ...(note ? { note } : {}), ...(note && previous ? { previous } : {}) }).catch((): ConflictProposeResult => ({ ok: false, code: 'other' }))
    const busy = without(state.busy, [key])
    if (r.ok) { set({ busy, drafts: { ...state.drafts, [key]: r.split } }); return null }
    set({ busy, ...(r.code === 'cancelled' ? {} : { errors: { ...state.errors, [key]: r.code } }) })
    return r.code
  }

  return {
    get: (): ConflictRunState => state,
    subscribe: (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } },
    propose,
    async all(pairs: readonly { a: string; b: string }[], cli: ConflictAgent): Promise<void> {
      if (state.run) return
      const id = ++batch
      const todo = pairs.filter((p) => !state.drafts[pairKey(p.a, p.b)] && !state.busy[pairKey(p.a, p.b)])
      if (!todo.length) return
      const n = todo.length
      set({ run: { done: 0, n } })
      const lane = async (): Promise<void> => {
        for (let p = todo.shift(); p && batch === id; p = todo.shift()) {
          const code = await propose(p.a, p.b, cli)
          if (batch !== id) return
          if (code && FATAL.has(code)) todo.length = 0
          set({ run: { done: state.run!.done + 1, n } })
        }
      }
      await Promise.all(Array.from({ length: LANES }, lane))
      if (batch === id) set({ run: null })
    },
    stop(): void { batch++; set({ run: null }); void api().cancel().catch(() => undefined) },
    drop(keys: readonly string[]): void { set({ drafts: without(state.drafts, keys), errors: without(state.errors, keys) }) }
  }
}
