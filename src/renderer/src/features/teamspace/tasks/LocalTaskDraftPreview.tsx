// 只读本次运行的本机未提交草稿；不恢复终态写权限，不复制到剪贴板或送进agent。
import { useId } from 'react'
import { useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
import { draftKey, getDraft, type ReasonKind } from './taskFormModel.ts'

type DraftKind = 'deliver' | ReasonKind
const REASONS = ['decline', 'abandon', 'reject', 'cancel'] as const
const LABELS = {
  decline: 'teamTasks.localDraft.decline', abandon: 'teamTasks.localDraft.abandon',
  reject: 'teamTasks.localDraft.reject', cancel: 'teamTasks.localDraft.cancel'
} as const
type Field = { kind: string; field: 'summary' | 'links' | 'reason' | 'branch' | 'commit'; label: 'teamTasks.localDraft.summary' | 'teamTasks.localDraft.links' | 'teamTasks.v3.branch' | 'teamTasks.v3.commit' | (typeof LABELS)[ReasonKind]; value: string }

export function LocalTaskDraftPreview({ spaceId, taskId, kind }: { spaceId: string; taskId: string; kind?: DraftKind }): JSX.Element | null {
  const t = useT()
  const id = useId()
  const fields: Field[] = []
  // 每次渲染精确读当前space/task同键，不缓存旧任务、不扫描草稿Map或回退到最近一次。
  if (!kind || kind === 'deliver') {
    const raw = getDraft<unknown>(draftKey(spaceId, `deliver:${taskId}`))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const d = raw as { summary?: unknown; links?: unknown; git?: { branch?: unknown; commit?: unknown } }
      if (typeof d.summary === 'string' && d.summary.trim()) fields.push({ kind: 'deliver', field: 'summary', label: 'teamTasks.localDraft.summary', value: d.summary })
      const links = Array.isArray(d.links) ? d.links.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : []
      for (const field of ['branch', 'commit'] as const) {
        const value = d.git?.[field]
        if (typeof value === 'string' && value.trim()) fields.push({ kind: 'deliver', field, label: `teamTasks.v3.${field}`, value })
      }
      if (links.length) fields.push({ kind: 'deliver', field: 'links', label: 'teamTasks.localDraft.links', value: links.join('\n') })
    }
  }
  for (const reason of REASONS) {
    if (kind && kind !== reason) continue
    const value = getDraft<unknown>(draftKey(spaceId, `reason:${taskId}:${reason}`))
    if (typeof value === 'string' && value.trim()) fields.push({ kind: `reason-${reason}`, field: 'reason', label: LABELS[reason], value })
  }
  if (!fields.length) return null
  return (
    <section className="ui-card ui-card--sub tk-form" data-tk-local-drafts aria-labelledby={`${id}:title`}>
      <h4 className="tk-h4" id={`${id}:title`}>{t('teamTasks.localDraft.title')}</h4>
      <Notice tone="muted" role="note" id={`${id}:hint`}>{t('teamTasks.localDraft.hint')}</Notice>
      {fields.map((field, i) => <div key={`${field.kind}:${field.field}`}>
        <label className="tk-fl" htmlFor={`${id}:${i}`}>{t(field.label)}</label>
        <textarea className="ui-input tk-ta" id={`${id}:${i}`} rows={3} readOnly value={field.value}
          aria-label={t(field.label)} aria-describedby={`${id}:hint`} data-tk-local-draft={field.kind} data-tk-local-field={field.field} />
      </div>)}
    </section>
  )
}
