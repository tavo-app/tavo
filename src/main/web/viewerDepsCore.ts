// 查看器包按需下载的内核（文件预览适配器 Task 3）——零 electron，`node --test` 直接跑（viewerDepsCore.test.ts 用真 HTTP + 临时目录）。
// electron 胶水（IPC、单例、net.fetch、userData 路径）在 viewerDeps.ts；包的钉值与类型在 shared/viewerDeps.ts。
//
// 下载：fetch(base + bundle.file) → 逐块写 `<file>.part`、同时滚动算 SHA256（不再整读）→ 字节数与 SHA 都对上才 rename 成正式名。
//   - 每来一块重置空闲计时器，DOWNLOAD_IDLE_TIMEOUT_MS 没有新字节就 abort → 'timeout'（本机 Clash 卡在同一个字节的典型症状）；
//   - cancel(id) → abort → 'cancelled'；连不上 / 半路断 → 'network'；非 2xx → 'http' + status；字节多了 / 少了 / SHA 不对 → 'checksum'；
//     建目录 / 写 / 改名失败 → 'disk'。**任何失败都删掉 .part、不留正式文件**。
//   - 同一个包同时只有一个请求：后来的调用加入同一个任务，各自的 onProgress 都收到进度、拿到同一个结果。
//     **取消因此是全局的**：几个窗口都加入了同一个任务时，任何一个窗口点「取消」，所有加入者都拿到 cancelled（Task 3 评审 m1）。
//     已经取消（或卡住超时）、还在收尾删 .part 的任务**不让新请求加入**：新请求等它收完再从头下（m2；两个任务同时写一个 .part 会互删）。
//   - 地址钉死：fetch 带 redirect: 'error'（不跟着重定向去别处）与 cache: 'no-store'（校验失败后重试不会又从 HTTP 缓存拿到同一份坏字节）；
//     2026-12-01 在 Electron 42.11.8 的 net.fetch 上实测两项都生效（no-store 两次请求都打到服务器；302 被拒）。
//   - 只回错误码，不回句子：句子在渲染层词典 viewer.preview.dl.<code>（主进程不写界面文案）。
// installed()：stat 得 (mtimeMs, size)，大小不等于钉值直接 false；与上次的 (路径, mtime, size) 相同就用上次的结论，否则流式算一次哈希。
//   以前（modelViewer.ts）每次 status / 每次 lib 请求都同步整读一遍算哈希，PDF 包 4.6 MB 就会卡主线程。
// cleanupLegacy()：只删 userData/deps/ 下我们自己的旧文件——LEGACY_DEP_FILES 里的精确名字（连同 .part）与版本不是当前钉值的
//   viewer-(model|pdf)-*.pack(.part)；当前版本的 .part（可能正在下）、别的文件、目录一律不动（计划层取法 12，Task 7 接到第一次 viewer:status）。
// depsBase()：验收用下载源（计划层取法 15）——EAS_VERIFY_DEPS_BASE 只在 EAS_VERIFY=1、没打包、且形如 http://127.0.0.1:<端口>/ 时生效，
//   其余一律 VIEWER_DEPS_ORIGIN（eas.biily.top/deps/，01 出站表登记过的那条）。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  LEGACY_DEP_FILES,
  VIEWER_DEPS_ORIGIN,
  isViewerBundleId,
  type ViewerBundle,
  type ViewerBundleId,
  type ViewerDownloadError,
  type ViewerDownloadResult,
  type ViewerProgress
} from '../../shared/viewerDeps.ts'

export const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000
/** 推给窗口的进度最密 10 次/秒。 */
export const PROGRESS_INTERVAL_MS = 100

export interface ViewerDepsCore {
  installed(id: ViewerBundleId): Promise<boolean>
  installedPath(id: ViewerBundleId): string
  download(id: ViewerBundleId, onProgress: (p: ViewerProgress) => void): Promise<ViewerDownloadResult>
  cancel(id: ViewerBundleId): void
  /** 回被删的文件名（按名字排序）。 */
  cleanupLegacy(): Promise<string[]>
}

/** 全局 fetch 与 electron 的 net.fetch 都满足它。 */
export type FetchLike = (url: string, init: { signal: AbortSignal; redirect: 'error'; cache: 'no-store' }) => Promise<Response>

export interface ViewerDepsCoreOptions {
  dir: string
  bundles: Readonly<Record<ViewerBundleId, ViewerBundle>>
  base: string
  fetch?: FetchLike
  hashFile?: (p: string) => Promise<string>
  idleTimeoutMs?: number
}

