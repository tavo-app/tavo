// 「全部确认」的纯逻辑（2026-11-03 fix2，设计说明 §8.7）：本机限流账、这次能发几条、逐条发送的小并发与遇限流即停。零 react / DOM，node --test 直接测。
// 限流口径与房主 roomRoutes 的 /room/tasks 写入一致：每位参与者每分钟所有写 ≤ TASK_LIMITS.perMinute、评论类 ≤ TASK_LIMITS.commentPerMinute，
// 不论成败都计数——所以本机先按自己记的账留余量，不去撞房主的闸；万一还是撞上（别处也在发），收到 rate-limited 立即停，剩下的留给稍后。
import { isCommentTaskMsgType } from '../../../../../shared/roomTasksV3.ts'
import { TASK_LIMITS, type TaskMsg } from '../../../../../shared/roomTasks.ts'

const WINDOW_MS = 60_000
/** 一次批量里同时在路上的确认数（逐条发，限并发，不一次全砸过去） */
export const BATCH_CONC = 3

export interface RateLog {
  /** 记一次发送（发出去就记，不管成败——房主也是这么数的） */
  note: (type: TaskMsg['type'], at: number) => void
  /** 此刻还能发几条评论类消息 */
  budget: (at: number) => number
}

export function createRateLog(limits: { perMinute: number; commentPerMinute: number } = TASK_LIMITS): RateLog {
  let all: number[] = []
  let comments: number[] = []
  const prune = (at: number): void => {
    all = all.filter((x) => at - x < WINDOW_MS)
    comments = comments.filter((x) => at - x < WINDOW_MS)
  }
  return {
    note(type, at) {
      prune(at)
      all.push(at)
      if (isCommentTaskMsgType(type)) comments.push(at)
    },
    budget(at) {
      prune(at)
      return Math.max(0, Math.min(limits.perMinute - all.length, limits.commentPerMinute - comments.length))
    }
  }
}

/** 本进程里所有任务写入共用的一本账（sendTaskMsg 记账） */
export const taskRateLog: RateLog = createRateLog()

/** 这次发哪些、哪些留到稍后（保持原顺序） */
export function planBatch(ids: readonly string[], budget: number): { now: string[]; later: string[] } {
  const n = Math.max(0, Math.min(ids.length, Math.floor(budget)))
  return { now: ids.slice(0, n), later: ids.slice(n) }
}

export type SendOne = (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
export interface BatchResult { done: string[]; failed: Array<{ id: string; error: string }>; deferred: string[] }

/** 逐条发送（最多 conc 条同时在路上）：成功进 done；rate-limited → 这条和队列里剩下的全部进 deferred、不再发新的；
 *  别的失败进 failed（带原因）、继续发后面的。输出各组都按原顺序 */
export async function runBatch(ids: readonly string[], send: SendOne, conc: number = BATCH_CONC): Promise<BatchResult> {
  const queue = [...ids]
  const status = new Map<string, { ok: true } | { ok: false; error: string } | 'deferred'>()
  let stop = false
  const worker = async (): Promise<void> => {
    while (!stop && queue.length > 0) {
      const id = queue.shift() as string
      const r = await send(id)
      if (!r.ok && r.error === 'rate-limited') { stop = true; status.set(id, 'deferred') } else status.set(id, r)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(conc, ids.length)) }, worker))
  const out: BatchResult = { done: [], failed: [], deferred: [] }
  for (const id of ids) {
    const s = status.get(id)
    if (s === undefined || s === 'deferred') out.deferred.push(id)
    else if (s.ok) out.done.push(id)
    else out.failed.push({ id, error: s.error })
  }
  return out
}

/** 批量结束后给用户的一句话：全部成功 = null（列表自己会空掉）；否则说清确认了几条、几条留到稍后、几条失败 */
export type BatchNote = { key: 'partial'; done: number; later: number; failed: number } | null
export function batchNoteOf(r: BatchResult, laterByPlan: number): BatchNote {
  const later = r.deferred.length + laterByPlan
  return later === 0 && r.failed.length === 0 ? null : { key: 'partial', done: r.done.length, later, failed: r.failed.length }
}
