// 关闭房间的确认框里的「导出工作记录」（房主）。账本随房间删除，所以导出必须在点「关闭」之前完成（D82）——
// 这里是一个独立按钮：点它弹保存对话框写 Markdown（主进程 room:tasksExport），成功后只显示文件名；不点、失败、取消都不阻止关闭。
// 对房主始终渲染（两处接入本来就只对房主挂载）；任务数不显示：渲染层没有全量计数，文案不带数字。
import { useState } from 'react'
import { useT } from '../../../i18n.ts'
import { baseName, showExportRow } from './taskExportModel.ts'

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; name: string } | { kind: 'canceled' } | { kind: 'fail'; why: string }

export function TaskExportRow({ spaceId, isHost }: { spaceId: string; isHost: boolean }): JSX.Element | null {
  const t = useT()
  const [st, setSt] = useState<State>({ kind: 'idle' })
  if (!showExportRow(isHost)) return null
  const run = async (): Promise<void> => {
    if (st.kind === 'busy') return
    setSt({ kind: 'busy' })
    try {
      const r = await window.api.room.tasksExport(spaceId)
      if (r.ok) setSt({ kind: 'done', name: baseName(r.path) })
      else if (r.error === 'canceled') setSt({ kind: 'canceled' })
      else {
        const why = r.error === 'write-failed' && r.reason ? t(`teamTasks.export.reason.${r.reason}`) : t(`teamTasks.export.err.${r.error}`)
        setSt({ kind: 'fail', why })
      }
    } catch { setSt({ kind: 'fail', why: t('teamTasks.export.reason.other') }) }
  }
  return (
    <div className="tk-export" data-tk-export>
      <p className="tk-hint">{t('teamTasks.export.row')}</p>
      <div className="tk-export-f">
        <button type="button" className="ui-btn ui-btn--sm" disabled={st.kind === 'busy'} aria-busy={st.kind === 'busy' || undefined} data-tk-export-btn onClick={() => void run()}>{t('teamTasks.export.btn')}</button>
        {st.kind === 'done' && <span className="tk-hint" role="status" data-tk-export-done>{t('teamTasks.export.done', { path: st.name })}</span>}
        {st.kind === 'canceled' && <span className="tk-hint" role="status">{t('teamTasks.export.canceled')}</span>}
        {st.kind === 'fail' && <span className="tk-field-err" role="alert" data-tk-export-fail>{t('teamTasks.export.fail', { why: st.why })}</span>}
      </div>
    </div>
  )
}
