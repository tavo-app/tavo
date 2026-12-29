import { checkAuth } from '../cliAuth/index.ts'
import { accountEnvFor } from '../accounts/service.ts'
import { cliInvocation, cliInvocationEnv } from '../externalCli/cliInvocation.ts'
import { PROBE_ENV } from '../probeEnv.ts'
import { BrowserWindow, webContents } from 'electron'
import { runManagedTask } from '../runtime/sessionStartup.ts'
import { createOneShotRunner } from '../assistant/briefCli.ts'
import { hostPaths } from '../agentChat/omp/host.ts'
import { ompAgentDir, ompBaseEnv, ompBinPathOrNull } from '../agentChat/omp/paths.ts'
import { readOmpSetup } from '../agentChat/omp/store.ts'
import { cachedOmpModels } from '../agentChat/omp/modelProbe.ts'
import { ompModelSelector } from '../agentChat/omp/config.ts'
import { writeManagedConfig } from '../agentChat/omp/launch.ts'
import { ompLoggedInFrom, ompModelUsable } from '../../shared/ompSetup.ts'
import { ompLaunchProvider, ompProviderFromSelector } from '../../shared/ompProvider.ts'
import type { HostPaths } from '../../shared/agentChat.ts'
import { readClaudeModels } from '../agentChat/claudeModelCatalog.ts'
import { claudeAdapter } from '../agentChat/adapters/claude.ts'
import { join } from 'node:path'
import {
  botCatalog,
  assertPick,
  etDestinationId,
  hasExternalOmpRoute,
  botOmpEnv,
  ompDestinationOwner,
  stableOmpAccount,
  verifiedOmpProviders
} from './textModelScope.ts'
import { mayContinue, type ConversationMove } from './conversationDestination.ts'
import type { BotConversationParams, BotConversationReady, BotConversationUsage, BotModelCatalog } from '../../shared/botConversation.ts'
import { createTextStream, safeClaudeChatArgs, safeOmpChatArgs } from './textStream.ts'
import { FillError, type AdmitTask } from '../wiki/indexJob.ts'
import { t } from '../i18n.ts'
import { createHash } from 'node:crypto'
import { fail } from './ownedFiles.ts'
import {coveredCatalogRoute} from './scopedBilling.ts'
import {createOmpTextStream} from './ompTextStream.ts'
import {botTextTransport} from '../../shared/botTextTransport.ts'
import { supportsBotChat } from '../../shared/botConversation.ts'
const fingerprint = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
async function claudeTarget(fresh = false) {
  const c = await checkAuth('claude', { fresh }),
    account = accountEnvFor('claude')
  if (!c.status?.loggedIn || !account.ok) fail('engine-login')
  // A default profile with no verifiable user identity cannot safely receive an old transcript.
  if (!c.status.account) fail('engine-unavailable')
  return {
    id: fingerprint([
      'claude',
      c.accountId || 'default',
      c.status.account,
      c.status.method || '',
      account.env.CLAUDE_CONFIG_DIR || '',
      PROBE_ENV.ANTHROPIC_BASE_URL || ''
    ]),
    env: account.env
  }
}
const brokerFile = (host: HostPaths) => join(ompAgentDir(host.userData), 'agent.db')
function etDefault(host: HostPaths) {
  const p = readOmpSetup(host.userData).provider,
    model = ompModelSelector(p?.id, p?.model)
  if (!p || !model || !model.startsWith(p.id + '/')) return fail('engine-login')
  return { provider: p.id, model }
}
/** Where a turn goes: the provider its model names, otherwise the configured default. A pick this
 * conversation cannot use is answered by picking another; it must not lock the whole engine. */
