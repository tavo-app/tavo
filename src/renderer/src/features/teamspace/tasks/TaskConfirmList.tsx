// 汇总条「确认 N」展开的紧凑确认列表（2026-11-03 fix2，设计说明 §8.7）：每行 = 作者 + 首行摘要 + 「确认」+ 行尾「定位」；顶上「全部确认」（TeamConfirm 二次确认）。
// 确认权限只来自 turnModel.pendingForMeItems（= shared canConfirmEntry），这里不另判；每行的确认与评论卡里 ConfirmBar 用同一个 formKey（confirm:<任务>:<条目>），
// 重试复用同一个 msg.id。批量 = 按本机限流账（confirmBatch.taskRateLog）先切出这一分钟还能发的条数，小并发逐条发 confirm-comment，
// 撞上 rate-limited 立即停；剩下的留着、说清「已确认 k 条，剩余稍后」；失败的那条留在列表里并写具体原因。绝不自动发送：每一次发送都来自用户点击。
import { useState } from 'react'
import { TASK_LIMITS, type Task, type TaskEntry } from '../../../../../shared/roomTasks.ts'
import { useT } from '../../../i18n.ts'
import { TeamConfirm } from '../TeamConfirm.tsx'
import { batchNoteOf, planBatch, runBatch, taskRateLog, type BatchNote } from './confirmBatch.ts'
import { buildConfirmMsg, draftKey } from './taskFormModel.ts'
import { attemptFor, attemptSend, errorParams, useTaskAction } from './taskOps.ts'
import { errorKey, type TaskErrorLike } from './tasksModel.ts'
import { firstLine } from './timelineModel.ts'

const confirmKey = (spaceId: string, taskId: string, entryId: string): string => draftKey(spaceId, `confirm:${taskId}:${entryId}`)

export function ConfirmList({ id, open, spaceId, task, ids, canAct, nameOf, onLocate }: {
  /** 折叠区 id（汇总条芯片的 aria-controls） */
  id: string; open: boolean; spaceId: string; task: Task
  /** 待我确认的评论 id（时间线顺序，turnModel.confirmIdsOf） */
  ids: readonly string[]
  /** 在线 + 房主支持 2a（与 ConfirmBar 的 canAct 同源） */
  canAct: boolean
  nameOf: (e: TaskEntry) => string
  onLocate: (entryId: string) => void
}): JSX.Element {
  const t = useT()
  // 二次确认开着时记下当时的条数（批量进行中列表会一条条变短，对话框里的「将确认 N 条」不跟着跳）
  const [ask, setAsk] = useState<number | null>(null)
  const [running, setRunning] = useState(false)
  const [note, setNote] = useState<BatchNote>(null)
  const [failed, setFailed] = useState<ReadonlyMap<string, TaskErrorLike>>(() => new Map())
  const entries = ids.map((x) => task.entries.find((e) => e.id === x)).filter((e): e is TaskEntry => !!e)
  const all = async (): Promise<void> => {
    if (running) return
    setRunning(true); setNote(null); setFailed(new Map())
    const plan = planBatch(entries.map((e) => e.id), taskRateLog.budget(Date.now()))
    const r = await runBatch(plan.now, async (entry) => {
      const res = await attemptSend(attemptFor(confirmKey(spaceId, task.id, entry)), spaceId, (mid) => buildConfirmMsg(task.id, entry, true, mid))
      return res.ok ? { ok: true } : { ok: false, error: res.error }
    })
    setFailed(new Map(r.failed.map((f) => [f.id, f.error as TaskErrorLike])))
    setNote(batchNoteOf(r, plan.later.length))
    setRunning(false); setAsk(null)
  }
  return (
    <div className="tk-cl" id={id} hidden={!open} data-tk-confirmlist={entries.length}>
      <div className="tk-cl-h">
        <span className="tk-cl-t">{t('teamTasks.cl.title', { n: entries.length })}</span>
        <span className="tk-grow" />
        {entries.length > 1 && (
          <button type="button" className="ui-btn ui-btn--sm" disabled={!canAct || running} aria-busy={running || undefined} data-tk-confirmall={entries.length}
            onClick={() => { setNote(null); setAsk(entries.length) }}>{t('teamTasks.cl.all', { n: entries.length })}</button>
        )}
      </div>
      {note && (
        <div className="tk-cl-note" role="status" data-tk-confirmlist-note={`${note.done}/${note.later}/${note.failed}`}>
          {note.later > 0 && <span>{t('teamTasks.cl.later', { k: note.done, r: note.later, m: TASK_LIMITS.commentPerMinute })}</span>}
          {note.failed > 0 && <span>{t('teamTasks.cl.failed', { f: note.failed })}</span>}
        </div>
      )}
      <ul className="tk-cl-list">
        {entries.map((e) => (
          <ConfirmRow key={e.id} spaceId={spaceId} task={task} e={e} who={nameOf(e)} canAct={canAct && !running} batchError={failed.get(e.id) ?? null} onLocate={() => onLocate(e.id)} />
        ))}
      </ul>
      {ask !== null && (
        <TeamConfirm tone="primary" title={t('teamTasks.cl.allTitle')} message={t('teamTasks.cl.allMsg', { n: ask })} okLabel={t('teamTasks.cl.allOk', { n: ask })}
          cancelLabel={t('teamTasks.form.cancel')} busy={running} error={null} onOk={() => { void all() }} onCancel={() => setAsk(null)} />
      )}
    </div>
  )
}

function ConfirmRow({ spaceId, task, e, who, canAct, batchError, onLocate }: {
  spaceId: string; task: Task; e: TaskEntry; who: string; canAct: boolean; batchError: TaskErrorLike | null; onLocate: () => void
}): JSX.Element {
  const t = useT()
  const act = useTaskAction(spaceId, confirmKey(spaceId, task.id, e.id))
  const err = act.error ?? batchError
  const text = firstLine(e.text)
  return (
    <li className="tk-cl-row" data-tk-confirmlist-row={e.id}>
      <span className="tk-cl-who">{who}</span>
      <span className="tk-cl-x" title={text}>{text}</span>
      <button type="button" className="ui-btn ui-btn--sm" disabled={!canAct || act.busy} aria-label={t('teamTasks.cl.oneLabel', { who, text })} data-tk-confirmlist-on={e.id}
        onClick={() => { void act.run((id) => buildConfirmMsg(task.id, e.id, true, id)) }}>{t('teamTasks.cf.on')}</button>
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-cl-go" aria-label={t('teamTasks.cl.goLabel', { who })} data-tk-confirmlist-go={e.id} onClick={onLocate}>{t('teamTasks.cl.go')}</button>
      {err && <span className="tk-field-err" role="alert" data-tk-error={err}>{t(errorKey(err), errorParams(err))}</span>}
    </li>
  )
}
