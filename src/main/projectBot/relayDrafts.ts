// Host-owned metadata for the first builder -> inspector proposal. No native task bindings,
// approvals, dispatch fingerprints or runtime budgets are created or recovered by this store.
import { createHash, randomUUID } from 'node:crypto'
import type { BotConversationKey } from '../../shared/botConversation.ts'
import type { BotRelayDraftDetails, BotRelayProposal } from '../../shared/botRelayProposal.ts'
import { fail, optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'

const versionOk = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s)
function exact(x: unknown, keys: string[]): x is Record<string, unknown> {
  return (
    x !== null &&
    typeof x === 'object' &&
    !Array.isArray(x) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(x)) &&
    Object.keys(x).length === keys.length &&
    keys.every((k) => Object.hasOwn(x, k))
  )
}
const line = (s: unknown): s is string =>
  typeof s === 'string' && !!s.trim() && s.length <= 2048 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)
function details(x: unknown): BotRelayDraftDetails | null {
  if (!exact(x, ['scope', 'deliverable', 'acceptance', 'budgetUsd'])) return null
  const { scope, deliverable, acceptance, budgetUsd } = x
  if (!(budgetUsd === null || (typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd >= 0)))
    return null
  if (!line(scope) || !line(deliverable) || !line(acceptance)) return null
  return { scope, deliverable, acceptance, budgetUsd }
}
const filename = (k: BotConversationKey) => k.conversationId + '.relay-draft.json'
const describe = (revision: string, d: BotRelayDraftDetails, confirmed: boolean): BotRelayProposal => ({
  revision, builder: 'builder', inspector: 'inspector', waitFor: 'accepted-builder-delivery', details: d, confirmed
})
// Ordered scalars, not property iteration or a generic hash of renderer-provided JSON.
// This digest detects inconsistent metadata. It is not a signature or trusted human-consent proof.
const stamp = (k: BotConversationKey, p: BotRelayProposal) => createHash('sha256').update(JSON.stringify([
  'relay-review.v1', k.projectId, k.botId, k.conversationId, p.revision, p.builder, p.inspector,
  p.waitFor, p.details.scope, p.details.deliverable, p.details.acceptance, p.details.budgetUsd
])).digest('hex')
const encode = (k: BotConversationKey, p: BotRelayProposal) => JSON.stringify({
  v: 2, ...k, revision: p.revision, details: p.details, reviewed: p.confirmed ? stamp(k, p) : null
}) + '\n'
const storedKeys = ['v', 'projectId', 'botId', 'conversationId', 'revision', 'details']

// resolve is private to the conversation store; it authenticates the partition and validates
// the transcript and UUID before we derive a filename. No path or role is taken from a proposal.
export function createRelayDrafts(resolve: (k: BotConversationKey) => string, hasTurn:(k:BotConversationKey,id:string)=>boolean) {
  // Separate, bounded display pointers: never included in reviewed terms or worker context.
  const originFile=(k:BotConversationKey)=>k.conversationId+'.relay-origins.json'
  function origins(dir:string,k:BotConversationKey):[string,string][] {
    const bytes=optional(()=>readOwned(dir,originFile(k),32*1024))
    if(!bytes)return []
    let v;try{v=JSON.parse(bytes.toString('utf8'))}catch{return fail('damaged')}
    if(!exact(v,['v','projectId','botId','conversationId','entries'])||v.v!==1||v.projectId!==k.projectId||v.botId!==k.botId||v.conversationId!==k.conversationId||
      !Array.isArray(v.entries)||v.entries.length>256||!v.entries.every(p=>Array.isArray(p)&&p.length===2&&p.every(versionOk)))return fail('damaged')
    return v.entries as [string,string][]
  }
  function relayOrigins(k:BotConversationKey){return new Map(origins(resolve(k),k))}
  function relayOrigin(k:BotConversationKey,rev:string){return relayOrigins(k).get(rev)??null}
  function load(dir: string, k: BotConversationKey) {
    const bytes = optional(() => readOwned(dir, filename(k), 64 * 1024))
    if (!bytes) return null
    let data: unknown
    try {
      data = JSON.parse(bytes.toString('utf8'))
    } catch {
      return fail('damaged')
    }
    if (
      !((exact(data, storedKeys) && data.v === 1) ||
        (exact(data, [...storedKeys, 'reviewed']) && data.v === 2)) ||
      data.projectId !== k.projectId ||
      data.botId !== k.botId ||
      data.conversationId !== k.conversationId ||
      !versionOk(data.revision)
    )
      return fail('damaged')
    const d = details(data.details)
    if (!d) return fail('damaged')
    const proposal = describe(data.revision, d, data.v === 2 && data.reviewed !== null)
    if (proposal.confirmed && data.reviewed !== stamp(k, proposal)) return fail('damaged')
    return proposal
  }
  function readRelayDraft(k: BotConversationKey) {
    return load(resolve(k), k)
  }
  function saveRelayDraft(k: BotConversationKey, expected: string | null, raw: unknown, originRequestId?:string) {
    const dir = resolve(k),
      d = details(raw)
    if (!d || (expected !== null && !versionOk(expected))) return fail('invalid-input')
    if(originRequestId!==undefined && (!versionOk(originRequestId)||!hasTurn(k,originRequestId)))return fail('invalid-input')
    const old = load(dir, k)
    if ((old?.revision ?? null) !== expected) return fail('binding-conflict')
    if (old && JSON.stringify(old.details) === JSON.stringify(d)) return old
    // A revision identifies these proposed terms, never proof that a person approved them.
    const proposal = describe(randomUUID(), d, false), data = encode(k, proposal)
    if(originRequestId){
      const entries=origins(dir,k)
      const content=JSON.stringify({v:1,projectId:k.projectId,botId:k.botId,conversationId:k.conversationId,entries:[...entries.slice(-255),[proposal.revision,originRequestId]]})+'\n'
      if(entries.length)replaceOwned(dir,originFile(k),content);else publishNew(dir,originFile(k),content)
    }
    if (old) replaceOwned(dir, filename(k), data)
    else {
      try {
        publishNew(dir, filename(k), data)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return fail('binding-conflict')
        throw e
      }
    }
    return proposal
  }
  // One synchronous main-process transaction under the application's per-profile instance lock.
  // Never accept only an ID, a client digest or a boolean as confirmation of what was displayed.
  function confirmRelayDraft(k: BotConversationKey, seen: BotRelayProposal): BotRelayProposal {
    const dir = resolve(k)
    if (!exact(seen, ['revision', 'builder', 'inspector', 'waitFor', 'details', 'confirmed']) ||
      !versionOk(seen.revision) || typeof seen.confirmed !== 'boolean') return fail('invalid-input')
    const d = details(seen.details)
    if (!d) return fail('invalid-input')
    const current = load(dir, k)
    if (!current) return fail('not-found')
    if (seen.revision !== current.revision || seen.builder !== current.builder || seen.inspector !== current.inspector ||
      seen.waitFor !== current.waitFor || JSON.stringify(d) !== JSON.stringify(current.details)) return fail('binding-conflict')
    if (current.confirmed) return current
    const reviewed = { ...current, confirmed: true }
    replaceOwned(dir, filename(k), encode(k, reviewed))
    return reviewed
  }
  return { readRelayDraft, saveRelayDraft, confirmRelayDraft, relayOrigin, relayOrigins }
}
