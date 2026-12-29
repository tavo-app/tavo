import {botTextTransport} from './botTextTransport.ts'
import { ompProviderFromSelector } from './ompProvider.ts'
import type { BotKey } from './projectBot.ts'
import type { ChatModelOption, ModelCatalogState } from './agentChat.ts'
/** User's requested settings, not a claim about a provider-reported effective model. */
export interface BotConversationParams {
  model?: string
  effort?: string
}
export interface BotModelCatalog {
  /** Optional host-resolved rolling aliases; any chosen ID still must occur in models. */
  templateModels?: Record<string,string>
  models: ChatModelOption[]
  /** Connected providers whose login the host cannot pin to one account. Display only: the host refuses them. */
  unverified?: ChatModelOption[]
  effortLevels?: { id: string; label: string }[]
  defaultModel?: string
  modelCatalog?: ModelCatalogState
}
/** One plan goes to one login, so its workers may only choose among the models of the plan's own provider. */
export function sameProviderModels(catalog: BotModelCatalog, model: string): BotModelCatalog {
  const provider = ompProviderFromSelector(model)
  return provider ? { ...catalog, models: catalog.models.filter((m) => ompProviderFromSelector(m.id) === provider) } : catalog
}
export interface BotConversationKey extends BotKey {
  conversationId: string
}
/** 一段 Bot 对话在状态栏、灵动岛、手机上的编号：那几处都不按会话号认 Bot（会话会没，这个不变） */
export const botTaskId = (k: BotConversationKey): string => 'bot-chat:' + [k.projectId, k.botId, k.conversationId].map(encodeURIComponent).join('/')
/** 反过来认。形状不对一律 null；三段是不是真的，由读 Bot 存档那一侧核对 */
export function parseBotTaskId(id: unknown): BotConversationKey | null {
  if (typeof id !== 'string' || id.length > 400 || !id.startsWith('bot-chat:')) return null
  try {
    const parts = id.slice(9).split('/').map(decodeURIComponent)
    if (parts.length !== 3 || parts.some((x) => !x)) return null
    const k = { projectId: parts[0], botId: parts[1], conversationId: parts[2] }
    return botTaskId(k) === id ? k : null
  } catch { return null }
}
export interface BotConversationSummary extends BotConversationKey {
  title: string
  updatedAt: number
}
export interface BotConversationUsage {
  /** CLI input counter as reported (Claude: uncached input; cache fields are separate). */
  inputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens?: number
  /** CLI-reported USD-equivalent, not a subscription charge or invoice. */
  costUsd?: number
  /** For implicit configured selectors (e.g. ET-harness); never infer an effective model from argv. */
  requestedModel?: string
  /** Model IDs in the CLI receipt. Totals across multiple models are not per-model allocations. */
  effectiveModels?: string[]
  /** Count of observed CLI retry notifications, not a count of billable/provider attempts. */
  retryEvents?: number
}
export interface BotConversationTurn {
  /** Separate local role handoff, not a coordinator reply and never ordinary chat context. */
  work?: import('./botTextWork.ts').TextWork
  proposal?: import('./botCoordinatorPlan.ts').PlanRecord
  requestId: string
  /** Historical turns before accounting v2 have no engine or user-retry attribution. */
  engine?: string
  /** Set only on an explicit resubmission of a failed/stopped turn, not an IPC replay. */
  retryOf?: string
  params?: BotConversationParams
  text: string
  createdAt: number
  status: 'pending' | 'answered' | 'failed' | 'stopped'
  reply?: string
  error?: string
  usage?: BotConversationUsage
}
export interface BotConversation extends BotConversationSummary {
  /** Explicit local workspace: contains no ordinary chat or model turns. */
  purpose?: 'file-handoff'
  turns: BotConversationTurn[]
}
export type BotConversationReady = 'ready' | 'login' | 'unavailable'
export const supportsBotChat = (cli: string): boolean => botTextTransport(cli) !== undefined

/** Renderer-only progress; a new observer restores a host snapshot instead of replaying a send. */
export type BotChatProgress = BotConversationKey & {requestId:string} & (
  {kind:'begin'; conversation:BotConversation} | {kind:'text';offset:number;text:string}
)
