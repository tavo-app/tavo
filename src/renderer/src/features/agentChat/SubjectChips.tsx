// 一步 / 一段用到的技能、插件、角色、agent 画成芯片。底子是共享的 .ui-chip；图标各用现成的那一份：
// 插件 PluginLogo、角色 RoleFace、agent CliBrandIcon、技能 SemanticIcon。静态的：外面那一行自己就是按钮。
import type { ExecSubject, SubjectKind } from '../../../../shared/execSubject.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import type { PluginInfo } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { roleText } from '../../roleText'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { UsersIcon } from '../../ui/Icons'
import { RoleFaceFrame } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { PluginLogo } from '../canvas/pluginLogos'
import { isPluginRoleId } from '../team/pluginRoles'
import { useRoleCardOf } from '../team/useRoleCardOf'

const KIND: Record<SubjectKind, I18nKey> = { skill: 'chat.who.skill', plugin: 'chat.who.plugin', role: 'chat.who.role', agent: 'chat.who.agent' }

export function SubjectChips({ items, plugins, max = 4 }: { items: readonly ExecSubject[]; plugins?: readonly Partial<PluginInfo>[]; max?: number }): JSX.Element | null {
  const tr = useT()
  if (!items.length) return null
  const rest = items.slice(max)
  return (
    <span className="ac-subjects">
      {items.slice(0, max).map((s) => (s.kind === 'role' ? <Role key={'role ' + s.name} s={s} /> : <One key={`${s.kind} ${s.name}`} s={s} plugins={plugins} />))}
      {rest.length > 0 && <span className="ui-chip ac-subject" data-tip={rest.map((s) => `${tr(KIND[s.kind])} · ${nameOf(s)}`).join('\n')}>+{rest.length}</span>}
    </span>
  )
}

const nameOf = (s: ExecSubject): string => (s.kind === 'agent' && s.id ? agentDisplayName(s.id) : s.name)

function One({ s, plugins }: { s: ExecSubject; plugins?: readonly Partial<PluginInfo>[] }): JSX.Element {
  const p = s.kind === 'plugin' ? plugins?.find((x) => x.id === s.id) : undefined
  return <Chip kind={s.kind} name={nameOf(s)}
    icon={s.kind === 'plugin' ? <PluginLogo name={p?.name ?? s.name} iconDataUrl={p?.iconDataUrl} brandColor={p?.brandColor} eas={p?.cli === 'eas'} size={12} radius={3} />
      : s.kind === 'skill' ? <SemanticIcon kind="skill" size={12} /> : s.id ? <CliBrandIcon cliId={s.id} size={12} /> : <UsersIcon size={12} />} />
}

function Role({ s }: { s: ExecSubject }): JSX.Element {
  const card = useRoleCardOf(isPluginRoleId(s.id))(s.id)
  return <Chip kind="role" name={(card && roleText(card, 'name')) || s.name} icon={card ? <RoleFaceFrame {...roleFaceOf(card)} size={12} /> : <UsersIcon size={12} />} />
}

function Chip({ kind, name, icon }: { kind: SubjectKind; name: string; icon: JSX.Element }): JSX.Element {
  const tr = useT()
  return <span className="ui-chip ac-subject" data-kind={kind} data-tip={`${tr(KIND[kind])} · ${name}`}>{icon}<span className="ac-subject-t">{name}</span></span>
}
