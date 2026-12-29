// 对话自动保存的主进程一侧（2026-12-21）：排队、交给存档线程准备、核对、改名。零 electron，线程由调用方造。
//
// 为什么拆成两半：流式输出时每 3 秒存一次，整份读、并、转 JSON、写盘都在主进程里做，80MB 的档一次停 1 秒多。
// 现在线程把新的整份写进临时文件，主进程只做「旧档还是合并时那一版吗 → 身份核对 → 改名」，都是毫秒内的事。
//
// 同一份存档还有别的写入方（置顶、摘要节点、换 agent、角色回执、图片迁移），它们照旧在主进程里同步写。不靠锁：
// 提交时发现旧档变了就从新的一版重做，谁的都不丢。必须看到最新内容的同步读写方先调 `settleNow`，等得起的 `await settled`。
import fs from 'node:fs'
import type { RoleSessionSnapshot } from '../../shared/roleSessionSnapshot.ts'
import { archiveStamp, type ArchiveMeta, type PreparedArchive } from './agentHistoryArchive.ts'
import type { ArchivePlan } from './agentHistoryRoleStore.ts'
import { dropTemporary, temporaryOf } from './agentHistoryStorage.ts'

export interface ArchiveRequest { id: number; file: string; temporary: string; meta: ArchiveMeta; /** 每次保存送来的 turns，JSON 原文 */ windows: string[]; issued?: RoleSessionSnapshot }
export type ArchiveReply = { id: number } & (PreparedArchive | { state: 'failed'; error: string })

export interface ArchiveWorker {
  postMessage(r: ArchiveRequest): void
  on(event: 'message', f: (r: ArchiveReply) => void): unknown
  on(event: 'error', f: (e: Error) => void): unknown
  on(event: 'exit', f: (code: number) => void): unknown
  terminate(): unknown
  unref(): void
}
export interface ArchiveWriterDeps {
  /** 存档名 → 路径；名字不合法 → null */
  fileOf(key: string): string | null
  plan(key: string, meta: ArchiveMeta): ArchivePlan | null
  /** 在主进程里当场存完（老路）：线程用不了、退出前、内联图片都走它 */
  saveNow(key: string, meta: ArchiveMeta, turns: unknown[]): boolean
  createWorker(): ArchiveWorker
  idleMs?: number
  timeoutMs?: number
}
interface Job { key: string; file: string; meta: ArchiveMeta; windows: string[]; tries: number; promise: Promise<boolean>; finish(ok: boolean): void }
interface Flight { id: number; job: Job; plan: ArchivePlan; temporary: string }

/** 旧档一直在变就别再等了，直接在主进程存 */
const MAX_TRIES = 3
/** 线程连着垮这么多次就不再起，这次运行都走老路 */
const MAX_CRASHES = 3

