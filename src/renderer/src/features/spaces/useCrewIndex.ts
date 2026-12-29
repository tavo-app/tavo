// 成员归在哪个 Bot 名下（crewFold.ts）。胶囊常驻挂着，不能跟着每次会话快照重画：这里只在归属 / 谁在等 / 几个在干活变了才换。
import { useMemo, useSyncExternalStore } from 'react'
import { getTeamBriefs, subscribeTeamBriefs } from '../team/useTeamBriefs'
import { crewIndexOf, type CrewIndex } from './crewFold.ts'

let from: ReturnType<typeof getTeamBriefs> = null
let key = '{}'
const crewKey = (): string => {
  const now = getTeamBriefs()
  if (now !== from) { from = now; key = JSON.stringify(crewIndexOf(now)) }
  return key
}

export function useCrewIndex(): CrewIndex {
  const k = useSyncExternalStore(subscribeTeamBriefs, crewKey)
  const index = useMemo(() => JSON.parse(k) as CrewIndex, [k])
  return index
}
