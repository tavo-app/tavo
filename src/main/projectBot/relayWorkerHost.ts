// Main-process preflight only. Caller reads roles from the native role store and reads the
// reviewed proposal from its own scoped store; neither a quote nor a revision authorizes work.
import type { AgentRole } from '../../shared/types.ts'
import type { BotRelayProposal } from '../../shared/botRelayProposal.ts'
import { batchEstimateUsd } from '../../shared/teamMemberEstimate.ts'
import { teamPlacementOf } from '../../shared/teamPlacement.ts'

const participants = [{ roleId: 'builder' }, { roleId: 'inspector' }] as const

/** Only the existing managed team path can send a worker through the real runtime gates. It
 * currently requires a live parent chat with the same webContents and incarnation. Bot text
 * conversations have no such identity; a neighbouring chat, a roster or a persisted receipt
 * cannot act in its place. Do not add an option to bypass this refusal. A future Bot-owned
 * parent must recheck account, approved budget, current role/sandbox and session identity at
 * actual launch; a successful readiness check would still not itself grant that launch. */
export function projectBotWorkerAvailability(): { available: false; reason: 'native-bot-worker-unavailable' } {
  return { available: false, reason: 'native-bot-worker-unavailable' }
}

/** Same estimates and *intended* placement as the existing confirmation sheet. This does not
 * read accounts, reserve capacity, create worktrees, or promise a particular effective sandbox. */
export function projectBotWorkerQuote(roles: readonly AgentRole[]) {
  const unique = (id: string) => {
    const current = roles.filter(r => r.id === id)
    return current.length === 1 && !current[0].plugin ? current[0] : undefined
  }
  const builder = unique('builder'), inspector = unique('inspector')
  if (!builder || !inspector) return null
  const estimate = batchEstimateUsd(roles, participants)
  if (!Number.isFinite(estimate.total) || estimate.total < 0) return null
  return { ...estimate, placement: { builder: teamPlacementOf({}, builder), inspector: teamPlacementOf({}, inspector) } }
}

// The orchestrator's 'ready' case is meaningful for a genuinely admitted runtime or an injected
// test double. This production implementation has no ready path.
export type ProjectBotWorkerReadiness = 'ready' | 'native-bot-worker-unavailable' | 'budget-unknown' | 'budget-insufficient' | 'roles-unavailable'
export function projectBotWorkerReadiness(proposal: BotRelayProposal, roles: readonly AgentRole[]): ProjectBotWorkerReadiness {
  if (proposal.builder !== 'builder' || proposal.inspector !== 'inspector') return 'roles-unavailable'
  const quote = projectBotWorkerQuote(roles)
  if (!quote) return 'roles-unavailable'
  const cap = proposal.details.budgetUsd
  if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) return 'budget-unknown'
  if (cap < quote.total) return 'budget-insufficient'
  return projectBotWorkerAvailability().reason
}
