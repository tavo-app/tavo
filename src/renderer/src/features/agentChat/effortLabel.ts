import type { T } from '../../../../shared/i18n/index.ts'
import { knownEffort } from './effortPosition.ts'

/** Keep the chip, slider and assist menu on the same names; vendor labels are often descriptions. */
export function effortLabel(t: T, id: string, levels: readonly { id: string; label: string }[]): string {
  const known = knownEffort(id)
  return known ? t(`chat.effort.level.${known}`) : levels.find(l => l.id === id)?.label || id
}
