import {assembledBotPluginNames} from '../projectBot/botPluginScope.ts'
import {BOT_CREW_START_MS,botBackgroundOpen,bindBotSession,botCrewArrived,setBotHoldSink,nativeNextParams,botChildEnv,botCoordinatorBounds,botSessionConversation,botSessionCurrent,botSessionHeld,botSessionPane,botSessionParked,botSessionSending,holdBotSession,noteBotHostStop,noteBotLine,notifyBotSession,releaseBotSession,validBotSessionWitness,mayControlBotSession,wasBotSession,type BotSessionWitness} from './botSession.ts'
import { commandOwner } from '../cloudExecution/evidenceOwner.ts'
import { sendGlobalsGeneration, onSendGlobalsInvalidated, sendGlobalsPending } from './roomSendGlobals.ts'
import {registerRoleUserActions} from './roleUserActions'
import {launchedRoleAccess,strictLocalSupported,unverifiedAccess} from '../../shared/roleAccessSummary.ts'
import { guardDir } from '../fileAccess/fsGuard.ts'
import { createPaneStartReservations, type PaneStartReservation } from './paneStartReservation.ts'
import type { RoomSendTarget } from '../room/roomSendIntents.ts'
import { isPaneRef, samePane, type PaneRef, type HostScopeStamp } from '../../shared/roomAgent.ts'
import type { ExplicitSend } from './explicitSend.ts'
import { isReviewDraftEvent, type ReviewDraftEvent } from '../../shared/roomReviewDraft.ts'
import { roomPrivateEvent } from '../room/reviewDraftEvents.ts'; import { stampEvent } from '../../shared/execTrace.ts'
import type { SessionRoomIdentity } from '../../shared/roomAgent.ts'
import {persistChatEventImages} from '../chatImages/chatImages'
import {cliNetworkSignal} from '../runtime/cliNetworkSignal.ts'
import {admitCliTurn, cliTurnQueue, onCliDispatchChange} from '../runtime/cliDispatch.ts'
import { guardedHandle, guardedOn } from '../ipcGuard'
import {startupFailure} from '../runtime/startupFailure.ts'
import {startManagedSession,cancelSessionStart,revalidateInteractiveSessionStart,SessionStartupDeferred} from '../runtime/sessionStartup.ts'
import {ownedSessions} from '../runtime/ownedSessions.ts'
import {projectAttribution} from '../runtime/projectAttribution.ts'
import {loadProjects} from '../projects/projects'
import { recordSpendTurn, spendTurnOrigin, forgetSpendTurn, setAutoSpendBlocked, type SpendTurnOrigin } from '../secrets/spendGate.ts'
import { mergeOrigin, startTurnOrigin, type TurnOrigin } from './turnOrigin.ts'
import { withAgentSecrets } from '../secrets/agentSecretEnv'
import { forgetPty, forgetSecretToken } from '../secrets/secrets'
import { captureUsage, interruptUsage, markUsageInterrupted, resetUsageCost } from '../usage/index.ts'
import { observePluginTurn, cancelPluginTurn } from '../plugins/pluginEvents.ts'
import { forbidAssistantIndexing, observeAssistantTurn } from '../assistant/recall.ts'
import { ownCodexLauncher, stopAgentProcess } from '../../../mcp/owned-launcher-control.mjs'
import { cliInvocation } from '../externalCli/cliInvocation.ts'
// 会话进程管理。这一层是胶水：spawn / 喂行 / 推事件 / 定时回收。
// 「什么时候该回收」「该直接发还是重启 resume」「hook 请求怎么转成审批事件」
// 全部由 sessionState.ts 与 approvalRegistry.ts / approvalRoute.ts 的纯函数回答——
// 那些才测得了。**任何 if 判断如果需要写测试，就说明它放错地方了，应该挪回纯函数那边。**
// 本文件不写单测（2026-08-14 Ruling 3：胶水层的接线错误交给 Task 9 的真实端到端验证兜底）。
// （「审批两路怎么缝」是 Ruling 4 之前的措辞——实测流里的 hook 事件没有可用的关联键，
// 审批完全由 hook 脚本单独驱动，压根不存在"两路"要缝，这里的说法已经改过来。）
//
// 消息怎么送到 CLI 手上，两边完全不同、且都不是「分支出来的」，而是由 adapter 声明的
// `stdin` 字段决定（唯一允许按 CLI 分支的地方是选 translator，见下）：
// - Claude（stdin:'pipe'）：进程常驻，多轮共用同一个进程，每条消息是一行
//   `{"type":"user","message":{"role":"user","content":"..."}}` 写进 stdin
//   （spec §A.3 实测过，claude.ts 的文件头也把这一步的责任明确交给了这一层）。
// - Codex（stdin:'ignore'）：`exec` 一次只吃一个 prompt 就退出，prompt 是**位置参数**，
//   不经 stdin（codex.ts 文件头已经写明）。这里的处理是通用规则「stdin 是 ignore 时，
//   把消息追加进 buildArgs() 返回的 args 末尾」——不是 `if (cli==='codex')`，是照 adapter
//   自己声明的 stdin 能力位来决定，第三个 CLI 只要照这个约定填 stdin 字段就能直接工作。
//   恢复轮的 --sandbox 必须位于 exec 与 resume 之间；CLI 契约及隔离三轮探针验证此顺序。
import { listPlugins } from '../plugins/plugins.ts'
import { onPluginChanged, pluginConfigurationGeneration, type PluginChange } from '../plugins/pluginChangeHub.ts'
import { attachVerdict, memberStartPluginRefusal } from './pluginAttach.ts'
import { attachIds, detachId } from './pluginOps.ts'
import { focusKeeps, mergeFocus, FOCUS_TOOLS_MAX, type PluginFocus } from '../../shared/pluginFocus.ts'
import { timelineRuntime, timelineGuidance } from '../plugins/timelineRuntime.ts'
import { ATTACH_VERIFIED_CLIS, chatPluginStates, type SkippedPlugin } from '../../shared/chatPlugin.ts'
import { acpPluginAssembles, pluginUsableByAgent, splitAcpPluginIds } from '../../shared/acpPlugins.ts'
import { pluginIdsOf } from '../../shared/pluginIds.ts'
import { spawn, type ChildProcess } from 'child_process'
import { createStderrDiagnostics, exitFailureEvent } from './stderrReason.ts'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createExternalRounds, type RoundSession, type RoundStore } from './externalRounds.ts'
import { buildSendText } from '../../shared/assistantMention.ts'
import { createUserQueue, QUEUE_MAX, type QueueEntry, type QueueSettle, type UserQueue } from './userQueue.ts'
import { createReturnedIds } from './returnedIds.ts'
import { placeOfSession } from '../tracking/ganttPlace.ts'
import { app, BrowserWindow, webContents, type WebContents } from 'electron'

import { alog } from '../cliAuth/log.ts'
import { accountEnvFor, accountConfigurationGeneration, accountsStore } from '../accounts/service.ts'
import { unauthedInLine } from '../cliAuth/detect.ts'
import { transcripts, phoneApprovals, chatViews, chatViewPushFailed, streamingFlags, readChatView } from './sessionStores.ts'
import { parseSendDisplay, capDisplayText, type SendDisplay } from './chatView.ts'
import { isHostCommand } from '../../shared/hostCommands.ts'
import { dispatchOf, validOrigin } from '../../shared/shelfCrew.ts'
import { outputKindOf } from '../../shared/turnOutputOps.ts'
import { approvalEnv } from './approvalEnv.ts'
import { getAdapter, listAdapters } from './adapters/index.ts'
import { ingestChatQuota, scheduleApiRefresh, scheduleOmpRefresh } from '../quotaStore'
import { assistantStartParams, composeAssistantMessage, composeAssistantStartMessage, forgetExternalSession, markExternalSession } from '../assistant/service.ts'
import type { StartParamsChecked } from '../assistant/startParams.ts'
import { isExternalContentEvent } from '../assistant/external.ts'
import { NO_SILENCE, silenceAfterSlash, endSilence, shouldSilence } from './slashSilence'
import { withWorkingCopy } from '../git/workingCopyGate.ts'
import { createApprovalRegistry } from './approvalRegistry.ts'
import { createAcpLive, type AcpLive, type AcpProcess } from './acp/transport.ts'
import { acpProfilesFor } from './acp/profiles.ts'
import { acpAgentsEnabled, catalogAcpDecls } from './acp/agentsFlag.ts'
import { acpStartRefusal } from './acpStartGate.ts'
import { acpCatalog } from './adapters/acp.ts'
import { decideAcpApproval } from './acp/approvalPolicy.ts'
import { homedir } from 'node:os'
import { applicationHome } from '../appHome.ts'
import type { AcpLaunchProfile } from './acp/profile.ts'
import { hostPaths } from './omp/host.ts'
import { createAcpLogins } from './acp/cliLogin.ts'
import { loginFail, type LoginPtySpawner } from './acp/loginPty.ts'
import { createAcpStateStore } from './acp/acpState.ts'
import { createAcpPrecheck, precheckAcp, precheckTempDirs, PRECHECK_TIMEOUT_MS } from './acp/precheck.ts'
import { resolveModels, resolveAcpModels, catalogKeyOf } from './modelCatalog.ts'
import { readCatalog, writeCatalog } from './modelCatalogFile.ts'
import type { ResumeOwner } from './resumeOwner.ts'
import { ownerOfResume } from './hostResumeOwner.ts'
import { phoneApprovalView, type PhoneApprovalView } from './phoneApproval.ts'
import { onApprovalRequest, onApprovalSettled, resolveApproval as resolveApprovalGlobal } from './approvalRoute.ts'
import { installApprovalHookAt, uninstallApprovalHookAt, approvalHookStatusAt } from './approvalHookFiles.ts'
import { shouldReap, planSend, applyParamChange, type SessionRecord , planRecovery, absorbSelfInitiatedDone} from './sessionState.ts'
import { applyParamsTo, keptAfterRefusal, settleRefused, type ModelParams } from './applyParams.ts'
import { raceWithin } from './raceWithin.ts'
import { buildCfg, buildParamsView, decideSetParams, effectiveParams, type EffortName, type ParamsView, type PhoneParamsFacts, type SetParamsError } from './phoneParams.ts'
import type { PhoneCfg, EffortLevel } from '../../shared/phoneParams.ts'
import { shownCost, tally, ZERO_TALLY } from '../../shared/teamCost'
import { buildCliList, createCliListCache, type TerminalOnlyCli } from './cliList.ts'
import { detectByWhich } from './adapters/detect.ts'
import { installPlan } from '../agentInject/agentInstall.ts'
import { guardPath } from '../fileAccess/fsGuard.ts'
import { cloudExecution, cloudErrorCode } from '../cloudExecution/index.ts'
import { beginCloudTurn, mentionedMachines, applyCloudPreference, machineRefusalKey } from './cloudTurn.ts'
import { CLOUD_SUPPORTED_CLIS } from '../cloudExecution/service.ts'
import { CloudError, type CloudCancelOutcome } from '../../shared/cloudExecution.ts'
import { settleCloudStop } from '../cloudExecution/cloudStop.ts'
import { cloudGatewayEnabled, mcpAccessEnabled } from '../mcpBridge.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import { THIN_BYTES } from '../../shared/teamFindings.ts'
import { mcpEnv, capabilitySessionEnv, revokeCapabilitySession, sessionCapabilityGuidance, capabilityGuidanceEnabled, executionPlanEnabled, attachBizoneOnDemand, setLeaseSecretPolicy } from '../mcpBridge.ts'
import { wantsBizone } from '../bizone/bizoneOnDemand.ts'
import { tm } from '../../shared/i18n/current.ts'
import { newAutoContinue, decideAfterTurn, applyTurn, turnTokens, type PauseReason } from './autoContinue.ts'
import { toLimits } from '../../shared/autoContinueLimits.ts'
import { getPrefs, rememberLastModelChoice } from '../prefs.ts'
import { codexCapabilityLaunch } from '../codexCapabilityLaunch.ts'
import { fallbackBinFor, maybeReprobe, cliFeatureSupported } from '../externalCli/cliContractRun.ts'
import { PERMISSION_PROMPT_FEATURE } from '../externalCli/cliContractDefs.ts'
import { markPermissionMode } from './permissionModeMark.ts'
import { denyAllPrompts, onPromptSettled, permissionPromptArgFor, resolvePrompt, setPromptToolSupport, setPromptMcpAccess, type PromptSessionView } from './permissionPrompt.ts'
import { withPositionalPrompt } from './promptArgs.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { abortSwitchesOf, bindRuns, handoffRecord, positionalRoom, runsAtStart, switchFailed, switchPaneAgent, switchSent, type SwitchHost, type SwitchStart } from './switchPane.ts'
import { PROBE_ENV } from '../probeEnv.ts'
import { AGENT_CHAT_EVENT_CHANNEL, AGENT_CHAT_BRIEFS_CHANNEL, BACKGROUND_PATIENCE_MS, BACKGROUND_WAKE_GRACE_MS, OWED_WAKE_GRACE_MS, safeRoleBounds, replyLanguagePrompt, countsAsOngoing } from '../../shared/agentChat.ts'
import { createBriefPusher } from './briefPush.ts'
import { allowsBizone, type RoleBounds } from '../../shared/roleBinding.ts'
import { kbPathsFromBases, withKbPaths, strictDemotion, applyStrictDemotion, type StrictDemotion, kbSettingsObject, plainGuardSettingsObject, guardSettingsPlan, type KbClaudeGuard } from './kbGuard.ts'
import { readBases } from '../wiki/paths'
import { codexServers, codexHome } from '../externalCli/agent.ts'
import { agentMcpConfigPath, managedSessionMcp, managedSessionMcpServers, invokeRenderer } from '../mcpBridge.ts'
import { sameSkipped } from '../plugins/sessionPluginPlan.ts'
import type { SessionMcpServer } from '../../shared/builtinCapabilities.ts'
import { handleCardTool, setCardEmitter, forgetCardSession, skipPendingCards, declinedPluginsFromReply, hasPendingCard, setTeamExplicit, settleAnsweredCard, pendingCardOf, publishCard, onCardExpired } from '../chatCards.ts'
import { chatCardsEnabled, withChatCardPreference } from '../chatCardPolicy.ts'
import { hasTeamMarker } from '../../shared/teamCommand.ts'
import { pickToReap, countsTowardBudget, memberMayStart, type BudgetSession } from './sessionBudget.ts'
import { currentPerfTier, onPerfTierChanged } from '../runtime/perfTierService.ts'
import { tierBudgets } from '../../shared/perfTier.ts'
import { setPluginCallEmitter } from '../plugins/pluginCallSignal.ts'
import { cardReplyText, parseCardReply, queueRowText, validateAnswer, type CardAnswer, type CardKind, type CardSpec, type ChatCard } from '../../shared/chatCard.ts'
import { attachLines, cardHumanText, pickedAttachIds } from '../../shared/cardHuman.ts'
import { attachEligibility } from '../../shared/attachEligibility.ts'
import { authorizePhonePay, type PayAnswerError } from '../phone/payAnswer.ts'
import { spendAuth } from '../secrets/spendAuthIpc.ts'
import { deskOnlyReason } from '../phone/cards.ts'
import type { CardState } from './transcript.ts'
import { awaitingCardOf, clearAwaitingCard, setCardUnattendedCheck } from '../cardPause.ts'
import { shouldPauseForCard, asPausedDone, CLAUDE_HOOK_GRACE_MS } from './cardPauseTurn.ts'
import { withCardPauseHook, withCardAllowHook } from './cardPauseHook.ts'
import { withSafeAllowHook } from './safeAllowHook.ts'
import { guardScriptPath, cardPauseScriptPath, cardAllowScriptPath, safeAllowScriptPath, safeAllowGuidanceDir, nodeBinForHook, quotedNodeCommand, hookCommand } from './hookPaths.ts'
import { executionPlanGuidance } from '../executionPlan/executionPlanGuidance.ts'
import { pluginDeclGuidance, routesFor, localizeForPrompt } from '../plugins/pluginDeclGuidance.ts'
import { charterShadowChat } from '../charter/hook.ts'
import { latestExecutionPlan, planResumeText } from '../executionPlan/executionPlanSnapshot.ts'
import { planOnUserMessage } from './planResumeHint.ts'
import { outboundText } from './outboundText.ts'
import { prepareUserEnvelope, withTimelineReminder } from './userEnvelope.ts'
import type { MemoryUsed } from '../../shared/memoryUsed.ts'
import { createShellDiffTracker } from './shellDiff.ts'
import { createTurnModified } from './turnModified.ts'
import { feedRules, sessionTurnRules } from '../rulesSync/runtime.ts'
import { activePlanTurn, ensurePlanTurn, endPlanTurn, retirePlanTurn, setPlanTurnEventSink } from './executionPlanTurns.ts'
import { readBoard, refreshBoard, roleNameOf, setSessionSource } from '../git/collabBoard.ts'
import { ensureCharter } from '../roles/roleCharter.ts'
import type { HarnessId, PluginInfo } from '../../shared/types'
import { branchFromGitFiles, ledgerRel, roleDocsPrompt } from '../../shared/roleDocs.ts'
import { clipForPrompt } from '../../shared/board.ts'
import { projectRootOf } from '../../shared/roleWorktree.ts'
import { hiddenSkillsFor } from '../skillLibrary/exposure.ts'
import { buildSkillLibrarySnapshot, scenarioPacksFile } from '../skillLibrary/index.ts'
import { noteSkillUse } from '../skillLibrary/usageRuntime'
import { scenarioDefaultPacks } from '../../shared/scenarioTaxonomy.ts'
import { readCustomPacks, resolvePackSkillPaths } from '../scenarioPacks.ts'
import { resolvePlanOwner, ownsPersonalRoleCanvas } from '../executionPlan/executionPlanOwner.ts'
import { resolvePersonalRoleStart, personalRoleLeafRegistry } from './personalRoleStart.ts'
import { keyRequiresPersonalRoleRestore, nativeIdRequiresPersonalRoleRestore, readPersonalRoleRestore, writePersonalRoleSnapshot } from '../chatHistory/agentHistoryRole.ts'
import type { PersonalRoleStartValues } from '../../shared/roleSessionSnapshot.ts'
import { validPersonalRoleContract } from '../../shared/personalRoleContract.ts'
import { addDirsFor, keyDirFor } from '../attachments/addDirs.ts'
import { buildUserContent, cliReadsAsSlash } from '../attachments/inline.ts'
import { diag } from '../diagnostics/diagLog'
import { getAttachmentService, setLiveAttachKeys, stagingRoot } from '../attachments/runtime.ts'
import { isSafeAttachKey } from '../../shared/attachments.ts'
import { sanitizeTeamIdentity } from './teamIdentity.ts'
import { endsWithQuestion } from './askedUser.ts'
import { findingsBytes, findingsRootOf, saveReadOnlyFindings, setFindingsProjectSource, teamTurnConcluded } from './readOnlyFindings.ts'
// 成员结论落在哪个项目根、算不算隔离，按已登记的项目清单判（项目可能开在别的仓库的 .worktrees/ 里）
setFindingsProjectSource(() => loadProjects().map((p) => p.path))
import { enqueueTeamItem, nextInboxDue, pickInboxBox, putBackInboxBox, withoutInboxBox, INBOX_MERGE_MS } from './teamInbox.ts'
import { heirOf, keepForCrew } from './botCrew.ts'
import { createCrewHandover } from './botCrewHandover.ts'
import { teamTaskBriefOf } from './teamTaskBrief.ts'
import { ledgerTail, onTeamMessage, postTeamMessage, recentTeamMessages, teamTaskOf } from '../teamLedger.ts'
import { proxyDeliverPayload } from './proxyDeliver.ts'; import { registerCrewTraceIpc } from './crewTraceIpc.ts'
import { handleTeamTool, setTeamToolsHost, type TeamMemberRef } from '../teamTools.ts'
import { memberMoving, memberUp, messageItem, onItsHands, stripMarkers, taskOpen, teamMessageText, TEAM_USER, type MemberPulse, type TeamEnvelope, type TeamMessageItem, type TeamMessageView, type TeamTask } from '../../shared/teamProtocol.ts'
import { treeOf } from '../../shared/teamPlacement.ts'
import type { WaitingPick } from '../../shared/teamRoster.ts'
import { cutNote, SILENT_NUDGE, silentNote } from '../../shared/botTeamTools.ts'
import { cleanInline, quoted } from '../../shared/taskQuote.ts'
import { dropUnstarted, dropWaiters, dropWaiting, onTeamAccepted, readRosterFile, waitLinks, type TriggerHost, type TriggerMember } from '../teamTriggers.ts'
import { loadRoles } from '../roles/roles.ts'
import { noteTeamSpend, teamSpendTotal } from '../teamSpendStore.ts'
import { loadUserTemplates, saveUserTemplates } from '../teamTemplatesStore.ts'
import { applyRosterChange, rosterFileOf, rosterRootOf } from '../teamRosterStore.ts'
import { codexDefaultModel } from './codexDefaultModel.ts'
import { noteLastUsedModel } from './lastUsedModel.ts'
import { autonomousGoalsAllowed } from './goalPolicy.ts'
import type {
  ChatEvent,
  StartOpts,
  AgentChatStartParams,
  AgentChatStartResult,
  AgentChatSendResult,
  AgentApprovalHookStatus,
  AgentChatEventEnvelope,
  CliInfo,
  CliAdapter,
  PluginListReply,
  SessionBrief,
  EnqueueResult,
  QueueViewWire
} from '../../shared/agentChat.ts'
import { isBuiltinAgentId } from '../../shared/agentIds.ts'
import { scanSensitiveLinks, trackLinkScans } from './acp/symlinkScan.ts'
import type { Live, PersonalRoleReceipt } from './sessionLive.ts'

export type { EnqueueResult }

/** 宿主审批判敏感位置用的平台（模块加载时取一次）。单独起名：makeAcpLive 的 runPrompt 里有个局部变量叫 `process`，闭包里写 `process.platform` 容易看错 */
const hostPlatform = process.platform

/** 按会话记的五份小本子与读它们的八个只读入口住在 sessionStores.ts（降熵 C3）；这里照旧再导出，外面的导入路径不变 */
export { readChatView, readCompletedChatReplySeq, readChatNotice, readTranscript, readPartial, readStreaming, readActivity, readAwaiting } from './sessionStores.ts'

/** 这个会话现在还在跑吗。**手机端靠它决定还要不要继续拉**。
 *
 *  第一版是固定轮询 6 次 × 3 秒 ≈ 18 秒 —— 实测有一次回复超过这个窗口，
 *  用户看到的是「没有返回信息」，而主进程其实早就记下了完整回复。
 *  固定次数猜不准：一句「你好」几秒，一次改代码几分钟。
 *  **判据应该是「它还在干活吗」，不是「我等够久了吗」。** */
export function isSessionBusy(sessionId: string): boolean {
  const live = sessions.get(sessionId)
  return live?.rec.busy === true || !!live?.cloudStopPending
}

/** 清单卡的「忙」：除了 rec.busy，还有「消息在等调度 / 等资源 / 在用户队列里排着」——这时主进程 busy 可能是 false，但一轮已经在路上，
 *  卡上的「终止」不能当成空闲清除（空闲清除不打断会话，会把排着的那轮留下）。 */
function planCardBusy(live: Live): boolean {
  return live.rec.busy === true || !!live.cloudStopPending || live.dispatchAbort !== undefined || live.dispatchKey !== undefined || live.runtimeStartupId !== undefined || (readUserQueue(live.rec.id)?.items.length ?? 0) > 0
}

// Logical conversation identity is independent from replaceable rec/native/process generations.
const roomSessionEpochs = new WeakMap<Live, number>()
let roomEpochSequence = 0
const roomRetired = new WeakSet<Live>()
// Sticky privacy is tied to the logical Live, not the replaceable CLI process/rec.
const roomTaskExposed = new WeakSet<Live>()
type RoomLifecycleSink = { session(id: string, identity?: SessionRoomIdentity): void; window(senderId: number): void; all(): void }
let roomLifecycleSink: RoomLifecycleSink = { session() {}, window() {}, all() {} }
export function setRoomLifecycleSink(sink: RoomLifecycleSink): void { roomLifecycleSink = sink }
function retireRoomSession(live: Live): void {
  if (roomRetired.has(live)) return
  const identity = sessionRoomIdentity(live.rec.id)
  roomRetired.add(live)
  roomLifecycleSink.session(live.rec.id, identity ?? undefined)
}
export function sessionRoomIdentity(sessionId: string): SessionRoomIdentity | null {
  const live = sessions.get(sessionId)
  if (!live || roomRetired.has(live) || live.rec.owner !== undefined || live.wc.isDestroyed() || live.wc.id !== live.wcId || !live.rec.agentLeafId) return null
  let epoch = roomSessionEpochs.get(live)
  if (epoch === undefined) { epoch = ++roomEpochSequence; roomSessionEpochs.set(live, epoch) }
  return { sessionId, sessionEpoch: epoch, senderId: live.wcId, agentLeafId: live.rec.agentLeafId, ...(live.rec.agentNodeId ? { agentNodeId: live.rec.agentNodeId } : {}) }
}

/** Main-only successful read exposure, fenced to the original logical identity. */
export function markRoomTaskExposure(identity: SessionRoomIdentity): void {
  const current = sessionRoomIdentity(identity.sessionId)
  if (!current || current.sessionEpoch !== identity.sessionEpoch || current.senderId !== identity.senderId || current.agentLeafId !== identity.agentLeafId || current.agentNodeId !== identity.agentNodeId) return
  const live = sessions.get(identity.sessionId)
  if (live) { roomTaskExposed.add(live); forbidAssistantIndexing(live.rec) }
}
/** Local display only. Never enters handleEvent, cards, goals or the user queue. */
export function emitRoomReviewDraft(sessionId: string, event: ReviewDraftEvent): void {
  const live = sessions.get(sessionId)
  if (live && sessionRoomIdentity(sessionId)) emitEvent(live, event)
}

/** Manual exports cannot originate in a team, scheduled, role-bound, or room-task context. */
export function allowsManualTestExport(sessionId: string, senderId: number): boolean {
  const live = sessions.get(sessionId)
  return !!live && live.wcId === senderId && !!live.rec.agentNodeId && !live.rec.owner && !live.rec.roleId &&
    !live.rec.scheduleRunId && !live.personalRoleReceipt && !live.personalRoleNativeId && !roomTaskExposed.has(live)
}

/** Card IPC may only address a managed session owned by the calling webContents. */
export function planCardSession(sessionId: string, senderId: number): { cwd: string; agentNodeId?: string; agentLeafId?: string; busy: boolean } | null {
  const live = sessions.get(sessionId)
  if (!live || live.wcId !== senderId) return null
  return { cwd: live.rec.cwd, agentNodeId: live.rec.agentNodeId, agentLeafId: live.rec.agentLeafId, busy: planCardBusy(live) }
}
export function planCardSessionForHost(sessionId: string): { senderId: number; cwd: string; agentNodeId?: string; agentLeafId?: string; busy: boolean } | null {
  const live = sessions.get(sessionId)
  return live ? { senderId: live.wcId, cwd: live.rec.cwd, agentNodeId: live.rec.agentNodeId, agentLeafId: live.rec.agentLeafId, busy: planCardBusy(live) } : null
}
export function planCardNodeClaim(nodeId: string): { senderId: number; busy: boolean } | null {
  for (const live of sessions.values()) if (live.rec.agentNodeId === nodeId) return { senderId: live.wcId, busy: planCardBusy(live) }
  return null
}
let planIdleSink: (sessionId: string) => void = () => {}
export function setPlanIdleSink(sink: (sessionId: string) => void): void { planIdleSink = sink }
const planStopWaiters = new Map<string, Set<() => void>>()
function signalPlanStop(id: string): void {
  for (const resolve of planStopWaiters.get(id) ?? []) resolve()
  planStopWaiters.delete(id)
}

/** 任一会话 turn 未结束。空闲看门狗用它判断「pane 在动是正常的」 */
export function anyAgentSessionBusy(): boolean {
  for (const live of sessions.values()) if (live.rec.busy === true) return true
  return false
}

let lastFocusOverflowKey = ''
/** 起会话那一刻的协同板，截断后拼进系统提示。
 *  **只在 spawn 时取一次** —— 三家 CLI 都没有中途注入系统提示的通道，
 *  所以契约里要求「改文件前先 board_read」，那才是拿到最新一版的办法。 */
/** 这条对话的专线（2a；P2 spec 7.3 改为并集）：已接插件的 focus 取并集；缺失 / 禁用的插件不参与（装配会跳过它们，坏插件不连坐）；
 *  **不带工具的纯面板应用也不参与**（终审 Ruling 8）：它没有 MCP、没有工具可收窄，又不会声明 focus，混进 `mergeFocus` 就会让「任一没声明 → 整体不收窄」
 *  把专线插件（如导演台）的专线悄悄吃掉；判据与 `pluginHasTools`（带工具的变了才重启 CLI）同一口径。
 *  用户点过「恢复完整工具」（focusOff）→ 不收窄。网关过滤、MCP 装配、capability guidance、执行清单开关这些消费点的焦点都出自它，不各算各的：
 *  两个拼装点（Claude/Codex 起进程、omp open）经 `assemblePlugins` 各算**一次**后复用，agentChat:start 给 Codex 算 knownMcpServers 时再算一次。
 *  `installed`：这个拼装点已扫好的清单快照（终审 I3：以前每个插件 findPlugin 一次、全量读盘 + 解码图标，一次起进程按插件数成倍扫盘）；不传就当场扫一次。
 *  并集超名额时同一组插件同一个个数只记一条日志。 */
function sessionFocus(rec: { pluginIds?: readonly string[]; pluginId?: string; focusOff?: boolean }, installed?: readonly PluginInfo[]): PluginFocus | undefined {
  if (rec.focusOff) return undefined
  const ids = pluginIdsOf(rec)
  if (!ids.length) return undefined
  const list = installed ?? listPlugins()
  const plugins = ids.map((id) => list.find((p) => p.id === id)).filter((p): p is PluginInfo => !!p && p.enabled !== false).filter((p) => pluginHasTools(p))
  return mergeFocus(plugins.map((p) => p.focus), (n) => {
    const key = `${plugins.map((p) => p.id).join(',')}#${n}`
    if (key === lastFocusOverflowKey) return
    lastFocusOverflowKey = key
    logSession(`[plugin-focus] 已接插件（${plugins.map((p) => p.id).join('、')}）的专线并集有 ${n} 个宿主工具，超过 ${FOCUS_TOOLS_MAX} 个名额，本对话不收窄`) // i18n-allow: 日志
  })
}
/** 这条对话的云执行通道开不开得了：网关开着、不归别人管（团队 / 助理 / 定时 / Bot）、没锁 MCP、没带原始参数、没接「专线」插件。
 *  开关（agentChat:cloudPreference）和三处 begin 用同一份，别各写一遍：少判专线的那处会放行一轮两头都跑不了的——本机 shell 已关，网关又按专线收窄、看不到 execution_*。
 *  三处 begin 先看偏好再问这里：接了插件时判专线要扫一次插件盘（上面的终审 I3），没开云执行的每一句都不该付这一次。 */
function cloudChannelOpen(rec: Pick<SessionRecord, 'owner' | 'roleBounds' | 'pluginIds' | 'focusOff'>): boolean {
  return cloudGatewayEnabled() && !rec.owner && !rec.roleBounds?.caps?.mcp && !rec.roleBounds?.raw && !sessionFocus(rec)
}
/** 三处 begin 抛了之后的回执。cloudRefused 只装固定错误码（cloudErrorCode 把认不得的错一律归成 configuration，原文不带出来）：
 *  选了角色卡的首条（startManagedPane）凭它放行真正的原因，别的失败那里一律只给固定的一句。 */
function cloudRefusal(error: unknown): Extract<AgentChatSendResult, { ok: false }> {
  const code = cloudErrorCode(error), reason = error instanceof CloudError ? error.reason : undefined // 机器专用原因（终审 M2）只换给人看的那句
  return { ok: false, error: tm(reason ? `cloud.machineError.${reason}` : `cloud.error.${code}`), cloudRefused: code }
}
/** 起会话带的「在哪跑」机器：没带 = undefined（本机）；带了就核受理的 CLI 与机器（在库里、没停用、已同意）。读机器库出错一律当不在。 */
function startCloudMachine(p: { cli: string; cloudMachine?: unknown }): { ok: true; id: string } | { ok: false; code: 'unsupported' | 'not-ready'; error: string } | undefined {
  if (p.cloudMachine === undefined || p.cloudMachine === null || p.cloudMachine === '') return undefined
  if (!CLOUD_SUPPORTED_CLIS.has(p.cli)) return { ok: false, code: 'unsupported', error: tm('cloud.machineError.cli-unsupported') }
  const id = p.cloudMachine
  let m: ReturnType<ReturnType<typeof cloudExecution>['store']['get']>
  try { m = typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(id) ? cloudExecution().store.get(id) : undefined } catch { m = undefined }
  return m && !m.disabled && m.consent.isolatedCommands ? { ok: true, id: m.id } : { ok: false, code: 'not-ready', error: tm(machineRefusalKey(cloudExecution, 'not-ready', id)) } // 删了 / 停用说人话（终审 M2）
}
function assemblePlugins(live: Live): { installed: readonly PluginInfo[]; focus: PluginFocus | undefined; servers: SessionMcpServer[]; bizone: boolean; bound: PluginInfo[]; unbound: PluginInfo[] | undefined } {
  const rec = live.rec
  const installed = listPlugins()
  const scope = pluginScopeOf(live)
  // 'workbench-only'（不认识的声明的兜底，P2b 任务 3b）：只装 eas-term 与笔纵，已接插件一个不装、专线不生效；已接的照留在 rec.pluginIds、报成 skipped('cli') → 状态 unsupported
  const workbenchOnly = scope === 'workbench-only'
  // 'allowlist'（第三方 ACP 会话，P2e）：已接插件先分三堆——名单外 skipped('cli')、名单内但角色关了那类能力 skipped('role')、其余照装；
  // 专线恒不生效（专线收窄的是 eas-term 工具，第三方的审批与工具名不同，先不接）；执行清单按 planAllowed（名单内、角色没关写文件）追加
  const split = scope === 'allowlist' ? splitAcpPluginIds(rec.pluginIds, rec.roleBounds) : undefined
  const focus = scope === 'all' ? sessionFocus(rec, installed) : undefined
  // 个人助理会话不接执行清单（不属于任何项目）：服务不装、轮次不开、提示词里不写那句，判据都是 owner:'assistant'（轮次与提示词经 planAllowed）
  const assembled = workbenchOnly ? managedSessionMcp([], undefined, installed, { executionPlan: false })
    : split ? managedSessionMcp(split.assemble, undefined, installed, { executionPlan: planAllowed(live) })
    : managedSessionMcp(rec.pluginIds, focus, installed, { executionPlan: rec.owner !== 'assistant' })
  const bizone = allowsBizone(rec.roleBounds)
  const kept = bizone ? assembled.servers : assembled.servers.filter((s) => s.name !== 'bizone-canvas')
  // 第三方会话的 eas 业务插件 shim 改走租约路由（拿不到 EAS_TERM_TOKEN，Task 4 接 shim 与桥）；只在 'allowlist' 下加，内置三家接线一字不变
  const servers = split ? kept.map((s) => (s.env?.EAS_PLUGIN === s.name ? { ...s, env: { ...s.env, EAS_PLUGIN_LEASE_ROUTE: '1' } } : s)) : kept
  const skipped: SkippedPlugin[] = workbenchOnly ? rec.pluginIds.map((id) => ({ id, reason: 'cli' }))
    : split ? [...split.skipped, ...assembled.skipped].sort((a, b) => rec.pluginIds.indexOf(a.id) - rec.pluginIds.indexOf(b.id)) : assembled.skipped
  const before = live.pluginSkipped
  live.pluginSkipped = skipped
  if (rec.pluginIds.length && !sameSkipped(before, skipped)) emitPluginStatus(live, installed)
  const off = new Set(skipped.map((s) => s.id))
  const bound = rec.pluginIds.map((id) => installed.find((p) => p.id === id)).filter((p): p is PluginInfo => !!p && p.enabled !== false && !off.has(p.id)).map((p) => localizeForPrompt(p))
  const unbound = rec.owner ? undefined : installed.filter((p) => p.enabled !== false && !rec.pluginIds.includes(p.id)).map((p) => localizeForPrompt(p))
  if(rec.roleId==='merger')return {installed,focus,servers:servers.filter(s=>s.name==='eas-term'&&!s.nativeRemote),bizone,bound:[],unbound:[]}
  // workbench-only：已接的全被跳过，绑定行本来就是空的；这家接不了插件，其余插件表也不给（不向 AI 推荐它接不上的插件）
  if (workbenchOnly) return { installed, focus, servers, bizone, bound: [], unbound: [] }
  // allowlist：绑定行只含装上的（上面已剔除）；其余插件表只在这家能中途接插件（ATTACH_VERIFIED_CLIS）时给、且只列它用得上的——
  // 路由段会让 AI 出带 attachPluginId 的接入卡，中途接不了的 agent 点了必失败，所以一个都不列
  if (split) return { installed, focus, servers, bizone, bound,
    // 角色拦的（acpPluginAssembles 为假：写文件 / 跑命令 / 出画面三类，或按 server 名不连）也不列——接了也装不上（终审 M2，attachVerdict 同样回 'role'）
    unbound: unbound && (ATTACH_VERIFIED_CLIS.includes(rec.cli) ? unbound.filter((p) => pluginUsableByAgent(rec.cli, p.id) && acpPluginAssembles(p.id, rec.roleBounds)) : []) }
  return { installed, focus, servers, bizone, bound, unbound }
}
/** 这条对话的插件范围（P2b 任务 3b / P2e 任务 3）：'allowlist' = 第三方 ACP 会话只装名单内的已接插件（`shared/acpPlugins.ts`，角色连插件一起拦）；
 *  'workbench-only' = 不认识的声明的兜底，只装 eas-term 与笔纵（两者都来自启动声明的 `pluginServers`，`makeAcpLive` 记在 live 上）；
 *  Claude / Codex（不经 makeAcpLive）与 omp（声明不写）恒为 'all' = 今天。**第三方会话的插件范围只由它判**：装配（assemblePlugins）、
 *  执行清单（planAllowed）、时间线（hasTimeline）、插件事件订阅（handleEvent 里的 observePluginTurn：第三方会话的轮次不发给订阅了
 *  agent.turn.completed 的插件，终审 B 的 M8）都经它；以后加新的执行清单 / 时间线 / 插件使用点也要过它，别另按 agent id 或声明字段判 */
function pluginScopeOf(live: Pick<Live, 'pluginServers'>): 'all' | 'allowlist' | 'workbench-only' {
  return live.pluginServers === 'allowlist' ? 'allowlist' : live.pluginServers === 'workbench-only' ? 'workbench-only' : 'all'
}
/** 这条对话开不开执行清单（轮次、续接提示、系统提示里那句；后半句 executionPlanEnabled / focusKeeps 由各使用点照旧接）：
 *  个人助理不接（不属于任何项目）；'allowlist'（第三方，P2e）按「确实装上了」判——执行清单在名单内、角色没关写文件；'workbench-only' 不接。
 *  每个执行清单判断点的前半句都是它，assemblePlugins 追加执行清单服务也按它 */
function planAllowed(live: Pick<Live, 'pluginServers'> & { rec: Pick<SessionRecord, 'owner'> & { roleBounds?: SessionRecord['roleBounds'] } }): boolean {
  if (live.rec.owner === 'assistant') return false
  const scope = pluginScopeOf(live)
  return scope === 'all' || (scope === 'allowlist' && acpPluginAssembles('eas:execution-plan', live.rec.roleBounds))
}
/** 还没建会话时按 adapter 推插件范围（显式首发预留、起会话前的执行清单归属校验）：与 makeAcpLive 建会话时记在 live 上的同一个来源（启动声明的 pluginServers）。
 *  非 ACP（Claude / Codex）不写；ACP 拿不到声明的按「不认识就关上」算 'workbench-only'（起会话时它本来也会被 acpUnsupported 拒）。短路写法：非 ACP 的不碰 acpProfilesFor。
 *  拿不到 adapter（undefined）同样按「不认识就关上」（终审 A 的 M7；三个调用点上游都已保证 adapter 存在，走不到） */
function launchPluginServers(adapter: Pick<CliAdapter, 'id' | 'transport'> | undefined): AcpLaunchProfile['pluginServers'] {
  if (!adapter) return 'workbench-only'
  if (adapter.transport !== 'acp') return undefined
  const profiles = acpProfilesFor(adapter)
  return profiles ? profiles.launch.pluginServers : 'workbench-only'
}
/** 这条对话接着时间线插件吗（时间线状态机 / 提醒 / shim 环境变量都按会话 id 走，看在不在列表里）；'all' 照今天只看列表；
 *  'allowlist'（第三方，P2e）按「确实装上了」判：在名单内、角色没关写文件、上次装配没跳过它；'workbench-only' 一律不接 */
function hasTimeline(live: Pick<Live, 'pluginServers' | 'pluginSkipped'> & { rec: { pluginIds: readonly string[]; roleBounds?: SessionRecord['roleBounds'] } }): boolean {
  if (!live.rec.pluginIds.includes('eas:timeline')) return false
  const scope = pluginScopeOf(live)
  return scope === 'all' || (scope === 'allowlist' && acpPluginAssembles('eas:timeline', live.rec.roleBounds) && !live.pluginSkipped?.some((s) => s.id === 'eas:timeline'))
}
function readBoardForPrompt(cwd: string): string | undefined {
  const text = readBoard(projectRootOf(cwd)).trim()
  return text ? clipForPrompt(text) : undefined
}

/** `branchFromGitFiles` 的读函数：只认文件，目录（主工作区的 .git）与读不到都返回 null。
 *  与 collabBoard.ts 里那份逐字相同（它是私有的，这里不为了共用一个 6 行函数去改它的导出面）。 */
function readIfFile(p: string): string | null {
  try {
    return fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null
  } catch {
    return null
  }
}

const sessions = new Map<string, Live>()

// 从手机发进来的那一轮也记进甘特（2026-10-21，见 externalRounds.ts 文件头：为什么记在主进程）。
// 存储由 gantt.ts 注册 IPC 时接上 —— gantt.ts 已经引用本模块（isAgentSessionAlive），反过来直接 import 会成环
let ganttRoundStore: RoundStore | null = null
export function connectGanttRounds(store: RoundStore): void { ganttRoundStore = store }
const externalRounds = createExternalRounds({
  store: () => ganttRoundStore,
  place: (sid) => {
    const live = sessions.get(sid)
    return live ? placeOfSession(app.getPath('userData'), live.rec) : null
  },
  newId: () => 'gt-' + Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 5)
})
const roundSession = (live: Live): RoundSession => ({ id: live.rec.id, owner: live.rec.owner, busy: live.rec.busy === true })

/** 有会话的对话 key（暂存区清扫跳过这些）：会话还在 sessions 里就算在线——UI 还能接着聊 */
function liveAttachKeys(): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const l of sessions.values()) if (l.rec.attachKey) keys.add(l.rec.attachKey)
  return keys
}
setLiveAttachKeys(liveAttachKeys)
let nextId = 1

/** 按行切分喂给 translator——stdout 的 chunk 边界不等于行边界，
 *  不缓冲的话会把一行 JSON 劈成两半，解析必然失败 */
function feed(live: Live, chunk: string, emit: (e: ChatEvent) => void): void {
  live.stdoutBuf += chunk
  const lines = live.stdoutBuf.split('\n')
  live.stdoutBuf = lines.pop() ?? ''
  for (const l of lines) {
    // **登录失效的判定要在翻译之前做。** 翻译层拿不到证据：
    // claude 把「没登录」放在 result.result 这个字符串里，而 translateResult
    // 只取 usage / cost，那句话翻译完就没了；codex 的 401 是顶层 error 和
    // turn.failed；这里在通用错误翻译前保留专门的登录入口。
    // 所以修复前的界面上，未登录只剩一句「CLI 进程退出（code 1）」——
    // 用户描述的「一输入就自动关闭 CLI 进程」就是这么来的（2026-08-30 实测复现）。
    //
    // 这里**只加不减**：原来的翻译照常跑，不拦截、不改写任何已有事件。
    const why = unauthedInLine(l)
    if (why && !live.authNoticed) {
      live.authNoticed = true
      if (!live.privateRoleDiagnostics) alog(`会话 ${live.rec.id}（${live.rec.cli}）疑似未登录：${why.slice(0, 300)}`)
      // **fatal: false** —— 这不是"崩了"，是"要你去登录"，它有明确的下一步。
      // 红色致命样式会让人以为软件坏了。
      // kind:'auth' 是给界面认的标记：**不要让界面去匹配这句中文**，
      // 文案随时会改，而匹配文案的代码坏掉时不会有任何报错。
      emit({ k: 'error', message: '还没登录，或者登录已经失效', fatal: false, kind: 'auth' })
    }
    // 审批不经过这里——它由 hook 路单独驱动（见 Task 3 背景，实测两路无共同关联键）
    // Bot 原生 Claude 会话的每轮用量（缺陷 A）：原始行先记账，这一行翻出来的 turn.done 才拿得到它；分发完当场收掉
    // 记账出错只丢这一行的用量，不能让本块剩下的行都翻译不了：调用自己兜住
    let settle: (() => void) | undefined
    if (live.rec.owner === 'bot' && getAdapter(live.rec.cli)?.usageReceipts === 'claude-result') { try { settle = noteBotLine(live.rec.id, l, live.processGeneration) } catch { settle = undefined } }
    try { for (const e of live.translator.push(l)) emit(e) } finally { settle?.() }
  }
}

/** 写守卫的 `--settings` 文件写到哪：**app 自己的 userData 目录**，不是用户项目文件——
 *  跟审批 hook 要装进 `<cwd>/.claude/settings.json` 不是一回事，不需要过 fsGuard、
 *  也不需要处理与用户手改内容的合并（这份文件完全由我们自己生成/消费，用户不会去改它，
 *  探针只验证过"`--settings` 能按进程附加设置、不用碰用户项目文件"这一点——它跟用户
 *  项目里已有的 `.claude/settings.json` 之间具体怎么叠加/取舍，没有另外验证，
 *  也不影响这里的写法：我们只管生成自己这一份，不去读、不去猜用户那份长什么样）。 */
function writeGuardSettingsPath(): string {
  return path.join(app.getPath('userData'), 'agent-hooks', 'write-guard.json')
}

/** 生成/重写「附一条 PreToolUse 写守卫」的 `--settings` 文件，返回它的路径给
 *  claude.ts 的 `--settings <path>` 用。
 *
 *  **每次起会话都重写一遍**——内容完全由 `nodeBin` 决定，是幂等的纯覆盖，不像
 *  `installApprovalHook` 那样要保留用户自己已有的其它配置（这是我们自己的文件，
 *  不是用户项目里的），所以不需要 `planHookInstall` 那套合并规划，直接整份写出。
 *
 *  **失败必须抛出人话，不能悄悄返回一个没写成的路径**（2026-09-06 评审 Minor）：
 *  这份文件写不出去（磁盘满、userData 目录权限问题……）意味着 `caps.write=false`
 *  的第二道闸压根不存在，而调用方（`agentChat:start` 的 handler）会拿这个返回值
 *  去拼 `--settings <path>`——路径指向一个不存在的文件，Claude Code 大概率直接
 *  忽略这个 flag，静默退化成只有第一道闸。**fail-closed 不变**：调用方捕获这个
 *  异常后要让这次会话直接起不来，而不是退化着起、把用户以为的"写保护"变成假的。 */
function ensureWriteGuardSettings(nodeBin: string): string {
  const target = writeGuardSettingsPath()
  const settings = writeGuardSettingsObject(nodeBin)
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    // **先写 .tmp 再 rename**（2026-09-06 最终评审 Important 7）：直接 writeFileSync 会先
    // 把目标文件截断成 0 字节再往里写，中途失败（磁盘满、进程被杀）就留下一份半截 JSON。
    // 而这份文件的消费方是**另一个进程**——Claude Code 读它、解析失败就当没有这条 hook，
    // 于是第二道闸静默消失。restart 每次都重写，撞上这个窗口的概率不是零。rename 在同一
    // 个文件系统内是原子的：要么还是上一份完整的旧文件，要么已经是完整的新文件，
    // 不存在"读到半截"的中间态。做法与 approvalHookFiles.ts 的 writeHookConfig() 一致。
    const tmp = target + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8')
    fs.renameSync(tmp, target)
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    throw new Error(`守卫文件写不进 ${target}，这次会话不起：${reason}`)
  }
  return target
}

/** 写守卫那份 `--settings` 的内容。抽出来是因为 skill 开关要把它**原样**并进同一份文件
 *  （两次 `--settings` 后者整份替换前者），两处必须是同一个对象，不能各写一份。 */
function writeGuardSettingsObject(nodeBin: string, kb?: KbClaudeGuard | null): Record<string, unknown> {
  // 按路径模式（连了只读知识库）：路径 deny + 守卫带名单参数，见 kbGuard.ts。没给 kb 时下面原样不变。
  // 两种内容都由 kbGuard.ts 的纯函数给出（老的那份逐字搬过去，kbGuard.test.ts 有金样钉着）
  if (kb) return kbSettingsObject(quotedNodeCommand(nodeBin, guardScriptPath()), kb)
  return plainGuardSettingsObject(quotedNodeCommand(nodeBin, guardScriptPath()))
}

/** skill「自动发现」开关的 `--settings`：`skillOverrides`（被关的 skill → user-invocable-only，
 *  模型看不到、`/名字` 仍可用）＋ 需要时并入写守卫。返回文件路径给 adapter 的 claudeSettings。
 *
 *  文件名按内容哈希：不同项目的隐藏名单不同，同时开着的几个会话不能共用一个固定路径互相覆盖；
 *  内容相同就复用同一份，文件数只随「名单 × node 路径」的组合数增长，不随会话数增长。
 *  写法同 ensureWriteGuardSettings：先 .tmp 再 rename，消费方是另一个进程，不能让它读到半截。
 *  Claude 会话始终带这一份（征询卡暂停钩子与卡片工具 allow 钩子在里面，没隐藏 skill、不是只读角色也一样）。
 *  没隐藏 skill 时**不写** `skillOverrides` 键：以前普通会话根本不传 `--settings`，Claude 对这个键是否整键覆盖用户
 *  `~/.claude/settings.json` 里的同名键没验证过，空名单就别去碰它。 */
function ensureClaudeSessionSettings(guardNodeBin: string | null, hiddenNames: string[], kb: KbClaudeGuard | null | undefined, hookNodeBin: string, bot = false): string {
  const base: Record<string, unknown> = {
    ...(guardNodeBin ? writeGuardSettingsObject(guardNodeBin, kb) : {}),
    ...(hiddenNames.length ? { skillOverrides: Object.fromEntries(hiddenNames.map((n) => [n, 'user-invocable-only'])) } : {})
  }
  // 征询卡摆出即暂停（2026-10-17）：卡片结果送达后 Claude 结束本轮，见 cardPauseHook.ts
  const paused = withCardPauseHook(base, quotedNodeCommand(hookNodeBin, cardPauseScriptPath()))
  // 自动模式放行卡片工具（2026-10-17，spec 6.5）：PreToolUse allow 排在写守卫之后，见 cardPauseHook.ts
  const carded = withCardAllowHook(paused, quotedNodeCommand(hookNodeBin, cardAllowScriptPath()))
  const settings = withSafeAllowHook(carded, quotedNodeCommand(hookNodeBin, safeAllowScriptPath(), safeAllowGuidanceDir()),
    bot ? quotedNodeCommand(hookNodeBin, path.join(path.dirname(guardScriptPath()), 'eas-bot-crew-allow.mjs')) : undefined)
  const text = JSON.stringify(settings, null, 2)
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)
  const target = path.join(app.getPath('userData'), 'agent-hooks', `session-settings-${hash}.json`)
  if (fs.existsSync(target)) return target
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, target)
  return target
}

// ── 知识库只读（spec §4.6，Task 11）：连接表里有只读库时，把全部库合进 caps.paths，Claude 附按路径的守卫 ──
// 只在**至少一个只读库**时生效；零只读库 = 下面三个函数都回空，起会话的参数与 --settings 跟改动前逐字相同。

/** 起会话这一刻连接表里的库 → caps.paths（cwd 用来识别「会话目录经软链落在只读库里」）。
 *  读表失败按「没有库」继续起会话（只读库是尽力而为的保险，主判定在 wiki_* 工具里；为它让所有会话起不来代价太大），
 *  但**要告诉用户**：返回 error，调用方在会话建好后发一条非致命提示（失败要说人话）。 */
function connectedKbPaths(cwd: string, bounds: RoleBounds | undefined, cli: string, sandbox?: string): { paths: ReturnType<typeof kbPathsFromBases>; demotion: StrictDemotion; error?: string } {
  const noDemotion: StrictDemotion = { demote: false, names: [] }
  try {
    const real = (p: string): string | null => {
      try { return fs.realpathSync.native(p) } catch { return null }
    }
    const bases = readBases()
    // 严格只读（Task 12）：这家 CLI 对某个「严格」只读库给不出硬保证 → demotion.demote，调用方并进 write:false + shell:false
    return { paths: kbPathsFromBases(bases, real, cwd), demotion: strictDemotion(bases, cli, bounds, { cwd, codexSandbox: sandbox, real }) }
  } catch (e) {
    console.error('[agentChat] 读知识库连接表失败，这次会话不带只读库限制', e)
    return { paths: undefined, demotion: noDemotion, error: e instanceof Error ? e.message : String(e) }
  }
}

/** 第三方 ACP agent 连着知识库时能不能起（起会话的闸与每次起进程共用，P2d）：它拦不住不请示的改动，连着严格只读库就不开；
 *  连接表读不出来 = 不知道有没有严格只读的，按有处理。能起回 null */
function acpKbRefusal(agent: string, kb: Pick<ReturnType<typeof connectedKbPaths>, 'demotion' | 'error'>): string | null {
  if (kb.demotion.demote) return tm('errCore.acp.kbStrictUnsupported', { agent, names: kb.demotion.names.join(tm('chat.acp.listSep')) })
  return kb.error ? tm('errCore.acp.kbUnreadable', { agent, reason: kb.error }) : null
}

/** 写出按路径模式的 `--settings`。文件名按内容哈希（名单不同的会话互不覆盖），**每次都整份重写**（不信任已存在的那份）。
 *  失败抛人话：调用方在起会话时 fail closed（同 ensureWriteGuardSettings）。 */
function ensureKbGuardSettings(nodeBin: string, kb: KbClaudeGuard): string {
  const text = JSON.stringify(writeGuardSettingsObject(nodeBin, kb), null, 2)
  const hash = crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)
  const target = path.join(app.getPath('userData'), 'agent-hooks', `kb-guard-${hash}.json`)
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.tmp`
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, target)
  } catch (e) {
    throw new Error(tm('errCore.chat.kbGuardWrite', { reason: e instanceof Error ? e.message : String(e) }))
  }
  return target
}

// 审批 hook 的装 / 卸 / 查：读写用户那份 <cwd>/.claude/settings.json 的本体在 approvalHookFiles.ts
// （2026-12-14 搬出去），这里只留同名薄壳——把「命令行怎么拼」（hookCommand）和「写边界」（fsGuard 的
// guardPath，不能省）交过去。**装不上不是温和降级**：调用方必须把失败转成用户看得见的事件，原因见那边的注释。
function installApprovalHook(cwd: string, nodeBin: string): { ok: boolean; reason?: string } {
  return installApprovalHookAt(cwd, hookCommand(nodeBin), guardPath)
}

function uninstallApprovalHook(cwd: string): { ok: boolean; reason?: string } {
  return uninstallApprovalHookAt(cwd, guardPath)
}

/** 这是一次用户触发的偶发查询，不在 restartAndDeliver 的热路径上，所以现算一次
 *  nodeBinForHook() 就够，不必额外传参复用（I3 的"只算一次"针对的是每次消息都会走的
 *  那条路径）。 */
function approvalHookStatus(cwd: string): AgentApprovalHookStatus {
  return approvalHookStatusAt(cwd, hookCommand(nodeBinForHook()), guardPath)
}

// ── 事件推送 + 会话状态的机械式更新（不是判定，只是照实记录已经发生的事） ──────────────

/** 定时任务的旁路出口（main/schedule 在启动时注册；没注册 = 不旁路）。**只读旁路**：不影响会话行为。 */
export interface ScheduleSessionSink {
  /** 会话记录建好（拿到 sessionId）时调一次：引擎据此把 runId 和会话对上 */
  attach(runId: string, sessionId: string): void
  event(runId: string, e: ChatEvent): void
  exit(sessionId: string, runId: string): void
}
let scheduleSink: ScheduleSessionSink | null = null
export function setScheduleSessionSink(sink: ScheduleSessionSink | null): void { scheduleSink = sink }

/** 推给创建这个会话的那个 webContents。频道是**常驻单频道**、sessionId 走 payload——
 *  不是 `agentChat:event:<id>` 那种动态频道（2026-08-17 全分支最终评审 C1：本 handler
 *  在 `return` 之前就同步推完首批事件，动态频道那时还没有任何监听器，事件被静默丢弃；
 *  实测 30 条只到 1 条）。详见 shared/agentChat.ts 的 AGENT_CHAT_EVENT_CHANNEL 注释。 */
/** 团队面板快照推送（briefPush.ts）：状态变化 touch（200ms 合并），输出活动每会话 20 秒最多一次 */
const briefPusher = createBriefPusher<SessionBrief>({
  list: (wcId) => listSessionBriefs(wcId),
  send: (wcId, list) => {
    const wc = webContents.fromId(wcId)
    if (wc && !wc.isDestroyed()) wc.send(AGENT_CHAT_BRIEFS_CHANNEL, list)
  }
})
/** 会改变面板上那一行的事件：立刻（合并后）推；其余（流式文字、工具调用…）按活动节流 */
const BRIEF_STATE_EVENTS = new Set<ChatEvent['k']>(['session.ready', 'turn.start', 'turn.done', 'error', 'background.tasks', 'retry.status', 'approval.request', 'approval.resolved', 'card.show', 'card.status'])

function emitEvent(live: Live, e: ChatEvent): void {
  if(e.k==='approval.request'&&live.rec.owner==='bot'&&(!botSessionCurrent(live.rec.id)||live.turnOrigin!=='desk')){
    resolveApprovalGlobal(e.approvalId,'deny','');resolvePrompt(live.rec.id,e.approvalId,'deny','once');live.acp?.resolveApproval(e.approvalId,'deny');return
  }
  e = stampEvent(roomPrivateEvent(e, roomTaskExposed.has(live)), Date.now()) // 执行时间只在这里盖一次：界面和主进程两份归约器拿同一个数
  const localReview = isReviewDraftEvent(e)
  // 「真连上了」只给登录面板听（P2c-2 任务 5）：直接发给界面就完。它不是对话里发生的事 —— 手机那份归约、面板快照、Bot / 定时任务 / 助理的旁路一处都不喂
  const panelOnly = e.k === 'session.connected'
  if (!localReview && !panelOnly) {
    if (BRIEF_STATE_EVENTS.has(e.k)) briefPusher.touch(live.wcId)
    else briefPusher.activity(live.wcId, live.rec.id)
  }
  // 带上这段对话的记录（只用它的工作目录和附件 key）：Codex 自带的看图只报路径，这一步照规矩读进来
  //（只读工作目录 / 这段对话自己的附件 / 临时目录三处）并把 exec.done.viewedImage 去掉。
  // **它必须在下面喂手机、发渲染层之前**：那个字段是「请宿主去读这个文件」的指令，不出主进程（main/chatImages/viewedImage.ts，护栏在 03b）
  e = persistChatEventImages(e, live.rec)
  // 手机对话同源（2026-10-22）：在发给渲染层之前喂主进程这份，两边看到的是同一串事件。
  // 包在 try 里：这份只给手机看，出任何错都不能打断下面发给渲染层（电脑上的对话断一截比手机缺一条严重得多）；每个会话只记一次日志。
  // **只喂还在表里的会话**（终审 F5）：停掉 / 关窗口后，进程退出补的 turn.done、最后几块输出、异步算完的 exec.changes 照样走到这里，
  // 而 store 遇到没见过的会话号会新建归约器——每停一个忙着的会话就漏一个。号换成了别的 Live 也不喂（那是旧进程的尾巴）
  if (!panelOnly && sessions.get(live.rec.id) === live) try { chatViews.push(live.rec.id, e) } catch (err) {
    if (!chatViewPushFailed.has(live.rec.id)) {
      chatViewPushFailed.add(live.rec.id)
      console.error('[agentChat] 主进程对话整理出错（手机那份缺这一条，电脑不受影响）', live.rec.id, e.k, err)
    }
  }
  if (localReview || panelOnly) {
    // Local projection only: no phone approval/transcript, schedule, goal, card or queue side effects.
    if (!live.wc.isDestroyed()) live.wc.send(AGENT_CHAT_EVENT_CHANNEL, { sessionId: live.rec.id, event: e })
    return
  }
  if (sessions.get(live.rec.id) === live && live.rec.owner === 'bot') notifyBotSession(live.rec.id,e)
  // 手机审批（G3）：待批项记在这一处——hook 那路的 approval.request 由 onApprovalRequest 直接 emitEvent、不经 handleEvent，所以不能挂在 handleEvent 上；
  // 同样只给还在表里的 Live 记（停掉之后补的事件别让它新建条目），出错不能打断下面发给渲染层
  if (sessions.get(live.rec.id) === live) try { phoneApprovals.feed(live.rec.id, e) } catch { /* 只给手机看 */ }
  // 征询卡进对话摘要（2026-10-21 手机能看能点卡）。卡片经 setCardEmitter、答卡经 deliverCardAnswer 直接走这里，
  // 不经 handleEvent，所以挂在出口上；摆出一次、状态变一次，不是热点
  // 同样只给还在表里的会话记（P1a 终审遗留）：停掉之后补的卡事件别让 transcripts 新建条目
  if (e.k === 'card.show' && sessions.get(live.rec.id) === live) transcripts.pushCard(live.rec.id, e.card, Date.now())
  else if (e.k === 'card.status' && sessions.get(live.rec.id) === live) transcripts.cardStatus(live.rec.id, e.cardId, { status: e.status, ...(e.answer ? { answer: e.answer } : {}) })
  // 定时任务旁路：事件照常推给界面，只是多交一份给调度引擎（引擎按 runId 认人，不认的一律忽略）
  // 助理 / 项目 Bot 会话读过外部内容（网页 / 插件 / 别家 MCP）→ 之后它记的候选一律进待审（见 assistant/external.ts；Bot 自统一记忆第一期起也有记忆）
  if ((live.rec.owner === 'assistant' || live.rec.owner === 'bot') && isExternalContentEvent(e)) markExternalSession(live.rec.id)
  if (live.rec.owner === 'schedule' && live.rec.scheduleRunId) { try { scheduleSink?.event(live.rec.scheduleRunId, e) } catch { /* 引擎的问题不能影响会话 */ } }
  if (!live.wc.isDestroyed()) {
    const envelope: AgentChatEventEnvelope = { sessionId: live.rec.id, event: e }
    live.wc.send(AGENT_CHAT_EVENT_CHANNEL, envelope)
  }
}

/**
 * 切模型 / 切强度走的是给 CLI 发 `/model`、`/effort` slash command，CLI 会用一条
 * 普通的助手消息回执（「Set effort level to high (this session only): …」），
 * 一条条铺在对话区里。用户拨一次强度滑块就多出五六条，把真正的对话顶没了。
 * 静默执行 —— 判据、解除路径和为什么不按文案匹配，全在 slashSilence.ts 里写着。
 *
 * 所有会话都多三条（缺陷 B，2026-12-12 先给 Bot，2026-12-13 推到所有会话）：
 * ① 回执只会从 CLI 的输出流来，宿主自己推的事件（打断 / 崩溃补的 turn.done、后台跑完补的 turn.start 等）不吞、也不消耗计数——
 *    回执还没到时按停，补的那个 turn.done 被吞的话这一轮永远结不掉；CLI 自起的那一轮开头被吞，界面一直显示空闲。
 * ② 带了非零用量的 turn.done 一定是真回答：/model、/effort 是 CLI 本地命令、不调模型，回执的 result 用量全是 0
 *    （真 CLI 录的夹具 __fixtures__/claude-background-model.jsonl 第 18 行：num_turns 0、usage 0/0）。
 *    计数多于实际回执（某条 slash 没出 result）时靠它把这一轮结掉，不然 busy 永远不落。不看文案、不分语言。
 *    放过但**不耗计数、不清静默**：CLI 自己先起的一轮（后台跑完）可能赶在回执之前说完，清掉的话后面的回执就漏出来；
 *    多出来的格子由下一次开口（deliverMessage / sendBotAgentMessage 先清残留）或 8 秒截止收掉
 * ③ 被打断的 turn.done（CLI 报错收尾、is_error 的 result，用量可能是 0）不是回执：同样不吞、不耗计数（录像里的回执都是 is_error:false）。
 * 这几条成立的前提是「计数 = 接下来那几个回执」：一轮在跑时切的不当场写（CLI 要等这一轮说完才处理 slash，回执会落在这一轮的结尾），
 * 由 applyParams 记进 slashOwed、这一轮真结束时（handleEvent 末尾）再写
 */
function isSilenced(live: Live, e: ChatEvent, protocolEvent: boolean): boolean {
  if (!protocolEvent) return false
  if (e.k === 'turn.done' && live.silence.turns > 0 && (e.interrupted || (e.usageKnown !== false && (e.usage.inputTokens > 0 || e.usage.outputTokens > 0)))) return false
  const { silenced, next } = shouldSilence(live.silence, e.k, Date.now())
  live.silence = next
  return silenced
}

/** 把 exec 事件喂给事后对比器；终端命令结束且能归属时，补发一条 exec.changes（异步，不拖慢 exec.done 本身）。对比器出任何问题都只是「没有 diff」，不影响会话。 */
function trackShellDiff(live: Live, e: ChatEvent): void {
  if (e.k !== 'turn.start' && e.k !== 'exec.start' && e.k !== 'exec.done' && e.k !== 'turn.done') return
  const cwd = live.rec.cwd
  if (!cwd) return
  if (live.shellDiff && live.shellDiff.cwd !== cwd) live.shellDiff.modified.dispose() // 会话换了目录：旧 tracker 在全局「正在回复」表里的登记要摘掉
  if (!live.shellDiff || live.shellDiff.cwd !== cwd) live.shellDiff = { cwd, tracker: createShellDiffTracker(cwd), modified: createTurnModified(cwd), rules: sessionTurnRules(cwd) }
  const { tracker, modified, rules } = live.shellDiff; feedRules(rules, e, roomTaskExposed.has(live) ? null : (x) => emitEvent(live, x))
  // 「本次修改」（turnModified.ts）：和上面的 diff 各算各的，一边出错不连累另一边。团队空间任务的会话不报文件名
  try {
    if (e.k === 'turn.start') modified.turnStart()
    else if (e.k === 'exec.start') modified.execStart(e.execId, e.kind, e.detail)
    else if (e.k === 'exec.done') modified.execDone(e.execId, e.output)
    else void modified.turnEnd().then((r) => { if (r && !roomTaskExposed.has(live)) emitEvent(live, { k: 'turn.modified', execId: r.execId, files: r.files, ...(r.created.length ? { created: r.created } : {}) }) }).catch(() => {})
  } catch { /* 只是少一行「本次修改」 */ }
  if (e.k === 'turn.done') return
  try {
    if (e.k === 'turn.start') tracker.turnStart()
    else if (e.k === 'exec.start') tracker.execStart(e.execId, e.kind)
    else {
      const execId = e.execId
      void tracker.execDone(execId).then((detail) => { if (detail) emitEvent(live, { k: 'exec.changes', execId, detail }) }).catch(() => {})
    }
  } catch { /* 对比器不能影响会话 */ }
}

/** translator 产出的事件里，session.ready 携带了 CLI 原生的会话/线程 id——
 *  记下来才能在下次 restart 时 --resume 接上（决定 4）。其余事件原样转发，
 *  这不是"判定"，只是把已经发生的事实记进 SessionRecord。
 *
 *  Codex 的 thread.started 没有 model/cwd，codexEvents.ts 特意留空串，注释写着"等
 *  session.ts 用启动参数补齐"——这里补上，不能让这句承诺落空（2026-08-14 全分支评审
 *  I4）。补的是 live.rec 在 restartAndDeliver 里已经写好的、这次真正用来启动这个进程的
 *  参数，不是编造值。`||` 只在 e.model/e.cwd 是空串时才回退，Claude 的 init 事件本来就
 *  带真实值，不会被覆盖。 */
function handleEvent(live: Live, e: ChatEvent, uiOnlyRepair = false, protocolEvent = false): void {
  // Claude 报的权限模式：acceptEdits 是本对话审批卡设的就标上 setHere（只有主进程知道，渲染层不猜；首启 B 期任务 7）
  // Claude 报了别的模式时它会把 live.editsSetHere 清掉
  e = markPermissionMode(e, live)
  if (protocolEvent && live.privateRoleDiagnostics && e.k === 'error') {
    // Unknown native diagnostics can quote prompts/arguments. Keep the failure category and
    // fixed host explanations, never native detail. Does not alter model text or tool output.
    // ACP 会话：这家 agent「没接受角色要的模型」「没有强度设置」「没回应这次切换」几句也是宿主的固定说明（P2b 任务 8；通用的说出是哪家，omp 那句就是上面原文），
    // 没开成时补的「那条没发出去」（omp，2026-12-10）同样
    const own = live.acpTexts
    const fixed = [tm('errCore.chat.personalRoleRestore'), tm('errCore.chat.personalRoleModelRefused'), tm('chat.omp.noProvider'), tm('chat.roleSafety.unconfirmed'),
      ...(own ? [own.roleModelRefused(), own.switchUnanswered(), ...(own.roleEffortDropped ? [own.roleEffortDropped()] : []), ...(own.notSent ? [own.notSent()] : [])] : [])]
    // 「换模型没成」留住前半句、只把对方给的原因换掉：工具栏会自己退回去，得说清是为什么
    const withheld = tm('errCore.chat.personalRolePrivateDiagnostic')
    e = { ...e, message: fixed.includes(e.message) ? e.message : own && e.message.startsWith(own.switchFailed('')) ? own.switchFailed(withheld) : withheld,
      ...(e.failure ? { failure: { cause: e.failure.cause } } : {}) }
  }
  if ((e.k === 'error' && e.fatal) || (e.k === 'turn.done' && e.interrupted)) live.explicitSend?.fail()
  // 后台任务通知引起的空一轮，先于用户消息的回答到达（恢复带未完成后台任务的会话时必现）。
  // 放在最前：它不是本轮结束，不能消耗 slash 静默计数、不能释放派发租约、不能收掉 busy。只记用量。
  if (e.k === 'turn.done' && protocolEvent && !uiOnlyRepair &&
      absorbSelfInitiatedDone({ selfInitiated: e.selfInitiated === true, busy: live.rec.busy === true, selfTurn: !!live.selfTurn, merged: live.merged })) {
    // 不调 captureUsage：它对 turn.done 会 book.finish，等于拿这轮空回复把用户那一轮提前结账。
    // Claude 的 costUsd 是会话累计值，下一个真正的 turn.done 会带上；这里只累加 token 小计。
    live.rec = { ...live.rec, tally: e.usageKnown === false && e.costUsd === undefined ? live.rec.tally : tally(live.rec.tally ?? ZERO_TALLY, e.usage, e.costUsd, pricingModel(live.rec), e.usageKnown) }
    logSession(`吞掉后台通知引起的一轮结束 ${live.rec.role ?? live.rec.id}（用户消息仍在等回答）`)
    scheduleRelease(live) // 共用队列：这个 turn.done 不走到末尾的 queueSee，照样重新判一次（判据不变时什么都不放）
    return
  }
  // 正投的团队消息没写出去：放回收件箱，不当成用户的草稿。常驻进程（非 ACP）在写进去之前，协议流里来的都是上一件事的
  // （刚切过模型，静默回执这会儿才到）：拿它当「没写出去」的话，放回一份、马上又写出去一份，同一条投两遍
  if (live.inboxTurn && !(protocolEvent && !live.acp && live.inboxTurn.at === 'sending') && settleInboxTurn(live, e)) return
  // 这一轮从哪发的（turnOrigin.ts）：一轮结束（含打断、静默回执、只修界面的那种——宁可多清）与致命错误都清空。
  // 放在上面吞空一轮那段之后：被吞掉的不是本轮结束，用户那一轮的来源要留着。放在下面所有 return 之前：哪条路都清得到
  // 同一处：审批工具挂着的卡全按拒绝敲定（permissionPrompt.ts）——一轮都结束了，Claude 不会再等这些答复
  // 翻译器的未结 tool_use 表也一起清（外层 result 自己会清，这里补上补发的 / 打断的 turn.done 与致命错误）
  if (e.k === 'turn.done' || (e.k === 'error' && e.fatal)) { live.turnOrigin = undefined; denyAllPrompts(live.rec.id); live.translator?.resetOpenToolUses?.() }
  // 会话还在表里、且就是这个 Live（P1a 终审遗留，2026-10-23）：stopAgentChatSession / killAgentChatSessionsForWebContents 先删表、drop 摘要，**最后**才停进程——
  // 之后进程 stdout 的尾巴、close 补的 turn.done、异步 exec.changes 仍走到这里，而 transcripts 遇到没见过的会话号会**新建**条目，从此没人 drop。
  // 下面每一处喂 transcripts 的都带这道门（同 emitEvent 喂 chatViews 与下面喂 streamingFlags 的门，终审 F5）
  const current = sessions.get(live.rec.id) === live
  // 静默回执的 turn.done 被吞掉：静默期可能刚结束，共用队列重新判一次（queueReady 看 silence.turns）
  if (isSilenced(live, e, protocolEvent)) { if (e.k === 'turn.done') scheduleRelease(live); return }
  // 征询卡摆出即暂停：这一轮由宿主结束，改写成 pausedForCard（不是中断，spec 5.2）。要在下面的网络记账之前，否则会被当成中断不记成功
  if (e.k === 'turn.done' && live.cardPausing) {
    e = asPausedDone(e)
    live.cardPausing = false
    if (live.cardPauseTimer) { clearTimeout(live.cardPauseTimer); live.cardPauseTimer = undefined }
  }
  if (live.dispatchKey && !uiOnlyRepair && protocolEvent) {
    if(e.k==='error' && !e.kind){const signal=cliNetworkSignal(e.message);if(signal)cliTurnQueue.networkFailure(live.dispatchKey,signal)}
    if(e.k==='turn.done' && !e.interrupted && !live.killing)cliTurnQueue.networkSuccess(live.dispatchKey)
  }

  if (e.k === 'exec.start') {
    // skill 用量统计（2026-10-29）：只数真实进程流里的调用，UI 修复事件 / 重放不算；内部吞异常，不影响会话
    if (!uiOnlyRepair) noteSkillUse({ sessionId: live.rec.id, cli: live.rec.cli, cwd: live.rec.cwd, label: e.label, detail: e.detail, kind: e.kind })
  }
  if (e.k === 'error' && e.fatal && !live.planTurnRecovering) {
    const recovery = planRecovery(live.rec, Date.now())
    if (!recovery || recovery.act === 'give-up') retirePlanTurn(live.rec.id)
  }
  // A dead ACP's UI-only repair receipt does not consume its retained send queue.
  const repairOnly = e.k === 'turn.done' && (uiOnlyRepair || (live.acp?.phase() === 'dead' && !e.meter && !e.interrupted))
  // UI repair must clear busy without announcing completion or consuming ACP's retained queue.
  if (current && !live.rec.owner && (live.rec.roleId==='scout'||live.rec.roleId==='inspector')) {
    if(e.k==='turn.start'||e.k==='user.message'||e.k==='error'&&e.fatal){
      live.roleReportOpen=e.k==='turn.start'||e.k==='user.message';live.roleReportDraft=undefined;live.roleReportReady=undefined
    }
    if(live.roleReportOpen&&protocolEvent&&!uiOnlyRepair&&e.k==='text.done')live.roleReportDraft=e.text.trim()&&Buffer.byteLength(e.text)<=1024*1024?e.text:undefined
    if(e.k==='turn.done'){if(live.roleReportOpen&&protocolEvent&&!repairOnly&&!live.killing&&!live.planTurnSyntheticDone&&!e.interrupted&&!e.pausedForCard&&live.roleReportDraft){
      live.roleReportSeq=(live.roleReportSeq??0)+1;live.roleReportReady={sequence:live.roleReportSeq,text:live.roleReportDraft}
    }live.roleReportOpen=false;live.roleReportDraft=undefined}
  }
  if (repairOnly && e.k === 'turn.done') e = {...e, interrupted:true, usageKnown:false}
  // interrupted describes the outcome, not proof of termination. Only the current
  // protocol stream may release a turn here; synthetic stop waits for owned close.
  if (e.k==='turn.done' && protocolEvent && !repairOnly && !live.planTurnSyntheticDone && !live.acp && !live.killing) finishCliDispatch(live)
  if (!repairOnly) captureUsage(live.rec, e)
  // 插件事件订阅（agent.turn.completed）只给插件范围是 'all' 的会话（终审 B 的 M8）：事件总线按项目广播给所有订阅的插件、不看这条对话接了谁，
  // 第三方会话（allowlist 也一样）的轮次正文不发，免得送到名单外的插件手里
  if (pluginScopeOf(live) === 'all') observePluginTurn(live.rec.id, live.rec.cwd, e)
  if (!repairOnly) observeAssistantTurn(live.rec, e)
  if (hasTimeline(live)) {
    if (e.k === 'turn.start') timelineRuntime.begin(live.rec.id, live.rec.cwd)
    else if (e.k === 'text.done') timelineRuntime.text(live.rec.id, e.text)
    else if (e.k === 'turn.done') timelineRuntime.end(live.rec.id)
  }
  // 对话摘要：**只挂在「一轮一次」的事件上**（text.done / user.message），
  // 不挂 text.delta —— 那个每几十毫秒一次，挂上去这份旁支记录就成了事件流上的热点。
  // 静默期（切模型/切强度的 slash 回执）已经在上面被 return 掉了，不会混进来。
  if (current && e.k === 'text.done') transcripts.push(live.rec.id, 'assistant', e.text, Date.now())
  else if (current && e.k === 'user.message') transcripts.push(live.rec.id, 'user', e.text, Date.now())
  // 新一轮开始 → 清掉上一轮残留的半句。半句改成累加后，被中断（没有 text.done）的那半截不清就会拼在下一轮前面；
  // 电脑端发话不发 user.message（不走上面的 push），所以不能指望 push 清。只在 turn.start 清、不在 turn.done 清：
  // 电脑上被中断的半截回答会留在对话里，这里的旧路径保留它更接近电脑。独立的 if，不挂在下面 team / text.delta 那条 else-if 链上
  if (current && e.k === 'turn.start') transcripts.notePartial(live.rec.id, '')
  // 团队成员：记这一轮最后一段回复，一轮结束时判它是不是在向用户提问（askedUser.ts，团队面板 P1b）
  if (live.rec.owner === 'team') {
    if (e.k === 'turn.start') live.lastReplyText = ''
    else if (e.k === 'text.done') live.lastReplyText = e.text
    noteCut(live, e)
  }
  // **正在说的那半句单独存**（用户实测：手机上不是流式，长回答要干等几十秒）。
  // 上面那段注释说的「不挂 text.delta」对**历史记录**仍然成立 ——
  // 这里存的是**一个会话一格的半句**（逐段累加、封顶 transcript.ts 的 maxText），不是往列表里追加条目：
  // 一个会话最多一格、说完（text.done）/ 新一轮（turn.start）即清，所以它不会把这份旁支记录变成事件流上的热点。
  // （既有缺口：这一句挂在上面团队成员那条 if 的 else 上，团队成员会话从不记半句——旧 transcript 路径看不到它们的流式；chat 路径不受影响）
  //
  // `e.text` 是**增量**（claudeEvents / codexEvents / acp/translator.ts 都只发这一小段），所以累加；2026-10-22 前按全文覆盖，手机上只剩最后一截
  else if (current && e.k === 'text.delta') transcripts.appendPartial(live.rec.id, e.text)
  // 手机对话的「正在说」（chat 的 status.streaming，裁定 R30）：单独一位，不拿半句非空当判据——
  // omp 同一条 message 中途开工具不发 text.done，半句会挂过整个工具运行期（streamingFlag.ts 文件头）。
  // 只给还在表里的会话喂（同 emitEvent 喂 chatViews，终审 F5）：停掉之后补的事件别再把这一位立起来
  if (sessions.get(live.rec.id) === live) streamingFlags.feed(live.rec.id, e)
  // 「此刻在做什么」（给手机的处理中提示）：工具开始写、工具结束 / 开始吐字 / 这一轮结束清。
  // 挂在 exec 事件上，频率是「每次工具调用一次」，不是 text.delta 那种每几十毫秒一次
  if (current && e.k === 'exec.start') transcripts.noteActivity(live.rec.id, e.label)
  else if (current && (e.k === 'exec.done' || e.k === 'text.delta' || e.k === 'turn.done')) transcripts.noteActivity(live.rec.id, null)
  if (current && e.k === 'turn.done') transcripts.noteAwaiting(live.rec.id, null)
  // busy 的唯一来源。**放在 isSilenced 之后是有意的** —— 静默期吞掉的那些
  // turn.start/turn.done 属于 slash 回执（切模型/切强度），不是真的在干活，
  // 不该让面板显示成「在跑」。slashSilence.ts:48-53 明写了这两种事件都会被吞。
  // **后台任务的标记在这里立、在这里清。**
  //
  // 立：exec.start 的 label 就是工具名（toLabel 对这几个是原样返回的），
  //     Workflow / Task / Agent 都是「派出去、自己在后台跑」的东西。
  // 清：下一轮 turn.start —— 它又开始说话了，说明后台那件事回来了。
  if (e.k === 'exec.start' && BG_TOOLS.has(e.label.trim())) {
    live.rec = { ...live.rec, bgTask: true }
  }
  // 工具跑完、结果交回模型的那一下，CLI 把排着的后台通知和宿主写进去的话一并带上。子代理自己里面的不算：主对话没停下来
  if (e.k === 'exec.done' && !e.inner) { live.wakeOwed = false; if (live.merged === false) live.merged = true }
  if (e.k === 'background.tasks') {
    const had = (live.bgOngoing ?? 0) > 0
    live.bgTaskCount = e.tasks.length
    live.rec = { ...live.rec, bgTask: e.tasks.length > 0 }
    // 手机发起、说完了在等后台的那一轮：后台清空（且不在轮次里）开宽限等续轮；宽限里又有后台就接着等
    live.bgOngoing = e.tasks.filter(countsAsOngoing).length
    if (live.bgOngoing > 0) externalRounds.onBackgroundBusy(live.rec.id)
    else if (live.rec.busy !== true) externalRounds.onBackgroundIdle(live.rec.id)
    // 团队成员停着的时候跑完了：马上会自己接着说。还在说话的不在这里管，说完再看（wakeOwed）
    if (live.rec.owner === 'team' && live.rec.busy !== true && had !== live.bgOngoing > 0) awaitWake(live, had ? BACKGROUND_WAKE_GRACE_MS : BACKGROUND_PATIENCE_MS)
  }
  // 后台跑完、CLI 自己起一轮 —— 它不报 turn.start，这里补上，否则这一轮说话时界面仍是「完成」。
  // 只补不在轮次里的。还在说话时跑完的先记着（wakeOwed）：多半随下一次工具来回并进这一轮；正好赶上最后一段话的，说完 CLI 才另起一轮。
  // 我们正在停它（killing）的不补：它临走前照样报「任务停了」、报开头（2026-12-11 实测 2.1.337），当它开口的话，刚说完的一轮后面会多出一轮「被打断」
  if (e.k === 'background.wake') {
    // 通用 ACP 的（continues）不算欠着：它一醒内容当场往外出，赶上我们正要送下一条，就并进那一轮了
    if (protocolEvent && live.rec.busy === true) { if (!e.continues) live.wakeOwed = true }
    else if (protocolEvent && !live.killing) {
      if (e.continues) live.turnOrigin = live.procOrigin
      // 续上的这一轮也要有执行清单轮次（和用户发送路径一样，先开轮次再推 turn.start）：
      // 上一轮 turn.done 已经收掉了轮次，不开的话这一轮里清单工具全报「缺少有效项目或轮次」。见 executionPlanTurns.ts
      if (planAllowed(live) && executionPlanEnabled()) ensurePlanTurn(live.rec.id, () => crypto.randomUUID())
      live.selfTurnStarting = true
      try { handleEvent(live, { k: 'turn.start' }) } finally { live.selfTurnStarting = false }
    }
    return
  }
  if (e.k === 'turn.start') {
    // 用户消息推的 turn.start 会把「CLI 自起的那轮」改成用户的轮次：之后到的 selfInitiated 结束要被吞掉
    live.selfTurn = !!live.selfTurnStarting
    live.stopNoticed = false // 新的一轮：再按停照常说一次（noteStopped）
    if (live.wakeTimer) { clearTimeout(live.wakeTimer); live.wakeTimer = undefined } // 它接着说了
    live.rec = { ...live.rec, busy: true, bgTask: (live.bgTaskCount ?? 0) > 0 }
    // 后台跑完 CLI 续上的那一轮：手机那一轮接着算，等这一轮说完再收
    externalRounds.onTurnStart(live.rec.id)
    live.wakeOwed = false; live.wakeBy = undefined
  }
  else if (e.k === 'turn.done') {
    live.selfTurn = false
    // 手机发起的那一轮在甘特里收尾（含被打断、摆卡暂停；不是手机发起的这里什么都不做）。
    // 说完了但后台还在跑：先不收（电脑上这时是「在跑 · 后台运行中」，渲染层甘特也还开着）；被打断的照常当场收
    externalRounds.onTurnDone(live.rec.id, Date.now(), { background: !e.interrupted && (live.bgOngoing ?? 0) > 0 })
    // 跑完一轮 = 额度刚变过，也正是用户会去瞟一眼额度条的时刻 ——
    // 顺手排一次直连刷新（`/api/oauth/usage`，**不花推理 token**，内部有节流）。
    // 这是「只用 AI 对话、从不开终端」的人拿到**准确**额度的唯一途径：
    // statusline 那条路只存在于交互式 TUI，事件流那条五小时窗口根本不带用量。
    // **加一道门**：这条是 Claude 账号的额度接口，omp 的轮次不该去打它。
    // 判据是 adapter 声明的 quotaSource（Claude / Codex 不声明）。不加门不算事故（内部有节流、没登录会静默返回），
    // 但 Anthropic / OpenAI 的 usage 端点按 IP 限流（omp 自己的源码注释里写着），
    // 同一个 IP 上多一个客户端去打，赔的是 Claude 那半额度条。
    // 两条路互斥：Claude/Codex 走直连接口，omp 走它自己那个短命进程。
    // 都放在这里而不是各自散在两处 —— 「跑完一轮 = 额度刚变过」这个判断只有一个，
    // 分头写迟早有一边漏掉。
    // 2026-11-26（首启 A 期 F8）：直连那条只在 **Claude** 的轮次排 —— 它读的是 Claude Code 的钥匙串项，
    // Codex 跑一轮去读它会凭空弹一次 macOS 授权框（Codex 的额度另有会话日志那条，quotaStore 自己在盯）。
    if (getAdapter(live.rec.cli)?.quotaSource === 'omp-usage') scheduleOmpRefresh()
    else if (live.rec.cli === 'claude') scheduleApiRefresh()
    // 刷板 ②：一轮跑完 = 它多半刚改过文件，板上的「触及」该重算了。
    // 位置在 live.rec 更新之前，但**没关系**：refreshBoard 是 500ms 防抖 + 现算，
    // 真正读会话表是在那之后，读到的一定是更新过的 rec（③ 那处同理）。
    refreshBoard(projectRootOf(live.rec.cwd))
    // 用量在这里收 —— **CLI 只在 turn.done 报一次**，错过就补不回来。
    // 累加规则（token 加、花费取最新）见 shared/teamCost.ts，那是实测出来的。用量未知（usageKnown:false）的一轮 token 不记，
    // 但报了花费照记（通用 ACP agent 只在 usage_update 报美元花费，P2a 任务 3）；只修界面的那种（repairOnly 改成的 false）照旧整轮不记
    live.rec = {
      ...live.rec,
      busy: false,
      tally: e.usageKnown === false && (repairOnly || e.costUsd === undefined) ? live.rec.tally : tally(live.rec.tally ?? ZERO_TALLY, e.usage, e.costUsd, pricingModel(live.rec), e.usageKnown),
      // 跑完一轮 = 上次那场中断真的翻篇了。**账要清** ——
      // 不清的话，一个断过一次、恢复后又跑了几小时的 agent，
      // 下次再断就直接吃到「试到头了」。
      retries: 0,
      ended: undefined,
      // 成员以向用户提问收尾 → 面板标「等你」（审批钩子恒关、成员不能摆卡，这是它唯一能「等你」的方式）。
      // 被打断的那轮不算；用户发下一条消息时清（deliverMessage）
      ...(live.rec.owner === 'team' ? { askedUser: !e.interrupted && endsWithQuestion(live.lastReplyText) } : {})
    }
    // 只读成员（角色卡不许改文件）写不了 findings.md：宿主替它把这一轮最后一段回复存过去（简报里已告诉它这么交活）。
    // 只认「交了结论」的一轮：摆卡暂停、以提问收尾的不存（teamTurnConcluded，readOnlyFindings.ts）
    if (live.rec.owner === 'team' && teamTurnConcluded(e, live.rec.askedUser)) saveReadOnlyFindings(live.rec, live.lastReplyText)
    // 项目协作预算的累计花费（P3 T34）：主进程记、只增不减，会话停了 / 换手 / 重启都不会让「已用」掉回去
    if (live.rec.owner === 'team') noteTeamSpend(projectRootOf(live.rec.cwd), live.rec.id, shownCost(live.rec.tally).usd)
    // 成员这一轮说完了：它若名下有排队的下级，从此不再计占用（sessionBudget.waitingOnChildren）—— 马上试放行一次，
    // 不干等 60 秒那次扫描（真实场景里成员是在这一轮当中调 team_spawn 的，下级排队时它还忙着）
    if (live.rec.owner === 'team') scheduleMemberDrain()
    // 这一轮里交付了：扣着的交付现在送给上级（只读成员的 findings 已在上面代存好）
    if (live.heldDeliver && live.rec.parentId) {
      const item = live.heldDeliver
      live.heldDeliver = undefined
      queueTeamMessage(live.rec.parentId, 'up', item, { merge: true, ready: batchSettled(live.rec.batchId, live.rec.parentId) })
    }
    // 说完了、自己放在后台的命令还在跑（测试、构建）：跑完它会接着说，先不当它停下来了。报错收场的也算（Claude 会话还在，跑完照样叫得醒）；
    // 用户按停、进程没了的会话已经不在，awaitingWake 里挡着。
    // 刚才说最后一段话时才跑完的、或者刚才那一轮是空的：CLI 几毫秒后就自己另起一轮。当它停下的话，会趁空替它交出去半截、或者插进去一句催的
    const ongoing = (live.bgOngoing ?? 0) > 0
    const owed = live.wakeOwed || (e.selfInitiated && e.hollow)
    live.wakeOwed = false
    live.wakeBy = owed ? Date.now() + OWED_WAKE_GRACE_MS : undefined
    if (live.rec.owner === 'team' && (ongoing || owed)) awaitWake(live, ongoing ? BACKGROUND_PATIENCE_MS : OWED_WAKE_GRACE_MS)
    // 写了结论却忘了交付：宿主代发（判据见 proxyDeliver.ts；摆卡暂停、以提问收尾的那一轮不算真结束，同上一个判据）
    if (live.rec.owner === 'team' && live.rec.parentId && teamTurnConcluded(e, live.rec.askedUser)) maybeProxyDeliver(live)
    // 用户在面板 / 手机上答了它的卡、当时它正忙：回应已在用户队列队首（deliverCardAnswer），由末尾 queueSee 排的放行先送
    // 团队消息收件箱：这一轮结束了，排着的交付 / 退回可以投了（还在合并窗口里的等窗口到点）。
    // 隔 300ms：dispatchKey 等投递闸门在这之后才放开；卡片暂停改写成的 turn.done、用户队列里还排着的话（含回应）由 canHostDeliver 挡住——用户的话先到
    // 刚放回的那一箱（back）这时不投：用户按停的、引擎起不来的，马上再投等于没停
    if (live.inbox && live.inboxTurn?.at !== 'back') {
      const due = nextInboxDue(live.inbox)
      if (due !== undefined) scheduleInboxFlush(live, Math.max(300, due - Date.now()))
    }
  }
  // 额度：**这是只用 AI 对话的用户唯一的额度来源**。headless 没有状态栏，
  // statusline 那条路对他们整个不存在（2026-08-22 实测 `claude -p` 不触发）。
  // 事件本身照旧往下发（对话工具栏在用），这里只是顺手抄一份进额度存储。
  if (e.k === 'quota') ingestChatQuota(e, live.rec.accountId)
  if (!uiOnlyRepair) noteLastUsedModel(live, e, { remember: () => remembersParams(live), models: () => catalogNow(getAdapter(live.rec.cli), live.rec.accountId).models, current: () => getPrefs().lastModelChoice, save: (c) => rememberLastModelChoice(c), fallback: () => pricingModel(live.rec) }) // 上轮用过的模型留给新对话（lastUsedModel.ts）
  if (e.k === 'session.ready') {
    // 欠着的那一轮开头了，当 background.wake 办。静默期里的不算：切模型 / 切强度的回执也报这个，之后却没有一轮要结束，当它开口会一直停在「正在处理」
    if (protocolEvent && live.rec.busy !== true && live.wakeBy && Date.now() < live.wakeBy && live.silence.turns <= 0) handleEvent(live, { k: 'background.wake' }, false, true)
    recordAdapterIdentity(live,e.sessionId,{...e,cwd:e.cwd || live.rec.cwd})
    return
  }
  live.switched?.see(e)
  emitEvent(live, e)
  trackShellDiff(live, e)
  if (shouldPauseForCard({ awaitingCardId: awaitingCardOf(live.rec.id), pausedForCardId: live.cardPausedFor, pausing: !!live.cardPausing, busy: live.rec.busy === true, event: e })) pauseForCard(live)
  if (live.ac?.on) trackAutoContinue(live, e)
  if (e.k === 'turn.done' && live.ac?.on && !repairOnly && !live.planTurnSyntheticDone) decideAutoContinue(live, e)
  if (e.k === 'turn.done' && live.bizoneContinue) {
    live.bizoneContinue = false
    // 只在这一轮正常结束时续；被打断、出错收尾的不续（用户按停就是不要它继续）。
    // 摆卡暂停的那一轮也不续：pauseForCard 清过标记，但取消回执之前模型仍可能调 bizone_attach 把它重新立起来
    if (!e.interrupted && !e.pausedForCard && !repairOnly && !live.killing) {
      const origin = spendTurnOrigin(live.rec.id) ?? 'manual'
      const delivery = live.spendDelivery
      setTimeout(() => {
        if (sessions.get(live.rec.id) !== live || !live.acp) return
        if (live.spendDelivery !== delivery || (origin === 'auto' && live.ac?.pausedReason === 'payment')) return
        // 共用队列里排着用户的话（P1b）：用户自己先开口就作废（同字段注释）——这个计时器排在末尾 queueSee 的放行之前，不让路就抢在用户前面
        if (userQueues.get(live.rec.id)?.size()) return
        const text = tm('chat.bizone.continue')
        handleEvent(live, { k: 'user.message', text })
        deliverMessage(live, text, true, undefined, origin, 'host') // 宿主续一句（笔纵按需载入后），不是用户亲手发的
      }, 0)
    }
  }
  if (e.k === 'turn.done') {
    signalPlanStop(live.rec.id)
    queueMicrotask(() => planIdleSink(live.rec.id))
    const turn = activePlanTurn(live.rec.id)
    if (turn && !live.planTurnRecovering) {
      endPlanTurn(live.rec.id, turn.turnId, { interrupted: Boolean(e.interrupted) || repairOnly || Boolean(live.killing) || Boolean(live.planTurnSyntheticDone), pausedForCard: Boolean(e.pausedForCard) })
    }
    // 忙时改过带工具的插件（P2，spec 7.4）：这一轮结束了，同步停掉旧进程，下一条消息带新 MCP 重起；同一 tick 里做，消息不会先打到旧进程。
    // **必须排在 handleEvent 的最后**：stopIdleProcess 会立 killing，放在 endPlanTurn（读 killing 判中断）、bizoneContinue（读 !killing）之前，
    // 这一轮正常结束的执行清单轮次会被记成被打断。进程已经没了（摆卡暂停 / 用户按停的 stopTurnProcess 刚停过）时它是空操作，只把标记清掉
    // omp（ACP）不在这里停：它的 turn.done 是 transport 在 phase 还是 prompting 的循环里发出的，同步 close 会让 onGone 再补一个带错误的 turn.done；
    // 标记留着，下一条消息 deliver 之前由 deliverMessage 的 ACP 分支 close（提示词和工具一起重算）
    if (live.mcpDirty && !live.acp) { live.mcpDirty = false; stopIdleProcess(live) }
    // 这一轮在跑时切的模型 / 强度（applyParams 记的 slashOwed）：这一轮真结束了才写，回执排在这一轮的结束之后，计数吞的正是它们；
    // 排着的下一条由 queueReady 看计数、等回执吞完再放（下面 queueSee 排的那次判断）。只认 CLI 输出流里的结束（宿主补的、只修界面的不算）。
    // 上一行刚停掉的进程（proc 已清、killing 立着）不写：欠账跟着进程丢，新进程按 rec 里的新参数起。
    // CLI 几毫秒后要自己另起一轮（wakeBy）先不写：回执会排在那一轮后面，计数把那一轮的开头吞掉、session.ready 也不再当它开口——留到那一轮的结束再写。
    // 下一条正等着换进程（runtimeStartupId：restart 那支在等准入）也不写：旧进程马上要停，restartAndDeliverNow 会把欠账丢掉
    if (live.slashOwed && protocolEvent && !repairOnly && !live.wakeBy && !live.runtimeStartupId && !live.acp && !live.killing && !live.stoppingProc && live.proc?.stdin) {
      const owed = Object.values(live.slashOwed)
      live.slashOwed = undefined
      for (const line of owed) writeStdin(live, line, undefined, true)
      live.silence = silenceAfterSlash(live.silence, owed.length, Date.now())
      live.silenceProc = live.proc
    }
  }
  // 共用队列（P1b）：**排在整条链的最后**，而且只改状态 + 排一次 setTimeout 0 的放行判断，不在这里投递——
  // 上面的 stopIdleProcess 要先停掉旧进程、omp 的 phase 要先落回 ready（见 queueSee / scheduleRelease 那组的文件头）
  queueSee(live, e)
}

// ─── 持续执行 P2：对话级自动继续（默认关，用户在对话里点了才开；纯决策在 autoContinue.ts）──────────────────────
// 续跑走 deliverExternalMessage：和手机发来的消息同一条路（先推 user.message 让对话里看得见、再送 CLI），不新增第二套投递。
// 互斥：Bizone 续一句 / 用户队列非空 / 摆卡暂停 / 待答卡 时都不续（decideAfterTurn 与下面 setTimeout 里再判一次）。
// 用户点「停止」→ turn.done interrupted → 暂停（reason stopped）；重启后 live.ac 不存在 = 关。
function noteSpendDelivery(live: Live, origin: SpendTurnOrigin): void {
  recordSpendTurn(live.rec.id, origin)
  live.spendHandoff = origin === 'auto'
  live.spendDelivery = {}
  // 五处真写给引擎的地方都经这里：正投的那一箱算它看到了；写出去的是别的话，放回过的那一箱等这一轮说完就能再投
  if (live.inboxTurn) live.inboxTurn = live.inboxTurn.at === 'sending' ? { ...live.inboxTurn, at: 'sent' } : undefined
}

function pauseAutoContinueForSpend(sessionId: string): void {
  const live = sessions.get(sessionId)
  if (!live?.ac) return
  live.bizoneContinue = false
  if (!live.ac.on && live.ac.pausedReason === 'payment') return
  live.ac = { ...live.ac, on: false, pausedReason: 'payment' }
  acStatus(live, 'payment')
}

function acStatus(live: Live, reason?: PauseReason): void {
  const s = live.ac
  emitEvent(live, { k: 'autoContinue.status', on: !!s?.on, rounds: s?.rounds ?? 0, max: toLimits(getPrefs().autoContinueLimits).rounds, ...(reason ? { reason } : {}) })
}

function trackAutoContinue(live: Live, e: ChatEvent): void {
  if (e.k === 'turn.start') { live.acTurn = { progress: false, requests: 1, failed: false, text: '', plan: live.acTurn?.plan ?? null }; return }
  const t = live.acTurn ?? (live.acTurn = { progress: false, requests: 1, failed: false, text: '', plan: null })
  if (e.k === 'exec.start') t.requests++
  else if (e.k === 'text.done') t.text = e.text // 这一轮最后一段回复（lastReplyText 只给团队成员记，这里自己记）
  else if (e.k === 'exec.done' && e.ok && e.kind === 'edit') t.progress = true // 只读调用不算进展
  else if (e.k === 'exec.changes') t.progress = true
  else if (e.k === 'plan.progress') { if (t.plan && e.plan.done > t.plan.done) t.progress = true; t.plan = { done: e.plan.done, total: e.plan.total } }
  else if (e.k === 'error' && e.fatal) t.failed = true
}

function decideAutoContinue(live: Live, e: Extract<ChatEvent, { k: 'turn.done' }>): void {
  const s0 = live.ac
  if (!s0) return
  const t = live.acTurn ?? { progress: false, requests: 1, failed: false, text: '', plan: null }
  const facts = {
    now: Date.now(), interrupted: !!e.interrupted, pausedForCard: !!e.pausedForCard, failed: t.failed, killing: !!live.killing,
    queueSize: userQueues.get(live.rec.id)?.size() ?? 0, hasPendingCard: !!pendingCardOf(live.rec.id), owner: live.rec.owner,
    text: t.text, plan: t.plan, progress: t.progress, tokens: turnTokens(e.usage), requests: t.requests
  }
  live.ac = applyTurn(s0, facts, !!live.acContinuing)
  live.acContinuing = false
  const limits = toLimits(getPrefs().autoContinueLimits) // 每轮现读：用户在设置里改了，下一轮就按新的算
  const d = decideAfterTurn(live.ac, facts, limits)
  if (d.action === 'pause') { live.ac = { ...live.ac, on: false, pausedReason: d.reason }; acStatus(live, d.reason); return }
  acStatus(live)
  if (d.action !== 'continue') return
  const delivery = live.spendDelivery
  setTimeout(() => {
    if (sessions.get(live.rec.id) !== live || !live.ac?.on || live.killing) return
    if (live.spendDelivery !== delivery) return
    // 共用队列里排着用户的话：用户自己先开口就让路（同 bizoneContinue 那段）
    if (userQueues.get(live.rec.id)?.size() || pendingCardOf(live.rec.id)) return
    live.acContinuing = true
    const r = deliverExternalFrom(live.rec.id, tm('chat.autocontinue.text', { n: String((live.ac?.rounds ?? 0) + 1), max: String(limits.rounds) }), 'auto', 'auto')
    if (!r.ok) { live.acContinuing = false; live.ac = { ...live.ac, on: false, pausedReason: 'failed' }; acStatus(live, 'failed') }
  }, 0)
}

/** 用户在对话里开 / 关自动继续。开 = 计数清零、墙钟重新起算；无人值守类（定时 / 团队 / 助理）永远不开 */
export function setAutoContinue(sessionId: string, on: boolean): { ok: boolean; error?: string } {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: '会话不存在' }
  if (live.rec.owner !== undefined) return { ok: false, error: 'owner' }
  if (!on) { if (live.ac) live.ac = { ...live.ac, on: false }; acStatus(live); return { ok: true } }
  live.ac = { ...newAutoContinue(Date.now()), on: true }
  live.acContinuing = false
  acStatus(live)
  return { ok: true }
}

/** spawn 点的 --add-dir：本对话自己的暂存子目录（没有 attachKey、或不是 Claude 就空）；顺手给保留期续一次。
 *  addDirsFor 每次都先把 <key> 里的异物清掉（Windows 上目录只读不生效的主要防线）。
 *  单独成一个函数，是因为 restartAndDeliverNow 被 processHandoff.test.ts 的 vm 沙箱执行——函数体里只多引用这一个标识符，沙箱里补一个桩 */
function attachmentSpawnDirs(live: Live): string[] {
  const key = live.rec.attachKey
  if (!key || live.rec.cli !== 'claude') return []
  const dirs = addDirsFor(stagingRoot(), key, (e) => diag('m', 'attachments', `addDirs: ${e instanceof Error ? e.message : String(e)}（这个会话不带 --add-dir）`))
  if (dirs.length) void getAttachmentService().touchKey(key).catch(() => undefined)
  return dirs
}

/** Claude 走 stdin 送消息用的行格式（spec §A.3 实测确认）。这是 Claude 专有的 wire
 *  format，但只有一个 CLI 声明 stdin:'pipe'，所以不构成"按 cli 分支"——等哪天第二个
 *  stdin:'pipe' 的 CLI 接进来、且格式不一样，这里才需要真正分支，到时候再改。 */
function writeStdin(live: Live, message: string, explicit?: ExplicitSend, hostSlash = false): boolean | void {
  if (!live.proc?.stdin) { explicit?.fail(); return }
  // 对话附件：**本对话自己的**暂存子目录里的图片展开成原生 image 块，其余原样（一个都没展开就还是字符串，线格式与今天逐字相同）。
  // 只认这一个目录：team_send / 手机消息也走这里，按整个暂存根展开就能让它们读到别的对话的副本
  // 整段会话累计的内联额度（见 INLINE_LIMITS.sessionMax*）：每一轮都会带着历史里的图片块重发，攒到请求体上限之后每条消息都会失败
  const content = explicit ? message : buildUserContent(message, keyDirFor(stagingRoot(), live.rec.attachKey), (live.inlineSpent ??= { images: 0, bytes: 0 }))
  // 从这一刻起再有工具来回，才算把这句并进去了。宿主自己写的 /model、/effort 不是谁的话，手上那句并没并照旧
  if (!hostSlash) live.merged = cliReadsAsSlash(content) ? undefined : false
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
  if (explicit) {
    const stdin = live.proc.stdin
    if (stdin.destroyed || stdin.writableEnded || live.proc.exitCode !== null || live.proc.signalCode !== null) { explicit.fail(); return }
    const result = explicit.commit(() => { stdin.write(line) })
    if (result.phase === 'handed-off' && live.personalRoleReceipt) flushPersonalRoleReceipt(live, undefined, true)
    return
  }
  try {
    live.proc.stdin.write(line)
    if (live.personalRoleReceipt) flushPersonalRoleReceipt(live, undefined, true)
    return true // false 的背压返回仍表示字节已进 stdin 缓冲，不是未发送
  } catch {
    // 进程可能正在退出，写入失败不算致命——和 pty.ts 的 pty:write 同样的容错方式
    return false
  }
}

async function resolveAndBroadcastModels(live: Live, adapter: CliAdapter, force = false): Promise<void> {
  const request = (live.modelRequest ?? 0) + 1
  live.modelRequest = request
  const current = (): boolean => sessions.get(live.rec.id) === live && live.modelRequest === request
  await resolveAdapterModels(adapter, (models, modelCatalog) => {
    if (current()) handleEvent(live, { k: 'capabilities', models, modelCatalog })
  }, force, current, live.rec.accountId)
}

/** 新 agent（通用 ACP agent）上次要不要登录 / 配置、报过的模型清单（P2b 任务 4，`userData/acp-state.json`，这份文件的主人是 `acp/acpState.ts`）。
 *  路径由这里注入（acpState.ts 不引 electron）。只有 `makeAcpLive` 对**没有内置身份**的会话往里记；读的是 `listClis()` 的 `AcpCliInfo.authState`
 *  与下面 `auth: 'acp'` 那支模型清单。登录态一变就作废 listClis 的探测缓存（不然界面要等 60 秒才看得到），再看要不要推 agentChat:acpAuthChanged
 *  （先作废再推：收到推送的界面紧接着会重读）；会话每报一次登录态也看一眼 —— 落盘的没变、但它推翻了检测结论时也要推（P2c-2 任务 1） */
const acpState = createAcpStateStore(() => path.join(app.getPath('userData'), 'acp-state.json'), { onAuthChange: (id) => { invalidateCliCache(); noteAcpAuth(id) }, onSessionAuth: (id) => noteAcpAuth(id) })

/** 空态与活跃会话共用探测、缓存、降级；空态不会 spawn 对话进程。 */
async function resolveAdapterModels(
  adapter: CliAdapter,
  publish: (models: import('../../shared/agentChat').ChatModelOption[], state: import('../../shared/agentChat').ModelCatalogState) => void,
  force = false,
  current: () => boolean = () => true,
  accountId?: string
): Promise<void> {
  // 通用 ACP agent（auth: 'acp'）：没有探测接口、也没有兜底清单 —— 上次会话里它自己报过的那份（acp-state.json）→ 空，附说明；
  // 不读 model-catalog.json（一个文件一个主人）。内置三家照旧走下面的三级取值，一个字没变
  if (adapter.auth === 'acp') {
    const entry = acpState.get(adapter.id)
    const r = resolveAcpModels(entry, adapter.displayName)
    publish(r.models, { status: 'ready', source: r.source, note: r.note, ...(r.source === 'cache' && entry ? { updatedAt: entry.at } : {}) })
    return
  }
  // 按账号：落盘缓存键与探测 env 都跟着这个对话的账号走（默认账号两样都与以前逐字相同）
  const catKey = catalogKeyOf(adapter.id, accountId)
  const cached = readCatalog()[catKey]
  const first = resolveModels({ cached: cached?.models, fallback: adapter.capabilities.models, cachedAt: cached?.at })
  publish(first.models, { status: adapter.probeModels ? 'loading' : 'ready', source: first.source, note: first.note, updatedAt: cached?.at })
  if (!adapter.probeModels) return
  try {
    const acctEnv = accountEnvFor(adapter.id, accountId)
    if (!acctEnv.ok) throw new Error(acctEnv.error) // 账号被删了：不悄悄退回默认账号的清单（那是别人的号），走下面的降级提示
    const probed = await adapter.probeModels(hostPaths(), { force, accountEnv: acctEnv.env })
    if (!current()) return
    const r = resolveModels({ probed, cached: cached?.models, fallback: adapter.capabilities.models, cachedAt: cached?.at, emptyIsAnswer: adapter.emptyProbeIsAnswer })
    if (r.source === 'probe') {
      if (r.models.length) writeCatalog(catKey, r.models) // 空清单是答案但不落盘：读回来也会被当坏数据丢掉
      publish(r.models, { status: 'ready', source: 'probe', updatedAt: Date.now() })
    } else {
      publish(r.models, { status: 'error', source: r.source, updatedAt: cached?.at, note: r.note ?? '暂时无法读取模型，请刷新重试' })
    }
  } catch {
    publish(first.models, { status: 'error', source: first.source, updatedAt: cached?.at, note: first.note ?? '暂时无法读取模型，请刷新重试' })
  }
}

/** 读一个 CLI 的模型清单（探测 → 上次探测 → 兜底，等探测结束给最终态）。电脑 agentChat:modelCatalog 与手机共用 */
async function loadModelCatalog(cli: string, force = false, accountId?: string): Promise<import('../../shared/agentChat').AgentChatModelCatalog> {
  let result: import('../../shared/agentChat').AgentChatModelCatalog = { models: [], modelCatalog: { status: 'error', source: 'none', note: 'CLI 不可用' } }
  const adapter = getAdapter(cli)
  if (!adapter) return result
  await resolveAdapterModels(adapter, (models, modelCatalog) => { result = { models, modelCatalog } }, force, () => true, accountId)
  return result
}

/** 同 loadModelCatalog，但至多等 ms 毫秒：没等到就给缓存 / 兜底的清单 + status:'loading'（探测在后台继续，成功会落盘，下一次就是新的）。
 *  手机的几条路都用它（终审 I3）：手机那条查询只有 5 秒超时，而探测最慢要 12–15 秒（omp 起进程、Codex 问 app-server） */
async function loadModelCatalogWithin(cli: string, ms: number, accountId?: string): Promise<import('../../shared/agentChat').AgentChatModelCatalog> {
  const adapter = getAdapter(cli)
  if (!adapter) return { models: [], modelCatalog: { status: 'error', source: 'none', note: 'CLI 不可用' } }
  return raceWithin(loadModelCatalog(cli, false, accountId), ms, () => {
    const now = catalogNow(adapter, accountId)
    return { models: now.models, modelCatalog: { status: 'loading', source: now.source, note: now.note } }
  })
}

let runtimeProcessGeneration = 0
function wireProc(live: Live, proc: ChildProcess): void {
  resetUsageCost(live.rec.id)
  const generation = {}
  live.processGeneration = generation
  const isCurrent = (): boolean => live.processGeneration === generation
  // 释放 dispatch 之后共用队列重新判一次（崩在半路、没有协议 turn.done 时 dispatchKey 只在这里清）
  proc.once('close',()=>{if(live.dispatchProc===proc)finishCliDispatch(live);scheduleRelease(live)})
  // 新进程接上了 —— 上一轮的「是我们杀的」到此为止。
  // 这是第二道保险：万一还有别的路径立了标记却没等到 exit，
  // 也不会连累下一个进程的判定。
  live.killing = false
  // 新进程装配的就是当下的插件列表：旧进程没等到 turn.done 就没了（进程级错误只落 busy、不补 turn.done）时留下的「待重启」标记作废，
  // 否则新进程跑完第一轮会被白白停一次
  live.mcpDirty = false
  ownedSessions.add({
    id: 'agent:' + live.rec.id + ':' + (++runtimeProcessGeneration),
    name: tm('errCore.rt.agentRun', { cli: live.rec.cli }), windowId: live.wcId, kind: 'agent',
    projectId: projectAttribution(live.rec.cwd, loadProjects()),
    completed: new Promise<void>(resolve => { proc.once('close', resolve) }),
    stop: () => {
      if (live.rec.owner === 'bot') noteBotHostStop(live.rec.id) // 宿主主动停：先告诉 Bot，杀进程补出来的 turn.done 才记已停止
      if (isCurrent()) live.killing = true
      stopAgentProcess(proc)
    }
  })
  const diagnostics = createStderrDiagnostics()
  let reportedFatal = false
  let heard = false
  /** 起来以后 stdout 一句没来就没了（Codex 的启动器读不过用户的配置、程序或工作目录不在）：引擎没见过交给它的那一箱团队消息。
   *  改回「还没写出去」，接下来报错 / 收尾时 settleInboxTurn 就会把它放回收件箱 */
  const neverRan = (): void => { if (!heard && live.inboxTurn?.at === 'sent') live.inboxTurn.at = 'sending' }
  proc.stdout?.setEncoding('utf8')
  proc.stdout?.on('data', (chunk: string) => {
    if (!isCurrent()) return
    heard = true
    // 收到输出＝还活着，不是空闲——15 分钟空闲回收判的是「没交互」，一轮长任务
    // 跑再久也不该被当成空闲杀掉，所以每收到一块输出就续一次 lastActiveAt。
    live.rec = { ...live.rec, lastActiveAt: Date.now() }
    feed(live, chunk, (e) => {
      if (e.k === 'error' && e.fatal) reportedFatal = true
      handleEvent(live, e, false, true)
    })
  })
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data', (chunk: string) => {
    if (!isCurrent()) return
    // 原始 stderr 留日志；仅可选 MCP 诊断发非致命提示，不停止/重启进程。
    if (!live.privateRoleDiagnostics) console.error(`[agentChat:${live.rec.id}] stderr`, chunk)
    if (diagnostics.push(chunk) && !live.killing && !reportedFatal) {
      handleEvent(live, { k: 'error', message: '部分 MCP 工具连接失败，相关工具暂不可用。', fatal: false })
    }
  })
  proc.on('error', (err) => {
    if (!isCurrent()) return
    neverRan()
    revokeCapabilitySession(live.rec.id)
    forgetPty(live.rec.id)
    // 进程级错误一定是中断 —— 正常收尾走的是 exit，不走这里
    live.rec = { ...live.rec, alive: false, busy: false, ended: 'interrupted' }
    handleEvent(live, { k: 'error', message: live.privateRoleDiagnostics ? tm('errCore.chat.personalRolePrivateDiagnostic') : err.message, fatal: true })
  })
  proc.on('exit', (code, signal) => {
    if (!isCurrent()) return
    // 这一刻 busy 的那一轮不归这个进程（代码事实 G-4）：restart 已推 turn.start、还在等资源准入，消息还没交给任何进程（runtimePendingMessage 立着），
    // 退出的是上一条收尾中的旧进程——Codex 一条消息一个进程、turn.done 之后才自己退出；改过插件后 stopIdleProcess 停掉的空闲进程同理。
    // 它的退出不是那一轮的结束：不记用量中断、不补 turn.done、不把 busy 落回（那一轮由新进程跑完，起不来时 restartAndDeliver 的 catch 自己补 turn.done）
    const turnElsewhere = live.runtimePendingMessage !== undefined
    if (!turnElsewhere) interruptUsage(live.rec)
    revokeCapabilitySession(live.rec.id)
    forgetPty(live.rec.id)
    live.proc = undefined
    live.slashOwed = undefined // 欠着没写的 /model、/effort 跟着进程丢：下一条起新进程，按 rec 里的新参数起
    // 写进这个进程的 slash 回执不会来了：静默记在它身上就一并结束（不只 busyHere 那支）。否则空闲时死掉，close 那次重判放行时
    // 计数还在、截止未到，排着的下一条要干等到用户再操作
    if (live.silenceProc === proc) live.silence = endSilence()
    scheduleMemberDrain() // 一个名额空出来了：排队的成员可以开工
    briefPusher.touch(live.wcId)
    // busy 一并落回：进程都没了，不可能还在跑一轮。不清的话，崩在半路的会话会
    // 永远停在 busy=true，面板把一个连进程都没有的会话显示成「在跑」。
    // 中断的三条证据，命中任意一条就算 —— 但**前提是这一下不是我们自己动的手**。
    //
    // ① `killing` 为真 → 我们主动 kill（重启 / 空闲回收 / 用户点停），一律不算中断。
    //    没有这个标记的话，`kill()` 和「进程被外部杀掉」在 exit 回调里长得一模一样
    //    （code 都是 null），自动恢复要么永不触发、要么在用户点了「停」之后
    //    还自己爬起来。
    // ② **被信号带走**（signal 非空且不是我们杀的）→ 一定是异常，进程没机会收尾。
    // ③ 退出时 `busy` 还是 true → 话说到一半没的；或者退出码非 0。
    //    Codex 的 exec 跑完一轮正常退出时 busy 已经落回 false、code 是 0，不会误判。
    const selfKilled = live.killing === true
    live.killing = false
    if (!selfKilled && code !== 0) neverRan()
    logSession(
      `进程结束 ${live.rec.role ?? live.rec.id}` +
        `（code=${String(code)} signal=${String(signal)}` +
        ` busy=${String(live.rec.busy)} 后台任务=${live.rec.bgTask ? '有' : '无'}` +
        ` 静默=${Math.round((Date.now() - live.rec.lastActiveAt) / 1000)}s` +
        ` 我们杀的=${selfKilled ? '是' : '否'}` +
        `${turnElsewhere ? ' 下一条在等准入=是（旧进程收尾退出，不算那一轮）' : ''}）`
    )
    const busyHere = live.rec.busy === true && !turnElsewhere
    // turnElsewhere：退出的是上一条已经干净结束的旧进程，它怎么退（信号 / 非零码）都不是那一轮出事——不算中断、不推失败卡。
    // 推了的话 fatal 走到 queueSee → onFatal，把已收下、正等准入的那条放回队首并暂停，而 restart 照样会把它送出去：点「继续」就发两遍（G-4 修复轮）
    const interrupted =
      !selfKilled && !turnElsewhere && (!!signal || busyHere || (code !== 0 && code !== null))
    if (interrupted || busyHere) cancelPluginTurn(live.rec.id)
    if (busyHere) {
      const retries = live.rec.retries
      live.silence = endSilence()
      const recovery = interrupted ? planRecovery({ ...live.rec, alive: false, busy: false, ended: 'interrupted' }, Date.now()) : null
      live.planTurnRecovering = !live.explicitSend && Boolean(recovery && recovery.act !== 'give-up')
      live.planTurnSyntheticDone = true
      handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
      live.planTurnSyntheticDone = false
      live.rec = { ...live.rec, retries }
    }
    // 后台 shell 是这个进程的子进程，进程没了它们也没了 —— 界面不能继续挂着「后台运行中」。
    if (live.bgTaskCount) handleEvent(live, { k: 'background.tasks', tasks: [] })
    live.rec = {
      ...live.rec,
      alive: false,
      busy: turnElsewhere ? live.rec.busy : false, // 等准入的那一轮还在（见上面 turnElsewhere）
      ended: interrupted ? 'interrupted' : 'ok'
    }
    // 刷板 ③：进程没了，板上那行的状态要从「活跃」变成「已停」。
    // 同 ②：防抖 + 现算，所以挂在 rec 更新前后都一样 —— 真正读会话表是 500ms 之后。
    refreshBoard(projectRootOf(live.rec.cwd))
    // 定时任务旁路：进程没了（引擎里已经收尾的运行会忽略这条）
    // 只清没有存档名的内存标记；有存档名的按对话落盘、不随进程退出（Codex 每轮一个进程）
    if (live.rec.owner === 'assistant' || live.rec.owner === 'bot') forgetExternalSession(live.rec.id)
    if (live.rec.owner === 'schedule' && live.rec.scheduleRunId) { try { scheduleSink?.exit(live.rec.id, live.rec.scheduleRunId) } catch { /* 同 emitEvent */ } }
    if (!selfKilled && !turnElsewhere && code !== 0 && code !== null && !reportedFatal) {
      // 带上 stderr 里最后一句原因（2026-09-05：Codex 非 git 目录秒退，原因就在 stderr 里，
      // 界面却只有退出码，用户和我都得靠手动跑命令才知道）
      // Codex：stdout 一句都没报就非零退出（托管启动器合并配置失败、原生进程起不来…），
      // 原因只在 stderr。照样给失败卡片（分类 + 脱敏原文 + 重试），别只剩一条退出码红条。
      handleEvent(live, exitFailureEvent(live.rec.cli, code, live.privateRoleDiagnostics ? '' : diagnostics.reason()))
    }
    // 共用队列：进程没了、killing 刚复位（stopIdleProcess / 空闲回收停的进程也是在这里清的），重新判一次
    scheduleRelease(live)
  })
}

/** restart 分支：无条件先 kill 再 spawn（Ruling 8）。planSend 是纯函数、杀不了进程；
 *  若 alive 因系统休眠等原因滞后，不先 kill 就 spawn 会造成两个进程同时存活、
 *  stdout 都灌进同一个 translator。kill 是幂等的（已经死的进程再 kill 一次没有副作用），
 *  无脑调即可。 */
/** Admission begins only at a transport-ready entry, after resource preparation. */
/** prepare：写出前要先等的（每轮记忆块，prepareTurnMemory 的 ready，永不 reject、最多 TURN_MEMORY_TIMEOUT_MS）。
 *  在占住 dispatchAbort / dispatchPending 之后等：这段里会话照样算「正在等待」，取消（cancelCliAdmission）照常生效，admitCliTurn 见到已取消的信号直接拒 */
async function dispatchCli(live:Live,message:string,start:()=>void,validate:()=>void=()=>{},explicit?:ExplicitSend,prepare?:Promise<void>):Promise<void>{
  // 2026-10-20 去掉了这里原有的「父级或同项目任务仍在执行，暂不接受嵌套派发」拒绝（2026-09-27 cli-dispatch 加的）：
  // 它防的是「父对话占着轮次名额等子任务、子任务等名额」的互等，**而轮次队列早已不按并发数放行**
  // （cliTurnQueue.setLimit：running turns never gate new sends，只按间隔错开启动），互等不可能发生；
  // 留着它的唯一效果是：主对话在一轮中途调 team_spawn（真实用法）时，同目录的成员全部起不来，
  // 兄弟成员之间也互相挡（团队面板 P1a 真机验收 P6 / P8 实测）。别加回来；要限制并发走 memberQueue（会话名额）。
  if(live.dispatchAbort||live.dispatchKey)throw Error('当前会话已有等待或运行任务')
  const generation=(live.dispatchGeneration??0)+1;live.dispatchGeneration=generation
  const controller=new AbortController()
  live.dispatchAbort=controller
  live.dispatchPending=message
  live.dispatchExplicit=explicit
  const publish=()=>{
    const entry=cliTurnQueue.snapshot().find(e=>e.sessionId===live.rec.id)
    emitEvent(live,{k:'dispatch.status',generation,queued:entry?.state==='queued',position:entry?.position??null,network:cliTurnQueue.networkStatus()})
  }
  const unsubscribe=onCliDispatchChange(publish)
  try{
    if(prepare)await prepare
    await admitCliTurn({sessionId:live.rec.id,windowId:live.wcId,name:tm('errCore.rt.agentTask',{cli:live.rec.cli}),projectId:projectAttribution(live.rec.cwd,loadProjects())??live.rec.cwd,signal:controller.signal,
      cancelRunning:()=>{if(live.rec.owner==='bot')noteBotHostStop(live.rec.id);interruptManagedTurn(live.rec.id)},start:key=>{
        if(live.wc.isDestroyed()||sessions.get(live.rec.id)!==live)throw Error('会话已关闭')
        validate() // preparation can go stale while waiting; preserve unsent input on refusal
        live.dispatchKey=key;live.dispatchPending=undefined;live.dispatchAbort=undefined
        emitEvent(live,{k:'dispatch.status',generation,queued:false,position:null})
        live.rec={...live.rec,lastActiveAt:Date.now()}
        if (!explicit) handleEvent(live,{k:'turn.start'})
        try{start();if(!live.acp&&live.dispatchKey===key)live.dispatchProc=live.proc}catch(error){finishCliDispatch(live,key);throw error}
      }})
  }finally{
    unsubscribe()
    if(live.dispatchAbort===controller)live.dispatchAbort=undefined
    emitEvent(live,{k:'dispatch.status',generation,queued:false,position:null})
  }
}
function finishCliDispatch(live:Live,expectedKey=live.dispatchKey):void{
  if(live.dispatchKey!==expectedKey){if(expectedKey)cliTurnQueue.finish(expectedKey);return}
  const key=live.dispatchKey;live.dispatchKey=undefined;live.dispatchProc=undefined;live.merged=undefined
  if(key)cliTurnQueue.finish(key)
}
function cancelCliAdmission(live:Live):void{
  if(!live.dispatchAbort)return
  live.dispatchAbort.abort();live.dispatchAbort=undefined
  const message=live.dispatchPending;live.dispatchPending=undefined
  if(live.runtimePendingMessage===message)live.runtimePendingMessage=undefined
  if(message!==undefined&&!live.dispatchExplicit)handleEvent(live,{k:'message.unsent',text:message,reason:'已取消等待调度，本次消息未发送。'})
}
let runtimeStartupSequence = 0
function cancelRuntimeStartup(live: Live): void {
  cancelCliAdmission(live)
  const id = live.runtimeStartupId
  live.runtimeStartupId = undefined
  if (id) cancelSessionStart(id, live.wcId)
  scheduleMemberDrain() // 排队中被叫停的成员出队
  const pending = live.runtimePendingMessage
  live.runtimePendingMessage = undefined
  if (pending !== undefined && !live.explicitSend) handleEvent(live, {k:'message.unsent',text:pending,reason:'已取消等待，本次消息未发送。可恢复草稿后手动发送。'})
}
/** turnOrigin：这一轮从哪发的（turnOrigin.ts）。**必填、不给默认值**——漏传在 typecheck 暴露，不会静默落成哪个来源 */
/** memPrep：deliverMessage 取的每轮记忆块（prepareTurnMemory）——dispatchCli 等它落定，写出时只拼进发给引擎的那份；runtimePendingMessage 仍是原文 */
function restartAndDeliver(live: Live, opts: StartOpts, message: string, hint: string | null = null, explicit: ExplicitSend | undefined = undefined, origin: SpendTurnOrigin = 'manual', turnOrigin: TurnOrigin, memPrep: TurnMemoryPrep | null = null): AgentChatSendResult {
  if (live.acp) return restartAndDeliverNow(live, opts, message, hint, explicit, origin, turnOrigin)
  if (live.runtimeStartupId) return {ok:false,error:'当前消息正在等待资源，请等待或取消'}
  const id = 'agent-start:' + live.rec.id + ':' + (++runtimeStartupSequence)
  live.runtimeStartupId = id
  live.runtimePendingMessage = message
  const startWhenReady = async (): Promise<void> => {
    // 团队成员先等名额（本机档位满了就排队，绝不为它停用户的对话；见 memberQueue）
    await waitMemberSlot(live, () => live.runtimeStartupId === id)
    while (live.runtimeStartupId === id && sessions.get(live.rec.id) === live && !live.wc.isDestroyed()) {
      try {
        if (explicit && !explicit.validate()) throw Error(tm('errCore.chat.explicitSendStopped'))
        await startManagedSession({id,windowId:live.wcId,name:tm('errCore.rt.startOf',{name:live.rec.cli}),interactive:live.rec.owner!=='schedule', // 用户亲手发的消息：控制面，只在严重压力下等；定时任务无人值守，压力下让路
          projectId:projectAttribution(opts.cwd,loadProjects()),cost:{cpu:7,memoryBytes:512*1024**2},
          start:async signal=>{
            if (signal.aborted || live.wc.isDestroyed() || sessions.get(live.rec.id) !== live || live.runtimeStartupId !== id) throw Error('对话启动已取消')
            if (explicit && !explicit.validate()) throw Error(tm('errCore.chat.explicitSendStopped'))
            // 会话预算（档位 P3）：准入已过、真正起进程之前收超额的闲置会话（不在准入前白杀）；定时任务起的不触发。
            // 团队成员也不触发：它是等到名额才放行的，不该再为它去停用户的对话（pickToReap 本身也不计成员超额）
            if (live.rec.owner !== 'schedule' && live.rec.owner !== 'team') reapOverBudget('start')
            const cancelDispatch=()=>cancelCliAdmission(live)
            signal.addEventListener('abort',cancelDispatch,{once:true})
            try { await dispatchCli(live,message,()=>{
              live.runtimePendingMessage=undefined
              const result=restartAndDeliverNow(live,opts,memPrep?memPrep.wrap(message):message,hint,explicit,origin,turnOrigin)
              if(!result.ok)throw Error(result.error)
              memPrep?.delivered()
            },()=>{
              if (signal.aborted || live.wc.isDestroyed() || sessions.get(live.rec.id) !== live || live.runtimeStartupId !== id) throw Error('对话启动已取消')
              if (explicit && !explicit.validate()) throw Error(tm('errCore.chat.explicitSendStopped'))
              if(live.rec.owner==='bot'&&!botSessionCurrent(live.rec.id))throw Error(tm('errCore.chat.explicitSendStopped'))
              revalidateInteractiveSessionStart()
            },explicit,memPrep?.ready) } finally {signal.removeEventListener('abort',cancelDispatch)}
            const proc = live.proc
            if (!proc) throw Error('对话进程未启动')
            if (live.switchStart) switchSent(live, proc.pid) // 换 agent：到这里消息才真的写给了新进程
            return {value:undefined,completed:new Promise<void>(resolve=>{proc.once('close', resolve)})}
          }
        })
        return
      } catch (error) {
        // No payload entered the transport. startManagedSession has released its
        // old lease; requeue through the same gate without timeout or model retry.
        if (!(error instanceof SessionStartupDeferred)) throw error
      }
    }
  }
  void startWhenReady().catch(error=>{
    explicit?.fail()
    if(live.runtimeStartupId!==id || sessions.get(live.rec.id)!==live)return
    if (live.switchStart) { switchFailed(live, startupFailure(error).message); return }
    // 补 turn.done 时保住 retries：handleEvent 的 turn.done 分支会清零，那是给「真跑完一轮」用的；
    // 启动失败不算，清了自动恢复就永远数不到「试到头」（2026-09-14 审查）。
    const retries=live.rec.retries
    live.rec={...live.rec,busy:false}
    const recovery = planRecovery({ ...live.rec, alive: false, ended: 'interrupted' }, Date.now())
    live.planTurnRecovering = !live.explicitSend && Boolean(recovery && recovery.act !== 'give-up')
    const failure = startupFailure(error)
    if (live.privateRoleDiagnostics && failure.fatal) failure.message = tm('errCore.chat.personalRolePrivateDiagnostic')
    const pending = live.runtimePendingMessage
    live.runtimePendingMessage = undefined
    const refused = live.inboxTurn?.at === 'sending' && !botAway(live) // 投的是团队消息：不还给输入框，原因走下面那条错误说
    if (pending !== undefined && !explicit) handleEvent(live,{k:'message.unsent',text:pending,reason:failure.message})
    live.planTurnSyntheticDone = true
    handleEvent(live,{k:'turn.done',interrupted:true,usageKnown:false,usage:{inputTokens:0,outputTokens:0}})
    live.planTurnSyntheticDone = false
    live.rec={...live.rec,retries}
    if (pending === undefined || refused) handleEvent(live,{k:'error',...failure})
    // 进日志：启动前就被拒（准入 / 派发闸）的原因原来哪儿都看不到（团队面板 P1a 排「成员起不来」时补的）
    logSession(`启动失败 ${live.rec.role ?? live.rec.id}：${live.privateRoleDiagnostics ? failure.message : error instanceof Error ? error.message : String(error)}`)
  }).finally(()=>{if(live.runtimeStartupId===id)live.runtimeStartupId=undefined})
  return {ok:true}
}
/** 云执行这一轮发给模型的说明（`cloud.text`）只在 cloudTurn.ts 拼一份：Codex 走 `-c instructions=`（一次起一个进程，天然每轮新鲜）；
 *  Claude / omp 的进程常驻、没有可重用的系统提示入口，每轮和用户消息拼在一起发（下面两处 writeStdin、`live.acp.deliver` 调用点）。 */
function restartAndDeliverNow(live: Live, opts: StartOpts, message: string, hint: string | null = null, explicit: ExplicitSend | undefined = undefined, origin: SpendTurnOrigin = 'manual', turnOrigin: TurnOrigin): AgentChatSendResult {
  if (explicit && !explicit.validate()) return { ok: false, error: tm('errCore.chat.explicitSendStopped') }
  // Freeze only after runtime/dispatch admission. Clicking while busy changes the next turn.
  opts = { ...opts, cloudPreferred: live.rec.cloudPreferred === true }
  let cloud: ReturnType<typeof beginCloudTurn> // 默认机器 + 这条原文里 @ 的机器（deliverMessage 现算后经 opts.cloudMentioned 带来）
  try { cloud = beginCloudTurn(cloudExecution(), live.rec, { cwd: opts.cwd, mentioned: opts.cloudMentioned ?? [], writable: live.rec.roleBounds?.caps?.write !== false && opts.sandbox !== 'read-only', open: () => cloudChannelOpen(live.rec) }); live.cloudTools = !!cloud }
  catch (error) { return cloudRefusal(error) }
  // **必须在下面那句 kill 之前**：ACP 那条路自己决定怎么收尾旧进程
  // （先发 session/close 再 kill），被这里裸 SIGTERM 掉的话 close 永远没机会发，
  // omp 那一轮可能没写进会话文件，resume 接回来就缺一段。
  // 唯一会走到这里的是 recoverInterrupted（团队自动恢复）—— 一期 omp 不是团队成员，
  // 实际不触发；留着是保险，且它是 if-return，Claude 的装 hook / spawn / writeStdin 全在它之后。
  if (live.acp) {
    // omp 是常驻进程，--append-system-prompt 只在启动那一刻生效（见 roleContract 的同类注释）；
    // 云约束必须跟着每一条用户消息一起发，否则中途开云执行、或进程复用了更早一次的启动，
    // 模型这一轮根本看不到这段约束。显式发送（explicit）跳过它：那条路发的是用户已经预览过的冻结原文。
    live.acp.deliver(outboundText({ message, explicit, cloud: cloud?.text ?? null, hint }), explicit, () => {
      noteSpendDelivery(live, origin)
      live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin) // 真写出去了才记这一轮的来源（turnOrigin.ts）
      live.procOrigin = mergeOrigin(live.procOrigin, turnOrigin)
      if (live.personalRoleReceipt) flushPersonalRoleReceipt(live, undefined, true)
      if (hint) live.planResumeHinted = true // 同 deliverMessage：真写出去才算提示过
    }, message)
    return { ok: true }
  }
  // **只有真的有进程要杀时才立这个标记。**
  // 写成无条件 `live.killing = true` 会留下一个永久为真的标记：
  // proc 已经是 undefined（会话刚建、或已被空闲回收）时 kill() 根本不发生，
  // 也就没有 exit 事件来清它 —— 于是**之后那个进程无论怎么没的，都会被当成
  // 「我们自己杀的」**，自动恢复永远不触发。2026-08-20 端到端验证时抓到：
  // kill -9 掉 agent 的进程，面板照样记成 ended:'ok'。
  forgetPty(live.rec.id) // replacement retires the old secret credential immediately
  live.processGeneration = {} // retire old callbacks even if the replacement fails to spawn
  if (live.proc) {
    live.killing = true
    stopAgentProcess(live.proc)
  }
  live.proc = undefined
  // 旧进程上欠着没写的 /model、/effort 不补，丢之前把 rec 里的新值盖到这次起进程的参数上：opts 是 planSend 当时算的，
  // 等准入期间切的只进了 rec 和欠账，不盖的话新进程按旧 --model / --effort 起，下面 spawn 处还会拿 opts 把 rec 回写成旧值。
  // 只盖欠着的那几项；欠账在这之前已被别处丢掉的（等准入时旧进程先退出了），这里看不到，仍按 opts 起
  const owed = live.slashOwed
  if (owed) opts = { ...opts, ...('/model' in owed ? { model: live.rec.model } : {}), ...('/effort' in owed ? { effort: live.rec.effort } : {}) }
  live.slashOwed = undefined
  if (live.bgTaskCount) handleEvent(live, { k: 'background.tasks', tasks: [] }) // 旧进程的后台命令跟着没了。它自己也会报一句，可那时已经换代，当旧话丢了

  const failStart = (message: string): AgentChatSendResult => {
    revokeCapabilitySession(live.rec.id)
    forgetPty(live.rec.id)
    live.processGeneration = {}
    const failedProc = live.proc
    live.proc = undefined
    stopAgentProcess(failedProc)
    live.rec = { ...live.rec, alive: false, busy: false, ended: 'interrupted' }
    handleEvent(live, { k: 'error', message, fatal: true })
    return { ok: false, error: message }
  }
  try {
    const adapter = getAdapter(live.rec.cli)
    // 多账号：这段会话绑定的账号如果已经不在登记表里（被删了），不能悄悄退回默认账号用别人的号 → 直接起不来并说明
    const acctRun = accountEnvFor(live.rec.cli, live.rec.accountId)
    if (!acctRun.ok) return failStart(tm('errCore.accounts.unknown'))
    if (!adapter) {
      return failStart(tm('errCore.chat.unknownCli', { cli: live.rec.cli }))
    }

    // hook 脚本万一要靠兜底（本 app 自带的 Electron 二进制）跑，才需要 ELECTRON_RUN_AS_NODE。
    // 算一次，装 hook 用的 hookCommand() 和下面 spawn 的 env 共用同一个值——不重复探测
    // fs.existsSync，也不会出现"装 hook 时判定用了兜底、spawn 时却没注入"这种不一致
    // （2026-08-14 全分支评审 I3：这里原来无条件注入，会经 CLI 进程一路"传染"给 agent 在
    // 这个会话里跑的每一条 Bash——包括这个仓库自己的 `npm run dev`，会被静默拉成纯 Node
    // 模式，永远不开窗口。照抄 mcpBridge.ts 的 runnerFor()：只在真的命中兜底分支时才注入）。
    const hookNodeBin = nodeBinForHook()

    // 要不要装 PreToolUse hook，由 adapter 自己声明用哪种审批机制决定——不是拿
    // capabilities.approval.length>0 当"装 Claude 的 hook"的开关（2026-08-14 全分支评审
    // I6 第 2 点：那把"能不能逐次审批"和"用不用 Claude 的 hook 机制"混成了一个布尔。
    // 以后 Codex app-server 落地会声明 approval:['exec']，但它的审批握手走自己的协议，
    // 不该被这个判据误当成"要装 Claude 的 hook"）。装不上不阻断会话启动，但必须让用户
    // 看见"这次没有保护"——fail open 不能是静默的，见 installApprovalHook 文件头。
    if (adapter.approvalHook === 'claude-pretooluse') {
      if (opts.skipApprovalHook) {
        // 用户明确表达过"这个会话不要这条 hook"，不是装不上——但对他来说结果是一样的：
        // "这次会话没有审批保护"，所以复用装不上时的同一条事件路径通知他，不新造机制
        // （Ruling 14"告知而非阻断"同样适用：哪怕是他自己选的，也不能因此就默不作声，
        // notice 该出现的地方还是要出现）。
        //
        // 措辞要同时对得上两条来路，别再写死"你选择了这次不安装"：
        //   ① 起会话时在询问卡片上点了「这次不装，直接开始」（Ruling 15 划给 B 的那条）；
        //   ② 会话中途点了工具栏的「卸载」——2026-08-17 最终评审 I1 之后，卸载会把该 cwd
        //      下的活会话一并置为 skipApprovalHook，于是也会走到这里。
        // 末句也不再承诺"随时可以在工具栏重新开启"：工具栏在未安装状态下并没有开启入口，
        // 那是一句用户照做不了的话（这条 hook 的安装入口目前只有节点第一条消息的询问卡片）。
        // **不推 notice。** 2026-08-17：审批保护改成设置里的一个开关、默认关闭，
        // 于是 skipApprovalHook 从「用户明确拒绝过」变成了「这个功能本来就没开」——
        // 那是默认状态，不是需要每次会话都通报一次的事件。原来这里会推一条
        // 「本次会话未开启审批保护」，默认关之后每起一次会话就冒一条，正是用户
        // 要求「不要出现在对话框中」的那类噪音。开关本身在设置面板里写明了含义。
        //
        // **下面那条 notice 保留**，两者语义完全不同：这里是"没开这个功能"，
        // 下面是"你开了、但没装上"——后者是"你以为受保护、其实没有"，
        // 必须让人看见（Ruling 14「告知而非阻断」针对的正是那种情况）。
      } else {
        const hook = installApprovalHook(live.rec.cwd, hookNodeBin)
        if (!hook.ok) {
          handleEvent(live, {
            k: 'error',
            fatal: false,
            message: `本次会话未能开启审批保护：工具调用将不再等待你的确认、按默认权限直接执行（${hook.reason ?? '未知原因'}）`
          })
        }
      }
    }

    // 写守卫的 `--settings` 文件在 `agentChat:start` 起会话那一刻生成过一次，用的是
    // **那时**算出的 nodeBin；这里的 `hookNodeBin` 是**这次 spawn**重新探测的结果
    // （2026-09-06 评审 Important）：两者理论上可能不一致——比如上次探测到系统 node、
    // 这次那个路径被卸载/改名，兜底成了本 app 的 Electron 二进制——不一致时文件里的
    // `command` 还指着旧的 nodeBin，跟这次 spawn 到底有没有注入 `ELECTRON_RUN_AS_NODE`
    // 对不上，守卫子进程可能用错误的方式被拉起（轻则报错、重则静默不产出任何响应，
    // 等价于空转）。跟 `installApprovalHook` 每次 spawn 都重写命令一致，这里也每次
    // spawn 都用当次的 `hookNodeBin` 整份重写——`ensureWriteGuardSettings` 是幂等的
    // 纯覆盖，重写一次的开销可以忽略。写失败按非致命通知处理而不是让整个 restart
    // 失败：这份文件在起会话时已经写成功过一次（`opts.writeGuardSettings` 才会有值），
    // 这里失败只表示"可能用着上一次的 nodeBin"，不是"完全没有第二道闸"。
    // 按路径模式（连了只读知识库，Task 11）：同理用当次 hookNodeBin 重写那份 kb-guard 文件；文件名按内容哈希，
    // node 路径变了文件名也会变，所以要把新路径交给 adapter（kbSettingsPath → 下面的 claudeSettings）。
    const restartPlan = opts.writeGuardSettings ? guardSettingsPlan(live.rec.cli, opts.roleBounds) : null
    const kbGuard = restartPlan?.kind === 'kb' ? restartPlan.guard : null
    let kbSettingsPath: string | undefined
    if (opts.writeGuardSettings) {
      try {
        if (kbGuard) kbSettingsPath = ensureKbGuardSettings(hookNodeBin, kbGuard)
        else ensureWriteGuardSettings(hookNodeBin)
      } catch (e) {
        handleEvent(live, {
          k: 'error',
          fatal: false,
          message: kbGuard
            ? tm('errCore.chat.kbGuardRefresh', { reason: e instanceof Error ? e.message : String(e) })
            : `写守卫文件更新失败，这次会话可能仍在用旧的 node 路径：${e instanceof Error ? e.message : String(e)}`
        })
      }
    }

    // MCP 配置**在这里现算**，不进 SessionRecord：它不是「这个会话选的」，
    // 是「这台机器此刻装没装、用户关没关」。restart 也走这一句，所以用户在
    // 「扩展能力」里关掉 MCP 之后，下一条消息触发的 restart 就跟着不带工具了。
    // `pluginMcp` 只有 Codex 会用（它不吃 mcpConfigPath 那份 JSON，见 codexAddServerArgs）。
    // 另外两家照旧从那份 JSON 里拿同一个 server —— **同一个来源函数**，不会两边不一致。
    // 已接插件逐个装配，缺失 / 停用 / 撞名 / 配置无效的跳过（不抛，对话照常起），跳过结果记在 live.pluginSkipped 给状态事件用、变了当场重发状态。
    // **这个拼装点只扫一次插件盘**（assemblePlugins）：专线、装配、执行清单开关、绑定行、其余插件表都出自同一份快照，旧拼装与影子对账共用
    const { installed: pluginList, focus, servers: sessionMcp, bizone, bound, unbound } = assemblePlugins(live)
    if (cloud && focus) return failStart(tm('cloud.error.unsupported'))
    // 续发时模块可能刚被启用：角色过滤必须认识本次实际装配的服务器，
    // 不能沿用首轮的 known 清单，否则新增服务的 deny 会被当作不存在而丢弃。
    const knownMcpServers = live.rec.cli === 'codex'
      ? [...new Set([...codexServers(), ...sessionMcp.filter(s => !s.nativeRemote).map(s => s.name)])]
      : opts.knownMcpServers
    // Claude 会话级 --settings：写守卫 + skill 自动发现开关 + 征询卡暂停钩子合成**一份**（--settings 只能传一次）。失败不阻断会话：
    // 写守卫那份在起会话时已经写成功过（fail-closed 在 start 那里），这里失败只退回「只附写守卫」，并告诉用户这次哪些没生效。
    let claudeSettings: string | undefined = kbSettingsPath
    if (live.rec.cli === 'claude') {
      try {
        claudeSettings = ensureClaudeSessionSettings(opts.writeGuardSettings ? hookNodeBin : null, opts.hiddenSkillNames ?? [], kbGuard, hookNodeBin, live.rec.owner === 'bot')
      } catch (e) {
        handleEvent(live, {
          k: 'error',
          fatal: false,
          message: tm('errCore.chat.sessionSettings', { reason: e instanceof Error ? e.message : String(e) })
        })
      }
    }
    // 旧拼装（实际送给 CLI 的）：能力块 + 时间线 + 执行清单 + 绑定插件的触发语。分开算，总纲领影子模式要分别对账。
    const timelineText = hasTimeline(live) ? timelineGuidance('eas:timeline') : ''
    const executionPlanText = executionPlanGuidance(planAllowed(live) && executionPlanEnabled(pluginList) && focusKeeps(focus, 'execution-plan'))
    // 已接插件的 useWhen / cannotDo（X1）：总纲领 on 之前只有宿主在这里加才会生效，见 pluginDeclGuidance.ts
    // bound（绑定行：剔除缺失 / 停用 / 被装配跳过的）与 unbound（其余插件表：非后台会话才有、剔除已接的）的取法都在 assemblePlugins
    const pluginDeclText = pluginDeclGuidance(bound, live.rec.cli, capabilityGuidanceEnabled(), unbound, { declined: live.rec.declinedPluginIds, cards: chatCardsEnabled() })
    const capabilityGuidance = [sessionCapabilityGuidance({ focus, cards: live.rec.owner !== 'schedule', assistant: live.rec.owner === 'assistant', ...(bizone ? {} : { noImage: true }) }), timelineText, executionPlanText, pluginDeclText].filter(Boolean).join('\n')
    // 总纲领影子模式：只往本机日志写对账，不使用返回值、不改上面任何一个字符串（charterMode 默认 legacy 时什么都不做）
    charterShadowChat({
      sessionId: live.rec.id, cli: live.rec.cli, askFirst: opts.askFirst === true, capabilityGuidance,
      timeline: timelineText, executionPlan: executionPlanText,
      role: { contract: opts.roleContract, boardText: opts.boardText, roleDocs: opts.roleDocs },
      pluginIds: bound.map((p) => p.id), routes: () => unbound && chatCardsEnabled() ? routesFor(bound, live.rec.cli, unbound, live.rec.declinedPluginIds) : '', bizoneOnDemand: false
    })
    const cloudGuidance = cloud?.text
    // 审批工具（首启 B 期任务 5）：claude、装配了 eas-term、不是团队 / 定时 / 助理、不是合并官、CLI 合约认得这个参数——五个都满足才拼。
    // 新进程起来前，旧进程留下还挂着的审批卡一律按拒绝敲定（旧进程已经不在等了）；翻译器跟着 Live 走、不随进程重建，旧进程没等到结果的 tool_use 一并清掉
    denyAllPrompts(live.rec.id); live.translator?.resetOpenToolUses?.()
    const permissionPromptTool = permissionPromptArgFor({ cli: live.rec.cli, servers: sessionMcp, owner: live.rec.owner, role: live.rec.roleId, botInteractive: live.rec.owner === 'bot' && botSessionCurrent(live.rec.id) })
    live.promptToolOn = !!permissionPromptTool
    live.editsSetHere = false // 新进程：上一个进程里审批卡设的 acceptEdits 已经随进程没了（首启 B 期任务 7）
    const built = adapter.buildArgs({
      ...opts,
      cloudGuidance,
      claudeSettings,
      desktopTools: !live.rec.owner && getPrefs().experimentalDesktopControl !== false,
      knownMcpServers,
      mcpConfigPath: agentMcpConfigPath(live.rec.pluginIds, live.rec.id, sessionMcp),
      sessionMcp,
      capabilityGuidance,
      addDirs: attachmentSpawnDirs(live),
      waitsForUser: live.rec.owner === 'bot', // Bot 派真成员要等用户点确认卡（最多 9 分钟），Codex 自己的工具超时不能先到
      permissionPromptTool // 显式写（含 undefined）：盖掉 opts 里任何来路的同名字段，只认这里现算的
    })
    if(live.rec.roleId){
      if(live.rec.roleId==='merger'&&live.rec.cli==='claude')built.args.unshift('--tools','Read,Glob,Grep')
      // 第四个参数只用来得出「这条对话是不是隔离在独立分支上」（会话目录是不是某个已登记项目的工作树），面板据此如实显示能不能写到主工作区 / 自己提交
      live.rolePendingPolicy=launchedRoleAccess(live.rec.cli as HarnessId,built.args,!!opts.writeGuardSettings,{cwd:opts.cwd,projects:loadProjects()})
      if(opts.roleBounds?.caps?.requireLocalReadOnly && live.rolePendingPolicy.localSandbox!=='read-only')throw Error(tm('chat.roleSafety.unsupported'))
      live.roleLaunchReceipt=undefined
    }
    // stdin:'ignore' 的 CLI（目前是 Codex）没有活跃的 stdin 通道，prompt 只能是位置参数，
    // 追加在 buildArgs() 已经拼好的 args 末尾——见文件头说明，这是能力位驱动而非 CLI 分支。
    // 消息前的 `--` 见 promptArgs.ts：以 -c / -p 开头的消息不能被启动器当成参数
    const args = built.stdin === 'ignore' ? withPositionalPrompt(built.args, outboundText({ message, explicit, hint, handoff: live.switched && ((m) => live.switched!.wrap(m, positionalRoom(built.args, m))), card: (m) => withChatCardPreference(live, m) })) : built.args

    // 契约对不上时悄悄换回用户自己装过、我们验过能用的那个版本（cliContract 的回退候选）。
    // 只影响这一个进程：用户终端里的 `claude` 仍指向他自己的最新版，我们不碰他的软链。
    // 拿不到候选就是 null，照常用 PATH 里那个 —— 回退失败绝不能变成「起不来」。
    const fb = fallbackBinFor(live.rec.cli)
    if (fb) logSession(`[cliContract] ${live.rec.cli} 契约对不上，这次会话改用验过能用的 ${fb.version}`)
    const bin = fb?.bin ?? built.bin
    // 顺手（节流、异步）复查一遍契约，结论给下一次会话用 —— 用户在运行期间升级了 CLI 时靠它跟上。
    // 刻意不 await：这次用哪个版本上面已经定了，复查慢一点也不该让起会话等。
    maybeReprobe()
    const launch = live.rec.cli === 'codex'
      ? codexCapabilityLaunch(bin, args, { isPackaged: app.isPackaged, appPath: app.getAppPath(), resourcesPath: process.resourcesPath, electron: process.execPath }, { taskLifecycle: true, ...((opts.roleBounds?.caps?.requireLocalReadOnly||live.rec.roleId==='merger')?{requireNativeReadOnly:true}:{}), ...(live.rec.roleId==='merger'?{reviewMcp:sessionMcp.some(s=>s.name==='eas-term')?'workbench' as const:'none' as const}:{}) })
      : cliInvocation(live.rec.cli, bin, args)
    const controlledCodex = process.platform === 'win32' && live.rec.cli === 'codex'
    const spawnOptions: Parameters<typeof spawn>[2] = {
      cwd: opts.cwd,
      env: withAgentSecrets(live.rec.id, {
        // **PROBE_ENV 而不是 process.env。** 从 Dock 启动的 Electron，PATH 是
        // launchd 给的精简版、不含 /opt/homebrew/bin —— `spawn('claude')` 直接
        // ENOENT。用户报的原话就是「spawn claude ENOENT」。
        //
        // 这是同一个 PATH 事实的第三处消费点：agent.ts 探模型档位、
        // adapters/detect.ts 判装没装、这里真的把进程拉起来。前两处今天刚统一到
        // probeEnv.ts，**这处漏了** —— 表现最阴险：探测说「装着」，UI 让你选，
        // 一点就 ENOENT。
        ...PROBE_ENV,
        // 多账号：非默认账号带 CLAUDE_CONFIG_DIR / CODEX_HOME（默认账号为空，行为与以前逐字相同）。放在 PROBE_ENV 之后，覆盖同名变量
        ...acctRun.env,
        ...(hasTimeline(live) ? { EAS_TIMELINE_SESSION: live.rec.id } : {}),
        // 助理会话关掉 Claude 自带的自动记忆，避免两套记忆打架（Codex 的记忆预览默认就关；omp 隔离目录本来不读）。**该变量名未在本机实测生效**
        ...(live.rec.owner === 'assistant' ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } : {}),
        DISABLE_AUTOUPDATER: '1',
        DISABLE_UPDATES: '1',
        // 团队派生的会话把角色名带进环境，让 MCP 那侧能**准确**判出「调用方是成员」，
        // 不用再靠 cwd 反推（那个猜测会误伤主 agent，见 mcpBridge 的 mcpEnv 注释）
        ...mcpEnv({ project: opts.cwd, teamRole: live.rec.owner === 'team' ? live.rec.role : undefined }),
        ...capabilitySessionEnv(live.rec.id, { project: opts.cwd, agentSessionId: live.rec.id, agentLeafId: live.rec.agentLeafId, agentNodeId: live.rec.agentNodeId, teamRole: live.rec.owner === 'team' ? live.rec.role : undefined, focus,
          ...(live.rec.owner==='bot'?{botPlugins:assembledBotPluginNames(sessionMcp)}:{}) }),
        // 这个会话专属的标记——resources/agent-hooks/eas-pretooluse.mjs 靠它判断"这次工具
        // 调用是不是 agent-chat 起的这个会话"，不是用户在 Eas-Term 终端里自己敲的 claude、
        // 也不是 app 外面跑的 claude（两者都会继承上面 mcpEnv() 注入的 EAS_TERM_PORT/
        // TOKEN，但不会有这个变量——不能拿那两个当标记，PTY 也注入同样的值，复用就等于
        // 没隔离）。同时也是审批路由"点名"找会话的依据，见下面 onApprovalRequest
        // （2026-08-14 全分支评审 C1 ①）。
        //
        // **没启用审批就不打这个标记**（2026-08-31）：旧版本自动装进用户项目的那条
        // PreToolUse hook 至今还躺在各人的 .claude/settings.json 里，无条件打标记
        // 会让它继续拦下每一次工具调用 —— 而「先问再做」那个开关管的是系统提示，
        // 关掉它对这条 hook 毫无作用。判据和取舍都在 approvalEnv.ts。
        ...approvalEnv(live.rec.id, live.rec.skipApprovalHook),
        // 只有真的命中兜底分支才注入——见上面 hookNodeBin 的注释（I3）。
        ...(hookNodeBin === process.execPath ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...launch.env
      }),
      stdio: controlledCodex ? [built.stdin, 'pipe', 'pipe', 'ipc'] : [built.stdin, 'pipe', 'pipe']
    }
    if(live.rec.owner==='bot'&&spawnOptions.env)spawnOptions.env=botChildEnv(spawnOptions.env)
    let proc: ReturnType<typeof spawn> | undefined
    const spawnChild = () => spawn(launch.command, launch.args, spawnOptions)
    if (explicit && built.stdin === 'ignore') {
      const state = explicit.commit(() => { proc = spawnChild() })
      if (state.phase !== 'handed-off' || !proc) throw Error(tm('errCore.chat.explicitSendStopped'))
    } else {
      if (explicit && !explicit.validate()) throw Error(tm('errCore.chat.explicitSendStopped'))
      proc = spawnChild()
    }
    if (!proc) throw Error(tm('errCore.chat.explicitSendStopped'))
    if (controlledCodex) ownCodexLauncher(proc)
    // 位置参数在 spawn 时送出；Claude 则等下面 stdin 真正写入。准备/排队不登记来源。
    if (built.stdin === 'ignore') {
      live.argvOrigin = { proc, origin: turnOrigin }
      noteSpendDelivery(live, origin)
      if (live.personalRoleReceipt) flushPersonalRoleReceipt(live, undefined, true)
    }

    live.proc = proc
    live.stdoutBuf = ''
    live.rec = {
      ...live.rec,
      model: opts.model,
      effort: opts.effort,
      sandbox: opts.sandbox,
      pending: undefined, // 待生效参数这一刻已经生效，清掉——不清的话 UI 的「下条起生效」标注永远摘不掉
      alive: true,
      lastActiveAt: Date.now(),
      // 这次真正起的进程带的是哪个云开关状态——sessionState.ts 的 planSend 靠这个字段判断
      // 「云开关和上次启动时是否一致」，不一致必须重启才能让新的 --disallowedTools 生效
      // （Codex 每条消息本来就重启，这个字段对它没有实际作用，写了也无害）。
      cloudActiveSinceRestart: opts.cloudPreferred === true, cloudToolsSinceRestart: !!cloud // 起进程时云轮开着 = 它的工具清单里有 execution_*
    }

    // 生命周期的另一端。**有生才看得懂死** —— 只记结束的话，
    // 日志里全是「进程结束」，看不出它活了多久、这是第几次起
    logSession(
      `进程启动 ${live.rec.role ?? live.rec.id}（cli=${live.rec.cli}` +
        `${live.rec.resumeId ? ' resume' : ''}${live.rec.owner === 'team' ? ' team' : ''}）`
    )
    wireProc(live, proc)

    // 模型清单：三级取值（modelCatalog.ts）——探测 → 上次成功的那份 → adapter 兜底。
    // **不 await** 探测：它要起一个短命进程，不能让第一条消息等它。
    // 先用「缓存或兜底」立刻把下拉填上，探测回来了再覆盖一次。
    void resolveAndBroadcastModels(live, adapter)

    // stdin:'pipe' 的 CLI（目前是 Claude）：进程起来后把这条消息按它的 wire format 写进去。
    // 'ignore' 的已经在上面把消息塞进了位置参数，这里不用再写。
    // Claude 的 --resume 不重放系统提示（cloudTurn.ts CLOUD_GUIDANCE_TEXT 注释），云约束必须和这第一条
    // 消息一起拼进去，不能只靠上面已经算好、但对 Claude 其实没被消费的 cloudGuidance。
    // 显式发送（explicit）跳过云约束与征询卡偏好：那条路发的是用户已经预览过的冻结原文。
    const wrote = built.stdin === 'pipe' && writeStdin(live, outboundText({ message, explicit, cloud: cloud?.text ?? null, hint, handoff: live.switched && ((m) => live.switched!.wrap(m)), card: (m) => withChatCardPreference(live, m) }), explicit)
    if (wrote) noteSpendDelivery(live, origin)
    // 这一轮的来源只在真写出去时记（turnOrigin.ts）：普通写出看返回值；显式发送的 writeStdin 不回 true，看交接是否落成 handed-off。
    // 位置参数那条（Codex，stdin 'ignore'）不记：审批工具只给 Claude，没记 = undefined = 拒
    if (built.stdin === 'pipe' && (wrote || explicit?.state().phase === 'handed-off')) live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin)
    if (explicit && explicit.state().phase !== 'handed-off') throw Error(tm('errCore.chat.explicitSendStopped'))
    if (hint) live.planResumeHinted = true
    return { ok: true }
  } catch (e) {
    explicit?.fail()
    return failStart(e instanceof Error ? e.message : String(e))
  }
}

/** 送一条消息该怎么送，全部问 planSend——这里只负责照做。
 *  Codex 生成中先拒绝；完成后由 planSend 选择 resume。
 *  action=send 仍需检查进程实际存在可写 stdin，不能把进程存活当作可投递。
 *  其余运行时异常（如 stdin 不可用），
 *  这不是业务判定，是"我有没有能力执行这个动作"的机械检查，答不了就如实报错，
 *  不能假装写成功了却悄悄把消息丢了。 */
/**
 * `host = true`：宿主投递的团队消息（收件箱，P2 T22）。**跳过下面那段「用户开口」的副作用** ——
 * 作废待答卡、清「等你」、/协作 放行判定、已拒绝插件…都只对用户自己的消息成立；
 * 注入一条交付不该把编排者摆给用户的卡作废（P2 评审 · 正确性）。拒收判断照旧（收件箱只在能投时才调）。
 */
/** deliverMessage 会当场拒、且拒之前一个事件都不推的那种：会话活着（planSend 走 send，不是 ACP）却没有可写的 stdin。
 *  deliverMessage 的 send 那支和 deliverQueued 里助理代发的预判（审查 M2）共用这一个，别各写一份条件（复审 Minor 4，queueWiring.test.ts 钉着两个调用方） */
function silentlyRefuses(live: Live): AgentChatSendResult | null {
  if (live.acp || planSend(live.rec, Date.now()).action !== 'send' || live.proc?.stdin) return null
  return { ok: false, error: '当前会话正在处理上一条消息，请稍候再发送' }
}
/** 纯计算：进度按真实对话 ownerKey 取。预览可复用，不发事件、不消耗提示。 */
function planUserNote(live: Pick<Live, 'planResumeHinted'> & { rec: Pick<SessionRecord, 'id' | 'cwd' | 'owner' | 'agentLeafId' | 'agentNodeId'> }, message: string) {
  let ownerKey: string | null = null
  const note = planOnUserMessage(live, message, {
    enabled: executionPlanEnabled,
    ownerKey: l => {
      try {
        const rec = (l as Live).rec
        ownerKey = resolvePlanOwner({ userData: app.getPath('userData'), cwd: rec.cwd, sessionId: rec.id, agentNodeId: rec.agentNodeId, agentLeafId: rec.agentLeafId }).ownerKey
        return ownerKey
      } catch { return null }
    },
    progress: latestExecutionPlan,
    resume: planResumeText
  })
  return { ...note, ownerKey }
}
function applyUserMessageEffects(live: Live, message: string): void {
    // 用户开口（点卡回应 / 取消 / 直接打字）= 不再等卡（spec 5.1）。放在拒收判断之后：被拒收的消息还没送到，AI 也还没停稳，网关得继续拦
    clearAwaitingCard(live.rec.id)
    // 直接打字（不带卡片回应标记）= 绕过了卡（spec 5.4）。2026-11-25 起第一句就让卡过期、清掉待处理状态（chatCards.skipPendingCards；此前 2026-10-21 是「两轮」）。放在主进程这一处：桌面、手机、iOS 的消息都汇到这里，且只在消息真被接收时算；
    // 点卡的回应由界面自己标那张卡
    const reply = parseCardReply(message)
    // 用户这一轮自己输入了 /协作：协作建议卡只在这时放行（下一条消息自动复位，chatCards.ts）
    setTeamExplicit(live.rec.id, hasTeamMarker(message))
    // 用户回了话：成员「在等你」的标记清掉（面板上的黄色「等你」随推送消失）
    if (live.rec.askedUser) { live.rec = { ...live.rec, askedUser: false }; briefPusher.touch(live.wcId) }
    if (!reply) skipPendingCards(live.rec.id)
    else {
      // 点卡回应了：这张卡不再「等回应」（不清的话成员的「等你」不灭、团队消息收件箱以为还有待答卡，P2）
      settleAnsweredCard(live.rec.id, reply.cardId)
      // 对话摘要里这张卡也记成已回应：电脑上点卡只在渲染层标状态、不推 card.status 回主进程，不记的话手机上会把它显示成「已过期」。
      // answer 是从消息里解析出来的，不可信——显示前 phone/cards.ts 会按卡片契约再校验一遍
      transcripts.cardStatus(live.rec.id, reply.cardId, { status: reply.status, ...(reply.status === 'answered' && reply.answer && typeof reply.answer === 'object' ? { answer: reply.answer as CardAnswer } : {}) })
      // 主进程那份归约器同理（手机对话同源）：电脑点卡只在渲染层本地推 card.status，这里补上同一笔
      chatViews.push(live.rec.id, { k: 'card.status', cardId: reply.cardId, status: reply.status, ...(reply.status === 'answered' && reply.answer && typeof reply.answer === 'object' ? { answer: reply.answer as CardAnswer } : {}) })
      // 回应了带插件选项的卡且没选插件（「不用插件」/ 取消）：本对话记下已拒绝的插件，之后起进程不再列进插件路由（spec 6.6，只在内存）
      const declined = declinedPluginsFromReply(reply.cardId, reply.status, reply.answer)
      if (declined.length) live.rec = { ...live.rec, declinedPluginIds: [...new Set([...(live.rec.declinedPluginIds ?? []), ...declined])] }
    }
    // 暂停状态也一并复位，不带进新一轮：本轮若以 error 收场（没有 turn.done），残留的 cardPausing 会把下一轮的 turn.done 误改写成暂停，
    // 残留的兜底计时器到点会对新进程 stopTurnProcess，杀掉用户刚开始的这一轮
    live.cardPausing = false
    if (live.cardPauseTimer) { clearTimeout(live.cardPauseTimer); live.cardPauseTimer = undefined }
    // A fresh user message supersedes an interrupted team's automatic continuation.
    if (live.planTurnRecovering) { retirePlanTurn(live.rec.id); live.planTurnRecovering = false }
    // 共用队列（P1b）：上面清了等卡、跳过 / 回应了卡，「待答卡挡着普通消息」的判据可能刚变——重新判一次（setTimeout 0：那时这条多半已让会话忙起来，什么都不放；
    // 下面的少数失败返回没送出去时，被挡着的那条就可以走了）。卡过期那条在 setCardEmitter 里另判
    scheduleRelease(live)
}
/** 每轮记忆注入端口（统一记忆第一期 Task 5）。实现在 assistant/service.ts（turnMemoryForSession）：session.ts 只认这个端口，不 import assistant / projectBot。
 *  返回的 block 只拼在**发给引擎**的那份消息前面——draft、用户气泡、失败还回输入框的都是原文；used 在真写出去后记到这一轮上（turn.memory 事件）。
 *  meta.origin = 这一轮从哪发的（turnOrigin.ts 的取值），端口据此决定要不要附带别的提醒行 */
export type TurnMemoryPort = (sessionId: string, text: string, meta?: { origin?: string }) => Promise<{ block: string; used: MemoryUsed[] } | null>
let turnMemoryPort: TurnMemoryPort | null = null
export function setTurnMemoryPort(fn: TurnMemoryPort | null): void { turnMemoryPort = fn }
/** 端口超过这么久没回就不等了：这一轮不注入，照原文发（不拖慢发送）。晚到的结果直接丢 */
export const TURN_MEMORY_TIMEOUT_MS = 800
interface TurnMemoryPrep { ready: Promise<void>; wrap(text: string): string; delivered(): void }
/** 只有 Bot 对话与非无痕的助理对话取记忆；宿主代发（host）与显式发送（用户预览过的冻结原文）不取。
 *  ready 永不 reject，最多 TURN_MEMORY_TIMEOUT_MS 就落定；wrap 在 ready 之后调才可能带上块 */
function prepareTurnMemory(live: Live, text: string, host: boolean, explicit: ExplicitSend | undefined, turnOrigin: TurnOrigin): TurnMemoryPrep | null {
  const port = turnMemoryPort
  if (!port || host || explicit) return null
  if (live.rec.owner !== 'bot' && !(live.rec.owner === 'assistant' && live.rec.assistantIncognito !== true)) return null
  let got: { block: string; used: MemoryUsed[] } | null = null
  let settled = false
  const ready = new Promise<void>((resolve) => {
    const done = (): void => { if (!settled) { settled = true; resolve() } }
    const timer = setTimeout(done, TURN_MEMORY_TIMEOUT_MS)
    let pending: Promise<{ block: string; used: MemoryUsed[] } | null>
    try { pending = Promise.resolve(port(live.rec.id, text, { origin: turnOrigin })) } catch { pending = Promise.resolve(null) }
    pending.then((r) => { if (!settled && r && typeof r.block === 'string' && r.block) got = { block: r.block, used: Array.isArray(r.used) ? r.used : [] } }, () => {})
      .finally(() => { clearTimeout(timer); done() })
  })
  let reported = false
  return {
    ready,
    wrap: (msg) => (got ? `${got.block}\n\n${msg}` : msg),
    delivered: () => { if (reported || !got?.used.length) return; reported = true; emitEvent(live, { k: 'turn.memory', used: got.used }) }
  }
}
/** turnOrigin：这一轮从哪发的（turnOrigin.ts）。**必填、不给默认值**——漏传在 typecheck 暴露；前面几个带默认值的参数要用就显式传 undefined */
function deliverMessage(live: Live, message: string, host = false, explicit: ExplicitSend | undefined = undefined, origin: SpendTurnOrigin = host ? spendTurnOrigin(live.rec.id) ?? 'manual' : 'manual', turnOrigin: TurnOrigin, userTyped = false): AgentChatSendResult {
  if(live.rec.owner==='bot'&&!botSessionCurrent(live.rec.id))return {ok:false,error:tm('errCore.chat.explicitSendStopped')}
  if (explicit && !explicit.validate()) return { ok: false, error: tm('errCore.chat.explicitSendStopped') }
  if (live.switching) return { ok: false, error: tm('errCore.chat.switchingNow') }
  if (live.runtimeStartupId || live.dispatchAbort || live.dispatchKey) return {ok:false,error:'当前消息正在等待或执行，请等待或取消'}
  if (live.rec.cli === 'codex' && live.rec.busy === true) {
    return { ok: false, error: '当前回复尚未结束，请等待完成或先停止生成；草稿已保留' }
  }
  const spendHandoff = origin === 'manual' && (live.spendHandoff || spendTurnOrigin(live.rec.id) === 'auto')
  // 普通界面走共用队列，会等 ready。直投脚本不能把手动消息插进待发 auto 的 transport 队列而跳过租约换代。
  // 待登录（ACP 通用化 P2a 任务 11b，M-A）：同一条判据，但这时是「还没登录」不是「正在跑」——回登录提示，别让人干等
  if (spendHandoff && live.acp?.phase() === 'auth') return { ok: false, error: tm('errCore.acp.awaitingLogin') }
  if (spendHandoff && live.acp && !['ready', 'dead'].includes(live.acp.phase())) return { ok: false, error: '当前消息正在等待或执行，请等待或取消' }
  // 这条消息原文里 @ 到的机器：只认入口说是用户亲手打的（userTyped），owner 会话不算（答卡 / 助理代发 / 自动继续 / 团队收件箱都不传）。三处 begin 都用它。
  // 进程起的时候没有 execution_* 又补不上（omp 握手中 / Claude 正跑着）在这里就拒，任何副作用之前（cloudTurn.ts）
  let mentioned: string[]
  try { mentioned = userTyped && !host && !live.rec.owner && message.includes('@') ? mentionedMachines(cloudExecution(), message, { rec: live.rec, acpPhase: live.acp?.phase() }) : [] } catch (error) { return cloudRefusal(error) }
  if (origin === 'auto') live.spendHandoff = true
  live.explicitSend = explicit
  if (!host && !explicit) applyUserMessageEffects(live, message)
  if (!host && turnOrigin !== 'auto') live.spokeAt = Date.now()
  // **用户开口，静默期立刻结束。** slash 回执的静默是按 turn 计数的，万一某条
  // slash 没引出 turn.done，计数会残留；那时如果不在这里清掉，用户接下来问的
  // 那句话的回答就被吞了 —— 比多显示一条回执严重得多。
  // 同一进程上刚写、回执还没到的那几格，常驻进程那支（plan.action 'send'）会放回去（kept）；Bot 换参数和发这一句是同一刻，
  // sendBotAgentMessage 自己也在投递之后放回一次（缺陷 B），两处结果一样
  const kept = live.silence
  if (!explicit) live.silence = endSilence()
  const draft = message
  if (!explicit && hasTimeline(live)) {
    const reminder = timelineRuntime.takeReminder(live.rec.id)
    message = withTimelineReminder(message, reminder)
  }
  const memPrep = prepareTurnMemory(live, draft, host, explicit, turnOrigin)
  if (!explicit && live.rec.pluginIds.length) emitPluginStatus(live)
  // Rehydrate from the project file, never by interpreting old assistant prose.
  // 续接提示：只算出来，**不拼进 message**（message 会进 dispatchPending / runtimePendingMessage / 队列，失败时原样回到输入框）；
  // 在下面各个真正写出的点拼，写出后才置 planResumeHinted
  const planNote = !explicit && planAllowed(live) && executionPlanEnabled() ? planUserNote(live, message) : null
  // Ordinary human-route timing stays unchanged. Explicit previews only calculate
  // the note; their later final transport commit owns emission/hint consumption.
  if (planNote?.progress) emitEvent(live, { k: 'plan.progress', plan: planNote.progress })
  const planHint = planNote?.hint ?? null
  // 成员交上来的消息触发的那一轮也给轮次（清单工具要它）
  const beginPlan = (): void => { if (!explicit && planAllowed(live) && executionPlanEnabled()) ensurePlanTurn(live.rec.id, () => crypto.randomUUID()) }
  // **ACP 那条路整个从这里截走。** 这是三条消息入口（start / send / 手机端
  // deliverExternalMessage）的汇合点，一行 if-return 就够，下面那套一个字节不动。
  // 不截的话，第二条消息会被 :648 的 writeStdin 按 Claude 的 `{type:'user'}` 格式
  // 写进 ACP 进程 —— omp 收到非 JSON-RPC 行不会报错，界面永远停在「正在处理」。
  if (live.acp) {
    // 冻结这一轮的云执行策略——与 restartAndDeliverNow 同一条判据，只是 omp 常驻进程下
    // 这里才是真正会被执行到的那条路。begin() 内部按 sessionId 记账，只要节点/策略没变，
    // 多条消息共用同一条记录是设计本身（真正的「这一轮是不是云」只看 preferred 与节点是否 ready）。
    // **必须在下面所有副作用之前**（turn.start / 执行清单的一轮 / 停旧进程）：被拒 = 这一轮没开始过。
    // 原来排在 turn.start 后面，begin 一抛就直接返回，没人收那一轮——界面永远停在「正在处理」（2026-12-09 复核）。
    let cloud: ReturnType<typeof beginCloudTurn>
    try { cloud = beginCloudTurn(cloudExecution(), live.rec, { cwd: live.rec.cwd, mentioned, writable: live.rec.roleBounds?.caps?.write !== false, open: () => cloudChannelOpen(live.rec) }); live.cloudTools = !!cloud }
    catch (error) { return cloudRefusal(error) }
    // ACP 没有 exit 回调复位 killing（closeIdleAcp 的注释）：空闲 / 预算回收（reapSessionProcess）、运行中心停掉时立的那个会一直立着，
    // 把这一轮的网络成功记账、bizone 续发、执行清单的「中断」判据全带歪（裁定 R6）。那次「我们动的手」已经过去了（close() 同步落到 dead）——走到这里就是接着用
    live.killing = false
    live.rec = { ...live.rec, lastActiveAt: Date.now() }
    // **turn.start 必须在 deliver 之前推**，与下面 restart 那支同一个理由（也是同一个坑）：
    // `deliver()` 里那几步（判闸、起进程、握手）有一部分是**同步**跑完的 ——
    // 「还没选模型服务商」这类闸门当场就推一条 `{fatal:true}` 出去。
    // 反过来写的话事件顺序是「fatal error → turn.start」，而归约器里 fatal 会收掉这一轮、
    // 紧跟着的 turn.start 又把它立起来 —— 界面上「正在处理」再也不消失。
    // 2026-09-02 隔离实例上真的撞到过，不是推演。
    beginPlan()
    // omp 笔纵按需载入：这条消息看得出要生成，就在发出前载入，这一轮就能直接用。
    // 进程还没起（首条消息）时登记表里还没有这场 —— 记在会话上，open() 登记时直接按已载入给全量。
    live.bizoneContinue = false
    // 角色不许生图的没接笔纵：不提前载入，也不在记录上写「已载入」
    if (!live.rec.bizoneAttached && wantsBizone(message, live.rec.roleBounds) && !attachBizoneOnDemand(live.rec.id)) {
      live.rec = { ...live.rec, bizoneAttached: true }
    }
    if (!explicit) handleEvent(live, { k: 'turn.start' }); else live.rec = { ...live.rec, busy: true }
    // 被回收过（空闲 / 会话预算）：这次要冷启动接上，忙碌提示换成「正在接上之前的对话…」（档位 P3）
    if (live.reaped) { live.reaped = false; handleEvent(live, { k: 'session.resuming' }) }
    // 云开关和上次启动这个进程时不一致：omp 是常驻进程，--tools/deny 只在启动参数里生效，
    // 运行中改不了，必须和 mcpDirty 同一条路先 close 再 deliver，逼出一次真正的重启——
    // 否则「云通道能放宽角色 shell 限制」这件 03b 护栏明令禁止的事就会在这条直投路径上发生
    // （restartAndDeliverNow 那条路对 omp 基本是摆设，真正的投递都走这里）。
    // 这一轮要 execution_*（@ 了机器）而在跑的进程起的时候没有它们（MCP 桥只在云轮开着时列出、进程把工具清单缓存在启动那一刻）：ready 时同一条路重起；dead 的 open() 本来就按这一轮现算
    const cloudMismatch = (live.rec.cloudPreferred === true) !== (live.rec.cloudActiveSinceRestart === true) || (!!cloud && live.rec.cloudToolsSinceRestart !== true && live.acp.phase() === 'ready')
    // 忙时改过带工具的插件（P2，spec 7.4）：上一轮已经结束（ready）→ 先 close 再 deliver，deliver 会重新 open() 并 session/resume，提示词和 MCP 一起按新列表算；
    // 已经是 dead（被回收等）的 open() 本来就按最新列表算，标记直接作废；还在跑 / 握手中（消息进 transport 队列）就留着，下一次再处理
    {
      const acpPhase = live.acp.phase()
      if ((live.mcpDirty || spendHandoff || cloudMismatch) && (acpPhase === 'ready' || acpPhase === 'dead')) {
        live.mcpDirty = false
        if (spendHandoff) revokeCapabilitySession(live.rec.id)
        closeIdleAcp(live)
      }
    }
    const deliverAcp = (acp: NonNullable<Live['acp']>): void => {
      const body = memPrep ? memPrep.wrap(message) : message
      acp.deliver(outboundText({ message, explicit, body, cloud: cloud?.text ?? null, hint: planHint }), explicit, () => {
        noteSpendDelivery(live, origin)
        live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin) // 真写出去了才记这一轮的来源（turnOrigin.ts）
        live.procOrigin = mergeOrigin(live.procOrigin, turnOrigin)
        if (live.personalRoleReceipt) flushPersonalRoleReceipt(live, undefined, true)
        // 真写出去才算提示过：没发出去的那条还给用户时不带提示，提前置位的话再发一次就再也没有了
        if (planHint) live.planResumeHinted = true
        memPrep?.delivered()
      }, draft)
    }
    // 记忆块还在取（≤ TURN_MEMORY_TIMEOUT_MS）：等它落定再投；前一条还在等的，这条排在它后面投（顺序不乱）。
    // 等的这段里会话被关了就不投（会话都没了）；transport 换过（closeIdleAcp 之后重开）按当时的那个投
    const prevGate = live.memoryGate
    if (!memPrep && !prevGate) deliverAcp(live.acp)
    else {
      const wait = { cancelled: false, draft, explicit: !!explicit }
      ;(live.memoryWaits ??= []).push(wait)
      // 前一条的链即使出错也不能把后面的挡死（prevGate.catch）；这条自己同步抛错（deliver 里的闸门 / 握手当场抛）→ 原文还回输入框、收掉这一轮、报一句，
      // 不然 memoryWaits 留着、后面排着的永远不投、界面一直「正在处理」
      const gate: Promise<void> = Promise.all([prevGate?.catch(() => {}), memPrep?.ready]).then(() => {
        if (live.memoryWaits) { live.memoryWaits = live.memoryWaits.filter((w) => w !== wait); if (!live.memoryWaits.length) live.memoryWaits = undefined }
        if (wait.cancelled) return // 等的时候被按停了（interruptManagedTurn 已把原文还回输入框）
        if (sessions.get(live.rec.id) !== live || !live.acp) return
        try { deliverAcp(live.acp) } catch (error) {
          console.error('[memory] 等记忆块后投递出错：', error)
          explicit?.fail()
          if (!explicit) handleEvent(live, { k: 'message.unsent', text: draft, reason: String(error) })
          handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } }, true)
          handleEvent(live, { k: 'error', fatal: false, message: String(error) })
        }
      })
      live.memoryGate = gate
      void gate.catch((error) => console.error('[memory] 等记忆块后投递出错：', error)).finally(() => { if (live.memoryGate === gate) live.memoryGate = undefined })
    }
    return { ok: true }
  }
  // @ 了机器而常驻进程（Claude）起的时候没有 execution_*：当不活重起（同 spendHandoff 的写法）；shell 锁仍只看 cloudPreferred（planSend）
  const plan = planSend(spendHandoff || (mentioned.length > 0 && live.rec.cloudToolsSinceRestart !== true) ? { ...live.rec, alive: false } : live.rec, Date.now())
  if (plan.action === 'send') {
    const refused = silentlyRefuses(live)
    if (refused) return refused
    // 直投（团队收件箱、答卡、自动继续、脚本 send）不经共用队列的 queueReady：空闲时刚切过模型、回执还没到就开口，上面那一清会让回执
    // 顶替这一句的回答、把这一轮提前结掉（缺陷 B 同类）。同一进程上、截止之内记的计数放回去——CLI 按 stdin 顺序先回完它们才答这一句。
    // 记在别的进程上的（换过进程）、过了截止的不放回：那些回执不会来了。共用队列放出来的只在计数归零 / 过了截止后才走到这里，不受影响
    if (!explicit && (kept?.turns ?? 0) > 0 && kept.until !== undefined && Date.now() <= kept.until && live.silenceProc === live.proc && !live.killing && !live.stoppingProc) live.silence = kept
    // 常驻进程直投这条路（目前是 Claude）不经 restartAndDeliverNow，云约束要在这里单独拼。
    // planSend 已经保证走到这里时 cloudPreferred 与上次启动一致（sessionState.ts 的
    // mismatch 判据），这里只管「这一轮算不算云」，不重复判要不要重启。
    let cloud: ReturnType<typeof beginCloudTurn>
    try { cloud = beginCloudTurn(cloudExecution(), live.rec, { cwd: live.rec.cwd, mentioned, writable: live.rec.roleBounds?.caps?.write !== false, open: () => cloudChannelOpen(live.rec) }); live.cloudTools = !!cloud }
    catch (error) { return cloudRefusal(error) }
    const attemptGeneration = (live.dispatchGeneration ?? 0) + 1
    if (explicit) live.rec = { ...live.rec, busy: true } // must precede a synchronously refused warm write
    void dispatchCli(live,message,()=>{
      const key = live.dispatchKey, proc = live.proc
      // 记忆块：dispatchCli 已经等过 memPrep.ready 才走到这里
      const body = memPrep ? memPrep.wrap(message) : message
      const wrote = writeStdin(live, outboundText({ message, explicit, body, cloud: cloud?.text ?? null, hint: planHint, handoff: live.switched && ((m) => live.switched!.wrap(m)), card: (m) => withChatCardPreference(live, m) }), explicit)
      if (wrote) { noteSpendDelivery(live, origin); memPrep?.delivered() }
      // 这一轮的来源只在真写出去时记（turnOrigin.ts）；显式发送看交接是否落成 handed-off（writeStdin 那支不回 true）。
      // Claude 忙时写进去的一条会并进正在跑的这一轮：mergeOrigin 取更严的
      if (wrote || explicit?.state().phase === 'handed-off') live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin)
      if (explicit && ['not-sent', 'cancelled', 'stale'].includes(explicit.state().phase)) {
        const ownsAttempt = sessions.get(live.rec.id) === live && live.explicitSend === explicit && live.dispatchGeneration === attemptGeneration && live.dispatchKey === key && live.proc === proc
        if (key) finishCliDispatch(live, key) // never release a replacement key
        if (ownsAttempt) {
          live.planTurnSyntheticDone = true
          try { handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } }, true) }
          finally { live.planTurnSyntheticDone = false }
          scheduleRelease(live)
        }
        return
      }
      // unknown has invoked the physical writer: retain the original protocol/process completion lease.
      if(planHint)live.planResumeHinted=true
    },()=>{
      if(explicit && !explicit.validate())throw Error(tm('errCore.chat.explicitSendStopped'))
      if(live.inboxTurn?.at==='sending'&&botAway(live))throw Error(tm('errCore.chat.explicitSendStopped'))
      if(!live.proc?.stdin||live.proc.stdin.destroyed||live.proc.stdin.writableEnded||live.proc.exitCode!==null||live.proc.signalCode!==null)throw Error('等待期间会话进程已退出，本次消息未发送，请重新发送。')
    },explicit,memPrep?.ready).catch(error=>{
      if (explicit && (sessions.get(live.rec.id) !== live || live.explicitSend !== explicit || live.dispatchGeneration !== attemptGeneration)) return
      explicit?.fail()
      const pending=live.dispatchPending;live.dispatchPending=undefined
      const refused=pending!==undefined&&live.inboxTurn?.at==='sending'&&!botAway(live) // 同冷启动那一支
      if(pending!==undefined&&!explicit)handleEvent(live,{k:'message.unsent',text:pending,reason:String(error)})
      handleEvent(live,{k:'turn.done',interrupted:true,usageKnown:false,usage:{inputTokens:0,outputTokens:0}},true)
      if(refused)handleEvent(live,{k:'error',fatal:false,message:String(error)})
    })
    live.rec = { ...live.rec, lastActiveAt: Date.now() }
    // 消息已经进了 CLI 的 stdin —— 这一轮开始了。**CLI 自己不报这件事**（它只在
    // 说话时才出声），而「发出去了、还没回音」实测有 4 秒多，界面正是在那段时间
    // 最需要表态。不推这个事件的话，渲染层只能自己记一个标志，于是同一件事记在
    // 两个地方，必然漏掉某条路径（见 shared/agentChat.ts 里 turn.start 的说明）。
    beginPlan()
    if (!explicit) handleEvent(live, { k: 'turn.start' })
    return { ok: true }
  }
  // restart 这条路同样是「消息已经在投递路上」。放在 restartAndDeliver 之前推：
  // 那里面要 spawn 进程、装 hook，耗时更长，界面更不该在这段时间里显示成空闲。
  // spawn 失败会推 { k:'error', fatal:true }，归约器收到它会结束这一轮。
  beginPlan()
  if (!explicit) handleEvent(live, { k: 'turn.start' }); else live.rec = { ...live.rec, busy: true }
  // 被回收过（空闲 / 会话预算）：这次要冷启动接上，忙碌提示换成「正在接上之前的对话…」（档位 P3）
  if (live.reaped) { live.reaped = false; handleEvent(live, { k: 'session.resuming' }) }
  return restartAndDeliver(live, mentioned.length ? { ...plan.opts, cloudMentioned: mentioned } : plan.opts, message, planHint, explicit, origin, turnOrigin, memPrep) // 同步失败回传给输入框恢复草稿；异步错误仍走事件
}

/** 清掉 CLI 探测缓存的钩子。真正的实现在 registerAgentChatHandlers 里赋值 ——
 *  缓存本身是那个闭包的局部变量，不该提到模块级让别人随手改。 */
let invalidateCliCache: () => void = () => {}
/** acp-state 有动静（落盘的登录态变了 / 会话又报了一次）时叫预检服务看一眼：acpPeek 读到的变了才推 agentChat:acpAuthChanged。
 *  同上，服务在 registerAgentChatHandlers 的闭包里，那里赋值（P2c-2 任务 1） */
let noteAcpAuth: (id: string) => void = () => {}
/** 新 agent 的登录与检测跟着窗口 / 应用收尾（P2c-2 任务 2），同上、在那里赋值。入口 index.ts 调下面两个 */
let endAcpLogins: (wcId: number, last: boolean) => void = () => {}
let disposeAcp: (hard: boolean) => void = () => {}

/** 窗口关了 / 换页了：只收它发起的登录（检测不归任何窗口、不撤）。`last` = 没有别的窗口了，收尾时不再检测 */
export function endAcpLoginsForWindow(wcId: number, last: boolean): void {
  endAcpLogins(wcId, last)
}

/** 退出应用：检测与登录不再起新的，起好的进程全部结束。两拍同 killAllAgentChatSessions：先软的，`hard` = SIGKILL 还没退的 */
export function disposeAcpChecks(hard = false): void {
  disposeAcp(hard)
}

/** 装完 / 卸完 CLI 之后调它，下一次 listClis 会重新探测（不用等 60 秒 TTL）。 */
export function refreshCliCache(): void {
  invalidateCliCache()
}

// ── 自动恢复：被网络抖断的团队 agent 自己接着干 ───────────────────────────────
//
// 用户的要求：「我希望子 agent 不打扰用户，可以通过中断了的机制让主 agent
// 重新唤醒他继续任务」。判据、退避和上限都在 sessionState.planRecovery 里
// （纯函数、有单测），这里只负责按它说的做。

/** 唤醒它时说的话。**要点是让它知道「不是你干完了」** —— 带着 resumeId 重启的会话
 *  记得之前的对话，但它并不知道刚才发生过一次中断，很容易以为自己已经收尾了。 */
function resumeBrief(role?: string): string {
  const where = role ? `.plans/${role}/findings.md` : '你的 findings.md'
  return [
    '（系统自动恢复）你和模型的连接刚才被中断了 —— **不是你把活干完了**。',
    '',
    `带着原来的上下文接着做：先看一眼 ${where} 已经写到哪，从那里往下继续。`,
    '已经做完的部分不要重做；如果上一轮的结论只写了一半，先把它补完整。',
    '这次中断本身不用汇报，也不用问我要不要继续 —— 直接干。'
  ].join('\n')
}

/** 扫一遍看有没有该唤醒的。**独立的短周期定时器** —— 空闲回收是 60 秒一轮，
 *  而最短退避只有 20 秒，挂在那上面等于把第一次重试拖到一分钟后。 */
function recoverInterrupted(): void {
  const now = Date.now()
  for (const live of sessions.values()) {
    const plan = planRecovery(live.rec, now)
    if (!plan || plan.act === 'give-up') reportCut(live)
    if (!plan) continue
    if (plan.act === 'give-up') { retirePlanTurn(live.rec.id); live.planTurnRecovering = false; continue }
    if (plan.act === 'wait') {
      // **第一次算出的时刻要记下来**，否则每扫一次就按「现在 + 退避」重算一遍，
      // 那个时刻永远往后跑，重试永远不会发生。
      if (live.rec.retryAt === undefined) live.rec = { ...live.rec, retryAt: plan.at }
      continue
    }
    live.rec = { ...live.rec, retries: plan.attempt, retryAt: undefined }
    live.planTurnRecovering = false
    // planSend 在 alive === false 时给的就是 restart 那套 opts（带 resumeId）
    const { opts } = planSend(live.rec, now)
    logSession(`自动恢复 ${live.rec.role ?? live.rec.id}（第 ${plan.attempt} 次）`)
    restartAndDeliver(live, opts, resumeBrief(live.rec.role), null, undefined, spendTurnOrigin(live.rec.id) ?? 'manual', 'host') // 宿主代发的恢复简报
  }
}

// ── 定时回收：判据来自 shouldReap，这里只负责杀进程与标记 ─────────────────────────

function logSession(msg: string): void {
  try {
    const f = path.join(app.getPath('userData'), 'agent-sessions.log')
    let flag: 'a' | 'w' = 'a'
    try {
      if (fs.statSync(f).size > 1_000_000) flag = 'w'
    } catch {
      /* 文件还不存在，追加即可 */
    }
    fs.writeFileSync(f, `${new Date().toISOString()} ${msg}\n`, { flag })
  } catch {
    /* 日志写不出来绝不能影响会话本身 */
  }
  console.log(`[agentChat] ${msg}`)
}

/** 这个团队 agent **交活了没有** —— 读 `.plans/<role>/findings.md` 的大小。
 *
 *  隔离的 agent cwd 指向 `<项目>/.worktrees/…`，而 findings 落在**项目根**的
 *  `.plans/` 下，所以要先还原回项目根。
 *
 *  小于 THIN_BYTES（120 字节）算没交 —— 那种只写了个标题的，跟没写一样
 *  （判据与 shared/teamFindings.ts 的 deliveredOf 对齐，是同一条线）。 */
function hasDelivered(rec: SessionRecord): boolean {
  if (rec.owner !== 'team' || !rec.role) return false
  // 根目录与大小都用 readOnlyFindings.ts 那一套（和宿主代存落盘的是同一个目录；宿主加的文件头不计入大小，
  // 不然隔离 / 只读成员一句「改好了」也过得了这条线）。原来自己切 `/.worktrees/`，Windows 的反斜杠路径对不上
  return (findingsBytes(path.join(findingsRootOf(rec.cwd), '.plans', rec.role, 'findings.md')) ?? 0) >= THIN_BYTES // 文件不存在 = 没交活
}

/** 「派出去在后台跑」的工具。判据是工具名本身 —— claudeEvents 的 toLabel
 *  对这几个不做加工，原样透出来。 */
const BG_TOOLS = new Set(['Workflow', 'Task', 'Agent'])

function reapIdleSessions(): void {
  const now = Date.now()
  const teamAliveUnder = (cwd: string): boolean => {
    if (!cwd) return false
    for (const other of sessions.values()) {
      if (other.rec.owner !== 'team' || !other.rec.alive) continue
      const c = other.rec.cwd
      if (c === cwd || c.startsWith(`${cwd}/`) || c.startsWith(`${cwd}\\`)) return true
    }
    return false
  }
  for (const live of sessions.values()) {
    // Admission wait is not process idleness. Do not let the idle watchdog impose
    // a second deadline on a queued startup (ACP opening includes its admission wait).
    if (live.dispatchAbort || live.runtimeStartupId || live.acp?.phase() === 'opening') continue
    // ACP 对方既不能 resume 也不能 load（握手时声明的能力）：收了下一条消息只能开新会话、上下文丢，空闲回收就别收（P2a G4）。
    // 预算回收、关会话、退出应用不经这里，照常结束它
    if (live.acp && !live.acp.reapable()) continue
    // 结论文件里那句可能是「测试在后台跑，跑完再交」（宿主每一轮都代存）：活还在它手上、后台又有命令在跑的不算交了活，3 分钟就收会把测试一起杀掉。
    // 它本人交过的、已经收尾的照收，还挂着的多半是开发服务器。老方式派的没有账本任务，只看还在不在等
    const testing = (): boolean => { const t = teamTaskBriefOf(live.rec); return t ? !!live.bgOngoing && onItsHands(t) : awaitingWake(live) }
    const delivered = hasDelivered(live.rec) && !testing()
    if (!shouldReap(live.rec, now, delivered)) continue
    // 自己就是团队成员的照常回收 —— 这条保护是给**派活的人**的，
    // 不然一批 agent 会互相把对方续命。
    if (live.rec.owner !== 'team' && teamAliveUnder(live.rec.cwd)) continue
    const idleSec = Math.round((now - live.rec.lastActiveAt) / 1000)
    reapSessionProcess(
      live,
      `空闲回收 ${live.rec.role ?? live.rec.id}` +
        `（${idleSec}s 没动静，busy=${String(live.rec.busy)}，交活=${delivered ? '是' : '否'}）`
    )
  }
}

/** 回收一个会话的进程（空闲回收与会话预算回收共用，2026-10-20 从 reapIdleSessions 原样抽出）：
 *  只杀进程、resumeId 保留，下次发送时接上；记 reaped，下一次重启推「正在接上之前的对话…」。 */
function reapSessionProcess(live: Live, why: string): void {
  logSession(why)
  live.killing = true // 回收是预期内的，别让它触发自动恢复
  live.acp?.close()
  stopAgentProcess(live.proc)
  live.proc = undefined
  live.rec = { ...live.rec, alive: false } // resumeId 保留，下次发送时接上
  live.reaped = true
  scheduleMemberDrain()
}

/** 渲染层每 30 秒报一次「在用」的会话（对话看得见或输入框有草稿，agentChat:inUse）。按窗口记 */
const inUseReports = new Map<number, { ids: Set<string>; at: number }>()
/** 报告多久不来就当不知道（不知道 = 当它在用，不收） */
const IN_USE_STALE_MS = 90_000

/** 会话预算（档位 P3，sessionBudget.ts）：同时活着的对话进程超过本机档位的上限时，收最久没动、闲着、受得起冷启动的。
 *  三个触发点：真正起进程之前（准入已过）、每 60 秒扫描、档位变化 / 进入严重紧张。定时任务起的会话不触发（它本来就该让路）。
 *  挑不到就什么都不做（软上限，照常起）。 */
/** 估算花费用的模型名：会话上记的（用户 / 角色 / 派活指定的）优先；Codex 没指定时读 config.toml 顶层的默认模型。
 *  拿不到就 undefined —— teamCost 不估，界面显示「—」 */
function pricingModel(rec: SessionRecord): string | undefined {
  if (rec.model) return rec.model
  return rec.cli === 'codex' ? codexDefaultModel(rec.codexHome) : undefined
}

function budgetCap(): number {
  return currentPerfTier()?.budgets.sessionLive ?? tierBudgets('standard').sessionLive
}
function budgetView(now: number): BudgetSession[] {
  return [...sessions.values()].map((live) => {
    const report = inUseReports.get(live.wcId)
    return {
      id: live.rec.id,
      cli: live.rec.cli,
      cwd: live.rec.cwd,
      owner: live.rec.owner,
      alive: live.rec.alive,
      // 排队等名额的成员不算「正在启动」：它还没去抢资源，算进去的话排队的成员会互相卡死
      starting: !live.rec.queued && Boolean(live.dispatchAbort || live.runtimeStartupId || live.acp?.phase() === 'opening'),
      busy: live.rec.busy === true,
      pendingApproval: live.approvals.pendingCount() > 0,
      pendingCard: hasPendingCard(live.rec.id) || awaitingCardOf(live.rec.id) !== undefined,
      backgroundTask: live.rec.bgTask === true || (live.bgTaskCount ?? 0) > 0,
      hasResumeId: Boolean(live.rec.resumeId),
      inUse: !report || now - report.at > IN_USE_STALE_MS || report.ids.has(live.rec.id),
      lastActiveAt: live.rec.lastActiveAt,
      // 父子关系与排队：memberMayStart 据此不计「空闲、在等自己下级」的成员（sessionBudget.waitingOnChildren）
      ...(live.rec.parentId ? { parentId: live.rec.parentId } : {}),
      ...(live.rec.queued ? { queued: true } : {})
    }
  })
}

const memberQueue: { live: Live; wanted: () => boolean; resolve: () => void }[] = []

/** wanted：这次启动还作不作数（被叫停 / 会话关了 / 窗口没了就 false）。两条启动路径各给各的判据 */
function waitMemberSlot(live: Live, wanted: () => boolean): Promise<void> {
  if (live.rec.owner !== 'team' || memberMayStart({ id: live.rec.id, cli: live.rec.cli }, budgetView(Date.now()), budgetCap())) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    memberQueue.push({ live, wanted, resolve })
    live.rec = { ...live.rec, queued: true }
    briefPusher.touch(live.wcId)
    logSession(`排队等名额 ${live.rec.role ?? live.rec.id}（第 ${memberQueue.length} 位，上限 ${budgetCap()}）`)
  })
}

function drainMemberQueue(): void {
  while (memberQueue.length) {
    const q = memberQueue[0]
    const gone = !q.wanted() || sessions.get(q.live.rec.id) !== q.live || q.live.wc.isDestroyed()
    // 叫停 / 关掉了的直接出队；放行后启动流程自己会发现已取消，不会真起进程
    if (!gone && !memberMayStart({ id: q.live.rec.id, cli: q.live.rec.cli }, budgetView(Date.now()), budgetCap())) return
    memberQueue.shift()
    q.live.rec = { ...q.live.rec, queued: false }
    briefPusher.touch(q.live.wcId)
    if (!gone) logSession(`名额空出，开工 ${q.live.rec.role ?? q.live.rec.id}`)
    q.resolve()
  }
}

let memberDrainTimer: ReturnType<typeof setTimeout> | undefined
/** 进程退出等地方调：下一拍再放行，避开退出处理半途中的状态 */
function scheduleMemberDrain(): void {
  if (memberDrainTimer || !memberQueue.length) return
  memberDrainTimer = setTimeout(() => { memberDrainTimer = undefined; drainMemberQueue() }, 0)
}

function reapOverBudget(trigger: 'start' | 'scan' | 'tier'): void {
  const now = Date.now()
  const cap = budgetCap()
  const view = budgetView(now)
  scheduleMemberDrain()
  const victims = pickToReap(view, cap, now)
  if (!victims.length) return
  const occupied = view.filter(countsTowardBudget).length
  for (const id of victims) {
    const live = sessions.get(id)
    if (!live) continue
    const idleSec = Math.round((now - live.rec.lastActiveAt) / 1000)
    reapSessionProcess(live, `预算回收 ${live.rec.role ?? live.rec.id}（${trigger}：占用 ${occupied} / 上限 ${cap}，${idleSec}s 没动静）`)
  }
}

/** 当前所有会话的只读快照，给项目协作看板与对话右侧的「协作」页用。
 *
 *  **按 webContents 过滤**：只报这个页面自己创建的会话，跟事件推送
 *  （`live.wc.send`）保持同一个可见范围。不过滤的话，多窗口时 A 窗口的面板
 *  会列出 B 窗口的 agent，而它既点不进去也停不掉。 */
/** 这个 AI 对话会话还活着吗。**给甘特图判「上次没写完就没了」用**
 *  —— 和 pty.ts 的 isPtyAlive 一个角色，只是换一张表。
 *  查不到就是不在了：sessions 在进程内是唯一真相，会话结束时会被 delete。 */
/**
 * 从**界面之外**（目前只有手机端）往一个正在跑的会话发一条消息。
 *
 * 和 `agentChat:send` 那条 IPC 的区别只有一处：**这条会先推一个
 * `user.message` 事件**，让桌面那侧的对话流里出现这句话。
 *
 * 桌面自己发的不需要 —— AgentChatView 在调 send 之前就乐观插进去了
 *（失败会撤回）。两条路都推的话会重复显示两条。
 *
 * 事件走的是同一条推送通道，所以自动被 preload 的按会话缓冲接住
 *（每会话 1000 条，订阅时回放）：**面板没开着也不丢**，
 * 你把那个节点打开时它会补进对话流里。
 */
/**
 * **从界面之外启动的会话，把第一条消息补记一笔。**
 *
 * `agentChat:start` 那条路不推 `user.message` —— 桌面自己发的不需要
 *（AgentChatView 在调 start 之前就乐观插进对话流了）。
 * 但手机启动的没有那一步：消息直接进了 CLI，桌面和摘要都不知道它存在。
 *
 * 症状是用户实测报的原话：「启动之后没有对话」——
 * 他打的那句不见了，AI 的回复要等十几秒才来，中间那段时间界面是空的，
 * 看起来就像启动失败了。
 *
 * 由渲染层在 start 成功之后立刻调（provider.ts 的 startSession）。
 * **不做进 start 本身**：那个 handler 的同步性是承重的（见文件头那段），
 * 而且桌面走同一条路会重复显示两条。
 */
export function noteExternalFirstMessage(sessionId: string, message: string, files: { name: string; kind: string; size: number }[] = []): void { // files：灵动岛带附件起的，文字可以空、附件画成芯片，带路径的原文不进对话
  const live = sessions.get(sessionId)
  if (!live || (!message && !files.length)) return
  // 手机启动的这一轮记进甘特（这一句就是第一轮：会话可能已经忙起来了，照样新开一条）
  externalRounds.onMessage(roundSession(live), message || files.map((f) => f.name).join('、'), Date.now(), { first: true })
  // start 的同步路径在返回之前就推了 turn.start（busy=true）。这里已经不忙 = 首轮在手机拿到回执之前就结束了
  // （启动失败之类的快速收尾）：那个 turn.done 早过去了，干等下一个会把这一条的结束时刻记错、或一直挂着 —— 当场收尾
  if (live.rec.busy !== true) externalRounds.onTurnDone(live.rec.id, Date.now())
  handleEvent(live, { k: 'user.message', text: message, ...(files.length ? { files } : {}) })
}

export function deliverExternalMessage(
  sessionId: string,
  message: string,
  /** 这一轮从哪发的（turnOrigin.ts）：必填，调用方（答卡：手机 phone / 「协作」页与看板 team）各传各的 */
  turnOrigin: TurnOrigin
): { ok: boolean; error?: string } {
  return deliverExternalFrom(sessionId, message, 'manual', turnOrigin)
}

/** 仅主进程自动继续调用此来源参数；IPC/手机/工具参数不能自报来源。turnOrigin 同理只由主进程的调用方定（turnOrigin.ts） */
function deliverExternalFrom(sessionId: string, message: string, origin: SpendTurnOrigin, turnOrigin: TurnOrigin): { ok: boolean; error?: string } {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: '会话不存在（可能已被关闭）' }
  if (!message) return { ok: false, error: '消息不能为空' }
  // **走 handleEvent 而不是 emitEvent。** 两者差一层：emitEvent 只负责推给渲染层，
  // handleEvent 才会顺手把这条记进主进程的对话摘要（transcript）——
  // 而摘要正是手机端「收」那半的数据源。
  // 第一版写成 emitEvent，实测时手机上看得到 AI 的回复、**看不到自己刚发的那句**。
  //
  // **先推事件再送 CLI**：反过来的话，CLI 回得快时回答会排在提问前面
  // 甘特：空闲时新开一轮，正忙时挂到正开着的那条上。busy 要在送进 CLI 之前读（送进去之后它就忙了），
  // 但**送进去了才记**（2026-10-21 审查）：忙时三家 CLI 都拒收，先记的话甘特里多出一句没送到的话、或开一条永远等不到 turn.done 的轮次
  const busy = live.rec.busy === true
  handleEvent(live, { k: 'user.message', text: message })
  const r = deliverMessage(live, message, false, undefined, origin, turnOrigin)
  if (!r.ok) return { ok: false, error: r.error }
  externalRounds.onMessage({ ...roundSession(live), busy }, message, Date.now())
  // 送进去的同步路径里这一轮就收场了（判闸当场 fatal 之类）：turn.done 已经过去，当场收尾，别留一条开着的
  if (!busy && live.rec.busy !== true) externalRounds.onTurnDone(live.rec.id, Date.now())
  return { ok: true }
}

// ─── 电脑和手机共用的用户消息队列（P1b，spec 第 6 节）────────────────────────────────
// 队列本身是纯状态机（userQueue.ts）；这里只决定「什么时候能放下一条」。三条硬规矩：
//   1. 放行一律延到 handleEvent 整条 turn.done 链之后（setTimeout 0）：omp 的 turn.done 是 transport 在 phase 还是 prompting 时发的，
//      同 tick 放行会跳过 mcpDirty 的 close、消息按旧 MCP 进 transport 队列；Claude 改过插件时 handleEvent 末尾 stopIdleProcess 要先把旧进程停掉
//   2. 只认真结束（queueReady）：调整方向撞上资源等待时 Claude 会先来一个只修界面的 turn.done、等空闲进程被杀掉才来真的那个——
//      killing / stoppingProc 期间放行会把消息写进将被杀的进程（03:97 / 03b:43）
//   3. 不用计时器猜：只在事件上重新判一次（turn.done、进程 close、静默回执被吞、卡片回应 / 过期、继续 / 仍然发送 / 调整方向）
// 电脑界面（渲染层只留镜像 + 草稿表，useMainQueue.ts）经 agentChat:enqueue 等 IPC 往里放；agentChat:send 留给脚本，直投、忙即拒、不进队列。
// 队列只在内存：会话收尾的三条路（stopAgentChatSession / killAgentChatSessionsForWebContents / killAllAgentChatSessions）各清一次
const userQueues = new Map<string, UserQueue>()
/** 电脑上取消了手机排的那条（D4 / D9）：原话随手机的 chat 同步回包交回（syncReturnedForPhone：会确认的客户端一直给到它按 id 确认，旧客户端取一次就没）。
 *  每会话最多留最近 RETURNED_MAX 条，过了 RETURNED_TTL 没人确认 / 取就丢；会话收尾三条路一起清。只收 origin phone 的普通消息——回应（含「协作」页上答的，也记成 phone）谁都取消不了 */
const returnedForPhone = new Map<string, { id: number; text: string; at: number }[]>()
const RETURNED_MAX = 10, RETURNED_TTL = 10 * 60_000
/** 交回的那几句的 id：本进程发号、跨进程不重复（returnedIds.ts，复审 I1）——**不用队列条目号**：会话号与条目号每次启动都从 1 数，电脑一重启手机带着的过期确认会删掉新的那句 */
const nextReturnedId = createReturnedIds()
function queueOf(id: string): UserQueue { let q = userQueues.get(id); if (!q) { q = createUserQueue(); userQueues.set(id, q) } return q }

// ── 对方（ACP agent）的提问摆成的征询卡（P2f 任务 4）──────────────────────────
// 声明了表单型 elicitation 的、Qwen 借审批通道问的问题：卡由翻译器拼好（`acp/formCards.ts`），这里摆出、等用户回应、把回应交还给等着的那条请求。
// 和 AI 调 card_* 摆的卡不同：对方这一轮**正等着**这个回应，所以①不登记「摆出即暂停」（停掉这一轮就再也答不上了），②回应不当成下一条消息、不进队列。
// 一轮收尾、进程没了 / 关掉时（transport 的 `deps.dropCards`）没答的按取消交还，卡标过期
const acpCardAsks = new Map<string, { sessionId: string; card: ChatCard; resolve: (a: CardAnswer | null) => void }>()
// timeoutMs（宿主自己的卡才给，见 askChatCard）：到点没答就同「会话收尾」那样标过期、按 null 交还——等它的工具调用有网关长等待上限，过了点再答没人接
function askAcpCard(live: Live, spec: CardSpec, timeoutMs?: number): Promise<CardAnswer | null | 'unshown'> {
  const shown = publishCard(live.rec.id, spec, undefined, undefined, { returned: true }) // 回应交还给等着的调用，卡上说「已回给 AI」
  // 征询卡关着 / 定时任务里没人能答 / 界面没就绪：摆不出来，transport 按「没法显示」在对话里说一句再回取消
  if (!shown.ok) return Promise.resolve('unshown')
  // 收回应的入口第一次摆卡时才挂（只有摆过卡才会有回应；makeAcpLive 被沙箱测试整段跑，不在那里挂）
  if (!live.answerAgentCard) Object.assign(live, agentCardHooks(live))
  clearAwaitingCard(live.rec.id)
  return new Promise((resolve) => { acpCardAsks.set(shown.card.id, { sessionId: live.rec.id, card: shown.card, resolve }); if (timeoutMs) setTimeout(() => dropAcpCards(live, shown.card.id), timeoutMs).unref?.() })
}
/** 宿主自己要等用户回应的卡，按会话号摆（远程 AI 同意卡；ACP 对方的提问直接调 askAcpCard，同一份实现）。会话不在 / 已退役 → 'unshown' */
export const askChatCard = (sessionId: string, spec: CardSpec, timeoutMs?: number): Promise<CardAnswer | null | 'unshown'> => { const live = sessions.get(sessionId); return live && !roomRetired.has(live) ? askAcpCard(live, spec, timeoutMs) : Promise.resolve('unshown') }
/** 这张是不是对方问的卡、回应收不收（按卡片契约校验）。'none' = 不是，照原来的路走 */
function answerAcpCard(live: Live, cardId: string, status: 'answered' | 'cancelled', answer: unknown): 'none' | 'ok' | 'invalid' {
  const ask = acpCardAsks.get(cardId)
  if (!ask || ask.sessionId !== live.rec.id) return 'none'
  let value: CardAnswer | undefined
  if (status === 'answered') {
    const v = validateAnswer(ask.card, answer)
    if (!v.ok) return 'invalid'
    value = v.value
  }
  acpCardAsks.delete(cardId)
  settleAnsweredCard(live.rec.id, cardId)
  emitEvent(live, { k: 'card.status', cardId, status, ...(value ? { answer: value } : {}) })
  ask.resolve(value ?? null)
  scheduleRelease(live)
  return 'ok'
}
// 对方问着的那张被作废了（别的卡顶掉——publishCard 一条对话只留一张待答卡；或整条对话的待答卡过期）：那张再也答不了，按取消交还，别让对方干等（P2f 修复轮 1）
onCardExpired((sessionId, cardId) => {
  const ask = acpCardAsks.get(cardId)
  if (!ask || ask.sessionId !== sessionId) return
  acpCardAsks.delete(cardId)
  ask.resolve(null)
})
/** 挂到 live 上的两个收回应入口（见 Live 的 `answerAgentCard`）。
 *  不是电脑前答的（手机 / 团队面板 / Bot）：回应也是写给对方的话，和排队送出的一样按更严的记进这一轮与这个进程的来源——
 *  不然手机答完 Qwen 的提问，它随后的 `_qwencode/start_turn` 会被当成「都是电脑前发的」（P2f 修复轮 1，`acpCardOrigin.test.ts` 钉着） */
function agentCardHooks(live: Live): Required<Pick<Live, 'answerAgentCard' | 'answerAgentCardText'>> {
  return {
    answerAgentCard: (cardId, status, answer, turnOrigin) => {
      const r = answerAcpCard(live, cardId, status, answer)
      if (r === 'ok' && turnOrigin !== 'desk') {
        live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin)
        live.procOrigin = mergeOrigin(live.procOrigin, turnOrigin)
      }
      return r
    },
    answerAgentCardText: (payload, turnOrigin) => {
      const p = parseCardReply(payload)
      const r = p ? answerAcpCard(live, p.cardId, p.status, p.answer) : 'none'
      // 同上：不是显式 desk 的（缺省 host）一样按更严的记进来源，和 deliverCardAnswer 那条一致
      if (r === 'ok' && turnOrigin !== 'desk') {
        live.turnOrigin = mergeOrigin(live.turnOrigin, turnOrigin)
        live.procOrigin = mergeOrigin(live.procOrigin, turnOrigin)
      }
      return r
    }
  }
}
/** 这条对话里对方问着、还没答的卡（给了 only 就只那一张）：按取消交还，卡标过期 */
function dropAcpCards(live: Live, only?: string): void {
  for (const [cardId, ask] of acpCardAsks) {
    if (ask.sessionId !== live.rec.id || (only !== undefined && cardId !== only)) continue
    acpCardAsks.delete(cardId)
    settleAnsweredCard(live.rec.id, cardId)
    emitEvent(live, { k: 'card.status', cardId, status: 'expired' })
    ask.resolve(null)
  }
}
/** 这条对话有待答卡（还能点的卡 / 摆出后正等卡）：普通消息排着不放，回应与「仍然发送」照放（D2）。
 *  认 pendingCardOf 不认 hasPendingCard（裁定 R7）：「仍然发送」放出去的那条会让卡立刻过期（skipPendingCards）；
 *  判据仍认 pendingCardOf：卡过期的同一刻 card.status 事件会触发 scheduleRelease 重新判一次 */
function cardHold(live: Live): boolean { return pendingCardOf(live.rec.id) !== undefined || awaitingCardOf(live.rec.id) !== undefined }
/** 真结束了、能放下一条（Global Constraints 那一串，一个都不能少）。静默期按 slashSilence 的兜底截止算：过了截止就当没有静默。
 *  killing 只挡非 ACP（裁定 R4）：omp 被空闲 / 预算回收（reapSessionProcess）、运行中心停掉时也立 killing，可 ACP 没有 exit 回调去复位它
 *  （closeIdleAcp 的注释），挡下去就永远放不出来；ACP 的 close() 同步把 phase 落到 dead，最后那条 phase 判据已经管住了 */
function queueReady(live: Live): boolean {
  const phase = live.acp?.phase()
  return live.rec.busy !== true && !live.switching && !live.cloudStopPending && !live.runtimeStartupId && !live.dispatchAbort && !live.dispatchKey && !live.stoppingProc && !(live.killing && !live.acp)
    && !live.cardPausing && !live.selfTurn && !live.selfTurnStarting
    && (live.silence.turns <= 0 || (live.silence.until !== undefined && Date.now() > live.silence.until))
    && (phase === undefined || phase === 'ready' || phase === 'dead')
}
/** 这一轮此刻真在飞：忙着，或还在资源等待 / 占着派发槽（忙时答卡进队首与手机按停共用这一个判据） */
/** 这个会话此刻这一轮在不在跑（手机切换助理对话前判忙：在跑不许切，见 phone/asstChat.ts）。找不到会话 = false */
export function agentSessionTurnInFlight(sessionId: string): boolean {
  const live = sessions.get(sessionId)
  return live ? turnInFlight(live) : false
}
function turnInFlight(live: Live): boolean {
  return !!(live.cloudStopPending || live.runtimeStartupId || live.dispatchAbort || live.dispatchKey || live.rec.busy === true)
}
/** 各条停止路径共用：暂停用户队列（同时作废调整方向与「仍然发送」）并推一份。还没有队列就什么都不做，不凭空建一个空的（R5） */
function pauseUserQueue(live: Live): void {
  const q = userQueues.get(live.rec.id)
  if (q) { q.pause(); publishQueue(live) }
}
/** 只给还在表里的会话推（同 emitEvent 喂 chatViews 的门）：stopAgentChatSession 先删表、最后才清队列，
 *  中间 cancelRuntimeStartup 的 message.unsent、acp.onProcessGone 的 turn.done 照样走到 queueSee——状态可以改，别再给死会话推 queue.status */
function publishQueue(live: Live): void {
  const q = userQueues.get(live.rec.id); if (!q || sessions.get(live.rec.id) !== live) return
  emitEvent(live, { k: 'queue.status', q: q.view(cardHold(live)) })
  // 队列每次变都经这里：收件箱让路的判据（canHostDeliver 看用户队列）可能刚松开——空闲时取消了挡着的那条、按了停……补排一次投递（裁定 R8）。
  // 不补的话收件箱只在 turn.done / 新团队消息 / 恢复投递时再试，团队消息会一直等下去。已排着计时器（合并窗口 / turn.done 那处）就不动它
  if (live.inbox && !live.inboxTimer && live.inboxTurn?.at !== 'back' && canHostDeliver(live)) scheduleInboxFlush(live, Math.max(300, (nextInboxDue(live.inbox) ?? Date.now()) - Date.now()))
}
const releaseTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** 排一次放行判断（同一会话同时只排一个）。队列空就不排 */
function scheduleRelease(live: Live): void {
  const id = live.rec.id
  if (releaseTimers.has(id) || !userQueues.get(id)?.size()) return
  releaseTimers.set(id, setTimeout(() => { releaseTimers.delete(id); releaseQueued(live) }, 0))
}
function releaseQueued(live: Live): void {
  const q = userQueues.get(live.rec.id)
  if (!q || sessions.get(live.rec.id) !== live) return
  const hold = cardHold(live)
  // 调整方向：这一轮还在跑 → 先打断（只一次），真结束后再放被挑中的那条。
  // 被挑中的那条此刻被待答卡挡着就不打断（裁定 R2）：打断了它也发不出去，白白停掉一轮无关的；卡答了 / 过期了再判。
  // 先标「正在打断」再调 interruptManagedTurn：它可能同步推 turn.done（没有进程 / 没有在飞的轮次），那会把标记落下
  if (q.wantsInterrupt() && live.rec.busy === true) {
    if (q.heldForCard(hold)) { publishQueue(live); return }
    q.markInterrupting(); publishQueue(live); interruptManagedTurn(live.rec.id); return
  }
  if (!queueReady(live)) return
  const e = q.take(hold); if (!e) { publishQueue(live); return }
  deliverQueued(live, q, e, false)
}
function deliverQueued(live: Live, q: UserQueue, e: QueueEntry, direct: boolean): AgentChatSendResult {
  if (e.explicit) {
    const send = e.explicit
    q.accepted(e.id, direct) // removes the private slot; no fatal replay policy
    if (!send.dispatch()) { publishQueue(live); scheduleRelease(live); return { ok: false, error: tm('errCore.chat.explicitSendStopped') } }
    // room 显式发送（roomSendTarget）：用户在电脑上确认过预览后发出 → desk（turnOrigin.ts）
    const result = deliverMessage(live, send.text, false, send, undefined, 'desk')
    if (!result.ok) send.fail()
    publishQueue(live); scheduleRelease(live)
    return result
  }
  // 电脑排的：先推 released（渲染层据此建 SentMessage、甘特 noteSubmitted——必须早于 deliverMessage 同步推的 turn.start）
  // 手机排的：照旧推 user.message（渲染层归约器自己画用户轮），且只在放行这一刻推——修掉「忙时被拒的那句留在电脑对话里」。
  // **也在 deliverMessage 之前推、每条只推一次**（P1b Task 7）：挪到送进去之后的话，deliverMessage 里同步推的 turn.start / session.resuming /
  // omp 判闸当场的 fatal（ACP 那支的注释）都会排到这句话前面——用户轮落在失败提示 / 失败卡之后，手机 status.notice 的「这条 fatal 之后有没有新的用户轮」也判反。
  // 代价：它被同步拒收、留在队首等继续（或 fatal 放回队首）时，这句已经在电脑对话里了；重投时靠 shown 不再推第二遍
  // 助理代发（审查 M2）：拒收了就移出队列，那个代价不能付——会当场被拒、且拒前一个事件都不推的那种（活着却没有可写的 stdin，
  // deliverMessage「send」那支）在推 user.message 之前先判。派发占着 / Codex 忙两种 queueReady 已排除；起进程失败（failStart）紧跟一条致命错误，气泡留着是对的。
  // 不改成「收下后再推」：那会让用户轮落在 deliverMessage 同步推的 turn.start / omp 判闸 fatal 之后（上面 P1b 那条）
  const silent = e.origin === 'assistant' ? silentlyRefuses(live) : null
  if (silent) { q.remove(e.id); if (!direct) e.settle?.dropped('refused'); publishQueue(live); scheduleRelease(live); return silent }
  if (e.origin === 'desk') emitEvent(live, { k: 'queue.released', id: e.id, ...(e.ref ? { ref: e.ref } : {}), kind: e.kind, display: e.display })
  // 带附件的（手机上传，2026-10-27）：文字可以是空的，**不能退回 payload**——那里有电脑上的绝对路径，会画进两端的对话
  else if (!e.shown) {
    const files = e.display.files
    handleEvent(live, { k: 'user.message', text: files.length ? e.display.text : (e.display.text || e.payload), ...(files.length ? { files } : {}) })
    e.shown = true
  }
  const busyBefore = live.rec.busy === true
  // 这一轮的来源（turnOrigin.ts）：条目自带的 turnOrigin 优先（团队面板答卡排进来的记 team，见 deliverCardAnswer），否则按入队来源
  const from = e.turnOrigin ?? (e.origin === 'island' ? 'desk' : e.origin)
  const r = deliverMessage(live, e.payload, false, undefined, undefined, from, ['desk', 'phone'].includes(from) && e.kind !== 'cardAnswer') // 答卡 / 助理代发 / 面板代发（enqueueDesk 的 origin 恒 desk、真来源在 turnOrigin）不算用户亲手打的
  if (!r.ok) {
    // 助理代发被同步拒收：不留在队首等「继续」，移出队列并结算「没送成」（直接投递那条由 enqueueAssistant 的返回值回给调用方，不在这里重复报）
    if (e.origin === 'assistant') { q.remove(e.id); if (!direct) e.settle?.dropped('refused'); publishQueue(live); scheduleRelease(live); return r }
    q.refused(e.id, direct)
    if (e.origin === 'desk') emitEvent(live, { k: 'queue.unreleased', id: e.id, ...(e.ref ? { ref: e.ref } : {}), reason: r.error })
    publishQueue(live)
    return r
  }
  q.accepted(e.id, direct)
  e.settle?.delivered()
  // 主进程那份归约器（手机对话同源）：送进去了才记，同 agentChat:send 的 noteUser；没带显示信息的不记（同 send 那边 parseSendDisplay 为空就不记）。
  // **每条只记一次**（终审 M1，同手机排的 shown）：fatal 放回队首（Codex「model at capacity」之类）、点继续重投时电脑按 ref 换掉上一个气泡只显示一次，
  // 这里再记一遍的话手机对话里同一句出现两次。被同步拒收的那次没收下、没记，不算
  if (e.origin === 'desk') { if (!e.noDisplay && !e.shown) { chatViews.noteUser(live.rec.id, { text: e.display.text, images: e.display.images, files: e.display.files }); e.shown = true } }
  else { externalRounds.onMessage({ ...roundSession(live), busy: busyBefore }, e.payload, Date.now()); if (!busyBefore && live.rec.busy !== true) externalRounds.onTurnDone(live.rec.id, Date.now()) }
  publishQueue(live)
  return r
}
/** handleEvent 里唯一的队列入口：只改状态 + 排一次放行判断，不在这里 deliver */
function queueSee(live: Live, e: ChatEvent): void {
  const q = userQueues.get(live.rec.id); if (!q) return
  if (e.k === 'message.unsent') q.onUnsent()
  else if (e.k === 'error' && e.fatal) q.onFatal()
  else if (e.k === 'turn.done') q.onTurnDone()
  else return
  publishQueue(live)
  scheduleRelease(live)
}
/** 电脑输入框入队（agentChat:enqueue）。空闲且队列原本为空 → 当场直接投递（体验同今天的 agentChat:send，被拒就交回输入框）；否则排着等放行。
 *  这一轮算不算「电脑前亲手发的」只认显式 `origin: 'desk'`，缺省 = host（审批工具只问 desk，缺省 = 拒；终审 Minor 3） */
export function enqueueDesk(sessionId: string, payload: string, display: unknown, opts: { ref?: string; kind?: unknown; mentions?: unknown; origin?: unknown }): EnqueueResult {
  const live = sessions.get(sessionId)
  if(live?.rec.owner === 'bot')return {ok:false,error:tm('errCore.chat.explicitSendStopped')}
  if (!live) return { ok: false, error: tm('errCore.chat.sessionGone') }
  if (typeof payload !== 'string' || !payload.trim()) return { ok: false, error: tm('errCore.chat.emptyMessage') }
  const d = parseSendDisplay(display) // 复用 P1a 的清洗（≤4000 字、≤20 图 / 文件、丢绝对路径之外的字段）
  const kind = opts.kind === 'cardAnswer' || opts.kind === 'retry' ? opts.kind : 'message'
  // 对方（ACP agent）问的那张卡（P2f 任务 4）：它这一轮正等着回应，回应不进队列、直接交给它（排进队列要等这一轮结束，而这一轮在等它）
  if (kind === 'cardAnswer') {
    const acp = live.answerAgentCardText?.(payload, opts.origin === 'desk' ? 'desk' : 'host') ?? 'none'
    if (acp === 'ok') return { ok: true, id: 0, released: true, position: 0 }
    if (acp === 'invalid') return { ok: false, error: tm('errCore.chat.cardAnswerInvalid') }
  }
  const q = queueOf(sessionId)
  // 排满了（两端一起 QUEUE_MAX 条，P1b 尾巴 T2）：不收，字留在输入框（渲染层收到 ok:false 照常放回）。卡片回应不受限（canAdd）
  if (!q.canAdd(kind)) return { ok: false, error: tm('errCore.chat.queueFull', { n: QUEUE_MAX }), reason: 'queue-full' }
  const wasEmpty = q.size() === 0
  // 没带 / 带错显示信息：界面那份别拿发给 CLI 的原文整份顶上（不设长度上限、还可能带附件的绝对路径）——截到同一个上限并复制一份，且标记不进主进程归约器
  const shown = d ? { text: d.text, images: d.images ?? [], files: d.files ?? [] } : { text: capDisplayText(payload), images: [], files: [] }
  // 助理：点名块拼在发给 CLI 的原文末尾（界面那份 display 不带）；卡片回应不拼
  const payloadOut = kind === 'cardAnswer' ? payload : composeAssistantMessage(sessionId, payload, opts.mentions)
  const entry = q.add({ payload: payloadOut, display: shown, ...(d ? {} : { noDisplay: true as const }), origin: 'desk', turnOrigin: opts.origin === 'desk' ? 'desk' : 'host', kind, at: Date.now(), ...(typeof opts.ref === 'string' && opts.ref.length <= 64 ? { ref: opts.ref } : {}) })
  // 直接投递不看待答卡（裁定 R10）：卡只挡「自动放行」排着的消息。空闲时用户当场打的这句照今天直接送——
  // 打字代替点卡 = 第一句就让卡过期（deliverMessage 里的 skipPendingCards，03b），这条行为不能被队列吞掉
  if (wasEmpty && queueReady(live) && q.take(false)?.id === entry.id) {
    const r = deliverQueued(live, q, entry, true)
    return r.ok ? { ok: true, id: entry.id, released: true, position: 0 } : { ok: false, error: r.error }
  }
  publishQueue(live)
  scheduleRelease(live)
  // 回应插在队首（排在已有回应之后），位置按真实排位算，不是队尾
  return { ok: true, id: entry.id, released: false, position: q.view(false).items.findIndex((i) => i.id === entry.id) + 1 }
}
export function readUserQueue(sessionId: string): QueueViewWire | null {
  const live = sessions.get(sessionId); const q = userQueues.get(sessionId)
  return live && q ? q.view(cardHold(live)) : null
}
/** 会话整段收尾（stopAgentChatSession 的末行）时队列的最后一拍（终审 M5）：团队取消 / 成员停 / 定时任务收尾都走那里、不经界面的「新对话」——
 *  队列有过东西就先给界面推最后一份空的，窗格上的「排队 · n」收起、不再留着点了静默 ok:false 的按钮（渲染层照旧只做镜像）。
 *  这时会话已从表里删掉、publishQueue 的门关了，所以直接 emitEvent；它的输出节流（briefPusher.activity）会把已忘掉的会话记回去，随手再忘一次。
 *  然后清队列 / 等手机取回的 / 排着的放行计时器（原来那一行） */
function endUserQueue(live: Live): void {
  const id = live.rec.id
  if (userQueues.has(id)) { emitEvent(live, { k: 'queue.status', q: { items: [], paused: false, interrupting: false, holdForCard: false } }); briefPusher.forget(id) }
  dropQueueSettles(live); userQueues.delete(id); returnedForPhone.delete(id); const t = releaseTimers.get(id); if (t) { clearTimeout(t); releaseTimers.delete(id) }
}
function queueLive(id: string): { live: Live; q: UserQueue } | null {
  const live = sessions.get(id); const q = userQueues.get(id)
  return live && q ? { live, q } : null
}
// 下面几个先做到「电脑现在能做的」；手机那一层（只读判断、取回手机排的那条）在外面再包一层
export function queueRemoveDesk(sessionId: string, id: number): { ok: boolean } {
  const s = queueLive(sessionId); if (!s) return { ok: false }
  // 回应不能取消（任何一端都一样）：卡上已显示回应过，取消了卡就停在「已回应」、AI 却什么也没收到；放回输入框的还会是带机读标记的原文
  if (s.q.view(false).items.find((i) => i.id === id)?.kind === 'cardAnswer') return { ok: false }
  const e = s.q.remove(id); if (!e) return { ok: false }
  // 助理代发的：取消 = 没送成（卡片据此变「没发」）；不进手机取回列表、不往电脑输入框放回
  if (e.origin === 'assistant') { e.settle?.dropped('removed'); publishQueue(s.live); scheduleRelease(s.live); return { ok: true } }
  // 电脑排的：渲染层按 ref 放回草稿（芯片、附件都在渲染层）；灵动岛投的没有 ref，字照样放回这段对话的输入框
  if (e.origin === 'desk' || e.origin === 'island') emitEvent(s.live, { k: 'queue.returned', id: e.id, ...(e.ref ? { ref: e.ref } : {}), text: e.display.text })
  // 手机排的：原话等手机下一次拉 chat 时取走，放回手机输入框（D4 / D9）
  else { const list = returnedForPhone.get(sessionId) ?? []; list.push({ id: nextReturnedId(), text: e.display.text, at: Date.now() }); returnedForPhone.set(sessionId, list.slice(-RETURNED_MAX)) }
  // 取消也是「判据可能刚变」的事件（Task 7 修复轮 I-1）：取消掉 fatal 放回 / 被拒收留在队首的那条，后面的回应暂停也照发（R9）——不重新判就一直等到点继续
  publishQueue(s.live); scheduleRelease(s.live); return { ok: true }
}
/** 调整方向：挑中的那条挪到队首。这一刻在跑 → 要求打断（releaseQueued 发，只一次）；不在跑 → 只换次序，不留打断要求——
 *  否则它被待答卡挡着没放出去时，之后直接送进去的那一轮（手机 / 「协作」页答卡不忙时直送）一重新判就会被它打断 */
export function queueSteerAny(sessionId: string, id: number): { ok: boolean } {
  const s = queueLive(sessionId); if (!s || !s.q.steer(id, s.live.rec.busy === true)) return { ok: false }
  publishQueue(s.live); scheduleRelease(s.live); return { ok: true }
}
export function queueResumeAny(sessionId: string): { ok: boolean } {
  const s = queueLive(sessionId); if (!s) return { ok: false }
  s.q.resume(); publishQueue(s.live); scheduleRelease(s.live); return { ok: true }
}
/** 今天电脑停止键的语义：暂停队列 + 打断这一轮（不是 agentChat:stop——那个是结束整段会话）。还没有队列就只打断，不凭空建一个空的。
 *  电脑这边**总是**打断、不先看在不在跑：界面卡在「正在处理」（fatal 只放倒 busy 三支之一）时就靠这一下补 turn.done 解开（03b「崩溃后界面卡死」）；
 *  手机那边只看主进程的 rec.busy、会晚几秒，按停走 stopExternal，只在这一轮真在飞时才打断（终审 M3） */
export function queueStopAny(sessionId: string): { ok: boolean } {
  const live = sessions.get(sessionId); if (!live) return { ok: false }
  pauseUserQueue(live)
  interruptManagedTurn(sessionId); return { ok: true }
}
/** 「仍然发送」：放行一条被待答卡挡着的 */
export function queueForceAny(sessionId: string): { ok: boolean } {
  const s = queueLive(sessionId); if (!s) return { ok: false }
  s.q.forceOnce(); publishQueue(s.live); scheduleRelease(s.live); return { ok: true }
}

// ── Human explicit-send integration. Never exposed to model tools or assistant send. ──
type PreparedPaneParams = Omit<AgentChatStartParams, 'message'>
const paneStartReservations = createPaneStartReservations<PreparedPaneParams>()
type FirstSendTarget = { sessionId: string; reservation: PaneStartReservation<PreparedPaneParams>; session?: SessionRoomIdentity; config?: string; claiming?: boolean }
const firstSendTargets = new Map<string, FirstSendTarget>()
const paneSendKey = (senderId: number, pane: PaneRef): string => `${senderId}:${pane.agentLeafId}`
const paneConfigGenerations = new Map<string, number>()
/** D3 must call BEFORE writing pane CLI/account/role/model/plugin/cwd configuration, including A→B→A. */
export function invalidateRoomSendConfig(senderId: number, pane: PaneRef): void {
  const key = paneSendKey(senderId, pane)
  paneConfigGenerations.set(key, (paneConfigGenerations.get(key) ?? 0) + 1)
  paneStartReservations.invalidate(senderId, pane); firstSendTargets.delete(key)
}
// Cross-window/global edits revoke all actual prepared targets synchronously, not renderer mirrors.
onSendGlobalsInvalidated(() => {
  for (const first of firstSendTargets.values()) paneStartReservations.invalidate(first.reservation.senderId, first.reservation.pane)
  firstSendTargets.clear()
})
export function retireRoomSendTargets(event: import('../room/agentScope.ts').ScopeRetirement): void {
  for (const [key, first] of firstSendTargets) if (event.kind === 'all' || (event.kind === 'window' && first.reservation.senderId === event.senderId) || (event.kind === 'session' && first.session?.sessionId === event.sessionId)) {
    paneStartReservations.invalidate(first.reservation.senderId, first.reservation.pane)
    firstSendTargets.delete(key); paneConfigGenerations.delete(key)
  }
  if (event.kind === 'window') {
    paneStartReservations.dropWindow(event.senderId)
    for (const key of paneConfigGenerations.keys()) if (key.startsWith(`${event.senderId}:`)) paneConfigGenerations.delete(key)
  } else if (event.kind === 'all') { paneStartReservations.dropAll(); paneConfigGenerations.clear() }
}
function checkPreparedPaneStart(senderId: number, pane: PaneRef, params: unknown, sessionId: string): params is PreparedPaneParams {
  try {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return false
  if (!isPaneRef(params) || !samePane(params, pane)) return false
  const p = params as Partial<AgentChatStartParams>
  if ('message' in p || p.owner !== undefined || typeof p.cli !== 'string' || !getAdapter(p.cli) || typeof p.cwd !== 'string') return false
  if (p.sessionRoleContract !== undefined && !validPersonalRoleContract(p.sessionRoleContract)) return false
  const dir = guardDir(p.cwd); if (!dir.ok || !fs.existsSync(dir.path) || !fs.statSync(dir.path).isDirectory()) return false
  if (!accountEnvFor(p.cli, typeof p.accountId === 'string' ? p.accountId : undefined).ok) return false
  // 第三方会话不接执行清单（插件范围按启动声明推，同 planAllowed）：不去解析归属，也不因归属拒起
  if (planAllowed({ pluginServers: launchPluginServers(getAdapter(p.cli)), rec: { owner: p.owner, roleBounds: p.roleBounds } }) && executionPlanEnabled()) {
    try { resolvePlanOwner({ userData: app.getPath('userData'), cwd: p.cwd, sessionId, ...pane }) } catch { return false }
  }
  const wc = webContents.fromId(senderId)
  return !!wc && !wc.isDestroyed()
  } catch { return false }
}
/** Pure validation + private memory only. No ensure*, Live, history, process or resource. */
export function prepareRoomSendStart(senderId: number, pane: PaneRef, scope: HostScopeStamp, params: unknown): { ok: true } | { ok: false; error: 'bad-input' | 'stale' } {
  if (sendGlobalsPending() || scope.senderId !== senderId || !samePane(scope, pane)) return { ok: false, error: 'stale' }
  const sessionId = `ac-${nextId++}` // private future logical SID; no Live or public SID before reservation CAS
  if (!checkPreparedPaneStart(senderId, pane, params, sessionId)) return { ok: false, error: 'bad-input' }
  // Exact leaf+window, not a first matching node/recent session. Manual start cannot be adopted.
  for (const live of sessions.values()) if (live.wcId === senderId && live.rec.agentLeafId === pane.agentLeafId && !roomRetired.has(live)) return { ok: false, error: 'stale' }
  invalidateRoomSendConfig(senderId, pane)
  const reservation = paneStartReservations.prepare(senderId, pane, scope.paneEpoch, params)
  firstSendTargets.set(paneSendKey(senderId, pane), { reservation, sessionId })
  return { ok: true }
}
function liveSendConfig(live: Live): string {
  const r = live.rec
  // Effective values survive normal process restart/pending application. Generations reject A→B→A.
  const asked = live.refusedParams
  return JSON.stringify([live.sendConfigGeneration ?? 0, live.pluginRev, r.cli, r.accountId, r.cwd, r.pending?.model ?? asked?.model ?? r.model, r.pending?.effort ?? asked?.effort ?? r.effort,
    r.sandbox, r.approvalMode, r.roleId, r.roleBounds, r.roleContract, r.askFirst, r.skipApprovalHook, r.pluginIds, r.focusOff, r.hiddenSkillNames, r.hiddenSkillPaths])
}
function prepareExplicitEnvelope(live: Live | undefined, params: PreparedPaneParams | undefined, message: string, contextVersion: () => string, currentLive: () => Live | undefined, reservedSessionId?: string) {
  if (!live && !reservedSessionId) throw Error(tm('errCore.chat.explicitSendStopped'))
  // 还没建会话（显式首发预留）：插件范围按这家的启动声明推（launchPluginServers，与 makeAcpLive 记在 live 上的同一个来源）——
  // 不然第三方首发预览时算出续接提示、写出时（会话已建好）又不算，版本对不上，这条首发就发不出去
  const planTarget = live ?? { pluginServers: launchPluginServers(getAdapter(params!.cli)),
    rec: { id: reservedSessionId!, cwd: params!.cwd, owner: undefined, roleBounds: params!.roleBounds, agentLeafId: params!.agentLeafId, agentNodeId: params!.agentNodeId } }
  return prepareUserEnvelope({ message, contextVersion,
    ...(live && hasTimeline(live) ? { timeline: { runtime: timelineRuntime, sessionId: live.rec.id } } : {}),
    // 续接提示也只在 planAllowed 时算（个人助理、第三方会话不算：形状同 planUserNote 对助理会话的回法）
    plan: text => { const target = currentLive() ?? planTarget; return planAllowed(target) ? planUserNote(target, text) : { progress: null, hint: null, ownerKey: null } },
    effects: { identity: {}, commit: note => {
      const target = currentLive(); if (!target) throw Error(tm('errCore.chat.explicitSendStopped'))
      applyUserMessageEffects(target, message)
      target.silence = endSilence()
      if (target.rec.pluginIds.length) emitPluginStatus(target)
      if (note.progress) emitEvent(target, { k: 'plan.progress', plan: note.progress })
      if (note.hint) target.planResumeHinted = true
      if (planAllowed(target) && executionPlanEnabled()) ensurePlanTurn(target.rec.id, () => crypto.randomUUID())
      const identity = sessionRoomIdentity(target.rec.id); if (identity) markRoomTaskExposure(identity)
      handleEvent(target, { k: 'user.message', text: message })
      handleEvent(target, { k: 'turn.start' })
    } }
  })
}
const explicitSlots = new WeakMap<ExplicitSend, { live: Live; id: number }>()
function enqueueExplicitSend(live: Live, send: ExplicitSend): boolean {
  if (!send.validate() || live.switched?.pending()) return false // 欠着交接：显式发送不带交接，会让新来的这家没有前文就答
  const q = queueOf(live.rec.id)
  if (!q.canAdd('message')) return false
  const direct = q.size() === 0 && queueReady(live) && !cardHold(live)
  const e = q.add({ origin: 'desk', kind: 'message', payload: '', display: { text: '', images: [], files: [] }, at: Date.now(), explicit: send })
  explicitSlots.set(send, { live, id: e.id })
  if (direct) return deliverQueued(live, q, e, true).ok
  publishQueue(live); scheduleRelease(live); return true
}
function cancelExplicitSlot(send: ExplicitSend): void {
  const slot = explicitSlots.get(send); if (!slot) return
  const { live, id } = slot
  const removed = userQueues.get(live.rec.id)?.remove(id, send)
  if (removed) { publishQueue(live); scheduleRelease(live) }
  // A claimed handoff is never cancelled/replayed. Only this intent's prewrite wait may stop.
  else if (live.explicitSend === send && ['cancelled', 'stale'].includes(send.state().phase)) {
    // ACP interrupt() clears its whole queue. Leave the shared handshake alone;
    // the original reference fails its final fence without cancelling other input.
    if (!live.acp && (live.runtimeStartupId || live.dispatchAbort)) {
      cancelRuntimeStartup(live)
      live.planTurnSyntheticDone = true
      try { handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } }) }
      finally { live.planTurnSyntheticDone = false }
    }
  }
}
/** Current target facts, evaluated again at EVERY final transport boundary. */
export function roomSendTarget(senderId: number, pane: PaneRef, scope: HostScopeStamp, identity: SessionRoomIdentity | null, bind: (identity: SessionRoomIdentity) => boolean): RoomSendTarget | null {
  if (sendGlobalsPending()) return null
  const key = paneSendKey(senderId, pane), first = firstSendTargets.get(key)
  const validFirst = first && first.reservation.paneEpoch === scope.paneEpoch && samePane(first.reservation.pane, pane)
  let live = identity ? sessions.get(identity.sessionId) : undefined
  if (identity && (!live || sessionRoomIdentity(identity.sessionId)?.sessionEpoch !== identity.sessionEpoch || live.wcId !== senderId || !samePane(identity, pane))) return null
  if (validFirst && first.session && (!identity || first.session.sessionId !== identity.sessionId || first.session.sessionEpoch !== identity.sessionEpoch)) return null
  if (!live && (!validFirst || (!first.claiming && !paneStartReservations.current(first.reservation)))) return null
  const params = validFirst ? first.reservation.params : undefined
  const cli = live?.rec.cli ?? params!.cli, accountId = live?.rec.accountId ?? params?.accountId
  if (!accountEnvFor(cli, accountId).ok) return null
  const cwd = live?.rec.cwd ?? params!.cwd
  if (!guardDir(cwd).ok) return null
  const currentConfig = live ? liveSendConfig(live) : undefined
  const version = JSON.stringify([sendGlobalsGeneration(), paneConfigGenerations.get(key) ?? 0, accountConfigurationGeneration(), pluginConfigurationGeneration(), validFirst && (!live || first.config === currentConfig) ? first.reservation.generation : currentConfig])
  const currentLive = (): Live | undefined => first?.session ? sessions.get(first.session.sessionId) : live
  return {
    key: validFirst ? `${key}:first:${first.reservation.generation}` : `${key}:${identity!.sessionEpoch}`,
    version, label: `${cli} · ${pane.agentLeafId}`, willQueue: !!live && (!queueReady(live) || cardHold(live) || !!userQueues.get(live.rec.id)?.size()),
    ...(identity ? { sessionId: identity.sessionId, sessionEpoch: identity.sessionEpoch } : {}),
    prepare: (text, context) => prepareExplicitEnvelope(live, params, text, context, currentLive, validFirst ? first.sessionId : undefined),
    cancel: cancelExplicitSlot,
    enqueue: send => {
      if (!send.validate()) return false
      if (live) return enqueueExplicitSend(live, send)
      if (!validFirst || !paneStartReservations.claim(first.reservation)) return false
      first.claiming = true
      const wc = webContents.fromId(senderId)
      if (!wc || wc.isDestroyed() || !checkPreparedPaneStart(senderId, pane, params, first.sessionId)) { first.claiming = false; return false }
      const result = startManagedPane(wc, { ...params, message: send.text }, { send, first, bind: created => {
        const actual = sessionRoomIdentity(created.rec.id)
        if (firstSendTargets.get(key) !== first || !actual || !bind(actual)) return false
        first.session = actual; first.config = liveSendConfig(created); live = created
        return true
      } })
      if (!result.ok) first.claiming = false
      return result.ok
    }
  }
}

// ─── 手机那一层（P1b Task 7，spec 6.4–6.6）：只读判断、宿主命令、取消放回手机。判断全在这一处（同 answerCardExternal），
// phone/server.ts 只取参、留痕、按 ExternalQueueError 回码（phone/queueAction.ts）
export type ExternalQueueError = 'gone' | 'read-only' | 'desk-command' | 'empty' | 'not-found' | 'card-answer' | 'refused' | 'queue-full'
export type ExternalQueueResult =
  | { ok: true; id?: number; released?: boolean; position?: number; text?: string }
  | { ok: false; error: ExternalQueueError; detail?: string }
/** 改模型 / 强度的内核（电脑 agentChat:setParams 与手机 phoneSetParamsExternal 共用）。三条路与回写 rec 的规矩见 applyParams.ts */
function applyParams(live: Live, clean: { model?: string; effort?: string }): void {
  live.sendConfigGeneration = (live.sendConfigGeneration ?? 0) + 1
  const { model, effort } = live.refusedParams ?? {}
  live.refusedParams = { ...(clean.model === undefined && model !== undefined ? { model } : {}), ...(clean.effort === undefined && effort !== undefined ? { effort } : {}) }
  const adapter = getAdapter(live.rec.cli)
  // 写 slash 的那条路（Claude）：applyParamsTo 交来的行先按命令名收齐（后写覆盖先写），bumpSilence 那一下再决定写不写。
  // 一轮在跑时切的不写：CLI 要等这一轮说完才处理 slash，现在写的话回执落在这一轮的结尾，按计数吞掉的是这一轮的回答、放出去的是回执。
  // 记进 slashOwed，这一轮真结束时由 handleEvent 写；rec 照旧回写成新值（工具栏立刻显示新选的，下一条起生效）。
  // 不在跑时当场写，手上还欠着的（CLI 要自己另起一轮时推迟了的）一起写——同名的取这次的，免得晚写的旧值把这次的盖回去
  const owe = adapter?.paramChange === 'slash' && turnInFlight(live)
  const lines: Record<string, string> = { ...live.slashOwed }
  live.rec = applyParamsTo(live.rec, {
    paramChange: adapter?.paramChange,
    acp: live.acp,
    stdinAlive: !!live.proc?.stdin,
    writeStdin: (m) => { lines[m.slice(0, m.indexOf(' '))] = m },
    bumpSilence: (sent) => {
      if (!sent) return // 这次一条都没写（比如只清掉强度）：欠着的照旧等
      if (owe) { live.slashOwed = lines; return }
      const all = Object.values(lines)
      live.slashOwed = undefined
      for (const m of all) writeStdin(live, m, undefined, true)
      live.silence = silenceAfterSlash(live.silence, all.length, Date.now())
      live.silenceProc = live.proc
    }
  }, clean)
}
/** 这段对话里选的模型 / 强度留不留给以后的新对话（偏好 lastModelChoice）：只有普通对话与个人助理，团队 / 定时 / Bot / 无痕 / 带角色的都不留 */
function remembersParams(live: Live): boolean {
  return (!live.rec.owner || live.rec.owner === 'assistant') && !live.rec.assistantIncognito &&
    !live.rec.roleId && !live.personalRoleReceipt && !live.personalRoleNativeId
}
/** ACP 那条路换的没被接受（transport 已经报过那句提示）：记录退回此刻真在用的，工具栏、手机、面板上的模型列和用量都跟着它（settleRefused），留给新对话的那份也退（keptAfterRefusal） */
function paramsRefused(live: Live, tried: ModelParams, inUse: { model: string; effort: string }): void {
  const settled = settleRefused(live.rec, tried, inUse)
  if (!settled) return
  live.rec = { ...live.rec, ...settled.back }
  live.refusedParams = { ...live.refusedParams, ...settled.asked }
  briefPusher.touch(live.wcId)
  emitEvent(live, { k: 'params.changed', ...settled.back })
  const kept = remembersParams(live) ? keptAfterRefusal(getPrefs().lastModelChoice?.[live.rec.cli], settled, live.rec.model) : null
  if (kept) rememberLastModelChoice({ [live.rec.cli]: kept })
}
/** 普通队列这条路收不收手机的动作。Bot 恒不收：它的话、停止、答卡由 phone/server.ts 转给挂着的 Bot 窗格（2026-12-24），不能借普通队列。 */
function phoneReadOnly(live: Live): boolean { return live.rec.owner === 'team' || live.rec.owner === 'schedule' || live.rec.owner === 'bot' }
/** 手机能不能往这段对话传附件（2026-10-27）：同发消息那道（会话在、不是团队成员 / 定时任务），再加「有自己的暂存 key」。
 *  **用会话自己的 attachKey**（画布节点 id，同电脑拖文件进这段对话）：只有它的暂存子目录进了 Claude 的 --add-dir（attachmentSpawnDirs）、
 *  里面的图片才展开成原生图片块（writeStdin），会话在线时也不被清扫（attachKeysOfLiveSessions）；会话重启 key 不变，传过的附件还查得到。
 *  （第一版另起了 phone-<会话 id>：AI 读不到、图片不展开、重启就丢——第二轮审查 H1）。判断只在这里，server.ts 只照着回码 */
export function phoneCanAttach(sessionId: string): { ok: true; key: string } | { ok: false; error: 'gone' | 'read-only' | 'no-key' } {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'gone' }
  if (phoneReadOnly(live)) return { ok: false, error: 'read-only' }
  return live.rec.attachKey ? { ok: true, key: live.rec.attachKey } : { ok: false, error: 'no-key' }
}
// ─── 手机的「模型键」（2026-10-28，spec 2026-10-28-phone-model-key-design.md）：事实与清单在这里取，判断在 phoneParams.ts ───
/** 手机点开菜单时等探测的上限：探测慢（omp 要起进程）就先给缓存 / 兜底并标 loading，手机隔几秒再问一次（探测在后台继续，成功会落盘） */
const PHONE_CATALOG_WAIT_MS = 1500
/** 自动触发的清单查询最多等多久。比手机那条宽一点（本机没有 5 秒查询时限），
 *  但远小于 omp 冷探测的 9.3 秒 —— 等不到就先给缓存 / 兜底，真清单随后由 publish 推上来。 */
const AUTO_CATALOG_WAIT_MS = 2500

/** 强度档的名字：适配器里写死的是中文，按电脑界面语言换成已有的 chat.effort.level.* 词条（没有这个档位的词条就用适配器给的名字） */
const phoneEffortName: EffortName = (id, fallback) => {
  const key = ('chat.effort.level.' + id) as Parameters<typeof tm>[0]
  const t = tm(key)
  return t === key ? fallback : t
}
function phoneParamsFacts(live: Live): PhoneParamsFacts {
  const eff = effectiveParams(live.rec) // 待生效的盖过当前值（终审 I1）
  return { cli: live.rec.cli, model: eff.model, effort: eff.effort, readonly: phoneReadOnly(live), turnInFlight: turnInFlight(live) }
}
/** 同步版清单：上次探测的缓存 → 兜底。只用来给 chat 回包的 cfg 找标签，以及 setParams 的第一道校验 */
function catalogNow(adapter: CliAdapter | undefined, accountId?: string): { models: import('../../shared/agentChat').ChatModelOption[]; source: 'probe' | 'cache' | 'fallback' | 'none'; note?: string } {
  if (!adapter) return { models: [], source: 'none' }
  // 通用 ACP agent：同 resolveAdapterModels 那支，它最近一次报过的那份（acp-state.json）→ 空
  if (adapter.auth === 'acp') return resolveAcpModels(acpState.get(adapter.id), adapter.displayName)
  const cached = readCatalog()[catalogKeyOf(adapter.id, accountId)] // 按账号：Raven 的校验不能读默认账号的缓存
  return resolveModels({ cached: cached?.models, fallback: adapter.capabilities.models, cachedAt: cached?.at })
}
/** 手机要的清单：等探测至多 PHONE_CATALOG_WAIT_MS；没等到 → 缓存 / 兜底 + status:'loading' */
export async function phoneCatalogFor(cli: string, accountId?: string): Promise<{ models: import('../../shared/agentChat').ChatModelOption[]; cliLevels: EffortLevel[]; state: import('../../shared/agentChat').ModelCatalogState }> {
  const adapter = getAdapter(cli)
  if (!adapter) return { models: [], cliLevels: [], state: { status: 'error', source: 'none' } }
  const cliLevels = adapter.capabilities.effortLevels ?? []
  const r = await loadModelCatalogWithin(adapter.id, PHONE_CATALOG_WAIT_MS, accountId)
  return { models: r.models, cliLevels, state: r.modelCatalog }
}
/** chat 回包的 cfg：会话不在 = null（回包就不带 cfg，手机退回相机键） */
export function readPhoneCfg(sessionId: string): PhoneCfg | null {
  const live = sessions.get(sessionId)
  if (!live) return null
  const adapter = getAdapter(live.rec.cli)
  return buildCfg(phoneParamsFacts(live), catalogNow(adapter, live.rec.accountId).models, adapter?.capabilities.effortLevels, phoneEffortName)
}
/** chatParams（已启动）：会话不在 = null（server 回 404 gone） */
export async function readPhoneParams(sessionId: string): Promise<ParamsView | null> {
  const live = sessions.get(sessionId)
  if (!live) return null
  const c = await phoneCatalogFor(live.rec.cli, live.rec.accountId)
  return buildParamsView(true, phoneParamsFacts(live), c.models, c.cliLevels, c.state, phoneEffortName)
}
/** chatParams（没启动）：cli 由渲染层的 startPlan 说了算（能接上旧对话就接，否则第一个可用的）。没有当前模型 / 强度，没有只读 / 忙 */
export async function readPhoneParamsFor(cli: string): Promise<ParamsView> {
  const c = await phoneCatalogFor(cli)
  return buildParamsView(false, { cli, readonly: false, turnInFlight: false }, c.models, c.cliLevels, c.state, phoneEffortName)
}
/** 手机改模型 / 强度：闸门与校验在 phoneParams.ts（decideSetParams），三条路在 applyParams。
 *  清单先用缓存 / 兜底校验；id 不在里面再等一次探测（omp 的清单要探测，缓存可能是空的）。等探测期间会话可能没了 / 开始回答——等完重取事实再判一次 */
export async function phoneSetParamsExternal(sessionId: string, input: unknown): Promise<{ ok: true; model: string; effort: string } | { ok: false; error: SetParamsError }> {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'gone' }
  if (phoneReadOnly(live)) return { ok: false, error: 'read-only' }
  const adapter = getAdapter(live.rec.cli)
  const cliLevels = adapter?.capabilities.effortLevels
  let models = catalogNow(adapter, live.rec.accountId).models
  const first = decideSetParams(phoneParamsFacts(live), input, models, cliLevels)
  if (!first.ok && first.error === 'bad-model' && adapter) models = (await loadModelCatalogWithin(adapter.id, PHONE_CATALOG_WAIT_MS, live.rec.accountId)).models
  if (sessions.get(sessionId) !== live) return { ok: false, error: 'gone' }
  const d = decideSetParams(phoneParamsFacts(live), input, models, cliLevels)
  if (!d.ok) return d
  briefPusher.touch(live.wcId) // 面板上的模型列要跟着变（同电脑 agentChat:setParams）
  applyParams(live, d.clean)
  // 电脑工具栏的本地选择（modelSel / effortSel）要跟着改（终审 I2）：不推的话它一直显示电脑上上次选的值，而下一条消息按手机选的在跑
  handleEvent(live, { k: 'params.changed', ...(d.clean.model !== undefined ? { model: d.clean.model } : {}), ...(d.clean.effort !== undefined ? { effort: d.clean.effort } : {}) })
  const now = effectiveParams(live.rec)
  return { ok: true, model: now.model ?? '', effort: now.effort ?? '' }
}
/** 手机发一条：入队（空闲且队列原本为空就当场送，同电脑 enqueueDesk）。user.message 只在放行那一刻推（deliverQueued）——忙时不再「先画上、再被拒」。
 *  直接投递不看待答卡（裁定 R10，同电脑）：手机打字代替点卡照旧让卡过期；忙时排的才被卡挡、等「仍然发送」 */
export function enqueueExternal(
  sessionId: string,
  text: string,
  /** 带附件时（2026-10-27 手机上传）：phone/upload.ts 的 phoneSendParts 拼好的「发给 AI 的原文 + 显示信息」；不带就是纯文字 */
  parts?: { payload: string; display: { text: string; images: string[]; files: { name: string; kind: string; size: number; path?: string }[] } },
  /** 助理会话的点名项（手机 @，主进程用电脑目录核对 / 重算过的 MentionRef[]；composeAssistantMessage 再清洗、登记短码与授权）。别的会话忽略 */
  mentions?: unknown,
  from: 'phone' | 'island' = 'phone' // 灵动岛：人在电脑前，不标「手机」、取消时字放回电脑输入框
): ExternalQueueResult {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'gone' }
  if (phoneReadOnly(live)) return { ok: false, error: 'read-only' }
  const t = typeof text === 'string' ? text.trim() : ''
  const hasFiles = !!parts && parts.display.files.length > 0
  if (!t && !hasFiles) return { ok: false, error: 'empty' }
  if (t && isHostCommand(t)) return { ok: false, error: 'desk-command' } // D3：/model /effort /compact /mention /协作 只在电脑上（P3 再按清单开放）
  const q = queueOf(sessionId)
  if (!q.canAdd('message')) return { ok: false, error: 'queue-full' } // 排满了（同电脑 enqueueDesk，T2）：409，手机按 reason 说自己那句
  const wasEmpty = q.size() === 0
  // 助理会话（2026-11-03 手机助理）：同电脑 enqueueDesk——原文末尾拼点名块与「上次代发结果」块，并让这条新消息取消挂着的代发卡。放在 canAdd 之后：排满被拒时不白白取消卡。界面显示的话不带块
  const body = hasFiles ? parts!.payload : t
  const payload = live.rec.owner === 'assistant' ? composeAssistantMessage(sessionId, body, mentions) : body
  const entry = q.add({ payload, display: hasFiles ? parts!.display : { text: t, images: [], files: [] }, origin: from, kind: 'message', at: Date.now() })
  if (wasEmpty && queueReady(live) && q.take(false)?.id === entry.id) {
    const r = deliverQueued(live, q, entry, true)
    // detail 留着 deliverMessage 的拒收原句（写死的中文）只供排查；手机回包按 refused 一律换成电脑语言的一句（phone/queueAction.ts）
    return r.ok ? { ok: true, id: entry.id, released: true, position: 0 } : { ok: false, error: 'refused', detail: r.error }
  }
  publishQueue(live)
  scheduleRelease(live)
  return { ok: true, id: entry.id, released: false, position: q.view(false).items.findIndex((i) => i.id === entry.id) + 1 }
}
/** 会话此刻的事实，给助理代发的路由和卡上「此刻」用（不暴露 Live 本身） */
export function assistantLiveFacts(sessionId: string | undefined): { alive: boolean; busy: boolean; card: boolean } {
  const live = sessionId ? sessions.get(sessionId) : undefined
  return live ? { alive: true, busy: turnInFlight(live), card: cardHold(live) } : { alive: false, busy: false, card: false }
}
/** settle 至多触发一次：队列的几条路径（放行 / 取消 / 收尾 / 拒收）不会互相重复报 */
function once(s: QueueSettle): QueueSettle {
  let done = false
  return { delivered: () => { if (!done) { done = true; s.delivered() } }, dropped: (r) => { if (!done) { done = true; s.dropped(r) } } }
}
/** 会话收尾时队列里还排着的助理代发：结算成「没送成」（三条收尾路径都先调它再删队列） */
let assistantEndHook: ((chatKey: string) => void) | null = null
/** 助理的代发卡要在助理对话收尾时作废（assistant/service.ts 装配时挂上；这里不 import 它，免得多一条循环依赖） */
export function setAssistantEndHook(fn: (chatKey: string) => void): void { assistantEndHook = fn }
function dropQueueSettles(live: Live): void {
  for (const e of userQueues.get(live.rec.id)?.clear() ?? []) e.settle?.dropped('session-end')
  if (live.rec.owner === 'assistant' && live.rec.assistantChatKey) assistantEndHook?.(live.rec.assistantChatKey)
}
/** 助理代发进队列（第 3 份 Ruling 1）：空闲且队列原本为空就当场送，否则排着等这一轮结束；user.message 只在放行那一刻推（同手机）。
 *  text 是用户在确认卡上核过的原文（已过 validateSendText），这里拼出处行。origin 单独记 'assistant'：不进手机的取回列表、队列条不标「手机」 */
export function enqueueAssistant(sessionId: string, text: string, settle: QueueSettle): ExternalQueueResult {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'gone' }
  if (live.rec.owner === 'team' || live.rec.owner === 'schedule' || live.rec.owner === 'assistant' || live.rec.owner === 'bot') return { ok: false, error: 'read-only' }
  const q = queueOf(sessionId)
  if (!q.canAdd('message')) return { ok: false, error: 'queue-full' }
  const wasEmpty = q.size() === 0
  const payload = buildSendText(text)
  const entry = q.add({ payload, display: { text: payload, images: [], files: [] }, origin: 'assistant', kind: 'message', at: Date.now(), settle: once(settle) })
  if (wasEmpty && queueReady(live) && q.take(false)?.id === entry.id) {
    const r = deliverQueued(live, q, entry, true)
    return r.ok ? { ok: true, id: entry.id, released: true, position: 0 } : { ok: false, error: 'refused', detail: r.error }
  }
  publishQueue(live)
  scheduleRelease(live)
  return { ok: true, id: entry.id, released: false, position: q.view(false).items.findIndex((i) => i.id === entry.id) + 1 }
}
/** 会话在、手机能写：给出会话与它已有的队列（没有就不建——停止 / 继续 / 仍然发送同电脑那几个，不凭空建空队列） */
function phoneQueueOf(sessionId: string): { live: Live; q: UserQueue | undefined } | ExternalQueueResult {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'gone' }
  if (phoneReadOnly(live)) return { ok: false, error: 'read-only' }
  return { live, q: userQueues.get(sessionId) }
}
function isErr(x: unknown): x is ExternalQueueResult { return !!x && typeof x === 'object' && 'ok' in x }
export function queueSteerExternal(sessionId: string, id: number): ExternalQueueResult {
  const s = phoneQueueOf(sessionId); if (isErr(s)) return s
  return queueSteerAny(sessionId, id).ok ? { ok: true } : { ok: false, error: 'not-found' }
}
/** 取消一条（D4）：手机排的回原话（手机放回自己的输入框）；电脑排的推 queue.returned 给电脑放回草稿。回应谁都取消不了（同 queueRemoveDesk） */
export function queueCancelExternal(sessionId: string, id: number): ExternalQueueResult {
  const s = phoneQueueOf(sessionId); if (isErr(s)) return s
  if (!s.q) return { ok: false, error: 'not-found' }
  if (s.q.view(false).items.find((i) => i.id === id)?.kind === 'cardAnswer') return { ok: false, error: 'card-answer' }
  const e = s.q.remove(id); if (!e) return { ok: false, error: 'not-found' }
  if (e.origin === 'assistant') { e.settle?.dropped('removed'); publishQueue(s.live); scheduleRelease(s.live); return { ok: true } }
  publishQueue(s.live); scheduleRelease(s.live) // 同 queueRemoveDesk：取消之后重新判一次（I-1）
  if (e.origin === 'phone') return { ok: true, text: e.display.text }
  emitEvent(s.live, { k: 'queue.returned', id: e.id, ...(e.ref ? { ref: e.ref } : {}), text: e.display.text })
  return { ok: true }
}
export function queueResumeExternal(sessionId: string): ExternalQueueResult {
  const s = phoneQueueOf(sessionId); if (isErr(s)) return s
  queueResumeAny(sessionId); return { ok: true }
}
export function queueForceExternal(sessionId: string): ExternalQueueResult {
  const s = phoneQueueOf(sessionId); if (isErr(s)) return s
  queueForceAny(sessionId); return { ok: true }
}
/** 手机按停 = 暂停队列 + 打断这一轮（同电脑停止键）。**不是 agentChat:stop**——那个是结束整段会话。
 *  **只在这一轮真在飞时打断**（终审 M3）：手机的 busy 要晚 0.9–5 秒，这一轮刚结束时按停照样打到这里；照打的话空闲的 Claude 会被 stopTurnProcess 停掉进程、
 *  补一个中断的 turn.done、电脑上冒「已停下这一轮」，下一条还得冷启动 resume。暂停照做（用户按停就是不想让排着的接着发） */
export function stopExternal(sessionId: string): ExternalQueueResult {
  const s = phoneQueueOf(sessionId); if (isErr(s)) return s
  pauseUserQueue(s.live)
  if (turnInFlight(s.live)) interruptManagedTurn(sessionId)
  return { ok: true }
}
/** 手机 chat 回包里的队列（只读看，不建）。不带电脑的草稿号 ref（手机用不上）；回应那条剥掉机读标记（同电脑工具栏）。会话不在 = null */
export function readPhoneQueue(sessionId: string): { view: QueueViewWire; readOnly: boolean } | null {
  const live = sessions.get(sessionId); if (!live) return null
  const q = userQueues.get(sessionId)
  const v: QueueViewWire = q ? q.view(cardHold(live)) : { items: [], paused: false, interrupting: false, holdForCard: false }
  const items = v.items.map((r) => ({ id: r.id, text: queueRowText(r), images: r.images, files: r.files, origin: r.origin, kind: r.kind }))
  return { view: { ...v, items }, readOnly: live.rec.owner !== 'bot' && phoneReadOnly(live) }
}
/** Wait responses must not deliver or acknowledge drafts; send the client down the original read path. */
export function hasReturnedForPhone(sessionId: string): boolean {
  const now = Date.now()
  return returnedForPhone.get(sessionId)?.some(item => now - item.at < RETURNED_TTL) ?? false
}

/** 电脑上取消了手机排的那几条，交给手机的 chat 同步回包（≤ RETURNED_MAX 条、RETURNED_TTL 内的）。**按 id 确认**（P1b 尾巴 T1 / 终审 M6，2026-10-25）：
 *  · ack 是数组（哪怕空的）= 这个客户端会确认：先删掉它确认过的（已经放回输入框了），剩下的照给、**不取走**——那一拍的回包被扔了
 *    （网页拉到一半走开 / 整页刷新、iOS 换了会话）下一拍还在。id 是本进程发的号（nextReturnedId，跨进程不重复，复审 I1）——**不是队列条目号**：
 *    会话号与条目号每次启动都从 1 数，用它的话电脑一重启手机带着的过期确认会删掉新的那句；客户端按 id 去重；
 *  · ack 为 null（P1a / P1b 的旧 App，请求里没有 ackReturned）= 照旧取一次就没：P1b 的 iOS 每收到一次就放回一次，每拍都给它会堆出好几行「已取消」。
 *  两台手机同时配对、都开着这段对话时，确认之前两边都可能放回一次（已知，03b）。过期 / 超过 10 条照旧丢 */
export function syncReturnedForPhone(sessionId: string, ack: readonly number[] | null): { id: number; text: string }[] {
  const all = returnedForPhone.get(sessionId); if (!all) return []
  const now = Date.now()
  const live = all.filter((x) => now - x.at < RETURNED_TTL)
  const keep = ack === null ? [] : live.filter((x) => !ack.includes(x.id))
  if (keep.length) returnedForPhone.set(sessionId, keep); else returnedForPhone.delete(sessionId)
  return (ack === null ? live : keep).map(({ id, text }) => ({ id, text }))
}

/** 手机读：这个会话里各张征询卡最新的状态（落盘记录里的旧卡按它改，phone/history.ts） */
export function readCardStates(sessionId: string): ReadonlyMap<string, CardState> {
  return transcripts.cardStates(sessionId)
}
/** 会话归属（团队成员的卡手机上不答，phone/cards.ts deskOnlyReason）；会话不在 = undefined */
export function sessionOwnerOf(sessionId: string): string | undefined {
  return sessions.get(sessionId)?.rec.owner
}

// ─── 手机审批（竞品评审 G3，2026-11-02）──────────────────────────────────────────────────────────────
// 手机能看见「这段对话在等你批准什么」，并回「允许一次 / 拒绝」。判断全在这一处（同 answerCardExternal）：
//   · 只认这段对话此刻在等的那一项（phoneApprovals.pendingOf）——手机是不可信客户端，id 对不上就是 expired；
//   · 团队成员 / 定时任务 / 个人助理的会话一律不收（只能在电脑上批）；
//   · 「本对话允许」已收掉（首启 B 期，2026-11-27）：scope:'chat' 一律拒（chat-allow-gone），手机批准永远只算这一次；
//   · 允许一次与电脑上点「允许」走同一个出口（resolveApprovalGlobal / acp.resolveApproval），approval.resolved 事件照常由 onApprovalSettled 驱动。
export type ExternalApprovalError = 'expired' | 'desk-only' | 'invalid' | 'chat-allow-gone'
export function approveExternal(sessionId: string, approvalId: unknown, decision: unknown, scope: unknown):
  { ok: true; decision: 'allow' | 'deny'; scope: 'once' } | { ok: false; error: ExternalApprovalError } {
  const live = sessions.get(sessionId)
  if (!live) return { ok: false, error: 'expired' }
  if (live.rec.owner === 'team' || live.rec.owner === 'schedule' || live.rec.owner === 'assistant' || live.rec.owner === 'bot') return { ok: false, error: 'desk-only' }
  if (typeof approvalId !== 'string' || !approvalId) return { ok: false, error: 'invalid' }
  if (decision !== 'allow' && decision !== 'deny') return { ok: false, error: 'invalid' }
  if (scope === 'chat') return { ok: false, error: 'chat-allow-gone' }
  // session-edits（「这段对话里改文件都不用再问」）只在电脑上给：手机带来也只算这一次（首启 B 期任务 5）
  if (scope !== undefined && scope !== 'once' && scope !== 'session-edits') return { ok: false, error: 'invalid' }
  if (!phoneApprovals.pendingOf(sessionId).some((p) => p.approvalId === approvalId)) return { ok: false, error: 'expired' }
  // 命中链与电脑 IPC 同序：hook 那路 → 审批工具那路（scope 恒 once）→ ACP
  const hit = resolveApprovalGlobal(approvalId, decision, '') || resolvePrompt(sessionId, approvalId, decision, 'once') || !!live.acp?.resolveApproval(approvalId, decision)
  if (!hit) return { ok: false, error: 'expired' }
  return { ok: true, decision, scope: 'once' }
}
/** 这段对话此刻在等的审批（给手机画卡；详情遮过密钥、截过长度）。没有 / 会话不在 / 不是手机能批的归属 = null */
export function phoneApprovalOf(sessionId: string): PhoneApprovalView | null {
  const live = sessions.get(sessionId)
  if (!live || live.rec.owner === 'team' || live.rec.owner === 'schedule' || live.rec.owner === 'assistant' || live.rec.owner === 'bot') return null
  const p = phoneApprovals.pendingOf(sessionId)[0]
  if (!p) return null
  const v = phoneApprovalView(p)
  // 标题是 approvalRegistry 按中文拼的（「运行 …」/「修改 …」）；手机按电脑当前界面语言重拼，命令 / 文件名部分原样
  const m = /^(运行|修改) ([\s\S]*)$/.exec(v.title) // i18n-allow: 认 approvalRegistry 生成的中文前缀
  if (m) v.title = tm(m[1] === '运行' ? 'errCore.phone.approvalRun' : 'errCore.phone.approvalEdit', { what: m[2] }) // i18n-allow: 同上
  return v
}

/** 把插件接进一条对话（「接上」按钮 / 卡片选中 / 手机回应卡片共用）：逐个判能不能接，能接的一次合进列表——
 *  有工具的只标一次 MCP 变化，CLI 只重启一次。installed 由调用方传入时整个操作只扫一次盘 */
function attachToLive(live: Live, ids: readonly string[], installed = listPlugins()): PluginListReply {
  const results: PluginListReply['results'] = ids.map((id) => {
    const p = installed.find((x) => x.id === id)
    const v = attachVerdict(live.rec, id, p, !!p && p.enabled !== false, live.rec.cli)
    return v === 'ok' || v === 'already' ? { id, ok: true } : { id, ok: false, reason: v }
  })
  const next = attachIds({ pluginIds: live.rec.pluginIds, rev: live.pluginRev }, results.filter((r) => r.ok).map((r) => r.id))
  if (next.added.length) {
    const wasEmpty = live.rec.pluginIds.length === 0
    // focusOff：只有列表从空变非空才清（范围裁决 9）——别把用户点过的「恢复完整工具」悄悄撤销
    live.rec = { ...live.rec, pluginIds: next.pluginIds, focusOff: wasEmpty ? false : live.rec.focusOff }
    live.pluginRev = next.rev
    if (next.added.some((id) => pluginHasTools(installed.find((p) => p.id === id)))) markMcpDirty(live)
    emitPluginStatus(live, installed)
  }
  return { ok: results.some((r) => r.ok), pluginIds: [...live.rec.pluginIds], rev: live.pluginRev, results }
}

/** 不经这条对话自己的界面回应它在等的那张卡（「协作」页与看板 P2 T23 / 手机 2026-10-21 共用）：
 *  ① 推 card.status 让对话里那张卡也标已回应 ② 带回应标记的消息送进会话（同 deliverExternalMessage：先推 user.message 再送）。
 *  它这一轮还没结束（比如上级的追加刚送到、正在跑）：回应进用户队列队首（kind cardAnswer：排在已有回应之后、普通消息之前，不受待答卡挡），
 *  这一轮真结束后由共用队列先送 —— 不能让用户答了却被拒、还以为卡过期了（P2 夹具验收抓到的时序）。卡片当场标已回应、不再算待回应，免得再答一次。
 *  origin 记 phone：放行时照旧推 user.message（与原来这一轮结束后 deliverExternalMessage 推的那条一致）；忙时连答两张卡两条都留着（原来单槽会覆盖） */
function deliverCardAnswer(live: Live, cardId: string, status: 'answered' | 'cancelled', answer: CardAnswer | undefined, text: string,
  /** 这一轮从哪发的（turnOrigin.ts）：手机答卡 phone、「协作」页与看板答卡 team；忙时排进队列也带着它（队列的 origin 仍记 phone，那是显示语义） */
  turnOrigin: TurnOrigin): { ok: boolean; error?: string } {
  // 对方（ACP agent）问的那张卡：回应直接交给等着它的请求，不当成下一条消息（P2f 任务 4）
  const acp = live.answerAgentCard?.(cardId, status, answer, turnOrigin) ?? 'none'
  if (acp !== 'none') return acp === 'ok' ? { ok: true } : { ok: false, error: tm('errCore.chat.cardAnswerInvalid') }
  const mark = (): void => emitEvent(live, { k: 'card.status', cardId, status, ...(status === 'answered' && answer ? { answer } : {}) })
  if (turnInFlight(live)) {
    mark()
    settleAnsweredCard(live.rec.id, cardId)
    briefPusher.touch(live.wcId)
    queueOf(live.rec.id).add({ payload: text, display: { text, images: [], files: [] }, origin: 'phone', turnOrigin, kind: 'cardAnswer', at: Date.now() })
    publishQueue(live)
    scheduleRelease(live) // 卡答了：被挡着的调整方向此刻可以打断这一轮了（R2）；不然等这一轮结束
    return { ok: true }
  }
  // **先送回应消息、再标卡片已回应**（2026-10-21 手机验收抓到）：card.status 先到的话，渲染层收到就写盘，
  // 盘上那份的写盘时刻比紧跟着的 user.message 晚、内容里却还没有它——手机按写盘时刻拼记录（phone/history.ts），这句回应会暂时看不见
  const r = deliverExternalMessage(live.rec.id, text, turnOrigin)
  if (r.ok) mark()
  return r
}

export type ExternalCardAnswerError = 'expired' | 'desk-only' | 'invalid' | 'error' | PayAnswerError
export function answerCardExternal(sessionId: string, cardId: string, status: unknown, answer: unknown, passcode?: unknown):
  { ok: true; kind: CardKind } | { ok: false; error: ExternalCardAnswerError; detail?: string; retryMs?: number } {
  const live = sessions.get(sessionId)
  const card = pendingCardOf(sessionId)
  if (!live || !card || card.id !== cardId) return { ok: false, error: 'expired' }
  if (status !== 'answered' && status !== 'cancelled') return { ok: false, error: 'invalid' }
  if (live.rec.owner === 'bot' || deskOnlyReason(card, live.rec.owner)) return { ok: false, error: 'desk-only' }
  let value: CardAnswer | undefined
  if (status === 'answered') {
    const v = validateAnswer(card, answer)
    if (!v.ok) return { ok: false, error: 'invalid', detail: v.error }
    value = v.value
  }
  // 花钱的确认卡（2026-11-02）：点「确认」要电脑上的操作口令（校验 + 开授权窗口在 payAnswer.ts，口令不往下传）；拒绝 / 取消不要
  const pay = authorizePhonePay(spendAuth(), card, status, value, passcode)
  if (!pay.ok) return { ok: false, error: pay.error, ...(pay.retryMs ? { retryMs: pay.retryMs } : {}) }
  let human = cardHumanText(card, status, value, tm)
  const ids = status === 'answered' ? pickedAttachIds(card, value) : []
  if (ids.length) {
    const installed = listPlugins() // 整个操作只扫一次盘
    const eligible = ids.filter((id) => attachEligibility(installed.find((p) => p.id === id), { card: true }).kind !== null)
    const reply = eligible.length ? attachToLive(live, eligible, installed) : null
    // 每个选中的插件都要有一行结果（不接的回「没接上」），写成人话拼在回应前面——同电脑上点卡（renderer runCardAttach + attachLines）
    human = attachLines(ids.map((id) => {
      const p = installed.find((x) => x.id === id)
      const r = reply?.results.find((x) => x.id === id)
      return { id, ok: !!r?.ok, ...(r?.reason ? { reason: r.reason } : {}), name: p?.displayName ?? id, kind: attachEligibility(p, {}).kind ?? undefined }
    }), tm) + '\n' + human
  }
  const r = deliverCardAnswer(live, card.id, status, value, cardReplyText(card, status, value, human), 'phone')
  return r.ok ? { ok: true, kind: card.kind } : { ok: false, error: 'error', detail: r.error }
}

// ── 宿主投递：团队消息收件箱（协作面板 P2 T22） ──────────────────────────────
//
// 交付是**推给**上级的，不是让上级去查（8 月实测：成员写完 13 分钟后编排者才去看）。
// 但不能想推就推：
//   · 对方这一轮还在跑 / 在等用户回卡 / 卡片暂停中 → 先排着，这一轮真结束后再投（不插队、不作废待答卡）
//   · 同一批的交付合并成一条：等全员交付 / 失败再投，或者第一份到达后 60 秒兜底 —— 每注入一次，
//     上级就要带着全部上下文多跑一轮（评审 · 成本）
//   · 求助、失败、下行的退回 / 追加不等合并，能投就投
//   · 对方已被回收（进程没了、有 resumeId）→ deliverMessage 会冷启动接上再投
// 用户点了「先别投递」→ 只排不投。

/** 交付合并窗口（定义在 teamInbox.ts，这里转出去保持原来的导出） */
export { INBOX_MERGE_MS }

/** 宿主能不能往这条对话投团队消息。用户队列里有现在就能放的话（含忙时答卡进队首的回应）就不投：用户的话先于团队消息（P1b）。
 *  只让「现在就能放」的（裁定 R8）：take(false) = 不算卡的话能不能交出队首（不出队）。暂停着的不挡——用户按了停、没点继续，团队消息不能跟着永远等；
 *  但暂停不挡队首的回应（R9），那时照挡。被卡挡着的不用这里判，下面自己的待答卡判据已经管住 */
function canHostDeliver(live: Live): boolean {
  // 项目 Bot 的窗格不在（挂起）时先攒着，接回来由 botAgentResumed 重排
  if (live.rec.owner === 'bot' && !botSessionCurrent(live.rec.id)) return false
  return !live.cloudStopPending && !live.inboxHeld && !live.runtimeStartupId && !live.dispatchAbort && !live.dispatchKey &&
    live.rec.busy !== true && !live.rec.queued && !live.cardPausing &&
    !hasPendingCard(live.rec.id) && awaitingCardOf(live.rec.id) === undefined && !userQueues.get(live.rec.id)?.take(false)
}

/** 一次只投一个方向的箱子（teamInbox.pickInboxBox 挑）：投进去这一轮就开跑了，另一个箱子等这一轮结束（turn.done 分支）再投 */
function flushInbox(live: Live): void {
  if (live.inboxTimer) { clearTimeout(live.inboxTimer); live.inboxTimer = undefined }
  if (sessions.get(live.rec.id) !== live) return // 已经停掉了：没投的话不许把它又叫起来
  const dir = pickInboxBox(live.inbox, Date.now())
  if (!dir) return
  // 用户那条还在准备、也可能发不出去（没登录之类）—— 那样就没有「这一轮结束」来叫我们了，所以自己再来
  if (live.rec.owner === 'bot' && botSessionSending(live.rec.id)) { scheduleInboxFlush(live, 1000); return }
  if (!canHostDeliver(live)) return // 这一轮结束 / 卡被回应后会再来（handleEvent 的 turn.done 分支）
  const box = live.inbox![dir]!
  live.inbox = withoutInboxBox(live.inbox, dir)
  const view: TeamMessageView = { dir, items: box.items }
  handleEvent(live, { k: 'team.message', view })
  live.inboxTurn = { at: 'sending', dir, box, text: teamMessageText(view) }
  live.spokeAt = undefined
  const r = deliverMessage(live, teamMessageText(view), true, undefined, undefined, 'team')
  // 当场就被拒、一个事件都没推（进程正好在退出之类。引擎起不来的会自己报，那时已经放回去了）：和别的「没写出去」一样放回，原因说一次。
  // 只放回、不记成 back 的话没有谁会再来叫它，快照上却一直是「正在处理」，派它们的那段对话永远不报完成
  if (!r.ok && live.inboxTurn?.at === 'sending') {
    takeBackInbox(live)
    console.error('[team] 团队消息没送进去', live.rec.id, r.error)
    handleEvent(live, { k: 'error', fatal: false, message: r.error })
    if (live.rec.owner === 'team') live.cut = { over: true, why: r.error } // 给成员的：他没有别的动静了，由 reportCut 告诉派他的那一位
  }
}

/** 箱子取出来以后，到真写给引擎之间还有一段（等准入、起进程、握手）。这期间用户按停、Bot 的窗口关了、引擎起不来，
 *  原来整箱就没了，宿主写的那段原文还会变成输入框里的草稿。现在放回收件箱，不丢。
 *  **放回以后不马上重投**：按停就是要它停，起不来的再试只会再报一遍。等别的话真写出去、那一轮说完（noteSpendDelivery 把 back 清掉）；
 *  又来了团队消息、Bot 的窗口回来、用户点「恢复投递」也会投。
 *  写出去了、进程却一句没说就没了的，也当没写出去（wireProc 的 neverRan）。 */
function takeBackInbox(live: Live): void {
  const t = live.inboxTurn
  if (t?.at !== 'sending') return
  t.at = 'back'
  live.inbox = putBackInboxBox(live.inbox, t.dir, t.box)
}

/** handleEvent 的入口，只在有 inboxTurn 时来。没写出去的几种报法都在这里接住：message.unsent（排队时被取消 / 被拒；原文后面可能拼着时间线提醒）、
 *  没写就 turn.done（ACP 没开成、握手期按停，排着的直接清掉）、致命错误（起进程失败）。返回 true = 到此为止，不往界面报 */
function settleInboxTurn(live: Live, e: ChatEvent): boolean {
  const t = live.inboxTurn!
  if (e.k === 'message.unsent' && e.text.includes(t.text)) { takeBackInbox(live); return true }
  if (e.k === 'turn.done' || (e.k === 'error' && e.fatal)) {
    takeBackInbox(live)
    // 处理到一半窗口关了、工具被拒：这份没办成，放回去，窗口回来再给它看一遍（回给它的话就是这么说的，mcpBridge 的 BOT_AWAY_TEXT）
    if (t.at === 'missed') live.inbox = putBackInboxBox(live.inbox, t.dir, t.box)
    if (t.at !== 'back') live.inboxTurn = undefined
  }
  return e.k === 'error' && !e.fatal && t.at === 'back' && botAway(live) // ACP 会把「这条没发」再报一遍，窗口关着没有人看
}

/** Bot 的窗口不在（挂起）。这期间工具、投递、审批一律按不在算 */
function botAway(live: Live): boolean {
  return live.rec.owner === 'bot' && !botSessionCurrent(live.rec.id)
}

/** 窗口不在、工具被拒了（mcpBridge）：记下来，这一轮说完把正处理的那一箱放回去 */
export function noteBotAway(id: string): void {
  const t = sessions.get(id)?.inboxTurn
  if (t?.at === 'sent') t.at = 'missed'
}

/** 正在处理成员交上来的活：从取出收件箱到这一轮说完。**别拿 turnOrigin 判** —— 它只给审批用，Codex 那条路一直不记（没记 = 拒，有意的） */
function onTeamTurn(live: Live): boolean {
  return turnInFlight(live) && !!live.inboxTurn && live.inboxTurn.at !== 'back'
}
/** Bot 这一轮是不是成员交付触发的（记忆的裁定 R12：这一轮里 memory_note 进待审 delivery）。按「这一轮实际由谁触发」判：
 *  turnOrigin 是 team，或者正在处理成员交上来的那一箱（onTeamTurn）。光看 turnOrigin 不够——background.wake 续上的一轮取的是 procOrigin，
 *  mergeOrigin 留的是进程里第一个非 desk 来源：进程首轮是宿主轮的话，后面接着跑的交付轮读出来是 host（turnOrigin.ts 不改） */
export function botDeliveryTurn(id: string): boolean {
  const live = sessions.get(id)
  return !!live && live.rec.owner === 'bot' && (live.turnOrigin === 'team' || onTeamTurn(live))
}

function scheduleInboxFlush(live: Live, delayMs: number): void {
  if (live.inboxTimer) clearTimeout(live.inboxTimer)
  live.inboxTimer = setTimeout(() => { live.inboxTimer = undefined; flushInbox(live) }, Math.max(0, delayMs))
}

/**
 * 把一条团队消息排进某个会话的收件箱。`merge` = 交付类，按批合并（窗口见 INBOX_MERGE_MS）；
 * `ready` = 这一批已经齐了（全员交付 / 失败），不用再等窗口。会话不在了返回 false。
 * 项目 Bot 换过会话的：转给接手的那个，还没人接手就先攒着（botCrew.ts）。
 */
export function queueTeamMessage(sessionId: string, dir: 'up' | 'down', item: TeamMessageItem, opts: { merge?: boolean; ready?: boolean } = {}, now = Date.now()): boolean {
  const to = heirOf(sessionId)
  const live = sessions.get(to)
  if (!live) return keepForCrew(to, dir, item, opts, now)
  // 上行 / 下行各排各的箱子；只有交付按成员去重（留最新那份），追加 / 退回 / 宿主捎话一律追加（teamInbox.ts 文件头）
  live.inbox = enqueueTeamItem(live.inbox, dir, item, opts, now)
  scheduleInboxFlush(live, (nextInboxDue(live.inbox) ?? now) - now)
  return true
}

function maybeProxyDeliver(live: Live): void {
  const parentId = live.rec.parentId
  if (!parentId || awaitingWake(live)) return // 在等自己放在后台的命令：这时候说的话多半是「跑完再交」，替它交出去就是半截的
  const project = projectRootOf(live.rec.cwd)
  // 还在等下级就先不替它交：正在起的、断了等着自动重连的也算；验收过了、进程还没回收的不算 —— 那位不会再交什么，算进来它就永远交不出去
  let liveChildren = live.starting ?? 0
  for (const l of sessions.values()) if (l.rec.parentId === live.rec.id && taskOpen(teamTaskBriefOf(l.rec)?.state, true) && memberUp(pulseOf(l))) liveChildren++
  const payload = proxyDeliverPayload(live.rec, teamTaskOf(project, live.rec.id), { pendingCard: hasPendingCard(live.rec.id), liveChildren })
  if (!payload) return remindSilent(live)
  const r = postTeamMessage(project, { task: live.rec.id, parent: parentId, from: live.rec.id, to: parentId, type: 'deliver', payload })
  if (!r.ok) console.error('[team] 宿主代发交付失败', live.rec.id, r.error)
}

/** 成员停着，说完那一轮时没看（宿主正替它起人、它在等自己放在后台的命令），又不会再有事件来叫：补看一次要不要代交 / 提醒。
 *  只看好好说完的：用户按停的不催，断在半路的归 reportCut，进程被带走、过会儿自动接上的等它接上再说 */
function recheckIdle(live: Live): void {
  if (live.rec.owner === 'team' && sessions.get(live.rec.id) === live && !turnInFlight(live) && !live.rec.askedUser && !live.stopNoticed && !live.cut?.over && !comingBack(live.rec)) maybeProxyDeliver(live)
}

/** 成员说完了一轮，自己放在后台的命令还在跑：跑完 CLI 会让它接着说（background.wake → turn.start，到那时就不用等了）。
 *  等 `ms` 还没接着说就当它停下来了：派它的那段对话在等这边停，又不会再有事件来，得自己推一次快照，再补看一次 */
function awaitWake(live: Live, ms: number): void {
  if (live.wakeTimer) clearTimeout(live.wakeTimer)
  live.wakeTimer = setTimeout(() => { live.wakeTimer = undefined; briefPusher.touch(live.wcId); recheckIdle(live) }, ms)
}

/** 在等自己放在后台的命令。**别拿 rec.bgTask 判**：那是给空闲回收用的宽口径，这一轮叫过子代理就一直立着（早回来了也一样），要到下一轮才清 */
function awaitingWake(live: Live): boolean {
  return live.rec.alive && !!live.wakeTimer
}

/** 项目 Bot 那支队伍里的人停在那儿了，也没有谁会再叫他：活没收尾，不在等后台、下级、用户，也没有话排着要给他
 *  （没写出去、先放着不重投的那一箱不算排着）。Bot 派完就不查了，他不出声就永远停在这里。普通对话的队伍照旧不管 */
function stranded(live: Live): boolean {
  const { id, queued } = live.rec
  const state = teamTaskBriefOf(live.rec)?.state
  return crewOfBot(live.rec) && (state === 'assigned' || state === 'running') && !awaitingWake(live) && !queued && !awaitsUser(live) &&
    !hasOpenReport(id) && !live.starting && (!live.inbox || live.inboxTurn?.at === 'back') && !userQueues.get(id)?.size()
}

/** 说完了一轮，却没交付、也没留下能代发的结论：先提醒他本人一次；还是没交就告诉派他的那一位 */
function remindSilent(live: Live): void {
  const { id, parentId, role } = live.rec
  if (!parentId || !stranded(live)) return
  if (!live.silentTold) {
    live.silentTold = true
    queueTeamMessage(id, 'down', { role: '', task: id, type: 'revise', change: tm('teamUi.msg.nudge'), note: SILENT_NUDGE })
    return
  }
  queueTeamMessage(parentId, 'up', { role: role ?? id, task: id, type: 'fail', halted: true, reason: tm('teamUi.msg.silent'), note: silentNote(live.lastReplyText, sessions.get(parentId)?.rec.owner !== 'team') })
}

/** 成员这一轮是不是没说完就断了、报的什么。三家报法不同：Claude 报错收场、人还在；Codex 报错后进程退出；ACP（TAVO harness）报错或进程没了都只收这一轮 */
function noteCut(live: Live, e: ChatEvent): void {
  if (e.k === 'turn.start') live.cut = undefined
  else if (e.k === 'error') live.cut = { over: e.fatal || live.cut?.over, why: e.message }
  else if (e.k === 'turn.done') {
    live.cut = e.interrupted ? { ...live.cut, over: true } : undefined
    if (!e.interrupted) live.cuts = 0
  }
}

/** 干到一半断了，自动恢复也不会再叫他（只管进程没了的，还会试到头）：告诉派他的那一位，不然那边一直当他还在干。定时扫描里调（recoverInterrupted）。
 *  头一回只捎一句：原来的对话还在，叫一声就接着做。叫醒又断、或者连原来的对话都没建起来（叫醒也不记得派的什么活），按没做成记账。用户自己按的停不说 */
function reportCut(live: Live): void {
  const { id, parentId, role, cwd, resumeId } = live.rec
  if (!parentId || !live.cut?.over || live.stopNoticed || turnInFlight(live) || !stranded(live)) return
  const why = cleanInline(live.cut.why ?? '').slice(0, 300)
  live.cut = undefined
  live.cuts = (live.cuts ?? 0) + 1
  const reason = (what: string): string => (why ? tm('teamUi.msg.cutWhy', { what, why }) : what)
  if (resumeId && live.cuts === 1) {
    queueTeamMessage(parentId, 'up', { role: role ?? id, task: id, type: 'fail', halted: true, reason: reason(tm('teamUi.msg.cut')), note: cutNote(why, sessions.get(parentId)?.rec.owner !== 'team') })
    return
  }
  const r = postTeamMessage(projectRootOf(cwd), { task: id, parent: parentId, from: id, to: parentId, type: 'fail', payload: { cause: 'external', reason: reason(tm('teamUi.msg.cutOut')) } })
  if (!r.ok) console.error('[team] 成员断了，没能记账', id, r.error)
}

/** 交付到齐了吗：同一批（同 batchId、同上级）的成员都已交付 / 验收 / 失败 / 取消 / 上浮 */
function batchSettled(batchId: string | undefined, parentId: string): boolean {
  if (!batchId) return true
  const done = new Set(['delivered', 'accepted', 'failed', 'cancelled', 'escalated'])
  for (const l of sessions.values()) {
    const r = l.rec
    if (r.owner !== 'team' || r.batchId !== batchId || r.parentId !== parentId) continue
    const st = teamTaskBriefOf(r)?.state
    if (!st || !done.has(st)) return false
  }
  return true
}

/**
 * 账本每落一条消息就来一次（teamLedger.onTeamMessage）：决定投不投、投给谁。
 *   · ack / progress：只更新面板，不打扰上级的上下文
 *   · ask / fail：马上投给上级（成员在等）
 *   · deliver：按批合并投给上级
 *   · revise / reject：投给成员；第 3 次退回（escalated）不投，上浮给用户（面板上的上浮卡）
 *   · cancel：停掉成员进程（工作树保留），不再投消息；等它验收后才开工的人一并作废
 *   · assign / accept：不投（派活简报就是第一条消息；验收通过成员不需要再听一遍）
 *   · 例外：用户在面板上直接验收 / 停掉了项目 Bot 那支队伍里的人 —— 派他的那一位（Bot，或者往下派过人的成员）不知道，会一直等，捎一句
 */
export function routeTeamMessage(env: TeamEnvelope, task: TeamTask): void {
  const member = sessions.get(env.task)
  const role = member?.rec.role ?? env.task
  const item: TeamMessageItem = messageItem(role, env)
  if (member) briefPusher.touch(member.wcId)
  const parent = sessions.get(env.parent)
  if (parent) briefPusher.touch(parent.wcId)
  const byUser = env.from === TEAM_USER && (env.type === 'accept' || env.type === 'cancel') && !!member && crewOfBot(member.rec)
  if (member && env.type === 'deliver') member.silentTold = undefined
  // 它没做成 / 停掉了：同一张卡上等它的人，连同再往后的，都开不了工，话里要点名。停掉的当场作废；没做成的先留着，用户可能点「重试一次」
  const stuck = !member ? [] : env.type === 'cancel' ? dropWaiters(memberRef(member), false, triggerHost) : env.type === 'fail' ? teamLinksOf(member).stuck : []
  if (stuck.length) item.next = stuck
  if (member && (env.type === 'deliver' || byUser)) {
    // 交付带上改在哪棵树哪条分支（按会话实际目录推）：不说的话上级去项目目录里找，看到的是没改过的代码
    const root = projectRootOf(member.rec.cwd)
    Object.assign(item, treeOf(member.rec, root))
    // 上级自己也在独立工作树里（中间层的成员）：相对路径从它那儿打不开
    if (item.worktree && parent && parent.rec.cwd !== root) item.worktree = `${root}/${item.worktree}`
  }
  if (member && env.type === 'deliver') {
    const { after, next } = teamLinksOf(member)
    if (after.length) item.after = after
    if (next.length && (after.length || parent?.rec.owner === 'bot')) item.next = next
    if (item.proxy && member.bgOngoing) item.background = true
  }
  // 按批攒着投：「全部叫停」一次停好几个，别一个一个叫醒它；验收后马上有人接着开工的也不急
  const tellDecided = (): void => {
    if (!byUser) return
    const goesOn = env.type === 'accept' && !!item.next
    queueTeamMessage(env.parent, 'up', item, { merge: true, ready: !goesOn && batchSettled(member?.rec.batchId, env.parent) })
  }
  switch (env.type) {
    case 'ask':
    case 'fail':
      queueTeamMessage(env.parent, 'up', item)
      return
    case 'deliver':
      // 成员这一轮还没结束就先扣着，这一轮结束再投（P2b 三层真机验收发现）：交付后它可能还在写文件，
      // 只读成员的结论更是要等这一轮结束宿主才代存成 findings.md —— 上级抢先去读，会读不到、把交付退回
      if (member && member.rec.busy === true) { member.heldDeliver = item; return }
      queueTeamMessage(env.parent, 'up', item, { merge: true, ready: batchSettled(member?.rec.batchId, env.parent) })
      return
    case 'revise':
      queueTeamMessage(env.task, 'down', item)
      return
    case 'reject':
      if (task.state !== 'escalated') queueTeamMessage(env.task, 'down', item)
      return
    case 'cancel':
      if (member) stopAgentChatSession(env.task)
      tellDecided()
      return
    case 'accept': {
      // 谁看过旧版，要在叫人起来之前问：这一下刚叫起来的，看的就是新版
      const seen = byUser && member && task.accepts > 1 ? teamLinksOf(member) : undefined
      // 验收通过：依赖它的人可以开工了、角色卡写了 handoffTo 的要叫人（P2b，teamTriggers.ts）
      // 等它的人不一定真开工（还要等别人；它看的那一份又退回去返工了），告诉上级的只能是真叫起来的那几位
      try {
        const started = onTeamAccepted(env, task, triggerHost)
        if (started.after.length + started.unverified.length) item.next = [...started.after, ...started.unverified]
      } catch (e) { console.error('[team] 验收后的触发失败', e) }
      if (seen?.by.length) item.stale = { by: seen.by, held: seen.held }
      tellDecided()
      return
    }
    default:
      return
  }
}

/** teamTriggers.ts 要看的那几样（它不直接碰会话表） */
function memberRef({ rec: { id, role, roleId, parentId, batchId, cwd } }: Live): TriggerMember {
  return { id, role, roleId, parentId, batchId, cwd }
}

/** 这个成员在等谁、谁在等它（teamTriggers.waitLinks）：给上级提个醒用，不是放行依据 */
function teamLinksOf(l: Live): ReturnType<typeof waitLinks> {
  return waitLinks(readRosterFile(rosterFileOf(rosterRootOf(l.rec))), memberRef(l), triggerHost.since)
}

/** 停掉一位成员，连同他派出去的人；等他验收后才开工的人一并作废。`from` = 谁定的：用户本人（TEAM_USER），或派他的上级。
 *  活还没结束的记一条取消，停进程、作废、告诉上级都由 routeTeamMessage 接着做。已经验收 / 没做成 / 取消过的记不进账（终止状态），
 *  老方式派的没有账 —— 照样要停（第一次真机验收撞到：已验收的成员点了全部叫停还活着）。dropped = 跟着不会再开工的人 */
function endMember(live: Live, from: string, reason: string): { ok: boolean; dropped: string[] } {
  const { id, parentId, cwd } = live.rec
  // 下级的取消算这一位发的，不算用户发的：他自己也要停了，用不着再告诉他
  for (const l of [...sessions.values()]) if (l.rec.owner === 'team' && l.rec.parentId === id) endMember(l, id, reason)
  const state = teamTaskBriefOf(live.rec)?.state
  const dropped = state === 'accepted' ? [] : teamLinksOf(live).stuck // 先记下名字：走账本那条路时，作废是 routeTeamMessage 做的
  if (parentId && taskOpen(state, false) && postTeamMessage(projectRootOf(cwd), { task: id, parent: parentId, from, to: id, type: 'cancel', payload: { reason } }).ok) return { ok: true, dropped }
  dropWaiters(memberRef(live), state === 'accepted', triggerHost)
  stopAgentChatSession(id)
  return { ok: true, dropped }
}

/** 名下还在等着开工的作废（挑哪些见 teamTriggers.dropWaiting），返回名字。用户在面板上「全部叫停」的，派他们的 Bot 还不知道，逐个捎给它 */
function clearWaiting(project: string, parentId: string, pick: WaitingPick, byUser: boolean): string[] {
  const lead = heirOf(parentId)
  const names = dropWaiting(project, lead, pick, triggerHost)
  if (byUser && sessions.get(lead)?.rec.owner === 'bot') for (const role of names) queueTeamMessage(lead, 'up', { role, task: `${lead}:${role}`, type: 'cancel' })
  return names
}

/** 依赖 / 交活触发要的会话信息与派活桥（teamTriggers.ts 只拿这些，不直接碰会话表） */
const triggerHost: TriggerHost = {
  recordOf: (id) => { const l = sessions.get(id); return l && memberRef(l) },
  childrenOf: (pid) => [...sessions.values()].filter((l) => l.rec.owner === 'team' && l.rec.parentId === pid).map(memberRef),
  taskOf: (project, id) => teamTaskOf(projectRootOf(project), id),
  roles: () => loadRoles(),
  readRoster: (project) => readRosterFile(rosterFileOf(project)),
  unpend: (project, batchId, role) => { void applyRosterChange(project, { kind: 'patchAgent', batchId, role, patch: { pending: false } }) },
  drop: (project, batchId, roles) => { void applyRosterChange(project, { kind: 'dropWaiting', batchId, roles }) },
  since: Date.now(),
  ownerOf: (id) => agentSessionOwner(id),
  dispatch: (args, ctx) => {
    // 派活桥：以上级会话的身份调渲染层的 team_spawn（批次确认卡、闸门、工作树、简报全走那一套）
    const parent = ctx.agentSessionId, lead = sessions.get(parent)
    const isBot = lead?.rec.owner === 'bot'
    // 上级是项目 Bot：带上它是哪段对话、现在在哪个窗格（渲染层凭它找画布上的位置）；人起来之前占住它的会话，别因为切了视图就停掉
    const key = isBot ? botSessionConversation(parent) : undefined, pane = isBot ? botSessionPane(parent) : undefined, release = isBot ? holdBotSession(parent) : undefined
    // 前后各推一次快照：那段对话说完了、等着它派出去的人都停下来再报完成（SessionBrief.crew），没起成的话没有别的事件会来叫它
    if (lead) { lead.starting = (lead.starting ?? 0) + 1; briefPusher.touch(lead.wcId) }
    // 桥自己出错（当场抛、或者等到的是失败）也算没起成：漏掉的话「正在起人」永远挂着，占着的会话也不放
    const call = async (): ReturnType<typeof invokeRenderer> => invokeRenderer('team_spawn', args, isBot ? { ...ctx, ...(key ? { botConversation: key } : {}), ...(pane ? { agentLeafId: pane.leafId, agentNodeId: pane.nodeId } : {}) } : ctx)
    void call().catch((e: unknown): Awaited<ReturnType<typeof invokeRenderer>> => ({ ok: false, error: e instanceof Error ? e.message : String(e) })).then((r) => {
      if (lead) { lead.starting = (lead.starting ?? 1) - 1; briefPusher.touch(lead.wcId) }
      // 弹了卡而用户没点头：调用本身是成的，只是一个人都没起来
      const back = r.data as { spawned?: unknown[]; reason?: string } | undefined, declined = r.ok && back?.spawned?.length === 0
      release?.(r.ok && !declined ? BOT_CREW_START_MS : 0)
      if (r.ok && !declined) return
      logSession(`宿主替 ${parent} 派活没成（${ctx.hostTrigger}）：${declined ? '用户没有点头' : r.error ?? ''}`)
      // 按角色卡自动接力的（handoffTo）：没跟上级说过会来人，记一笔就行。等着开工的不一样 —— 派的时候说过到时自动起，
      // 那一行又已经从花名册上清掉了，不告诉它就会一直等下去；再往后等他的人也开不了工，一并作废、一起点名
      if (ctx.hostTrigger === 'handoff') {
        if (lead) recheckIdle(lead) // 它说完那一轮时正在起人，没看
        return
      }
      // 报错里会带着花名册上的字（「role_id「…」不存在」），那份文件谁都能改：只能出现在引号里。里面成对的「」换成“”，不然剥掉以后读不通
      const why = declined ? `用户没有点头${back?.reason ? `：${back.reason}` : ''}。先问清楚想怎么办，别马上再派一次。` : `没能开工：${quoted(r.error?.replace(/「([^「」]*)」/g, '“$1”'), 300) || '原因不明'}。要它接着做就再派一次。` // i18n-allow: 发给 AI 的原文
      for (const a of Array.isArray(args.agents) ? args.agents as { role?: unknown }[] : []) {
        const role = typeof a.role === 'string' ? a.role : '?'
        const next = ctx.card ? dropUnstarted(ctx.project, ctx.card, role, triggerHost) : []
        if (ctx.card) void applyRosterChange(ctx.project, { kind: 'patchAgent', batchId: ctx.card, role, patch: { dropped: true } })
        queueTeamMessage(parent, 'up', { role, task: `${parent}:${role}`, type: 'fail', ...(declined ? { declined, reason: tm('teamUi.msg.afterDeclined') } : { cause: 'external', reason: tm('teamUi.msg.afterFailed') }), note: `它等的人已经验收通过，但${why}`, ...(next.length ? { next } : {}) }) // i18n-allow: 发给 AI 的原文
      }
    })
  }
}

/** 「先别投递」开关（团队消息卡上的按钮）。恢复时立刻试投一次 */
export function setInboxHeld(sessionId: string, held: boolean): boolean {
  const live = sessions.get(sessionId)
  if (!live) return false
  live.inboxHeld = held
  if (!held) scheduleInboxFlush(live, 0)
  briefPusher.touch(live.wcId)
  return true
}

/** 这个会话是谁开的（团队 / 定时任务 / 用户自己 = undefined）。schedule_* 工具靠它拦住定时运行里的会话。 */
export function agentSessionOwner(id: string | undefined): 'team' | 'schedule' | 'assistant' | 'bot' | undefined {
  return id ? sessions.get(id)?.rec.owner : undefined
}

/** Identity comes from the verified MCP lease. No session/thread ids in model arguments. */
export function foreignCommandLeaf(leaf:string,senderId:number){
  for(const live of sessions.values())if(live.rec.agentLeafId===leaf&&!roomRetired.has(live)&&live.wcId!==senderId)return true
  return false
}
export function liveCommandOrigin(sessionId:string,senderId:number){
  const live=sessions.get(sessionId)
  if(!live||live.wcId!==senderId||live.rec.owner||roomRetired.has(live))return
  return {root:live.rec.cwd,owner:commandOwner(live.rec),node:live.rec.agentNodeId,leaf:live.rec.agentLeafId,resumeId:live.rec.resumeId,cli:live.rec.cli,accountId:live.rec.accountId}
}
export async function callCloudToolFromBridge(name: string, args: unknown, sessionId?: string, toolCallId?: string): Promise<unknown> {
  const live = cloudToolLive(sessionId)
  if (name === 'execution_run') {
    if (!toolCallId || !/^[a-f0-9]{64}$/.test(toolCallId)) throw new CloudError('protocol')
    return cloudExecution().run(live.rec.id, live.rec.resumeId, toolCallId, args, commandOwner(live.rec))
  }
  if (name === 'execution_status') return cloudExecution().status(live.rec.id, live.rec.resumeId)
  throw new CloudError('protocol')
}
export function cloudToolLive(sessionId?: string): Live & { rec: { resumeId: string } } { const live = sessionId ? sessions.get(sessionId) : undefined; if (!live || !CLOUD_SUPPORTED_CLIS.has(live.rec.cli) || !live.rec.busy || !live.rec.resumeId || live.rec.owner) throw new CloudError('policy'); return live as Live & { rec: { resumeId: string } } }

/** 这个会话用的是哪家 CLI（记忆条目的来源标记用）。找不到会话 = undefined */
export function agentSessionRole(id:string|undefined):string|undefined{return id?sessions.get(id)?.rec.roleId:undefined}

/** 审批工具 permission_prompt 看到的会话（mcpBridge.ts 按租约解析出的 agentSessionId 来问；首启 B 期任务 5）。
 *  身份只认租约，不认工具参数。ask 把请求归一化进这个会话的审批登记表并弹进对话审批卡（同 hook 那路：emitEvent，手机也看得见） */
export function promptSessionView(id: string): (PromptSessionView & { promptToolOn: boolean; desktopOrigin: TurnOrigin | undefined }) | null {
  const live = sessions.get(id)
  if (!live) return null
  return {
    cli: live.rec.cli,
    origin: live.turnOrigin,
    desktopOrigin: live.argvOrigin && live.argvOrigin.proc === live.proc ? live.argvOrigin.origin : live.turnOrigin,
    owner: live.rec.owner,
    botInteractive: live.rec.owner === 'bot' && botSessionCurrent(id),
    role: live.rec.roleId,
    cardPaused: awaitingCardOf(id) !== undefined,
    promptToolOn: live.promptToolOn === true,
    openToolUses: () => live.translator.openToolUses?.() ?? new Map(),
    ask: ({ approvalId, toolName, input }) => {
      if (sessions.get(id) !== live) throw new Error('session gone')
      for (const e of live.approvals.fromPrompt({ approvalId, toolName, input, cwd: live.rec.cwd })) {
        emitEvent(live, e)
        if (e.k === 'approval.request') transcripts.noteAwaiting(live.rec.id, e.title)
      }
    }
  }
}
export function agentSessionCli(id: string | undefined): string | undefined {
  return id ? sessions.get(id)?.rec.cli : undefined
}

/** 助理会话是否无痕（记忆工具那一侧据此拒绝）。找不到会话 = false（上面的 owner 判断会先拦住） */
export function agentSessionIncognito(id: string | undefined): boolean {
  return id ? sessions.get(id)?.rec.assistantIncognito === true : false
}

/** 助理会话的存档名（跨进程 / 跨重启不变的「是哪一段对话」）。没有或找不到会话 = undefined */
export function agentSessionChatKey(id: string | undefined): string | undefined {
  return id ? sessions.get(id)?.rec.assistantChatKey : undefined
}

/** 这个会话按它的角色边界能不能改文件（`rec.roleBounds.caps.write !== false`：定时任务「只看」、团队角色「不许改文件」、
 *  严格只读退化都落在这里）。wiki_write 在主进程执行、绕过了 CLI 的写开关，必须靠它补上。找不到会话 = 不能（失败关闭）。 */
export function agentSessionWritable(id: string | undefined): boolean {
  const live = id ? sessions.get(id) : undefined
  return !!live && live.rec.roleBounds?.caps?.write !== false
}

export function isAgentSessionAlive(id: string): boolean {
  return sessions.has(id)
}

/** 这位成员是不是项目 Bot 那支队伍里的（隔一层也算；Bot 的会话已经关了也算）：它往下派时一律弹确认卡、写文件的人一律独立工作树。
 *  在这里算而不让渲染层猜：会话关掉以后只有主进程还认得出那个号当过 Bot，渲染层只看得见「上级不在了」 */
function crewOfBot(rec: { owner?: string; parentId?: string }): boolean {
  const lead = crewLead(rec), p = lead ? sessions.get(lead) : undefined
  return !!lead && (p ? p.rec.owner === 'bot' : wasBotSession(lead))
}

/** 名下还有人没收尾 */
function hasOpenReport(id: string): boolean {
  for (const { rec } of sessions.values()) if (rec.owner === 'team' && rec.parentId === id && taskOpen(teamTaskBriefOf(rec)?.state, memberUp(rec))) return true
  return false
}

/** 顺着上级往上找，派出这支队伍的是哪个会话（可能已经关了，只剩个号） */
function crewLead(rec: { owner?: string; parentId?: string }): string | undefined {
  let up = rec.owner === 'team' ? rec.parentId : undefined
  for (let i = 0; up && i < 8; i++) {
    const p = sessions.get(up)
    if (!p || p.rec.owner !== 'team') return up
    up = p.rec.parentId
  }
  return undefined
}

/** 它停下来等用户动手：待审批、待答卡、以提问收尾、退回满次上浮（P2 评审 · 体验）。成员在等上级回话不算（teamTask.waitingOn === 'parent'）。
 *  「以提问收尾」只有用户开口才清，所以还要看活在不在它手上：交了、收场了、在等上级，或者宿主又叫它干起来了，那句问话都已经过去 */
function awaitsUser(live: Live): boolean {
  const r = live.rec, task = r.owner === 'team' ? teamTaskBriefOf(r)?.state : undefined
  const asked = r.askedUser === true && !turnInFlight(live) && (!task || task === 'assigned' || task === 'running')
  return live.approvals.pendingCount() > 0 || hasPendingCard(r.id) || awaitingCardOf(r.id) !== undefined || asked || task === 'escalated'
}

/** 断了，过会儿宿主还会自动把他叫起来（recoverInterrupted）。渲染层不复制退避规则，读快照上的 recovering */
function comingBack(r: SessionRecord): boolean {
  const p = planRecovery(r, Date.now())
  return !!p && p.act !== 'give-up'
}

/** 判这位成员此刻怎样要看的几样（teamProtocol.ts 的 memberMoving / memberUp）：会话记录上没有的两样现算。
 *  交过的（宿主代交的也算）不算在等后台：结论已经出来了，还挂着的多半是开发服务器 */
function pulseOf(live: Live): MemberPulse {
  const r = live.rec, state = teamTaskBriefOf(r)?.state
  return { ...r, recovering: comingBack(r), waking: r.owner === 'team' && (!state || state === 'assigned' || state === 'running') && awaitingWake(live) }
}

/** 这段对话（项目 Bot 的、普通的都算）派出去的队伍此刻怎样（SessionBrief.crew）。**「交了还没验收」「做完一轮停着」不算在动**：
 *  那时要么轮到它说话（收件箱里有交付 → handling），要么它已经说完、该用户看了 —— 一直写「成员在干活」「进行中」用户就白等 */
function crewPulseOf(lead: Live): SessionBrief['crew'] {
  const id = lead.rec.id
  let moving = botSessionHeld(id) || !!lead.starting
  for (const l of sessions.values()) {
    if (crewLead(l.rec) !== id) continue
    if (awaitsUser(l)) return 'asking'
    if (l.starting || memberMoving(pulseOf(l))) moving = true // starting：它说完了，宿主正替它接着起人，会话表里还没有那一位
  }
  // 它自己摆着卡等用户选：该用户动了。交付这时先攒着不送（canHostDeliver），写「正在回复」「成员在干活」用户都会以为还不用管
  if (hasPendingCard(id) || awaitingCardOf(id) !== undefined) return undefined
  if (moving) return 'moving'
  return (nextInboxDue(lead.inbox) !== undefined && !lead.inboxHeld && lead.inboxTurn?.at !== 'back') || onTeamTurn(lead) ? 'handling' : undefined
}
setBotHoldSink((id) => { const l = sessions.get(id); if (l) briefPusher.touch(l.wcId) })

export function listSessionBriefs(wcId: number): SessionBrief[] {
  const out: SessionBrief[] = []
  for (const live of sessions.values()) {
    if (live.wcId !== wcId) continue
    const r = live.rec
    const crew = r.owner === 'team' ? undefined : crewPulseOf(live)
    const pulse = pulseOf(live)
    const leftBy = r.owner === 'team' ? crewHandover.leftBy(r.parentId) : undefined
    const lead = r.owner === 'team' ? crewLead(r) : undefined, leadLive = lead ? sessions.get(lead) : undefined
    const unwatched = r.owner === 'team' && awaitsUser(live) && (!leadLive || (leadLive.rec.owner === 'bot' && botSessionParked(leadLive.rec.id)))
    out.push({
      id: r.id,
      cli: r.cli,
      cwd: r.cwd,
      alive: r.alive,
      lastActiveAt: r.lastActiveAt,
      startedAt: r.startedAt,
      model: r.model,
      owner: r.owner,
      role: r.role,
      roleId: r.roleId,
      batchId: r.batchId,
      parentId: r.parentId,
      depth: r.depth,
      // 项目 Bot 的主对话：面板上写「由谁派出」、点回那段 Bot 对话都靠它（Bot 的窗格不是普通对话窗格，按会话号找不到）
      ...(r.owner === 'bot' ? { botKey: botSessionConversation(r.id) } : crewOfBot(r) ? { botCrew: true as const } : {}),
      ...(crew ? { crew } : {}),
      ...(leftBy ? { leftBy } : {}),
      ...(unwatched ? { unwatched: true as const } : {}),
      queued: r.queued,
      attention: awaitsUser(live) || undefined,
      teamTask: r.owner === 'team' ? teamTaskBriefOf(r) : undefined,
      // 成员摆的征询卡内容（P2 T23）：浮到「协作」页与看板上直接答。只给成员 —— 普通对话的卡在它自己的对话里，不用再推一份
      pendingCard: r.owner === 'team' ? pendingCardOf(r.id) : undefined,
      ...(live.inboxHeld ? { inboxHeld: true as const } : {}),
      pluginIds: [...r.pluginIds], pluginId: r.pluginIds[0],
      busy: r.busy,
      ended: r.ended,
      bgTask: r.bgTask,
      ...(pulse.waking ? { waking: true as const } : {}),
      recovering: pulse.recovering,
      retries: r.retries,
      tally: r.tally,
      // **是 sessionStats() 不是 stats()**：后者含花费，而花费已经经
      // `turn.done.costUsd` 进了上面那个 tally —— 两处都给，数据层求和就会加两遍。
      stats: live.acp?.stats(),
      // 通用 ACP 会话的系统提示送达状态（P2b 任务 4，makeAcpLive 记的最近一条）：渲染层重挂载后从这里读回。
      // 只有记过才带这个键 —— 内置三家的 brief 逐字段不变（acp/acpStateWiring.test.ts 钉着）
      ...(r.systemPromptState !== undefined ? { systemPromptState: r.systemPromptState } : {})
    })
  }
  return out
}

/** app 退出时收掉全部会话进程，避免留下孤儿（和 pty.ts 的 killAllPtys 同一个道理）。
 *  hard=true 对直接进程用 SIGKILL；Windows owned Codex 经 IPC 让 launcher 清理 native。配合 index.ts 里"先软杀、300ms 后硬杀"的两拍节奏。 */
export function killAllAgentChatSessions(hard = false): void {
  roomLifecycleSink.all()
  for (const live of sessions.values()) {
    retireRoomSession(live)
    forgetSpendTurn(live.rec.id)
    interruptUsage(live.rec)
    revokeCapabilitySession(live.rec.id)
    forgetPty(live.rec.id)
    cancelRuntimeStartup(live)
    live.turnOrigin = undefined; denyAllPrompts(live.rec.id); live.translator?.resetOpenToolUses?.() // 会话结束：这一轮的来源清掉、挂着的审批卡按拒绝敲定（turnOrigin.ts / permissionPrompt.ts）
    if (live.rec.owner === 'bot') noteBotHostStop(live.rec.id) // 退出应用 = 宿主主动停：杀进程 / close 之前先告诉 Bot
    live.acp?.close({ immediate: true }) // 退出应用：通用 ACP 的 session/close 请求照写，不等回包（P2a S2）
    stopAgentProcess(live.proc, hard ? 'SIGKILL' : 'SIGTERM')
    { const id = live.rec.id; dropQueueSettles(live); userQueues.delete(id); returnedForPhone.delete(id); const t = releaseTimers.get(id); if (t) { clearTimeout(t); releaseTimers.delete(id) } } // 共用队列只在内存，随会话一起收
  }
}

/** 页面被换掉（重载/导航）或窗口关闭时，回收这个 webContents 名下的全部会话——
 *  对称于 pty.ts 的 killPtysForWebContents（2026-08-17 全分支最终评审 I6：
 *  index.ts 上只有 PTY 的这两个钩子，agentChat 一个都没有）。
 *
 *  为什么非有不可：这个 app 自带崩溃自愈（render-process-gone → reloadWindowThrottled）。
 *  重载后的新页面对旧 sessionId 一无所知（agent 节点本来也不跨重载持久化），旧的
 *  claude/codex 子进程就此无人看管地继续跑；emitEvent 因为 wc.isDestroyed() 静默丢弃，
 *  再没有任何代码会调 stop。兜底只有 15 分钟空闲回收，而 lastActiveAt **每收到一块
 *  stdout 就续期**——一个还在跑的长任务可以远超 15 分钟不被回收，真花 token。
 *
 *  软杀之后补一拍硬杀：这条路径上没有人再盯着这些进程了（不像 app 退出时 index.ts
 *  会走完两拍），赖着不退的进程就是永久孤儿。 */
export function killAgentChatSessionsForWebContents(wcId: number): void {
  roomLifecycleSink.window(wcId); abortSwitchesOf(wcId)
  for (const [id, live] of sessions) {
    if (live.wcId !== wcId) continue
    retireRoomSession(live)
    interruptUsage(live.rec)
    cancelRuntimeStartup(live)
    timelineRuntime.drop(id); live.shellDiff?.modified.dispose()
    sessions.delete(id)
    if (live.rec.owner === 'bot') releaseBotSession(id)
    forgetSpendTurn(id)
    phoneApprovals.drop(id)
    briefPusher.forget(id)
    retirePlanTurn(id)
    revokeCapabilitySession(id)
    forgetPty(id)
    transcripts.drop(id) // 会话没了，它那份摘要也别赖着
    chatViews.drop(id); chatViewPushFailed.delete(id) // 主进程那份归约器同理
    streamingFlags.drop(id) // 「正在说」那一位同理
    dropQueueSettles(live); userQueues.delete(id); returnedForPhone.delete(id); const t = releaseTimers.get(id); if (t) { clearTimeout(t); releaseTimers.delete(id) } // 共用队列同理（页面重载会杀掉这个窗口的全部会话，队列寿命与今天渲染层那份一样）
    live.turnOrigin = undefined; denyAllPrompts(live.rec.id); live.translator?.resetOpenToolUses?.() // 会话结束：这一轮的来源清掉、挂着的审批卡按拒绝敲定（turnOrigin.ts / permissionPrompt.ts）
    live.acp?.close({ immediate: true }) // 页面换掉 / 关窗口：同退出应用，不等 session/close 回包
    const proc = live.proc
    live.proc = undefined
    if (!proc) continue
    stopAgentProcess(proc, 'SIGTERM')
    setTimeout(() => {
      // 仍在跑的再请求硬停止；owned Codex 仍通过控制通道，不强杀外层 launcher。
      if (proc.exitCode === null && proc.signalCode === null) stopAgentProcess(proc, 'SIGKILL')
    }, 300).unref?.()
  }
}

/** ACP 会话起进程时交给启动声明的系统提示正文（`AcpLaunchInput.systemPrompt`）。
 *
 *  从 `makeAcpLive` 的 `open()` 原样搬出（段序、拼法、换行一个不动，只把写死的 omp 换成形参 `agentId`）：
 *  回复语言（英文界面）→ 角色契约 → 协同板快照 → 角色文档指针 → 能力说明 → 时间线 → 执行清单 → 插件段。
 *  `agentId` 是启动声明对外的名字（`profiles.launch.id`，不一定是内置三家，插件段对不认识的名字回 ''）；
 *  `bizoneOnDemand` 是启动声明那一位：能力说明里「要生成图片先调用 bizone_attach」那句只对支持按需载入的声明出（P2a 任务 2）。
 *  ACP 不走 adapter 的 buildArgs（它是独立的传输层），所以这条要单独接 —— 漏了的话 ACP agent 上选角色永远没反应。
 *  板文（`StartOpts.boardText` 同源，起会话那一刻的快照）在这里先拼进去；各段各自 trim 再拼，避免留空行；
 *  都没有时整体是 undefined，不凭空造出一个空字符串的契约。
 *  **影子对账在 `open()` 里独立重算，不碰这里**（这个数组的写法由 `charter/wiring.test.ts` 钉着）。 */
function acpSystemPrompt(live: Live, { installed: pluginList, focus, bizone, bound, unbound }: ReturnType<typeof assemblePlugins>, agentId: string, bizoneOnDemand: boolean): string | undefined {
  return [
    // 英文界面：让 AI 用英文回答（中文界面是空串）
    replyLanguagePrompt(),
    live.rec.roleContract?.trim(),
    live.rec.boardText?.trim() ? `## 协同板（起会话时的快照）\n${live.rec.boardText.trim()}` : '',
    // 角色文档指针段（P3 的 StartOpts.roleDocs），与 claude adapter 同序：放最末
    live.rec.roleDocs?.trim(),
    sessionCapabilityGuidance({ bizoneOnDemand: bizoneOnDemand && bizone && !live.rec.bizoneAttached, focus, cards: live.rec.owner !== 'schedule', assistant: live.rec.owner === 'assistant', ...(bizone ? {} : { noImage: true }) }),
    hasTimeline(live) ? timelineGuidance('eas:timeline') : '',
    executionPlanGuidance(planAllowed(live) && executionPlanEnabled(pluginList) && focusKeeps(focus, 'execution-plan')),
    pluginDeclGuidance(bound, agentId, capabilityGuidanceEnabled(), unbound, { declined: live.rec.declinedPluginIds, cards: chatCardsEnabled() })
  ]
    .filter(Boolean)
    .join('\n\n') || undefined
}

/** 令牌 ①（P2b 任务 3b）：这条对话的密钥柜令牌是不是零预授权、取密钥只认本会话租约（第三方 ACP 会话）。桥的 /secret-env 租约入口
 *  现查它，由 registerAgentChatHandlers 经 `setLeaseSecretPolicy` 注入（桥不 import 会话层）。
 *  **现查 live 上记的值、不维护集合**：集合要在进程退出时移除，旧进程晚到的 onStopped 会把重开后的新进程也移出去（第 2 轮 S1）。
 *  按进程代次的那部分别处已保证：每次 open() 签的租约与密钥令牌只在本次 onStopped 里撤，桥上又要求密钥令牌与租约属于同一个会话 */
function isRequestOnlySession(id: string): boolean {
  return sessions.get(id)?.secretGrants === 'request-only'
}

/** 给一个走 ACP 的会话装配 transport。
 *
 *  这里是**唯一**一处把「主进程那一堆能力」交给 transport 的地方：进程怎么起、
 *  MCP 配置从哪读、事件往哪推、版本号是多少。transport 自己不认识 electron、
 *  不认识密钥柜、不认识 MCP 桥 —— 它只收这个 deps 对象，所以能在 `node --test` 下裸跑。
 *
 *  **这里不按 agent 分支**：哪家 agent 怎么起、起之前写什么配置、MCP 收得下哪些，一律经 `acpProfilesFor(adapter)` 给的两份声明
 *  （协议层 `profiles.protocol` 交给 transport，启动 `profiles.launch` 这里用）；omp 的那份在 `omp/acpLaunch.ts`。 */
function makeAcpLive(live: Live, adapter: CliAdapter): AcpLive {
  const profiles = acpProfilesFor(adapter)
  // startManagedPane 在写任何东西之前就拒掉了没有声明的 ACP adapter，到不了这里；到了就是调用方绕过了那道闸
  if (!profiles) throw new Error(`no ACP declarations for ${adapter.id}`)
  // 令牌 ①：这家的密钥柜令牌怎么签，建会话时记在 live 上——下面 finalizeEnv 按它签，桥的租约取密钥入口经 isRequestOnlySession 现查它。
  // 不写的（omp）不留这个键
  if (profiles.launch.secretGrants) live.secretGrants = profiles.launch.secretGrants
  // 插件范围（P2b 任务 3b）同样建会话时照启动声明记下：'workbench-only' 的只装 eas-term 与笔纵，执行清单 / 时间线 / 插件状态经 pluginScopeOf 一起关。omp 不写，不留这个键
  if (profiles.launch.pluginServers) live.pluginServers = profiles.launch.pluginServers
  // 协议层报给用户的那几句（P2b 任务 8）：handleEvent 的私有角色诊断据此放行这家「没接受角色要的模型」「没有强度设置」两句
  live.acpTexts = profiles.protocol.texts
  // 对外的名字（插件指引 / 路由照收它）与内置身份（只有内置三家有；影子对账、角色回执只认它）分开（P2a 任务 2）
  const agentId = profiles.launch.id
  const builtin = profiles.launch.builtin
  const host = hostPaths()
  let currentProcess: AcpProcess | undefined
  // 这个进程几点起的（open() 里记）：它报的模型清单按这个分新旧，登录前就开着的对话不许把登完的新清单盖回去（acp/acpState.ts）
  let processStartedAt = 0
  // open() 算好的 MCP 装配，留给紧接着的握手（session/new、session/resume）用一次（终审 I2）：同一次起进程，提示词与工具按同一份清单算
  let openedMcp: SessionMcpServer[] | undefined
  // open() 算好的系统提示正文：交给启动声明（'launch-arg' 由它带上），同一份经 deps.systemPrompt 给 transport 的握手
  //（'acp' 塞进 session/new|resume|load、'first-message' 拼在第一条非显式消息前面，P2a 任务 6）。每次 open() 重算覆盖
  let openedSystemPrompt: string | undefined
  /** 这次起进程要并进第一条消息的项目规矩原文（声明 `projectRules: { into: 'first-message' }` 的才有，P2f） */
  let openedRules: string | undefined
  // 宿主审批里「不许它换模式」那一档（P2a 任务 7）：带角色、定时任务或团队成员的对话
  const locked = () => !!live.rec.roleId || live.rec.owner === 'schedule' || live.rec.owner === 'team'
  /** 通用 ACP 会话的握手真做完了（内置一家不经这里，事件流一条不多）：记下「这家现在不用登录 / 配置」（acp-state.json，P2b 任务 4）；
   *  给登录面板推 `session.connected` —— 走同一条会话事件流，和致命错误、又要登录的先后天然对（P2c-2 任务 5 修复第二轮，只发给界面，见 emitEvent）；
   *  会话可能没经消息就接回来了（面板里点「再试一次」）：进程又活着了，空闲从这一刻算起（空闲回收照常收得到它）；
   *  被回收过的，下一条别再说「正在接上之前的对话…」 */
  const noteConnected = (): void => {
    acpState.noteReady(agentId)
    live.rec = { ...live.rec, alive: true, lastActiveAt: Date.now() }
    live.reaped = false
    emitEvent(live, { k: 'session.connected' })
  }
  return createAcpLive(
    {
      // ACP 内部还有启动/握手/准入等待：原文进队列，真实写出前才现读偏好并记已通知。
      preparePrompt: message => withChatCardPreference(live, message),
      async runPrompt(message,send,signal,explicit) {
        live.explicitSend = explicit
        const cancel=()=>cancelCliAdmission(live)
        signal.addEventListener('abort',cancel,{once:true})
        let response:Promise<Record<string,unknown>>|undefined
        const process=currentProcess
        let key:string|undefined,confirmed=false
        try{
          if(signal.aborted)throw Error('已取消等待调度')
          // 宿主审批的会话每轮写出之前重扫一遍工作区软链（P2d）：对话开着时新出现的，开会话那次看不见。omp 没有扫描视图，一次都不扫
          await dispatchCli(live,message,()=>{live.linkScan?.refresh(acpApprovalRoots(live));response=send()},()=>{
            if (explicit && !explicit.validate() || live.inboxTurn?.at === 'sending' && botAway(live)) throw Error(tm('errCore.chat.explicitSendStopped'))
            // 严格只读知识库每条消息写出前再判（P2d）：起进程时判过一次，对话开着时用户把库改成严格只读，不能等到进程被回收才生效
            if (profiles.protocol.approvals !== 'host-policy') return
            const refused = acpKbRefusal(profiles.protocol.agentName(), connectedKbPaths(live.rec.cwd, live.rec.roleBounds, agentId))
            if (refused) throw Error(refused)
          },explicit)
          key=live.dispatchKey
          const result=await response!;confirmed=true;return result
        }catch(error){
          if((error as {rpc?:unknown})?.rpc)confirmed=true
          explicit?.fail()
          if (explicit && !['handed-off', 'unknown'].includes(explicit.state().phase)) confirmed=true
          const pending=live.dispatchPending;live.dispatchPending=undefined
          if(pending!==undefined&&!explicit)handleEvent(live,{k:'message.unsent',text:pending,reason:String(error)})
          throw error
        }finally{
          signal.removeEventListener('abort',cancel)
          // Local close rejects RPC before the owned process exits: retain its permit until witnessed.
          if(key&&!confirmed&&process?.completed)await process.completed
          // 共用队列：没确认的这一轮，transport 的 turn.done（exit 时 onGone / close() 当场 / 取消 3 秒兜底 kill）早于这里——那时 dispatchKey 还在、放不出去，释放之后重新判一次
          if(key){finishCliDispatch(live,key);scheduleRelease(live)}
        }
      },
      async openAsync(cwd,signal,opts) {
        const explicit = opts?.explicit
        if(signal.aborted)throw Error('cancelled')
        // 团队成员先等名额（同 restartAndDeliver）；叫停会 abort 这个 signal，排队条目随之作废
        await waitMemberSlot(live,()=>!signal.aborted)
        if(signal.aborted)throw Error('cancelled')
        const id='acp-start:'+live.rec.id+':'+(++runtimeStartupSequence)
        const cancel=()=>cancelSessionStart(id,live.wcId)
        const result=startManagedSession<ReturnType<AcpLaunchProfile['launch']>>({id,windowId:live.wcId,name:profiles.launch.resources.start(),interactive:true,projectId:projectAttribution(cwd,loadProjects()),cost:profiles.launch.resources.cost,start:async admitted=>{
          if(admitted.aborted||signal.aborted||live.wc.isDestroyed()||sessions.get(live.rec.id)!==live)throw Error('cancelled')
          if (explicit && !explicit.validate()) throw Error(tm('errCore.chat.explicitSendStopped'))
          // 会话预算（档位 P3）：同 restartAndDeliver，准入已过、起进程之前收超额；定时任务与团队成员起的不触发
          if(live.rec.owner!=='schedule'&&live.rec.owner!=='team')reapOverBudget('start')
          const opened=this.open(cwd,opts)
          if(!opened.ok)return {value:opened,completed:Promise.resolve()}
          const completed = opened.proc.completed
          if(!completed){opened.proc.kill();throw Error('ACP 进程缺少退出观察')} // i18n-allow: 不变量守卫，只有测试替身走得到
          const proc = opened.proc
          currentProcess = proc
          void completed.then(()=>{if(currentProcess===proc)currentProcess=undefined})
          ownedSessions.add({id:'agent:'+live.rec.id+':'+(++runtimeProcessGeneration),name:profiles.launch.resources.run(),windowId:live.wcId,kind:'agent',projectId:projectAttribution(cwd,loadProjects()),completed,stop:()=>{
            if(currentProcess===proc){
              if(live.rec.owner==='bot')noteBotHostStop(live.rec.id) // 必须在 close() 之前：close() 同步发 turn.done
              live.killing=true;live.acp?.close()
              // 用户在运行中心点的停止。没有欠着的一轮时（握手中先被打断过、之后又排了一条）close() 一个事件都不产，共用队列里那条没人唤醒 —— 这里补判一次。
              // 停止不暂停队列，和 Claude / Codex 停掉后靠退出回调放行同一条规矩；打断时暂停了的，放行判断自己会拦
              scheduleRelease(live)
            }
            else proc.kill()
          }})
          return {value:opened,completed}
        }})
        signal.addEventListener('abort',cancel,{once:true})
        try{return await result}finally{signal.removeEventListener('abort',cancel)}
      },
      open(cwd, opts) {
        live.procOrigin = undefined // 新进程里还没有谁派过活
        // 起进程前的闸（omp：手里的二进制与钉死版本不符时不静默跑，只在打包版拦 —— 见 omp/acpLaunch.ts 的 preflight）
        const gate = profiles.launch.preflight(host)
        if (!gate.ok) return { ok: false, message: gate.message, setup: gate.setup }
        // 严格只读知识库每次起进程都再判一次（P2d）：开会话时那道闸（startManagedPane）只判一次，对话开着时把库改成严格只读、
        // 进程被回收后再起就绕过去了。只对宿主审批的声明（它拦不住不请示的改动）；在写任何东西之前
        if (profiles.protocol.approvals === 'host-policy') {
          const refused = acpKbRefusal(profiles.protocol.agentName(), connectedKbPaths(cwd, live.rec.roleBounds, agentId))
          if (refused) return { ok: false, message: refused, setup: false }
        }
        // 这次起进程的提示词与 MCP 都是按当下列表算的：准入等待期（phase 已 opening、还没走到这里）标的「待重启」作废，
        // 免得下一条消息白白多重启一次；此后再有变更 phase 仍是 opening，markMcpDirty 会重新标上
        live.mcpDirty = false
        let secretToken: string | undefined
        let capabilityEnv: Record<string, string> | undefined
        // 受管配置**每次起进程之前重写一遍**：这是我们的目录、我们说了算
        // （与 agentRules 分发规则同一条纪律）。写不进去就不该起 —— 那等于分发一个
        // approvalMode 是 yolo、生图没被 deny 的 agent。写什么、写到哪归启动声明（omp：omp/acpLaunch.ts 的 prepare）。
        try {
          profiles.launch.prepare(host, { guidanceEnabled: capabilityGuidanceEnabled(), cloudPreferred: live.rec.cloudPreferred === true })
        } catch (e) {
          return { ok: false, message: profiles.launch.prepareFailed(e instanceof Error ? e.message : String(e), e), setup: false }
        }
        // ACP 这个拼装点同样**只扫一次插件盘**（assemblePlugins，取法同上面 Claude/Codex 拼装点）：影子对账、真实送达的系统提示（acpSystemPrompt）、
        // 握手要的 MCP 装配共用同一份快照。装配**在这里先算**（以前握手时才算）：绑定行要剔除撞名 / 配置无效被跳过的插件、跳过结果变了要当场重发状态，
        // 都得在拼提示词之前知道；算好的 servers 交给紧接着的握手（mcpServers）用。装配本身抛错（快照写不进等）= 这次起不来，与握手失败同样报给用户
        let plug: ReturnType<typeof assemblePlugins>
        try {
          plug = assemblePlugins(live)
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : String(e), setup: false }
        }
        openedMcp = plug.servers
        const { installed: pluginList, focus, bizone, bound, unbound } = plug
        // 总纲领影子模式（ACP）：独立重算旧拼装的几段文字只用来对账，**不碰下面 acpSystemPrompt 的拼装**。
        // 影子只认内置三家（CharterCli）：没有内置身份的通用 ACP agent 整段跳过（P2a 任务 2）
        if (builtin) {
          const timelineText = hasTimeline(live) ? timelineGuidance('eas:timeline') : ''
          const executionPlanText = executionPlanGuidance(planAllowed(live) && executionPlanEnabled(pluginList) && focusKeeps(focus, 'execution-plan'))
          const bizoneOnDemand = live.rec.owner!=='bot' && profiles.launch.bizoneOnDemand && bizone && !live.rec.bizoneAttached
          const pluginDeclText = pluginDeclGuidance(bound, agentId, capabilityGuidanceEnabled(), unbound, { declined: live.rec.declinedPluginIds, cards: chatCardsEnabled() })
          charterShadowChat({
            sessionId: live.rec.id, cli: builtin, askFirst: false,
            capabilityGuidance: [sessionCapabilityGuidance({ bizoneOnDemand, focus, cards: live.rec.owner !== 'schedule', assistant: live.rec.owner === 'assistant', ...(bizone ? {} : { noImage: true }) }), timelineText, executionPlanText, pluginDeclText].filter(Boolean).join('\n'),
            timeline: timelineText, executionPlan: executionPlanText,
            role: { contract: live.rec.roleContract, boardText: live.rec.boardText, roleDocs: live.rec.roleDocs },
            pluginIds: bound.map((p) => p.id), routes: () => unbound && chatCardsEnabled() ? routesFor(bound, agentId, unbound, live.rec.declinedPluginIds) : '', bizoneOnDemand
          })
        }
        // 记下这次真正要起的进程带的是哪个云开关状态——`planSend`（sessionState.ts）靠这个字段
        // 判断「云开关和上次启动时是否一致」，不一致必须重启才能让新的 --tools/deny 生效。
        // 读 live.rec（不是 opts：OpenOpts 只有 removeTools，没带云开关）——open() 在 makeAcpLive
        // 闭包里，这个字段现查即可，不用额外传参。
        live.rec = { ...live.rec, cloudActiveSinceRestart: live.rec.cloudPreferred === true, cloudToolsSinceRestart: live.cloudTools === true }
        // 角色契约 + 协同板快照 + 能力说明……：ACP 不走 adapter 的 buildArgs，系统提示在 acpSystemPrompt 拼好，先存下再交给启动声明
        const systemPrompt = live.rec.owner==='bot'?acpSystemPrompt(live,plug,agentId,false):
          acpSystemPrompt(live, plug, agentId, profiles.launch.bizoneOnDemand)
        openedSystemPrompt = systemPrompt
        openedRules = profiles.launch.firstMessageRules?.(cwd)
        // 工作区软链扫描（P2b 任务 7）：只对宿主审批的声明发起（审批由 TAVO 判；omp 是 agent-enforced，用不到结果，一次都不扫）。
        // 只发起、不等（open() 是同步的）：扫完之前这几个根按「没扫完」，search 不自动放行；握手要几秒，正常第一个审批请求到之前已扫完
        if (profiles.protocol.approvals === 'host-policy') {
          // 一条对话只有一份视图：重开进程时在原来那份上重扫，上一次还没完的不叠着再扫（P2d）
          if (live.linkScan) live.linkScan.refresh(acpApprovalRoots(live))
          else live.linkScan = trackLinkScans(acpApprovalRoots(live), (root) => scanSensitiveLinks(root, { fs: fs.promises, homes: [homedir(), applicationHome()], platform: hostPlatform }))
        }
        processStartedAt = Date.now()
        return profiles.launch.launch({
          // 回执只对内置三家按启动参数判；没有内置身份的给保守的「没实测」（unverifiedAccess，P2a 任务 2）
          onLaunchArgs:args=>{if(live.rec.roleId){live.roleLaunchReceipt=undefined;const where={cwd,projects:loadProjects()};live.rolePendingPolicy=builtin?launchedRoleAccess(builtin,args,false,where):unverifiedAccess(where)}},
          cwd,
          host,
          cloudPreferred: live.rec.cloudPreferred === true,
          // 选哪家服务商、凭证在哪都是 agent 自己的事（omp：一个 key 都不注入，见 omp/acpLaunch.ts）
          model: live.rec.model,
          // MCP 桥的凭证由这里算好传进去 —— 启动声明与 omp/launch.ts 都不认识 mcpBridge
          //（那条 import 既是循环依赖的一环，也让整个模块没法单测，见 launch.ts 的文件头）
          finalizeEnv(env) {
            // 令牌 ①：第三方会话（启动声明写了 secretGrants: 'request-only'）签零预授权的那张，要密钥只走 request_secret 当场授权；
            // 不写的（omp）照旧两个参数（接线金样记的就是这个形状）。按声明选、不按 id 分支
            const next = live.secretGrants === 'request-only' ? withAgentSecrets(live.rec.id, env, { groups: [] }) : withAgentSecrets(live.rec.id, env)
            secretToken = next.EAS_SECRET_TOKEN
            return live.rec.owner==='bot'?botChildEnv(next):next
          },
          onStopped() {
            if (capabilityEnv?.EAS_CAPABILITY_LEASE) revokeCapabilitySession(live.rec.id, capabilityEnv.EAS_CAPABILITY_LEASE)
            if (secretToken) forgetSecretToken(secretToken)
          },
          mcpEnv: { ...(hasTimeline(live) ? { EAS_TIMELINE_SESSION: live.rec.id } : {}), ...mcpEnv({ project: cwd }), ...(capabilityEnv = capabilitySessionEnv(live.rec.id, { project: cwd, agentSessionId: live.rec.id, agentLeafId: live.rec.agentLeafId, agentNodeId: live.rec.agentNodeId, teamRole: live.rec.owner === 'team' ? live.rec.role : undefined, focus,
            ...(live.rec.owner==='bot'?{botPlugins:assembledBotPluginNames(plug.servers)}:{}),
            // 第三方会话（P2e）：租约记下这次真装上的 eas 业务插件名，插件路由只认它们（与 Bot 的 botPlugins 分开：不发 EAS_BOT_PLUGIN_SCOPED）。
            // plug.servers 已经按角色剔过（acpPluginRoleBlocked 含按 server 名不连的那份），这里不会放进角色丢掉的插件（终审 I1）。
            // ⚠️ acpPlugins 在发租约这一刻冻结：不经新的 open() 重装 MCP（refreshMcpBeforeNextPrompt）不会重发租约，
            // 所以通用启动声明必须保持 bizoneOnDemand: false；哪天要开，得同时让那条路重发租约（终审 M3）
            ...(live.rec.owner !== 'bot' && pluginScopeOf(live) === 'allowlist' ? { acpPlugins: assembledBotPluginNames(plug.servers) } : {}) }, live.rec.owner!=='bot' && profiles.launch.bizoneOnDemand && bizone ? {
            // 不延迟加载 MCP 工具的 agent（omp）：笔纵 53 个工具每次请求约 1.15 万 token。先只列 bizone_attach，
            // 模型要生成时调用它再放出全量（见 bizoneOnDemand.ts）。已载入过的会话续接时直接给全量。
            bizoneOnDemand: {
              attached: !!live.rec.bizoneAttached,
              onAttach(source) {
                live.rec = { ...live.rec, bizoneAttached: true }
                handleEvent(live, { k: 'bizone.status', state: 'attached' })
                // 下一轮发出前原地重配 MCP，新清单才进得了 agent 的工具注册表
                live.acp?.refreshMcpBeforeNextPrompt()
                if (source === 'model' && live.rec.owner !== 'bot') live.bizoneContinue = true
              }
            }
          } : undefined)) },
          // 上面算好的那一份（omp 走 `--append-system-prompt=`；别家按协议声明的 systemPrompt 通道送）
          systemPrompt,
          roleBounds: live.rec.roleBounds,
          approvalMode: live.rec.approvalMode,
          // 自愈重试带下来的名字；启动声明再并上这个版本已经吃过亏的（只减不加）
          removeTools: opts?.removeTools ?? []
        })
      },
      /** 上游点名拒绝的工具：交给启动声明落盘，让下一个会话不用再吃一次同样的失败（omp：按契约报告里的版本记）。 */
      onToolRejects(names) {
        profiles.launch.toolRejects?.add(host, names)
      },
      emit: (e) => {
        // 通用 ACP 会话（没有内置身份，P2b 任务 4）：要登录 / 要配置、报过的模型清单记进 acp-state.json（键是对外的名字 agentId = adapter id）；
        // 系统提示送达状态记在会话记录上（最新一条），listSessionBriefs 读回、渲染层重挂载后读得到。内置一家（omp）一个都不记 —— 开关关 = 今天。
        // 只记 transport 报的（这里），会话层自己补发的清单（resolveAndBroadcastModels）不经这条、不会回写进去
        if (!builtin) {
          acpState.noteEvent(agentId, e, processStartedAt)
          if (e.k === 'systemPrompt.state') live.rec = { ...live.rec, systemPromptState: e.state }
        }
        // 它自己接着干的那一段（P2d）：和每一轮写出前一样重扫软链。不作废旧结果 —— 一作废，它醒来头一下搜索次次多弹一张卡
        if (e.k === 'background.wake') live.linkScan?.refresh(acpApprovalRoots(live), { keepOld: true })
        handleEvent(live, e, false, true)
      },
      log: (m) => logSession(m),
      clientVersion: app.getVersion(),
      mcpServers(caps) {
        // 握手（session/new、session/resume）用 open() 刚算好的那份，只用一次；两轮之间原地重配（refreshMcpBeforeNextPrompt，笔纵按需载入）
        // 没经过 open()，现算一次（assemblePlugins 照样覆盖跳过结果、变了就重发状态）
        const sessionMcp = openedMcp ?? assemblePlugins(live).servers
        openedMcp = undefined
        // 按角色剔除、只留这家 agent 收得下的，归启动声明（omp：bindRole 的 dropServers / dropServerPatterns + 只收 stdio 型）。
        // caps 是对方 initialize 报的 mcpCapabilities（transport 带过来，P2a 任务 9）：通用声明据此带 http / sse 型，omp 不看
        const { servers, dropped } = profiles.launch.mcpServers(
          agentMcpConfigPath(live.rec.pluginIds, live.rec.id, sessionMcp),
          live.rec.roleBounds,
          caps
        )
        // 只对按需载入的声明说（omp）：别家一开始就拿全量，说「用到再载入」是假的
        if (profiles.launch.bizoneOnDemand && servers.some((s) => s.name === 'bizone-canvas')) {
          handleEvent(live, { k: 'bizone.status', state: live.rec.bizoneAttached ? 'attached' : 'standby' })
        }
        // 丢掉的那些要说一声：收不下的带进去会让**整个 session/new 失败**（上游对认不出的 transport 直接 throw），
        // 而用户看到的是一条 JSON-RPC error，跟「模型配错了」长得一模一样。
        if (dropped.length) {
          handleEvent(live, {
            k: 'error',
            fatal: false,
            message: profiles.launch.droppedNotice(dropped)
          })
        }
        return servers
      },
      now: () => Date.now(),
      // 握手做完（opening → ready，含登好之后原来的会话接着用）：共用队列重新判一次——握手中调整方向时 transport 撤掉旧那条、补的 turn.done 那会儿 phase 还是 opening 放不出去（裁定 R6）。
      // 通用 ACP 会话顺带记登录态、告诉登录面板「真连上了」（上面的 noteConnected）；内置一家两样都没有
      onReady: () => { if (!builtin) noteConnected(); scheduleRelease(live) },
      // 没起成、又没有开着的一轮：和运行中心「停止」同一条规矩——不暂停队列、补判一次，打断时暂停了的由放行判断自己拦。放一条消耗一条，空了就停
      onNotStarted: () => scheduleRelease(live),
      paramsRefused: (tried, inUse) => paramsRefused(live, tried, inUse),
      // 这次起进程的系统提示（open() 存下的那份），transport 握手开头读一次
      systemPrompt: () => openedSystemPrompt,
      projectRules: () => openedRules,
      // 对方的提问摆成征询卡（P2f 任务 4）；私有请求按这个进程里出现过的最严的来源答（只读，P2f）
      askCard: (spec) => askAcpCard(live, spec),
      dropCards: () => dropAcpCards(live),
      processOrigin: () => live.procOrigin,
      // 宿主审批（只有声明 'host-policy' 的才调，omp 不调）：请求到达那一刻才读这一轮的来源，不在握手时缓存 ——
      // 握手期、刚续接回来 live.turnOrigin 是 undefined，promptMayAsk 不许问，只剩白名单与工作区之内的读能过（acp/approvalPolicy.ts）。
      // 它自己接着干的那一段照这个进程里出现过的最严的来源算（live.procOrigin，background.wake 带 continues，P2d）
      // 角色不许的（P2b 任务 7）：启动声明按 live.rec.roleBounds（合过知识库与严格退化的那份）换算 → deny-role，不论来源；不声明 denyKinds 的 = 今天。
      // 软链扫描按当下的工作区根现查：还没出结果的根（在扫的、open() 之后才出现的附件暂存目录）只把它自己记成没扫完，扫完的根照今天；
      // 没有视图（open() 没发起过，不该发生）→ pending，整个工作区的 search 都不自动放行
      decideApproval: (ask) => {
        const roots = acpApprovalRoots(live)
        // 搜索没带位置、而这家声明了「不带 = 在会话目录里搜」：照会话目录判（P2d）。别的类别、没声明的照旧当不知道在哪
        const where = ask.toolKind === 'search' && !ask.locations?.length && profiles.protocol.searchWithoutPath === 'cwd' ? { ...ask, locations: [live.rec.cwd] } : ask
        return decideAcpApproval(where, {
          origin: live.turnOrigin, owner: live.rec.owner, role: live.rec.roleId, botInteractive:live.rec.owner==='bot'&&botSessionCurrent(live.rec.id), locked: locked(), roots, attached: roots[1], homes: [homedir(), applicationHome()], platform: hostPlatform,
          denyKinds: profiles.launch.denyKinds?.(live.rec.roleBounds) ?? [],
          linkScan: live.linkScan?.(roots) ?? { pending: true, sensitive: [], unscanned: [] }
        })
      }
    },
    live.rec.cwd,
    {
      profile: profiles.protocol,
      idPrefix: `${live.rec.id}:`,
      model: live.rec.model,
      effort: live.rec.effort,
      resumeId: live.rec.resumeId,
      personalRoleSession: !!(live.personalRoleReceipt || live.personalRoleNativeId),
      // 「没先问就动手」时锁着的对话停下这一轮（P2a 任务 8）：只有 host-policy 的声明才检测、才用到它，所以只给这种声明 ——
      // omp（agent-enforced）不带，接线金样里交给 transport 的选项一字不差
      ...(profiles.protocol.approvals === 'host-policy' ? { locked } : {}),
      onSessionId(sid) {
        // 与 Claude 那条路的 session.ready 分支同一件事：记下 CLI 原生的会话 id，
        // 下次 restart 才接得回上下文。
        recordAdapterIdentity(live,sid)
      }
    }
  )
}

/** 宿主审批的「工作区」（P2a 任务 7，S-b）：项目目录 + 这段对话自己的附件暂存目录（手机上传的附件也在这里）。
 *  暂存目录用 `keyDirFor` 只解析、不创建也不清理（`addDirsFor` 会建目录、清异物，不能放进每次审批）；它回 null 就不加那一项。
 *  别的对话的暂存目录不在里面：读它们按越界算。**顺序有意义**：第二项就是附件暂存目录（上面 `attached: roots[1]`） */
function acpApprovalRoots(live: Live): string[] {
  const dir = keyDirFor(stagingRoot(), live.rec.attachKey)
  return dir ? [live.rec.cwd, dir] : [live.rec.cwd]
}

/** 停掉 live.proc，确认关闭后调用 onClosed（turn.done 与提示由调用方决定）。interruptManagedTurn 与 pauseForCard 共用。
 *  onClosed 必须在 live.killing 复位之后调用：handleEvent 里 endPlanTurn 把 killing 当中断。
 *  why：停不下来时的提示按原因说——用户点了停（stop）还是摆卡暂停（pause，用户并没有点停，说「停止旧任务 / 重试队列」不对题）。 */
function stopTurnProcess(live: Live, onClosed: () => void, why: 'stop' | 'pause' = 'stop'): void {
  const proc = live.proc
  if (!proc || live.stoppingProc === proc) return
  const id = live.rec.id
  // Revoke immediately, but a stop request is NOT a terminal witness.
  revokeCapabilitySession(id)
  forgetPty(id)
  const generation = {}
  live.processGeneration = generation
  live.killing = true
  live.stoppingProc = proc
  const stopTimer = setTimeout(() => {
    if (live.processGeneration !== generation || live.stoppingProc !== proc) return
    live.stoppingProc = undefined
    handleEvent(live, { k: 'error', fatal: true, message: tm(why === 'pause' ? 'errCore.chat.pauseUnconfirmed' : 'errCore.chat.stopUnconfirmed') })
  }, 10_000)
  stopTimer.unref()
  proc.once('close', () => {
    clearTimeout(stopTimer)
    if (live.stoppingProc === proc) live.stoppingProc = undefined
    // 共用队列：stoppingProc 刚清、下面还要清 killing / busy 并补 turn.done——放行判断排在 setTimeout 0，看到的是这些都做完之后的状态。
    // 放在换代判断之前：代已换（旧进程迟到的 close）时也要重新判，不然清掉的 stoppingProc 没人接
    scheduleRelease(live)
    if (live.processGeneration !== generation) return
    // wireProc's earlier close listener releases the dispatch lease first.
    if (live.proc === proc) live.proc = undefined
    live.slashOwed = undefined // 停掉的那个进程上欠着的 /model、/effort 不再补（换了代，wireProc 的 exit 不会替它丢）：下一条按 rec 里的新参数起新进程
    live.killing = false
    live.rec = { ...live.rec, alive: false, busy: false, ended: 'ok' }
    if (live.bgTaskCount) handleEvent(live, { k: 'background.tasks', tasks: [] }) // 同 restartAndDeliverNow：后台命令跟着进程没了。排在收尾前面，收尾时才不会以为还在跑
    onClosed()
  })
  try { stopAgentProcess(proc) } catch {
    clearTimeout(stopTimer)
    // Keep the lease and queued message; never pretend the process stopped.
    live.stoppingProc = undefined
    handleEvent(live, { k: 'error', fatal: true, message: tm(why === 'pause' ? 'errCore.chat.pauseUnconfirmed' : 'errCore.chat.stopFailed') })
  }
}

function finishCloudInterruption(live: Live, confirmation: Promise<CloudCancelOutcome>, token: object): void {
  const generation = live.processGeneration
  void settleCloudStop(confirmation,
    () => sessions.get(live.rec.id) === live && live.processGeneration === generation && live.cloudStopPending === token,
    key => {
      handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
      noteStopped(live, key)
    },
    () => { if (live.cloudStopPending === token) { live.cloudStopPending = undefined; scheduleRelease(live) } })
}

function interruptManagedTurn(id: string): void {
    let confirmation: Promise<CloudCancelOutcome> | undefined
    let cloud: ReturnType<typeof cloudExecution> | undefined
    try { cloud = cloudExecution(); confirmation = cloud.cancel(id) }
    catch { if (cloud) confirmation = Promise.resolve('unconfirmed') }
    retirePlanTurn(id)
    cancelPluginTurn(id)
    const live = sessions.get(id)
    if (live?.proc && !live.acp && live.stoppingProc === live.proc) return
    const cloudToken = confirmation ? {} : undefined
    if (live) live.cloudStopPending = cloudToken
    // 用户明确按停（含调整方向）：以中断为准，不再是「暂停」——否则随后的 turn.done 会被 handleEvent 改写成 pausedForCard、抹掉 interrupted，
    // 和下面的「已停下这一轮」、用量中断、清单中断互相矛盾
    if (live) { live.cardPausing = false; if (live.cardPauseTimer) { clearTimeout(live.cardPauseTimer); live.cardPauseTimer = undefined } }
    if (live) cancelRuntimeStartup(live)
    if (live && (!live.acp || live.acp.phase() === 'prompting')) markUsageInterrupted(live.rec)
    if (live?.acp?.phase() === 'opening') interruptUsage(live.rec) // transport drops the whole handshake queue
    // 还排在 memoryGate 上等记忆块的（deliverMessage 的 ACP 支，≤ TURN_MEMORY_TIMEOUT_MS）：transport 里没有它们，interrupt() 清不到——
    // 宿主这边作废，原文还回输入框（同其他没送出去的；显式发送不冒未发送卡，同 cancelCliAdmission）。下面 interrupt() 找不到在飞的会补 turn.done
    if (live?.memoryWaits) {
      const waits = live.memoryWaits
      live.memoryWaits = undefined
      for (const w of waits) {
        w.cancelled = true
        if (!w.explicit) handleEvent(live, { k: 'message.unsent', text: w.draft, reason: tm('errCore.rt.dispatchCanceled') })
      }
    }
    // **ACP 那条路不 kill。** 上游收到 session/cancel 会立刻用 stopReason:'cancelled'
    // 回掉在飞的那条 prompt（后台再跑最多 5 秒收尾），进程与会话都留着。
    // kill 会打断那段收尾，而收尾没做完的话下一条消息 resume 会「找不到会话」——
    // 用户看到的是「我只是停了一下，整段对话没了」。turn.done 由 transport 在
    // 拿到 cancelled 响应时产出，不在这里合成。
    if (live?.acp) {
      if (!live.acp.interrupt()) {
        // No in-flight prompt was cancelled: this is UI-only for dead, ready and
        // empty opening alike. Never announce success or consume retained usage.
        handleEvent(live, { k: 'turn.done', usage: { inputTokens: 0, outputTokens: 0 } }, true)
        live.rec = { ...live.rec, busy: false }
        noteStopped(live, 'errCore.chat.turnAlreadyOver')
        return
      }
      // 「已停下这一轮」走词典（P1b Task 6：英文界面按停 / 调整方向时原来冒中文）
      noteStopped(live, 'errCore.chat.turnStopped')
      return
    }
    if (!live) return
    if (!live.proc) {
      if (confirmation && cloudToken) { finishCloudInterruption(live, confirmation, cloudToken); return }
      handleEvent(live, {k:'turn.done',interrupted:true,usageKnown:false,usage:{inputTokens:0,outputTokens:0}})
      live.rec={...live.rec,busy:false,ended:'ok'}
      live.stopNoticed = true // 还没起进程，不用说「已停下」；但记着是用户自己按的，别当成断了去告诉上级（reportCut）
      return
    }
    interruptUsage(live.rec)
    stopTurnProcess(live, () => {
      if (confirmation && cloudToken) { finishCloudInterruption(live, confirmation, cloudToken); return }
      handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
      noteStopped(live, 'errCore.chat.turnStopped')
    })
}

/** 用户按停 / 调整方向打断之后的那句提示（「已停下这一轮」/「这一轮已经结束了」，走词典）。**同一轮只说一次**（P1b 尾巴 T4，2026-10-25）：
 *  连按停止、调整方向打断后又按停，都还是这一轮——原来每按一下推一条，界面上叠成「×3 / ×5」（omp 先「已停下」、再按又补一句「已经结束了」）。
 *  live.stopNoticed 在下一个 turn.start 落下（handleEvent）。推的都带 replace：归约器把同文的旧那条换成新的一条，跨轮也不计 ×N。
 *  手机不受影响：手机的 status.notice 只报没有失败卡的致命错误（chatView.ts 的 notice），这几句不是致命的 */
function noteStopped(live: Live, key: 'errCore.chat.turnStopped' | 'errCore.chat.turnAlreadyOver' | 'cloud.stop.confirmed' | 'cloud.stop.unconfirmed'): void {
  if (live.stopNoticed) return
  live.stopNoticed = true
  handleEvent(live, { k: 'error', fatal: false, message: tm(key), replace: true })
}

/** 征询卡摆出后结束本轮（spec 5.2 / 5.7）。和 interruptManagedTurn 的区别：不推「已停下」、不 retirePlanTurn、不记用量中断；
 *  turn.done 由 handleEvent 改写成 pausedForCard。Claude：会话级钩子会自己结束，这里只挂兜底计时器；
 *  omp：ACP 取消本轮（不杀进程）；Codex 与其它：停掉这条消息的进程，下一条 exec resume。 */
function pauseForCard(live: Live): void {
  live.cardPausedFor = awaitingCardOf(live.rec.id)
  live.cardPausing = true
  live.bizoneContinue = false
  const zero = { inputTokens: 0, outputTokens: 0 }
  if (live.acp) {
    // false = 这一刻没有在飞的轮次（进程已死等），不会再有 turn.done；不补，交给原有的进程退出处理
    // forCard：它自己接着干的那一段取消不了、只能关进程，摆卡时不关（连着后台别的事一起没了），等它说完自己收尾
    if (!live.acp.interrupt({ forCard: true })) live.cardPausing = false
    return
  }
  if (live.rec.cli === 'claude') {
    const pausedProc = live.proc // 只停当初挂计时器时的那个进程：到点时已经换成新进程的话，那是用户后来的一轮，不能杀
    if (!pausedProc) { live.cardPausing = false; return } // 这一刻没有进程，同下面的 Codex 分支：不挂起
    live.cardPauseTimer = setTimeout(() => {
      live.cardPauseTimer = undefined
      if (!live.cardPausing) return
      if (live.proc !== pausedProc) { live.cardPausing = false; return }
      stopTurnProcess(live, () => handleEvent(live, { k: 'turn.done', usageKnown: false, usage: zero }), 'pause')
    }, CLAUDE_HOOK_GRACE_MS)
    live.cardPauseTimer.unref?.()
    return
  }
  if (!live.proc) { live.cardPausing = false; return }
  stopTurnProcess(live, () => handleEvent(live, { k: 'turn.done', usageKnown: false, usage: zero }), 'pause')
}

/** 空闲时停进程，下一条消息按空闲回收同一条 resume 路径带新的 MCP 与提示词接回上下文（三家 CLI 都是「重起 + resumeId」）。
 *  **只用于「这一轮已经结束 / 本来就空闲」**：它是空闲回收那几行（killing 立标记、停进程、alive 落回；omp 走 closeIdleAcp），不走 stopTurnProcess
 *  （那是「中途停」：会 revoke 租约、等 close 再补 turn.done，interruptManagedTurn / pauseForCard 在用）。
 *  proc 已经没了（摆卡暂停的 stopTurnProcess 自己停过、空闲回收过）= 空操作，不重复停、不立 killing；
 *  stopTurnProcess 正在收这个进程（stoppingProc）时也不插手，它的 close 回调会清 proc。 */
function stopIdleProcess(live: Live): void {
  if (live.acp) {
    // 握手中（opening 且不忙）close 不了：标脏，下一条消息 deliver 之前再处理（dead = 没有进程，下一次 open() 本来就按最新状态算）
    if (!closeIdleAcp(live) && live.acp.phase() !== 'dead') live.mcpDirty = true
    return
  }
  if (!live.proc || live.stoppingProc === live.proc) return
  live.killing = true // 我们动的手，别触发自动恢复
  stopAgentProcess(live.proc)
  live.proc = undefined
  live.rec = { ...live.rec, alive: false } // resumeId 保留，下次发送接上
}

/** omp（ACP）的「停进程」：进程在 makeAcpLive 的闭包里，`live.proc` 恒为空，句柄是 `live.acp`。
 *  只在 phase 为 ready（握手完、空闲）时 close：和空闲回收后接着聊同一条路径——`close()` 保留 transport 里的 sessionId，
 *  下一条消息 `deliver` → open() 重新算 roleContract（`--append-system-prompt`）、握手 `session/resume` 带新的 mcpServers，提示词和工具一起重算。
 *  **不立 killing**：ACP 没有 exit 回调去复位它（只有 ownedSessions.stop 那条立）；**不用 refreshMcpBeforeNextPrompt**：它只重配 MCP、不更新提示词。
 *  `graceful`：刚取消过一轮（摆卡暂停就是 session/cancel）时 omp 后台还要收尾约 5 秒，立刻 kill 会让 resume 找不到会话、上下文丢失，
 *  所以 transport 把 kill 延到收尾窗口结束，并让下一次 open 等旧进程退出。
 *  close 之后 transport 的 pendingParams 已在首次握手后清空，重握手不会重发用户选的模型 / 强度——这里按 rec 补一次 setParams（dead 时只是存起来，下一次握手合并下发）；
 *  自己会再设一次的（`keepsParams`，新 agent）不补：rec 里的可能落后于它自己换过的。
 *  返回有没有真的 close。 */
function closeIdleAcp(live: Live): boolean {
  if (live.acp?.phase() !== 'ready') return false
  live.acp.close({ graceful: true })
  live.rec = { ...live.rec, alive: false } // resumeId 保留，下次发送接上
  const patch = { ...(live.rec.model ? { model: live.rec.model } : {}), ...(live.rec.effort ? { effort: live.rec.effort } : {}) }
  if (!live.acp.keepsParams && (patch.model || patch.effort)) live.acp.setParams(patch)
  return true
}

/** 改了带工具的插件：空闲立刻停；忙则标脏，本轮结束后再停（同一轮里连续多次变更只停一次、下一条消息只重启一次）。
 *  Claude：`turn.done` 时 handleEvent 同步停进程；omp：下一条消息 deliver 之前先 close（deliverMessage 的 ACP 分支）——omp 的 turn.done
 *  是 transport 在 phase 还是 prompting 的循环里发出的，那时同步 close 会让 onGone 再补一个带错误的 turn.done。
 *  **会带走 Claude 仍在跑的后台任务**（空闲回收会等后台任务，这里不等）。 */
export function markRoomScopeDirty(sessionId: string): void {
  const live = sessions.get(sessionId)
  if (live && !roomRetired.has(live)) markMcpDirty(live)
}

function markMcpDirty(live: Live): void {
  if (live.acp) {
    const phase = live.acp.phase()
    if (phase === 'dead') return // 没有进程：下一条消息的 open() 本来就按最新列表算
    if (!live.rec.busy && closeIdleAcp(live)) return
    live.mcpDirty = true // 忙 / 握手中：等这一轮结束，下一条消息 deliver 之前再 close
    return
  }
  // stdin 为 'ignore' 的 adapter（Codex exec）每条消息本来就新起进程（planSend：busy 落回就一律 restart），下一条自然带新 MCP；
  // turn.done 时它还在做 MCP 收尾（sessionState.ts planSend 的注释），不用我们去停。判据是 spawn 出来的进程有没有可写 stdin，不是 CLI 名字
  if (!live.proc?.stdin) return
  if (live.rec.busy) { live.mcpDirty = true; return }
  stopIdleProcess(live)
}

/** 插件有没有带工具（stdio mcp / mcpServers / remote）：只有带工具的变了才需要重启 CLI；清单里找不到的按「有」算，保守地重启一次 */
function pluginHasTools(p: PluginInfo | undefined): boolean {
  return !p || !!(p.mcp || p.mcpServers || p.remote)
}

/** 整份插件状态（spec 7.1 / 7.8）：按接入顺序，缺失 / 停用 / 撞名 / 配置无效各自标出。
 *  插件清单每次都读盘 + 解码图标，所以只扫一次（调用方手里已有清单就传进来）；一个都没接就不扫。 */
function emitPluginStatus(live: Live, installed?: readonly PluginInfo[]): void {
  const list = live.rec.pluginIds.length ? (installed ?? listPlugins()) : []
  // 专线标识只认会话实际生效的 sessionFocus（发版前审查 2026-10-19）：每个插件自己声明了 focus 不代表整条对话收窄了——
  // 有一个带工具的插件没声明、或并集超名额，就整条不收窄；那时还给插件带 focus，工具栏会显示「插件专线 / 恢复完整工具」而实际是全量工具
  const scope = pluginScopeOf(live)
  // 第三方会话（allowlist / workbench-only）的专线恒不生效，状态里也不带专线
  const focusOff = live.rec.focusOff || scope !== 'all' || (list.length > 0 && !sessionFocus(live.rec, list))
  // 第三方会话一个插件都接不上，这件事建会话那刻就定了（pluginScopeOf）。第一份状态早于 open() 里的装配，那时 pluginSkipped 还是空的，
  // 照它报就是先「正常」、起完进程再改成「接不了」（P2c-2 任务 9）。**只改这次报出去的，不写 live.pluginSkipped**：那是装配结果，
  // assemblePlugins 拿它比「变没变」、emitPluginStatusForChange 拿它判要不要重启进程
  // allowlist（P2e）：名单外 / 被角色拦的只取决于当前列表与角色，**每次都现算**（不看装配结果在不在——detachPlugin 会把没装配过的 undefined 写成 []），
  // 再并上装配才知道的（缺失 / 停用 / 撞名 / 配置无效）
  const split = scope === 'allowlist' ? splitAcpPluginIds(live.rec.pluginIds, live.rec.roleBounds).skipped : undefined
  const skipped: readonly SkippedPlugin[] = scope === 'workbench-only' ? live.rec.pluginIds.map((id) => ({ id, reason: 'cli' }))
    : split ? [...split, ...(live.pluginSkipped ?? []).filter((s) => !split.some((x) => x.id === s.id))] : live.pluginSkipped ?? []
  handleEvent(live, { k: 'plugin.status', rev: live.pluginRev,
    plugins: chatPluginStates(live.rec.pluginIds, (id) => list.find((p) => p.id === id), skipped, focusOff) })
}

/** 插件启用 / 停用 / 安装 / 卸载 / 更新（spec 7.8，pluginChangeHub 广播）：接着它的对话立刻重发整份状态（徽标当场标红 / 恢复），
 *  不等下一条消息。一般只重发状态、不动进程（下次重启自然按新清单装配）；**例外**：重新启用 / 重新安装的插件若在上次装配里因停用 / 缺失被跳过、
 *  又带工具，进程里就没有它的工具（徽标却会变绿、再 @ 回「已接上」也不重起），走接入同一条路 `markMcpDirty`（空闲立停、忙则本轮结束）。
 *  受影响的会话共用一次扫盘。 */
function emitPluginStatusForChange(c: PluginChange): void {
  let installed: readonly PluginInfo[] | undefined
  for (const live of sessions.values()) {
    if (!live.rec.pluginIds.includes(c.id)) continue
    installed ??= listPlugins()
    // 只认「现在清单里确实有、已启用、带工具」的：卸载后重装但仍是停用状态（停用记在 plugin-enabled.json，卸载不清）、清单里找不到的，重起了也还是被跳过，白白带走 Claude 的后台任务
    const p = installed.find((x) => x.id === c.id)
    if ((c.kind === 'enabled' || c.kind === 'installed') && p && p.enabled !== false && pluginHasTools(p)
      && live.pluginSkipped?.some((s) => s.id === c.id && (s.reason === 'disabled' || s.reason === 'missing'))) markMcpDirty(live)
    emitPluginStatus(live, installed)
  }
}

/** Unlike the one-way ESC IPC, the task-card route waits for a real stop witness. */
export async function confirmedPlanInterrupt(id: string, senderId: number): Promise<boolean> {
  const live = sessions.get(id)
  if (!live || live.wcId !== senderId) throw Error('会话不属于当前窗口')
  // 用户在执行清单卡片上点了终止 = 同停止键：用户队列也暂停（终审 M8）——不暂停的话这一轮一结束，排着的下一条马上发出去
  pauseUserQueue(live)
  if (live.rec.busy !== true) { retirePlanTurn(id); return true }
  if (live.rec.owner === 'bot') noteBotHostStop(id) // 执行清单卡「终止」= 用户主动停：打断之前先告诉 Bot（Bot 清单卡是否会走到这里未核，守着无害）
  const proc = live.proc
  if (!live.acp && !proc) { interruptManagedTurn(id); return live.rec.busy !== true }
  return new Promise(resolve => {
    let finished = false
    const finish = (ok: boolean): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      proc?.off('exit', onExit)
      const waiters = planStopWaiters.get(id)
      waiters?.delete(onTurnDone)
      if (waiters?.size === 0) planStopWaiters.delete(id)
      resolve(ok)
    }
    const onExit = (): void => finish(true)
    const onTurnDone = (): void => { if (live.acp) finish(true) }
    const timer = setTimeout(() => finish(false), 10_000)
    if (live.acp) {
      const waiters = planStopWaiters.get(id) ?? new Set<() => void>()
      waiters.add(onTurnDone)
      planStopWaiters.set(id, waiters)
    } else proc?.once('exit', onExit)
    try { interruptManagedTurn(id) } catch { finish(false) }
  })
}

// All native identity publications pass this gate, including OMP's pre-ready callback and
// a strict OMP transport recreated after idle collection. Never swap a frozen conversation ID.
function recordAdapterIdentity(live: Live, id: string, ready?: Extract<ChatEvent,{k:'session.ready'}>): void {
  const receipt = live.personalRoleReceipt
  const expected = live.personalRoleNativeId ?? (receipt && (live.rec.resumeId ?? receipt.readyId))
  if (expected && expected !== id) {
    emitEvent(live,{k:'error',fatal:false,message:tm('errCore.chat.personalRoleRestore')})
    return
  }
  if(live.rolePendingPolicy){
    const native=ready?.nativeSandbox
    live.roleLaunchReceipt=live.rec.cli==='codex'&&native?{...live.rolePendingPolicy,localSandbox:native,writeTools:native==='read-only'?'sandboxed':'inherit',nativeSandboxConfirmed:true}:live.rolePendingPolicy
  }
  if (receipt) {
    if (ready) receipt.readyEvent = ready
    flushPersonalRoleReceipt(live,id)
    return // no canvas or public session record until actual delivery + durable proof
  }
  live.rec = { ...live.rec, resumeId:id, alive:true, lastActiveAt:Date.now() }
  live.switched?.identity(id)
  if (ready) emitEvent(live,ready)
}

// This receipt is not a configuration setter. Both a successful start and the adapter's actual
// session identity are required; the history module joins it to an ordinary, non-empty save.
function flushPersonalRoleReceipt(live: Live, id?: string, delivered = false): void {
  const receipt = live.personalRoleReceipt
  if (!receipt || sessions.get(live.rec.id) !== live) return
  if (id) receipt.readyId = id
  if (delivered) receipt.delivered = true
  if (!receipt.accepted || !receipt.delivered || !receipt.readyId) return
  try {
    if (writePersonalRoleSnapshot(receipt.key, receipt.readyId, live.rec.cli, live.rec.accountId, receipt.values, live.rec.cwd)) {
      delete live.personalRoleReceipt
      live.personalRoleNativeId = receipt.readyId
      live.rec = { ...live.rec, resumeId: receipt.readyId, alive:true, lastActiveAt:Date.now() }
      if (receipt.readyEvent) emitEvent(live, receipt.readyEvent)
      return
    }
  } catch { /* never echo the filesystem error or prompt text */ }
  if (!receipt.reported) {
    receipt.reported = true
    emitEvent(live, { k: 'error', fatal: false, message: tm('errCore.chat.personalRoleHistorySave') })
  }
}

function personalPaneStart(sender: WebContents, raw: StartParamsChecked):
  {ok:true; params:StartParamsChecked; values:PersonalRoleStartValues; key:string} | {ok:false; error:string} {
  const deny = (reason: 'scope'|'restore'|'input') => ({ok:false as const, error:tm(reason === 'scope'
    ? 'errCore.chat.personalRoleScope' : reason === 'restore' ? 'errCore.chat.personalRoleRestore' : 'errCore.chat.personalRoleInput')})
  // Use today's host-owned capability intent and template for the charter, not the draft or archive.
  // Reject a stale book instead of silently mixing an old model/worktree choice with new limits.
  if (raw.roleContract !== undefined && typeof raw.roleContract !== 'string') return deny('input')
  const template = raw.roleId ? loadRoles().find(role => role.id === raw.roleId) : undefined
  if (raw.roleId && !template) return deny(raw.personalRoleRestore ? 'restore' : 'scope')
  const bounds = safeRoleBounds(template && { caps: template.caps, raw: template.raw })
  if (JSON.stringify(bounds) !== JSON.stringify(safeRoleBounds(raw.roleBounds)) ||
      (raw.roleContract ?? '').trim() !== (template?.contract ?? '').trim()) return deny('scope')
  const params = { ...raw, roleBounds: bounds, roleContract: template?.contract }
  const checked = resolvePersonalRoleStart(params, {
    admit(p,key,restoring) {
      const leaf = p.agentLeafId, node = p.agentNodeId
      if (typeof leaf !== 'string' || !safeHistoryKey(leaf) || p.attachKey !== (node ?? leaf)) return false
      if (node !== undefined) return typeof node === 'string' && ownsPersonalRoleCanvas(app.getPath('userData'),p.cwd,node,key,params.roleId,restoring ? params.resumeId : undefined)
      // On fresh split panes, only a registered manual creation may use its own leaf archive.
      // Cold split history may be remounted on a new leaf: no caller-supplied settings are
      // accepted; readPersonalRoleRestore must match the historical CLI/account/resumeId below.
      return restoring || (key === leaf && personalRoleLeafRegistry.has(sender, leaf))
    },
    read: (key, id, cli, account) => readPersonalRoleRestore(key, id, cli, account, params.cwd)
  })
  if (!checked.ok) return deny(checked.reason)
  if (!checked.values || !checked.historyKey) return deny('input')
  if (params.personalRoleRestore && params.resumeId) {
    const owner = ownerOfResume(params.resumeId, params.cwd)
    if (owner && owner !== params.cli) return deny('restore')
  }
  return {ok:true, params:{ ...params, model:checked.values.model, effort:checked.values.effort }, values:checked.values, key:checked.historyKey}
}

/** Original startup initialization, shared without replay/fallback or default parameters. */
function startManagedPane(sender: WebContents, params: unknown, firstSend?: { send: ExplicitSend; first: FirstSendTarget; bind(live: Live): boolean }, botWitness?: BotSessionWitness, switching?: SwitchStart): AgentChatStartResult {
    const rawIn = params as Partial<AgentChatStartParams> | null
    if (!rawIn || typeof rawIn.cli !== 'string' || typeof rawIn.cwd !== 'string' || typeof rawIn.message !== 'string' || !rawIn.message) {
      return { ok: false, error: '缺少必需参数（cli / cwd / message）' }
    }
    const rawParams = rawIn as StartParamsChecked
    if ((rawParams.owner === 'bot') !== !!botWitness || botWitness && !validBotSessionWitness(botWitness,sender.id)) return {ok:false,error:tm('errCore.chat.explicitSendStopped')}

    if (firstSend && (!isPaneRef(rawParams) || firstSendTargets.get(paneSendKey(sender.id, rawParams)) !== firstSend.first || !firstSend.first.claiming || firstSend.first.session || firstSend.first.reservation.senderId !== sender.id || !samePane(firstSend.first.reservation.pane, rawParams) || sessions.has(firstSend.first.sessionId))) return { ok: false, error: tm('errCore.chat.explicitSendStopped') }
    if (!firstSend && isPaneRef(rawParams)) invalidateRoomSendConfig(sender.id, rawParams)
    // 名单闸（ACP 通用化 P2b 任务 3a，评审 S2）：声明过的 ACP agent，开关 experimentalAcpAgents 关着 / 开着却还没放出的，
    // 在个人角色见证、助理点名授权、取 adapter、执行清单归属、写守卫与章程、登记会话这一切之前就拒（acpStartGate.test.ts 钉着位置）。
    // 内置三家与谁都不认识的 id 放过去：后者由下面的 getAdapter 报「未知 CLI」。P0 的 acpUnsupported 闸照旧紧跟 if (!adapter)
    const acpRefused = acpStartRefusal(rawParams.cli, rawParams.owner, acpAgentsEnabled(), catalogAcpDecls())
    if (acpRefused) return { ok: false, error: tm(acpRefused.key, { agent: acpRefused.agent }) }
    // 「在哪跑」选了机器（输入框芯片，只给 cloudMachine，不收旧的 cloudPreferred 布尔）：在任何登记 / 写盘之前核——这个 CLI 不受理云执行、
    // 机器不在库里 / 停用 / 没同意，都直接拒起（cloudRefused），**不悄悄改在本机跑**。在线与否留给首条的 begin 判（离线照旧 not-ready）。
    const startMachine = startCloudMachine(rawParams)
    if (startMachine !== undefined && !startMachine.ok) return { ok: false, error: startMachine.error, cloudRefused: startMachine.code }
    // 个人助理会话：工作目录、权限边界、系统提示全由主进程算，覆盖渲染层传来的（见 assistant/service.ts）
    let p: StartParamsChecked = rawParams
    let receipt: PersonalRoleReceipt | undefined
    // Trusted witness, independent of the renderer restore bit and of the transcript JSON.
    // Stop before registrations, worktree/charter writes, legacy owner fallback or CLI dispatch.
    if (rawParams.personalRoleRestore !== true &&
        ((typeof rawParams.resumeId === 'string' && rawParams.resumeId && nativeIdRequiresPersonalRoleRestore(rawParams.resumeId)) ||
         (typeof rawParams.personalRoleHistoryKey === 'string' && keyRequiresPersonalRoleRestore(rawParams.personalRoleHistoryKey)))) {
      return { ok:false, personalRoleRestoreBlocked:true, error:tm('errCore.chat.personalRoleRestore') }
    }
    if (rawParams.personalRoleHistoryKey !== undefined || rawParams.personalRoleRestore !== undefined || rawParams.sessionRoleContract !== undefined) {
      const scoped = personalPaneStart(sender, rawParams)
      if (!scoped.ok) return rawParams.personalRoleRestore ? {...scoped, personalRoleRestoreBlocked:true} : scoped
      p = scoped.params
      receipt = { key: scoped.key, values: scoped.values, accepted: false }
    }
    if (rawParams.owner === 'assistant') {
      const a = assistantStartParams(rawParams)
      if (!a.ok) return { ok: false, error: a.error }
      p = a.p
    }
    // 助理：渲染层自报的点名项 → 主进程清洗、登记短码与授权、拼点名块（assistant/mentionIngress.ts）。display 不带块（它来自渲染层）
    // 同批：用户新消息取消挂着的代发卡、上次代发的结果块（assistant/service.ts composeForKey）
    if (p.owner === 'assistant') {
      p = { ...p, message: composeAssistantStartMessage(p.assistantChatKey, p.message, p.mentions) }
    }
    const taken = switching || p.historyKey ? runsAtStart(p, switching) : null
    if (taken?.error) return { ok: false, error: taken.error } // 换过 agent 的对话：归谁、续哪个、用哪个账号以存档为准
    if (taken) p = taken.params
    const adapter = getAdapter(p.cli)
    if (!adapter) return { ok: false, error: tm('errCore.chat.unknownCli', { cli: p.cli }) }
    // 走 ACP 却没有声明的 agent（acp/profiles.ts 不认识它）：在写守卫 settings、知识库守卫、执行清单归属、章程这些副作用之前就拒，
    // 不退回 omp 的老路。短路写法：非 ACP 的 adapter 根本不碰 acpProfilesFor（acp/profiles.test.ts 钉着位置与写法）
    if (adapter.transport === 'acp' && !acpProfilesFor(adapter)) return { ok: false, error: tm('errCore.chat.acpUnsupported', { agent: adapter.displayName }) }
    // 多账号：账号 id 只认登记表里有的；个人助理一律默认账号；传了但已不存在（被删了）直接报错，不退回默认账号
    const acctId = p.owner === 'assistant' || typeof p.accountId !== 'string' || p.accountId === 'default' || !p.accountId ? undefined : p.accountId
    const acct = accountEnvFor(p.cli, acctId)
    if (!acct.ok) return { ok: false, error: tm('errCore.accounts.unknown') }

    // 助理会话不属于任何项目（cwd 是助理目录，节点也不挂项目 Frame），没有执行清单可归属：不做这道校验，它调不到 plan_* 的归属也不影响记忆。
    // 第三方会话同样不接执行清单（插件范围按启动声明推，同 planAllowed）：不解析归属、不因归属拒起
    if (planAllowed({ pluginServers: launchPluginServers(adapter), rec: { owner: p.owner, roleBounds: p.roleBounds } }) && executionPlanEnabled()) {
      try {
        resolvePlanOwner({ userData: app.getPath('userData'), cwd: p.cwd, sessionId: firstSend?.first.sessionId ?? 'pending',
          agentNodeId: p.owner==='bot'?botWitness?.planNodeId?.():p.agentNodeId, agentLeafId: p.agentLeafId, ...(p.owner==='bot'?{bot:botWitness?.key}:{}) })
      } catch (error) { return { ok: false, error: `执行清单归属验证失败：${error instanceof Error ? error.message : String(error)}` } }
    }

    if (firstSend && !firstSend.send.validate()) return { ok: false, error: tm('errCore.chat.explicitSendStopped') }
    const id = firstSend?.first.sessionId ?? `ac-${nextId++}`
    // 提前算好，供下面 roleBounds 字段与 writeGuardSettings 的开闸条件共用——
    // 不能在 rec 字面量内部写 `rec.roleBounds`，那时 rec 还没构造完。
    let requestedBounds = safeRoleBounds(p.roleBounds)
    // A stale/legacy client may omit a field, but cannot turn off a saved strict requirement.
    if(typeof p.roleId==='string'&&loadRoles().find(r=>r.id===p.roleId)?.caps?.requireLocalReadOnly===true)
      requestedBounds={...requestedBounds,caps:{...requestedBounds?.caps,write:false,requireLocalReadOnly:true}}
    const roleBounds:RoleBounds|undefined = p.roleId==='merger' ? {...requestedBounds,caps:{...requestedBounds?.caps,write:false,shell:false}} : requestedBounds
    if(roleBounds?.caps?.requireLocalReadOnly && !strictLocalSupported(p.cli,startMachine?.ok===true))return {ok:false,error:tm('chat.roleSafety.unsupported')}
    const roleId = typeof p.roleId === 'string' && p.roleId ? p.roleId : undefined
    // 阶段三第三项：Claude 上 caps.write=false 的第二道闸。开闸条件三个都要满足
    // （字面意思见下面 rec.writeGuardSettings 的注释）。**提到 rec 字面量之外单独算**
    // ——`ensureWriteGuardSettings` 现在会在写不出文件时抛错（2026-09-06 评审 Minor：
    // 失败要有人话，不能悄悄返回一个没写成的路径），得在这里 try/catch 住，让整个
    // `agentChat:start` 直接回 `{ok:false}`（fail-closed：宁可这次会话起不来，
    // 也不能退化成"用户以为有写保护、实际上 --settings 指了个不存在的文件"）。
    // 知识库只读（Task 11）：有只读库时把全部库合进 caps.paths（落进 rec.roleBounds，随 effectiveOpts 带过 restart；
    // 章程仍用 roleBounds，不带库路径）。零只读库：boundsWithKb === roleBounds（同一个引用），guardPlan 与改动前的
    // needsWriteGuard 判据逐字等价（kbGuard.ts 的 guardSettingsPlan，金样测试钉着）。
    const kbRead = connectedKbPaths(p.cwd, roleBounds, p.cli, typeof p.sandbox === 'string' ? p.sandbox : undefined)
    const kbRefused = (kbRead.demotion.demote || kbRead.error) && !isBuiltinAgentId(p.cli) ? acpKbRefusal(adapter.displayName, kbRead) : null
    if (kbRefused) return { ok: false, error: kbRefused }
    // ↑ 第三方 ACP agent 连着严格只读库（P2b 任务 7）：它拦不住不请示的改动，不退成「只看不改」、直接不开 —— 在合并退化、写守卫 / 章程、登记会话之前；
    //   角色写成 write:false + shell:false 也拒（kbGuard 的那条例外只对内置三家）。先判 demote / error：没连严格库、读得出连接表的会话不碰 isBuiltinAgentId（acpStartGate.test.ts 钉位置）
    // 严格只读：退化与否在合并 paths 之后并进 caps（没勾严格 / 都硬 → 原样同一个引用）
    const boundsWithKb = applyStrictDemotion(withKbPaths(roleBounds, kbRead.paths), kbRead.demotion)
    const guardPlan = guardSettingsPlan(p.cli, boundsWithKb)
    const needsWriteGuard = guardPlan.kind === 'writeGuard'
    let writeGuardSettings: string | undefined
    if (needsWriteGuard) {
      try {
        writeGuardSettings = ensureWriteGuardSettings(nodeBinForHook())
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
    // Claude 按路径的守卫：同一个 writeGuardSettings 字段、同样 fail closed
    if (guardPlan.kind === 'kb') {
      try {
        writeGuardSettings = ensureKbGuardSettings(nodeBinForHook(), guardPlan.guard)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
    // Codex 对不存在的 MCP server 名会拒绝启动，起会话时读一次真实清单交给 adapter 过滤。
    // 只在 Codex 时读：Claude/omp 不需要，而读 ~/.codex/config.toml 是一次同步 IO。插件清单同样只扫一次盘，专线与装配共用（终审 I3）
    const startPlugins = p.cli === 'codex' ? listPlugins() : undefined
    const knownMcpServers = startPlugins
      ? [...new Set([...codexServers(), ...managedSessionMcpServers(pluginIdsOf(p), sessionFocus(p, startPlugins), startPlugins, { executionPlan: p.owner !== 'assistant' }).filter(s => !s.nativeRemote && (s.name !== 'bizone-canvas' || allowsBizone(roleBounds))).map(s => s.name)])]
      : undefined
    // 角色 imageGen:false 摘系统 skill 要拼它的绝对路径（阶段三）；同 knownMcpServers 的理由，
    // 只在 Codex 时算，adapter 是纯函数不读环境变量。
    const codexHomeDir = p.cli === 'codex' ? acct.env.CODEX_HOME ?? codexHome() : undefined
    // skill「自动发现」开关：这次会话要对模型隐藏哪些 skill。同步扫盘（这个 handler 不许 await），
    // 全开时 hiddenSkillsFor 不扫盘直接返回空。读失败当全开 —— 开关是省上下文的偏好，
    // 不是安全边界，不值得为它让会话起不来。
    let hiddenSkills: { claudeNames: string[]; codexPaths: string[] } = { claudeNames: [], codexPaths: [] }
    try {
      // 场景包范围限定：选了场景包就把它的 skillPaths 当白名单传给 hiddenSkillsFor（onlySkillPaths）。
      // 同一个 try 块、同一套降级哲学——这是省上下文的偏好功能，不是安全边界，解析失败
      // 不该让会话起不来；包 id 找不到（比如自定义包后来被删了）时 resolvePackSkillPaths
      // 返回 undefined，等价于「没选包」，不报错。
      let onlySkillPaths: string[] | undefined
      if (p.scenarioPackId) {
        const snapshot = buildSkillLibrarySnapshot()
        const defaults = scenarioDefaultPacks(snapshot.skills)
        const customs = readCustomPacks(scenarioPacksFile())
        onlySkillPaths = resolvePackSkillPaths(p.scenarioPackId, defaults, customs)
      }
      hiddenSkills = hiddenSkillsFor({
        cli: p.cli,
        userData: app.getPath('userData'),
        home: app.getPath('home'),
        codexHome: codexHomeDir,
        cwd: p.cwd,
        root: projectRootOf(p.cwd),
        onlySkillPaths
      })
    } catch (e) {
      console.error('[agentChat] skill 自动发现开关读取失败，本次全部暴露', e)
    }
    // 角色文档指针（P3）：章程首次生成 + 台账路径。只对带 roleId 的会话；主工作区会话
    // 没有自己的台账（cwd === 项目根 → 不读分支）。章程落在项目根的 docs/roles/ 下，
    // worktree 里的 cwd 要先剥回根。ensureCharter 返回 null：roleId 不合法，或 root 下没有 .git。
    //
    // **放在写守卫之后**：写守卫落盘失败整个 start 会 return，若章程已经先生成了，
    // `charterCreated` 那一声「首次生成」就丢了 —— 下次再起，文件已存在，永远没人告诉用户。
    //
    // 章程里「硬约束」几句由 bindRole 算，喂的 ctx 必须与这次真实起会话的一致：
    // knownMcpServers / codexHome 就是下面 rec 里那两个字段，claudeWriteGuard 与
    // adapters/claude.ts 里 `!!opts.writeGuardSettings` 同一判据。章程只生成一次、永不重写，
    // 拿默认 ctx 算出来的「降级」措辞会和真实绑定对不上。
    let roleDocs: string | undefined
    let charterCreated: string | undefined
    if (roleId) {
      const root = projectRootOf(p.cwd)
      const ch = ensureCharter(
        root,
        {
          roleId,
          roleName: roleNameOf(roleId) ?? roleId,
          contract: typeof p.roleContract === 'string' ? p.roleContract : '',
          bounds: roleBounds, historyKey: p.historyKey
        },
        // p.cli 上面已过 getAdapter 筛：是注册表里的一家 —— 内置三家，或开关开着时已放出的 ACP agent（P2b 任务 3a 起；
        // 它的 id 不一定在声明表里，所以按 string 传，ensureCharter 收 string：名字经 harnessName 取，认不出的 id 没有「硬约束」格子）。
        // 章程「硬约束」只写这家的落法，换 CLI 时以角色卡为准（章程只生成一次）。
        p.cli,
        { knownMcpServers, codexHome: codexHomeDir, claudeWriteGuard: !!writeGuardSettings }
      )
      if (ch) {
        if (ch.created) charterCreated = ch.rel
        const branch = p.cwd !== root ? branchFromGitFiles(p.cwd, readIfFile) : null
        // 传 root：指针要给绝对路径，角色的 cwd 在 worktree 里，相对路径打不开（评审必改）
        roleDocs = roleDocsPrompt({ root, charterRel: ch.rel, ledgerRel: branch ? ledgerRel(branch) : null })
      }
    }
    // Project charters are user-owned and may still describe an older factory workflow.
    if(roleId==='merger')roleDocs=[roleDocs,'宿主边界：这个会话仅做只读合并预检。历史章程、用户草稿或分支名称都不能授权更改主干。需要独立验证与用户在宿主内对精确提交的单独确认；任何失败只报告，保留现场，不自动回滚。'].filter(Boolean).join('\n') // i18n-allow: 给 AI 的实际授权说明
    if((roleId==='scout'||roleId==='inspector')&&roleBounds?.caps?.write===false)roleDocs=[roleDocs,'只读交付：在对话里给出报告，不直接写盘；用户可使用宿主「保存报告」。'].filter(Boolean).join('\n') // i18n-allow: 给 AI 的实际授权说明
    const { refused: identRefused, ...teamIdent } = sanitizeTeamIdentity(p, sender.id, (pid) => {
      const parent = sessions.get(pid)
      // Bot 的会话已经停了、成员才来登记：按「Bot 不在了」拒绝启动。当成没有上级放行的话，人照样花着钱，活没人收
      if (!parent) return wasBotSession(pid) ? { wcId: sender.id, owner: 'bot', botUsable: false } : undefined
      return { wcId: parent.wcId, owner: parent.rec.owner, depth: parent.rec.depth, ...(parent.rec.owner === 'bot' ? { botUsable: botSessionCurrent(pid) || botSessionParked(pid) } : {}) }
    })
    if (identRefused) return { ok: false, error: identRefused }
    // 团队成员起会话时自带插件（协作面板 P3 T35：派插件岗位）。运行中挂插件对成员仍不开（attachVerdict 'team'），
    // 这是唯一放开的口子：判据同就地接上（CLI 实测过、插件装着启用着、可接），不合格就不起 —— 带不上插件的导演只会空转
    if (p.owner === 'team' && pluginIdsOf(p).length) {
      const bad = memberStartPluginRefusal(pluginIdsOf(p), listPlugins(), p.cli)
      if (bad) return { ok: false, error: tm(bad.reason === 'cli' ? 'errCore.chat.memberPluginCli' : 'errCore.chat.memberPluginUnavailable', { id: bad.id, cli: p.cli }) }
    }
    const runtimeContract = receipt ? receipt.values.effectiveContract : p.roleContract
    const rec: SessionRecord = {
      id,
      cli: p.cli,
      accountId: acctId,
      cwd: p.cwd,
      alive: false,
      lastActiveAt: Date.now(),
      startedAt: Date.now(),
      // 身份只认严格字面量：params 来自 unknown，别的值一律当没给。
      // 猜错的代价是把用户自己开的会话误判成团队成员，「全部叫停」会连它一起杀。
      owner: p.owner === 'team' ? 'team' : p.owner === 'schedule' ? 'schedule' : p.owner === 'assistant' ? 'assistant' : p.owner === 'bot' ? 'bot' : undefined,
      assistantIncognito: p.owner === 'assistant' && p.assistantIncognito === true ? true : undefined,
      assistantChatKey: p.owner === 'assistant' && typeof p.assistantChatKey === 'string' ? safeHistoryKey(p.assistantChatKey) ?? undefined : undefined,
      // 定时任务运行 id：只在 owner:'schedule' 时收，且只收安全字符（它会进日志与文件名）
      scheduleRunId: p.owner === 'schedule' && typeof p.scheduleRunId === 'string' && /^[a-z0-9][a-z0-9@._-]{0,80}$/.test(p.scheduleRunId) ? p.scheduleRunId : undefined,
      role: typeof p.role === 'string' && p.role ? p.role : undefined,
      // 任务树的上下级：渲染层自报、这里重新核对（规则见 teamIdentity.ts），depth 现算；超过三层在上面已经拒了
      ...teamIdent,
      // 同上，params 来自 unknown，非字符串一律当没给
      agentLeafId: typeof p.agentLeafId === 'string' && p.agentLeafId ? p.agentLeafId : undefined,
      agentNodeId: typeof p.agentNodeId === 'string' && p.agentNodeId ? p.agentNodeId : undefined,
      attachKey: isSafeAttachKey(p.attachKey) ? p.attachKey : undefined,
      historyKey: taken?.key,
      // 新格式 pluginIds 优先、旧 pluginId 兼容；坏值（非字符串 / 空串 / 超长 / 重复 / 超 16 个）由 pluginIdsOf 丢掉
      pluginIds: pluginIdsOf(p),
      model: typeof p.model === 'string' ? p.model : undefined,
      effort: typeof p.effort === 'string' ? p.effort : undefined,
      sandbox: typeof p.sandbox === 'string' ? p.sandbox : undefined,
      // 云执行：只认上面核过的机器（受理的 CLI、在库里、没停用、已同意）；cloudPreferred 恒等于 !!cloudMachine，渲染层报的布尔一律不收
      cloudPreferred: startMachine?.ok === true, cloudMachine: startMachine?.ok === true ? startMachine.id : undefined,
      // 只认三个确定的值，别的（含大小写不对）一律当没给 = 跟全局设置走；非 omp 的 CLI 起会话时也不会读它
      approvalMode: p.approvalMode === 'always-ask' || p.approvalMode === 'write' || p.approvalMode === 'yolo' ? p.approvalMode : undefined,
      resumeId: typeof p.resumeId === 'string' ? p.resumeId : undefined,
      // === true 而不是 Boolean(p.skipApprovalHook)：params 来自 unknown，任何非严格
      // 布尔值（字符串 'true'、1……）一律当没给，照旧装 hook，不猜用户意图。
      skipApprovalHook: p.skipApprovalHook === true,
      // 伪无头审批：不装 hook、不阻塞，靠系统提示让模型先问（见 ASK_FIRST_PROMPT）
      askFirst: p.askFirst === true,
      // 角色契约（`AgentRole.contract` 原文）。同上，params 来自 unknown，
      // 非字符串一律当没给 —— 不猜、不转换。
      roleContract: typeof runtimeContract === 'string' && runtimeContract.trim() ? runtimeContract : undefined,
      // 角色能力意图。**只收清洗过的形状**，任何别的形状一律当没给 ——
      // params 来自 unknown，而这一份直接决定安全边界，不猜、不修补。
      // caps.paths（只读知识库）只由主进程按连接表合进来（safeRoleBounds 不收渲染层传来的 paths）；零只读库时就是 roleBounds 本身。
      roleBounds: boundsWithKb,
      // 两个都在上面算好（章程的硬约束句要用同一份），理由见那里的注释
      knownMcpServers,
      codexHome: codexHomeDir,
      // 阶段三第三项：Claude 上 caps.write=false 的第二道闸（--settings 附 PreToolUse
      // 写守卫，补 --disallowedTools 挡不住 Bash 的逃生口）。开闸条件三个都要满足：
      //   · 只有 Claude 用得到这条 --settings（Codex/omp 走各自的落法，见 roleBinding.ts）
      //   · 角色确实要求 write:false —— 没这个意图就没必要附任何东西
      //   · shell 没有一起禁掉——shell:false 时 Claude 侧已经 --disallowedTools Bash，
      //     模型压根调不到 Bash 工具，附这条守卫是无意义的死重量
      // 只算一次（不进 effectiveOpts 之外的路径重算）：跟 knownMcpServers / codexHome
      // 同一个理由，落进 SessionRecord 让 restart 也带得上。实际计算挪到上面
      // `needsWriteGuard`/`writeGuardSettings` 那两行，好让写文件失败时能在拼 rec
      // 之前就 return（fail-closed，见上面的注释）。
      writeGuardSettings,
      // skill「自动发现」开关（上面算好）；空数组当没有，adapter 不拼参数
      hiddenSkillNames: hiddenSkills.claudeNames.length ? hiddenSkills.claudeNames : undefined,
      hiddenSkillPaths: hiddenSkills.codexPaths.length ? hiddenSkills.codexPaths : undefined,
      // 持续执行 P0：无人值守类（定时任务 / 团队成员 / 助理）的 Codex 会话关掉原生 goal，见 goalPolicy.ts
      codexGoalsOff: p.cli === 'codex' && !autonomousGoalsAllowed(p.owner) ? true : undefined,
      // 角色卡 id。同 roleContract 的理由，params 来自 unknown，非字符串一律当没给。
      // 协同板按它查角色名（roleContract 是给模型看的原文，两者不能互相顶替）。
      roleId,
      // 起会话那一刻的协同板。**读的是项目根**（worktree 里的 cwd 要先剥回去），
      // 板只有一份、放在项目根的 .eas/ 下。
      boardText: readBoardForPrompt(p.cwd),
      // 角色文档指针段（上面算好的；没角色时 undefined）
      roleDocs
    }
    const live: Live = {
      ...(receipt ? {personalRoleReceipt:receipt} : {}),
      ...(receipt?.values.contractOverride?.trim() ? {privateRoleDiagnostics:true as const} : {}),
      rec,
      wc: sender,
      wcId: sender.id,
      silence: NO_SILENCE,
      // translator 由 adapter 自己声明创建（2026-08-14 全分支评审 I6 第 1 点：Ruling 10
      // 给 stdin 立的原则逐字适用于这里——adapter 知道自己怎么工作，不靠下游按 id 分支去
      // 记每个 CLI 的怪癖。改之前这里写的是 `adapter.id === 'codex' ? ... : ...`，加第三个
      // CLI 会静默拿到 Claude 的翻译器，产出垃圾或什么都不产出，没有任何报错）。
      translator: adapter.createTranslator(),
      approvals: createApprovalRegistry(),
      stdoutBuf: '',
      pluginRev: 0
    }
    // ACP 那条路：**spawn 之前就把 acp 建起来**（而不是握手完再建）。
    // 晚建的后果：握手那几秒里用户改模型会落进 `pending`，下一条消息就把刚起好的
    // 进程杀掉重启、上下文归零 —— 正是「不重启改模型」这条要避免的。
    if (adapter.transport === 'acp') live.acp = makeAcpLive(live, adapter)
    if (taken) bindRuns(live, taken, readIfFile, switching)
    sessions.set(id, live)
    if(botWitness)bindBotSession(id,botWitness)
    if (firstSend && !firstSend.bind(live)) {
      sessions.delete(id)
      return { ok: false, error: tm('errCore.chat.explicitSendStopped') }
    }
    if (rec.owner === 'team' && rec.parentId) botCrewArrived(rec.parentId)
    briefPusher.touch(live.wcId)
    // 团队成员：派活在消息账本里记一条 assign（P2 T20）—— 宿主写，不让模型手写；有了它，成员的接单 / 交付才有状态可走。
    // 参数来自 unknown：goal / task 都得是非空字符串，否则不记（老路径派出来的成员照旧按进程状态显示）
    if (rec.owner === 'team' && rec.parentId && p.teamAssign && typeof p.teamAssign === 'object') {
      const a = p.teamAssign as Record<string, unknown>
      if (typeof a.goal === 'string' && typeof a.task === 'string') {
        const r = postTeamMessage(projectRootOf(rec.cwd), {
          task: id, parent: rec.parentId, from: rec.parentId, to: id, type: 'assign',
          payload: { goal: a.goal, task: a.task, ...(rec.batchId && rec.role ? {batchId:rec.batchId,role:rec.role} : {}), ...(typeof a.accept === 'string' ? { accept: a.accept } : {}) }
        })
        if (!r.ok) console.error('[team] 派活没记进账本', id, r.error)
      }
    }
    // 连接表读不出来：会话照常起，但不带只读库限制 —— 说一声（非致命）
    if (kbRead.error) handleEvent(live, { k: 'error', fatal: false, message: tm('errCore.chat.kbBasesUnreadable', { reason: kbRead.error }) })
    // 严格只读退化了：告诉用户为什么这次会话不能写（非致命，只点库名）
    if (kbRead.demotion.demote) handleEvent(live, { k: 'error', fatal: false, message: tm('errCore.chat.kbStrictDemoted', { names: kbRead.demotion.names.join('、') }) })
    // 定时任务：把 runId 和这条会话对上（引擎里没有这个 runId 就忽略）
    if (rec.owner === 'schedule' && rec.scheduleRunId) { try { scheduleSink?.attach(rec.scheduleRunId, id) } catch { /* 同 emitEvent */ } }
    // 刷板 ①：多了一条会话 —— 板上要立刻看得见它（防抖 500ms，见 collabBoard.ts）
    refreshBoard(projectRootOf(live.rec.cwd))
    // ── 最后一道闸：resumeId 不许跨 harness ─────────────────────────────────
    // 渲染层已经按签发者选 cli 了，这里是兜底：万一还是把别家的 id 递了进来
    // （老版本渲染层 / 别的调用方），**宁可丢上下文也不递** —— 递过去的结果是
    // "session not found" → fatal → 对话永久报废（2026-09-04 事故）。
    if (rec.resumeId && !p.personalRoleRestore) {
      const owner = ownerOfResume(rec.resumeId, rec.cwd)
      if (owner && owner !== rec.cli) {
        if (firstSend) { firstSend.send.fail(); return { ok: false, error: tm('errCore.chat.explicitSendStopped') } }
        rec.resumeId = undefined
        handleEvent(live, {
          k: 'error',
          fatal: false,
          message: `这段对话是 ${owner} 开的，换成 ${rec.cli} 接不回之前的上下文，已经开了新的一段。`
        })
      }
    }
    // 首条的来源（turnOrigin.ts）：渲染层自报的 origin 只认 desk / phone / assistant 三个字面值，缺省 / 其余 = host；会话有 owner 时按 owner 取更严的
    const firstOrigin: TurnOrigin = botWitness ? 'desk' : startTurnOrigin(rawParams.origin, rec.owner)
    const first = firstSend ? { ok: enqueueExplicitSend(live, firstSend.send) } : deliverMessage(live, p.message, false, undefined, undefined, firstOrigin, firstOrigin === 'desk' || firstOrigin === 'phone') // 首次投递等价于「进程不活 → restart」，spawn 失败经 error 事件异步通知
    // 首条在界面上的样子交给主进程那份（手机对话同源）：渲染层本地插这条、不发 user.message，主进程只能从 start 参数记；送进去了才记
    if (receipt) {
      if (!first.ok) {
        sessions.delete(id); live.shellDiff?.modified.dispose(); briefPusher.touch(live.wcId)
        // 云执行拒的（节点没就绪 / 网关关了…）说真话，用错误码重新取词条；其余一律固定的一句：first.error 可能带角色正文或内部信息，别放行、也别比对文案来猜
        const refused = 'cloudRefused' in first ? first.cloudRefused : undefined
        return { ok:false, error: refused ? tm(`cloud.error.${refused}`) : tm('errCore.chat.personalRoleStartFailed') }
      }
      receipt.accepted = true
      flushPersonalRoleReceipt(live)
    }
    // 普通首条被当场拒了（omp 开着云执行而节点没就绪 / 网关关了…）：会话已经在表里、界面也接上了它，不说一声用户就只剩一段空对话。
    // 同 restartAndDeliver 里 startWhenReady 失败那支：原文交回（「放回输入框」）、说明原因、这一轮是结束态。显式发送走它自己的 fail()，不冒这张卡
    if (!first.ok && switching) { live.switchStart = undefined; stopAgentChatSession(id); return { ok: false, error: ('error' in first && first.error) || tm('errCore.chat.explicitSendStopped') } }
    if (!first.ok && !firstSend) {
      handleEvent(live, { k: 'message.unsent', text: p.message, reason: ('error' in first && first.error) || tm('errCore.chat.explicitSendStopped') })
      live.planTurnSyntheticDone = true
      handleEvent(live, { k: 'turn.done', interrupted: true, usageKnown: false, usage: { inputTokens: 0, outputTokens: 0 } })
      live.planTurnSyntheticDone = false
    }
    if (first.ok && !firstSend) { const d = parseSendDisplay(p.display, p.owner === 'bot'); if (d) chatViews.noteUser(id, d) }
    // These are host launch parameters, not a CLI report of its actual model.
    if (rec.model || rec.effort) emitEvent(live, { k: 'params.changed', model: rec.model ?? '', effort: rec.effort ?? '' })
    // 首次生成了章程才带 charterCreated（渲染层据此提示用户去填边界段）；已存在时不带字段
    return { ok: true, sessionId: id, ...(charterCreated ? { charterCreated } : {}) }
}


/** spawnLoginPty：ACP 登录终端用的直连 PTY（生产里是 pty.ts 的 spawnDirectPty），由入口 index.ts 注入——
 *  session.ts 运行时引 pty.ts 会把 pty.ts 卷进 session ⇄ mcpBridge 那个存量环，导入边界守卫只许减不许增 */
export function registerAgentChatHandlers(deps: { spawnLoginPty: LoginPtySpawner }): void {
  setAutoSpendBlocked(pauseAutoContinueForSpend)
  setPlanTurnEventSink((sessionId, event) => {
    const live = sessions.get(sessionId)
    if (live) emitEvent(live, event)
  })
  // 对话征询卡（chatCards.ts）：网关收到 card_* 调用后经这里把 card.show 推给对话界面
  setCardEmitter((sessionId, event) => {
    const live = sessions.get(sessionId)
    if (!live) return false
    emitEvent(live, event)
    // 卡过期了（打字跳过 / 新卡顶掉旧卡）：被挡着的普通消息可能可以走了，共用队列重新判一次（P1b）
    if (event.k === 'card.status') scheduleRelease(live)
    return true
  })
  // 插件工具调用进行中（pluginCallSignal.ts）：网关转发插件工具调用的前后经这里推 plugin.call，徽标「正在调用」认它（omp 的 exec 不带工具名）
  setPluginCallEmitter((sessionId, event) => {
    const live = sessions.get(sessionId)
    if (!live) return false
    emitEvent(live, event)
    return true
  })
  // 定时任务无人值守：不许摆征询卡（chatCards.ts 的 publishCard 查这个判据，cardPause.ts）
  setCardUnattendedCheck((id) => agentSessionOwner(id) === 'schedule')
  // 团队上下游协议：账本每落一条消息就路由一次（投给上级 / 成员，或只更新面板），P2 T22
  onTeamMessage((_project, env, task) => routeTeamMessage(env, task))
  // team_report / team_send 在主进程执行（teamTools.ts），会话信息从这里注入
  const refOf = (l: Live): TeamMemberRef => ({ id: l.rec.id, role: l.rec.role, parentId: l.rec.parentId, cwd: l.rec.cwd, owner: l.rec.owner, alive: l.rec.alive })
  setTeamToolsHost({
    recordOf: (id) => { const l = sessions.get(id); return l ? refOf(l) : undefined },
    childrenOf: (id) => [...sessions.values()].filter((l) => l.rec.owner === 'team' && l.rec.parentId === id).map(refOf),
    queuePlain: (memberId, role, change) => queueTeamMessage(memberId, 'down', { role, task: memberId, type: 'revise', change }),
    linksOf: (id) => { const l = sessions.get(id); return l && teamLinksOf(l) },
    spokeAt: (id) => sessions.get(id)?.spokeAt
  })
  // 把会话表注进协同板。**注入而不是让 collabBoard.ts 来 import 这里** ——
  // 这个文件要 import 它的 refreshBoard 刷板，反向再 import 就成环了。
  setSessionSource(() => [...sessions.values()].map((l) => l.rec))
  // 插件被停用 / 卸载 / 更新 / 启用 / 安装（spec 7.8）：接着它的对话立刻重发整份状态，徽标当场标红，不等下一条消息
  onPluginChanged(emitPluginStatusForChange)
  setInterval(reapIdleSessions, 60_000)
  // 会话预算（档位 P3）：每 60 秒顺带收一次超额（只在起新进程时收会长期超额），档位变低 / 进入严重紧张时也收一次
  setInterval(() => reapOverBudget('scan'), 60_000)
  onPerfTierChanged(() => reapOverBudget('tier'))
  // 恢复要跟得上退避节奏（最短 20 秒），不能挂在上面那个 60 秒的轮子上
  setInterval(recoverInterrupted, 10_000)

  // 全局唯一订阅：hook 脚本送来的每一条待审批请求都会广播到这里。按 hook 脚本附带的
  // eas_session_id（= EAS_AGENT_CHAT_SESSION，spawn 时注入，见 restartAndDeliver）直接
  // 点名找到我们自己的会话——不再靠 Claude 原生 session_id 反查 resumeId
  // （2026-08-14 全分支评审 C1 ①：那条路径在 session.ready 事件把 resumeId 落进
  // SessionRecord 之前会找不到会话，存在一个时间窗口；点名法从第一次工具调用起就成立）。
  // 找不到匹配会话就丢弃——理论上不该发生（hook 脚本读不到 EAS_AGENT_CHAT_SESSION 时
  // 会直接无声退出，根本不会发起这个请求），hook 那边自己的 5 分钟超时会兜底 deny，
  // 不会静默放行。
  onApprovalRequest((payload) => {
    const live = sessions.get(payload.eas_session_id ?? '')
    if (!live) return
    for (const e of live.approvals.fromHook(payload)) {
      emitEvent(live, e)
      // 手机上的处理中提示要说「在等你去电脑上允许」—— 不然它看着像在跑，其实卡在审批上
      if (e.k === 'approval.request') transcripts.noteAwaiting(live.rec.id, e.title)
    }
  })

  // 全局唯一订阅：某个审批被真正敲定时（渲染层点了允许/拒绝，或者等到超时兜底 deny）
  // 广播到这里——approval.resolved 事件只能由这里驱动，不能由 IPC 返回路径自己造
  // （2026-08-14 全分支评审 I1：修复前 agentChat:resolveApproval 直接拿渲染层"想要"的
  // decision 发事件，但如果 resolveApprovalGlobal 因为超时已经先一步返回 false——hook
  // 脚本其实已经拿到 deny 退出——事件流会断言"已批准"，事实却是"已拒绝"，正面违反
  // "执行结果只信事件"）。approvalId（tool_use_id）在同一时刻只可能是某一个会话的
  // registry 认识，其余会话的 resolve() 对不认识的 id 是安全的空操作，所以不用先定位
  // 是哪个会话，逐个试一遍即可——会话数量通常只有几个，成本可忽略。
  onApprovalSettled((approvalId, decision) => {
    for (const live of sessions.values()) {
      for (const e of live.approvals.resolve(approvalId, decision)) {
        emitEvent(live, e)
        transcripts.noteAwaiting(live.rec.id, null)
      }
    }
  })

  // 审批工具 permission_prompt 那一路（首启 B 期任务 5，permissionPrompt.ts）：同上，approval.resolved 只由真正敲定的结果驱动
  // （用户点了 / 5 分钟超时 / 一轮结束 / 租约撤回），带上敲定的 scope。待决表按会话分，直接点名
  onPromptSettled((sessionId, approvalId, decision, scope) => {
    const live = sessions.get(sessionId)
    if (!live) return
    for (const e of live.approvals.resolve(approvalId, decision, scope)) {
      emitEvent(live, e)
      transcripts.noteAwaiting(live.rec.id, null)
    }
    // 「这段对话里改文件都不用再问」敲定（scope 已由 permissionPrompt.ts 收窄：只有 canPersist 且来自电脑 IPC 才会是 session-edits）：
    // 回给 Claude 的是 setMode acceptEdits —— 记下是本卡设的，并告诉渲染层，审批卡下一张起说「你在这段对话里已允许改文件」（首启 B 期任务 7）
    if (decision === 'allow' && scope === 'session-edits') {
      live.editsSetHere = true
      emitEvent(live, { k: 'permission.mode', mode: 'acceptEdits', setHere: true })
    }
  })
  // 拼不拼 --permission-prompt-tool 要看 CLI 合约认不认得（拿不准一律不拼：旧 CLI 不认识的参数会起不来）
  setPromptToolSupport(() => cliFeatureSupported('claude', PERMISSION_PROMPT_FEATURE))
  // 「MCP 接入」总开关关着也不拼：审批工具调到只会回拒绝，不如让 Claude 按它自己的设置走（终审 I-1）
  setPromptMcpAccess(() => mcpAccessEnabled())
  // 令牌 ①（P2b 任务 3b）：桥的 /secret-env 租约入口只认第三方会话的租约——哪条对话是，现查 live 上记的 secretGrants（桥不 import 会话层）。
  // 在这里注册、不在模块顶层：session ↔ mcpBridge 在同一个环里，模块求值期调桥的函数会碰上它还没初始化的变量
  setLeaseSecretPolicy({ isRequestOnlySession })

  // 有哪些 CLI 可用、各自会什么——渲染层的 CLI 选择器和工具栏（模型/effort/沙箱选项）
  // 唯一的数据源（Task 0 简报：A 暴露的 8 个 IPC 里没有一个能力查询接口，listAdapters()/
  // getAdapter() 此前只活在主进程）。探测（adapter.detect()）是这一层唯一的 IO，纯合成
  // 逻辑在 buildCliList——可测的就是那一层，这里只做薄薄一层调用。单个 adapter 的探测
  // 失败不该拖垮整个列表，所以逐个 catch 成 false，而不是让 Promise.all 整体 reject。
  // 看板与「协作」页的数据源。**只读** —— 拿不到任何能改状态的东西，
  // 面板要停某个会话仍然走既有的 agentChat:stop。
  guardedHandle('agentChat:listSessions', (e): SessionBrief[] =>
    listSessionBriefs(e.sender.id)
  )

  // 「在用」的会话（档位 P3）：渲染层每 30 秒报一次这个窗口里看得见或输入框有草稿的会话 id，会话预算据此不收它们。
  // 只收字符串 id、限数量与长度；按窗口记，窗口没了就丢
  guardedHandle('agentChat:inUse', (e, ids: unknown): void => {
    if (!Array.isArray(ids)) return
    const wcId = e.sender.id
    if (!inUseReports.has(wcId)) e.sender.once('destroyed', () => inUseReports.delete(wcId))
    inUseReports.set(wcId, { ids: new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200).slice(0, 500)), at: Date.now() })
  })

  // **探测结果要缓存，而且并发要合流。**
  //
  // detect 是 `execFile('which', [bin])` —— 每次都 spawn 一个子进程。
  // 而每个 AI 对话节点挂载时都会调一次 listClis：画布上放 6 个节点，
  // 开机那一瞬间就是十几个子进程同时起来，用户的原话是「瞬间占用大量系统资源，
  // 有可能造成系统卡顿」（2026-08-20 实测确认：干净启动 30 秒后 agentChat 会话数
  // 和 CLI 子进程数都是 0，也就是说卡顿不来自会话本身，就来自这里）。
  //
  // 两件事一起做才有用：
  // · **缓存**（60 秒）—— 挡住后续的重复探测
  // · **in-flight 合流** —— 挡住「六个节点同时挂载、缓存还没建立」那一下，
  //   只有它能把开机瞬间的十几个进程压成一次
  //
  // 60 秒不是随便取的：装完 CLI 的人会去点「安装」按钮那条路（agentInstall 会
  // 主动清缓存），这里的 TTL 只是兜底给「在别处装完、回来等一会儿」的情况。
  // 两件事都在 cliList.ts 的 createCliListCache 里（P2c-2 任务 1 搬过去的）；装 / 卸之后作废时，正在跑的那次旧探测也一起作废，
  // 不会晚到一步把「没装」又写回缓存、多显示 60 秒。
  const cliListCache = createCliListCache()
  /** 装了/卸了 CLI 之后调它，下一次 listClis 会重新探测 */
  invalidateCliCache = (): void => cliListCache.invalidate()

  guardedHandle('agentChat:modelCatalog', async (_e, cli: unknown, force: unknown, fast: unknown, account: unknown): Promise<import('../../shared/agentChat').AgentChatModelCatalog> => {
    const id = typeof cli === 'string' ? cli : ''
    const accountId = typeof account === 'string' && account ? account : undefined
    // fast：只等一会儿，没等到给缓存 / 兜底 + loading（手机带 params 起会话要在那条 5 秒查询的时限内校验，终审 I3）
    if (fast === true) return loadModelCatalogWithin(id, PHONE_CATALOG_WAIT_MS, accountId)
    // 用户**显式**点刷新（force）才无限等 —— 那时候界面上有转圈，等是他要的。
    // **自动触发的那条也只等一会儿**（2026-11-14）：首启时画布一恢复，每条对话各自问一次这里，
    // 而 omp 那次冷探测实测要 9.3 秒（在建 agent.db / models.db）—— 真实日志里 modelCatalog
    // 的累计阻塞是全场第一（8 天 1544 秒、均值 2 秒、最大 13 秒）。
    // 等不到不丢数据：`resolveAdapterModels` 本来就先 publish 一份缓存 / 兜底（status:'loading'），
    // 探测落地后再 publish 一次 —— 清单是走推送通道到界面的，这里的返回值只是「此刻先给你看什么」。
    if (force === true) return loadModelCatalog(id, true, accountId)
    return loadModelCatalogWithin(id, AUTO_CATALOG_WAIT_MS, accountId)
  })

  // `{ fresh: true }`（只认严格的 true）= 用户点「重新检测」：绕过 60 秒缓存当场重新探测（P2c-2 任务 1）；不带参数同从前
  guardedHandle('agentChat:listClis', (_e, opts: unknown): Promise<CliInfo[]> =>
    cliListCache.read(() => probeClis(), typeof opts === 'object' && opts !== null && (opts as { fresh?: unknown }).fresh === true))

  // 设置页「更多 agent」的只读目录（ACP 通用化 P2b 任务 3a，给 P2c-2）：开关关 → 空表；开 → 声明表里全部（含未验证的），
  // 装没装每家跑一次 which（adapters/acp.ts 的 acpCatalog）。不缓存：只在打开那一页时问一次。首启确认前不调这里（FIRST_RUN_QUIET 回替身）
  guardedHandle('agentChat:acpCatalog', async (): Promise<{ entries: import('../../shared/agentChat').AcpCatalogEntry[] }> => ({ entries: await acpCatalog() }))

  // 只握手的预检（ACP 通用化 P2b 任务 5，给 P2c-2 的「检测 / 重新检测」；acp/precheck.ts）：开关关 → disabled、没放出 → unverified（都不起进程）；
  // 起进程只经启动声明、不签令牌、不带 MCP 与任何 EAS_*，空临时目录作 cwd，不发任何 prompt，20 秒到点结束进程；不经会话预算。
  // 同一家这次启动缓存、并发合并成一次、force = 从现在起重新跑一次；ok 的结论写进 acp-state.json。以会话为准：缓存之后会话报过不同的登录态就作废，
  // 跑的期间会话报过就不写（比的是会话最近一次报的登录态与时刻 acpState.sessionAuthOf，不是落盘那份——任务 5 复核 ① ②）。
  // 首启确认前不调这里（FIRST_RUN_GATED，按名字钉）
  const acpPrecheck = createAcpPrecheck({
    run: (profiles, signal, hooks) => precheckAcp(profiles, { host: hostPaths(), ...precheckTempDirs, createLive: createAcpLive, clientVersion: app.getVersion(), log: (m) => logSession(m), ...hooks, timeoutMs: PRECHECK_TIMEOUT_MS }, { signal }),
    sessionAuthOf: (id) => acpState.sessionAuthOf(id),
    savedAuthOf: (id) => acpState.authStateOf(id),
    record: (id, authState) => acpState.noteAuthState(id, authState),
    noteModels: (id, e, startedAt) => acpState.noteEvent(id, e, startedAt),
    // 检测出「没装」：先作废 listClis 的缓存再推（收到推送的界面紧接着会重读）
    onNotInstalled: () => invalidateCliCache(),
    log: (m) => logSession(m),
    // acpPeek 读到的变了 → 告诉所有窗口「这家再读一次」，只带 id（P2c-2 任务 1）
    onChange: (cli) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('agentChat:acpAuthChanged', { cli })
    }
  })
  noteAcpAuth = (id): void => acpPrecheck.noteAuth(id)
  guardedHandle('agentChat:acpPrecheck', (_e, cli: unknown, opts: unknown): Promise<import('../../shared/agentChat').AcpPrecheckResult> => acpPrecheck.check(cli, opts))
  // 只读状态，绝不起进程（P2c-2 任务 1）：界面挂出来时随便调。首启确认前回替身（FIRST_RUN_QUIET）
  guardedHandle('agentChat:acpPeek', (_e, cli: unknown): import('../../shared/agentChat').AcpPeekResult => acpPrecheck.peek(cli))

  // 没开对话也能登录（P2c-2 任务 2；acp/cliLogin.ts）：登录方式只取自最近一次检测的结论；会话里的登录（下面那几条）也从这里过，一家同时只许一处。
  // 起会话用的令牌 / 租约 / MCP 一样都不给它。锁按发起的窗口记账：关窗口只收自己的、撤只撤自己的。手机端没有；撤销那条只停不起，不进 FIRST_RUN_GATED
  const acpLogins = createAcpLogins({
    precheck: acpPrecheck,
    bare: () => ({ host: hostPaths(), ...precheckTempDirs, createLive: createAcpLive, clientVersion: app.getVersion(), log: (m) => logSession(m), timeoutMs: PRECHECK_TIMEOUT_MS }),
    spawn: deps.spawnLoginPty,
    log: (m) => logSession(m)
  })
  endAcpLogins = acpLogins.closeWindow
  disposeAcp = (hard): void => acpPrecheck.dispose(hard)
  guardedHandle('agentChat:acpCliOpenLogin', (e, cli: unknown, methodId: unknown): Promise<import('../../shared/agentChat').AcpOpenLoginResult> => acpLogins.openCli(cli, methodId, e.sender.id))
  guardedHandle('agentChat:acpCliAuthenticate', (e, cli: unknown, methodId: unknown): Promise<import('../../shared/agentChat').AcpAuthenticateResult> => acpLogins.authenticateCli(cli, methodId, e.sender.id))
  guardedHandle('agentChat:acpCliCancelLogin', (e, cli: unknown): void => acpLogins.cancelCli(cli, e.sender.id))

  async function probeClis(): Promise<CliInfo[]> {
    const adapters = listAdapters()
    // 仅终端可用的 CLI 也要探测 —— 它同样要显示「装了没有」
    // 目前一个都没有。DeepSeek Harness 曾经在这里（headless 只打印最终消息、
    // 没有流式和工具事件，写不出 adapter），0.4.31 整个移除。**机制留着** ——
    // 下一个「装了也只能在终端里用」的 CLI 直接往这个数组里加一条就行。
    const terminalOnly: TerminalOnlyCli[] = []
    const availability: Record<string, boolean> = {}
    await Promise.all([
      ...adapters.map(async (a) => {
        // **host 必须传下去**：随包分发的 CLI 要靠它算绝对路径（走 PATH 探测的忽略这个参数）。
        // 不传的话它的 available 恒为 false，而 `.catch(() => false)` 会把这件事吞得
        // 一点痕迹都不剩 —— 界面上那一项永远置灰，日志里一个字都没有。
        availability[a.id] = await a.detect(hostPaths()).catch(() => false)
      }),
      ...terminalOnly.map(async (t) => {
        availability[t.id] = await detectByWhich(t.id)().catch(() => false)
      })
    ])
    // 安装命令从 agentInstall 的方案里取第一条（那边已经按平台挑过最合适的），
    // **不在这里另写一份** —— 同一个事实写两处，迟早一处过期
    const plan = installPlan()
    const installCmds: Record<string, string> = {}
    for (const k of ['claude', 'codex'] as const) {
      const c = plan[k]?.options?.[0]?.cmd
      if (c) installCmds[k] = c
    }
    // 通用 ACP agent 的 authState 读 acp-state.json 里记下的（P2b 任务 4，没有记录 = 'unknown'）；内置三家不问
    return buildCliList(adapters, availability, installCmds, terminalOnly, (id) => acpState.authStateOf(id))
  }

  registerRoleUserActions((id,sender)=>{
    const l=sessions.get(id);if(!l||l.wcId!==sender||l.rec.owner||!l.rec.roleId||l.killing)return null
    // 记着的是整段系统提示（能力说明、插件段也在里面，几乎总不为空）送没送到；面板说的是角色契约，角色自己没写契约就是 none。没报过的照旧没有
    return {instance:l,role:l.rec.roleId,cwd:l.rec.cwd,busy:!!l.rec.busy,report:l.roleReportReady,receipt:l.roleLaunchReceipt,
      systemPrompt:l.rec.systemPromptState&&!l.rec.roleContract?.trim()?'none':l.rec.systemPromptState}
  })
  guardedHandle('agentChat:registerPersonalRoleLeaf', (e, leafId: unknown) => {
    // This IPC belongs to creation, never retrofit an existing assistant, team or plugin session.
    if (typeof leafId !== 'string' || [...sessions.values()].some(live => live.rec.agentLeafId === leafId)) return false
    return personalRoleLeafRegistry.register(e.sender, leafId)
  })
  guardedHandle('agentChat:start', (e, params: unknown) => withWorkingCopy(params, () => startManagedPane(e.sender, params))) // 副本被自动清理收走了就先放回原位
  // 同一段对话换给另一家 agent：等消息真交给新进程（或确定没换成）才答复
  const switchHost: SwitchHost = { sessions, queues: userQueues, queueOf, publishQueue, scheduleRelease, turnInFlight, awaitsUser, readIfFile, log: logSession, stop: stopAgentChatSession,
    crewOut: (l) => !!crewPulseOf(l), launch: (sender, params, switching) => startManagedPane(sender, params, undefined, undefined, switching) }
  guardedHandle('agentChat:switchAgent', (e, oldId: unknown, params: unknown) => switchPaneAgent(switchHost, e.sender, oldId, params))
  guardedHandle('agentChat:handoffRecord', (_e, key: unknown, attachKey: unknown, cwd: unknown) => handoffRecord(key, attachKey, cwd))

  /** 这个 resumeId 是谁签发的 —— 查磁盘（`resumeOwner.ts`）。渲染层重挂载老对话时
   *  靠它补上签发者，`start` 靠它兜底。cwd 改过名的项目要连旧路径一起找。 */
  guardedHandle('agentChat:resumeOwner', (_e, resumeId: unknown, cwd: unknown): ResumeOwner | null => {
    if (typeof resumeId !== 'string' || typeof cwd !== 'string' || !resumeId || !cwd) return null
    return ownerOfResume(resumeId, cwd)
  })

  // 直投、忙即拒、不进共用队列：电脑界面不再调它（P1b 起走下面的 agentChat:enqueue），留给验证脚本等直接调用方。
  // display：这条消息在界面上的样子（你打的字 + 图 / 文件元数据，不是拼给 CLI 的那串路径）；不推 user.message，
  // 主进程那份（手机对话同源）只能从这里记；送进去了才记
  guardedHandle('agentChat:send', (_e, sessionId: unknown, message: unknown, display: unknown): AgentChatSendResult => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live || live.rec.owner === 'bot') return { ok: false, error: '会话不存在（可能已被关闭）' }
    if (typeof message !== 'string' || !message) return { ok: false, error: '消息不能为空' }
    // 来源记 host（turnOrigin.ts）：电脑界面早不调这条了（P1b 起走 agentChat:enqueue），调用方只剩验证脚本——不是用户在电脑前亲手发的
    const r = deliverMessage(live, message, false, undefined, undefined, 'host')
    if (r.ok) { const d = parseSendDisplay(display); if (d) chatViews.noteUser(live.rec.id, d) }
    return r
  })

  // 电脑和手机共用的发送队列（P1b）：入队 / 取消排队 / 调整方向 / 继续 / 停止（暂停 + 打断）/ 仍然发送 / 读一次整份。
  // 电脑界面的后续消息都走这里（渲染层只留镜像，useMainQueue.ts）；agentChat:send（直投、忙即拒）只留给脚本
  guardedHandle('agentChat:enqueue', (_e, sessionId: unknown, payload: unknown, display: unknown, opts: unknown): EnqueueResult =>
    enqueueDesk(typeof sessionId === 'string' ? sessionId : '', typeof payload === 'string' ? payload : '', display, opts && typeof opts === 'object' ? opts as { ref?: string; kind?: unknown; mentions?: unknown; origin?: unknown } : {}))
  // Native Bot mutations have their own pane witness and authoritative request ledger.
  const ordinaryQueue=(id:unknown,run:(sessionId:string)=>unknown)=>{
    const sid=String(id??'')
    return sessions.get(sid)?.rec.owner==='bot'?{ok:false,error:'read-only'}:run(sid)
  }
  guardedHandle('agentChat:queueRemove', (_e, id: unknown, item: unknown) => ordinaryQueue(id,sid=>queueRemoveDesk(sid,Number(item))))
  guardedHandle('agentChat:queueSteer', (_e, id: unknown, item: unknown) => ordinaryQueue(id,sid=>queueSteerAny(sid,Number(item))))
  guardedHandle('agentChat:queueResume', (_e, id: unknown) => ordinaryQueue(id,sid=>queueResumeAny(sid)))
  guardedHandle('agentChat:queueStop', (_e, id: unknown) => ordinaryQueue(id,sid=>queueStopAny(sid)))
  guardedHandle('agentChat:queueForce', (_e, id: unknown) => ordinaryQueue(id,sid=>queueForceAny(sid)))
  // 电脑界面接上一个已有的会话（接管 / 切视图重新挂载 / 从看板点进来）时读一次（裁定 R12）：队列暂停 / 被卡挡着时不会再推 queue.status，
  // 不读的话镜像一直是空的——新建对话不问「还有 n 条未发送」就把它们连同手机排的一起清掉。没有队列回 null
  guardedHandle('agentChat:queueRead', (_e, sessionId: unknown) => readUserQueue(String(sessionId ?? '')))

  // 插件放进画布的产出（turn.output）只在渲染层合成（mcpHandler → emitTurnOutput）；交一份给主进程这份，手机看得到。只收、不回推
  guardedOn('agentChat:noteOutput', (_e, sessionId: unknown, output: unknown) => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if(live?.rec.owner==='bot'&&!mayControlBotSession(live.rec.id,_e.sender.id))return
    if (!live || !output || typeof output !== 'object') return
    const o = output as Record<string, unknown>
    if (typeof o.path !== 'string' || typeof o.kind !== 'string') return
    live.shellDiff?.modified.known(o.path) // 之后的回复里改了它，算「本次修改」
    // kind 不照抄渲染层报的字符串：按路径用同一个 outputKindOf 现算（makeOutput 也是这么来的），不靠类型断言
    const outputEvent:ChatEvent={ k: 'turn.output', output: { path: o.path, title: typeof o.title === 'string' ? o.title : '', kind: outputKindOf(o.path), at: typeof o.at === 'number' ? o.at : Date.now(), ...(typeof o.frameId === 'string' ? { frameId: o.frameId } : {}), ...(typeof o.nodeId === 'string' ? { nodeId: o.nodeId } : {}) } }
    chatViews.push(live.rec.id, { k: 'turn.output', output:outputEvent.output })
    if(live.rec.owner==='bot')notifyBotSession(live.rec.id,outputEvent)
  })

  // A completed local dispatch is mirrored into the same session's main projection
  // exactly once (like noteOutput); no re-broadcast or authority to spawn a member.
  guardedOn('agentChat:noteDispatch', (e, sessionId: unknown, origin: unknown, raw: unknown) => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live || live.wcId !== e.sender.id || live.rec.owner || !validOrigin(origin)) return
    if (live.rec.agentNodeId && live.rec.agentNodeId !== origin.moduleId) return
    const dispatch = dispatchOf(raw)
    if (dispatch) chatViews.push(live.rec.id, { k: 'turn.dispatch', dispatch })
  })

  // 中途改模型/effort：只记为待生效，不打断当前任务（决定 3）。下一次 send 触发的
  // planSend 会因为 pending 存在而走 restart，effectiveOpts 会把这里 patch 的值带上。
  guardedHandle('agentChat:refreshModels', async (e, sessionId: unknown) => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live || live.wcId !== e.sender.id) return { ok: false, error: '会话不存在' }
    const adapter = getAdapter(live.rec.cli)
    if (!adapter) return { ok: false, error: '会话不可用' }
    // 新 agent 的清单由对方在会话里实时报；这里能取到的只有上次落盘的那份，推过去会盖掉正用着的（P2c-2 任务 7）
    if (adapter.auth === 'acp') return { ok: true }
    await resolveAndBroadcastModels(live, adapter, true)
    return { ok: true }
  })

  // 通用 ACP 会话的登录（ACP 通用化 P2a 任务 11b；护栏 03b「ACP 通用会话」）。前三个都在 FIRST_RUN_GATED，手机端没有；都核窗口。
  // 登录收尾各放行一次共用队列（M-A 选②）：待登录期间电脑前打的消息留在共用队列（queueReady 不认 'auth'），transport 队列可能是空的。
  // 握手真正做完时 makeAcpLive 的 onReady 也放行一次，两下不会重发。
  // 登录先占这家的锁（上面的 acpLogins）：有人在登就回 in-progress，正在收的等它收完；占锁到放锁、怎么回话都在 acp/cliLogin.ts，这里只找会话、接线（P2c-2 任务 2）
  guardedHandle('agentChat:acpAuthenticate', async (e, sessionId: unknown, methodId: unknown): Promise<import('../../shared/agentChat').AcpAuthenticateResult> => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live?.acp || live.wcId !== e.sender.id || live.rec.owner === 'bot') return loginFail(tm('errCore.acp.noSession'), 'no-session')
    const adapter = getAdapter(live.rec.cli)
    const profiles = adapter ? acpProfilesFor(adapter) : undefined
    if (!profiles) return loginFail(tm('errCore.acp.badLoginMethod'), 'no-method')
    return acpLogins.authenticateSession(live.rec.cli, {
      acp: live.acp, protocol: profiles.protocol, methodId, windowId: live.wcId, sessionId: live.rec.id,
      release: () => scheduleRelease(live), current: () => sessions.get(live.rec.id) === live
    })
  })
  guardedHandle('agentChat:acpCancelLogin', (e, sessionId: unknown): void => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live?.acp || live.wcId !== e.sender.id || live.rec.owner === 'bot') return
    acpLogins.cancelSession(live.rec.cli, { sessionId: live.rec.id, acp: live.acp })
  })
  guardedHandle('agentChat:acpOpenLogin', async (e, sessionId: unknown, methodId: unknown): Promise<import('../../shared/agentChat').AcpOpenLoginResult> => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live?.acp || live.wcId !== e.sender.id || live.rec.owner === 'bot') return loginFail(tm('errCore.acp.noSession'), 'no-session')
    const adapter = getAdapter(live.rec.cli)
    const profiles = adapter ? acpProfilesFor(adapter) : undefined
    if (!profiles || typeof methodId !== 'string') return loginFail(tm('errCore.acp.badLoginMethod'), 'no-method')
    return acpLogins.openSession(live.rec.cli, {
      acp: live.acp, launch: profiles.launch, host: hostPaths(), cwd: live.rec.cwd, methodId, windowId: live.wcId, sessionId: live.rec.id, agent: profiles.protocol.agentName(),
      release: () => scheduleRelease(live), current: () => sessions.get(live.rec.id) === live
    })
  })
  guardedHandle('agentChat:acpReconnect', (e, sessionId: unknown): import('../../shared/agentChat').AcpAuthenticateResult => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live?.acp || live.wcId !== e.sender.id || live.rec.owner === 'bot') return loginFail(tm('errCore.acp.noSession'), 'no-session')
    // transport 只在待登录 / 进程已不在时重连，别的相位只记日志——这里照实回 ok:false（任务 11b 复核）
    const phase = live.acp.phase()
    if (phase !== 'auth' && phase !== 'dead') return loginFail(tm('errCore.acp.notAwaitingLogin'), 'not-waiting')
    live.acp.reconnect()
    scheduleRelease(live)
    return { ok: true }
  })
  // 会话这一刻连没连着（P2c-2 任务 5 修复第二轮）：登录面板打开时、主进程说「不用重连」时问一次，之后的变化听事件流（`session.connected` 等）。
  // 只读一眼相位：不起进程、不推事件、不改任何状态
  guardedHandle('agentChat:acpLink', (e, sessionId: unknown): import('../../shared/agentChat').AcpLinkState => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live?.acp || live.wcId !== e.sender.id || live.rec.owner === 'bot') return 'off'
    const phase = live.acp.phase()
    return phase === 'opening' ? 'connecting' : phase === 'ready' || phase === 'prompting' ? 'connected' : 'off'
  })

  guardedHandle('agentChat:setAutoContinue', (_e, sessionId: unknown, on: unknown): { ok: boolean; error?: string } =>
    typeof sessionId === 'string' && typeof on === 'boolean' ? setAutoContinue(sessionId, on) : { ok: false, error: 'bad-args' })
  guardedHandle('agentChat:cloudPreference', (e, sessionId: unknown, on: unknown) => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if (!live || live.wcId !== e.sender.id || !CLOUD_SUPPORTED_CLIS.has(live.rec.cli) || live.rec.owner) return { ok: false, error: tm('cloud.error.unsupported') }
    const supported = cloudChannelOpen(live.rec) && !live.rec.roleBounds?.caps?.requireLocalReadOnly && live.rec.roleBounds?.caps?.shell !== false
    // on：undefined 只读 / null、false 本机 / 机器 id（旧开关的 true 已不收）。规则在 cloudTurn.ts applyCloudPreference
    let r: ReturnType<typeof applyCloudPreference>
    try { r = applyCloudPreference(cloudExecution(), live.rec, on, supported) } catch (error) { r = { ok: false, code: cloudErrorCode(error) } }
    return r.ok ? r : { ok: false, error: tm(`cloud.error.${r.code}`) }
  })

  guardedHandle('agentChat:setParams', (e, sessionId: unknown, patch: unknown, remember?: unknown): { ok: boolean; error?: string } => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if(live?.rec.owner==='bot')return {ok:false}
    if (!live) return { ok: false, error: '会话不存在' }
    const p = (patch ?? {}) as { model?: unknown; effort?: unknown }
    const clean: { model?: string; effort?: string } = {}
    if (typeof p.model === 'string') clean.model = p.model
    if (typeof p.effort === 'string') clean.effort = p.effort
    briefPusher.touch(live.wcId) // 面板上的模型列要跟着变（下面各分支改完 rec 后才真正送出，200ms 合并）

    // 三条路（slash / acp-config / pending）与回写 rec 的规矩都在 applyParams.ts（手机共用同一个内核）
    applyParams(live, clean)
    const now = effectiveParams(live.rec)
    const choice = { model: now.model ?? '', effort: now.effort ?? '' }
    emitEvent(live, { k: 'params.changed', ...choice })
    // Only a human pick in this window's ordinary chat updates the next-chat preference.
    if (remember === true && Object.keys(clean).length && live.wcId === e.sender.id &&
        remembersParams(live)) {
      rememberLastModelChoice({ [live.rec.cli]: choice })
    }
    return { ok: true }
  })

  // 审批决定回传：只负责把渲染层的决定写回 hook 那一路（resolveApprovalGlobal，按
  // approvalId 单独一张表，见 approvalRoute.ts）。**不在这里发 approval.resolved 事件**
  // ——事件由上面的 onApprovalSettled 统一驱动（2026-08-14 全分支评审 I1）：这里的
  // decision 只是渲染层"想要"的结果，resolveApprovalGlobal 完全有可能因为这个 approvalId
  // 已经超时而返回 false（hook 脚本其实已经拿到 deny 退出）——修复前的实现会无视这个
  // false、照样把渲染层想要的 decision 当真相发出去，事件流断言"已批准"，事实却是
  // "已拒绝"。sessionId 只给审批工具那一路用（permissionPrompt.ts 的待决表按会话分；hook 与 ACP 两路不看它）。
  guardedHandle(
    'agentChat:resolveApproval',
    (e, sessionId: unknown, approvalId: unknown, decision: unknown, scope: unknown): { ok: boolean } => {
      const botLive=typeof sessionId==='string'?sessions.get(sessionId):undefined
      if(botLive?.rec.owner==='bot')return {ok:false}
      const d: 'allow' | 'deny' = decision === 'allow' ? 'allow' : 'deny'
      const aid = typeof approvalId === 'string' ? approvalId : ''
      if([...sessions.values()].some(l=>l.rec.owner==='bot'&&(l.approvals.has(aid)||readChatView(l.rec.id)?.pending?.approvalId===aid)))return {ok:false}
      // 第四参 scope（首启 B 期任务 4 / 5）：只认字面 'session-edits'，其余一律 once；且 resolvePrompt 只在那张卡 canPersist 时认它。
      // hook 与 ACP 两路忽略 scope
      const sc: 'once' | 'session-edits' = scope === 'session-edits' ? 'session-edits' : 'once'
      // 三条审批路在这里会合：**hook 那路先认领** → 审批工具那路（permission_prompt，要对上会话号）→ ACP。
      // 三张表的 id 空间不同（`tool_use_id` / 主进程生成的 `pp-…` / `<liveId>:<toolCallId>`），不会撞；
      // 短路顺序也保证同一个 id 不会被两边各处理一次。
      if (resolveApprovalGlobal(aid, d, '')) return { ok: true }
      if (typeof sessionId === 'string' && resolvePrompt(sessionId, aid, d, sc)) return { ok: true }
      for (const live of sessions.values()) {
        if (live.rec.owner !== 'bot' && live.acp?.resolveApproval(aid, d)) return { ok: true }
      }
      return { ok: false }
    }
  )

  // 「AI 会话审批」hook 的状态展示与一键卸载——对齐既有 hook:status / hook:uninstall
  // 的形状（2026-08-14 全分支评审 C1 ③）。按 cwd 查/卸，不是全局唯一一份：这条 hook
  // 是按项目装进 <cwd>/.claude/settings.json 的。
  guardedHandle('agentChat:hookStatus', (_e, cwd: unknown): AgentApprovalHookStatus => {
    if (typeof cwd !== 'string' || !cwd) return { installed: false, outdated: false, configPath: '' }
    return approvalHookStatus(cwd)
  })

  guardedHandle('agentChat:hookUninstall', (_e, cwd: unknown): { ok: boolean; error?: string } => {
    if (typeof cwd !== 'string' || !cwd) return { ok: false, error: 'cwd 必填' }
    const r = uninstallApprovalHook(cwd)
    if (!r.ok) return { ok: false, error: r.reason }
    const target = path.resolve(cwd)
    for (const live of sessions.values()) {
      if (path.resolve(live.rec.cwd) !== target) continue
      live.rec = { ...live.rec, skipApprovalHook: true }
    }
    return { ok: true }
  })

  /** **打断这一轮，但把会话留着。**
   *
   *  终端里按 ESC 就能停下正在跑的回答，AI 对话窗口以前只能干等 ——
   *  一次答偏了得等它说完，长任务里尤其难受（.plans/cli-gap 里排第一的缺口）。
   *
   *  做法是 kill 当前进程但**不删会话记录**：resumeId 还在，用户下一条消息
   *  会走 planSend 的 restart 分支带 `--resume` 接回上下文。这不是新机制，
   *  是既有的 restart 路径少发一条消息而已。
   *
   *  两个必须设对的标记：
   *  · `killing = true` —— 是我们动的手，别让它被记成「被打断」
   *  · `ended = 'ok'` —— **否则自动恢复会把用户刚停下的东西又拉起来**
   *
   *  代价：正在流的那一轮，CLI 那边可能没写进会话文件，恢复后模型不记得它。
   *  用户按下「停」本来就是不想要那一轮，这个代价是他要的。 */
  guardedOn('agentChat:interrupt', (_e, sessionId: unknown) => {
    if(typeof sessionId==='string'&&sessions.get(sessionId)?.rec.owner==='bot')return
    interruptManagedTurn(typeof sessionId === 'string' ? sessionId : '')
  })

  /** 「恢复完整工具」：只从界面按钮来（AI 没有这条 IPC）。空闲时才生效 —— 杀进程、记 focusOff，
   *  下一条消息按空闲回收同一条 resume 路径接回上下文，这次装配与网关都不再收窄。忙的时候拒绝，不打断用户那一轮。 */
  guardedHandle('agentChat:restoreFullTools', (_e, sessionId: unknown): { ok: boolean; reason?: 'busy' | 'none' } => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if(live?.rec.owner==='bot')return {ok:false,reason:'none' as const}
    if (!live?.rec.pluginIds.length) return { ok: false, reason: 'none' }
    if (live.rec.busy) return { ok: false, reason: 'busy' }
    live.rec = { ...live.rec, focusOff: true }
    // 第三方会话（插件范围 allowlist / workbench-only）的专线本来就没生效：只记 focusOff、照发状态，不停进程（接不回会话的会丢上下文）
    if (pluginScopeOf(live) === 'all') stopIdleProcess(live)
    emitPluginStatus(live)
    return { ok: true }
  })

  /** 「接上插件」（P2 插件操作队列，spec 7.4）：只从界面来（征询卡点选 / @ / 兜底入口），AI 没有这条 IPC。
   *  逐个判 → 合法的追加进列表（已接着的算成功、不重复停进程）→ 带工具的变了就标脏（空闲立停、忙则本轮后停）→ 回整份列表 + rev。
   *  同一会话的操作天然串行（主进程 handler 是同步的）；渲染层拿到回包后把整份 pluginIds 写进 pane（落盘），只认更大的 rev。 */
  guardedHandle('agentChat:attachPlugin', (_e, sessionId: unknown, idsArg: unknown): PluginListReply => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if(live?.rec.owner==='bot'&&!mayControlBotSession(live.rec.id,_e.sender.id))return {ok:false,pluginIds:[],rev:0,results:[],reason:'none'}
    const ids = pluginIdsOf(Array.isArray(idsArg) ? { pluginIds: idsArg } : { pluginId: idsArg })
    if (!live || !ids.length) return { ok: false, pluginIds: live ? [...live.rec.pluginIds] : [], rev: live?.pluginRev ?? 0, results: [], reason: 'none' }
    return attachToLive(live, ids)
  })

  /** 「从对话移除」（P2，spec 7.4 / D3）：只从界面来，AI 没有这条 IPC。三家 CLI 都实测过「resume 不带某 MCP 工具即消失无残留」（chatPlugin.ts 注释）。
   *  也是坏插件（已卸载 / 停用）的逃生口。移除时间线插件要补一次 timelineRuntime.drop，别让它的状态机停在 active。 */
  guardedHandle('agentChat:detachPlugin', (_e, sessionId: unknown, id: unknown): PluginListReply => {
    const live = sessions.get(typeof sessionId === 'string' ? sessionId : '')
    if(live?.rec.owner==='bot'&&!mayControlBotSession(live.rec.id,_e.sender.id))return {ok:false,pluginIds:[],rev:0,results:[],reason:'none'}
    if (!live || typeof id !== 'string' || !id) return { ok: false, pluginIds: live ? [...live.rec.pluginIds] : [], rev: live?.pluginRev ?? 0, results: [], reason: 'none' }
    if (live.rec.owner === 'team' || live.rec.owner === 'schedule' || live.rec.owner === 'assistant' || live.rec.owner === 'bot') return { ok: false, pluginIds: [...live.rec.pluginIds], rev: live.pluginRev, results: [{ id, ok: false, reason: 'team' }] }
    const next = detachId({ pluginIds: live.rec.pluginIds, rev: live.pluginRev }, id)
    if (next.removed) {
      live.rec = { ...live.rec, pluginIds: next.pluginIds }
      live.pluginRev = next.rev
      const scope = pluginScopeOf(live)
      // 第三方会话（allowlist，P2e）：名单内、角色没拦、上次装配没跳过的才是真装上了，移除它照内置三家处理（标脏 / 停进程）；
      // 还得这家实测过中途换 MCP（ATTACH_VERIFIED_CLIS）——没实测过的重起进程会丢上下文，宁可让它多留一个工具到下次开对话（终审 M1）
      const wasAssembled = scope === 'all' || (scope === 'allowlist' && ATTACH_VERIFIED_CLIS.includes(live.rec.cli) && acpPluginAssembles(id, live.rec.roleBounds) && !live.pluginSkipped?.some((s) => s.id === id))
      live.pluginSkipped = (live.pluginSkipped ?? []).filter((s) => s.id !== id)
      if (id === 'eas:timeline') timelineRuntime.drop(live.rec.id)
      const installed = listPlugins() // 整个操作只扫一次盘
      // 第三方会话里这个插件本来就没装（名单外 / 被角色拦 / workbench-only），移除它不改 MCP 装配：不标脏、不关进程（接不回会话的会丢上下文）
      if (wasAssembled && pluginHasTools(installed.find((p) => p.id === id))) markMcpDirty(live)
      emitPluginStatus(live, installed)
    }
    return { ok: true, pluginIds: [...live.rec.pluginIds], rev: live.pluginRev, results: [{ id, ok: true }] }
  })

  guardedOn('agentChat:stop', (_e, sessionId: unknown) => {
    if(typeof sessionId==='string'&&sessions.get(sessionId)?.rec.owner==='bot')return
    stopAgentChatSession(typeof sessionId === 'string' ? sessionId : '')
  })

  // 团队消息卡上的「先别投递 / 恢复投递」（P2 T25）：只暂停这个会话的收件箱，不动成员
  guardedOn('agentChat:inboxHold', (_e, sessionId: unknown, held: unknown) => {
    if (typeof sessionId === 'string' && typeof held === 'boolean') setInboxHeld(sessionId, held)
  })

  // 在「协作」页 / 看板上直接回应成员的征询卡（P2 T23）。那里不是这条对话的界面，所以由主进程：
  // ① 推 card.status 让成员自己的对话也标「已回应」 ② 拼成带回应标记的消息送进成员会话（同手机端那条路：先推 user.message 再送）。
  // human（给人看的那半句）由渲染层按词典拼好传来；只回应还挂着的那张卡，过期 / 已答的不重复发
  guardedHandle('team:answerCard', (_e, sessionId: unknown, cardId: unknown, status: unknown, answer: unknown, human: unknown): { ok: boolean; error?: string } => {
    if (typeof sessionId !== 'string' || typeof cardId !== 'string' || (status !== 'answered' && status !== 'cancelled') || typeof human !== 'string') return { ok: false, error: 'bad-args' }
    const live = sessions.get(sessionId)
    const card = pendingCardOf(sessionId)
    if (!live || live.rec.owner !== 'team' || !card || card.id !== cardId) return { ok: false, error: 'expired' }
    const text = cardReplyText(card, status, status === 'answered' ? (answer as CardAnswer) : undefined, human)
    return deliverCardAnswer(live, cardId, status, status === 'answered' ? (answer as CardAnswer) : undefined, text, 'team')
  })

  // 用户本人在面板上裁决（P2 T24 / T25）：上浮卡的「我验收通过 / 再退一次」、失败卡的「重试一次」、「停掉」（连同它派出去的人）。
  // 记进账本时发信方是用户（TEAM_USER），不冒充上级。dissolve 是上级自己用 team_dissolve 不要了的，发信方就是上级
  guardedHandle('team:userDecision', (_e, sessionId: unknown, action: unknown, text: unknown): { ok: boolean; error?: string; dropped?: string[] } => {
    if (typeof sessionId !== 'string' || typeof action !== 'string') return { ok: false, error: 'bad-args' }
    const live = sessions.get(sessionId)
    if (!live || live.rec.owner !== 'team' || !live.rec.parentId) return { ok: false, error: 'not-member' }
    const project = projectRootOf(live.rec.cwd)
    const note = typeof text === 'string' ? text.trim().slice(0, 500) : ''
    const draft = { task: sessionId, parent: live.rec.parentId, from: TEAM_USER, to: sessionId }
    const post = (type: 'accept' | 'reject' | 'cancel' | 'revise', payload: Record<string, unknown>) => {
      const r = postTeamMessage(project, { ...draft, type, payload })
      return r.ok ? { ok: true } : { ok: false, error: r.error }
    }
    if (action === 'accept') return post('accept', note ? { note } : {})
    if (action === 'reject') return post('reject', { reason: note || '用户看过后要求按之前的退回理由再改一次' }) // i18n-allow: 发给 AI 的原文
    if (action === 'retry') return post('revise', { change: note || '用户让你重试一次：从失败的那一步接着做，别从头重来' }) // i18n-allow: 发给 AI 的原文
    if (action === 'cancel') return endMember(live, TEAM_USER, note || '用户停掉了这份活') // i18n-allow: 发给 AI 的原文
    if (action === 'dissolve') return endMember(live, live.rec.parentId, '上级不要这份活了') // i18n-allow: 发给 AI 的原文
    return { ok: false, error: 'bad-action' }
  })

  // 名下还在等着开工、从此不开工了的：上级整队解散 / 只不要其中一位 / 另起一张卡之后清旧卡（渲染层的 team_dissolve、team_spawn），
  // 或用户在面板上「全部叫停」（byUser）。只收窄不放宽：清掉的是用户点过的头，清完只会少起人
  guardedHandle('team:dropWaiting', (_e, projectPath: unknown, parentId: unknown, pick: unknown, byUser: unknown): string[] => {
    if (typeof projectPath !== 'string' || !projectPath || typeof parentId !== 'string' || !pick || typeof pick !== 'object') return []
    const { batches, role, stale } = pick as Record<string, unknown>
    const want: WaitingPick = { ...(Array.isArray(batches) ? { batches: batches.map(String) } : {}), ...(typeof role === 'string' ? { role } : {}), ...(stale === true ? { stale } : {}) }
    return clearWaiting(projectPath, parentId, want, byUser === true)
  })

  // 只给隔离验收实例（EAS_VERIFY=1 且没打包）：夹具里的假 CLI 不会调 MCP 工具，用它以某个会话的身份调 team_report / team_send，
  // 走的是和网关同一个 handleTeamTool。正式版不注册这个频道
  if (process.env.EAS_VERIFY === '1' && !app.isPackaged) {
    guardedHandle('verify:teamTool', (_e, tool: unknown, args: unknown, sessionId: unknown) => {
      if (typeof tool !== 'string' || typeof sessionId !== 'string') return { ok: false, error: 'bad-args' }
      const ctx = { agentSessionId: sessionId, teamRole: sessions.get(sessionId)?.rec.owner === 'team' ? sessions.get(sessionId)?.rec.role : undefined }
      // 成员摆征询卡（card_*）同样走网关那一个 handleCardTool
      return tool.startsWith('card_') ? handleCardTool(tool, args, ctx) : handleTeamTool(tool, args, ctx)
    })
  }

  // 宿主给某个会话捎一句话（P3 T32）：用户在面板上给成员加了下级 —— 下级交付会推给它，得先让它知道这是谁、要它验收。
  // 进收件箱、这一轮结束后投，画成团队消息卡（不记账本：不是协议消息）。text 是给它看的中文原文，shown 是卡片上给用户看的那句（按界面语言）
  guardedHandle('team:hostNote', (_e, sessionId: unknown, text: unknown, shown: unknown): boolean => {
    if (typeof sessionId !== 'string' || typeof text !== 'string' || !text.trim()) return false
    const cut = (s: string): string => stripMarkers(s).slice(0, 600)
    return queueTeamMessage(sessionId, 'down', { role: '', task: sessionId, type: 'revise', change: cut(typeof shown === 'string' && shown ? shown : text), note: cut(text) })
  })

  // 项目协作预算（P3 T34）：这个项目团队成员的累计花费（主进程记账，只增不减）
  guardedHandle('team:spendTotal', (_e, projectPath: unknown) => (typeof projectPath === 'string' && projectPath ? teamSpendTotal(projectPath) : 0))

  registerCrewTraceIpc(() => app.getPath('userData'), (id) => sessions.get(id)?.rec) // 协作时间线：成员每一步的记录
  guardedHandle('team:ledgerTail', (_e, projectPath: unknown) => (typeof projectPath === 'string' && projectPath ? ledgerTail(projectPath, 200) : [])) // 编排日志与泳道（P3 T33）：渲染层按树过滤

  // 自建编排模板（P3 T36）：读 / 整份写（写前清洗，坏的丢掉）
  guardedHandle('team:templatesList', () => loadUserTemplates())
  guardedHandle('team:templatesSave', (_e, list: unknown) => saveUserTemplates(list))

  // 详情里的「最近消息」（P2 T25）：账本里这个成员最近 10 条，只读
  guardedHandle('team:recentMessages', (_e, sessionId: unknown): TeamEnvelope[] => {
    const live = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined
    return live ? recentTeamMessages(projectRootOf(live.rec.cwd), live.rec.id) : []
  })
}

/** 整个会话都不要了：收进程、清登记。原先内联在 `agentChat:stop` 里，抽出来让定时任务的 runner 也能收尾
 *  （逐行不变，别在这里改行为 —— 用户点「停」走的就是它）。加过的只有征询卡暂停的复位（2026-10-17）与末行清共用队列（P1b，2026-10-23；endUserQueue 先推最后一份空队列）。 */
export function stopAgentChatSession(id: string): void {
  try { cloudExecution().cancel(id) } catch { /* The remote job remains acceptance-unknown; never resubmit it. */ }
  const live = sessions.get(id)
  if (!live) return
  live.switching?.abort() // 正换到一半就被关了：新起的那个一起停
  retireRoomSession(live); if (live.rec.owner === 'team') skipPendingCards(id) // 成员没答的卡一起作废：注销之后就推不到界面，状态栏会一直挂着「等你」
  interruptUsage(live.rec)
  cancelRuntimeStartup(live)
  timelineRuntime.drop(id); live.shellDiff?.modified.dispose()
  sessions.delete(id)
  if(live.rec.owner==='bot')releaseBotSession(id)
  forgetSpendTurn(id)
  phoneApprovals.drop(id)
  briefPusher.forget(id)
  briefPusher.touch(live.wcId) // 面板上这一行要消失
  forgetCardSession(id)
  // 征询卡暂停：Claude 兜底计时器与暂停标记一起复位，会话没了不留一个 4 秒后还要去停进程的计时器
  live.cardPausing = false
  if (live.cardPauseTimer) { clearTimeout(live.cardPauseTimer); live.cardPauseTimer = undefined }
  retirePlanTurn(id)
  revokeCapabilitySession(id)
  forgetPty(id)
  // 刷板 ④：**在 delete 之后**才刷 —— 板是从 sessions 现算的，
  // 先刷的话这条已经不要了的会话还会留在板上，下一次刷新才消失。
  refreshBoard(projectRootOf(live.rec.cwd))
  transcripts.drop(id) // 同上：删会话就删摘要，两处都要，漏一处就是慢性泄漏
  chatViews.drop(id); chatViewPushFailed.delete(id) // 主进程那份归约器同理（手机对话同源）
  streamingFlags.drop(id) // 「正在说」那一位同理
  live.killing = true // 用户点了「停」——他要它停，不许自己爬起来
  live.turnOrigin = undefined; denyAllPrompts(live.rec.id); live.translator?.resetOpenToolUses?.() // 会话结束：这一轮的来源清掉、挂着的审批卡按拒绝敲定（turnOrigin.ts / permissionPrompt.ts）
  // ACP：先告诉对方关会话（omp 发通知；通用 agent 声明了能关的发 session/close 请求），紧跟的 onProcessGone() 立刻结束进程，
  // 不等回包（transport 的 close 见 acp/transport.ts）。
  // 与 interrupt 不同 —— 那边是「这一轮不要了、会话留着」，这边是整个会话都不要了。
  live.acp?.close()
  live.acp?.onProcessGone()
  stopAgentProcess(live.proc)
  endUserQueue(live) // 共用队列（P1b）：只加这一行，上面逐行不变（先给界面推最后一份空队列再清，终审 M5）
}

/** Bot 的会话换了一个，派出去的人怎么交过去（botCrewHandover.ts）。这里只把会话表、账本、派工宿主接给它 */
const crewHandover=createCrewHandover({sessions,since:triggerHost.since??0,
  taskOf:s=>teamTaskOf(projectRootOf(s.rec.cwd),s.rec.id),reviewsOf:s=>teamLinksOf(s as Live).after,
  dispatch:(args,ctx)=>triggerHost.dispatch(args,ctx),
  changed:id=>{
    const l=sessions.get(id),due=nextInboxDue(l?.inbox)
    if(l&&due!==undefined)scheduleInboxFlush(l,due-Date.now())
    if(l)briefPusher.touch(l.wcId)
  }})
export const leaveBotCrew=crewHandover.leave,leftBotCrews=crewHandover.left
/** Main-only Bot port. All execution still happens in the ordinary adapter/MCP/ChatView path.
 *  takeover = 以前的会话留下的队伍：先跟它交代现在怎样，起成了就归它管。谁有资格接手由 projectBot/toolConversation.ts 定 */
export function startBotAgentSession(sender:WebContents,params:AgentChatStartParams,witness:BotSessionWitness,takeover:readonly string[]=[]):AgentChatStartResult {
  if(!validBotSessionWitness(witness,sender.id))return {ok:false,error:tm('errCore.chat.explicitSendStopped')}
  const key=takeover.length?witness.key:undefined
  const message=key?crewHandover.opening(takeover,key,params):params.message
  const r=startManagedPane(sender,{...params,message,owner:'bot',origin:'desk',roleBounds:botCoordinatorBounds(safeRoleBounds(params.roleBounds))},undefined,witness)
  if(r.ok&&key){
    crewHandover.adopt(takeover,r.sessionId,key)
    logSession(`Bot 会话 ${r.sessionId} 接手了 ${takeover.join('、')} 派出去的人`)
  }
  return r
}
export function sendBotAgentMessage(senderId:number,id:string,text:string,params:{model?:string;effort?:string},note?:string,wire:string=text,shown:SendDisplay={text,images:[],files:[]}):AgentChatSendResult {
  const live=sessions.get(id)
  if(!live||live.rec.owner!=='bot'||!mayControlBotSession(id,senderId)||turnInFlight(live))return {ok:false,error:tm('errCore.chat.explicitSendStopped')}
  const next=nativeNextParams(params),current={...effectiveParams(live.rec),...live.refusedParams}
  const changes={
    ...(next.model!==(current.model??'')?{model:next.model}:{}),
    ...(next.effort!==(current.effort??'')?{effort:next.effort}:{})
  }
  // 回执不顶替回答（缺陷 B，2026-12-12）。开口先清残留：没有一轮在跑，之前写的 slash 回执要么早到了、要么不会再来
  // （按停杀了进程、回执数与计数对不上），留着会吞掉这一句的回答。再只记这次自己写的 slash：deliverMessage 照旧开口清静默，
  // 投递完把这几格放回去——CLI 按 stdin 顺序先回完它们才答这一句。投递当场换了进程（slash 写进了要被停掉的旧进程）就不放回
  live.silence=endSilence()
  if(Object.keys(changes).length)applyParams(live,changes)
  const fresh=live.silence,proc=live.proc
  const result=deliverMessage(live,note?wire+'\n\n'+note:wire,false,undefined,undefined,'desk') // wire（「/协作」改写、附件路径）和 note（宿主说明）只进写出去的那份，气泡（下面 noteUser）用 shown
  if(fresh.turns>0&&live.proc===proc&&!live.killing&&!live.stoppingProc)live.silence=fresh
  if(result.ok)chatViews.noteUser(id,shown)
  return result
}
/** 挂起时也给：那会儿照样会说完一轮、照样要存盘，拿不到续接号存成空的，会话一关就接不回上下文 */
export function botAgentSessionState(id:string):{resumeId?:string;cli:string;accountId?:string}|null {
  const l=sessions.get(id);return l?.rec.owner==='bot'&&(botSessionCurrent(id)||botSessionParked(id))?{resumeId:l.rec.resumeId,cli:l.rec.cli,accountId:l.rec.accountId}:null
}
/** Bot 派出去的队伍还没收尾：确认卡开着或人正在起来、收件箱里有没投的、正在处理成员交上来的活、名下有人没收尾。
 *  窗格卸下时据此决定会话是停掉还是挂着等它回来（projectBot/toolConversation.ts） */
export function botAgentCrewOpen(id:string):boolean {
  const live=sessions.get(id)
  if(!live||live.rec.owner!=='bot')return false
  return botSessionHeld(id)||nextInboxDue(live.inbox)!==undefined||onTeamTurn(live)||hasOpenReport(id)
}
export const botAgentBackgroundOpen=(id:string):boolean=>botBackgroundOpen(sessions.get(id),agentSessionTurnInFlight(id))
/** Bot 换了窗格（切视图 / 换空间 / 关掉再打开）：会话记着的窗格跟着换，挂起期间攒下的交付这时投 */
export function botAgentResumed(id:string,pane:{leafId:string;nodeId?:string}):void {
  const live=sessions.get(id)
  if(!live||live.rec.owner!=='bot')return
  live.rec={...live.rec,agentLeafId:pane.leafId,agentNodeId:pane.nodeId}
  briefPusher.touch(live.wcId)
  const due=nextInboxDue(live.inbox)
  if(due!==undefined)scheduleInboxFlush(live,due-Date.now())
}
export function resolveBotAgentApproval(senderId:number,id:string,approvalId:unknown,decision:unknown,scope:unknown):{ok:boolean} {
  const live=sessions.get(id),aid=typeof approvalId==='string'?approvalId:''
  if(!live||live.rec.owner!=='bot'||!mayControlBotSession(id,senderId)||live.turnOrigin!=='desk')return {ok:false}
  const d=decision==='allow'?'allow':'deny',sc=scope==='session-edits'?'session-edits':'once'
  // Match the pending approval in this actual native view before touching the global hook table.
  const pending=readChatView(id)?.pending?.approvalId===aid
  if(!pending)return {ok:false}
  return {ok:resolveApprovalGlobal(aid,d,'')||resolvePrompt(id,aid,d,sc)||!!live.acp?.resolveApproval(aid,d)}
}
export function answerBotAgentCard(senderId:number,id:string,cardId:string,status:unknown,answer:unknown,passcode?:unknown):{ok:boolean} {
  const live=sessions.get(id),card=pendingCardOf(id)
  if(!live||live.rec.owner!=='bot'||!mayControlBotSession(id,senderId)||!card||card.id!==cardId||!['answered','cancelled'].includes(String(status)))return {ok:false}
  let value:CardAnswer|undefined
  if(status==='answered'){const checked=validateAnswer(card,answer);if(!checked.ok)return {ok:false};value=checked.value}
  const paid=card.kind==='confirm'&&!!(card.body as {pay?:unknown}).pay&&status==='answered'&&value&&'accepted' in value&&value.accepted
  if(paid&&!spendAuth().status().grantUntil)return {ok:false}
  const ids=status==='answered'?pickedAttachIds(card,value):[]
  if(ids.length){const installed=listPlugins();const eligible=ids.filter(id=>attachEligibility(installed.find(p=>p.id===id),{card:true}).kind!==null);if(eligible.length)attachToLive(live,eligible,installed)}
  return deliverCardAnswer(live,card.id,status as 'answered'|'cancelled',value,cardReplyText(card,status as 'answered'|'cancelled',value,cardHumanText(card,status as 'answered'|'cancelled',value,tm)),'desk')
}
