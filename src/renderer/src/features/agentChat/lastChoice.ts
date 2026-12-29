import type { LastModelChoice } from '../../../../shared/lastModelChoice.ts'
import type { StartupChoice } from './startupParams'

export function startupChoiceFor(cli: string, local: LastModelChoice, remembered: LastModelChoice | undefined, fresh: boolean, own?: string | null): StartupChoice | undefined {
  if (local[cli]) return local[cli]
  if (own) return { model: own, effort: remembered?.[cli]?.model === own ? remembered[cli].effort : '' }
  const last = fresh ? remembered?.[cli] : undefined
  return last?.model || last?.effort ? last : undefined
}
