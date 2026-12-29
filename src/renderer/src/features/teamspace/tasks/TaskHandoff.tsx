// 任务详情里「交给我的 agent」相关的界面：动作栏按钮的执行（useHandoff）、失败说明 + 复制文字（HandoffNote）、勾选批注的工具条（ImportBar）、
// 评论上的「已导入」小芯片（ImportedChip）。流程本身在 handoff.ts / handoffCore.ts；这里只管按钮状态与提示。**只预填，绝不发送。**
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Task, TaskEntry } from '../../../../../shared/roomTasks.ts'
import { useStore } from '../../../store'
import { t as tr, useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
import { openTaskDetail } from './taskPanelActions.ts'
import { getPanelState } from './taskPanelStore.ts'
import { getHandoffRunning, handoffKey, subscribeHandoffRunning } from './handoffLock.ts'
import { handoffToAgent, type HandoffMode, type HandoffResult } from './handoff.ts'
import { getImported, importedStateIn, subscribeImported } from './importedStore.ts'
import { defaultImportPicks, livePicks } from './taskDetailModel.ts'
import { errorKey } from './tasksModel.ts'
import { errorParams } from './taskOps.ts'

type Fail = Extract<HandoffResult, { ok: false }>

export type HandoffFail = Fail & { mode: HandoffMode }
export interface HandoffState {
  /** 这个任务正在跑的那一次（按钮转圈用）；null = 这个任务没在跑 */
  busy: HandoffMode | null
  /** 任何任务正在跑一次（全局只允许一次：选择器是全局唯一的，连点 / 切走再回来都不得开出第二条对话）——按钮据此置灰 */
  locked: boolean
  fail: HandoffFail | null
  run: (mode: HandoffMode, entries?: string[]) => Promise<boolean>
  clear: () => void
}

/** 失败的一句话：「开始」失败沿用第一批的错误文案；已开始但没填进去单独说（按钮会变成「交给我的 agent」可重试） */
export function handoffFailMessage(fail: HandoffFail, tt: typeof tr): string {
  if (fail.reason === 'start-failed' && fail.error) return tt(errorKey(fail.error), errorParams(fail.error))
  if (fail.mode === 'start' && fail.reason === 'not-ready') return tt('teamTasks.handoff.fail.startedNotFilled')
  return tt(`teamTasks.handoff.fail.${fail.reason}` as 'teamTasks.handoff.fail.not-ready')
}

/** 失败发生时详情页已经不在眼前（流程里切走了空间 / 关了面板 / 用户返回了列表）：改用底部提示条说，别静默丢 */
function toastFail(spaceId: string, taskId: string, fail: HandoffFail): void {
  const text = fail.text
  useStore.getState().showSpaceToast({
    text: handoffFailMessage(fail, tr),
    actions: [
      ...(text ? [{ label: tr('teamTasks.handoff.copy'), run: () => { void navigator.clipboard.writeText(text).catch(() => undefined) } }] : []),
      { label: tr('teamTasks.handoff.back'), run: () => { useStore.getState().setActiveSpace(spaceId); openTaskDetail(spaceId, taskId) } }
    ]
  })
}
const detailShowing = (spaceId: string, taskId: string): boolean => {
  const p = getPanelState()
  return useStore.getState().taskOpen && p.open && p.view === 'detail' && p.spaceId === spaceId && p.taskId === taskId
}

/** 一次「交给 agent」：全局同一时刻只跑一个；失败留在 fail 里（带可复制的文字），详情页不在眼前时改用提示条；用户取消选择器不算失败 */
export function useHandoff(spaceId: string, taskId: string): HandoffState {
  const key = handoffKey(spaceId, taskId)
  const cur = useSyncExternalStore(subscribeHandoffRunning, getHandoffRunning)
  const [fail, setFail] = useState<HandoffFail | null>(null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const clear = useCallback(() => setFail(null), [])
  const run = useCallback(async (mode: HandoffMode, entries?: string[]): Promise<boolean> => {
    const report = (f: HandoffFail): void => {
      if (mounted.current && detailShowing(spaceId, taskId)) setFail(f)
      else toastFail(spaceId, taskId, f)
    }
    // 互斥在 handoffToAgent 里（连点 / 切走再回来再点 → busy，什么都不做；按钮本来也置灰了）；这里只读锁状态显示忙
    if (getHandoffRunning()) return false
    setFail(null)
    const r = await handoffToAgent(spaceId, taskId, { mode, ...(entries ? { entries } : {}) })
    if (r.ok) return true
    if (r.reason !== 'cancelled' && r.reason !== 'busy') report({ ...r, mode })
    return false
  }, [spaceId, taskId])
  return { busy: cur && cur.key === key ? cur.mode : null, locked: cur !== null, fail, run, clear }
}

/** 失败说明：一句原因 + 「复制文字」兜底 + 「知道了」；出现时滚进视野（用户滚到底点的按钮，失败了要滚到眼前） */
export function HandoffNote({ fail, onDismiss, hook }: { fail: HandoffState['fail']; onDismiss: () => void; hook?: Record<string, string> }): JSX.Element | null {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [seen, setSeen] = useState(fail) // 换了一次失败，上一次的复制结果就不算了
  if (seen !== fail) { setSeen(fail); setCopied(false); setCopyFailed(false) }
  if (!fail) return null
  const text = fail.text
  const copy = async (): Promise<void> => {
    if (!text) return
    try { await navigator.clipboard.writeText(text); setCopied(true); setCopyFailed(false) }
    catch { setCopied(false); setCopyFailed(true) }
  }
  return (
    <>
      <Notice tone="error" reveal={fail} data-tk-handoff-fail={fail.reason} {...hook} actions={<>
        {text && (
          <button type="button" className="ui-btn ui-btn--sm" data-tk-handoff-copy onClick={() => { void copy() }}>
            {copied ? t('teamTasks.handoff.copied') : t('teamTasks.handoff.copy')}
          </button>
        )}
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-handoff-dismiss onClick={onDismiss}>{t('teamTasks.handoff.dismiss')}</button>
      </>}>{handoffFailMessage(fail, t)}</Notice>
      {copyFailed && text && <Notice tone="error" data-tk-handoff-copy-fail actions={
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => { void copy() }}>{t('teamTasks.handoff.copyRetry')}</button>
      }>
        {t('teamTasks.handoff.copyFail')}
        <p className="tk-handoff-text">{text}</p>
      </Notice>}
    </>
  )
}

/** 勾选批注的工具条：只选未解决 / 全不选 / 已选 n / 导入输入框 / 取消。一条都没勾 → 导入置灰 */
export function ImportBar({ task, picks, setPicks, busy, onImport, onCancel }: {
  task: Task; picks: ReadonlySet<string>; setPicks: (s: Set<string>) => void; busy: boolean; onImport: () => void; onCancel: () => void
}): JSX.Element {
  const t = useT()
  const n = livePicks(task, picks).length // 勾上之后被撤回的不算
  return (
    <div className="tk-import" role="toolbar" aria-label={t('teamTasks.import.enter')} data-tk-import-bar>
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-import-unresolved onClick={() => setPicks(defaultImportPicks(task))}>{t('teamTasks.import.unresolved')}</button>
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-import-none onClick={() => setPicks(new Set())}>{t('teamTasks.import.none')}</button>
      <span className="tk-import-n" data-tk-import-count={n}>{t('teamTasks.import.count', { n })}</span>
      <span className="tk-grow" />
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} onClick={onCancel}>{t('teamTasks.import.cancel')}</button>
      <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={n === 0 || busy} aria-busy={busy || undefined} data-tk-import-go onClick={onImport}>{t('teamTasks.import.go')}</button>
    </div>
  )
}

/** 评论上的「已导入」/「导入后有修改」小芯片（只存本机，只给接活人看） */
export function ImportedChip({ spaceId, taskId, e }: { spaceId: string; taskId: string; e: TaskEntry }): JSX.Element | null {
  const t = useT()
  const m = useSyncExternalStore(subscribeImported, getImported)
  const st = importedStateIn(m, spaceId, taskId, e)
  if (st === 'none') return null
  return <span className="ui-chip tk-imported" data-tk-imported={st}>{t(st === 'imported' ? 'teamTasks.import.done' : 'teamTasks.import.changed')}</span>
}
