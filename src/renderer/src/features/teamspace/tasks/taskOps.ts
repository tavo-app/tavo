// 任务动作的发送与重试：把一条 TaskMsg 经 window.api.room.taskOp 发给房主（房主自己是本机账本），返回统一的结果。
// 幂等重试：同一次用户动作（contentKey 没变）的重试复用同一个 msg.id——房主按它去重，响应丢了再点一次不会产生第二条任务 / 评论；
// 内容改了（contentKey 变）就换新 id，免得房主把改过的内容当成旧消息的重放丢掉。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Task, TaskMsg } from '../../../../../shared/roomTasks.ts'
import { TASK_LIMITS } from '../../../../../shared/roomTasks.ts'
import { attempts } from './taskFormModel.ts'
import { taskRateLog } from './confirmBatch.ts'
import { newMsgId, type TaskErrorLike } from './tasksModel.ts'

export type SendResult = { ok: true; task?: Task } | { ok: false; error: TaskErrorLike; index?: number }

export async function sendTaskMsg(spaceId: string, msg: TaskMsg, adoption?: { draftId: string }): Promise<SendResult> {
  taskRateLog.note(msg.type, Date.now()) // 本机限流账：发出去就记（房主不论成败都计数），「全部确认」据此留余量
  try {
    const r = await window.api.room.taskOp(spaceId, msg, adoption ? { draftId: adoption.draftId } : undefined)
    return r.ok ? { ok: true, task: r.task } : { ok: false, error: r.error, ...(r.index !== undefined ? { index: r.index } : {}) }
  } catch (e) {
    console.error('[team-tasks] taskOp IPC rejected:', e instanceof Error ? e.name : typeof e) // 只记类别，不含内容
    return { ok: false, error: adoption ? 'adoption-unknown' : 'offline' } // IPC 自己 reject（主进程没起来等）
  }
}

/** 同一次用户动作的 msg.id 管理（纯，可测）：contentKey 没变 → 复用同一个 id；变了 → 换新；成功后 reset */
export function createAttempt(mint: () => string = newMsgId): { idFor: (contentKey: string) => string; reset: () => void } {
  let cur: { key: string; id: string } | null = null
  return {
    idFor(key) { if (!cur || cur.key !== key) cur = { key, id: mint() }; return cur.id },
    reset() { cur = null }
  }
}

/** 词典占位参数：带 {n} 的错误 / 提示键（err.limit 等）调用词典时必须传，数字统一出自 TASK_LIMITS，调用方不写死 */
export function errorParams(e: string): { n: number; m?: number } | undefined {
  switch (e) {
    case 'limit': return { n: TASK_LIMITS.roomActive }
    case 'assignee-limit': return { n: TASK_LIMITS.perAssignee }
    case 'comment-limit': return { n: TASK_LIMITS.commentsPerTask, m: TASK_LIMITS.bystanderComments }
    case 'refs': return { n: TASK_LIMITS.refs }
    default: return undefined
  }
}

/** 按表单键取「当前尝试」（与草稿同键同生命周期）；没有就建一个 */
export function attemptFor(key: string): ReturnType<typeof createAttempt> {
  let a = attempts.get(key) as ReturnType<typeof createAttempt> | undefined
  if (!a) { a = createAttempt(); attempts.set(key, a) }
  return a
}

/** 一次发送尝试（纯，可测）：内容键由消息本身推导（type / task / payload 全覆盖，调用方不手写）；
 *  内容没变的失败重试复用同一个 id，任何字段变了或动作类型不同都换新 id；成功才 reset */
export type FrozenTaskRequest = { spaceId: string; msg: TaskMsg; adoption?: { draftId: string } }
export function freezeTaskRequest(attempt: ReturnType<typeof createAttempt>, spaceId: string, build: (id: string) => TaskMsg, adoption?: { draftId: string }): FrozenTaskRequest {
  const id = attempt.idFor(JSON.stringify([build(''), adoption?.draftId]))
  return { spaceId, msg: structuredClone(build(id)), ...(adoption ? { adoption: { draftId: adoption.draftId } } : {}) }
}
export async function attemptSend(
  attempt: ReturnType<typeof createAttempt>, spaceId: string, build: (id: string) => TaskMsg, adoption?: { draftId: string }
): Promise<SendResult> {
  const request = freezeTaskRequest(attempt, spaceId, build, adoption)
  const r = await sendTaskMsg(request.spaceId, request.msg, request.adoption)
  if (r.ok) attempt.reset()
  return r
}

