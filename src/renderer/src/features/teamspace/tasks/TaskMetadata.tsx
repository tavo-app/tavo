// Manual opt-in only. No local project/git discovery, links or command construction.
import { useId } from 'react'
import type { TaskDeliveryGit, TaskProject } from '../../../../../shared/roomTasks.ts'
import { useT } from '../../../i18n.ts'
import { Notice } from '../../../ui/Notice'
type ProjectInput = Omit<TaskProject, 'name'> & { name?: string }
export function MetadataFields({ kind, value, supported, onChange }: {
  kind: 'project' | 'git'; value?: ProjectInput | TaskDeliveryGit; supported: boolean; onChange: (v: ProjectInput | TaskDeliveryGit | undefined) => void
}): JSX.Element | null {
  const t = useT(), id = useId()
  if (!supported && !value) return null
  const fields = kind === 'project' ? ['name', 'remote', 'branch', 'cardId'] as const : ['branch', 'commit'] as const
  return <div className="tk-metadata" data-tk-metadata={kind}>
    <label className="tk-ask"><input type="checkbox" data-tk-meta-opt={kind} checked={!!value} onChange={e => onChange(e.target.checked ? kind === 'project' ? { kind: 'git', remote: '' } : {} : undefined)} />{t(kind === 'project' ? 'teamTasks.v3.projectOpt' : 'teamTasks.v3.gitOpt')}</label>
    {value && <>
      <Notice tone="muted" role="note">{t(kind === 'project' ? 'teamTasks.v3.projectPrivacy' : 'teamTasks.v3.gitPublic')}</Notice>
      {!supported && <Notice tone="warn" data-tk-v3-unsupported>{t('teamTasks.v3.unsupported')}</Notice>}
      {fields.map(field => <label key={field} className="tk-meta-field" htmlFor={`${id}:${field}`}>
        <span>{t(`teamTasks.v3.${field}`)}</span>
        <input id={`${id}:${field}`} className="ui-input tk-mono" data-tk-meta-field={field} readOnly={!supported} value={(value as Record<string, string>)[field] ?? ''} onChange={e => onChange({ ...value, [field]: e.target.value })} />
      </label>)}
    </>}
  </div>
}
export function MetadataView({ project, git }: { project?: TaskProject; git?: TaskDeliveryGit }): JSX.Element | null {
  const t = useT(), id = useId()
  const value = project ?? git
  if (!value) return null
  const fields = project ? ['name', 'remote', 'branch', 'cardId'] as const : ['branch', 'commit'] as const
  return <section className="tk-metadata" data-tk-metadata-view={project ? 'project' : 'git'}>
    <p className="tk-hint">{t(project ? 'teamTasks.v3.projectPrivacy' : 'teamTasks.v3.gitPublic')} {t('teamTasks.v3.copyPlain')}</p>
    {fields.map(field => { const text = (value as Record<string, string>)[field]; return text ? <label key={field} className="tk-meta-field" htmlFor={`${id}:${field}`}><span>{t(`teamTasks.v3.${field}`)}</span><textarea id={`${id}:${field}`} rows={1} className="ui-input tk-ta tk-mono" readOnly value={text} data-tk-meta-value={field} /></label> : null })}
  </section>
}
