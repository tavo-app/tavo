// 右键「发布到团队…」的目标：所有我能发布的团队空间（viewer / 已关闭 / 已失效的不出现）。
import type { Space } from '../../../../../shared/spaces.ts'
import type { RoomStatus } from '../../../../../shared/roomStatus.ts'
import { spaceLabel } from '../../../../../shared/spaces.ts'
import { t } from '../../../i18n.ts'
import type { CanvasMenuItem } from '../../../ui/CanvasContextMenu'
import { canPublish, canPublishNow, perspectiveOf } from './cardsModel.ts'

export interface PublishTarget { spaceId: string; name: string; enabled: boolean }

export function publishableSpaces(spaces: Space[], st: RoomStatus | null): PublishTarget[] {
  const out: PublishTarget[] = []
  for (const s of spaces) {
    if (s.kind !== 'team') continue
    const p = perspectiveOf(s.id, st)
    if (!p || !canPublish(p)) continue
    out.push({ spaceId: s.id, name: spaceLabel(s, t('spaces.default')), enabled: canPublishNow(p) })
  }
  return out
}

export function publishMenuItem(spaces: Space[], st: RoomStatus | null, open: (spaceId: string) => void): CanvasMenuItem | null {
  const targets = publishableSpaces(spaces, st)
  if (targets.length === 0) return null
  const label = t('teamCards.menu.publish')
  const offline = t('teamCards.add.offline')
  if (targets.length === 1) {
    const x = targets[0]
    return { label, disabled: !x.enabled, ...(x.enabled ? {} : { hint: offline }), onClick: () => open(x.spaceId) }
  }
  return {
    label,
    sub: targets.map((x) => ({ label: x.name, disabled: !x.enabled, ...(x.enabled ? {} : { hint: offline }), onClick: () => open(x.spaceId) })),
    onClick: () => {}
  }
}
