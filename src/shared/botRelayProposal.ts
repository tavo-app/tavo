// Acknowledging a proposal is review metadata. Neither the view nor its revision is a capability.
export type BotRelayDraftDetails = {
  scope: string
  deliverable: string
  acceptance: string
  budgetUsd: number | null
}
export type BotRelayProposal = {
  revision: string
  builder: 'builder'
  inspector: 'inspector'
  waitFor: 'accepted-builder-delivery'
  details: BotRelayDraftDetails
  confirmed: boolean
}

// Display projection only. A readiness value, revision or persisted run is never permission.
export type BotRelayReadiness = 'ready' | 'unconfirmed' | 'budget-unknown' | 'budget-insufficient' | 'roles-unavailable' | 'native-bot-worker-unavailable'
export type BotRelayPhase = 'building' | 'waiting-review' | 'testing' | 'completed' | 'cancelled' | 'interrupted' | 'failed' | 'declined'
export type BotRelayCodeScope = {baseCommit:string; files:string[]}
export type BotRelayCodeReceipt = {deliveryId:string; files:{name:string; sha256:string}[]}
/** Display only: a free CLI status check cannot confer identity, spending or code authority. */
export type BotRelayClaudePreflight={
  revision:string; dispatch:'blocked'; account:'identified'|'signed-out'|'unknown'|'changed'
  service:'reported-first-party'|'overridden'|'unknown'; billing:'unverified'
  builder:'unverified'|'role-mismatch'; inspector:'unverified'|'role-mismatch'
}
export interface BotRelayExecutionView {
  /** Only present for a confirmed, unstarted proposal on hosts offering an explicit Claude diagnostic. */
  claudePreflightAvailable?:true
  claudeFileAvailable?:true
  /** Candidates before start; the run below shows only the scope actually granted. */
  codeScope?: BotRelayCodeScope
  revision: string | null
  readiness: BotRelayReadiness
  run: null | {runId:string; revision:string; phase:BotRelayPhase; canCancel:boolean; work?:import('./botTaskWork.ts').BotWorkView; lastDelivery?:string; resultText?:string; declineReason?:string; codeScope?:BotRelayCodeScope; sealedCode?:BotRelayCodeReceipt; verifiedCode?:BotRelayCodeReceipt}
}

/** Saved settings are review metadata, never a worker grant. Proof and filesystem identity stay in main. */
export interface BotRelayBindingView {
  revision:string
  profiles:{id:string;label:string;supported:boolean}[]
  rolesCompatible:boolean
  saved:null|{id:string;accountId:string;state:'unchecked'|'stale'}
}
export type BotRelayBindingResult={view:BotRelayBindingView;result:'saved'|'verified'|'unavailable'|'changed'}

// A native, user-started subscription batch is separate from a hosted execution / billing grant.
export type NativeBatchPhase='prepared'|'opened'|'claim-builder'|'building'|'review'|'accepted'|'claim-inspector'|'inspecting'|'completed'|'returned'|'invalid'|'interrupted'|'cancelled'
export type NativeBatchSnapshot={phase:NativeBatchPhase;handoffContract?:string;handoffCheck?:import('../../resources/agent-hooks/native-handoff-contract.mjs').HandoffCheck;delivery?:string;digest?:string;result?:string;formatCheck?:{rule:'one-line';nonemptyLines:number;pass:boolean}}
export type NativeBatchView={revision:string;available:boolean;reason?:'platform'|'engine'|'terms'|'roles';batch:NativeBatchSnapshot|null;command?:string}
export type NativeBatchAction='view'|'prepare'|'accept'|'reject'|'cancel'
