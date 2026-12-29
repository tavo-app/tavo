// Display-only origin for user-started native text batches. It is never consulted by
// the original CLI launch/accept hooks and cannot serve as an execution or billing grant.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readBatchHistoryFacts, readBatchTranscriptFacts, type Manifest } from '../../../resources/agent-hooks/native-subscription-batch.mjs'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayDraftDetails } from '../../shared/botRelayProposal.ts'
import type { BotSubscriptionHistory } from '../../shared/botHistory.ts'
import { directory, fail, optional, publishNew, readOwned } from './ownedFiles.ts'

type StampInputs = { projectStamp:string; rolesStamp:string }
export type LegacySubscriptionIdentity = (projectId: string) => StampInputs | null | Promise<StampInputs|null>

// Legacy records without an origin are the only ones that may need a project stat. Keep one
// in-flight lookup per ID (and two across the app). A stuck mount cannot block UI, spawn a
// probe per click or spend the whole threadpool. New records remain independently readable.
export function boundedLegacyIdentity(read:LegacySubscriptionIdentity, limitMs=800):LegacySubscriptionIdentity {
  const active = new Map<string,Promise<StampInputs|null>>()
  return id=>{
    const checking=active.get(id)
    if(checking)return checking
    if(active.size>=2)return null
    const raw=Promise.resolve().then(()=>read(id)).catch(()=>null)
    const quick=new Promise<StampInputs|null>(resolve=>{
      const timer=setTimeout(()=>resolve(null),limitMs)
      void raw.then(value=>{clearTimeout(timer);active.delete(id);resolve(value)})
    })
    active.set(id,quick)
    return quick
  }
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const originFile = 'history-origin.json'

export function nativeSubscriptionStamp(k: BotConversationKey, revision: string, projectStamp: string,
  rolesStamp: string | null, terms: BotRelayDraftDetails): string {
  return digest([k.projectId,k.botId,k.conversationId,revision,projectStamp,rolesStamp,terms])
}
export const nativeContractStamp=(stamp:string,rule?:string)=>rule===undefined?stamp:digest(['task-handoff/v2',stamp,rule])
const origin = (k: BotConversationKey,m: Manifest) => ({
  v:1, projectId:k.projectId, botId:k.botId, conversationId:k.conversationId, revision:m.revision, manifestDigest:digest(m)
})
export function publishSubscriptionHistoryOrigin(dir: string, k: BotConversationKey, m: Manifest): void {
  publishNew(dir, originFile, JSON.stringify(origin(k,m))+'\n')
}

export async function readSubscriptionHistory(dir: string, k: BotConversationKey, revision: string, legacy: () => ReturnType<LegacySubscriptionIdentity>): Promise<BotSubscriptionHistory> {
  const batchDir = directory(dir, k.conversationId+'.'+revision+'.subscription')
  const { m, phase, acceptedTextSha256 } = readBatchHistoryFacts(batchDir)
  await verifyOrigin(batchDir,k,revision,m,legacy)
  return { kind:'subscription', state:'recorded', phase, ...(acceptedTextSha256 ? { acceptedTextSha256 } : {}) }
}
export async function readSubscriptionReceipt(dir:string,k:BotConversationKey,revision:string,legacy:()=>ReturnType<LegacySubscriptionIdentity>){
  const batchDir=directory(dir,k.conversationId+'.'+revision+'.subscription'),{m,batch}=readBatchTranscriptFacts(batchDir)
  await verifyOrigin(batchDir,k,revision,m,legacy)
  return batch
}
async function verifyOrigin(batchDir:string,k:BotConversationKey,revision:string,m:Manifest,legacy:()=>ReturnType<LegacySubscriptionIdentity>){
  if (m.revision !== revision) return fail('damaged')
  const anchor = optional(() => readOwned(batchDir,originFile,2048))
  if (anchor) {
    if (!isDeepStrictEqual(JSON.parse(anchor.toString('utf8')), origin(k,m))) return fail('damaged')
  } else {
    // A v1/v2 folder by itself has no owner fields. Verify against the existing binding
    // fingerprint, not the current editable proposal. If old role/project proof is gone
    // show only an unavailable archive entry, never claim an outcome from the directory name.
    const ids = await legacy()
    const terms = { scope:m.scope, deliverable:m.deliverable, acceptance:m.acceptance, budgetUsd:null }
    if (!ids || m.stamp !== nativeContractStamp(nativeSubscriptionStamp(k,revision,ids.projectStamp,ids.rolesStamp,terms),m.handoffContract))
      return fail('binding-conflict')
  }
}
