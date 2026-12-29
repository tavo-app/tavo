import type { ExecAct } from '../../../../shared/execAction.ts'
import { ClockIcon, MessageIcon, PlanIcon, UsersIcon } from '../../ui/Icons'
import { SemanticIcon, type SemanticIconKind } from '../../ui/SemanticIcons'

const KIND: Partial<Record<ExecAct, SemanticIconKind>> = {
  read: 'read', search: 'search', web: 'search', image: 'image', edit: 'edit', write: 'edit', create: 'edit', delete: 'edit',
  run: 'terminal', test: 'terminal', check: 'terminal', build: 'terminal', install: 'terminal',
  git: 'branch', commit: 'branch', push: 'branch', skill: 'skill', compact: 'compact', mcp: 'integration'
}
const LINE: Partial<Record<ExecAct, typeof ClockIcon>> = { ask: MessageIcon, message: MessageIcon, wait: ClockIcon, plan: PlanIcon, agent: UsersIcon, assign: UsersIcon }
/** 一步动作的图标：颜色跟着所在那行字走（弱化），明细行与时间线共用 */
export function ExecActIcon({ act, size = 14 }: { act: ExecAct; size?: number }): JSX.Element {
  const Line = LINE[act]
  return <span className="ac-act" aria-hidden="true">{Line ? <Line size={size} /> : <SemanticIcon kind={KIND[act] ?? 'generic'} size={size} />}</span>
}
