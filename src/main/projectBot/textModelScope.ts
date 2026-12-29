import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { ChatModelOption } from '../../shared/agentChat.ts'
import type { BotConversationParams, BotModelCatalog } from '../../shared/botConversation.ts'
import { ompProviderFromSelector } from '../../shared/ompProvider.ts'
import { fail } from './ownedFiles.ts'

import {botTextTransport,type BotTextEngine} from '../../shared/botTextTransport.ts'

const hash = (values: string[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const claudeEfforts = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const ompEfforts = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'auto'])
const safeId = (x: unknown): x is string =>
  typeof x === 'string' && x.length <= 200 && /^[a-z\d][a-z\d./_:@+\-[\]]*$/i.test(x)

/** A declared option is not a destination grant. Offer every connected provider whose login can be
 * pinned (`verified`); the rest are listed apart so the menu can say why they cannot be used here.
 * Only documented CLI flags and levels reported by the particular model may be selected. */
export function botCatalog(
  cli: BotTextEngine,
  rows: ChatModelOption[],
  verified?: ReadonlySet<string>,
  defaultModel?: string
): BotModelCatalog {
  const oneAccount = botTextTransport(cli) === 'messages-oneshot',
    levels = oneAccount ? claudeEfforts : ompEfforts
  const option = (m: ChatModelOption): ChatModelOption => {
    const supported = m.effortLevels?.filter((e) => levels.has(e.id))
    return { id: m.id, label: m.label, ...(supported?.length ? { effortLevels: supported } : {}) }
  }
  const known = rows.filter((m) => safeId(m.id) && (oneAccount || !!ompProviderFromSelector(m.id))),
    usable = (m: ChatModelOption) => oneAccount || !!verified?.has(ompProviderFromSelector(m.id)!)
  const models = known.filter(usable).map(option),
    unverified = known.filter((m) => !usable(m)).map(option)
  return {
    models,
    ...(models.some((m) => m.id === defaultModel) ? { defaultModel } : {}),
    ...(unverified.length ? { unverified } : {})
  }
}
export function assertPick(catalog: BotModelCatalog, params: BotConversationParams): void {
  const model = catalog.models.find((m) => m.id === (params.model || catalog.defaultModel))
  if ((params.model && !model) || (params.effort && !model?.effortLevels?.some((e) => e.id === params.effort)))
    fail('invalid-model')
}
interface Login {
  provider: string
  id: number
  type: 'oauth' | 'api_key'
  identity: string
  /** Seconds; the broker rewrites it on every in-place change of this one row. */
  updatedAt: number
}
/** Opens the broker's own DB read-only. `place` ties a mark to this physical file. */
function inBroker<T>(file: string, read: (db: DatabaseSync, place: string[]) => T): T | null {
  let db: DatabaseSync | undefined
  try {
    const st = lstatSync(file, { bigint: true })
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1n) return null
    db = new DatabaseSync(file, { readOnly: true })
    // omp locks the file for a few ms when its last connection closes. Not waiting would read as another account.
    db.exec('PRAGMA busy_timeout = 250')
    return read(db, ['local-broker', file, String(st.dev), String(st.ino), String(st.birthtimeNs)])
  } catch {
    return null
  } finally {
    db?.close()
  }
}
/** One active credential only. Do not SELECT data (secrets), use external credentials, or infer
 * identity from the configured default model/login timestamp. Broker assigns a new monotonically
 * increasing row id to a different API key; OAuth additionally reports an account identity that
 * remains stable across access-token refresh. */
function soleLogin(db: DatabaseSync, provider: string): Login | null {
  const rows = db
    .prepare(
      'SELECT id, credential_type, identity_key, updated_at FROM auth_credentials WHERE provider = ? AND disabled_cause IS NULL LIMIT 2'
    )
    .all(provider)
  if (rows.length !== 1) return null
  const { id, credential_type: type, identity_key: identity, updated_at: updatedAt } = rows[0]
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null
  if (type === 'oauth' && (typeof identity !== 'string' || !/^(email|account):.+/i.test(identity))) return null
  if (type !== 'oauth' && type !== 'api_key') return null
  if (typeof updatedAt !== 'number' || !Number.isSafeInteger(updatedAt) || updatedAt < 0) return null
  // These formats can edit an endpoint inside the credential and retain the broker row id.
  if (type === 'api_key' && ['alibaba-token-plan', 'cloudflare-ai-gateway'].includes(provider)) return null
  return { provider, id, type, identity: typeof identity === 'string' ? identity : '', updatedAt }
}
const accountOf = (place: string[], l: Login, version: string) =>
  hash([...place, version, l.provider, String(l.id), l.type, l.identity])
