
export type DblRole = 'host' | 'collab' | 'viewer'
export interface DblMenuInput {
  isTeamSpace: boolean
  /** 我在这个团队空间里的身份；null = 没有团队视角（快照没到 / 已被移出） */
  role: DblRole | null
  /** 房主在线（房主自己恒为 true） */
  online: boolean
  closed: boolean
  /** 至少有一位可派的人（不是自己、不是仅查看） */
  hasAssignees: boolean
}

export type DblCardKind = 'note' | 'project' | 'chat'
export type DblEntry =
  | { id: 'offline' | 'viewOnly'; kind: 'info'; labelKey: 'teamCards.add.offline' | 'teamCards.dbl.viewOnly' }
  | { id: DblCardKind; kind: 'card'; labelKey: `teamCards.add.${DblCardKind}`; disabled: boolean }
  | { id: 'assign'; kind: 'assign'; labelKey: 'teamTasks.section.assign'; disabled: boolean; hintKey?: 'teamCards.dbl.noAssignee' }
  | { id: 'sep'; kind: 'sep'; labelKey?: undefined }
  | { id: 'openProject'; kind: 'project'; labelKey: 'teamCards.dbl.openProject' }

const CARD_KINDS: readonly DblCardKind[] = ['note', 'project', 'chat']

export function dblclickMenuModel(i: DblMenuInput): DblEntry[] | null {
  if (!i.isTeamSpace || !i.role || i.closed) return null
  const tail: DblEntry[] = [{ id: 'sep', kind: 'sep' }, { id: 'openProject', kind: 'project', labelKey: 'teamCards.dbl.openProject' }]
  if (i.role === 'viewer') return [{ id: 'viewOnly', kind: 'info', labelKey: 'teamCards.dbl.viewOnly' }, ...tail]
  const off = !i.online
  const out: DblEntry[] = []
  if (off) out.push({ id: 'offline', kind: 'info', labelKey: 'teamCards.add.offline' })
  for (const k of CARD_KINDS) out.push({ id: k, kind: 'card', labelKey: `teamCards.add.${k}`, disabled: off })
  out.push({
    id: 'assign', kind: 'assign', labelKey: 'teamTasks.section.assign', disabled: off || !i.hasAssignees,
    // 离线的原因已在顶上一行，不再叠一个
    ...(!off && !i.hasAssignees ? { hintKey: 'teamCards.dbl.noAssignee' as const } : {})
  })
  return [...out, ...tail]
}