export interface TaskAction {
  busy: boolean
  /** Only an actually sent adoption with an ambiguous result, never a new terminal action. */
  unconfirmed: { type: 'accept' | 'reject'; reason?: string } | null
  reconcile: () => Promise<boolean>
  error: TaskErrorLike | null
  errorIndex: number | null
  /** 成功返回 true 并调 onOk（调用方此时 clearDraft，attempt 随之清掉）；失败返回 false，error 里有原因，草稿由调用方保留 */
  run: (build: (id: string) => TaskMsg, onOk?: (task?: Task) => void, onSettled?: (result: SendResult) => void) => Promise<boolean>
  clearError: () => void
}

/** formKey 传 draftKey(spaceId, 表单名)：尝试与草稿同键，关掉再开表单 id 不重置；不传则只在本组件生命周期内记 */
export function useTaskAction(spaceId: string, formKey?: string, adoption?: { draftId: string }): TaskAction {
  const own = useRef(createAttempt())
  const busyRef = useRef(false)
  const aliveRef = useRef(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TaskErrorLike | null>(null)
  const [errorIndex, setErrorIndex] = useState<number | null>(null)
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false } }, [])
  const context = `${spaceId}:${formKey ?? ''}:${adoption?.draftId ?? ''}`
  const current = useRef(context); current.current = context
  type Retry = { request: FrozenTaskRequest; attempt: ReturnType<typeof createAttempt>; onOk?: (task?: Task) => void; onSettled?: (result: SendResult) => void; context: string }
  const retry = useRef<Retry | null>(null)
  const [unconfirmed, setUnconfirmed] = useState<TaskAction['unconfirmed']>(null)
  const perform = useCallback(async (request: FrozenTaskRequest, attempt: ReturnType<typeof createAttempt>, onOk?: (task?: Task) => void, onSettled?: (result: SendResult) => void): Promise<boolean> => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true); setError(null); setErrorIndex(null)
    const r = await sendTaskMsg(request.spaceId, structuredClone(request.msg), request.adoption)
    if (r.ok) attempt.reset()
    busyRef.current = false
    if (aliveRef.current) setBusy(false)
    if (r.ok) {
      retry.current = null
      if (aliveRef.current && current.current === context) setUnconfirmed(null)
      if (aliveRef.current && current.current === context) onSettled?.(r)
      // Preserve the original ordinary form success landing even if its mirror hid the form.
      if (!request.adoption || (aliveRef.current && current.current === context)) onOk?.(r.task)
      return true
    }
    if (!aliveRef.current || current.current !== context) return false
    if (request.adoption && r.error === 'adoption-unknown' && (request.msg.type === 'accept' || request.msg.type === 'reject')) {
      retry.current = { request: structuredClone(request), attempt, onOk, onSettled, context }
      setUnconfirmed({ type: request.msg.type, ...(request.msg.type === 'reject' ? { reason: request.msg.payload.reason } : {}) })
    } else { retry.current = null; setUnconfirmed(null) }
    setError(r.error); setErrorIndex(r.index ?? null)
    onSettled?.(r) // Each actual completion, even an identical cached refusal, settles its parent.
    return false
  }, [context])
  const run = useCallback(async (build: (id: string) => TaskMsg, onOk?: (task?: Task) => void, onSettled?: (result: SendResult) => void): Promise<boolean> => {
    if (busyRef.current) return false
    const attempt = formKey ? attemptFor(formKey) : own.current
    return perform(freezeTaskRequest(attempt, spaceId, build, adoption), attempt, onOk, onSettled)
  }, [spaceId, formKey, adoption?.draftId, perform])
  const reconcile = useCallback(async (): Promise<boolean> => {
    const old = retry.current
    if (!old || old.context !== current.current || !aliveRef.current) return false
    // No build(), new id, edited reason or replacement adoption can enter this path.
    return perform(old.request, old.attempt, old.onOk, old.onSettled)
  }, [perform])
  return { busy, unconfirmed: adoption && retry.current?.context === context ? unconfirmed : null, reconcile, error, errorIndex, run, clearError: useCallback(() => { setError(null); setErrorIndex(null) }, []) }
}