// An API key has no identity of its own, so its mark also carries when THIS row last changed. Never use
// the broker's `auth_change_revision`: it counts every change to every login (and every rate limit),
// so connecting one more provider would disown all existing conversations.
const versionOf = (l: Login) => (l.type === 'api_key' ? 'row:' + l.updatedAt : '')
export function stableOmpAccount(file: string, provider: string): string | null {
  return inBroker(file, (db, place) => {
    const login = soleLogin(db, provider)
    return login && accountOf(place, login, versionOf(login))
  })
}
/** Connected providers a Bot conversation may be bound to: exactly one login, and it can be pinned. */
export function verifiedOmpProviders(file: string, providers: Iterable<string>): Set<string> {
  return inBroker(file, (db) => new Set([...providers].filter((p) => soleLogin(db, p)))) ?? new Set()
}
export function etDestinationId(provider: string, account: string): string {
  // Managed models.yml contains no user-defined provider endpoints; alternate credential/endpoint
  // environment overrides are not forwarded. No model in this binding (same provider may switch).
  return hash(['omp/local-managed-v2', provider, account])
}
const EARLIER_MARKS = 20_000
/** Which login, still active and unchanged, a conversation's saved destination belongs to. Up to
 * 0.7.2 an API key's mark used the broker-wide counter; that counter only grows, so walking it back
 * finds the mark again. `lastSentAt` (ms) proves the key row has not been rewritten since. */
export function ompDestinationOwner(file: string, destination: string, lastSentAt: number): string | null {
  return inBroker(file, (db, place) => {
    const logins = db
      .prepare('SELECT DISTINCT provider FROM auth_credentials WHERE disabled_cause IS NULL')
      .all()
      .map((r) => (typeof r.provider === 'string' ? soleLogin(db, r.provider) : null))
      .filter((l): l is Login => !!l)
    const is = (l: Login, version: string) => etDestinationId(l.provider, accountOf(place, l, version)) === destination
    const now = logins.find((l) => is(l, versionOf(l)))
    if (now) return now.provider
    const revision = db.prepare('SELECT revision FROM auth_change_revision WHERE id=1').get()?.revision
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision)) return null
    const keys = logins.filter((l) => l.type === 'api_key' && l.updatedAt * 1000 <= lastSentAt)
    for (let r = revision; r >= 0 && r > revision - EARLIER_MARKS; r--) {
      const then = keys.find((l) => is(l, String(r)))
      if (then) return then.provider
    }
    return null
  })
}
export function botOmpEnv(base: Record<string, string>): Record<string, string> {
  const keys = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'SYSTEMROOT',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'PI_CODING_AGENT_DIR',
    'PI_CONFIG_DIR',
    'OMP_SKIP_SETUP',
    'OMP_MCP_TIMEOUT_MS'
  ]
  return Object.fromEntries(keys.filter((k) => Object.hasOwn(base, k)).map((k) => [k, base[k]]))
}

// An explicit external origin/broker must never be silently exchanged for the built-in origin.
// On this text-only channel we cannot attest external destinations; leave the transcript untouched.
export function hasExternalOmpRoute(env: Record<string, string>, provider: string): boolean {
  if (env.OMP_AUTH_BROKER_URL) return true
  const id = provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')
  const families = new Set([id, id.split('_')[0]])
  if (/^(AMAZON_BEDROCK|BEDROCK)/.test(id)) families.add('AWS')
  if (id.startsWith('AZURE')) families.add('AZURE_OPENAI')
  if (id === 'ANTHROPIC' && /^(1|true)$/i.test(env.CLAUDE_CODE_USE_FOUNDRY ?? '')) return true
  if (id.startsWith('GOOGLE_VERTEX') && (env.GOOGLE_CLOUD_PROJECT || env.GOOGLE_CLOUD_LOCATION)) return true
  return [...families].some((prefix) =>
    ['BASE_URL', 'API_BASE', 'API_ENDPOINT', 'ENDPOINT', 'ENDPOINT_URL'].some(
      (suffix) => !!env[prefix + '_' + suffix]
    )
  )
}
