// 把一类活交给一条线程，线程用不了就在主进程做，不能让界面拿不到结果（2026-12-23，从 historyLister 抽出来共用）。零 electron，线程由调用方造。
export interface OffThreadWorker<Req, Res> {
  postMessage(r: Req & { id: number }): void
  on(event: 'message', f: (r: Res & { id: number }) => void): unknown
  on(event: 'error', f: (e: Error) => void): unknown
  on(event: 'exit', f: (code: number) => void): unknown
  terminate(): unknown
  unref(): void
}

/** 线程连着垮这么多次就不再起，这次运行都在主进程做 */
const MAX_CRASHES = 3

export function createOffThread<Req extends object, Res extends object>(deps: {
  createWorker(): OffThreadWorker<Req, Res>
  /** 主进程里做同一件事 */
  here(r: Req): Res | Promise<Res>
  /** 日志里怎么称呼，如「[agentHistory] 列表」 */
  name: string
  timeoutMs?: number
  /** 闲这么久就停掉线程，把内存还回去；不给就一直留着 */
  idleMs?: number
}): (r: Req) => Promise<Res> {
  const { timeoutMs = 60_000, idleMs } = deps
  const waiting = new Map<number, { req: Req; done(r: Res | Promise<Res>): void; timer: ReturnType<typeof setTimeout> }>()
  let worker: OffThreadWorker<Req, Res> | null = null
  let ids = 0, crashes = 0
  let idle: ReturnType<typeof setTimeout> | undefined
  /** 同步抛的错也变成拒绝 */
  const here = async (r: Req): Promise<Res> => deps.here(r)

  function crashed(w: OffThreadWorker<Req, Res>, why: unknown): void {
    if (worker !== w) return
    console.error(deps.name + '线程不可用，这次在主进程做', why)
    crashes++
    worker = null
    void w.terminate()
    const left = [...waiting.values()]
    waiting.clear()
    for (const j of left) { clearTimeout(j.timer); j.done(here(j.req)) }
  }
  function rest(w: OffThreadWorker<Req, Res>): void {
    if (idleMs === undefined || waiting.size) return
    idle = setTimeout(() => {
      if (worker !== w || waiting.size) return
      worker = null
      void w.terminate()
    }, idleMs)
    idle.unref?.()
  }
  function ensureWorker(): OffThreadWorker<Req, Res> {
    if (worker) return worker
    const w = deps.createWorker()
    w.on('message', (r) => {
      const j = waiting.get(r.id)
      if (worker !== w || !j) return
      waiting.delete(r.id)
      clearTimeout(j.timer)
      crashes = 0
      j.done(r)
      rest(w)
    })
    w.on('error', (e) => crashed(w, e))
    w.on('exit', (code) => crashed(w, 'exit ' + code))
    w.unref()
    return (worker = w)
  }

  return (r) => {
    if (crashes >= MAX_CRASHES) return here(r)
    return new Promise((done) => {
      try {
        const w = ensureWorker(), id = ++ids
        clearTimeout(idle)
        const timer = setTimeout(() => crashed(w, 'timeout'), timeoutMs)
        timer.unref?.()
        waiting.set(id, { req: r, done, timer })
        w.postMessage({ ...r, id })
      } catch (e) {
        if (worker) return crashed(worker, e)
        crashes++
        console.error(deps.name + '线程起不来，这次在主进程做', e)
        done(here(r))
      }
    })
  }
}
