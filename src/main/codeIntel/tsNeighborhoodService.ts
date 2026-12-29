
import type { Neighborhood, SymbolRef } from '../../shared/symbolProvider.ts'

/** 内置 TS provider 认哪些扩展名。放在这里而不是 `tsProvider.ts`：
 *  主进程分流要用它，而 import `tsProvider.ts` 会把整个 typescript 包装进主进程。 */
export const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts']

export interface NeighborhoodWorkerLike {
  postMessage(message: unknown): void
  on(event: 'message' | 'error' | 'exit', listener: (...args: any[]) => void): unknown
  terminate(): Promise<unknown>
}

/** 线程起来时交给外面的把手：登记成「在跑的服务」用（运行中心 / 关窗口时经 stop 收掉）。 */
export interface NeighborhoodHandle {
  root: string
  /** 线程真实退出才落定 */
  completed: Promise<void>
  stop: () => void
}

interface Pending {
  resolve: (n: Neighborhood | null) => void
  reject: (e: Error) => void
}
interface Slot {
  root: string
  worker: NeighborhoodWorkerLike
  pending: Map<number, Pending>
  idle: unknown
  dead: boolean
}

type WorkerReply = { id: number; ok: boolean; neighborhood?: Neighborhood | null; error?: string }

export function createTsNeighborhoodService(opts: {
  createWorker: (root: string) => NeighborhoodWorkerLike
  /** 多久没有查询就收掉线程 */
  idleMs: number
  onStart?: (handle: NeighborhoodHandle) => void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}): {
  query(root: string, ref: SymbolRef): Promise<Neighborhood | null>
  drop(root?: string): void
  activeRoot(): string | null
} {
  const setTimer = opts.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t })
  const clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let cur: Slot | null = null
  let seq = 0

  /** 这条线程不再可用：在等的全部拒绝，槽位让出来。可重入（error 之后还会来一次 exit）。 */
  const retire = (slot: Slot, why: Error): void => {
    if (slot.dead) return
    slot.dead = true
    if (slot.idle !== null) clearTimer(slot.idle)
    slot.idle = null
    if (cur === slot) cur = null
    for (const p of slot.pending.values()) p.reject(why)
    slot.pending.clear()
  }
  const stop = (slot: Slot, why: string): void => {
    retire(slot, Error(why))
    void slot.worker.terminate()
  }
  const armIdle = (slot: Slot): void => {
    if (slot.dead || slot.pending.size) return
    if (slot.idle !== null) clearTimer(slot.idle)
    slot.idle = setTimer(() => {
      slot.idle = null
      if (!slot.pending.size) stop(slot, 'idle')
    }, opts.idleMs)
  }

  const start = (root: string): Slot => {
    const worker = opts.createWorker(root)
    const slot: Slot = { root, worker, pending: new Map(), idle: null, dead: false }
    let exited!: () => void
    const completed = new Promise<void>((r) => { exited = r })
    worker.on('message', (m: WorkerReply) => {
      const p = slot.pending.get(m?.id)
      if (!p) return
      slot.pending.delete(m.id)
      if (m.ok) p.resolve(m.neighborhood ?? null)
      else p.reject(Error(m.error ?? 'neighborhood failed'))
      armIdle(slot)
    })
    // 内存超限时 Node 先发 error（code = ERR_WORKER_OUT_OF_MEMORY）再发 exit：原样带出去，调用方据此说人话
    worker.on('error', (e: unknown) => retire(slot, e instanceof Error ? e : Error(String(e))))
    worker.on('exit', (code: number) => {
      retire(slot, Error('neighborhood worker exited (code ' + String(code) + ')'))
      exited()
    })
    opts.onStart?.({ root, completed, stop: () => stop(slot, 'stopped') })
    return slot
  }

  return {
    query(root, ref) {
      if (cur && cur.root !== root) stop(cur, 'switched project')
      const slot = cur ?? (cur = start(root))
      if (slot.idle !== null) {
        clearTimer(slot.idle)
        slot.idle = null
      }
      const id = ++seq
      return new Promise<Neighborhood | null>((resolve, reject) => {
        slot.pending.set(id, { resolve, reject })
        try {
          slot.worker.postMessage({ id, ref })
        } catch (e) {
          slot.pending.delete(id)
          reject(e instanceof Error ? e : Error(String(e)))
          armIdle(slot)
        }
      })
    },
    drop(root) {
      if (cur && (root === undefined || cur.root === root)) stop(cur, 'dropped')
    },
    activeRoot: () => cur?.root ?? null
  }
}