function etTarget(picked?: string) {
  const host = hostPaths(),
    { provider, model } = picked
      ? { provider: ompProviderFromSelector(picked) ?? fail('invalid-model'), model: picked }
      : etDefault(host),
    account = stableOmpAccount(brokerFile(host), provider)
  if (!account || hasExternalOmpRoute(ompBaseEnv(host), provider)) fail(picked ? 'invalid-model' : 'engine-unavailable')
  return { host, provider, model, id: etDestinationId(provider, account) }
}
function claudeCatalog(env: Record<string, string>): BotModelCatalog {
  const rows = readClaudeModels(env)
  return {
    ...botCatalog('claude', rows ?? claudeAdapter.capabilities.models ?? []),
    modelCatalog: { status: 'ready', source: rows ? 'cache' : 'fallback' }
  }
}
/** Every connected provider, as in an ordinary chat; the ones whose login cannot be pinned stay apart. */
async function etCatalog(host: HostPaths, defaultModel?: string): Promise<BotModelCatalog> {
  const rows = await cachedOmpModels(host),
    env = ompBaseEnv(host),
    connected = new Set((rows ?? []).flatMap((m) => ompProviderFromSelector(m.id) ?? [])),
    inside = [...connected].filter((p) => !hasExternalOmpRoute(env, p))
  return {
    ...botCatalog('omp', rows ?? [], verifiedOmpProviders(brokerFile(host), inside), defaultModel),
    modelCatalog: { status: rows ? 'ready' : 'error', source: rows ? 'probe' : 'none' }
  }
}
export async function textModelCatalog(cli: string): Promise<BotModelCatalog> {
  if (botTextTransport(cli) === 'messages-oneshot') return claudeCatalog((await claudeTarget()).env)
  if (botTextTransport(cli) === 'broker-oneshot') {
    const { host, model } = etTarget()
    return etCatalog(host, model)
  }
  return fail('engine-unavailable')
}
/** An existing conversation would now go to another login. Rule and reasons: conversationDestination.ts. */
export function mayMoveTextTarget(cli: string, move: ConversationMove): boolean {
  if (botTextTransport(cli) !== 'broker-oneshot') return false
  const host = hostPaths(),
    last = move.doc.turns.at(-1),
    next = ompLaunchProvider(move.params.model, readOmpSetup(host.userData).provider?.id)
  if (!last || !next) return false
  const named = last.engine === cli ? (last.params?.model ?? last.usage?.requestedModel ?? move.ranOn) : undefined
  return mayContinue({
    owner: ompDestinationOwner(brokerFile(host), move.from, last.createdAt),
    prior: ompProviderFromSelector(named ?? undefined),
    next,
    picked: !!move.params.model
  })
}
/** Scope previews never call a model. Resolve against the real managed account and exact catalog,
 * twice around the async boundary so a changed default cannot revive an earlier click. */