export function createArchiveWriter(deps: ArchiveWriterDeps) {
  const { idleMs = 120_000, timeoutMs = 60_000 } = deps
  const queue: Job[] = []
  let flight: Flight | null = null
  let worker: ArchiveWorker | null = null
  let ids = 0, crashes = 0, closed = false
  /** 不等了的那几份：线程回话时把它写好的临时文件收走 */
  const abandoned = new Map<number, string>()
  let idle: ReturnType<typeof setTimeout> | undefined, watchdog: ReturnType<typeof setTimeout> | undefined

  const drop = (temporary: string): void => { try { dropTemporary(temporary) } catch (e) { console.error('[agentHistory] 临时文件没清掉', e) } }

  function saveHere(job: Job): void {
    let ok = false
    try {
      // 攒着的几次逐个存，最后一次的结果算数（前面的内容它不一定带全，所以不能只存最后一次）
      for (const w of job.windows) { const turns: unknown = JSON.parse(w); ok = Array.isArray(turns) && deps.saveNow(job.key, job.meta, turns) }
    } catch (e) { console.error('[agentHistory] 写入失败', e); ok = false }
    job.finish(ok)
  }

  function stopWorker(): void {
    const w = worker
    worker = null
    if (!w) return
    // 停掉是异步的：停之前可能刚好又建出临时文件，停稳了再收一遍
    const left = [...abandoned.values()]
    abandoned.clear()
    left.forEach(drop)
    void Promise.resolve(w.terminate()).then(() => left.forEach(drop), () => undefined)
  }

  function crashed(w: ArchiveWorker, why: unknown): void {
    if (worker !== w) return // 自己停掉的
    console.error('[agentHistory] 存档线程不可用，这次在主进程存', why)
    crashes++
    const f = flight
    flight = null
    clearTimeout(watchdog)
    if (f) abandoned.set(f.id, f.temporary)
    stopWorker()
    if (f) saveHere(f.job)
    next()
  }

  function ensureWorker(): ArchiveWorker {
    if (worker) return worker
    const w = deps.createWorker()
    w.on('message', (r) => received(w, r))
    w.on('error', (e) => crashed(w, e))
    w.on('exit', (code) => crashed(w, 'exit ' + code))
    w.unref()
    return (worker = w)
  }

  function next(): void {
    clearTimeout(idle)
    if (flight) return
    const job = queue.shift()
    if (!job) {
      if (worker) { idle = setTimeout(stopWorker, idleMs); idle.unref?.() }
      return
    }
    const plan = deps.plan(job.key, job.meta)
    if (!plan) { job.finish(false); return next() }
    if (crashes >= MAX_CRASHES || job.tries >= MAX_TRIES) { saveHere(job); return next() }
    job.tries++
    const f: Flight = { id: ++ids, job, plan, temporary: temporaryOf(job.file) }
    flight = f
    try {
      const w = ensureWorker()
      watchdog = setTimeout(() => crashed(w, 'timeout'), timeoutMs)
      watchdog.unref?.()
      w.postMessage({ id: f.id, file: job.file, temporary: f.temporary, meta: plan.meta, windows: job.windows, issued: plan.issued })
    } catch (e) {
      if (worker) return crashed(worker, e)
      crashes++
      flight = null
      console.error('[agentHistory] 存档线程起不来，这次在主进程存', e)
      saveHere(job)
      next()
    }
  }

  function received(w: ArchiveWorker, r: ArchiveReply): void {
    if (worker !== w) return
    const left = abandoned.get(r.id)
    if (left) { abandoned.delete(r.id); drop(left) }
    const f = flight
    if (!f || f.id !== r.id) return
    flight = null
    clearTimeout(watchdog)
    crashes = 0
    settle(f, r)
    next()
  }

  function settle({ job, plan, temporary }: Flight, r: ArchiveReply): void {
    if (r.state === 'inline') return saveHere(job)
    if (r.state !== 'ready') {
      if (r.state === 'failed') console.error('[agentHistory] 写入失败', r.error)
      return job.finish(false)
    }
    let ok = false
    try {
      if (!plan.current() || archiveStamp(job.file) !== r.base) { queue.unshift(job); return }
      if (plan.accept(r.head)) { fs.renameSync(temporary, job.file); ok = true; plan.done() }
    } catch (e) { console.error('[agentHistory] 写入失败', e) } finally { drop(temporary) }
    job.finish(ok)
  }

  /** 把等着的、正在准备的都在主进程里当场存完。`file` 不给 = 全部 */
  function settleNow(file?: string): void {
    const mine = (j: Job): boolean => file === undefined || j.file === file
    const now: Job[] = []
    if (flight && mine(flight.job)) {
      now.push(flight.job)
      abandoned.set(flight.id, flight.temporary)
      flight = null
      clearTimeout(watchdog)
    }
    for (let i = 0; i < queue.length;) if (mine(queue[i])) now.push(...queue.splice(i, 1)); else i++
    now.forEach(saveHere)
    if (now.length && !closed) next()
  }

  return {
    /** `turns` 是 JSON 原文：主进程不解析，原样转给线程。返回真的写成了没有 */
    save(key: string, meta: ArchiveMeta, turns: string): Promise<boolean> {
      const file = deps.fileOf(key)
      if (!file) return Promise.resolve(false)
      // 前面还有没开始的同一份（线程忙不过来）：并成一次写，不越积越多
      const waiting = queue.filter((j) => j.file === file).at(-1)
      if (waiting && JSON.stringify(waiting.meta) === JSON.stringify(meta)) { waiting.windows.push(turns); return waiting.promise }
      let finish!: Job['finish']
      const promise = new Promise<boolean>((r) => { finish = r })
      const job: Job = { key, file, meta, windows: [turns], tries: 0, promise, finish }
      if (closed) saveHere(job)
      else { queue.push(job); next() }
      return promise
    },
    settleNow,
    /** 到现在为止这份存档的保存都有了结果 */
    async settled(file: string): Promise<void> {
      await Promise.all([flight?.job, ...queue].filter((j): j is Job => j?.file === file).map((j) => j.promise))
    },
    /** 退出前：剩下的当场存完，之后再来的也当场存 */
    close(): void {
      closed = true
      settleNow()
      clearTimeout(idle)
      stopWorker()
    }
  }
}
