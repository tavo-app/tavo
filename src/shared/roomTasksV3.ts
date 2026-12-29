// Explicit request boundary / route selection. Enhanced writes never downgrade on old hosts.
import { parseTaskMsg, type TaskMsg, type TaskMsgType, type Task, type TaskEntry, type TaskRef, type TaskDeliveryGit, type ReviewIdentity } from './roomTasks.ts'

export function parseTaskRequest(v: unknown, mode: 'legacy' | 'v3'): ReturnType<typeof parseTaskMsg> {
  return parseTaskMsg(v, mode)
}

export function requiresTaskV3(msg: TaskMsg): boolean {
  if (msg.type === 'comment-batch' || 'expectedReviewIdentity' in msg) return true
  return ['project', 'git', 'via', 'items', 'batch'].some((key) => key in msg.payload)
}

export function taskRequestPath(msg: TaskMsg): '/room/tasks' | '/room/tasks/v3' {
  return requiresTaskV3(msg) ? '/room/tasks/v3' : '/room/tasks'
}

export function isCommentTaskMsgType(type: TaskMsgType): boolean {
  return type === 'comment' || type === 'comment-batch' || type === 'edit-comment' || type === 'withdraw-comment' || type === 'confirm-comment' || type === 'unconfirm-comment'
}

/** Shared ordering: keep the existing UI numeric-id / timestamp fallback unchanged. */
export function taskTimelineOf(task: Pick<Task, 'entries'>): TaskEntry[] {
  return [...task.entries].sort((a, b) => (Number(a.id) - Number(b.id)) || (a.at - b.at))
}

export interface RoundOutcome { kind: 'reject' | 'accept'; at: number; by: string; byName: string; reason: string | null; via?: 'agent' }
export interface DeliveryRound {
  /** 交付条目的 round；旧数据缺省时 = 第几条交付（1 起） */
  round: number
  entryId: string; at: number; by: string; byName: string
  summary: string; refs: TaskRef[]; redacted: boolean; git?: TaskDeliveryGit
  /** 这条交付之后、下一条交付之前的第一条 reject / accept */
  outcome: RoundOutcome | null
  /** 最后一条交付 && task.delivery 存在 && (条目无 round || round === task.delivery.round) */
  current: boolean
}

/** 时间线升序的交付轮次；current 那条的 summary / refs / redacted 取自 task.delivery（主进程按 delivery.refs 的下标开链接） */
export function deliveryRoundsOf(task: Pick<Task, 'entries' | 'delivery'>): DeliveryRound[] {
  const out: DeliveryRound[] = []
  for (const e of taskTimelineOf(task)) {
    if (e.kind === 'deliver') {
      out.push({
        round: typeof e.round === 'number' ? e.round : out.length + 1,
        entryId: e.id, at: e.at, by: e.by, byName: e.byName,
        ...(!e.redacted && e.git ? { git: e.git } : {}), summary: e.text ?? '', refs: e.redacted ? [] : (e.refs ?? []), redacted: !!e.redacted, outcome: null, current: false // 被撤回的旧一轮：引用防御性置空
      })
    } else if ((e.kind === 'reject' || e.kind === 'accept') && out.length > 0) {
      const last = out[out.length - 1]
      if (!last.outcome) last.outcome = { kind: e.kind, at: e.at, by: e.by, byName: e.byName, reason: e.text || null, ...(e.via ? { via: e.via } : {}) }
    }
  }
  const d = task.delivery
  const lastIdx = out.length - 1
  if (d && lastIdx >= 0) {
    const last = out[lastIdx]
    const entry = task.entries.find((x) => x.id === last.entryId)
    if (!entry || typeof entry.round !== 'number' || entry.round === d.round) {
      last.current = true
      last.summary = d.summary
      last.refs = d.refs
      last.redacted = !!d.redacted
      if (d.git && !last.redacted) last.git = d.git
      else delete last.git
    }
  }
  return out
}

/** Last effective delivery, using the same legacy-round merge as the review dialog. */
export function currentReviewIdentity(task: Task): ReviewIdentity | null {
  const round = deliveryRoundsOf(task).find((r) => r.current)
  return round && !round.redacted ? { round: round.round, deliveryEntryId: round.entryId, deliveryAt: round.at } : null
}
