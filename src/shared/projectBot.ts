import type {BotAvatarPreset} from './botAvatar.ts'
// Metadata only. No permissions, launch handles, direct file paths or model usage in this API.
export type BotErrorCode =
  | 'plan-invalid'
  | 'text-role-policy'
  | 'text-scope-billing' | 'text-scope-roles' | 'text-scope-budget'
  | 'text-worker-unsupported'
  | 'text-offer-expired'
  | 'engine-login'
  | 'engine-unavailable'
  | 'engine-changed'
  | 'context-limit'
  | 'invalid-input'
  | 'invalid-model'
  | 'invalid-avatar'
  | 'engine-unknown'
  | 'project-not-found'
  | 'not-found'
  | 'unsafe-store'
  | 'damaged'
  | 'batch-unsettled'
  | 'storage-failed'
  | 'binding-conflict'
  /** 没能给这段对话从主线拉出自己的工作树（main/projectBot/botWorkspace.ts），这一句没发 */
  | 'workspace-failed'
  /** 这段对话的改动已合回主线、工作树删了：接着做请开新对话 */
  | 'workspace-merged'
  /** 它正在处理成员交上来的活，这一条没发出去 */
  | 'bot-busy'
export type BotReply<T> = { ok: true; value: T } | { ok: false; code: BotErrorCode }
export interface BotDraft {
  projectId: string
  name: string
  mission: string
  coordinatorCliId: string
  projectBrief?: string
  avatarPreset?: BotAvatarPreset
  avatarPng?: Uint8Array
}
export interface BotKey {
  projectId: string
  botId: string
}
export const MAX_BOT_PROJECT_BRIEF = 1200
export const MAX_BOT_NAME = 64
export const MAX_BOT_MISSION = 600
export interface BotIdentityEdit extends BotKey {
  expectedRevision: string
  name: string
  mission: string
  avatarPreset?: BotAvatarPreset
  avatarPng?: Uint8Array
}
export interface BotProjectBriefEdit extends BotKey {
  expectedBrief: string
  projectBrief: string
}
export interface BotRunKey extends BotKey {
  runId: string
}
export interface BotIdentity {
  id: string
  name: string
  mission: string
  coordinatorCliId: string
  hasAvatar: boolean
  createdAt: number
  /** Opaque edit token; never supplies project, worker or account authority. */
  revision: string
  /** Stable across text edits; no file paths are exposed. */
  avatarPreset?: BotAvatarPreset
  avatarVersion: string | null
}
export interface BotOrder {
  id: string
  botId: string
  projectId: string
  title: string
  createdAt: number
}
export interface BotBindingReceipt {
  parentId: string
  members: { batchId: string; taskId: string }[]
}
export interface BotOrderView extends BotOrder {
  evidence: 'unbound' | 'requires-recheck'
  binding?: BotBindingReceipt
}
export interface ProjectBotView {
  identity: BotIdentity
  project: { id: string; name: string }
  projectBrief: string
  runs: BotOrder[]
}
