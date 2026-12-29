import { useT } from '../../i18n.ts'
import { ROLE_LABEL_KEY } from './teamPopoverModel.ts'
import type { MemberRole } from './teamViewModel.ts'

export function RoleChip({ role, className }: { role: MemberRole; className?: string }): JSX.Element {
  const t = useT()
  return <span className={`ui-chip ts-role-chip${className ? ` ${className}` : ''}`} data-team-role={role}>{t(ROLE_LABEL_KEY[role])}</span>
}

export function YouChip(): JSX.Element {
  const t = useT()
  return <span className="ui-chip ts-you-chip" data-team-you>{t('teamspace.you')}</span>
}
