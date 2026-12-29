// 语音模型首次使用时的下载（2026-12-21，从 stt.ts 拆出来；零 electron，modelDownload.test.ts 直接跑）。
// 操作电脑的驱动（desktop/driverPack.ts）也用它下载。
//
// - 一次只有一个任务，状态只有一份：重复点「下载」加入现有任务，不会下两遍。
// - 顺序由传入的清单定：先下最小、最容易连不上的那个，坏消息早点来。
// - 逐块写 `<文件>.part`，字节数 / SHA256 对上才改名成正式名；已经下好的文件不重下。
//   **任何失败、取消都删掉 .part**：readyDir 只认正式名，半截文件绝不能被当成下好了。
// - 30 秒没有新字节算失败（代理卡在同一个字节的典型症状）；取消真的掐断连接，不是只藏进度。
// - 只回错误码，句子在渲染层词典 shell.voice.model.err.*。
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { VoiceModelError, VoiceModelState } from '../../shared/voiceModel.ts'

export const MODEL_IDLE_TIMEOUT_MS = 30_000
const PROGRESS_MS = 100

export interface ModelFile {
  url: string
  dest: string
  /** 估算总量用；线上文件没钉版本，不拿它当校验 */
  size: number
  sha256?: string
}
export interface ModelDownloadDeps {
  /** 现在还缺哪些文件（每次开始前重新算） */
  missing(): ModelFile[]
  fetch(url: string, init: { signal: AbortSignal; cache: 'no-store' }): Promise<Response>
  onState(state: VoiceModelState): void
  /** 全部下完、对外说「好了」之前。可以是异步的安装步骤（桌面驱动要解包、验签）：抛 DownloadFailure 就按那个错误码算没成 */
  onReady(): void | Promise<void>
  idleMs?: number
}
export interface ModelDownload {
  state(): VoiceModelState
  start(): Promise<VoiceModelState>
  cancel(): Promise<VoiceModelState>
}

export class DownloadFailure extends Error {
  readonly code: VoiceModelError
  readonly status?: number
  constructor(code: VoiceModelError, status?: number) { super(code); this.code = code; this.status = status }
}

interface Job { ac: AbortController; why: 'cancelled' | 'timeout' | null; done: Promise<void> }

export function createModelDownload(d: ModelDownloadDeps): ModelDownload {
  const idleMs = d.idleMs ?? MODEL_IDLE_TIMEOUT_MS
  let now: VoiceModelState | null = null
  let job: Job | null = null
  let fresh = false
  const set = (s: VoiceModelState): void => { now = s; d.onState(s) }
  const rest = (): VoiceModelState => d.missing().length
    ? { phase: 'missing', received: 0, total: d.missing().reduce((n, f) => n + f.size, 0) }
    : { phase: 'ready', received: 0, total: 0, ...(fresh ? { fresh } : {}) }

  async function fetchFile(f: ModelFile, own: Job, onBytes: (n: number) => void): Promise<void> {
    const part = f.dest + '.part'
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = (): void => { clearTimeout(timer); timer = setTimeout(() => { own.why ??= 'timeout'; own.ac.abort() }, idleMs) }
    let file: fsp.FileHandle | null = null
    try {
      const disk = <T>(p: Promise<T>): Promise<T> => p.catch(() => { throw new DownloadFailure('disk') })
      await disk(fsp.mkdir(path.dirname(f.dest), { recursive: true }))
      alive()
      const res = await d.fetch(f.url, { signal: own.ac.signal, cache: 'no-store' })
      if (!res.ok || !res.body) { void res.body?.cancel().catch(() => {}); throw new DownloadFailure('http', res.status) }
      // 传输压缩过的响应，content-length 是压缩后的长度，不能拿来比
      const said = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0
      file = await disk(fsp.open(part, 'w'))
      const hash = createHash('sha256'), reader = res.body.getReader()
      let got = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        alive()
        await disk(file.write(value)); hash.update(value)
        got += value.byteLength; onBytes(value.byteLength)
      }
      await disk(file.close()); file = null
      if (own.ac.signal.aborted) throw new DownloadFailure('network')
      if (!got || (said && got !== said)) throw new DownloadFailure('network')
      if (f.sha256 && hash.digest('hex') !== f.sha256) throw new DownloadFailure('checksum')
      await disk(fsp.rename(part, f.dest))
    } catch (e) {
      await file?.close().catch(() => {})
      await fsp.rm(part, { force: true }).catch(() => {})
      throw e instanceof DownloadFailure ? e : new DownloadFailure('network')
    } finally { clearTimeout(timer) }
  }

  async function run(own: Job, files: ModelFile[]): Promise<void> {
    let received = 0, sent = 0, total = files.reduce((n, f) => n + f.size, 0)
    try {
      for (const f of files) {
        let got = 0
        await fetchFile(f, own, n => {
          got += n; received += n
          // 真实大小比登记的大：总量跟着涨，进度不会超过 100%
          if (got > f.size) total += Math.min(n, got - f.size)
          const t = Date.now()
          if (t - sent >= PROGRESS_MS) { sent = t; set({ phase: 'downloading', received, total }) }
        })
        // 比登记的小：把差额补齐，不然永远到不了头
        if (got < f.size) total -= f.size - got
      }
      await d.onReady()
      if (own.ac.signal.aborted) throw new DownloadFailure('network')
      fresh = true; job = null
      set(rest())
    } catch (e) {
      const why = own.why, f = e as DownloadFailure
      job = null
      if (why === 'cancelled') set(rest())
      else set({ phase: 'failed', received, total, error: why ?? f.code ?? 'disk', ...(f.status && !why ? { status: f.status } : {}) })
    }
  }

  const state = (): VoiceModelState => {
    if (job && now) return now
    // 失败要留着给人看；其余情况按磁盘上真有没有来说
    if (now?.phase === 'failed' && d.missing().length) return now
    return rest()
  }
  return {
    state,
    async start() {
      // 正在取消的那次还在收尾（删 .part）：等它收完再从头来，不然两边抢同一个文件
      while (job?.ac.signal.aborted) await job.done
      if (job) return state()
      const files = d.missing()
      if (!files.length) { set(rest()); return state() }
      const own: Job = { ac: new AbortController(), why: null, done: Promise.resolve() }
      job = own
      set({ phase: 'downloading', received: 0, total: files.reduce((n, f) => n + f.size, 0) })
      own.done = run(own, files)
      return state()
    },
    async cancel() {
      const own = job
      if (own) { own.why ??= 'cancelled'; own.ac.abort(); await own.done }
      else if (now?.phase === 'failed') set(rest())
      return state()
    }
  }
}
