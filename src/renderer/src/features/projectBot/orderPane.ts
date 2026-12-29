import type { BotRunKey } from '../../../../shared/projectBot.ts'
import type { BotConversationKey } from '../../../../shared/botConversation.ts'
import {PLAN_ROLES,planUuid,type PlanRole} from '../../../../shared/botCoordinatorPlan.ts'
export type BotConversationPane = BotConversationKey & { kind: 'botConversation'; draft?: true }
export type BotMemberPane = BotConversationKey & {kind:'botMember';source:string;rev:string;run:string;role:PlanRole}
export type ProjectBotPane = BotOrderPane | BotConversationPane | BotMemberPane
export type BotOrderPane = BotRunKey & { kind: 'botOrder' }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function orderPane(input: unknown): BotOrderPane | null {
  if (!input || typeof input !== 'object') return null
  const { projectId, botId, runId } = input as Partial<BotRunKey>
  if (
    typeof projectId !== 'string' ||
    !/^[\w-]{1,80}$/.test(projectId) ||
    typeof botId !== 'string' ||
    !uuid.test(botId) ||
    typeof runId !== 'string' ||
    !uuid.test(runId)
  )
    return null
  return { kind: 'botOrder', projectId, botId, runId }
}
/** Draft is deliberately supplied by the active UI, not accepted as a resume privilege. */
export function conversationPane(input: unknown, draft = false): BotConversationPane | null {
  if (!input || typeof input !== 'object') return null
  const { projectId, botId, conversationId } = input as Partial<BotConversationKey>
  if (
    typeof projectId !== 'string' ||
    !/^[\w-]{1,80}$/.test(projectId) ||
    typeof botId !== 'string' ||
    !uuid.test(botId) ||
    typeof conversationId !== 'string' ||
    !uuid.test(conversationId)
  )
    return null
  return { kind: 'botConversation', projectId, botId, conversationId, ...(draft && { draft: true as const }) }
}
export function memberPane(input:unknown):BotMemberPane|null {
  const base=conversationPane(input)
  if(!base)return null
  const {source,rev,run,role}=input as Partial<BotMemberPane>
  if(!planUuid(source)||!planUuid(rev)||!planUuid(run)||!role||!PLAN_ROLES.includes(role))return null
  const {projectId,botId,conversationId}=base
  return {kind:'botMember',projectId,botId,conversationId,source,rev,run,role}
}
export function isBotPane(p: { kind: string } | undefined): p is ProjectBotPane {
  return p?.kind === 'botOrder' || p?.kind === 'botConversation' || p?.kind === 'botMember'
}
export function sameBotPane(a: ProjectBotPane, b: ProjectBotPane): boolean {
  return (
    a.projectId === b.projectId &&
    a.botId === b.botId &&
    (a.kind === 'botOrder'
      ? b.kind === a.kind && a.runId === b.runId
      : a.kind==='botMember' ? b.kind===a.kind&&a.conversationId===b.conversationId&&a.source===b.source&&a.rev===b.rev&&a.run===b.run&&a.role===b.role
      : b.kind === a.kind && a.conversationId === b.conversationId)
  )
}
export function botBookmark<T extends { pane?: unknown; leafId?: string; component?: unknown }>(node: T) {
  const raw = node.pane as { kind?: string; draft?: unknown } | undefined
  const pane =
    raw?.kind === 'botConversation'
      ? raw.draft === undefined && conversationPane(raw)
      : raw?.kind === 'botOrder'
        ? orderPane(raw)
        : raw?.kind==='botMember' ? memberPane(raw) : null
  if (!pane || node.component) return null
  const result = { ...node, pane }
  delete result.leafId
  return result
}
export const orderInHost = (
  key: { projectId: string },
  tabProject: string | null | undefined,
  frameProject?: string | null
) => key.projectId === tabProject && (frameProject === undefined || key.projectId === frameProject)
export const sameOrder = (a: BotRunKey, b: BotRunKey) =>
  a.projectId === b.projectId && a.botId === b.botId && a.runId === b.runId