/** IPC 收到的 id 先过它：不是已知包就抛（不进任何文件操作）。 */
export function assertViewerBundleId(x: unknown): ViewerBundleId {
  if (!isViewerBundleId(x)) throw new Error('unknown viewer bundle: ' + String(x))
  return x
}

const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/$/

export function depsBase(env: Record<string, string | undefined>, isPackaged: boolean): string {
  if (isPackaged || env.EAS_VERIFY !== '1') return VIEWER_DEPS_ORIGIN
  const v = env.EAS_VERIFY_DEPS_BASE ?? ''
  const m = LOOPBACK_BASE.exec(v)
  return m && Number(m[1]) <= 65535 ? v : VIEWER_DEPS_ORIGIN
}

/** 默认的流式哈希：不整读进内存。 */
export function sha256File(p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    fs.createReadStream(p)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

/** 'downloading' 两条之间至少隔 intervalMs；被压下的那条留着，到点补发最新的一条——否则「刚发过一条、紧接着来了一块然后卡住」时，
 *  窗口在卡住的整整 30 秒里一直显示旧数（真机 net.fetch 实测踩到过）。'done' / 'error' 一律立刻发，并作废还没补发的旧进度。 */
export function throttleProgress(
  send: (p: ViewerProgress) => void,
  intervalMs = PROGRESS_INTERVAL_MS,
  now: () => number = Date.now
): (p: ViewerProgress) => void {
  let last = -Infinity
  let pending: ViewerProgress | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = (): void => {
    timer = undefined
    if (!pending) return
    const p = pending
    pending = null
    last = now()
    send(p)
  }
  return (p) => {
    if (p.phase !== 'downloading') {
      clearTimeout(timer)
      timer = undefined
      pending = null
      send(p)
      return
    }
    const t = now()
    if (timer === undefined && t - last >= intervalMs) {
      last = t
      send(p)
      return
    }
    pending = p
    timer ??= setTimeout(flush, Math.max(0, intervalMs - (t - last)))
  }
}

const PACK_FILE = /^viewer-(model|pdf)-(.+)\.pack$/

class Failure extends Error {
  readonly code: ViewerDownloadError
  readonly status: number | undefined
  constructor(code: ViewerDownloadError, status?: number) {
    super(code)
    this.code = code
    this.status = status
  }
}

type Job = {
  listeners: Set<(p: ViewerProgress) => void>
  ac: AbortController
  /** abort 的原因：idle 计时器到点 = timeout，用户 = cancelled；没有 = 网络自己断的。 */
  reason: 'timeout' | 'cancelled' | null
  promise: Promise<ViewerDownloadResult>
}

export function createViewerDepsCore(o: ViewerDepsCoreOptions): ViewerDepsCore {
  const fetchImpl: FetchLike = o.fetch ?? ((url, init) => fetch(url, init))
  const hashFile = o.hashFile ?? sha256File
  const idleMs = o.idleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS
  const jobs = new Map<ViewerBundleId, Job>()
  const verdicts = new Map<ViewerBundleId, { key: string; ok: Promise<boolean> }>()

  const installedPath = (id: ViewerBundleId): string => path.join(o.dir, o.bundles[id].file)

  async function installed(id: ViewerBundleId): Promise<boolean> {
    const b = o.bundles[id]
    const file = installedPath(id)
    let st: fs.Stats
    try {
      st = await fsp.stat(file)
    } catch {
      verdicts.delete(id)
      return false
    }
    if (!st.isFile() || st.size !== b.size) return false
    const key = `${file}\0${st.mtimeMs}\0${st.size}`
    const hit = verdicts.get(id)
    if (hit && hit.key === key) return hit.ok
    const ok = hashFile(file).then((h) => h === b.sha256, () => false)
    verdicts.set(id, { key, ok })
    return ok
  }

  async function run(id: ViewerBundleId, job: Job): Promise<ViewerDownloadResult> {
    const b = o.bundles[id]
    const emit = (p: Omit<ViewerProgress, 'id'>): void => {
      for (const fn of job.listeners) {
        try { fn({ id, ...p }) } catch { /* 一个监听者出错不影响下载 */ }
      }
    }
    let received = 0
    if (await installed(id)) {
      emit({ phase: 'done', received: b.size, total: b.size })
      return { ok: true }
    }
    const dest = installedPath(id)
    const tmp = dest + '.part'
    let fh: fsp.FileHandle | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => { job.reason ??= 'timeout'; job.ac.abort() }, idleMs)
    }
    const netFailure = (): Failure => new Failure(job.reason ?? 'network')
    try {
      try {
        await fsp.mkdir(o.dir, { recursive: true })
      } catch {
        throw new Failure('disk')
      }
      if (job.reason) throw netFailure() // 建目录的工夫里已经取消
      arm()
      let res: Response
      try {
        res = await fetchImpl(o.base + b.file, { signal: job.ac.signal, redirect: 'error', cache: 'no-store' })
      } catch {
        throw netFailure()
      }
      if (!res.ok || !res.body) {
        try { await res.body?.cancel() } catch { /* ignore */ }
        throw new Failure('http', res.status)
      }
      try {
        fh = await fsp.open(tmp, 'w')
      } catch {
        try { await res.body.cancel() } catch { /* ignore */ }
        throw new Failure('disk')
      }
      const hash = createHash('sha256')
      const reader = res.body.getReader()
      emit({ phase: 'downloading', received, total: b.size })
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await reader.read()
        } catch {
          throw netFailure()
        }
        if (chunk.done) break
        if (job.reason) throw netFailure() // abort 与最后一块同时到：以 abort 为准
        received += chunk.value.byteLength
        if (received > b.size) {
          try { await reader.cancel() } catch { /* ignore */ }
          throw new Failure('checksum')
        }
        hash.update(chunk.value)
        try {
          await fh.write(chunk.value)
        } catch {
          try { await reader.cancel() } catch { /* ignore */ }
          throw new Failure('disk')
        }
        arm()
        emit({ phase: 'downloading', received, total: b.size })
      }
      clearTimeout(timer)
      try {
        await fh.close()
      } catch {
        throw new Failure('disk')
      } finally {
        fh = null
      }
      if (received !== b.size || hash.digest('hex') !== b.sha256) throw new Failure('checksum')
      try {
        await fsp.rename(tmp, dest)
      } catch {
        throw new Failure('disk')
      }
      verdicts.delete(id)
      emit({ phase: 'done', received, total: b.size })
      return { ok: true }
    } catch (e) {
      clearTimeout(timer)
      const f = e instanceof Failure ? e : new Failure('disk')
      if (fh) {
        try { await fh.close() } catch { /* ignore */ }
      }
      try { await fsp.rm(tmp, { force: true }) } catch { /* ignore */ }
      emit({ phase: 'error', received, total: b.size, code: f.code, ...(f.status === undefined ? {} : { status: f.status }) })
      return f.status === undefined ? { ok: false, code: f.code } : { ok: false, code: f.code, status: f.status }
    }
  }

  function download(id: ViewerBundleId, onProgress: (p: ViewerProgress) => void): Promise<ViewerDownloadResult> {
    const running = jobs.get(id)
    // 已取消 / 已超时、还在收尾的任务不让新请求加入（它的结果注定是失败）；新任务等它收完（删掉 .part）再开，免得两个任务互删 .part
    if (running && running.reason === null) {
      running.listeners.add(onProgress)
      return running.promise
    }
    // 同步登记任务，再 await：两个同步发起的调用一定落到同一个请求上
    const job: Job = { listeners: new Set([onProgress]), ac: new AbortController(), reason: null, promise: Promise.resolve({ ok: true }) }
    jobs.set(id, job)
    const unwound = running ? running.promise.then(() => undefined, () => undefined) : Promise.resolve()
    job.promise = unwound.then(() => run(id, job)).finally(() => { if (jobs.get(id) === job) jobs.delete(id) })
    return job.promise
  }

  function cancel(id: ViewerBundleId): void {
    const job = jobs.get(id)
    if (!job) return
    job.reason ??= 'cancelled'
    job.ac.abort()
  }

  async function cleanupLegacy(): Promise<string[]> {
    let names: string[]
    try {
      names = await fsp.readdir(o.dir)
    } catch {
      return []
    }
    const current = new Set(Object.values(o.bundles).map((b) => b.file))
    const legacy = new Set(LEGACY_DEP_FILES)
    const doomed = names.filter((n) => {
      const base = n.endsWith('.part') ? n.slice(0, -'.part'.length) : n
      if (legacy.has(base)) return true
      return PACK_FILE.test(base) && !current.has(base)
    })
    const removed: string[] = []
    for (const n of doomed) {
      const p = path.join(o.dir, n)
      try {
        if (!(await fsp.lstat(p)).isFile()) continue
        await fsp.unlink(p)
        removed.push(n)
      } catch { /* 删不掉就留着，下次再试 */ }
    }
    return removed.sort()
  }

  return { installed, installedPath, download, cancel, cleanupLegacy }
}
