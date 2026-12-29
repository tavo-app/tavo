// An engine's display name is not proof it can run a bot. Names come from the one shared source.
import {agentDisplayName} from '../../../../shared/agentDisplayName.ts'
export function botEngineName(id:string):string {
  return agentDisplayName(id)
}