export async function resolveTextScopeTarget(cli:string,params:BotConversationParams){
 if(botTextTransport(cli)!=='broker-oneshot')return fail('text-worker-unsupported')
 const before=etTarget(params.model),catalog=await etCatalog(before.host),now=etTarget(params.model),model=now.model
 if(now.id!==before.id||model!==before.model||now.provider!==before.provider)return fail('engine-changed')
 assertPick(catalog,{...params,model})
 return {id:now.id,model,billing:coveredCatalogRoute(now.provider,model,catalog.models.map(m=>m.id))?'covered' as const:'unverified' as const}
}
export async function prepareTextTarget(
  cli: string,
  params: BotConversationParams = {}
): Promise<{ id: string }> {
  if (botTextTransport(cli) === 'messages-oneshot') {
    const target = await claudeTarget()
    assertPick(claudeCatalog(target.env), params)
    return { id: target.id }
  }
  if (botTextTransport(cli) === 'broker-oneshot') {
    const target = etTarget(params.model),
      catalog = await etCatalog(target.host)
    assertPick(catalog, { ...params, model: target.model })
    return { id: target.id }
  }
  return fail('engine-unavailable')
}
export async function textReadiness(cli: string): Promise<BotConversationReady> {
  if (!supportsBotChat(cli)) return 'unavailable'
  if (botTextTransport(cli) === 'messages-oneshot') {
    const c = await checkAuth('claude')
    return !c.installed || !c.status
      ? 'unavailable'
      : !c.status.loggedIn
        ? 'login'
        : c.status.account
          ? 'ready'
          : 'unavailable'
  }
  if (botTextTransport(cli) === 'broker-oneshot') {
    const host = hostPaths()
    if (!ompBinPathOrNull(host)) return 'unavailable'
    const p = readOmpSetup(host.userData).provider
    if (!p?.id) return 'login'
    if (
      hasExternalOmpRoute(ompBaseEnv(host), p.id) ||
      !stableOmpAccount(brokerFile(host), p.id)
    )
      return 'unavailable'
    const models = await cachedOmpModels(host)
    if (!models) return 'unavailable'
    return ompLoggedInFrom({ models, providerId: p.id, hint: false }) &&
      ompModelUsable(models, ompModelSelector(p.id, p.model))
      ? 'ready'
      : 'login'
  }
  // Do not use the normal coordinator/chat runtime: its native workers are not a guaranteed off capability.
  return 'unavailable'
}
export async function runText(
  cli: string,
  prompt: string,
  system: string,
  signal: AbortSignal,
  partial: (s: string) => void,
  scope: { senderId: number; projectId: string; target: string; params?: BotConversationParams; dispatchRunId?:string; coveredOnly?:true; authorizeLaunch?:()=>void; reportUsage?: (usage:BotConversationUsage)=>void }
) {
  const sender = webContents.fromId(scope.senderId),
    win = sender && !sender.isDestroyed() ? BrowserWindow.fromWebContents(sender) : null
  if (!win || win.isDestroyed() || signal.aborted) throw new Error('cancelled')
  // The native scheduler and the host member inbox use the same address for this physical task.
  const admit: AdmitTask = (o) => runManagedTask({ ...o, ...(scope.dispatchRunId && {id:'project-bot-text-worker:'+scope.dispatchRunId}), windowId: win.id, projectId: scope.projectId })
  const common = {
    admit,
    interactive: true,
    idPrefix: 'project-bot-chat',
    terminateStubbornChild: !!scope.dispatchRunId,
    taskName: () => t('settings.pane.kind.botConversation'),
    timeoutMs: 120000,
    requireZeroExit: true
  }
  const params = scope.params ?? {}
  let refusal: unknown
  const check = <T>(fn: () => T) => {
    try {
      return fn()
    } catch (e) {
      refusal = e
      throw e
    }
  }
  if (botTextTransport(cli) === 'messages-oneshot') {
    const stream = createTextStream(partial)
    let changed = false
    const runner = createOneShotRunner({
      ...common,
      parse: stream.final,
      observeChunk: stream.push,
      launch: async () => {
        const target = await claudeTarget(true)
        if (target.id !== scope.target) {
          changed = true
          fail('engine-changed')
        }
        check(() => assertPick(claudeCatalog(target.env), params))
        const l = cliInvocation(claudeAdapter.id, 'claude', [...safeClaudeChatArgs(params), '--system-prompt', system])
        return {
          command: l.command,
          args: l.args,
          env: { ...cliInvocationEnv(PROBE_ENV, l), ...target.env, DISABLE_AUTOUPDATER: '1' }
        }
      }
    })
    try {
      return await runner(prompt, { signal })
    } catch (e) {
      if (changed) fail('engine-changed')
      if (refusal) throw refusal
      throw e
    } finally {
      const u=stream.receipt()
      if(u) scope.reportUsage?.(u)
    }
  }
  if (botTextTransport(cli) === 'broker-oneshot') {
    const stream=createOmpTextStream(partial)
    let changed = false, requestedModel: string|undefined
    const runner = createOneShotRunner({
      ...common,
      parse: stream.final,
      observeChunk: stream.push,
      launch: async (cwd) => {
        const first = check(() => etTarget(params.model)),
          catalog = await etCatalog(first.host)
        const { host, model, id } = check(() => etTarget(params.model)),
          bin = ompBinPathOrNull(host)
        if (id !== scope.target || id !== first.id) {
          changed = true
          fail('engine-changed')
        }
        if (!bin || !model) throw new FillError('notLoggedIn', 'unavailable')
        check(() => assertPick(catalog, { ...params, model }))
        if(scope.coveredOnly&&!coveredCatalogRoute(first.provider,model,catalog.models.map(m=>m.id)))return fail('text-scope-billing')
        // Rebuild the broker-only routing configuration (no modelRoles / alternate providers)
        // before debiting; CLI receives a single concrete --model in a fresh, empty cwd.
        writeManagedConfig(host)
        scope.authorizeLaunch?.()
        requestedModel = model
        return {
          command: bin,
          args: safeOmpChatArgs(cwd, system, model, params.effort),
          env: botOmpEnv(ompBaseEnv(host))
        }
      }
    })
    try {
      return await runner(prompt, { signal })
    } catch (e) {
      if (changed) fail('engine-changed')
      if (refusal) throw refusal
      throw e
    } finally {
      // Only assistant text is exposed. An event stream does not prove model billing.
      if(requestedModel) scope.reportUsage?.({requestedModel})
    }
  }
  throw new FillError('modelUnavailable', 'not available for text-only conversations')
}
