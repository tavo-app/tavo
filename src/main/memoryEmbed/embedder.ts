// 记忆向量召回的 embedder（主进程侧）。**零 electron**，node --test 直接跑。
//
// 推理在 worker 线程（worker.ts，onnxruntime-web 的 WASM，单线程），主线程只发文本、收向量，不阻塞。
// 契约：**任何「没就绪」一律返回 null，不抛、不提示用户** —— 没随包（absent）、加载失败（failed）、
// 还在预热（loading）、单次超时，调用方都退回关键词召回。
//
// 起线程的方式由调用方给（spawnWorker）：打包态走 electron-vite 的 `?nodeWorker` 工厂（host.ts），
// 测试直接 `new Worker(new URL('./worker.ts', import.meta.url))`。这里不 import 任何 `?nodeWorker`，
// 否则 node --test 解析不了。
import type { Worker } from 'node:worker_threads'
import { embedModelComplete } from './modelPath.ts'

export type EmbedState = 'absent' | 'loading' | 'ready' | 'failed'
export type EmbedKind = 'query' | 'passage'

export type Embedder = {
  state(): EmbedState
  /** 起 worker、加载模型；幂等，模型不在时什么也不做。 */
  warm(): void
  /** 没就绪 / 超时 / 已释放 → null（没就绪时顺手 warm 一次，下次就有了）。
   *  `opts.timeoutMs` 覆盖这一次的上限：到点就把这次还排着的批撤掉（不会超时了还在 worker 里占位置） */
  embed(texts: string[], kind: EmbedKind, opts?: { timeoutMs?: number }): Promise<Float32Array[] | null>
  dispose(): void
}

export type EmbedWorkerData = { modelDir: string }
export type SpawnEmbedWorker = (opts: { workerData: EmbedWorkerData }) => Worker

/** worker → 主线程 */
export type EmbedWorkerReply =
  | { type: 'ready'; dims: number; loadMs: number; netAttempts: number }
  | { type: 'loadError'; error: string }
  | { type: 'result'; id: number; vectors: Float32Array[]; ms: number; netAttempts: number }
  | { type: 'error'; id: number; error: string }

/** 主线程 → worker */
export type EmbedWorkerRequest = { type: 'embed'; id: number; texts: string[]; kind: EmbedKind }

export type EmbedderOptions = {
  modelDir: string | null
  /** 单次 embed 的上限；超时返回 null（迟到的结果丢弃）。从调用 embed 起算（含排队）。 */
  timeoutMs?: number
  /** 加载上限：worker 起来后这么久还没报 ready → failed（不会永远卡在 loading）。 */
  loadTimeoutMs?: number
  spawnWorker?: SpawnEmbedWorker
  /** 诊断用：加载耗时、净出站尝试次数等，不含文本。 */
  onEvent?: (e: { type: 'ready'; loadMs: number; netAttempts: number } | { type: 'failed'; error: string }) => void
}

export const DEFAULT_EMBED_TIMEOUT_MS = 15_000
export const DEFAULT_EMBED_LOAD_TIMEOUT_MS = 60_000
/** 发给 worker 的一批最多几条。worker 单线程、发出去的批不能取消：批小，插队的查询最多等一小批。 */
export const EMBED_CHUNK_MAX = 8

// ── 调度（主线程这边）──────────────────────────────────────────────────────────
// · worker 里同一时刻**只有一批**：发出去的批回来了才发下一批。
// · 查询（query）排在所有入库文本（passage）前面：后台补算再多，查询最多等手上那一小批（≤ EMBED_CHUNK_MAX 条）。
// · 一次 embed 的文本切成 ≤ EMBED_CHUNK_MAX 条的小批，各批之间查询可以插进来；整次的结果按顺序拼回去，任一批失败 → null。
// · 超时的那次：还没发出去的批直接丢掉；已经发出去的那批收不回来，结果回来时丢弃（worker 这时才算空闲）。
type EmbedRequest = { done: boolean; parts: (Float32Array[] | null)[]; left: number; resolve: (v: Float32Array[] | null) => void; timer: ReturnType<typeof setTimeout> }
type EmbedJob = { req: EmbedRequest; part: number; texts: string[]; kind: EmbedKind }

