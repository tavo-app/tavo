import { sendGlobalsGeneration, onSendGlobalsInvalidated, sendGlobalsPending } from './roomSendGlobals.ts'
import { decideSetParams, effectiveParams } from './phoneParams.ts'
import { attachVerdict } from './pluginAttach.ts'
import { attachIds } from './pluginOps.ts'
import {launchedRoleAccess,strictLocalSupported} from '../../shared/roleAccessSummary.ts'
import fsReal from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolvePlanOwner, ownsPersonalRoleCanvas } from '../executionPlan/executionPlanOwner.ts'
import { personalRoleLeafRegistry, resolvePersonalRoleStart } from './personalRoleStart.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { safeRoleBounds } from '../../shared/agentChat.ts'
import { isBuiltinAgentId } from '../../shared/agentIds.ts'
import { validPersonalRoleContract } from '../../shared/personalRoleContract.ts'
import { ensureCharter } from '../roles/roleCharter.ts'
import { roleDocsPrompt } from '../../shared/roleDocs.ts'
import { applyParamsTo } from './applyParams.ts'
import { isPaneRef, samePane } from '../../shared/roomAgent.ts'
import { createPaneStartReservations } from './paneStartReservation.ts'
import { createUserQueue } from './userQueue.ts'
import { planSend } from './sessionState.ts'
import { planOnUserMessage } from './planResumeHint.ts'
import { pluginIdsOf } from '../../shared/pluginIds.ts'
import { NO_SILENCE, endSilence } from './slashSilence.ts'
import * as startup from '../runtime/sessionStartup.ts'
import { admitCliTurn, cliTurnQueue, onCliDispatchChange } from '../runtime/cliDispatch.ts'
import { startupFailure } from '../runtime/startupFailure.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { EventEmitter } from 'node:events'
import ts from 'typescript'
import { createExplicitSend } from './explicitSend.ts'
import { prepareUserEnvelope } from './userEnvelope.ts'
import { withPlanHint } from './planResumeHint.ts'
import { withPositionalPrompt } from './promptArgs.ts'
import { sameSkipped } from '../plugins/sessionPluginPlan.ts'
import { allowsBizone } from '../../shared/roleBinding.ts'
import { CLOUD_SUPPORTED_CLIS } from '../cloudExecution/service.ts'
import { mergeOrigin, startTurnOrigin } from './turnOrigin.ts'
import { denyAllPrompts, permissionPromptArgFor } from './permissionPrompt.ts'
import { cliReadsAsSlash } from '../attachments/inline.ts'
import { outboundText } from './outboundText.ts'
import { beginCloudTurn, mentionedMachines, machineRefusalKey } from './cloudTurn.ts'
import { CloudError } from '../../shared/cloudExecution.ts'
const source = ts.createSourceFile('session.ts', readFileSync(new URL('./session.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
export function fixture(stdin: 'pipe' | 'ignore', managed = false, extra: Record<string, unknown> = {}) {
  const home = managed ? fsReal.mkdtempSync(path.join(os.tmpdir(), 'eas-d2-fix1-')) : undefined
  const cwd = home ?? '/fixture', userData = home ? path.join(home, 'data') : '/fixture/data'
  if (home) { fsReal.mkdirSync(userData); fsReal.writeFileSync(path.join(userData, 'projects.json'), JSON.stringify([{ id: 'project', path: cwd }])); fsReal.writeFileSync(path.join(userData, 'canvas.json'), JSON.stringify({ frames: [{ projectId: 'project', nodes: ['a','b'].map(id => ({ id: 'node-'+id, pane: { kind: 'agent' } })) }] })) }
  let current = 'A', effects = 0, beforeWrite = () => {}, beforeSpawn = () => {}, throws = false
  const writes: string[] = [], spawns: string[][] = []
  class Proc extends EventEmitter {
    stdin = { write(line: string) { writes.push(JSON.parse(line).message.content); if (throws) throw Error('dropped'); return false }, destroyed: false, writableEnded: false }
    exitCode = null; signalCode = null
  }
  const names = ['cloudChannelOpen', 'cloudRefusal','restartAndDeliverNow', 'writeStdin', 'hasTimeline', 'pluginScopeOf', 'planAllowed', 'launchPluginServers', 'assemblePlugins', 'restartAndDeliver', 'dispatchCli', 'finishCliDispatch', 'cancelRuntimeStartup', 'cancelCliAdmission']
  const managedNames = ['startCloudMachine','personalPaneStart','recordAdapterIdentity','flushPersonalRoleReceipt','acpKbRefusal','startManagedPane','roomSendTarget','prepareRoomSendStart','invalidateRoomSendConfig','checkPreparedPaneStart','liveSendConfig','prepareExplicitEnvelope','sessionRoomIdentity','enqueueExplicitSend','cancelExplicitSlot','queueOf','queueReady','cardHold','deliverQueued','deliverMessage','applyUserMessageEffects','planUserNote','silentlyRefuses','scheduleRelease','releaseQueued','publishQueue','retireRoomSendTargets','queueSee','applyParams','phoneSetParamsExternal','phoneParamsFacts','phoneReadOnly','enqueueExternal','enqueueAssistant','answerCardExternal','turnInFlight','attachToLive','pluginHasTools']
  if (managed) names.push(...managedNames)
  const variableNames = ['paneStartReservations','firstSendTargets','paneSendKey','paneConfigGenerations','explicitSlots','roomSessionEpochs','roomEpochSequence','roomRetired','userQueues','releaseTimers']
  const variables = managed ? source.statements.filter(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => variableNames.includes(d.name.getText(source)))).map(n => n.getText(source)).join('\n') : ''
  const compiled = ts.transpileModule(source.statements.filter(n => ts.isFunctionDeclaration(n) && names.includes(n.name?.text ?? '')).map(n => n.getText(source)).join('\n') + '\n' + variables, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const globalOffs: (() => void)[] = []
  const globalConsumer = managed ? source.statements.find(n => ts.isExpressionStatement(n) && n.getText(source).startsWith('onSendGlobalsInvalidated('))?.getText(source) ?? '' : ''
  // 找不到这条顶层语句就直接失败：不然沙箱里少了「发送全局失效」的消费者，依赖它的断言会悄悄失效
  if (managed) assert.ok(globalConsumer, 'session.ts 里找不到顶层语句 onSendGlobalsInvalidated(…)（被搬走或改写了？）')
  const globalJs = ts.transpileModule(globalConsumer, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const ownerReads: { sessionId: string; ownerKey: string }[] = []
  const events: any[] = [], sessions = new Map(), setup: string[] = []
  let accountGeneration = 0, inlineBuilds = 0
  const wc = { id: 1, isDestroyed: () => false }
  const exports = ['restartAndDeliverNow','writeStdin','restartAndDeliver','finishCliDispatch','cancelRuntimeStartup', ...(managed ? managedNames : [])]
  const api = runInNewContext(compiled.replace(/^export /gm, '') + '\n' + globalJs + '\n({' + exports.join(',') + '})', {
    prepareTurnMemory: () => null, // 每轮记忆端口（统一记忆 Task 5）：这里不取记忆
    noteBotHostStop() {}, // dispatchCli 的 cancelRunning：Bot 会话被宿主停时先告知（botSession.ts），这里不验
    resolvePlanOwner: (input: Parameters<typeof resolvePlanOwner>[0]) => { const out = resolvePlanOwner(input); ownerReads.push({ sessionId: input.sessionId, ownerKey: out.ownerKey }); return out }, applyParamsTo, decideSetParams, effectiveParams, attachVerdict, attachIds, catalogNow: () => ({ models: [{ id: 'base', label: 'Base' }, { id: 'new-model', label: 'New' }] }), isPaneRef, samePane, createPaneStartReservations, createUserQueue, prepareUserEnvelope, planSend, planOnUserMessage, pluginIdsOf, NO_SILENCE, endSilence,
    nextId: 1, roomTaskExposed: new WeakSet(), crypto: { randomUUID: () => 'turn' }, structuredClone,
    webContents: { fromId: (id: number) => id === 1 ? wc : null }, guardDir: (p: string) => ({ ok: p === cwd, path: p }), fs: { existsSync: () => true, statSync: () => ({ isDirectory: () => true }) },
    sendGlobalsGeneration, sendGlobalsPending, onSendGlobalsInvalidated: (fn: () => void) => { const off = onSendGlobalsInvalidated(fn); globalOffs.push(off); return off },
    accountConfigurationGeneration: () => accountGeneration, pluginConfigurationGeneration: () => accountGeneration,
    safeRoleBounds, connectedKbPaths: () => ({ paths: [], demotion: { demote: false } }), applyStrictDemotion: (b: any) => b, withKbPaths: (b: any) => b,
    // 严格只读知识库的起会话闸（P2b 任务 7）判「是不是内置三家」用真的；夹具默认没连严格库（demote:false），闸本身在 acpStartGate.test.ts 测
    isBuiltinAgentId,
    guardSettingsPlan: () => ({ kind: 'none' }), hiddenSkillsFor: () => ({ claudeNames: [], codexPaths: [] }), projectRootOf: (s: string) => s,
    codexHome: () => '/fixture/codex-home', managedSessionMcpServers: () => [], sanitizeTeamIdentity: () => ({}), isSafeAttachKey: () => false,
    readBoardForPrompt: () => '', createApprovalRegistry: () => ({}), refreshBoard() {}, ownerOfResume: () => null,
    latestExecutionPlan: () => null, planResumeText: () => null,
    clearAwaitingCard: () => setup.push('card.clear'), setTeamExplicit() {}, hasTeamMarker: () => false, parseCardReply: () => null, skipPendingCards: () => setup.push('card.skip'),
    pendingCardOf: () => undefined, awaitingCardOf: () => undefined, ensurePlanTurn: () => setup.push('plan.turn'), markRoomTaskExposure() {}, retirePlanTurn() {},
    briefPusher: { touch() {} }, chatViews: { noteUser() {} }, parseSendDisplay: () => null, canHostDeliver: () => false,
    ...startup, admitCliTurn, cliTurnQueue, onCliDispatchChange, startupFailure, sessions, runtimeStartupSequence: 0, AbortController, reapOverBudget() {}, waitMemberSlot: async () => {}, scheduleMemberDrain() {}, projectAttribution: () => null, loadProjects: () => [], planRecovery: () => null,
    emitEvent: (_l: any, e: any) => events.push(e), interruptManagedTurn() {},
    setTimeout, clearTimeout, Date, process: { execPath: '/fixture/node' }, app: { getAppPath: () => '/fixture/app', getPath: () => userData },
    codexCapabilityLaunch: (command: string, args: string[]) => ({ command, args }), cliInvocation: (_cli: string, command: string, args: string[]) => ({ command, args }),
    // 契约回退：这些用例验的是会话逻辑，不是回退 —— 恒「不回退」，走用户自己的版本
    fallbackBinFor: () => null, maybeReprobe: () => {},
    getPrefs: () => ({}), attachmentSpawnDirs: () => [], withPositionalPrompt, nodeBinForHook: () => '/fixture/node',
    // 起会话的名单闸（P2b 任务 3a）：这份夹具验的是会话逻辑，闸默认放行（同 guardSettingsPlan 等桩）；闸本身与它在 startManagedPane 里的位置在 acpStartGate.test.ts 测
    acpStartRefusal: () => null, acpAgentsEnabled: () => false, catalogAcpDecls: () => [],
    getAdapter: () => ({ capabilities: {}, paramChange: 'restart', createTranslator: () => ({}), buildArgs: () => ({ bin: 'fake', args: [], stdin }) }),
    agentMcpConfigPath() {}, codexServers: () => [], managedSessionMcp: () => ({ servers: [], skipped: [] }),
    executionPlanEnabled: () => managed, withPlanHint, outboundText, executionPlanGuidance: () => '', focusKeeps: () => true, sessionFocus: () => undefined, pluginDeclGuidance: () => '', localizeForPrompt: (p: unknown) => p, capabilityGuidanceEnabled: () => false,
    launchedRoleAccess,strictLocalSupported,listPlugins: () => [], sameSkipped, allowsBizone, emitPluginStatus() {}, charterShadowChat() {},
    mcpEnv: () => ({}), capabilitySessionEnv: () => { beforeSpawn(); return {} }, sessionCapabilityGuidance: () => '', revokeCapabilitySession() {}, forgetPty() {}, withAgentSecrets: (_id: string, env: unknown) => env, approvalEnv: () => ({}), PROBE_ENV: {}, accountEnvFor: () => ({ ok: true, env: {} }),
    spawn: (_bin: string, args: string[]) => { spawns.push(args); return new Proc() },
    buildUserContent: (m: string) => { inlineBuilds++; beforeWrite(); return m }, cliReadsAsSlash, keyDirFor() {}, stagingRoot() {},
    handleEvent: (l: any, e: any) => { events.push(e); if (e.k === 'turn.start') l.rec.busy = true; if (e.k === 'turn.done') l.rec.busy = false; if (managed) api.queueSee(l, e) }, logSession() {}, wireProc() { beforeWrite() }, resolveAndBroadcastModels() {}, stopAgentProcess: (proc: Proc | undefined) => proc?.emit('close'), ownCodexLauncher() {}, tm: () => 'stale',
    // 这份夹具不测自动续跑收费/云执行：恒为手动来源、云从不生效（begin() 真实实现本就在 !preferred 时直接返回 undefined）
    spendTurnOrigin: () => undefined, noteSpendDelivery() {}, mergeOrigin, startTurnOrigin /* 这一轮的来源（写出点，turnOrigin.ts） */, denyAllPrompts, permissionPromptArgFor /* 审批工具（permissionPrompt.ts）：给真的，合约探测没注入 = 恒不拼参数 */, cloudExecution: () => ({ begin: () => undefined }), beginCloudTurn, mentionedMachines, machineRefusalKey /* 一轮云执行怎么开（cloudTurn.ts）：给真的 */, CloudError /* cloudRefusal 读机器专用原因（终审 M2） */, cloudErrorCode: () => 'unknown', cloudGatewayEnabled: () => false, withChatCardPreference: (_l: unknown, m: string) => m, chatCardsEnabled: () => false, CLOUD_SUPPORTED_CLIS, autonomousGoalsAllowed: () => true,
    ownsPersonalRoleCanvas, personalRoleLeafRegistry, resolvePersonalRoleStart, safeHistoryKey, validPersonalRoleContract, ensureCharter, roleDocsPrompt,
    roleNameOf: (id: string) => id, loadRoles: () => [], nativeIdRequiresPersonalRoleRestore:()=>false, keyRequiresPersonalRoleRestore:()=>false, readPersonalRoleRestore: () => ({kind:'none'}), ...extra
  })
  const live: any = { silence: NO_SILENCE, wcId: 1, wc: { id: 1, isDestroyed: () => false }, rec: { id: 's', cli: stdin === 'pipe' ? 'claude' : 'codex', cwd, pluginIds: [] } }
  sessions.set('s', live)
  const envelope = prepareUserEnvelope({ message: '> frozen', contextVersion: () => current, plan: () => ({ progress: null, hint: 'HINT' }), effects: { identity: {}, commit: () => { effects++ } } })
  const intent = createExplicitSend({ intentId: 'i', envelope, facts: () => ({ valid: true, version: current }), now: () => 1, expiresAt: 100 }); intent.queue(); intent.dispatch()
  return { ownerReads, cwd, userData, cleanupTmp: () => { for (const off of globalOffs) off(); if (home) fsReal.rmSync(home, { recursive: true, force: true }) }, inlineBuilds: () => inlineBuilds, api, live, intent, events, sessions, setup, wc, accountChange: () => { accountGeneration++ }, envelope, writes, spawns, effects: () => effects, revoke: () => { current = 'B' }, preWrite: (fn: () => void) => { beforeWrite = fn }, preSpawn: (fn: () => void) => { beforeSpawn = fn }, throwing: (value = true) => { throws = value }, startAsync: () => { live.explicitSend = intent; return api.restartAndDeliver(live, { cwd: '/fixture' }, envelope.text, null, intent) }, start: () => api.restartAndDeliverNow(live, { cwd: '/fixture' }, envelope.text, null, intent) }
}