export function createEmbedder(opts: EmbedderOptions): Embedder {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_EMBED_TIMEOUT_MS
  const loadTimeoutMs = opts.loadTimeoutMs ?? DEFAULT_EMBED_LOAD_TIMEOUT_MS
  const present = !!opts.modelDir && embedModelComplete(opts.modelDir)
  let st: EmbedState = present && opts.spawnWorker ? 'loading' : 'absent'
  let worker: Worker | null = null
  let disposed = false
  let nextId = 1
  let loadTimer: ReturnType<typeof setTimeout> | null = null
  const queue: EmbedJob[] = []
  let inflight: { id: number; job: EmbedJob } | null = null
  const live = new Set<EmbedRequest>()

  // 有活儿（加载中 / 有请求在等）时 ref，闲着时 unref：常驻 worker 不该拖住进程退出（测试、退出流程）。
  const syncRef = () => {
    if (!worker) return
    if (st === 'loading' || live.size) worker.ref()
    else worker.unref()
  }

  const finish = (req: EmbedRequest, v: Float32Array[] | null) => {
    if (req.done) return
    req.done = true
    clearTimeout(req.timer)
    live.delete(req)
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].req === req) queue.splice(i, 1)
    req.resolve(v)
  }

  const settleAll = () => {
    for (const req of [...live]) finish(req, null)
    queue.length = 0
    inflight = null
  }

  const clearLoadTimer = () => {
    if (loadTimer) clearTimeout(loadTimer)
    loadTimer = null
  }

  const fail = (error: string) => {
    if (st === 'failed') return
    st = 'failed'
    clearLoadTimer()
    settleAll()
    opts.onEvent?.({ type: 'failed', error })
    const w = worker
    worker = null
    void w?.terminate().catch(() => {})
  }

  const dispatch = () => {
    if (inflight || !worker || st !== 'ready') return
    const qi = queue.findIndex((j) => j.kind === 'query')
    const at = qi >= 0 ? qi : 0
    const job = queue[at]
    if (!job) return
    queue.splice(at, 1)
    const id = nextId++
    inflight = { id, job }
    try {
      worker.postMessage({ type: 'embed', id, texts: job.texts, kind: job.kind } satisfies EmbedWorkerRequest)
    } catch {
      inflight = null
      finish(job.req, null)
      dispatch()
    }
  }

  const warm = () => {
    if (disposed || worker || st !== 'loading' || !opts.spawnWorker) return
    try {
      worker = opts.spawnWorker({ workerData: { modelDir: opts.modelDir! } })
    } catch (e) {
      fail(String((e as Error)?.message ?? e))
      return
    }
    loadTimer = setTimeout(() => fail(`加载超时（${loadTimeoutMs}ms）`), loadTimeoutMs)
    loadTimer.unref?.()
    worker.on('message', (m: EmbedWorkerReply) => {
      if (m.type === 'ready') {
        if (st !== 'loading') return
        clearLoadTimer()
        st = 'ready'
        opts.onEvent?.({ type: 'ready', loadMs: m.loadMs, netAttempts: m.netAttempts })
      } else if (m.type === 'loadError') {
        fail(m.error)
      } else if (inflight && inflight.id === m.id) {
        const { job } = inflight
        inflight = null
        const req = job.req
        if (!req.done) {
          if (m.type === 'result') {
            req.parts[job.part] = m.vectors
            if (--req.left === 0) finish(req, req.parts.flatMap((p) => p ?? []))
          } else finish(req, null)
        }
      }
      dispatch()
      syncRef()
    })
    worker.on('error', (e) => fail(String(e?.message ?? e)))
    worker.on('exit', (code) => {
      if (!disposed) fail(`worker 退出（${code}）`)
    })
    syncRef()
  }

  const embed = (texts: string[], kind: EmbedKind, callOpts?: { timeoutMs?: number }): Promise<Float32Array[] | null> => {
    if (disposed || st !== 'ready' || !worker) {
      if (st === 'loading') warm()
      return Promise.resolve(null)
    }
    if (!texts.length) return Promise.resolve([])
    return new Promise((resolve) => {
      const n = Math.ceil(texts.length / EMBED_CHUNK_MAX)
      const req: EmbedRequest = {
        done: false,
        parts: new Array(n).fill(null),
        left: n,
        resolve,
        timer: setTimeout(() => {
          finish(req, null)
          syncRef()
        }, callOpts?.timeoutMs ?? timeoutMs)
      }
      live.add(req)
      for (let i = 0; i < n; i++) queue.push({ req, part: i, texts: texts.slice(i * EMBED_CHUNK_MAX, (i + 1) * EMBED_CHUNK_MAX), kind })
      syncRef()
      dispatch()
    })
  }

  return {
    state: () => st,
    warm,
    embed,
    dispose() {
      if (disposed) return
      disposed = true
      clearLoadTimer()
      settleAll()
      const w = worker
      worker = null
      void w?.terminate().catch(() => {})
    }
  }
}

/** 一轮只算一次的查询向量：召回库的向量路（AssistantMemory.recallVector）与条目侧表（EntryVectors.search）都收它，
 *  同一句话不在 worker 里排两遍。没 embedder / 没就绪 / 超时（到点撤掉排着的请求）→ null，调用方退回关键词 */
export async function embedQuery(embedder: Embedder | null | undefined, text: string, timeoutMs: number): Promise<Float32Array | null> {
  if (!embedder || !text.trim()) return null
  const v = await embedder.embed([text], 'query', { timeoutMs })
  return v?.[0]?.length ? v[0] : null
}

/** 进程里共用的那一个 embedder 的槽位（host.ts 用；纯逻辑，测试直接测）：第一次 get() 才 make()；
 *  dispose() 之后**永久**给一个 absent 的 embedder——退出流程（will-quit）里晚到的召回 / 补算再 get() 不会起新的 worker */
export function createEmbedderSlot(make: () => Embedder): { get(): Embedder; dispose(): void } {
  let shared: Embedder | null = null
  let disposed: Embedder | null = null
  return {
    get() {
      if (disposed) return disposed
      return (shared ??= make())
    },
    dispose() {
      shared?.dispose()
      shared = null
      disposed ??= createEmbedder({ modelDir: null })
    }
  }
}
