import {TemporaryCommandRows} from './CloudTestEvidence'
import { preservedComposerLifetime } from './preservedComposer.ts'
import { editManagedGlobals, managedPaneConfig, type PaneConfigTicket } from './managedPaneConfig.ts'
import { roomSendController } from '../teamspace/tasks/roomSendController.ts'
import { handoffScopes } from '../teamspace/tasks/handoffScope.ts'
import { preparePaneStart } from './paneStartPrep.ts'
import { RoomReviewDraftShelf } from './RoomReviewDraftShelf'
import { attachRoomReviewDrafts } from './roomReviewDraftView.ts'
import { isReviewDraftEvent } from '../../../../shared/roomReviewDraft.ts'
import { isBuiltinAgentId } from '../../../../shared/agentIds.ts'
import { revokeHandoffScope } from '../teamspace/tasks/handoffScope.ts'
import { composerHistory, composerSuggestion } from './composerAssist'
import { TaskQuickBar } from '../teamspace/tasks/TaskQuickBar.tsx'
import { useMentionChats } from '../assistant/useMentionChats'
import { appendMentions, drainMentions, onMentionInbox } from '../assistant/mentionInbox'
import { resolveMentions, splitUserText, stripHostMarkers, toMentionRef } from '../../../../shared/assistantMention.ts'
import {recoveryRegistry} from '../../runtime/rendererRecovery'
import {useRecoveryState} from '../../runtime/useRecoveryState'
import { useAttachments, type AttachmentItem } from './useAttachments'
import { AttachmentChips } from './AttachmentChips'
import { ComposerShelf } from './ComposerShelf'
import { registerPathDropTarget } from './attachDropTargets'
import { useImageRefs } from './useImageRefs'
import { hoistCommand } from './imageRefs.ts'
import { usedSentRefs } from './sentRefs.ts'
import { imageRefNames } from '../../../../shared/refTokens.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { insertRefs } from './pasteText'
import { useComposerPaste } from './useComposerPaste'
import { commitComposerInsert } from './composerCaret'
import { startupAttachmentMessage } from './startupImages'
import { rememberPayload, rememberSent, restoreUnsent, takeSentPayload } from './unsentRestore'
import type { RetryExtras } from './retry.ts'
import { composeAttachmentPayload, type SentFile } from '../../../../shared/attachments.ts'
import { HistoryPanel } from './HistoryPanel'
import { goalFromAsk } from '../../../../shared/turnGoal'
import { createIslandResultCollector, putIslandResult, dropIslandResult } from '../status/islandResults'
import { applyChatSignal, backgroundMarkFor, createBackgroundGrace, expireBackgroundGrace, retireChatSession, type BackgroundGrace } from '../notify/backgroundNotice'
import { insertVoiceAtSelection } from '../voice/voiceTarget'
import { enqueueFailNotice, useMainQueue, type MirrorOut, type SendDraft, type SendMeta } from './useMainQueue'
import { ComposerInput, focusComposerEnd, type ComposerInputElement } from './ComposerInput'
import { registerInputFocus } from '../../store/inputFocusTargets.ts'
import { appendDraftText, emptyDraftTarget, registerDraftTarget } from '../../store/draftTargets.ts'
import { ReferenceHover } from './ReferencePreview'
import { ChatStatusIcon } from './ChatStatusIcon'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { StartupModelPicker } from './StartupModelPicker'
import { startupParams, type StartupChoice } from './startupParams'
import { startupCloudAllowed } from './startupCloud'
import { startupChoiceFor } from './lastChoice'
import { claimFirstSend, type FirstSendClaim } from '../../store/pendingFirstSend'
import { effortLabel } from './effortLabel'
import { reusableModelId, type LastModelChoice } from '../../../../shared/lastModelChoice.ts'
import { StartupSandboxButton } from './StartupSandboxButton'
import { defaultStartupSandbox, noteStartupApprovalChoice, noteStartupSandboxChoice, startupSandboxParams } from './startupSandbox'
import { usePrefsLive } from '../../prefsLive'
// 通用 AI CLI 对话节点：空态起会话 + 对话态。
//
// 空态与对话态是**同一个组件的两个阶段**，不是两个组件——sessionId 一拿到就切阶段，
// 组件本身不重新挂载，事件订阅不会因为切阶段被打断（本文件正文见 task-3-brief.md）。
//
// 空态只做三件事：选 CLI（数据来自 Task 0 的 listClis，只有 detect() 探测到的才显示）、
// 输入首条消息、起会话。对话态渲染交给 Task 4 的 MessageList——事件从 start() 一返回
// 就被喂进归约器，这里只管把 view 状态传下去。
//
// **不允许按 CLI 名字分支**：CLI 选项、它的能力声明，全部来自 listClis() 原样透传的
// CliInfo，选项按钮只认 id/displayName，不认「是不是 claude」。
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useMemo, useSyncExternalStore} from 'react'
import { createPortal } from 'react-dom'
import type {
  AgentApprovalHookStatus,
  AgentChatStartParams,
  AgentChatStartResult,
  ApprovalScope,
  ChatEvent,
  ChatModelOption,
  CliInfo,
  EnqueueResult
} from '../../../../shared/agentChat.ts'
import { assistantHistKey } from '../assistant/assistantConv.ts'
import { noteAssistantReply, onAssistantMenu } from '../assistant/assistantUi.ts'
import { ensureAssistantChat } from '../assistant/assistantChat.ts'
import { assistantCliChoices, readAssistantCli, writeAssistantCli } from '../assistant/assistantCli.ts'
import { AssistantEmpty, assistantMenuItems, modelMenuItems } from '../assistant/AssistantChatParts'
import { createChatReducer, type ChatView, type Turn } from './reduce.ts'
import { coalescible, createViewFlusher, type ViewFlusher } from './viewFlush.ts'
import { chatFlushMs } from './chatRate.ts'
import { canvasMoving, subscribeCanvasMotion } from '../canvas/canvasMotion'
import { mergeUserMessages, turnCursor, type SentMessage } from './userMessages.ts'
import { askingOf } from './asking.ts'
import { pausedCardOf } from './cardPauseView.ts'
import { AgentSwitchBar, HandoffDividerLine } from './AgentSwitch'
import { DispatchBar, DispatchRows } from './DispatchTask'
import { useDispatch } from './useDispatch.ts'
import { dispatchFull, dispatchPicks, placeRows } from './dispatchModel.ts'
import { isDispatchKey } from '../../../../shared/dispatchTask.ts'
import { dividersBySeq, heldBy, idleTakeover, stagedPicks, switchEffect, switchOffered, switchStartParams, usedRun } from './agentSwitchModel.ts'
import { currentRun, isSwitchCli, type SwitchCli, type AgentRuns } from '../../../../shared/agentRuns.ts'
import { trimForSave, settleOnLoad, contextLostOf, preserveBeforeStart } from './history.ts'
import { nextSeq } from '../../../../shared/historyArchive.ts'
import { isPreparingStartup, startupPhaseOf, canSubmitStartup } from './startupPhase.ts'
import { pickNewPaneCli, readLastCli, resolveConversationCli, switchedOffAgent, writeLastCli } from './pickCli.ts'
import { chosenAcpAgents, excludeUnchosenAcp, markAcpChosen } from './chosenAcp.ts'
import { chipModelInputs, usesApprovalHookFile } from './toolbarModel.ts'
import { knownModelLabel } from '../../../../shared/modelBadge.ts'
import { publishChatLive } from './chatLive.ts'
import { splitHeadText } from '../workspace/nodeTitle.ts'
import { agentFaceText } from '../../ui/AgentAvatar'
import type { ApprovalDecision } from './ApprovalCard'
import { RulesNoteContext } from './RulesSyncNotes'
import type { RulesSyncNote } from '../../../../shared/rulesSync'
import { MessageList, type DistillProps } from './MessageList'
import { TurnOutputs } from './TurnOutputsButton'
import { outputsForConversation } from './turnOutputs.ts'
import { PlanCard } from './PlanCard'
import { RestoredBanner } from './RestoredBanner'
import { EmptySlogan } from './EmptySlogan'
import { StarterChips, openPhoneSettings, useGuide, bumpGuide } from './StarterChips'
import { starterChips, bumpStarterSent, type StarterChip, type StarterKey } from '../../../../shared/guideState'
import { ContinueBar } from './ContinueBar'
import { PluginPanel } from '../plugins/PluginPanel'
import { ChatToolbar } from './ChatToolbar'
import { pluginChatDeps, attachPlugins, detachPlugin, acceptPluginRev, chatStarting, markChatStarting, PLUGIN_STARTING, type AttachResult } from './pluginChatActions'
import { PluginBadgeBar, PluginNoteLine, confirmRemovePlugin, usePluginNote } from './PluginBadgeBar'
import { runningPluginIds } from './pluginBadges'
import { pluginAgentOf, pluginStatesForCli } from './pluginStatesForCli.ts'
import { DockActivityContext } from './DockActivityContext'
import { PlanSidePanelContext } from './PlanSideContext'
import { PaneAsideContext } from './PaneAsideContext'
import { PLAN_WRITE_RPC } from './planSide'
import type { ChatPluginState } from '../../../../shared/chatPlugin'
import { pickedAttachIds, attachLines, runCardAttach, attachableInfo } from './cardAttach'
import type { RejectedAttachResult } from './CardRejectedAttach'
import type { CardAttachInfo } from './CardView.tsx'
import { openPluginForChat, movePluginToCanvas, dockPluginBackConfirmed, useMovedOnCanvas } from './pluginPanelEntry'
import { panelBusyKey } from '../plugins/panelBusy'
import { busyRemoveLine, confirmPanelInterrupt } from '../plugins/panelBusyConfirm'
import {RoleSafetyPanel} from './RoleSafetyPanel'
import { NewChatRoleCards } from './NewChatRoleCards'
import type { RoleParameterPatch } from '../../../../shared/roleParameterPatch'
import type { PersonalRoleSessionChange } from './PersonalRoleSessionEditor'
import { canOpenPersonalSibling, canShowPersonalRoles, isManualPersonalPane, isUnstartedPersonalRolePane, personalRenewal } from './personalRoleEntry'
import { personalRoleDrafts, personalStartChoice, resolvePersonalRoleStart } from './personalRoleDraft.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { SendIcon, ChevronDownIcon, CloseIcon, DictIcon, SparkleIcon, ClockIcon, PhoneIcon } from '../../ui/Icons'
import { BranchBadge } from './BranchBadge'
import { EngineSetupPanel } from './EngineSetupPanel'
import { CLI_SETUP_CHANGED, announceCliSetupChanged } from './cliSetupSignal'
import { listenSetupRecheck } from './setupRecheck'
import type { HarnessId, PluginInfo } from '../../../../shared/types'
import { probeOmp, type AuthProbe } from './ompAuthProbe'
import { acpSendGate, acpUnsettled, noteAcpListed, probeAcp, type AcpAsk } from './acpAuthProbe'
import { authProbeFor, runAuthProbe } from './authProbe'
import { recheckLater } from './authRecheck'
import { authUnread, bannerEntryOf, probeCliAuth, showSetupEntries, type BannerEntry } from './setupEntries'
import { autoOpenAfterProbe, readAutoOpened, setupEntryOf, shouldAutoOpenSetup } from './setupAutoOpen'
import { assistantMenuHint, cliMenuRows, initMenuProbeCacheReset, peekMenuProbesForChat, probeMenuForChat, watchMenuAcp } from './cliMenuStatus'
import { cliMenuItemBase, foldMoreAgents } from './cliMenuItems'
import { ChatSetupBanner, useHeldSetupBanner } from './ChatSetupBanner'
import { SessionAuthBanner } from './SessionAuthBanner'
import { ompProviderFromSelector } from '../../../../shared/ompProvider'
import { clearOmpQuotaFocus, setOmpQuotaFocus } from '../quota/ompProviderPreference'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../ui/CanvasContextMenu'
import { VoiceButton } from '../voice/VoiceButton'
import { DesktopLink, useDesktopItem } from '../desktop/DesktopEntry'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { cardReplyText, type CardAnswer, type ChatCard } from '../../../../shared/chatCard.ts'
import { ConversationShelfContext } from './conversationShelfFeed'
import { historyPluginIds } from '../../../../shared/conversationShelf.ts'
import { execPluginId as verifiedPluginOf } from '../../../../shared/pluginTools.ts'
import { listenDispatch,linkDispatchQuestion } from './shelfDispatchBus'
import { subscribeTurnOutputs } from './turnOutputs.ts'
import { cardHumanText } from './cardHuman.ts'
import { TeamCardContext } from './TeamCardContext.ts'
import { parseTeamCommand, teamCommandMessage } from '../../../../shared/teamCommand.ts'
import {showBotEntry} from '../projectBot/entry'
import { ChatNewMenu } from './ChatNewMenu'
import {legacyCardAction,newCollaborationTarget} from '../projectBot/collaborationRoute'
import { topFrameOf } from '../canvas/teamMode'
import { serializeCurrentCanvas } from '../../store/canvas/persist'
import { ComposerActions } from './ComposerActions'
import { useComposerDict } from './useComposerDict'
import { useSlashPicker, SlashList } from './SlashPicker'
import { noteSubmitted, noteRunning, forgetPty } from '../gantt/collector'
import { snapshotName } from '../gantt/sessionName'
import { collectLeaves } from '../../layout'
// 卡片材质先于 agentChat.css：同等特异度下，各卡片自己的规则（内边距、字号）要盖过通用外壳
import './chatCard.css'
import './agentChat.css'
import { isSendKey, shouldPreventDefault } from './sendKey'
import { addChip, dropChip, expandChips, type DictChip } from './chips.ts'
import { usePaneHydrated } from '../workspace/paneVisibility'
import { useComposerClearance } from './composerClearance'
import { chatSummaryFrom, chatTitleFrom, formatStart, titleSourceText } from './chatTitle.ts'
import { publishChatTitle } from './chatTitles.ts'
import { SummaryTimeline } from './SummaryTimeline'
import { appendSummaryNode, canDistillWith, currentSummary, distillFailView, normalizeSummaryNodes, summaryTimeline, type SummaryNode, type TimelineEntry } from '../../../../shared/summaryNodes.ts'
import { PaneHeadSlotContext } from './PaneHeadSlotContext'
import { roleText } from '../../roleText'
import { useAccounts } from '../accounts/useAccounts'
import { AccountNotice } from '../accounts/AccountPill'
import { AccountAvatarMenu } from '../accounts/AccountAvatarMenu'
import { showOwnerMenu } from '../accounts/ownerMenu'
import { publishBoundOwner } from '../accounts/boundOwner'
import { resolveConversationAccount, type ConversationAccount } from '../../../../shared/accounts.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { createCrewWait, crewStillOut, type CrewWait } from '../team/crewWait'
import { getTeamBriefs, subscribeTeamBriefs, useInboxHeld } from '../team/useTeamBriefs'
import { watchUnwatched } from '../team/unwatchedNudge'
import { isPluginRoleId } from '../team/pluginRoles'
import { PopExit } from '../../ui/PopExit'


// 会话刚起、任何事件都还没到达时 view 是 null（onEvent 至少要等第一个事件才会 setView）。
// 这段真空期用户已经能看到自己刚发的那条消息，不能因为 view 还是 null 就整屏空白——
// busy 给 true 是合理的默认值：start() 已经 resolve、进程正在跑，只是还没吐出第一个事件。
/** 「3 分钟前 / 2 小时前 / 8月19日」。孤儿记录列表用 —— 精确到秒没有意义，
 *  人要判断的是「这是不是我刚才那个」。 */
const EMPTY_VIEW: ChatView = { model: null, plan: null, quotas: [], turns: [], pending: null, notices: [], usage: null, costUsd: undefined, busy: true, background: [], retry: null, plugins: [], pluginRev: -1 }
/** pane 上没有插件时 selector 的兜底：模块级同一个数组，不在 selector 里新建（zustand 用 Object.is，新数组 = 每次都重渲染） */
const NO_PLUGINS: readonly string[] = []
/** 徽标条的兜底常量（同上：模块级，不在渲染里新建）——空态没有会话状态、也没有「正被调用」的插件 */
const NO_PLUGIN_STATES: readonly ChatPluginState[] = []
const NO_RUNNING: ReadonlySet<string> = new Set()

// 某个对话里完成了 CLI 配置 / 关掉了空态授权面板 → 正显示渐进式配置入口的空对话据此重查状态（2026-10-25）。
// 事件名与广播在 ./cliSetupSignal.ts（首启 C 期任务 4：首启 A 屏也发同一个信号）
/** 摘要节点没写进存档时再试几次、隔多久（毫秒）：等的是这段对话的第一次存盘，正常一两秒内就有 */
const SUMMARY_SAVE_TRIES = 5
const SUMMARY_SAVE_RETRY_MS = 3000

/** 选择器里拼的 `批次|发起会话` 拆回 start 参数（空的不带） */
function teamLinkParams(link: string): { batchId?: string; parentId?: string } {
  const [batchId, parentId] = link.split('|')
  return { ...(batchId ? { batchId } : {}), ...(parentId ? { parentId } : {}) }
}

/** 起手句的小图标（起步项目空对话）：做点东西 = 闪光、每天早上 = 时钟、在手机上用 = 手机 */
const STARTER_ICON: Record<StarterKey, JSX.Element> = {
  'chat.starter.pomodoro': <SparkleIcon size={14} />,
  'chat.starter.typeset': <SparkleIcon size={14} />,
  'chat.starter.everyMorning': <ClockIcon size={14} />,
  'chat.starter.phone': <PhoneIcon size={14} />
}

export function AgentChatView({
  cwd,
  tabId,
  leafId
}: {
  cwd: string
  tabId: string
  leafId: string
}): JSX.Element {
  const tr = useT()
  const [planOpen, setPlanOpen] = useState(false)
  // 执行清单「查看详情」弹窗（Task 8 修补轮）：默认选中这份对话的清单（planId，Ruling 22 ①）；从工作栏清单页点开的（shelf）
  // 焦点进弹窗的 ×、Esc 先关弹窗、关了焦点回到工作栏的「查看详情」（I-2 / M-2）。planTick：弹窗里改了清单（撤回完成 / 追加…）
  // 当场让 PlanCard 重读，旁边的紧凑列表与窄轨数字不等关弹窗才变（M-5）。
  const [planPick, setPlanPick] = useState<{ planId?: string; shelf: boolean }>({ shelf: false })
  const [planTick, setPlanTick] = useState(0)
  const planCloseRef = useRef<HTMLButtonElement>(null)
  const planReturn = useRef<HTMLElement | null>(null)
  // 弹窗开着：最大化时工作栏的槽落到 pane 之下（paneAside.ts asideStyle 的 underModal），弹窗、遮罩和 × 都不被工作栏盖住。
  // layout effect：与弹窗同一帧生效，不留一帧被盖住
  const paneAside = useContext(PaneAsideContext)
  useLayoutEffect(() => {
    if (!planOpen) return
    paneAside.setUnderModal(true)
    return () => paneAside.setUnderModal(false)
  }, [planOpen, paneAside])
  useLayoutEffect(() => {
    if (planOpen && planPick.shelf) planCloseRef.current?.focus({ preventScroll: true })
  }, [planOpen, planPick])
  const panelProjectId = useStore((s) => s.tabs.find((tab) => tab.id === tabId)?.projectId ?? null)
  /** 这段对话在不在首启建的起步项目里（首启 C 期任务 11）：在的话空态固定「说吧，我在」＋ 起手句，信息行写项目名。回的是 store 里那个对象（引用稳定） */
  const starterProject = useStore((s) => {
    const pid = s.tabs.find((tab) => tab.id === tabId)?.projectId
    const p = pid ? s.projects.find((x) => x.id === pid) : undefined
    return p?.builtin === 'starter' ? p : null
  })
  // 会话建立后把 sessionId 写回这个 leaf 的 PaneState——killPanePty（store/shared.ts）
  // 关闭节点时只认 store 里的这份，组件本地的 useState 它够不着（2026-08-15 审查
  // Important：不写回的话，关掉一个正在跑的 agent 节点不会停底层 CLI 进程，会话会在
  // 主进程那边无人看管地空转到 15 分钟空闲回收阈值，期间可能仍在花 token）。
  const setAgentSessionId = useStore((s) => s.setAgentSessionId)
  const setAgentResumeId = useStore((s) => s.setAgentResumeId)
  const setAgentPluginIds = useStore((s) => s.setAgentPluginIds)
  // 上次关掉这个节点时留下的 CLI 会话 id（随 canvas.json 落盘）。有它就说明这个节点
  // 之前聊过，起会话时带上 → 模型接得住上次的上下文。**从 store 现读**而不是存进
  /** 这个 leaf 在画布上对应的节点 id，**它才是跨重启稳定的那个**。
   *
   *  聊天记录原本按 leafId 存，而 `uid()` 是 `前缀-序号-随机`、persist 落盘时
   *  又 `delete copy.leafId` —— **leafId 每次重启都是新的**，于是重开软件后
   *  每个节点都读不到自己的历史（2026-08-20 实测：6 个恢复出来的 agent 节点
   *  一个都读不到，而磁盘上躺着 7 份记录）。agentHistory.ts 里那句
   *  「leafId 随 canvas.json 落盘、跨重启稳定」是错的。
   *
   *  画布节点 id（`cnode-…`）随 canvas.json 一起落盘，重启后原样回来，
   *  正是用户要的「一个模块和一个画布 ID 绑定，进去直接加载之前的对话」。
   *
   *  分屏模式下这个 leaf 可能没有画布节点 —— 那时退回 leafId：
   *  分屏布局本来就不跨重启保留，稳不稳定无所谓。 */
  const histKey = useStore((s) => {
    // 个人助理的对话没有画布节点：每段对话一个存档名（pane.assistantChatKey），「当前」那段记在本机，重启后接着它（assistantConv.ts）
    const own = s.tabs.find((t) => t.id === tabId) ? collectLeaves(s.tabs.find((t) => t.id === tabId)!.root).find((l) => l.id === leafId)?.pane : undefined
    if (own?.kind === 'agent' && own.owner === 'assistant') return assistantHistKey(own)
    for (const f of s.canvas.frames) {
      const n = f.nodes.find((x) => x.leafId === leafId)
      // **chatId 优先**：点过「新对话」的节点挂着新的一段，没点过的就是节点自己
      if (n) return n.chatId ?? n.id
    }
    // 分屏里点侧栏历史行新开的对话：没有节点，存档名就是 pane.historyKey（其余没有节点的分屏对话仍按 leafId）
    if (own?.kind === 'agent' && own.historyKey) return own.historyKey
    return leafId
  })

  /** 这个 leaf 对应的画布节点，拼成 `frameId|nodeId`。
   *  **返回字符串不返回对象** —— zustand 按 Object.is 比较，
   *  每次给个新对象就是每次都重渲染。 */
  const nodeRef = useStore((s) => {
    for (const f of s.canvas.frames) {
      const n = f.nodes.find((x) => x.leafId === leafId)
      if (n) return `${f.id}|${n.id}`
    }
    return ''
  })
  // A suggestion resolves its own leaf/project, never the globally selected neighbour.
  const teamFrame = useStore((s) => {
    const fid=nodeRef.split('|')[0], top=fid?topFrameOf(s.canvas.frames,fid):null
    if(fid&&!top?.projectId)return ''
    const target=newCollaborationTarget(panelProjectId,top)
    return target?JSON.stringify([target.projectId,target.frameId||'',!!top?.teamMode]):''
  })
  const teamCard=useMemo(()=>{
    const [projectId,frameId,enabled]=teamFrame?JSON.parse(teamFrame):['','',false]
    const mode=legacyCardAction(enabled)
    return {available:!!projectId && (mode==='open-bot'||!!frameId), mode, open:(goal?:string)=>{
      if(!projectId)return
      if(mode==='open-bot')showBotEntry({projectId,...(frameId?{frameId}:{}),...(goal?{initialGoal:goal}:{})})
      else if(mode==='old-opt-in' && frameId)useStore.getState().toggleTeamMode(frameId,true)
    }}
  },[teamFrame])
  const viewMode = useStore((s) => s.viewMode)

  // 本地 state：它由 session.ready 事件写回 store，两处各存一份必然会不同步。
  const savedResumeId = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.resumeId : undefined
  })
  /** resumeId 的签发者。**归属从它推，不从 lastUsed 猜**（2026-09-04 事故的正解）。
   *  老数据没有 → 下面挑 CLI 的 effect 会查磁盘补上。 */
  const savedResumeCli = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.resumeCli : undefined
  })
  /** 这个对话 pane 上记的账号（多账号）：空态显式选的 / 起会话时绑定的 */
  const paneAccountId = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.accountId : undefined
  })
  const accountsState = useAccounts()
  /** 启动分批（paneVisibility.usePaneHydrated）：看不见的节点排队再读历史 / 查登录 / 读执行清单。
   *  有活会话（团队派活、定时任务、手机发来的都会写 pane.sessionId）或本身是定时任务的，当场加载。 */
  const hydrateUrgent = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const p = tab ? collectLeaves(tab.root).find((l) => l.id === leafId)?.pane : undefined
    return p?.kind === 'agent' && (!!p.sessionId || p.owner === 'schedule' || (!!p.initialMessage && isDispatchKey(p.historyKey)))
  })
  const hydrated = usePaneHydrated(hydrateUrgent)
  const snapshotAt = useRef<{key:string;roleId?:string;blocked?:boolean}|null>(null)
  const [historyLoadedKey,setHistoryLoadedKey]=useState<string|null>(null)
  // Saved turns paint the history; the native resume ID alone doesn't contain that transcript.
  // `crew` = 这段对话派过人：派活那一轮可能早就不在这一窗里了，「协作」页靠它认
  // `model` = 这段对话上轮用的模型（存档里记的，2026-12-14：重开时默认用它，见 lastChoice.ts）
  const [restored, setRestored] = useState<{ turns: Turn[]; resumeId: string | null; resumeCli: string | null; crew?: boolean; model?: string | null; /** 换过 agent 的对话才有 */ agentRuns?: AgentRuns }>({
    turns: [], resumeId: null, resumeCli: null
  })
  useEffect(() => {
    if (!hydrated) return
    let alive = true
    void window.api.agentChat
      .loadHistory(histKey)
      .then((h) => {
        if (!alive) return
        snapshotAt.current = h.hasPersonalRoleSnapshot
          ? {key: histKey, roleId: h.personalRoleSnapshotRoleId, blocked: h.personalRoleRestoreBlocked}
          : null
        setRestored({turns: settleOnLoad(h.turns as Turn[]), resumeId: h.resumeId, resumeCli: h.resumeCli, crew: h.crew, model: h.model, agentRuns: h.agentRuns})
        setStartedAt(h.startedAt ?? null)
        setSummaryNodes(normalizeSummaryNodes(h.summaryNodes))
        setHistoryLoadedKey(histKey)
        if (h.personalRoleRestoreBlocked) setStartError(tr('chat.view.personalRoleRestoreBlocked'))
      })
      // A transient IPC error is not proof that there was no scoped history. Preflight retries the read.
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // **依赖是 histKey 不是 leafId** —— 画布节点挂上/摘掉时 histKey 会变
    // （摘掉时退回 leafId），那时要按新的 key 重读一次。hydrated 只会 false → true 一次
  }, [histKey, hydrated])

  /** 这个节点是不是团队派生的。决定它进不进状态系统（灵动岛 / 铃铛 / 提示音）。 */
  /** 这个节点是不是一次定时任务运行（后台标签页，主进程在 `schedule:fire` 里给定边界）。
   *  是的话：身份带 owner:'schedule' + runId，能力边界原样用主进程给的那份，「先问再做」一律关
   *  （无人值守，模型停下来等回复就是白占名额，直到超时）。 */
  const schedulePane = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return null
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    const p = leaf?.pane
    return p?.kind === 'agent' && p.owner === 'schedule' && p.scheduleRunId ? p : null
  })
  /** 这个节点是不是个人助理的对话（主进程按 owner:'assistant' 覆盖 cwd / 权限 / 系统提示；无痕由这里报上去） */
  const assistantPane = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const p = tab ? collectLeaves(tab.root).find((l) => l.id === leafId)?.pane : undefined
    return p?.kind === 'agent' && p.owner === 'assistant' ? (p.assistantIncognito ? 'incognito' : 'normal') : null
  })
  const mentionSrc = useMentionChats(!!assistantPane)
  // 右键「在助理里提到」放进来的 @标签：输入框挂载时 / 收到通知时取走，接到现有文字后面（助理面板关着时输入框没挂载，所以是先放着、挂载后取）
  useEffect(() => {
    if (!assistantPane) return
    const take = (): void => {
      const labels = drainMentions()
      if (!labels.length) return
      setText((cur: string) => appendMentions(cur, labels))
      requestAnimationFrame(() => emptyTaRef.current?.focus())
    }
    take()
    return onMentionInbox(take)
  }, [assistantPane]) // eslint-disable-line react-hooks/exhaustive-deps
  /** 助理这段对话的存档名（pane.assistantChatKey）：随 start 自报，主进程据此把「读过外部内容」等标记跨进程落盘 */
  const assistantChatKey = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const p = tab ? collectLeaves(tab.root).find((l) => l.id === leafId)?.pane : undefined
    return p?.kind === 'agent' && p.owner === 'assistant' ? p.assistantChatKey : undefined
  })
  const roleDraftOrigin = useStore((s) => {
    const tab = s.tabs.find(t => t.id === tabId)
    const pane = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
    return isManualPersonalPane(pane) ? 'manual' : isUnstartedPersonalRolePane(pane) ? 'restored' : undefined
  })
  const manualRoleChoice = roleDraftOrigin === 'manual'
  const isTeamOwned = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return false
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' && leaf.pane.owner === 'team'
  })
  /** 派活时定下的角色名。跟 isTeamOwned 一起交给主进程存着 —— **不能只留在 pane 上**，
   *  节点关掉 pane 就没了，而进程还在跑，面板会认不出它是谁（见 SessionRecord.owner）。 */
  const teamRole = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.role : undefined
  })
  /** 批次 id 与发起会话（任务树用），同 teamRole 交给主进程存着；主进程会重新核对。
   *  拼成一个字符串选出来，避免每次渲染都返回新对象 */
  const teamLink = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return ''
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' && leaf.pane.owner === 'team' ? `${leaf.pane.teamBatchId ?? ''}|${leaf.pane.teamParentId ?? ''}` : ''
  })
  /** 派给这个成员的活（P2 消息账本的 assign），序列化成字符串选出来，理由同 teamLink */
  const teamAssign = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return ''
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' && leaf.pane.owner === 'team' && leaf.pane.teamAssign ? JSON.stringify(leaf.pane.teamAssign) : ''
  })
  /** 派活时给这个成员指定的模型（只对 pane.cli 那家有效） */
  const teamModel = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' && leaf.pane.owner === 'team' ? leaf.pane.model : undefined
  })
  /** 派活塞进来的首条任务。**同样从 store 现读** —— 理由同 savedResumeId。 */
  const initialMessage = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.initialMessage : undefined
  })
  /** 首条消息预填（只进输入框，不发）。同样从 store 现读。 */
  const draft = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.draft : undefined
  })
  /** 这个节点指定了用哪个 CLI 吗（从「插件」选项卡开出来的会指定）。
   *  缺省 undefined = 沿用既有行为，自己挑第一个可用的。 */
  /** 这个面板选的角色。**订阅它**（不是读一次快照）—— 换角色要立刻反映到
   *  下一次 spawn，而换角色本身会重开会话，组件不重挂载。 */
  const roleId = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const leaf = tab && collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.roleId : undefined
  })
  /** 新建这次会话时选的场景包 id（限定技能范围，可选）。每次起会话（含画布重启恢复后的那次）
   *  都送给 agentChat:start 一次；它会落盘——见 layout.ts 的 pane.scenarioPackId 注释（终审 Important#1）。 */
  const scenarioPackId = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const leaf = tab && collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.scenarioPackId : undefined
  })
  /** 这个面板的会话落在哪棵 worktree。**同样订阅** —— 第一次起会话时才建出来，
   *  建完工具栏的目录/徽标要立刻跟着变。
   *  （对象引用来自 pane，值不变时 setAgentWorktree 不造新对象，不会白重渲染。） */
  const worktree = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const leaf = tab && collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.worktree : undefined
  })
  const roles = useStore((s) => s.roles)
  const setAgentRole = useStore((s) => s.setAgentRole)
  const setAgentWorktree = useStore((s) => s.setAgentWorktree)
  /** 真正起会话的目录：有 worktree 就是它，否则项目目录 */
  const effectiveCwd = worktree ? `${cwd}/${worktree.relPath}` : cwd
  const requestConfirm = useStore((s) => s.requestConfirm)
  /** 角色契约原文。**找不到那个 id 就当没角色** —— 用户可能把它删了，
   *  拿一个不存在的 id 去起会话不该硬失败。 */
  const role = roles.find((r) => r.id === roleId)
  /** 角色的能力意图。**和契约不同，它恢复会话时也要带** ——
   *  契约走系统提示（`--resume` 不重放），而能力边界是 CLI 层的强制规则。 */
  const roleBounds = schedulePane?.bounds ?? (role && (role.caps || role.raw) ? { caps: role.caps, raw: role.raw } : undefined)

  const pinnedCli = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.cli : undefined
  })
  /** 这次会话要带的插件（可以同时带多个，P2）。透传给主进程决定工具面。selector 返回 pane 上的原数组（setter 内容相同就返回原数组），不新建——否则每次渲染都是新引用、无限重渲染 */
  const pluginIds = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.pluginIds : undefined
  }) ?? NO_PLUGINS
  /** 侧面板界面状态（页签关着 / 移到画布，pane.dock）：selector 返回 pane 上的原对象（dockReduce 没变化就返回同一个），不新建 */
  const pluginDock = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab) return undefined
    const leaf = collectLeaves(tab.root).find((l) => l.id === leafId)
    return leaf?.pane.kind === 'agent' ? leaf.pane.dock : undefined
  })
  const applyAgentDock = useStore((s) => s.applyAgentDock)
  // 接插件 / 移除插件的唯一入口绑定（pluginChatActions）：空态 @、工具栏 @、征询卡、兜底入口、徽标菜单「从对话移除」都用这一份
  const deps = useMemo(() => pluginChatDeps({ tabId, leafId, cwd }), [tabId, leafId, cwd])
  // 插件徽标（2026-10-18 起取代空态底栏的「{name} · 已接好」）：会话开起来之前就看得见接了哪些（2026-09-30 傻瓜式引导的初衷不变）。
  // 点徽标 / 菜单「打开面板」、@ 里选已接着的：统一的开面板入口（pluginPanelEntry，P2 Task 13），用户主动 → 窄形态分段也切过去。
  // 「关闭面板」只改 pane.dock（页签 × 同一个动作）；「移到画布」「收回到侧面板」也走 pluginPanelEntry
  const openPluginBadge = useCallback((id: string) => { void openPluginForChat({ tabId, leafId, cwd }, id, undefined, { reveal: true }) }, [tabId, leafId, cwd])
  // 面板「我在忙」（panelBusy.ts，2026-10-19）：徽标菜单的关闭 / 移到画布会卸载停靠的 iframe，面板说在忙就先确认；
  // 插件名从下面 cardPlugins 那份清单取（它定义在后面，经 ref 读，免得 useCallback 依赖提前引用）
  const pluginInfosRef = useRef<readonly PluginInfo[]>([])
  const pluginNameOf = (id: string): string => pluginInfosRef.current.find((p) => p.id === id)?.displayName ?? id
  const closePluginBadge = useCallback((id: string) => confirmPanelInterrupt(panelBusyKey({ dockLeafId: leafId, pluginId: id }), pluginNameOf(id), 'close', tr,
    () => applyAgentDock(tabId, leafId, { k: 'close', id })), [applyAgentDock, tabId, leafId, tr])
  // 取消确认不算「没移成」（回 true，不出 moveFail 那句）
  const movePluginBadge = useCallback((id: string) => new Promise<boolean>((resolve) => confirmPanelInterrupt(panelBusyKey({ dockLeafId: leafId, pluginId: id }), pluginNameOf(id), 'move', tr,
    () => { movePluginToCanvas({ tabId, leafId, cwd }, id).then(resolve, () => resolve(false)) }, () => resolve(true))), [tabId, leafId, cwd, tr])
  const busyRemoveLineOf = useCallback((id: string) => busyRemoveLine(panelBusyKey({ dockLeafId: leafId, pluginId: id }), tr), [leafId, tr])
  const dockBackPluginBadge = useCallback((id: string) => dockPluginBackConfirmed({ tabId, leafId }, id, pluginNameOf(id), tr), [tabId, leafId, tr])
  // 画布上确实存在、属于这条对话的移出节点（徽标带 ↗、菜单出「收回到侧面板」；节点被 × 掉的按「关着」算）
  const pluginsMovedOnCanvas = useMovedOnCanvas(leafId)
  // 空态那一行人话（已移除 / 没移除）；对话态的在 ChatToolbar 底栏
  const [emptyPlugNote, showEmptyPlugNote, clearEmptyPlugNote] = usePluginNote()
  const clearInitialMessage = useStore((s) => s.clearAgentInitialMessage)
  const clearAgentDraft = useStore((s) => s.clearAgentDraft)
  // null = 还没拉回来（探测中）；[] = 拉回来了但一个可用的都没有
  const [clis, setClis] = useState<CliInfo[] | null>(null)
  // 选中的整条 CliInfo（不只是 id）——capabilities 跟着一起存下来，供工具栏用（Task 6）
  const [selected, setSelected] = useRecoveryState<CliInfo | null>('startup:cli:'+leafId,null)
  const [startupDraft, setStartupDraft] = useRecoveryState<{ key: string; choices: LastModelChoice } | null>('startup:choices:'+leafId,null)
  const startupChoices = startupDraft?.key === histKey ? startupDraft.choices : {}
  const livePrefs = usePrefsLive()
  const inheritedModels = useRef<{ key: string; choices?: LastModelChoice } | null>(null)
  // Read the shared, live preferences at birth. A later pick in another pane must not
  // reconfigure one already open, even if it hasn't sent its first message yet.
  useLayoutEffect(() => {
    if (livePrefs && inheritedModels.current?.key !== histKey)
      inheritedModels.current = { key: histKey, choices: livePrefs.lastModelChoice }
  }, [histKey, livePrefs])
  const mayInheritModels = !schedulePane && !isTeamOwned && !savedResumeId
  const newHistory = historyLoadedKey === histKey && !restored.resumeId && !restored.turns.length
  const rememberedModels = (fallback?: LastModelChoice): LastModelChoice | undefined =>
    inheritedModels.current?.key === histKey ? inheritedModels.current.choices : fallback
  const rememberModelPicks = !schedulePane && !isTeamOwned && !roleId && assistantPane !== 'incognito'
  // 重开的对话默认用它自己上轮的模型（只在是同一家 agent、且这类对话本来就记模型时）
  const ownModel = (cliId: string): string | null | undefined => rememberModelPicks && restored.resumeCli === cliId ? restored.model : undefined
  const pageChoice = selected ? startupChoiceFor(selected.id, startupChoices, rememberedModels(livePrefs?.lastModelChoice), mayInheritModels && newHistory, ownModel(selected.id)) : undefined
  const chooseStartup = (cliId: string, choice: StartupChoice, remember = rememberModelPicks): void => {
    setStartupDraft(prev => ({ key: histKey, choices: { ...(prev?.key === histKey ? prev.choices : {}), [cliId]: choice } }))
    if (remember) void window.api.prefs.set('lastModelChoice', { [cliId]: choice }).catch(() => undefined)
  }
  // A preference belongs to this conversation, not the persisted model defaults.
  // 「在哪跑」：新对话选的机器（null = 本机）；首条带 cloudMachine，主进程起会话时再核一遍
  const [startupCloudMachine, setStartupCloudMachine] = useState<string | null>(null)
  // null = 本页没手动选过 → 跟着「AI 对话默认权限档」走（设置 / 首启选择，2026-10-11）
  const [sandboxChoice, setSandboxChoice] = useRecoveryState<string | null>('startup:sandbox:'+leafId,null)
  // TAVO harness 的审批档位：null = 本页没手动选过 → 跟全局设置走（不往 start 里写，主进程读全局）；选过才作为这段对话单独的档位带过去
  const [approvalChoice, setApprovalChoice] = useRecoveryState<'always-ask' | 'write' | 'yolo' | null>('startup:approval:'+leafId,null)
  const [globalApproval, setGlobalApproval] = useState<'always-ask' | 'write' | 'yolo' | null>(null)
  /** 走完首启（firstRunFlow === 'done'）的人才有引导类的东西（起手句、eas.guide.v1 计数）；老用户一条都不出、不读不写 */
  const flowDone = livePrefs?.firstRunFlow === 'done'
  const guide = useGuide()
  /** 起步项目里亲手发了一条：记进 eas.guide.v1（满 5 条之后新空对话不再给起手句） */
  const countStarterSend = (): void => { if (starterProject && flowDone) bumpGuide(bumpStarterSent) }
  const chatPermission = livePrefs?.chatPermission
  const defaultSandbox = livePrefs?.defaultSandbox
  // 依赖整份偏好快照（每次 publishPrefs 都是新对象）：档位页「应用」可能只改了 omp 审批、沙箱和 chatPermission 都没变，
  // 只盯 chatPermission 的话这里的全局审批档会停在旧值
  useEffect(() => {
    if (selected?.id !== 'omp') return
    let alive = true
    void window.api.omp.status().then((st) => { if (alive) setGlobalApproval(st?.approvalMode ?? null) }).catch(() => {})
    return () => { alive = false }
  }, [selected?.id, livePrefs])
  const readOnlyRole = role?.caps?.write === false || schedulePane?.bounds?.caps?.write === false
  // 定时运行：观察档由 readOnlyRole 压成只读沙箱；其余按「只改任务目录」落在 workspace-write，不继承对话的默认权限档
  const sandboxParams = startupSandboxParams(selected?.id, schedulePane ? 'workspace-write' : (sandboxChoice ?? defaultStartupSandbox(chatPermission, defaultSandbox)), readOnlyRole)
  // 页上手动选的沙箱登记出去：助理代发替用户拉起这个对话时照它来（审查 I3，startupSandbox.ts userStartGuards）
  useEffect(() => { noteStartupSandboxChoice(leafId, sandboxChoice); return () => noteStartupSandboxChoice(leafId, null) }, [leafId, sandboxChoice])
  // 同理：页上手动选的审批档位登记出去，手机 / 助理代发替用户拉起这个对话时照它来
  useEffect(() => { noteStartupApprovalChoice(leafId, approvalChoice); return () => noteStartupApprovalChoice(leafId, null) }, [leafId, approvalChoice])


  // CLI 选择改成下拉（原来是一排芯片）。**三种状态仍然都列出来** —— 没装的、
  // 仅终端可用的都要能看见，那是用户第一次打开软件时唯一的「有哪些可选」的信息源。
  const [cliMenuAt, setCliMenuAt] = useState<MenuPoint | null>(null)
  /** 分屏头的「⋯」菜单（历史 / 新对话）：方案 B 把这两个文字按钮收进来 */
  const [moreMenuAt, setMoreMenuAt] = useState<MenuPoint | null>(null)
  /** 打开 agent 下拉的那一下，和设锚点同一批先把缓存里已经回来过的结果设成初值（P2c-1 任务 15 修正第 2 轮）：菜单挂载那一帧就画它，
   *  不画这一屏上次留下的旧结果——旧字会被 SwapText 当退场层画出来（登录完再开会先看到「待登录」淡出）。普通下拉与助理两个入口都走这里 */
  const primeMenuProbes = (): void => setMenuProbes(peekMenuProbesForChat(clis ?? [], selected?.id, acctId))
  const openCliMenu = (e: React.MouseEvent): void => {
    primeMenuProbes()
    setCliMenuAt(menuBelow(e.currentTarget))
  }
  // Selection is the owner of every startup notice; never keep a second stale CLI note.
  const selectionEpoch = useRef(0)
  const selectedIdRef = useRef(selected?.id)
  selectedIdRef.current = selected?.id
  const [discoveryError, setDiscoveryError] = useState<string | null>(null)
  const [refreshingClis, setRefreshingClis] = useState(false)
  const [authRevision, setAuthRevision] = useState(0)
  /** 新 agent（`cli.acp`）重查登录态的计数（P2c-2 任务 4）：只进登录预检那个 effect 的依赖，**不进下面的 rolePickerContext**——那是角色区和模型区的 key，
   *  变一次两处就拆掉重建，没保存的角色草稿、开着的弹层都没了。主进程的推送随时会来，不能让用户什么都没点就丢东西。内置三家的重查照旧加 authRevision，
   *  只有「没读到登录状态」时听到别处配好了也加它：那时发送没拦着，用户可能正写到一半 */
  const [acpRevision, setAcpRevision] = useState(0)
  useSyncExternalStore(personalRoleDrafts.subscribe, () => personalRoleDrafts.revision(leafId,histKey))
  const readSession = (id: string) => {
    const cli=selected?.id??''
    return resolvePersonalRoleStart(roles.find(r=>r.id===id),cli,personalRoleDrafts.read(leafId,histKey,id,cli),pageChoice,startupChoices[cli]?'session':'remembered')
  }
  const personalSlot = manualRoleChoice && selected && !savedResumeId ? personalRoleDrafts.read(leafId,histKey,roleId||'',selected.id) : {}
  const personalSelector = selected ? (manualRoleChoice && !savedResumeId ? readSession(roleId||'').model : pageChoice?.model) : undefined
  const editPaneConfig = async (action: () => void, epoch = ++selectionEpoch.current): Promise<boolean> => {
    // A refresh owns its existing selection epoch; its controlled write must not invalidate itself.
    try {
      await managedPaneConfig.edit(leafId, () => { if (!aliveRef.current || epoch !== selectionEpoch.current) throw Error('stale'); action() })
      return true
    } catch { if (aliveRef.current && epoch === selectionEpoch.current) setStartError(tr('teamTasks.send.error.config')); return false }
  }
  const setPageChoice = (cli:string,c:StartupChoice):void => {
    if(manualRoleChoice && !savedResumeId && (!!roleId || personalSlot.choice || personalSlot.contractOverride!==undefined)){
      personalRoleDrafts.apply(leafId,histKey,roleId||'',cli,{...personalRoleDrafts.read(leafId,histKey,roleId||'',cli),choice:c})
    } else chooseStartup(cli,c)
  }
  /** byHand = 用户在下拉里点的（pickFromMenu）。**标记要和切换同一下记**（P2c-2 任务 4）：切换一落地登录预检的 effect 就可能先跑，
   *  晚一步记，新 agent 这次就只读不查、也不会弹它的面板 */
  const pickCli = async (c: CliInfo, byHand = false): Promise<boolean> => {
    return editPaneConfig(() => {
    if (byHand) { handPickRef.current = c.id; acpAskRef.current = { id: c.id, how: 'check' } }
    selectedIdRef.current = c.id
    // 换之前、换之后有一家是新 agent：按住待发的那条作废，字和附件留在输入框。切换这一帧登录态是空的，补发会绕过待登录拦截、
    // 直接发给新选的那家（再点一次自己也一样）。内置三家互换照旧
    if (c.acp || selectedRef.current?.acp) { setPendingSend(false); acpSendCheckedRef.current = null }
    setSelected(c)
    writeLastCli(c.id)
    if (c.acp) markAcpChosen(c.id)
    setSetupFor(null)
    setAuth(null)
    setAuthChecking(false)
    setAuthRevision(v => v + 1)
    setStartError(null)
    setDiscoveryError(null)
    setRefreshingClis(false)
    })
  }
  const installCli = (c: CliInfo): void => {
    setSetupFor({ cli: c, from: c.available ? 'login' : 'install' })
  }
  /** acpForce = 对新 agent 点了「重新检测」（P2c-2 任务 4）：绕过 60 秒列表缓存（用户刚装好 / 刚卸了），并让紧跟着的登录预检真的重查一次。内置三家不带，同以前 */
  const refreshClis = async (cliId = selectedIdRef.current, acpForce = false): Promise<void> => {
    const epoch = ++selectionEpoch.current
    setRefreshingClis(true)
    setDiscoveryError(null)
    try {
      const list = await (acpForce ? window.api.agentChat.listClis({ fresh: true }) : window.api.agentChat.listClis())
      if (!aliveRef.current || epoch !== selectionEpoch.current) return
      setClis(list)
      const pool = excludeUnchosenAcp(list, chosenAcpAgents())
      const next = cliId ? list.find(c => c.id === cliId) : pool.find(c => c.available && c.chatSupported) ?? pool.find(c => c.chatSupported) ?? pool[0]
      if (next) { if (!await editPaneConfig(() => setSelected(next), epoch)) return }
      else if (cliId) {
        // 不在列表里：新 agent 是没打开（横幅说这个，重新检测能回来），别家才是没检测到
        const off = switchedOffAgent(list, cliId)
        if (!await editPaneConfig(() => setSelected(cur => off ?? (cur ? { ...cur, available: false } : cur)), epoch)) return
        if (!off) setDiscoveryError(tr('chat.view.noCli'))
      }
      if (acpForce && next) acpAskRef.current = { id: next.id, how: 'force' }
      // 新 agent 加它自己的计数，并当场算「检测中」：按住待发的那条要等这次重查的结论，不许抢在它开始之前、拿着上一次的状态补发
      if (next?.acp) { setAuthChecking(true); setAcpRevision(v => v + 1) }
      else setAuthRevision(v => v + 1)
    } catch {
      if (aliveRef.current && epoch === selectionEpoch.current)
        setDiscoveryError(tr('chat.view.detectIncomplete'))
    } finally {
      if (aliveRef.current && epoch === selectionEpoch.current) setRefreshingClis(false)
    }
  }
  // Installing from the persistent setup host does not finish the setup flow:
  // the user may close the login dialog. Refresh availability at the install
  // boundary itself so the card behind it says "待登录", not "未安装".
  useEffect(() => window.api.cliAuth.onInstall((state) => {
    if (state.phase === 'done') void refreshClis(selectedIdRef.current)
  }), [])
  const completeSetup = (cliId: string, model?: string): void => {
    // 新 agent（P2c-2 任务 5）：登录态主进程已经推过，只收面板、让空对话各自再读一眼。不走下面那套——它会加 authRevision，
    // 把角色区、模型区拆掉重建，没保存的角色草稿就没了（规矩见 acpRevision）
    if (setupFor?.cli.acp) { closeStartupSetup(); return }
    announceCliSetupChanged()
    // 配置链路里选中的模型当场写进这一屏的首轮选择：左下角那颗标签立刻显示它，而不是「完成设置后选择模型」
    if (model) setPageChoice(cliId, { model, effort: '' })
    if (selectedIdRef.current !== cliId) return
    setSetupFor(null)
    setAuth(null)
    setAuthRevision((v) => v + 1) // 让模型标签拿到新厂商的清单（否则只剩裸 id）
    void refreshClis(cliId)
  }
  /** 空态授权面板被关掉（× / 点遮罩）：ET 面板里选模型会写默认值但不自己关，关掉时要重新查一次，
   *  否则入口列表还写着「待配置」；同时广播给别的空对话（它们的入口列表也要跟着刷新，见下面的监听） */
  const closeStartupSetup = (): void => {
    setSetupFor(null)
    announceCliSetupChanged()
  }
  /** 顶部横幅的行动点被点（横幅只说当前这家，取值 bannerEntryOf）：
   *  redetect（运行文件缺失 / 没有自动安装方案 / 列表出错）→ 走现有的「重新检测」，同原来黄色设置卡右下角那颗（P2c-1 任务 14）；
   *  setup / install → 打开这家**现有**的面板（下面 setupFor 那段经 EngineSetupPanel 按能力位分流）。
   *  新 agent（P2c-2 任务 4）的「重新检测」真的重查那一家：先绕过列表缓存、再起一次检测（没打开的那家也是：列表里又有它了才检测）；内置三家照旧（一个参数都不带）。
   *  横幅那家不是当前这家时先切过去（completeSetup 只收尾选中的那家）；是当前这家就不重新 pickCli（否则状态清空、模型选择会在弹窗后面闪一下） */
  const onEntryAction = async (entry: BannerEntry): Promise<void> => {
    if (entry.action === 'redetect' && (entry.cli?.acp || entry.cli?.off)) { void refreshClis(entry.cli.id, true); return }
    if (entry.action === 'redetect') { void refreshClis(); return }
    if (!entry.cli || !entry.action) return
    if (entry.cli.id !== selectedIdRef.current && !await pickCli(entry.cli)) return
    setSetupFor({ cli: entry.cli, from: entry.action === 'install' ? 'install' : 'login' })
  }
  /** agent 下拉里每家的登录 / 配置状态（P2c-1 任务 15）：打开下拉那一帧先取缓存里已经回来的结果、再查一次（助理菜单前面那个 layout effect，
   *  cliMenuStatus.ts），不在渲染里查 */
  const [menuProbes, setMenuProbes] = useState<Record<string, AuthProbe | null>>({})
  /** 亲手选中的那一家（P2c-1 任务 16，setupAutoOpen.ts）：下拉 / 空态时助理「⋯ › 用哪个 AI」点的（pickFromMenu），以及空 Frame、分屏空态
   *  那三颗按钮建出来的面板（`pane.handPicked`，下面挂载时取一次就清，不落盘）。只管紧跟着的那一次选中：没装的当场判，装好的在登录预检
   *  回来时判（下面那个登录预检 effect 的 .then），判完即清；换成别家就作废。默认挑选 / refreshClis 兜底 / 续接 / 横幅按钮 / 团队 / 定时 /
   *  手机起的都不经这里，也就不自动弹 */
  const handPickRef = useRef<string | null>(null)
  /** 新 agent 这一次登录预检怎么查（P2c-2 任务 4，规矩见 acpAuthProbe.ts 文件头）：亲手选 = 'check'、重新检测 / 被拦下的发送 = 'force'，预检一开始就取走，
   *  之后重跑一律只读。与上面那个标记是两件事：这个管起不起它的进程，那个管弹不弹、留到有结论才清。内置三家不看它 */
  const acpAskRef = useRef<AcpAsk | null>(null)
  /** 这次按发送已经替哪一家重查过（acpSendGate）：补发时还没登好就提醒，不再查，免得查了又发、发了又查 */
  const acpSendCheckedRef = useRef<string | null>(null)
  /** 这个对话此刻等着哪一家的真检测（自己发起的，或读到主进程正在检测它）：落定的那条结论记上 `checked`，按住待发的就不用为同一次按下再起一遍它的进程。
   *  检测的推送会让登录预检重跑、改成只读，所以「这条结论是不是检测来的」要跨重跑记着 */
  const acpCheckingRef = useRef<string | null>(null)
  const clearAgentHandPicked = useStore((s) => s.clearAgentHandPicked)
  useEffect(() => {
    const tab = useStore.getState().tabs.find((t) => t.id === tabId)
    const pane = tab && collectLeaves(tab.root).find((l) => l.id === leafId)?.pane
    if (pane?.kind === 'agent' && pane.handPicked && pane.cli) acpAskRef.current = { id: pane.cli, how: 'check' }
    if (pane?.kind !== 'agent' || !pane.handPicked) return
    handPickRef.current = pane.cli ?? null
    clearAgentHandPicked(tabId, leafId)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- 只在挂载时取一次（面板一建出来标记就在）
  /** 亲手选的这家没装 / 只能在终端用：不等探测，当场判、判完即清——没装且能自动装的每次都进安装（用户定 U2，不记录，同改版前）；
   *  新 agent 没装的只第一次打开它的面板（安装说明，我们不替它装，P2c-2 任务 4）；其余不弹 */
  const autoInstallOnPick = (c: CliInfo): void => {
    if (handPickRef.current !== c.id) return
    handPickRef.current = null
    if (shouldAutoOpenSetup({ entry: setupEntryOf(c), handPicked: true, inSession: !!sessionId, unchecked: false, stillSelected: selectedIdRef.current === c.id, opened: readAutoOpened() }) === 'install') installCli(c)
    else if (c.acp && autoOpenAfterProbe({ entry: setupEntryOf(c), handPicked: true, inSession: !!sessionId, unchecked: false, stillSelected: selectedIdRef.current === c.id })) setSetupFor({ cli: c, from: 'login' })
  }
  /** 两处 agent 下拉（这里的普通下拉、助理「⋯ › 用哪个 AI」）点了一家都走这里：切过去、同一下记着这是亲手选的（P2c-1 任务 16；pickCli 的 byHand）——
   *  没装的当场判（能自动装的直接弹安装，结果同改版前），装好的等这次登录预检回来再判（助理那处多出来的 writeAssistantCli 等留在调用处）。
   *  没装的这里和登录预检 effect 谁先到谁判：autoInstallOnPick 判完即清，不会弹两次 */
  const pickFromMenu = async (c: CliInfo): Promise<void> => {
    if (!await pickCli(c, true)) return
    if (!c.available || !c.chatSupported) autoInstallOnPick(c)
  }
  /** 状态取值 cliMenuRows（待登录 / 待配置 / 未安装 / 运行文件缺失 / 检测失败 / 仅终端可用 / 正在检测，准备好的不标，与顶部提醒同一套）；
   *  一行怎么画在 cliMenuItems.tsx（会变的状态字有换字 + 宽度过渡，当前那家打勾、不写「当前」；超过 5 家时没装的新 agent 收进「更多 agent（n）」） */
  const cliMenuItems: CanvasMenuItem[] = foldMoreAgents(cliMenuRows(clis ?? [], menuProbes, selected?.id, tr).map((row) => ({
    ...cliMenuItemBase(row),
    onClick: () => { void pickFromMenu(row.cli) }
  })), clis ?? [], selected?.id, tr)
  if (selected?.auth === 'provider-key' && selected.available && selected.chatSupported) {
    cliMenuItems.push({
      label: tr('chat.view.setupItem', { name: selected.displayName }),
      hint: tr('chat.view.setupHint'),
      onClick: () => setSetupFor({ cli: selected, from: 'login' })
    })
  }
  // 别的对话交过来的活：记录和附件在主进程那边按它自己的历史键存着，这里得用同一个，挂没挂到画布上都不变
  const attachKey = isDispatchKey(histKey) ? histKey : nodeRef.split('|')[1] || leafId
  const composerLifetime = useMemo(() => preservedComposerLifetime(JSON.stringify([tabId, leafId, nodeRef, histKey, attachKey]), boundSid => {
    const st = useStore.getState()
    const tab = st.tabs.find(t => t.id === tabId)
    const pane = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
    if (!pane || pane.kind !== 'agent' || pane.owner) return false
    const [fid, nid] = nodeRef.split('|')
    const node = nid ? st.canvas.frames.find(f => f.id === fid)?.nodes.find(n => n.id === nid) : undefined
    if (nid && (!node || node.leafId !== leafId || (node.chatId ?? node.id) !== histKey)) return false
    return boundSid ? pane.sessionId === boundSid : !pane.sessionId
  }), [tabId, leafId, nodeRef, histKey, attachKey])
  const [text, setText] = useRecoveryState('startup:text:'+leafId, '', composerLifetime.memory)
  // 暂存 key = 画布节点 id：不是 histKey（点「新对话」会变 chatId），不是 leafId（每次重启重新生成）；
  // 分屏模式没有画布节点时退回 leafId——那种视图本来就不跨重启。附件的暂存副本按它分目录、按它放行 --add-dir
  // 空态输入框的图片 `@图片N`（同 ChatToolbar；imageRefs.ts）。hook 全部在条件 return 之上：这里和 startupAtts 紧挨着
  const startupImgAddedRef = useRef<(added: AttachmentItem[]) => void>(() => undefined)
  const startupAtts = useAttachments({ retainedState: composerLifetime.memory, attachKey, cwd: effectiveCwd, recoveryKey: leafId + ':startup', onAdded: (added) => startupImgAddedRef.current(added) })
  /** 空态输入框上挂的创作参考提示词。对话态那份在 ChatToolbar 里，两边各管各的 ——
   *  发出第一条之后这个框就没了，状态跟着它一起走正好 */
  const [chips, setChips] = useRecoveryState<DictChip[]>('startup:chips:'+leafId, [], composerLifetime.memory)
  /** 正文里**这一刻**引用到了哪些 chip。
   *  拿它区分正文引用和备选；没有正文引用时的兼容附带规则由 ComposerActions 提示。 */
  const refIds = useMemo(() => expandChips(text, chips, false).usedIds, [text, chips])
  const insertStartupRefs = (labels: string[], opts: { focus: boolean } = { focus: false }): void => {
    const el = emptyTaRef.current
    const at = insertRefs(el?.value ?? '', el?.selectionStart ?? Infinity, el?.selectionEnd ?? Infinity, labels.map((l) => `@${l}`))
    commitComposerInsert(el, setText, at.text, at.caret, opts)
  }
  const startupIr = useImageRefs({ retainedState: composerLifetime.memory, recoveryKey: leafId + ':startup', items: startupAtts.items, insertRefs: insertStartupRefs, text: () => emptyTaRef.current?.value ?? text })
  startupImgAddedRef.current = startupIr.onAdded
  /** 删一张图：正文里它的 `@图片N` 一起删 */
  const removeStartupAtt = (id: string): void => { setText((cur: string) => startupIr.stripFrom(cur, id)); startupAtts.remove(id) }

  const [starting, setStarting] = useState(false)
  // 启动中（已调 agentChat:start、sessionId 还没到手）报给 pluginChatCore（终审 I1）：这段时间空态接 / 移除插件不直写 pane——
  // start 已带着旧列表走了，第一份状态事件（rev 0）回放后同步 effect 会把直写盖回去。PluginDockHost 在对话外面，按 leafId 查同一张表
  useEffect(() => {
    if (!starting) return
    markChatStarting(leafId, true)
    return () => markChatStarting(leafId, false)
  }, [starting, leafId])
  const [startError, setStartError] = useState<string | null>(null)
  // 整个视图是落点（对话态交给 ChatToolbar 登记的 take，空态交给 startupAtts）：消息区、空会话态都收，不用瞄准输入框。
  // 输入框自己不再有 onDragOver/onDrop——保留的话一次拖入会被收两遍
  const takeRef = useRef<((files: File[]) => void) | null>(null)
  const registerAttachTake = useCallback((fn: ((files: File[]) => void) | null) => { takeRef.current = fn }, [])
  // 文件树拖进来的是**路径**，不是 File（FileTree 的行拖拽是 mousedown 那一套，没有 dataTransfer）。
  // 和上面的 takeRef 并排一份：对话态由 ChatToolbar 登记，空态落到 startupAtts。
  const takePathsRef = useRef<((paths: string[]) => void) | null>(null)
  const registerAttachTakePaths = useCallback((fn: ((paths: string[]) => void) | null) => { takePathsRef.current = fn }, [])
  const startupTakePaths = startupAtts.takePaths
  const startingRef = useRef(starting)
  startingRef.current = starting
  useEffect(() => {
    registerPathDropTarget(leafId, (paths) => {
      if (takePathsRef.current) takePathsRef.current(paths)
      else if (!startingRef.current) void startupTakePaths(paths, 'drop')
    })
    return () => registerPathDropTarget(leafId, null)
  }, [leafId, startupTakePaths])
  const [fileDrag, setFileDrag] = useState(false)
  // 工作栏清单列表是 PlanCard 从这棵树 portal 进工作栏槽的：拖放事件沿组件树冒泡到这里。工作栏不收拖放（别的页本来就不收），
  // 所以目标在工作栏里时既不亮投放提示、也不加附件（终审修补 A2）。按 DOM 判，portal 进来的列表在 DOM 上就在工作栏里
  const dragInShelf = (e: React.DragEvent): boolean => !!(e.target as Element | null)?.closest?.('.conversation-shelf')
  const viewDrop = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files') || dragInShelf(e)) return
      e.preventDefault()
      setFileDrag(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      // 进入子元素也会触发 dragleave：用 relatedTarget 判断是不是真的离开了整个视图
      if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDrag(false)
    },
    // **捕获阶段**收 drop，并截断传播：输入框的 CodeMirror 自带 drop 处理——FileReader 把拖进来的文本文件读成文字插进输入框，
    // 落点在文字区时必发生（连被拒收的 ~/.ssh/id_rsa 内容也会）。文件拖放只当附件，所以不能让它先到 CodeMirror 手里（冒泡阶段已经晚了）。
    // 拖的不是文件（选中文字的拖放）不碰，CodeMirror 照常处理
    onDropCapture: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files') || dragInShelf(e)) return
      e.preventDefault()
      e.stopPropagation()
      setFileDrag(false)
      const files = [...e.dataTransfer.files]
      if (takeRef.current) takeRef.current(files)
      else if (!starting) void startupAtts.take(files, 'drop')
    }
  }
  const [sessionId, setSessionId] = useState<string | null>(null)
  const teamHeld = useInboxHeld(sessionId ?? undefined)
  const [preservedComposerSid, setPreservedComposerSid] = useRecoveryState<string | null>('startup:preservedSid:'+leafId, composerLifetime.sessionId ?? null, composerLifetime.memory)
  useEffect(() => { if (!sessionId) setStartupCloudMachine(null) }, [sessionId])
  /** 这个对话用哪个账号（只 Claude / Codex；其余 CLI 恒为默认）。起过会话 / 有续聊 id = 已绑定，只认当时的账号 */
  // ── 同一段对话中途换 agent（docs/superpowers/specs/2026-12-21-agent-switch-design.md）──
  const agentRuns = restored.agentRuns ?? null
  /** 只有自己的普通对话能操作电脑（主进程按会话再核一遍） */
  const canUseDesktop = !assistantPane && !schedulePane && !isTeamOwned && !startupCloudMachine
  const desktopItem = useDesktopItem(canUseDesktop, leafId, selected?.id, null)
  const switchKind = { enabled: livePrefs?.experimentalAgentSwitch === true, runs: agentRuns, owned: !!(schedulePane || assistantPane || isTeamOwned), role: !!roleId, cloud: !!startupCloudMachine }
  /** 旧对话还没起会话、下拉里选了另一家：下一条由它接手 */
  const takingOver = !sessionId && historyLoadedKey === histKey && idleTakeover({ offered: switchOffered({ ...switchKind, cli: heldBy(agentRuns, savedResumeCli ?? restored.resumeCli) }), turns: restored.turns.length, runs: agentRuns, resumeCli: savedResumeCli ?? restored.resumeCli, selected: selected?.id })
  const takeoverRun = takingOver && selected ? usedRun(agentRuns, selected.id) : null
  const acct: ConversationAccount | null =
    selected && (selected.id === 'claude' || selected.id === 'codex')
      ? resolveConversationAccount(accountsState, selected.id, takingOver ? takeoverRun?.accountId ?? undefined : paneAccountId, takingOver ? !!takeoverRun : !!sessionId || !!savedResumeId)
      : null
  const acctId = acct && !acct.missing ? acct.accountId : undefined
  // Picking a role must not unmount the window mid-exit; role still identifies every guarded edit.
  const rolePickerContext = JSON.stringify([leafId, histKey, selected?.id, acctId, authRevision])
  const personalContext = JSON.stringify([rolePickerContext, roleId])
  const personalContextRef = useRef(personalContext)
  personalContextRef.current = personalContext
  // 把「这个对话绑定了谁」告诉画布模块左上角的白框（点它临时显示头像 + 气泡）；没有第二位使用者 / 还没开始就是 null
  const boundOwner = acct && (sessionId || savedResumeId) && accountsState.accounts.length > 0 ? { owner: acct.owner, missing: acct.missing } : null
  useEffect(() => {
    publishBoundOwner(leafId, boundOwner)
    return () => publishBoundOwner(leafId, null)
  }, [leafId, boundOwner?.owner, boundOwner?.missing]) // eslint-disable-line react-hooks/exhaustive-deps
  // 按 leaf 登记「往这个空态输入框挂 chip」—— 插件 ui/message 按 Frame 找到本节点后查它。
  // 只在空态登记：会话起来后输入框换成 ChatToolbar，由那边登记同一个 leafId（注销只删自己那个）。
  useEffect(() => {
    if (sessionId) return
    const fn = (c: DictChip): void => setChips((cur) => addChip(cur, c))
    useStore.getState().registerChipTarget(leafId, fn)
    return () => useStore.getState().unregisterChipTarget(leafId, fn)
  }, [leafId, sessionId, setChips])
  // 同一条交接规矩登记「聚焦这个空态输入框」—— ui/message 注入成功后把键盘焦点放过来（光标置末尾）
  useEffect(() => {
    if (sessionId) return
    return registerInputFocus(leafId, () => focusComposerEnd(emptyTaRef.current))
  }, [leafId, sessionId])
  // 同一条交接规矩登记「往这个空态输入框追加纯文字」—— 团队任务「交给我的 agent / 导入批注」追加进已绑定的对话（只填不发）
  useEffect(() => {
    if (sessionId) return
    return registerDraftTarget(leafId, emptyDraftTarget(starting, (add) => setText((cur) => appendDraftText(cur, add))))
  }, [leafId, sessionId, setText, starting])

  // ── 分支徽标：这次会话到底跑在哪棵 worktree / 哪条分支 ──────────────
  //
  // 只在 `worktree` 存在时出现（角色声明了 isolation:'worktree'，且树已经建好）。
  // 徽标本身就是按钮，点开菜单做三件事：开个终端过去、起一个集成工程师把它合进主干、删掉这棵树。
  const openTerminal = useStore((s) => s.openTerminal)
  const [branchMenuAt, setBranchMenuAt] = useState<MenuPoint | null>(null)
  /** 协同板上有没有别的分支在改同一个文件。只影响徽标的底色和 tooltip 里那一句。 */
  const [branchOverlap, setBranchOverlap] = useState(false)
  const openBranchMenu = (e: React.MouseEvent): void => {
    setBranchMenuAt(menuBelow(e.currentTarget))
  }
  // 交集告警：打开菜单时刷一次板，读自己这条分支在不在 ⚠ 里。
  // **两处都要刷**——另一处挂在 turn.done 上（板每轮重算，徽标得跟着变），
  // 只留菜单那一处的话，不点开就永远看不到告警。
  useEffect(() => {
    if (!worktree || !branchMenuAt) return
    let live = true
    void window.api.board
      .read(cwd)
      .then((b) => {
        if (live) setBranchOverlap(b.overlaps.some((o) => o.branches.includes(worktree.branch)))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [branchMenuAt, worktree, cwd])
  /** 删掉这棵 worktree。**先确认 → 试删 → 只有「还有未提交的改动」才再确认一次带 force。**
   *
   *  ── 为什么第一次也要确认 ──
   *  没有未提交改动不等于「删了没事」：删完这个节点就回到主工作区，
   *  下面 done() 会把 resumeId 一起清掉，**这段对话接不回来了**。
   *  那是个不可撤销的后果，不该在点一下菜单之后静默发生。
   *
   *  ── 为什么成功时要清 resumeId ──
   *  handleSend 的首发守卫是 `role?.isolation === 'worktree' && !worktree && !savedResumeId`。
   *  只清 worktree 不清 resumeId 的话，守卫认为「这是在恢复一段旧会话」而不再建树，
   *  这个 pane 从此**静默地**跑在主工作区上，隔离白做。
   *  而且留着它也没有意义：Claude 的会话记录按 cwd 存，树都没了，那个 id 本来也续不上。
   *
   *  ── 为什么只有 `changed` 有值才引导 force ──
   *  `changed` 是主进程「因为还有 N 处未提交所以没删」的信号，只有这一种失败
   *  再删一次是有出路的。参数错、git 上着锁那类失败，把 force 摆出来只会让人
   *  以为那是条出路，点下去还是同样的错。 */
  const removeWorktree = (wt: { relPath: string; branch: string }): void => {
    // 失败一律说出来。**两次调用都要 .catch** —— IPC 本身 reject（主进程没起、
    // handler 抛了）走的不是 `{ ok: false }` 那条路，不接住就是一条 unhandled
    // rejection：菜单关掉、树还在、界面上什么都没发生。
    const fail = (msg: string): void =>
      requestConfirm({ message: tr('chat.view.cantDelete', { msg }), confirmLabel: tr('chat.view.gotIt'), onConfirm: () => {} })
    const oops = (e: unknown): void => fail(e instanceof Error ? e.message : String(e))
    const done = async (): Promise<void> => {
      await setAgentWorktree(tabId, leafId, undefined)
      setAgentResumeId(tabId, leafId, '')
      // 树没了，「有别的分支在改同一个文件」这条告警也就无从谈起，
      // 不复位的话徽标消失前会闪一下黄色，下次建树还会带着上一棵的判断。
      setBranchOverlap(false)
    }
    const run = async (force: boolean): Promise<{ ok: boolean; error?: string; changed?: number }> => {
      await managedPaneConfig.edit(leafId, () => {})
      if (!aliveRef.current) throw Error('stale')
      return window.api.agentChat.worktreeRemove(cwd, wt.relPath, wt.branch, force)
    }
    requestConfirm({
      message: tr('chat.view.rmConfirm'),
      confirmLabel: tr('chat.view.delete'),
      onConfirm: () => {
        void run(false)
          .then((r) => {
            if (r.ok) return done()
            if (r.changed === undefined) return fail(r.error ?? tr('chat.view.mainNoReason'))
            // 有未提交改动 —— 主进程会把「还剩几处、去哪看」说清楚，
            // 那是 agent 这一趟的全部成果，不能默默抹掉
            //（teamWorktreeOps.ts 里那段注释记着当初 --force 抹掉成果的事故）。
            requestConfirm({
              message: tr('chat.view.rmForce', { err: r.error ?? '' }),
              confirmLabel: tr('chat.view.delete'),
              onConfirm: () => {
                void run(true)
                  .then((r2) => (r2.ok ? done() : fail(r2.error ?? tr('chat.view.mainNoReason'))))
                  .catch(oops)
              }
            })
          })
          .catch(oops)
      }
    })
  }
  const branchMenuItems: CanvasMenuItem[] = worktree
    ? [
        {
          label: tr('chat.view.menuOpenTerm'),
          leadingIcon: <SemanticIcon kind="terminal" size={16} />,
          onClick: () => void openTerminal({ cwd: effectiveCwd })
        },
        {
          label: tr('chat.view.menuMerge'),
          leadingIcon: <SemanticIcon kind="merge" size={16} />,
          hint: tr('chat.view.menuMergeHint'),
          // 在**同一个 Frame** 里起一个集成工程师节点，首条消息只预填不发 —— 合并是不可逆的，
          // 用户得看一眼分支名、按一下发送才算下令。CLI 沿用本节点的（集成工程师 kind:'auto'）。
          onClick: () => {
            const S = useStore.getState()
            const opts = {
              cli: selected?.id,
              roleId: 'merger',
              draft: `请只读评估 ${worktree.branch} 合入主干的条件，给出提交、预检与回归证据，不执行合并。若合适由用户另行确认。` // i18n-allow: 预填给 AI 的指令
            }
            const frame = S.canvas.frames.find((f) => f.nodes.some((n) => n.leafId === leafId))
            // 分屏模式下这个 leaf 没有画布节点 —— 那就按普通 pane 开在同一项目里，
            // 别静默吞掉：用户点了菜单却什么都没发生，是最难查的那种。
            const p: Promise<unknown> = frame
              ? S.addAgentNode(frame.id, opts)
              : S.openAgentPane({ projectId: S.tabs.find((t) => t.id === tabId)?.projectId, ...opts })
            void p.catch((e: unknown) =>
              requestConfirm({
                message: tr('chat.view.mergeFail', { err: e instanceof Error ? e.message : String(e) }),
                confirmLabel: tr('chat.view.gotIt'),
                onConfirm: () => {}
              })
            )
          }
        },
        { sep: true, label: '', onClick: () => {} },
        {
          label: tr('chat.view.menuDelete'),
          leadingIcon: <SemanticIcon kind="worktree" size={16} />,
          danger: true,
          // 会话跑着的时候删不得 —— 那棵树就是它此刻的 cwd。
          // 置 disabled 而不是藏起来：藏了用户会以为这个菜单本来就没这条。
          ...(sessionId ? { disabled: true, hint: tr('chat.view.menuEndSession') } : {}),
          onClick: () => removeWorktree(worktree)
        }
      ]
    : []

  const paneSessionId = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId)
    const leaf = tab ? collectLeaves(tab.root).find((l) => l.id === leafId) : undefined
    return leaf?.pane.kind === 'agent' ? leaf.pane.sessionId : undefined
  })

  // ── 登录闸门 ──────────────────────────────────────────────────────
  //
  // **这是「一输入就自动关闭 CLI 进程」那条 bug 的正解。** 修复前，没登录的人
  // 打完字一发送，CLI 照常起得来（thread.started / turn.started 都发了），
  // 然后撞 401 反复重试、进程死掉，界面上只剩一句「CLI 进程退出（code 1）」。
  // 与其等它死了再解释，不如在发送之前就问一句。
  //
  // **为什么在渲染层查、而不是在主进程的 start 里查**：
  // `agentChat:start` 那个 handler 的同步性是承重的（见 preload/index.ts 里
  // 2026-08-17 评审那段：它在 return 之前就同步走完 deliverMessage → handleEvent
  // → wc.send，探针实测同步推的 30 条只到 1 条）。往那里加一个 await 会把整条
  // 事件时序改掉。所以查询放这儿，start 那侧一个字没动。
  //
  // **三态，不是两态**：登录了 / 没登录 / **读不到**。读不到时**不拦** ——
  // 那说明我们跟上游的输出格式脱节了，凭一次读不到就把人挡在门外，
  // 等于软件因为自己的解析问题拒绝工作。宁可放行、让 CLI 自己报错。
  const [auth, setAuth] = useState<AuthProbe | null>(null)
  const [authChecking, setAuthChecking] = useState(false)
  /** 正在给哪个 CLI 走「装 → 登录」这条链路。非空 = 设置面板挂着。
   *  from 决定从哪一步进：没装从安装进，装了没登录直接进登录。 */
  const [setupFor, setSetupFor] = useState<{ cli: CliInfo; from: 'install' | 'login'; adding?: boolean } | null>(null)
  /** 「关掉的对话」那段展开了没有。**默认收起** —— 见渲染处的注释。 */
  const [historyOpen, setHistoryOpen] = useState(false)
  // 分屏里任务队列 chip 的落点：工具行（历史 / 新对话）左边那个槽，PlanCard 用 portal 把 chip 放进来
  const [planSlot, setPlanSlot] = useState<HTMLElement | null>(null)
  const [archiveError, setArchiveError] = useState('')
  // ── 个人助理（v2，D13A）：头部「⋯」菜单由这里摆（面板经 assistantUi 的命令通道把位置递过来）──
  // 历史 / 用哪个 AI / 模型都要用这里的状态；对话中改模型直接 setParams（工具栏的模型控件在助理里不出现，不会两处各记一份）
  const [asstMenuAt, setAsstMenuAt] = useState<MenuPoint | null>(null)
  const [asstCatalog, setAsstCatalog] = useState<{ cli: string; models: ChatModelOption[]; loading: boolean } | null>(null)
  const [asstNextCli, setAsstNextCli] = useState<string | undefined>(() => readAssistantCli())
  /** 助理「⋯」菜单的两个入口（面板头部经 onAssistantMenu、常驻芯片）共用：还没开聊时同一批先备好下拉状态的初值（primeMenuProbes）；
   *  聊着时「用哪个 AI」不标登录状态，不用备。onAssistantMenu 只订阅一次，经 ref 拿到这一轮的函数 */
  const openAsstMenu = (at: MenuPoint): void => {
    if (!sessionId) primeMenuProbes()
    setAsstMenuAt(at)
  }
  const openAsstMenuRef = useRef(openAsstMenu)
  openAsstMenuRef.current = openAsstMenu
  useEffect(() => (assistantPane ? onAssistantMenu((at) => openAsstMenuRef.current(at)) : undefined), [assistantPane])
  // 还没起会话时，「模型」子菜单要这个 CLI 的模型目录（同空态的模型选择器那条 IPC；菜单开着才读）
  useEffect(() => {
    if (!assistantPane || !asstMenuAt || sessionId || !selected?.id) return
    let live = true
    const cliId = selected.id
    setAsstCatalog((c) => (c?.cli === cliId ? { ...c, loading: true } : { cli: cliId, models: selected.capabilities.models ?? [], loading: true }))
    void window.api.agentChat.modelCatalog(cliId, false)
      .then((r) => { if (live) setAsstCatalog({ cli: cliId, models: r.models, loading: false }) })
      .catch(() => { if (live) setAsstCatalog((c) => (c ? { ...c, loading: false } : c)) })
    return () => { live = false }
  }, [assistantPane, asstMenuAt, sessionId, selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const switchingRef = useRef(false)
  useEffect(() => {
    // 没选、没装、或者这个 CLI 不支持会话，都不用查 —— 那些有各自的提示路径
    setAuth(null)
    setAuthChecking(false)
    // 亲手选的标记只算紧跟着的那次选中（P2c-1 任务 16）：已经换成别家（默认挑选 / 兜底 / 横幅按钮切的）就作废，不留到以后
    if (selected && handPickRef.current !== null && handPickRef.current !== selected.id) handPickRef.current = null
    // 「真的查一次」同样只算紧跟着的这次：换了别家、没装、已经在会话里都作废，别留到以后某次重跑时突然起进程
    if (selected && (acpAskRef.current?.id !== selected.id || !selected.available || sessionId)) acpAskRef.current = null
    if (selected?.acp) noteAcpListed(selected.id, selected.available) // 列表里装没装变了：以前那次检测说的「没装」作废
    if (!selected || !selected.available || !selected.chatSupported) {
      setAuth(null)
      acpCheckingRef.current = null // 等着的那次检测到这里就算完了：装回来之后的只读不算「真检测过」
      // 没装 / 只能在终端用的不用等探测：空 Frame、分屏空态按钮建的面板在这里判；下拉那支这里和 pickFromMenu 谁先到谁判，判过标记就清了
      if (selected) autoInstallOnPick(selected)
      return
    }
    // 已经在跑的会话不查：它显然是能用的，查一次纯属白花几百毫秒
    if (sessionId && authRevision === 0) return
    // 启动分批：看不见、还没轮到的节点先不查（闸门只在明确「没登录」时落下，没查 = 不拦）
    if (!hydrated) return
    let cancelled = false
    setAuthChecking(true)
    // **判据是能力位，而且必须写成排除式。**
    // 声明了 `provider-key` 的（omp —— 它压根没有「登录」这件事，只有「选服务商 + 填 key」）
    // 走自己那条状态通道，**其余一切原样走 `cliAuth.check`**。
    //
    // 反过来写成 `=== 'cli-login'` 会出事：`auth` 在 adapter 上是**后加的可选字段**，
    // Claude / Codex 一个都没声明它。今天 `buildCliList` 在合成 CliInfo 时补了默认值
    // 兜住这一层，但这条判据不该依赖那个默认值还在 —— 排除式写法在两种情况下都对，
    // 而 `=== 'cli-login'` 只要哪天默认值没补上就**恒假**，把两个旧 CLI 的登录预检
    // 整个跳过（spec 评审阶段实测过：闸门恒不落下、没登录的节点照发不误）。
    // 分流在 authProbe.ts（与 setupEntries 的 probeCliAuth 共用，P2b 任务 4）：新 agent（auth: 'acp'）走 acpAuthProbe.ts 的 probeAcp，
    // **绝不调 cliAuth.check**（它对不认识的 id 会抛）；其余两路与以前相同。
    // 新 agent 这次只读还是真的起它的进程查：取一次就清，所以推送让这个 effect 重跑时一律只读（主进程的推送可能比回包先到；失败又不缓存，不清会一遍遍重起）
    const acpHow = acpAskRef.current?.how ?? 'peek'
    acpAskRef.current = null
    if (acpHow !== 'peek') acpCheckingRef.current = selected.id
    // provider-key 那支按哪个服务商查（没起会话时按这个对话记着的模型；不给 = 整体）。自动弹的记录按同一个范围记清（任务 16 真机修正），只算这一处
    const ompScope = sessionId ? undefined : ompProviderFromSelector(personalSelector)
    const probe: Promise<AuthProbe | null> = runAuthProbe(authProbeFor(selected), {
      providerKey: () => probeOmp(ompScope),
      // authRevision > 0 = 用户点过「重新检测」/ 刚装完登录完：绕开主进程的 10 秒状态缓存。「没读到」之后的重查（acpRevision）不绕：
      // 没读到的本来不进缓存，绕开就不与别的对话共用一次查询，一批对话一起超时时会各起一个进程（cliAuth/statusCache.ts）
      cliAuth: () => window.api.cliAuth.check(selected.id as 'claude' | 'codex', authRevision > 0, acctId),
      acp: () => probeAcp(selected.id, acpHow, window.api)
    })
    void probe
      .then((st) => {
        if (cancelled) return
        // 新 agent 正在检测、还没结论：保持「检测中」，不按旧的「待登录」说话，等落定的推送再来读（下面重查监听）。另两路没有 busy
        if (acpUnsettled(st)) { acpCheckingRef.current = selected.id; return }
        const checked = acpCheckingRef.current === selected.id
        acpCheckingRef.current = null
        setAuth(st ? { ...st, cli: selected.id, ...(checked ? { checked } : {}) } : null)
        setAuthChecking(false)
        // 别处正在登录它：状态照显示，弹不弹等登录落定再判（亲手选的标记先留着）
        if (st?.busy) return
        // 第一次亲手选中没配好的那家，直接进它的配置（P2c-1 任务 16，setupAutoOpen.ts）：就绪就清掉这家「自动弹过」（以后又没配好时再弹一次）；
        // 亲手选的这一次在这里判、判完即清；待登录 / 待配置且这家没自动弹过才弹现有面板（两个空对话同选一家只有先到的弹）。首启确认前、会话中不弹。
        // ET-harness 的记录按服务商范围（scope）记清：别的对话按整体查得就绪，清不掉这个对话那个服务商的记录
        const handPicked = handPickRef.current === selected.id
        if (handPicked) handPickRef.current = null
        if (autoOpenAfterProbe({ entry: setupEntryOf(selected, st), handPicked, inSession: !!sessionId, unchecked: !!st?.unchecked, stillSelected: selectedIdRef.current === selected.id, scope: ompScope }))
          setSetupFor({ cli: selected, from: 'login' })
      })
      .catch(() => {
        // 查询本身崩了也按「读不到」处理 —— 同样不拦（亲手选的这一次也就不弹，标记清掉）
        if (cancelled) return
        setAuth(null)
        setAuthChecking(false)
        if (handPickRef.current === selected.id) handPickRef.current = null
        acpCheckingRef.current = null
      })
    return () => {
      cancelled = true
    }
  }, [selected, sessionId, authRevision, acpRevision, hydrated, personalSelector, acctId])

  /** **只有明确知道「没登录」时才拦。** 读不到（status 为 null）一律放行 */
  const blockedByAuth = !!auth && auth.cli === selected?.id && auth.installed && auth.status?.loggedIn === false
  // 渐进式配置入口（2026-10-25，setupEntries.ts）：选中的那家明确未登录 / 未配置时，空态不常驻模型选择（showStartupModelControls），
  // 「配置变了就重查」的监听（下面那个 effect）也只在这时挂。顶部横幅另由 bannerEntryOf 出（P2c-1 任务 14），这个判断只留着管这两件事。
  const entriesShown = showSetupEntries({ selected, blockedByAuth, inSession: !!sessionId })
  /** 未配置时按了发送：把焦点送到横幅的按钮（不自动弹窗，草稿留在输入框） */
  const [setupNudge, setSetupNudge] = useState(0)
  /** 顶部横幅说哪件事（P2c-1 任务 14，取值 bannerEntryOf）：只说当前这家，原来黄色设置卡（StartupSetupCard，已删）管的未安装 / 运行文件缺失 /
   *  只能在终端用 / 列表出错也由它接住；只在空态（会话里不画）。检测中不出——但同一家重查登录态（每次先把 auth 清空）期间
   *  留住上一条、按钮转圈，不先收起再展开（useHeldSetupBanner，显示层保持，探测逻辑不动）。检测中的判据与原来黄卡用的是同一个式子 */
  const setupDetecting = startupPhaseOf({ clis, selected, starting, startError }).k === 'detecting' || refreshingClis || authChecking
  const setupBanner = useHeldSetupBanner(
    sessionId ? null : bannerEntryOf({ selected, auth, detecting: setupDetecting, discoveryError }),
    { detecting: setupDetecting, selectedId: selected?.id ?? null })
  // 内置三家没读到登录状态（查询超时一类，横幅说「检测失败」）：过一会儿自己再查一次。只改这份登录态，不走 authRevision——那会按住发送、把角色区与模型区拆掉重建
  const loginUnread = !sessionId && authUnread(selected, auth) && selected ? selected.id : null
  useEffect(() => {
    if (!loginUnread || !selected) return
    return recheckLater(() => probeCliAuth(selected, window.api, false, acctId), (st) => setAuth({ ...st, cli: loginUnread }))
  }, [loginUnread, acctId]) // eslint-disable-line react-hooks/exhaustive-deps -- 换没换一家只看 id；列表重读换了对象不重新计时
  // 任何一处配置完成 / 关掉授权面板 → 正显示横幅的空对话都重查一次（含自己）
  // 首启确认之前拿到的是「还没查」（auth.unchecked，修订 1）：同样听这个信号 —— 确认成功后 FirstRunChoices 会发一次，
  // 重查登录状态（authRevision 一变，空态的模型选择也跟着重拉目录）。ET-harness（provider-key）另听主进程的 omp:statusChanged
  // （setupRecheck.ts；P2c-1 真机矩阵修正：别的对话配好 ET，这个空对话的横幅要跟上）。只挂在这个对话上、只加它自己的 authRevision
  // （没读到登录状态的那种加 acpRevision，不重建角色区与模型区）。
  // 选中新 agent 的空对话（P2c-2 任务 4）**横幅没出也一直挂着**：另听主进程对它那家的 acpAuthChanged——检测是这里、别的对话还是登录面板发起的都要跟着变，
  // 正在检测时更要靠它收尾；重查一律只读，不起进程。列表里「装没装」变了则重读列表（装没装只信列表）。它加的是 acpRevision：推送随时会来，不能让角色区、模型区跟着重建
  const setupProviderKey = !!selected && authProbeFor(selected) === 'provider-key'
  const setupAcp = !sessionId && !!selected?.acp && selected.id
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  useEffect(() => {
    if (!setupAcp) { if (!entriesShown && !auth?.unchecked && !loginUnread) return }
    return listenSetupRecheck(() => (setupAcp || loginUnread ? setAcpRevision : setAuthRevision)((v) => v + 1), {
      providerKey: setupProviderKey,
      acp: setupAcp,
      acpInstalled: () => (aliveRef.current && selectedIdRef.current === setupAcp ? selectedRef.current?.available : undefined),
      relist: () => { void refreshClis() }
    })
  }, [entriesShown, auth?.unchecked, loginUnread, setupProviderKey, setupAcp])
  const [view, setView] = useState<ChatView | null>(null)
  const currentSelector = sessionId ? view?.model : personalSelector
  const quotaRootRef = useRef<HTMLDivElement>(null)
  /** 状态账恢复说明的「接着聊」：只把焦点放回输入框，不发任何东西 */
  const focusComposer = (): void => { quotaRootRef.current?.querySelector('textarea')?.focus() }
  const reportQuotaFocus = useCallback(() => {
    if (!selected) return
    setOmpQuotaFocus({ leafId, cli: selected.id, provider: ompProviderFromSelector(currentSelector ?? undefined) })
  }, [currentSelector, leafId, selected])
  useEffect(() => () => clearOmpQuotaFocus(leafId), [leafId])
  useEffect(() => {
    if (quotaRootRef.current?.contains(document.activeElement)) reportQuotaFocus()
  }, [reportQuotaFocus])
  const showRoleCards = !!selected && !sessionId && snapshotAt.current?.key !== histKey &&
    canShowPersonalRoles(manualRoleChoice, historyLoadedKey === histKey, savedResumeId, restored.turns.length, starting)
  // A pending configuration ACK can outlive the empty composer that offered the cards.
  const selectableContext = useRef<string | null>(null)
  selectableContext.current = showRoleCards ? rolePickerContext : null
  // 用户自己发出去的消息——归约器从不产出它们（见文件头注释），渲染前要自己合并回去。
  const [sentMessages, setSentMessages] = useState<SentMessage[]>([])
  // 这段对话开始的时间（摘要条显示）：历史恢复时来自存档；全新对话在发出第一条时记下；老存档没有就是 null（不显示，不编）
  const [startedAt, setStartedAt] = useState<number | null>(null)
  useEffect(() => { if (startedAt === null && sentMessages.length > 0 && restored.turns.length === 0) setStartedAt(Date.now()) }, [startedAt, sentMessages.length, restored.turns.length])
  // 会话标题（一期 1a）：第一条用户消息的第一行，发布给侧栏的会话列表。新对话的标签标题是项目名，只靠它认不出谁是谁。
  // 历史恢复的对话在 restored.turns 里，现发的在 sentMessages 里（归约器从不产出 user 轮，见上面那条注释）。助理对话不进侧栏，不发布
  const firstUserText = titleSourceText([...restored.turns.filter((t) => t.role === 'user').map((t) => t.text ?? ''), ...sentMessages.map((m) => m.text)])
  // ── 对话摘要节点（2026-11-19，shared/summaryNodes.ts）─────────────────────────────────────
  // 用户在某条气泡上点「提炼」→ AI 把那句话压成一句短概述 → 顶部摘要换成它并留一个节点；点顶部摘要能看从窗口成立以来的全部节点。
  // 节点随对话存档落盘（agentHistory:setSummaryNodes），读档 / 清空的三处与 startedAt 摆在一起；
  // 提炼是**旁路的一次性调用**（主进程 agentChat/summaryDistillIpc.ts），不往这段对话里投递任何东西。
  const [summaryNodes, setSummaryNodes] = useState<SummaryNode[]>([])
  const summaryNodesRef = useRef(summaryNodes)
  summaryNodesRef.current = summaryNodes
  const shelfFeed = useContext(ConversationShelfContext)
  const currentShelf = useRef(shelfFeed)
  currentShelf.current = shelfFeed
  const histKeyRef = useRef(histKey)
  histKeyRef.current = histKey
  /** 正在提炼的那条消息的序号（那颗钮转圈，别的先禁用）；ref 是同步的那一份，挡连点 */
  const [distillBusy, setDistillBusy] = useState<number | null>(null)
  const distillBusyRef = useRef(false)
  const [distillFail, setDistillFail] = useState<{ seq: number; code: string } | null>(null)
  const [sumOpen, setSumOpen] = useState(false)
  const sumAnchorRef = useRef<HTMLButtonElement>(null)
  /** 分屏头的「⋯」：那里没有摘要条，时间线弹层锚在它上面 */
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  /** MessageList 填：滚到序号为 seq 的那条用户消息（时间线点节点用） */
  const jumpToSeqRef = useRef<((seq: number) => boolean) | null>(null)
  // 换了一段对话（新对话 / 从历史接上另一段）：上一段的失败提示和打开着的时间线不属于这一段
  useEffect(() => { setDistillFail(null); setSumOpen(false) }, [histKey])
  /** 时间线上「点得回去」的范围：现在画面上有的用户消息的序号；originSeq = 开场那句取自哪条消息。
   *  三个来源都要算：读档来的（restored）、这次自己发的（sentMessages）、事件流里带出来的（view.turns——接管一个已在跑的会话时用户轮次是归约器产出的） */
  const liveTurns = view?.turns
  const sumJump = useMemo(() => {
    const users = [...restored.turns.filter((t) => t.role === 'user'), ...(liveTurns ?? []).filter((t) => t.role === 'user'), ...sentMessages]
    const seqs = new Set<number>()
    for (const u of users) if (typeof u.seq === 'number') seqs.add(u.seq)
    return { seqs, originSeq: users.find((u) => (u.text ?? '') === firstUserText)?.seq }
  }, [restored.turns, liveTurns, sentMessages, firstUserText])
  /** 节点表写盘。没写进去多半是这段对话还没第一次存盘（存档不存在时主进程不凭空造一份）：节点留在内存，过一会儿再写；
   *  期间又多了节点 / 换了对话就不重试旧的那份（新的那次调用自己带着全量）。 */
  const persistSummaryNodes = useCallback((key: string, nodes: SummaryNode[], triesLeft: number = SUMMARY_SAVE_TRIES): void => {
    void window.api.agentChat.setSummaryNodes(key, nodes).then((ok) => ok, () => false).then((ok) => {
      if (ok || triesLeft <= 1) return
      setTimeout(() => { if (histKeyRef.current === key && summaryNodesRef.current === nodes) persistSummaryNodes(key, nodes, triesLeft - 1) }, SUMMARY_SAVE_RETRY_MS)
    })
  }, [])
  // 会话标题与顶部摘要**同源**：提炼过就用最新那句，没提炼过还是第一条消息的第一行。用户自己改过名的不受影响（sessionTitle 里自定义名优先）
  const latestSummary = summaryNodes.length ? summaryNodes[summaryNodes.length - 1].text : null
  useEffect(() => {
    if (assistantPane) return
    publishChatTitle(leafId, latestSummary ?? chatTitleFrom(firstUserText))
  }, [leafId, firstUserText, latestSummary, assistantPane])
  useEffect(() => () => publishChatTitle(leafId, null), [leafId])
  // 会话里的能力清单，一处算、三处用（P2c-1 任务 14 收拢：下面发布 chatLive、ChatToolbar 的 caps、个人助理头部菜单的模型 / 强度）。
  // 会话**报过** capabilities 事件就用它覆盖静态清单——判据是「这条事件来过没有」（`view?.capabilities` 有没有值），不是 CLI 名字：
  // 不报的 CLI（Claude / Codex）拿到的还是原来那份，行为一个字不变；对 omp 则是必需的：它的静态清单是空的（模型随服务商整份变，
  // adapter 写不死），不覆盖的话工具栏里一个模型都选不了。
  const chipCaps = selected ? (view?.capabilities ? { ...selected.capabilities, ...view.capabilities } : selected.capabilities) : null
  // 对话行上的 agent 与模型（chatLive.ts；读的一方只走 chatRowMeta.ts 的 chatRowMetaOf）。cli = 下拉此刻选中的那家，起会话前后都发、下拉一换就跟着变；
  // model 只在会话中发：输入与模型芯片同一份（chipModelInputs + chipCaps，和 ChatToolbar 拿的是同一个常量），算法同一个（knownModelLabel）；'' = 不知道，表里不记。
  // 空态不带 model——空态芯片的清单是 StartupModelPicker 自己拉的，这里没有。
  // 个人助理不发布（同上面的标题）：ChatToolbar 对助理不画模型芯片，「与芯片同源」不成立，助理也不在任何对话列表里。
  const liveChip = sessionId && selected && chipCaps ? chipModelInputs(view ?? EMPTY_VIEW, chipCaps, selected.approvalHook) : null
  const liveModel = liveChip ? knownModelLabel({ models: liveChip.model.models, selected: liveChip.modelSel, actual: liveChip.actual }) : ''
  useEffect(() => {
    if (assistantPane) { publishChatLive(leafId, null); return }
    if (!sessionId) { publishChatLive(leafId, { cli: selected?.id }); return }
    publishChatLive(leafId, { cli: selected?.id, model: liveModel })
  }, [leafId, sessionId, selected?.id, liveModel, assistantPane])
  useEffect(() => () => publishChatLive(leafId, null), [leafId])
  // 后续消息（send()）失败时的原因——展示交给 ChatToolbar，这里只持有（它拿着 sessionId）。
  const [sendError, setSendError] = useState<{ text: string; fatal: boolean } | null>(null)

  const reducerRef = useRef(createChatReducer())
  const roomAttachGeneration = useRef(0)
  const roomAttachedSession = useRef<string | null>(null)
  const unsubRef = useRef<(() => void) | null>(null)
  /** 「后台清空 → 续轮」的宽限（notify/backgroundNotice.ts）。随会话建、随卸载/换会话收 */
  const bgGraceRef = useRef<BackgroundGrace | null>(null)
  /** 说完了、但派出去的人还在干：「进行中」替他们撑着，等都停下来再报完成（team/crewWait.ts） */
  const crewWaitRef = useRef<CrewWait | null>(null)
  /** 空态那个输入框 —— 选完斜杠候选要把焦点还回去 */
  const emptyTaRef = useRef<ComposerInputElement | null>(null)
  // 防止「起会话」这次 await 还没回来、面板已经被切走/关掉——回来后不再 setState，
  // 也不再订阅一个已经没人看的会话（会话本身照样在主进程活着，不受这里影响）
  const aliveRef = useRef(true)
  /** 流式输出合并刷新（viewFlush.ts，Q5）：文字增量 / 思考计数最多每 100ms 刷一次画面，其余事件立刻刷。
   *  **凡是从 reducerRef 拿 view 去 setView 的地方都走它**（urgent 用 pushView），否则攒着的旧画面稍后刷出来会盖掉新的；
   *  直接 setView(null) 清空之前先 dispose。 */
  const viewFlusherRef = useRef<ViewFlusher<ChatView> | null>(null)
  // hold：画布镜头在动（canvasMotion 冻结中）时画面先攒着，停手一次补上——流式对话每刷一次就整列表强制重排，正压在拖动的帧上。
  // 事件的副作用（队列、通知、灵动岛）不受影响，照旧逐个立刻处理
  // 合并间隔随画布缩放拉长（viewFlush.ts 的 flushIntervalMs）：缩小看全局时流式对话没必要每秒刷十次。分屏 / 看板不受影响；选中的对话保持原速
  // 判断在 chatRate.ts（流式淡入也用它决定开不开新的淡入）
  const flushMs = (): number => chatFlushMs(quotaRootRef.current)
  if (!viewFlusherRef.current) viewFlusherRef.current = createViewFlusher<ChatView>({ intervalMs: flushMs, set: (v) => { if (aliveRef.current) setView(v) }, hold: canvasMoving })
  useEffect(() => subscribeCanvasMotion(() => { if (!canvasMoving()) viewFlusherRef.current?.release() }), [])
  const pushView = (v: ChatView): void => viewFlusherRef.current?.push(v, true)
  // 规范互通那一行上点了撤销 / 选了哪边：主进程改完文件回一条更新后的，按 id 换掉（execId 用不上，那条早就挂好了）
  const applyRulesNote = useCallback((note: RulesSyncNote): void => {
    reducerRef.current.push({ k: 'rules.sync', execId: '', notes: [note] })
    viewFlusherRef.current?.push(reducerRef.current.view(), true)
  }, [])

  // 面板卸载：解订阅，并把这个会话从全局状态信号里摘干净。
  // **不摘的话它会永远留在「正在跑」里** —— 运行监视上挂着一个再也不会更新的条目，
  // 侧栏项目点常亮，而对应的面板早就没了（同 store/shared.ts 里 killPanePty
  // 为终端做的事）。用 ref 读 sessionId：清理函数只在卸载时跑一次，闭包里的
  // state 会停在初值。
  const sessionIdRef = useRef<string | null>(null)
  // 灵动岛短目标（桌面自己发的话）：桌面发的消息是乐观插进 sentMessages 的，reducer 的 turns 里没有
  // （reduce.ts 只为手机端那条路产出用户轮次），所以要从这里取。会话 id 晚于首条消息才有，
  // 两者任何一个变了都重算；同一条消息只写一次，免得把 AI 随后改写的目标又顶回去。
  const goalMarkRef = useRef('')
  useEffect(() => {
    const last = sentMessages[sentMessages.length - 1]
    if (!sessionId || !last) return
    const mark = `${sessionId}:${last.seq ?? sentMessages.length}`
    if (goalMarkRef.current === mark) return
    goalMarkRef.current = mark
    useStore.getState().setPtyGoal(sessionId, goalFromAsk(stripHostMarkers(last.text)), 'ask')
  }, [sentMessages, sessionId])
  sessionIdRef.current = sessionId
  // 「正等你处理」：待审批的卡 / 待回应的征询卡 → 状态栏的「待审批」一档（2026-10-15 状态栏审计 C2/C5）。
  // 按视图维护、**不靠「看过」清**：点一下、敲个字都不算处理，批准 / 回应 / 取消 / 过期后才灭。
  // 判据在 asking.ts（有单测）：征询卡之后用户又发过消息 = 已经往前走了，不再算「正等你处理」（发版审查抓到：直接打字回答会让「待审批」一直挂着）
  const asking = askingOf(view, sentMessages)
  // 征询卡暂停条（摆出即暂停 P0）：有待回应的卡且这一轮已停下才显示；判据在 cardPauseView.ts（有单测）
  const pausedCard = pausedCardOf(asking, !!view?.busy)
  const askingKey = asking ? `${asking.kind}:${asking.title}` : ''
  useEffect(() => {
    if (sessionId) useStore.getState().setPtyAsking(sessionId, asking)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, askingKey])
  // 会话换了（点「新对话」→ sessionId 变 null / 新 id）或组件卸载：摘掉**上一个**会话的「待处理」条目。
  // 不能读 sessionIdRef.current——清理跑的时候它已经是新 id / null，旧 id 会永远留在 ptyAsking 里（发版审查抓到）
  useEffect(() => {
    if (!sessionId) return
    return () => useStore.getState().setPtyAsking(sessionId, null)
  }, [sessionId])
  // 成员停下来等用户、派它的对话又不在了：只有这时它自己叫用户一声（判据在主进程的 unwatched，见 team/unwatchedNudge.ts）
  useEffect(() => {
    if (!sessionId || !isTeamOwned) return
    return watchUnwatched(sessionId, getTeamBriefs, subscribeTeamBriefs, {
      raise: () => useStore.getState().flagAttention(sessionId),
      drop: () => useStore.getState().clearAttention(sessionId)
    })
  }, [sessionId, isTeamOwned])
  useEffect(
    () => () => {
      aliveRef.current = false
      unsubRef.current?.()
      viewFlusherRef.current?.dispose()
      bgGraceRef.current?.dispose()
      crewWaitRef.current?.drop()
      const sid = sessionIdRef.current
      if (sid) {
        dropIslandResult(sid)
        const st = useStore.getState()
        st.setPtyRunning(sid, false)
        st.clearAttention(sid)
      }
    },
    []
  )

  // 聊天记录落盘。**真节流**：距上次落盘满 1 秒就立刻写，不满就补一个定时器。
  //
  // 以前这里写的是 `setTimeout(save, 1000)` + cleanup 里 clearTimeout —— 注释说「节流」，
  // 实现是**防抖**，而两者的差别恰好落在这个功能要防的那个场景上：
  //   · view 每个 token 变一次 → cleanup 每次都把上一个定时器取消掉
  //   · 于是只要 token 间隔小于 1 秒，那次写盘**永远排不到执行**
  //   · agent 连续输出 5 分钟 = 这 5 分钟一次都没落盘，中途崩了整轮全丢
  //   · 更确定的一条：**卸载时 cleanup 会取消还没到期的那次** ——
  //     用户在最后一段输出后 1 秒内关掉节点或切走视图，那段对话从没写进磁盘，
  //     而界面上明明显示过（.plans/silent-fail S-13）
  //
  // **依赖里放 view 而不是 displayView** —— 后者只在 sessionId 有值的分支里算得出来，
  // 而 hook 不能放在条件分支里。
  const historyWrites=useRef(new Set<Promise<boolean>>())
  const writeHistory=(...args:Parameters<typeof window.api.agentChat.saveHistory>):Promise<boolean>=>{
    const targetFeed=currentShelf.current, receiptStamp=targetFeed?.checkpoint??0
    const job=window.api.agentChat.saveHistory(...args)
    if(targetFeed?.ctx.historyKey===args[0])void job.then(ok=>{if(ok&&currentShelf.current===targetFeed)targetFeed.saved(receiptStamp)},()=>{})
    historyWrites.current.add(job)
    void job.then(()=>historyWrites.current.delete(job),()=>historyWrites.current.delete(job))
    return job
  }
  const lastSaveRef = useRef(0)
  /** 最新一份待落盘的数据。卸载时的兜底写用它 —— 那一刻 view 已经取不到了。 */
  const latestSaveRef = useRef<Parameters<typeof window.api.agentChat.saveHistory> | null>(null)
  const pendingSaveRef = useRef<Parameters<typeof window.api.agentChat.saveHistory> | null>(null)
  useEffect(() => {
    const turns = view?.turns
    if (!turns?.length && !sentMessages.length) return
    const merged = mergeUserMessages(view ?? EMPTY_VIEW, sentMessages).turns
    const args = [
      histKey,
      trimForSave([...restored.turns, ...merged]),
      savedResumeId || null,
      cwd,
      savedResumeCli || null,
      nodeRef.split('|')[1] || leafId,
      paneAccountId && paneAccountId !== 'default' ? paneAccountId : null,
      // 上轮用的模型，写成下拉认的 id（和主进程记偏好同一个 reusableModelId：Claude 报完整 id、目录是别名，不规整的话重开时会被「目录里没有」清掉）；
      // 都不知道（Codex 跟默认）就不带，主进程沿用档里的
      reusableModelId({ picked: view?.paramsPick?.model, reported: view?.model, models: chipCaps?.models ?? [] }) || null
    ] as Parameters<typeof window.api.agentChat.saveHistory>
    recoveryRegistry.changed()
    latestSaveRef.current = args
    pendingSaveRef.current = args
    const save = (): void => {
      lastSaveRef.current = Date.now()
      void writeHistory(...args).then(ok=>{
        if(ok&&pendingSaveRef.current===args)pendingSaveRef.current=null
        if(!ok)console.error('[agentChat] 聊天记录落盘失败，保留待保存内容') // i18n-allow: 日志
      }).catch((e) => {
        // 以前这里是 `.catch(() => undefined)`，写盘失败在渲染层完全无痕
        console.error('[agentChat] 聊天记录落盘失败', e) // i18n-allow: 日志
      })
    }
    // 流式输出中（busy）每 3 秒存一次，平时 1 秒（2026-10-19，Q4）：每次存盘都要把整份档并一遍再写盘
    // （2026-12-21 起在存档线程里做，主进程不停，但磁盘与 CPU 还是要花）。busy 落下（这一轮说完）那次 view 变化会让这里按 1 秒档马上补存；
    // 卸载兜底与恢复冲刷照旧。代价：进程崩在流式中途，最多少存最后 3 秒的字（CLI 自己的记录里还有）。
    const gap = view?.busy ? 3000 : 1000
    const since = Date.now() - lastSaveRef.current
    if (since >= gap) {
      save()
      return
    }
    const t = window.setTimeout(save, gap - since)
    return () => window.clearTimeout(t)
    // sentMessages 进依赖：用户发一条之后要立刻反映到盘上那份，
    // 不然「发完就关掉节点」那条路又会丢掉最后一问
  }, [view, restored, histKey, savedResumeId, cwd, sentMessages])

  // 卸载兜底：把还没落盘的那一份写掉。
  // **必须单独一个 effect**（依赖 []）—— 挂在上面那个 effect 的 cleanup 里没用，
  // 它每次 view 变化都会跑一遍，分不清「又来了一个 token」和「组件真的没了」。
  useEffect(() => {
    return () => {
      const args = pendingSaveRef.current
      if (!args) return
      void writeHistory(...args).catch((e) => {
        console.error('[agentChat] 卸载时补写聊天记录失败', e) // i18n-allow: 日志
      })
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    window.api.agentChat
      .listClis()
      .then(async (list) => {
        if (cancelled) return
        // **全部显示，不过滤。** 原来这里 filter 掉没装的，于是用户第一次打开软件
        // （一个 CLI 都没装）看到的是一句干巴巴的「没有探测到可用的 CLI」，
        // 连有哪些可选都不知道。现在没装的也列出来、标出来、点一下能装。
        setClis(list)
        // 活跃会话已有确定归属，发现 CLI 暂不可用也不能把身份/能力换成另一家。
        const activeCli = paneSessionId && (list.find(c => c.id === pinnedCli) ?? switchedOffAgent(list, pinnedCli))
        if (activeCli) { await editPaneConfig(() => setSelected(cur => cur ?? activeCli)); return }

        // 空 Frame 的按钮是本次明确选择，即使 CLI 尚未安装，也必须进入它自己的安装页。
        // 不能先按 available 过滤，否则 pinned 丢失后会回退到上次用的 Codex。
        if (!savedResumeId && pinnedCli) {
          const chosen = switchedOffAgent(list, pinnedCli) ?? pickNewPaneCli(list, pinnedCli, readLastCli(), chosenAcpAgents(), pluginIds.length > 0)
          if (chosen) { await editPaneConfig(() => setSelected(cur => cur ?? chosen)); return }
        }

        // 默认只选**现在就能用**的：装了 + 支持会话。没有就不预选，
        // 让用户自己点（点到没装的会给安装入口）
        const usable = list.filter((c) => c.available && c.chatSupported)
        // **pane 指定了就用它。** 插件属于哪个 CLI 是确定的（GitHub 是 Codex 的、
        // claude-mem 是 Claude 的），挑错家伙 = 那个插件的工具在会话里根本不存在。
        // 指定的那个没装 / 不支持会话时退回既有逻辑，不是硬失败——
        // 用户至少还能看到界面并自己换一个。
        // ── 已有对话：按 resumeId 的**签发者**定归属，不猜 ────────────────────
        // 2026-09-04 事故：一段 Claude 的对话重挂载时被 lastUsed（刚在别处用过的 omp）
        // 挑成 omp，Claude 的 id 递给 omp → "session not found" → 对话永久报废。
        // 老数据（2026-09-03 之前）只有 resumeId 没记签发者 → 查磁盘补上（三个 harness
        // 的会话都落在固定位置，按 id 找一下就知道是谁的）。
        void (async () => {
          let resumeCli = savedResumeCli
          if (savedResumeId && !resumeCli) {
            // **effectiveCwd 不是 cwd** —— Claude 的会话记录按 cwd 编码成目录名存
            // （`~/.claude/projects/<编码后的 cwd>/<id>.jsonl`，见 main/agentChat/resumeOwner.ts），
            // 而角色会话跑在 `.worktrees/<角色>-<id>/` 里。拿项目根去查，那段就在别的目录下，
            // 认不出来 = owner 为 null = 签发者补不上，resolveConversationCli 少一条依据，
            // 可能挑成别家 → dropResume，用户看到「这段对话的来源认不出来了」。
            const owner = await window.api.agentChat
              .resumeOwner(savedResumeId, effectiveCwd)
              .catch(() => null)
            if (cancelled) return
            if (owner) {
              resumeCli = owner
              setAgentResumeId(tabId, leafId, savedResumeId, owner) // 补签发者，下次不用再查
            }
          }
          const pick = resolveConversationCli(usable, {
            pinned: pinnedCli,
            resumeCli,
            hasResume: !!savedResumeId,
            lastUsed: readLastCli(),
            chosenAcp: chosenAcpAgents(),
            // 从插件「开始对话」过来的：没钉 agent 时只在接得上插件的几家里推测，不落到上次用的新 agent（P2c-2 任务 9）
            needsPlugins: pluginIds.length > 0,
            // 那家新 agent 现在没打开：还是它，续接 id 留着（P2d 任务 4 ★9）
            listed: list
          })
          if (pick.dropResume && savedResumeId) {
            // An unavailable/unknown CLI is not permission to destroy a scoped native identity.
            const history = await window.api.agentChat.loadHistory(histKey,savedResumeId).catch(() => null)
            if (cancelled) return
            if (!history || history.hasPersonalRoleSnapshot) {
              setStartError(tr('chat.view.personalRoleRestoreBlocked'))
              await editPaneConfig(() => setSelected(cur => cur ?? list.find(c=>c.id===resumeCli) ?? null))
              return
            }
            // 选出来的不是签发者：**id 不能跟过去**，递给一个认不得它的 harness 就是事故
            setAgentResumeId(tabId, leafId, '')
            // 这是**告知**不是崩溃：会话已经开成新的了，只是接不回上下文。
            // 按 2026-09-05 的规矩归为警告 —— 5s 没 hover 自动消失，也能手动关。
            setSendError({
              fatal: false,
              text: resumeCli
                ? tr('chat.view.resumeLost', { cli: agentDisplayName(resumeCli), now: pick.cli?.displayName ?? tr('chat.view.resumeOther') })
                : tr('chat.view.resumeUnknown')
            })
          }
          await editPaneConfig(() => setSelected((cur) => cur ?? pick.cli ?? list.find(c => c.chatSupported) ?? list[0] ?? null))
        })()
      })
      // 首次就读不出列表：除了清空，还要说一句（与 refreshClis 出错同一句）——没有选中项时横幅靠 discoveryError 才出「检测出错 + 重新检测」，
      // 不说的话 CLI 芯片（列表空）与发送键都禁用，面板卡死只能关掉重开（P2c-1 任务 14 复核：黄卡删掉之前，这里有它的重新检测）
      .catch(() => {
        if (!cancelled) { setClis([]); setDiscoveryError(tr('chat.view.detectIncomplete')) }
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 派活：pane 里带了首条任务就自动发出去。
  //
  // **等 selected 就绪才发** —— CLI 探测是异步的，早发一步 handleSend 会因为
  // 没有 selected 直接 return，那条任务就永远发不出去了（表现是「派了活但那个
  // agent 一直空着」，最难查的一种）。
  //
  // 用 ref 保证**只发一次**：清 store 是异步的，两次渲染之间它可能还没落地；
  // 而且首发失败（CLI 起不来）时也不该重试 —— 那会变成一个不断重开进程的循环。
  // 失败的结果照常显示在这个节点里，你看到了自己决定要不要重来。
  const firedRef = useRef(false)
  useEffect(() => {
    if (firedRef.current || !initialMessage || !selected || sessionId || starting) return
    // 别的对话交过来的活：存档名一开始就定了，先读完存档再发。不等的话，发出去时存下的这一条会被晚到的那次读取当成历史，显示两遍、也存两遍
    if (isDispatchKey(histKey) && historyLoadedKey !== histKey) return
    firedRef.current = true
    clearInitialMessage(tabId, leafId)
    setText(initialMessage) // 让它显示在输入框里，看得出这条是派给它的
    void handleSend(initialMessage)
    // handleSend 不进依赖：它每次渲染都是新函数，进依赖会变成死循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMessage, selected, sessionId, starting, clearInitialMessage, tabId, leafId, histKey, historyLoadedKey])

  // 预填：pane 里带了 draft 就摆进输入框，**不发送**（徽标菜单「合并到主干」）。
  // 不等 selected —— 它不起会话，没什么好等的；用 ref 保证只填一次，
  // 否则清 store 落地前的那次重渲染会把用户已经开始改的输入框覆盖回去。
  const draftFiredRef = useRef(false)
  useEffect(() => {
    if (draftFiredRef.current || !draft) return
    draftFiredRef.current = true
    setText(draft)
    clearAgentDraft(tabId, leafId)
  }, [draft, tabId, leafId, clearAgentDraft])

  /** override：派活时直接把任务传进来 —— 不走 state，因为同一帧里 setText 还没生效 */
  /** 把这个视图接到一个会话的事件流上。
   *
   *  **两条路共用**：自己 start 起来的（handleSend），和接管一个已经在跑的
   *  （从协作看板点进来 —— 那个 agent 的画布节点可能早被关掉了，进程却还在跑）。
   *
   *  preload 从模块加载期就按 sessionId 缓冲事件，这里订阅时会先回放攒下的再转实时，
   *  所以接管一个跑到一半的会话不会只看到「从现在开始」的半截输出。 */
  const [recoveredDraft, setRecoveredDraft] = useState<{text:string;id:number;items?:AttachmentItem[];retried?:{text:string;payload:string;paths:string[]}}>()
  // 发出去过的附件：路径 → 条目（有上限的内存表）。未投递恢复（message.unsent）时按路径认回芯片；
  // 重启之后表没了就退回只回填带路径的文字。只回填草稿，由用户再次发送，不接自动重试（03b 未投递恢复护栏）
  const sentAttachmentsRef = useRef(new Map<string, AttachmentItem>())
  /** 对方报的命令名（拼消息 / 拆回草稿用，shared/attachments.ts 的 leadingCommand）：事件回调里也要读，所以是 ref */
  const commandNamesRef = useRef<string[]>([])
  commandNamesRef.current = chipCaps?.nativeSlash?.map((c) => c.name) ?? []
  const restoreUnsentDraft = (text: string, onlyIfEmpty?: true): void => {
    const { text: draft, items } = restoreUnsent(text, sentAttachmentsRef.current, commandNamesRef.current)
    setRecoveredDraft((previous) => ({ text: draft, items, id: (previous?.id ?? 0) + 1, ...(onlyIfEmpty ? { onlyIfEmpty } : {}) }))
  }
  /** 本窗口发出去的原文：引擎拒收时只自动填回这些（`unsentRestore.ts`「消息兜底」） */
  const sentPayloadsRef = useRef<string[]>([])
  /** 放出去过的电脑消息：ref → 它的乐观气泡。fatal 放回队首再放行时替换掉上一次那个，不叠两条；被同步拒收时按它撤回 */
  const queuedEntriesRef = useRef(new Map<string, SentMessage>())
  // 待发送队列在主进程（电脑和手机共用一份，P1b）：这里只有镜像 + 草稿表，见 useMainQueue.ts
  const mainQueue = useMainQueue(sessionId)
  const mainQueueRef = useRef(mainQueue)
  mainQueueRef.current = mainQueue
  /** 入队的 IPC 还没回来的条数：新建对话照旧把它当「正在发送」挡住（同原来队列的 sendingId） */
  const enqueuingRef = useRef(0)
  /** queue.* 事件给出的要做的事（建 / 撤气泡、记甘特、放回草稿）：每次渲染换成最新的，attachTo 的闭包经它调 */
  const queueOutRef = useRef<(sid: string, out: NonNullable<MirrorOut>) => void>(() => {})
  /** ChatToolbar 登记的「把草稿放回输入框」（取消排队那条的放法：接在正在打的内容前面、芯片、附件），queue.returned 时调 */
  const draftRestoreRef = useRef<((d: SendDraft) => void) | null>(null)
  const registerDraftRestore = useCallback((fn: ((d: SendDraft) => void) | null) => { draftRestoreRef.current = fn }, [])
  // 有会话后 pane.pluginIds 只认主进程（spec 7.1）：整份状态事件带 rev，比 IPC 回包晚到的旧事件被 acceptPluginRev 丢掉
  // （接入 / 移除的 IPC 回包走 pluginChatCore，与这里共用同一张 rev 表）。pluginRev < 0 = 还没收到过新形状的事件（含历史回放的旧形状），不动 pane
  useEffect(() => {
    if (!sessionId || !view || view.pluginRev < 0) return
    if (acceptPluginRev(sessionId, view.pluginRev)) void Promise.resolve(setAgentPluginIds(tabId, leafId, view.plugins.map((p) => p.id))).catch(() => setStartError(tr('teamTasks.send.error.config')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, view?.pluginRev])
  const recoveryReady=useRef<()=>boolean>(()=>false)
  recoveryReady.current=()=>historyLoadedKey===histKey&&!starting&&!view?.busy&&!switchingRef.current&&mainQueueRef.current.view.items.length===0
  useEffect(()=>recoveryRegistry.register('history:'+leafId,{
    ready:()=>recoveryReady.current(),
    flush:async()=>{
      await Promise.allSettled([...historyWrites.current])
      if(!recoveryReady.current())return false
      const args=latestSaveRef.current
      if(!args)return true
      if(!await writeHistory(...args).catch(()=>false))return false
      if(latestSaveRef.current!==args)return false
      if(pendingSaveRef.current===args)pendingSaveRef.current=null
      return recoveryReady.current()
    }
  }),[leafId])

  const attachTo = (sid: string, cliId = selected?.id): void => {
    let subscribing = true
    const attachedHistory = histKeyRef.current
    const attachGeneration = ++roomAttachGeneration.current
    const previousRoomSession = roomAttachedSession.current
    roomAttachedSession.current = sid
    unsubRef.current?.()
    // 上一个订阅攒着的画面先刷掉（同一个 reducer 的较新状态，不会倒退）
    viewFlusherRef.current?.flush()
    if (previousRoomSession !== sid) reducerRef.current.clearRoomReviewDrafts()
    const islandResult = createIslandResultCollector()
    let goalUserCount = 0
    if (cliId) useStore.getState().setPtyHarness(sid, cliId)
    /** 本会话最近一轮给灵动岛的回答。宽限到期转「完成」时 lastDoneAt 会变，要按新时刻重新登记 */
    let lastIslandResult: Parameters<typeof putIslandResult>[2] | null = null
    bgGraceRef.current?.dispose()
    crewWaitRef.current?.drop()
    // 后台刚清空、还在等它续一轮（宽限中）也先不算停：这时放下运行态，宽限到点再放一次会多弹一张空的完成卡
    const crewWait = createCrewWait(async () => crewStillOut(await window.api.agentChat.listSessions(), sid) || grace.holding(), subscribeTeamBriefs)
    crewWaitRef.current = crewWait
    // 宽限到期（后台清空后 5 秒没等到续轮）：转成普通完成。定时器回调里重新核对会话仍是这一个
    const grace = createBackgroundGrace({ set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }, () => {
      if (!aliveRef.current || bgGraceRef.current !== grace) return
      const v = reducerRef.current.view()
      if (v.busy || v.background.length > 0) return
      if (crewWait.holding()) crewWait.look()
      else expireBackgroundGrace(useStore.getState, sid, (doneAt) => {
        if (lastIslandResult) putIslandResult(sid, leafId, lastIslandResult, doneAt)
      })
      const now = useStore.getState()
      noteRunning(sid, false, {
        projectId: now.tabs.find((t) => t.id === tabId)?.projectId ?? '',
        leafId,
        kind: 'agent'
      })
    })
    bgGraceRef.current = grace
    dropIslandResult(sid)
    unsubRef.current = attachRoomReviewDrafts({
      sessionId: sid,
      isCurrent: () => aliveRef.current && roomAttachGeneration.current === attachGeneration,
      subscribe: (id, onEvent) => window.api.agentChat.onEvent(id, onEvent),
      list: id => window.api.room.listReviewDrafts(id),
      snapshot: () => reducerRef.current.view().roomReviewDrafts,
      apply: snapshot => { reducerRef.current.mergeRoomReviewDrafts(snapshot); viewFlusherRef.current?.push(reducerRef.current.view(), true) },
      onEvent: (e: ChatEvent) => {
      // 「这个会话真连上了」只给登录面板听（它自己订着同一条，acpSetupRunner.ts）：不是对话里发生的事，下面归约、队列镜像、通知、灵动岛、甘特都不看（P2c-2 任务 5）
      if (e.k === 'session.connected') return
      reducerRef.current.push(e)
      if (!aliveRef.current) return
      // 消息兜底：引擎拒收且一个字没回 → 原话填回输入框（空着才填）。只认本窗口发的：重开对话时那张表是空的，回放历史不会塞旧话；
      // 不看 subscribing —— 头一条常常在订阅接上之前就被拒，走的是 preload 攒下的回放
      if (e.k === 'message.unsent' && e.unanswered) {
        const own = takeSentPayload(sentPayloadsRef.current, e.text)
        if (own !== null) restoreUnsentDraft(own, true)
      }
      const feed = currentShelf.current
      if (feed && feed.ctx.historyKey === attachedHistory && histKeyRef.current === attachedHistory) {
        if(e.k === 'plugin.call' && e.active) subscribing ? feed.history([e.id]) : feed.plugin(e.id,sid+':'+e.callId)
        if(e.k === 'exec.start' && e.tool) {
          const id = verifiedPluginOf({...e,state:'running'},pluginInfosRef.current,false)
          if(id) subscribing ? feed.history([id]) : feed.plugin(id,sid+':'+e.execId)
        }
        if(!subscribing && e.k === 'turn.modified'){
          const source=reducerRef.current.view().turns.find(t=>t.execs.some(x=>x.execId===e.execId))
          for(const output of e.files)if(source?.modified?.some(o=>o.path===output.path&&o.at===output.at))feed.output(output)
          for(const output of e.created ?? [])if(source?.created?.some(o=>o.path===output.path&&o.at===output.at))feed.output(output)
        }
        if (!subscribing && (e.k === 'exec.changes' || (e.k === 'exec.done' && e.ok))) {
          const exec = reducerRef.current.view().turns.flatMap(t=>t.execs).find(x=>x.execId === e.execId)
          if (exec?.writePaths?.length || exec?.observedPaths?.length) feed.code(sid+':'+e.execId)
        }
        if(!subscribing && e.k === 'turn.output') feed.output(e.output)
      }
      if (isReviewDraftEvent(e)) {
        viewFlusherRef.current?.push(reducerRef.current.view(), true)
        return
      }
      // 待发送队列的镜像（P1b，队列本身在主进程）：每个事件都给它看——放出去那条的草稿要跟着 turn.done / fatal / message.unsent 走。
      // 暂停、放回队首、只在真结束后放下一条，都是主进程自己按这些事件做的，这里不再推演。
      // queue.* 只给界面画队列条、建 / 撤气泡、放回草稿（归约器忽略它们），不进下面的通知 / 灵动岛 / 甘特：
      // 甘特的候选在 queue.released 时挂上（主进程先推它、再同步推这一条的 turn.start），由 turn.start 转成记录。
      // 按这里的 sid 进镜像，**不拿渲染时的 sessionId 挡**：attachTo 早于 setSessionId 的重渲染，订阅时同步回放的事件会被丢掉（裁定 R12）
      const qOut = mainQueueRef.current.onEvent(sid, e)
      if (qOut) queueOutRef.current(sid, qOut)
      if (e.k.startsWith('queue.')) return
      // session.ready 带的是 **CLI 自己的**会话 id（session.ts 拿它填 SessionRecord.resumeId）。
      // 写回 PaneState → 随 canvas.json 落盘 → 下次打开这个节点接得上上下文。
      // 每轮都会来一次，setAgentResumeId 里对相同值直接返回原对象，不会白白制造新状态。
      // 签发者 = 此刻跑着的这个 cli。**谁报回的 id 就记谁**，重挂载时不再猜归属。
      if (e.k === 'session.ready' && e.sessionId) setAgentResumeId(tabId, leafId, e.sessionId, cliId)
      const v = reducerRef.current.view()
      const completedResult = islandResult.push(e)
      // 灵动岛的短目标：用户又发了一条话（用户轮次数变多）就先拿它占位；
      // AI 稍后用 set_turn_goal 改写得更准。按「用户轮次数」判而不是按 turn.start（同一句话连发两遍也算新一轮），
      // 因为用户轮次与 turn.start 谁先到不固定。
      {
        const users = v.turns.filter((t) => t.role === 'user')
        if (users.length > goalUserCount) {
          goalUserCount = users.length
          useStore.getState().setPtyGoal(sid, goalFromAsk(stripHostMarkers(users[users.length - 1].text)), 'ask')
        }
      }
      if (e.k === 'turn.start') {
        dropIslandResult(sid)
        lastIslandResult = null
        crewWait.drop()
      } else if (e.k === 'turn.done' && !completedResult) crewWait.drop() // 被打断的一轮不报完成，也就没有谁来放「进行中」：这里放
      // 只合并画面刷新；下面的通知 / 灵动岛照旧逐个事件立刻处理
      viewFlusherRef.current?.push(v, !coalescible(e))
      // ── 接进全局的通知系统 ──────────────────────────────────────
      // 运行监视 / 待处理列表 / 灵动岛 / 提示音 / 侧栏与抽屉的项目状态点，
      // 全都读 runningPtys + attentionPtys 这两份信号（machine.ts 的 statusOf）。
      // 终端那边由 TerminalView 按标题 spinner 的起落写入；AI 对话这边就是
      // turn.start / turn.done —— 语义完全对得上，不需要新造一套通知机制。
      //
      // **这两个 action 的参数名叫 ptyId 是历史包袱**，它们要的其实是「任务 id」；
      // 这里传会话 id，machine.locate 已经认得（见那边的说明）。
      const st = useStore.getState()
      // 协同板的交集告警：板在每轮结束后重算，徽标要跟着变。
      // **worktree 从 store 现读，不用闭包里那个**——这个回调在 attach 那一刻
      // 就定型了，而 worktree 是第一次发消息时才建出来的，闭包里那个值永远是
      // undefined，告警会静默地永不出现。
      // 不跟 isTeamOwned 走：团队派生的 agent 恰恰是最需要看交集的那批。
      if (e.k === 'turn.done') {
        const wtTab = st.tabs.find((t) => t.id === tabId)
        const wtLeaf = wtTab && collectLeaves(wtTab.root).find((l) => l.id === leafId)
        const wt = wtLeaf?.pane.kind === 'agent' ? wtLeaf.pane.worktree : undefined
        if (wt)
          void window.api.board
            .read(cwd)
            .then((b) => {
              if (aliveRef.current)
                setBranchOverlap(b.overlaps.some((o) => o.branches.includes(wt.branch)))
            })
            .catch(() => {})
      }
      if (assistantPane && e.k === 'turn.done') noteAssistantReply()
      if (!isTeamOwned && !assistantPane) {
        // · 后台任务还在跑（本轮已结束）也算「在跑」：灵动岛/侧栏/看板不能在这段说完成（2026-09-28）
        // · turn.start 先清提醒：后台一直在跑时运行态不落下，setPtyRunning(true) 那一跳不会清（2026-09-29）
        // · 只有 turn.start 摘标记；后台清空后给续轮 5 秒宽限，期间运行态撑住、标记与通知不动——
        //   否则 lastDoneAt 一变灵动岛闪一张无声的「已完成 · 未取得本轮最终回答」（2026-09-29 真机 3/3）
        // · 说完了在等派出去的人时，别的事件也不许把运行态放下来（crewWait.holding）
        const running = applyChatSignal(st, sid, e.k, v, grace, crewWait.holding())
        noteRunning(sid, running, {
          projectId: st.tabs.find((t) => t.id === tabId)?.projectId ?? '',
          leafId,
          kind: 'agent',
          // 甘特图显示节点名而不是「AI 对话 N」
          name: () => snapshotName(useStore.getState(), leafId)
        })
        if (e.k === 'turn.done' && completedResult) {
          const doneAt = useStore.getState().ptyTiming[sid]?.lastDoneAt ?? 0
          putIslandResult(sid, leafId, completedResult, doneAt)
          lastIslandResult = completedResult
          // 读会话表期间用户可能已换模块/会话/轮次；旧结果不许再点亮通知。
          const stillCurrent = (): boolean => {
            const state = useStore.getState()
            const tab = state.tabs.find((t) => t.id === tabId)
            const leaf = tab && collectLeaves(tab.root).find((l) => l.id === leafId)
            return aliveRef.current && leaf?.pane.kind === 'agent' &&
              leaf.pane.sessionId === sid && islandResult.current(completedResult) &&
              // 两边都按 ?? 0 取：后台任务从这一轮开始就在跑时，运行态从没落下过、lastDoneAt 一直是 undefined，
              // 左边不补 0 的话 `undefined === 0` 永远不等，提示会被当成过期丢掉
              (state.ptyTiming[sid]?.lastDoneAt ?? 0) === doneAt &&
              // 「在跑」只因为后台任务就不算过期（后台从这一轮开始就在跑时，运行态一直为真）；
              // 按查询回来那一刻的最新视图判断，AI 自己又开始说话（busy）才算过期
              (!state.runningPtys.includes(sid) || !reducerRef.current.view().busy)
          }
          // 提醒之前先定性：后台还有任务 → 标「后台运行中」（换提示音、灵动岛不说完成）；
          // 按**此刻**的视图判，查会话表期间后台可能已经跑完了。标记要先于 flag 写入，
          // useNoticeSound 虽然等 250ms 再选音，也别让它赌时序（2026-09-29）
          const flagDone = (): void => {
            const now = useStore.getState()
            now.setPtyBackground(sid, backgroundMarkFor(reducerRef.current.view(), Date.now()))
            now.flagAttention(sid)
          }
          crewWait.begin({
            current: stillCurrent,
            // 派出去的还在跑：这个会话在等它们，灵动岛该继续显示「进行中」
            hold: () => useStore.getState().setPtyRunning(sid, true),
            done: (waited) => {
              // 撑过的这会儿放下来（后台还有任务就归后台那条链放）。落下的时刻变了，回答按新时刻重新登记，不然灵动岛写「未取得本轮最终回答」
              if (waited && !reducerRef.current.view().background.length) {
                useStore.getState().setPtyRunning(sid, false)
                putIslandResult(sid, leafId, completedResult, useStore.getState().ptyTiming[sid]?.lastDoneAt ?? 0)
              }
              flagDone()
            }
          })
        }
      }
      }
    })
    // 订阅（连同回放攒下的事件）之后读一次主进程那份整份：接管 / 切视图重新挂载 / 从协作看板点进来接上的会话，
    // 队列可能早就排着（暂停 / 被卡挡着时不会再推）——不读的话镜像一直空着，新建对话不问就把它们清掉（裁定 R12）
    subscribing = false
    mainQueueRef.current.attach(sid)
  }

  /** 换一段新对话：结束当前会话，给节点写一个新 chatId，界面回到空态。
   *
   *  **旧那段不删** —— 它按旧 key 躺在磁盘上，之后还能从空态的
   *  「接上上次的对话」认回来。这里换的只是「这个窗口现在挂哪一段」。
   *
   *  为什么连会话一起停：用户要的是「重启一个任务」。留着旧进程的话，
   *  新对话的第一条消息会带着旧 resumeId 续上去，那就不是新的了。 */
  const handleNewChat = async (discardQueue = false, approvedQueue?: readonly number[]): Promise<void> => {
    if (!nodeRef) return
    if (switchingRef.current) return
    // 先判在跑：在跑反正新建不了（taskRunning），不先拦的话还排着消息时要先确认「放弃排队的」、确认完才告诉你在跑——白确认一次（P1b Task 6 评审）
    if (view?.busy || enqueuingRef.current > 0) {
      setArchiveError(tr('chat.view.taskRunning'))
      return
    }
    // 排着的（含手机排的）读主进程队列的镜像；确认丢弃后 agentChat:stop 收尾时主进程把队列一起清掉
    const queued = mainQueueRef.current.view.items
    const queueIds = queued.map(item => item.id)
    if (queued.length && !discardQueue) {
      useStore.getState().requestConfirm({ message: tr('chat.view.queuedLeft', { n: queued.length }), confirmLabel: tr('chat.view.discardNew'), onConfirm: () => {
        handleNewChat(true, queueIds)
      } })
      return
    }
    // The confirm dialog's own onClick runs pending.onConfirm() then cancel() synchronously
    // (ConfirmDialog.tsx), and this whole function body runs synchronously up to here — so
    // popping a SECOND requestConfirm from inside onConfirm would just get wiped by that same
    // cancel() before the user ever sees it (independent review finding, 2026-11-08). Surface a
    // plain archive error instead, same as every other "state changed under us" case below.
    if (queued.length && approvedQueue && JSON.stringify(approvedQueue) !== JSON.stringify(queueIds)) {
      setArchiveError(tr('chat.view.stateChanged'))
      return
    }
    const originalTab = useStore.getState().tabs.find(t => t.id === tabId)
    const originalPane = originalTab && collectLeaves(originalTab.root).find(l => l.id === leafId)?.pane
    const originalCwd = originalTab?.cwd
    const originalOwner = originalPane?.kind === 'agent' ? originalPane.owner : undefined
    const ownerCurrent = (): boolean => {
      if (!aliveRef.current || sessionIdRef.current !== sessionId) return false
      const st = useStore.getState(), tab = st.tabs.find(t => t.id === tabId)
      const pane = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
      const [fid, nid] = nodeRef.split('|')
      const node = st.canvas.frames.find(f => f.id === fid)?.nodes.find(n => n.id === nid)
      return !!pane && pane.kind === 'agent' && originalPane?.kind === 'agent' && pane.owner === originalOwner &&
        pane.roleId === originalPane.roleId && pane.worktree === originalPane.worktree && pane.accountId === originalPane.accountId &&
        pane.scenarioPackId === originalPane.scenarioPackId && pane.cli === originalPane.cli && pane.pluginIds === originalPane.pluginIds &&
        tab?.cwd === originalCwd && (pane.sessionId || null) === sessionId && !!node && node.leafId === leafId && (node.chatId ?? node.id) === histKey
    }
    if (!ownerCurrent()) return
    const inputCurrent = recoveryRegistry.captureEdits([
      ...['startup:text:', 'startup:chips:', 'followup:text:', 'followup:chips:', 'picked:startup:', 'picked:followup:'].map(prefix => 'state:' + prefix + leafId),
      ...['startup', 'followup'].flatMap(mode => ['state:attach:', 'pending:attach:', 'state:imgrefs:'].map(prefix => prefix + leafId + ':' + mode))
    ])
    switchingRef.current = true
    try {
      const snapshot = trimForSave([...restored.turns, ...mergeUserMessages(view ?? EMPTY_VIEW, sentMessages).turns])
      const savedRevision = latestSaveRef.current
      const args = latestSaveRef.current?.[0] === histKey ? latestSaveRef.current : [histKey, snapshot, savedResumeId || null, cwd, savedResumeCli || null, nodeRef.split('|')[1] || leafId,originalPane?.kind==='agent'&&originalPane.accountId&&originalPane.accountId!=='default'?originalPane.accountId:null] as Parameters<typeof window.api.agentChat.saveHistory>
      const saved = !args[1].length || await writeHistory(...args).catch(() => false)
      if (!aliveRef.current) return
      if (!saved) { setArchiveError(tr('chat.view.saveFailKept')); return }
      const unchanged = (): boolean => ownerCurrent() && inputCurrent() && !reducerRef.current.view().busy && enqueuingRef.current === 0 &&
        latestSaveRef.current === savedRevision && JSON.stringify(mainQueueRef.current.view.items.map(item => item.id)) === JSON.stringify(queueIds)
      if (!unchanged()) { setArchiveError(tr('chat.view.stateChanged')); return }
      try { await managedPaneConfig.edit(leafId, () => {}) } catch { setArchiveError(tr('teamTasks.send.error.config')); return }
      if (!unchanged()) { setArchiveError(tr('chat.view.stateChanged')); return }
      revokeHandoffScope(leafId)
      latestSaveRef.current = null
      pendingSaveRef.current = null
      setArchiveError('')
      setHistoryOpen(false)
      const [fid, nid] = nodeRef.split('|')
      if (!fid || !nid) return
      // 队列本身不用这边清（下面 agentChat.stop 收尾时主进程清）；这边只丢草稿表与气泡记录
      mainQueueRef.current.drafts.clear()
      queuedEntriesRef.current.clear()
      // 旧会话若在「后台运行中」/ 5 秒宽限里、或者在等它派出去的人，运行态是它们撑着的：下面换成新 id 后
      // 再没人摘它（卸载清理读 sessionIdRef 时已是新 id），旧 id 会永远挂在「运行中」。
      // 必须在丢掉 bgGraceRef 之前判——要问它此刻是否在宽限中（notify/backgroundNotice.ts）
      if (sessionId && retireChatSession(useStore.getState, sessionId, bgGraceRef.current, reducerRef.current.view(), crewWaitRef.current?.holding())) dropIslandResult(sessionId)
      if (sessionId) window.api.agentChat.stop(sessionId)
      unsubRef.current?.()
      unsubRef.current = null
      roomAttachedSession.current = null
      bgGraceRef.current?.dispose()
      bgGraceRef.current = null
      crewWaitRef.current?.drop()
      crewWaitRef.current = null
      personalRoleDrafts.drop(leafId,histKey)
      const renewal = personalRenewal(originalPane)
      setAgentSessionId(tabId, leafId, '')
      if (renewal !== 'separate') {
        setAgentResumeId(tabId, leafId, '')
        setBranchOverlap(false)
        useStore.getState().startNewChat(fid, nid, renewal === 'neutral')
      }
      // 本地状态全部回到「这个节点刚建出来」的样子。
      // **reducer 也要换新的** —— 不换的话上一段的轮次还留在里面，
      // 新会话第一个事件会接在旧对话后面。
      reducerRef.current = createChatReducer()
      adoptedRef.current = false
      setSessionId(null)
      // 上一段攒着的画面丢掉，不然 100ms 后会把旧对话刷回来
      viewFlusherRef.current?.dispose()
      setView(null)
      if (renewal === 'separate') {
        // The old node keeps its original history key, CLI resume ID and role/worktree binding.
        setRestored({ turns: snapshot, resumeId: savedResumeId || null, resumeCli: savedResumeCli || null })
      } else {
        setRestored({ turns: [], resumeId: null, resumeCli: null })
        setStartedAt(null)
        setSummaryNodes([])
      }
      setSentMessages([])
      setRecoveredDraft(undefined)
      setSendError(null)
      setText('')
      emptySlash.picked.set([])
      if (renewal === 'separate' && originalPane?.kind === 'agent') {
        const st = useStore.getState()
        // Keep CLI, scenario and account choices; never pass a resume, a role or a worktree to the new node.
        const fresh = await st.addAgentNode(fid, {
          cwd, cli: originalPane.cli, scenarioPackId: originalPane.scenarioPackId,
          accountId: originalPane.accountId, manualRoleChoice: true
        })
        if (!fresh) { if (aliveRef.current) setArchiveError(tr('chat.view.stateChanged')); return }
        const after = useStore.getState()
        const neighbour = after.canvas.frames.find(f => f.id === fid)?.nodes.find(n => n.leafId === fresh)
        if (neighbour && after.viewMode === 'canvas') after.focusCanvasNode(fid, neighbour.id, { fit: true })
      }
    } finally { switchingRef.current = false }
  }

  /** 准备中按了发送：等准备好自动发（isPreparingStartup） */
  const [pendingSend, setPendingSend] = useState(false)
  // 准备好了就把刚才按下的那次发送补发出去。发的是**此刻**输入框里的内容 —— 等待期间改过就发改过的，清空了就不发。
  // **必须放在 `if (sessionId)` 那个提前 return 之前**：放在后面，会话一起来这个 Hook 就不跑了，React #300 整个面板崩掉（2026-10-02 实测撞到）
  const preparingKind = startupPhaseOf({ clis, selected, starting, startError }).k
  useEffect(() => {
    if (!pendingSend || isPreparingStartup(preparingKind, refreshingClis, authChecking)) return
    setPendingSend(false)
    // 等着的这次本来就是真检测：刚落定的结论算数，当作已经替这次按下查过。再查一遍白等一次，第二次落定时还会把焦点从用户正在打字的地方抢走
    if (auth?.checked && auth.cli === selected?.id) acpSendCheckedRef.current = auth.cli ?? null
    const rechecked = acpSendCheckedRef.current
    void handleSend(undefined, undefined, 'desk')
    // 「替这次按下重查过」用完就清，下次再按可以再查（handleSend 到闸门那里是同步的）。只清补发**之前**就有的那个：这次补发自己又要重查时（准备中按的发送），
    // 刚记上的得留着，不然查完还没登好又查、一遍遍起它的进程
    if (acpSendCheckedRef.current === rechecked) acpSendCheckedRef.current = null
  }, [pendingSend, preparingKind, refreshingClis, authChecking])
  // 首启落地登记的第一句（store/pendingFirstSend.ts，首启 v2 任务 6）：新对话就绪、还没有任何轮次时取一次（取即删，只发一次）。
  // 模型选择走选择器同一个 setPageChoice，文字放进输入框，下一拍再按回车那一个 handleSend 发出去 —— 不另拼消息；
  // 还在准备 / 没登录等闸门照常拦（字留在输入框，准备好由上面的 pendingSend 补发）
  // 取与发分两拍：取走的那份放在 firstSendClaim 里，真发出去那一拍 sent()；中间被卸载（画布视口裁剪会卸挂载）就放回，重挂载照样发（任务 8）
  const [firstSendArmed, setFirstSendArmed] = useState<string | null>(null)
  const firstSendClaim = useRef<FirstSendClaim | null>(null)
  useEffect(() => () => { firstSendClaim.current?.release(); firstSendClaim.current = null }, [])
  useEffect(() => {
    if (!selected || sessionId || starting || historyLoadedKey !== histKey || restored.turns.length) return
    const p = claimFirstSend(leafId)
    if (!p) return
    firstSendClaim.current = p
    if (p.choice) setPageChoice(selected.id, p.choice)
    setText(p.text)
    setFirstSendArmed(p.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, sessionId, starting, historyLoadedKey, histKey, restored.turns.length, leafId])
  useEffect(() => {
    if (firstSendArmed === null || text !== firstSendArmed) return
    setFirstSendArmed(null)
    firstSendClaim.current?.sent()
    firstSendClaim.current = null
    void handleSend(undefined, undefined, 'desk')
    // handleSend 不进依赖（同上）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSendArmed, text])
  // Shared parameter-only preflight. Filesystem preparation is not message delivery.
  // 流程本体在 paneStartPrep.ts（手机起对话也走它）；这里只把这个面板此刻手上的东西交过去
  const prepareStart = (current: () => boolean, write: (action: () => void | Promise<void>) => Promise<void>, afterCwd?: (cwd: string) => Promise<void>) => preparePaneStart({
    selected, epoch: () => selectionEpoch.current, schedulePane, assistantPane, assistantChatKey, isTeamOwned, teamRole, teamLink, teamAssign, teamModel, pinnedCli,
    roleDraftOrigin, savedResumeId, histKey, historyLoadedKey, restoredTurns: restored.turns.length, newHistory, snapshot: () => snapshotAt.current,
    leafId, nodeId: nodeRef.split('|')[1] || undefined, attachKey, roleId, cwd, effectiveCwd, worktree, pluginIds,
    startupChoices, rememberedModels, mayInheritModels, ownModel, paneAccountId, sessionId, acct, acctId, hasExtraAccounts: accountsState.accounts.length > 0,
    startupCloudMachine, ready: () => !switchingRef.current && !authChecking && !refreshingClis && !blockedByAuth,
    askFirst: () => localStorage.getItem('eas.agentchat.approvalhook') === '1', sandboxChoice, approvalChoice, drafts: personalRoleDrafts,
    api: {
      roles: () => window.api.roles.list(), prefs: () => window.api.prefs.get(), accounts: () => window.api.accounts.get(),
      loadHistory: (key, resumeId) => window.api.agentChat.loadHistory(key, resumeId), worktreeAdd: (dir, id) => window.api.roles.worktreeAdd(dir, id),
      saveCanvas: () => window.api.canvas.save(serializeCurrentCanvas(useStore.getState()))
    },
    paneNow: () => { const tab = useStore.getState().tabs.find(t => t.id === tabId); return tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane },
    setWorktree: wt => setAgentWorktree(tabId, leafId, wt), setAccount: id => useStore.getState().setAgentAccount(tabId, leafId, id),
    // 不静默降级：告诉用户会直接改主工作区，点「继续」才起
    confirmNotGit: role => new Promise<boolean>((resolve) => requestConfirm({ message: tr('chat.view.notGit', { name: roleText(role, 'name') }), confirmLabel: tr('chat.view.continue'), onConfirm: () => resolve(true), onCancel: () => resolve(false) })),
    tr, teamLinkParams, isPluginRoleId
  }, current, write, afterCwd)
  // Persistent host registration, not an auto-send effect. A decision can only attach its actual main SID.
  const sendPaneLatest = useRef({ prepareStart, selected, attachTo })
  sendPaneLatest.current = { prepareStart, selected, attachTo }
  useEffect(() => {
    const pane = { agentLeafId: leafId, ...(nodeRef.split('|')[1] ? { agentNodeId: nodeRef.split('|')[1] } : {}) }
    let ticket: PaneConfigTicket | undefined
    let initialSid: string | undefined
    let boundSid: string | undefined
    const retiredSids = new Set<string>()
    let cli: string | undefined
    let scopeRevision: number | undefined
    const originalPane = (): Extract<import('../../layout').PaneState, { kind: 'agent' }> | undefined => {
      const st = useStore.getState()
      const tab = st.tabs.find(t => t.id === tabId)
      const leaf = tab && collectLeaves(tab.root).find(l => l.id === leafId)
      if (!leaf || leaf.pane.kind !== 'agent' || leaf.pane.owner) return undefined
      const nodes = st.canvas.frames.flatMap(f => f.nodes).filter(n => n.leafId === leafId)
      if ((nodes[0]?.id ?? undefined) !== pane.agentNodeId || nodes.length > 1) return undefined
      if (nodes[0] && (nodes[0].chatId ?? nodes[0].id) !== histKey) return undefined
      if (boundSid && leaf.pane.sessionId && leaf.pane.sessionId !== boundSid) return undefined
      if (!boundSid && initialSid !== undefined && (leaf.pane.sessionId || '') !== initialSid) return undefined
      return leaf.pane
    }
    const ownerCurrent = (): boolean => !!originalPane() && (scopeRevision === undefined || handoffScopes.revision() === scopeRevision)
    const off = roomSendController.register(leafId, {
      current: () => ownerCurrent() && (!ticket || ticket.current()),
      prepare: async attemptCurrent => {
        ticket = undefined; scopeRevision = undefined; initialSid = undefined; boundSid = undefined
        const original = originalPane()
        if (!original || !aliveRef.current) throw Error('stale')
        scopeRevision = handoffScopes.revision()
        initialSid = original.sessionId || ''
        ticket = managedPaneConfig.track(pane, ownerCurrent, true)
        cli = sendPaneLatest.current.selected?.id
        if (initialSid) return
        composerLifetime.memory.activate()
        const own = ticket
        const prepared = await sendPaneLatest.current.prepareStart(() => own.current() && attemptCurrent(), own.write)
        if (!own.current() || !attemptCurrent()) throw Error('stale')
        const result = await window.api.room.prepareSendStart(pane, prepared)
        if (!own.current() || !attemptCurrent()) { await window.api.room.invalidateSendConfig(pane); throw Error('stale') }
        if (!result.ok) throw Error(result.error)
      },
      attach: sid => {
        if (initialSid || boundSid === sid || retiredSids.has(sid)) return // Warm/previously attached replies cannot reset another composer.
        if (!ticket || !ownerCurrent() || !ticket.current()) {
          // Only this original first intent's actual reply SID; never stop a replacement/known owner.
          const ownedElsewhere = useStore.getState().tabs.some(t => collectLeaves(t.root).some(l => l.pane.kind === 'agent' && l.pane.sessionId === sid))
          if (!ownedElsewhere) { retiredSids.add(sid); window.api.agentChat.stop(sid) }
          return
        }
        const original = originalPane()
        if (!original || original.sessionId && original.sessionId !== sid) return
        // Persist actual SID before checking mounted state; never invent a target or start twice.
        boundSid = sid
        if (!ticket.lifecycle(() => {
          composerLifetime.sessionId = sid
          setAgentSessionId(tabId, leafId, sid, cli)
        })) return
        if (!aliveRef.current) return
        setPreservedComposerSid(sid)
        if (roomAttachedSession.current !== sid) sendPaneLatest.current.attachTo(sid)
        setSessionId(sid)
      }
    })
    return () => { off() }
  }, [tabId, leafId, nodeRef, composerLifetime])
  // 换过的对话重开：以接手记录为准，把选中的那家、续接 id、账号对回现在这家（画布存档可能还停在换之前）。每次换只对一次，之后用户在下拉里另选照他的
  const alignedRuns = useRef('')
  useEffect(() => {
    if (!agentRuns || !clis || sessionId || paneSessionId || switchingRef.current || historyLoadedKey !== histKey) return
    const mark = histKey + ':' + agentRuns.epoch
    if (alignedRuns.current === mark) return
    alignedRuns.current = mark
    const cur = currentRun(agentRuns), c = clis.find((x) => x.id === cur.cli)
    if (c && selectedIdRef.current !== c.id) { selectedIdRef.current = c.id; setSelected(c) }
    if (savedResumeCli !== cur.cli || (savedResumeId ?? null) !== cur.resumeId) setAgentResumeId(tabId, leafId, cur.resumeId ?? '', cur.cli)
    if ((paneAccountId && paneAccountId !== 'default' ? paneAccountId : null) !== cur.accountId) void useStore.getState().setAgentAccount(tabId, leafId, cur.accountId ?? 'default')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentRuns, clis, sessionId, paneSessionId, historyLoadedKey, histKey])
  const [switching, setSwitching] = useState<string | null>(null)
  /** 把这条消息连同前面的对话交给另一家。null = 换成了；否则是给用户看的原因——没换成时旧会话、草稿都原样还在 */
  const switchAndSend = async (to: CliInfo, message: string, meta: SendMeta, resend = false): Promise<string | null> => {
    if (switchingRef.current) return tr('chat.switch.no.switching')
    switchingRef.current = true
    setSwitching(to.id)
    const old = sessionId, key = histKey
    try {
      const shown = [...restored.turns, ...mergeUserMessages(reducerRef.current.view(), sentMessages).turns]
      const account = paneAccountId && paneAccountId !== 'default' ? paneAccountId : null
      if (!await writeHistory(key, trimForSave(shown), savedResumeId || null, cwd, savedResumeCli || null, nodeRef.split('|')[1] || leafId, account).catch(() => false)) return tr('chat.view.saveFailKept')
      const params = await switchStartParams({
        to, runs: agentRuns, account, histKey: key, cwd, effectiveCwd, leafId, nodeId: nodeRef.split('|')[1] || undefined, attachKey, worktree, pluginIds,
        askFirst: localStorage.getItem('eas.agentchat.approvalhook') === '1', sandboxChoice, localChoices: startupChoices,
        api: { prefs: () => window.api.prefs.get(), accounts: () => window.api.accounts.get(), saveCanvas: () => window.api.canvas.save(serializeCurrentCanvas(useStore.getState())) }
      })
      if (!params) return tr('chat.switch.no.account')
      const entry: SentMessage = { text: meta.text, images: meta.images.length ? meta.images : undefined, files: meta.files?.length ? meta.files : undefined, ...(meta.refs?.length ? { refs: meta.refs } : {}), beforeTurnCount: 0, seq: nextSeq() }
      rememberPayload(sentPayloadsRef.current, message)
      const r = await window.api.agentChat.switchAgent(old, {
        ...params, message, origin: 'desk', ...(resend ? { resend } : {}), ...(scenarioPackId ? { scenarioPackId } : {}),
        display: { text: entry.text, seq: entry.seq, images: meta.images.map((i) => i.path), files: (meta.files ?? []).map((f) => ({ name: f.name, kind: f.kind, size: f.size })) }
      })
      if (!r.ok) return tr(`chat.switch.no.${r.reason}`) + (r.reason === 'failed' && r.error ? ' ' + r.error : '')
      const sid = r.sessionId
      stagedPicks.delete(key)
      // 会话已经归新的这家：先记到 pane 上（面板此刻不在了也找得到它），pane 都没了就停掉
      const tab = useStore.getState().tabs.find((t) => t.id === tabId)
      if (!tab || !collectLeaves(tab.root).some((l) => l.id === leafId)) { window.api.agentChat.stop(sid); return null }
      setAgentResumeId(tabId, leafId, '')
      setAgentSessionId(tabId, leafId, sid, to.id)
      if ((params.accountId && params.accountId !== 'default' ? params.accountId : null) !== account) void useStore.getState().setAgentAccount(tabId, leafId, params.accountId ?? 'default')
      if (old) {
        if (retireChatSession(useStore.getState, old, bgGraceRef.current, reducerRef.current.view(), crewWaitRef.current?.holding())) dropIslandResult(old)
        window.api.agentChat.stop(old)
      }
      latestSaveRef.current = null
      pendingSaveRef.current = null
      if (!aliveRef.current) return null
      countStarterSend()
      unsubRef.current?.()
      unsubRef.current = null
      roomAttachedSession.current = null
      reducerRef.current = createChatReducer()
      viewFlusherRef.current?.dispose()
      setView(null)
      setRestored((prev) => ({ turns: settleOnLoad(shown), resumeId: null, resumeCli: to.id, crew: prev.crew, agentRuns: prev.agentRuns }))
      setSentMessages([entry])
      adoptedRef.current = true
      if (old && preservedComposerSid === old) { composerLifetime.sessionId = sid; setPreservedComposerSid(sid) }
      selectedIdRef.current = to.id
      setSelected(to)
      attachTo(sid, to.id)
      noteSubmitted(sid, entry.text)
      setSessionId(sid)
      setSendError(null)
      void window.api.agentChat.loadHistory(key).then((h) => {
        if (!aliveRef.current || histKeyRef.current !== key || !h.agentRuns) return
        alignedRuns.current = key + ':' + h.agentRuns.epoch
        setRestored((prev) => ({ ...prev, agentRuns: h.agentRuns }))
      }).catch(() => undefined) // 只影响分隔线，下次打开会再读
      return null
    } catch (e) {
      return e instanceof Error && e.message === 'canvas-save' ? tr('chat.view.canvasSaveFail') : tr('chat.switch.no.failed')
    } finally {
      switchingRef.current = false
      if (aliveRef.current) setSwitching(null)
    }
  }
  /** 对话进行中选好的下一家 */
  const [, bumpStaged] = useState(0)
  const stage = (id: string | null): void => { dispatchPicks.delete(histKey); if (id) stagedPicks.set(histKey, id); else stagedPicks.delete(histKey); bumpStaged((n) => n + 1) }
  const canSwitch = !!sessionId && switchOffered({ ...switchKind, cli: selected?.id })
  const stagedCli = canSwitch && stagedPicks.get(histKey) !== selected?.id ? clis?.find((c) => c.id === stagedPicks.get(histKey)) : undefined
  const effectOf = (id: string): ReturnType<typeof switchEffect> | null => isSwitchCli(id) ? switchEffect(id, agentRuns, { sandboxChoice, chatPermission: livePrefs?.chatPermission, defaultSandbox: livePrefs?.defaultSandbox }) : null
  /** 失败卡片上「换 X 接着答」的那家：装好了、换得过去的另一家 */
  const switchTarget = canSwitch || (!sessionId && switchOffered({ ...switchKind, cli: selected?.id }) && heldBy(agentRuns, savedResumeCli ?? restored.resumeCli) === selected?.id)
    ? clis?.find((c) => isSwitchCli(c.id) && c.id !== selected?.id && c.available && c.chatSupported && effectOf(c.id) !== 'readonly') : undefined
  const [switchMenuOpen, setSwitchMenuOpen] = useState(false)
  // ── 把一件事交给另一段对话去做（useDispatch.ts）：原对话还是现在这家，照常能聊 ──
  const projectId = useStore((s) => s.tabs.find((t) => t.id === tabId)?.projectId ?? null)
  const dispatch = useDispatch({
    histKey, canSwitch, canRole: !!sessionId && switchOffered({ ...switchKind, enabled: true, cli: selected?.id }),
    current: selected, clis, loggedOut: (id) => menuProbes[id]?.status?.loggedIn === false, runs: agentRuns, sandboxChoice, prefs: livePrefs,
    cwd, effectiveCwd, worktree, account: paneAccountId && paneAccountId !== 'default' ? paneAccountId : null, attachKey, projectId, lock: switchingRef, alive: aliveRef,
    save: () => writeHistory(histKey, trimForSave([...restored.turns, ...mergeUserMessages(reducerRef.current.view(), sentMessages).turns]), savedResumeId || null, cwd, savedResumeCli || null, nodeRef.split('|')[1] || leafId, paneAccountId && paneAccountId !== 'default' ? paneAccountId : null).catch(() => false),
    onPick: () => stagedPicks.delete(histKey), onSent: countStarterSend
  })
  // 反过来：这段就是别人交过来的，第一条没发成就告诉主进程，原对话那一行才说得出原因
  useEffect(() => { if (startError && isDispatchKey(histKey)) void window.api.dispatch.startFailed(histKey, startError).catch(() => undefined) }, [startError, histKey])
  const switchNotice = (c: CliInfo | undefined): { cli: CliInfo; effect: ReturnType<typeof switchEffect> } | null => {
    const effect = c && effectOf(c.id)
    return c && effect ? { cli: c, effect } : null
  }
  const userSeqs = dispatch.tasks.length ? [...restored.turns, ...mergeUserMessages(view ?? EMPTY_VIEW, sentMessages).turns].flatMap((t) => (t.role === 'user' && t.seq !== undefined ? [t.seq] : [])).join() : ''
  const rows = useMemo(() => placeRows(dispatch.tasks, userSeqs ? userSeqs.split(',').map(Number) : []), [dispatch.tasks, userSeqs])
  const beforeTurn = useMemo(() => {
    const at = dividersBySeq(agentRuns)
    if (!at.size && !rows.before.size) return undefined
    return (seq: number) => {
      const d = at.get(seq), sent = rows.before.get(seq)
      return d || sent ? <>
        {sent && <DispatchRows tasks={sent} projectId={projectId} leafId={leafId} />}
        {d && <HandoffDividerLine d={d} leafId={leafId} record={() => window.api.agentChat.handoffRecord(histKey, attachKey, effectiveCwd)} />}
      </> : null
    }
  }, [agentRuns, rows, projectId, leafId, histKey, attachKey, effectiveCwd])
  const dispatchTail = rows.tail.length ? <DispatchRows tasks={rows.tail} projectId={projectId} leafId={leafId} /> : undefined
  /** 失败卡片：把上一条提问交给另一家。对话进行中和刚重开的都走这里 */
  const switchFromFailure = async (t: string, extras?: RetryExtras): Promise<void> => {
    if (!switchTarget) return
    const files = [...(extras?.images ?? []), ...(extras?.files ?? [])]
    const failed = await switchAndSend(switchTarget, composeAttachmentPayload(t, files, { known: commandNamesRef.current }), { text: t, images: extras?.images ?? [], files: extras?.files, refs: extras?.refs }, true)
    if (!failed || !aliveRef.current) return
    if (sessionId) setSendError({ text: failed, fatal: false }); else setStartError(failed)
  }
  /** 重开的旧对话里选了另一家之后发出的那条：不走起会话那条路，直接交给另一家 */
  const takeOver = async (to: CliInfo, first: ReturnType<typeof startupAttachmentMessage>, refs: ReturnType<typeof usedSentRefs> | undefined, imageRefs: typeof startupIr.map, typed: boolean): Promise<void> => {
    setStarting(true)
    setStartError(null)
    startupAtts.markSent(first.used)
    rememberSent(sentAttachmentsRef.current, first.used)
    const failed = await switchAndSend(to, first.payload, { text: first.text, images: first.images, files: first.files, ...(refs?.length ? { refs } : {}) })
    if (!aliveRef.current) return
    setStarting(false)
    if (failed) {
      setStartError(failed)
      startupAtts.restore(first.used)
      startupIr.restore(imageRefs)
      return
    }
    if (first.used.length > 0) startupAtts.clear()
    if (typed) { setText(''); setChips([]) }
  }
  const handleSend = async (override?: string, extras?: RetryExtras, origin?: 'desk'): Promise<void> => {
    if (switchingRef.current) return
    if (override === undefined && emptySlash.consumeCommand()) return
    // 拷贝没完成就发出去，AI 收到的是半截 / 不存在的路径。只对用户自己按的发送生效；程序性发送（override）不带附件，不该被拦
    if (override === undefined && startupAtts.busy) { startupAtts.flash(tr('chat.attach.sendBlocked')); return }
    // override 是程序性发送（空态卡片上的「接上上次的对话」那种），不该带上 chip；
    // 用户自己按发送才展开挂着的提示词
    const expanded = override !== undefined ? null : expandChips(hoistCommand(text.trim(), startupIr.refs.flatMap((r) => imageRefNames(r.n))), chips, true, startupIr.chips)
    const sentImageRefs = startupIr.map
    // 气泡芯片：这条里引用的文件 / 技能 / 插件…；程序性发送（override，含重试）用带回来的那份
    const refsFor = (dir: string): ReturnType<typeof usedSentRefs> => usedSentRefs(text.trim(), emptySlash.picked.value, dir, chips.map((c) => '@' + c.label))
    let firstRefs = override !== undefined ? extras?.refs : refsFor(effectiveCwd)
    // 助理对话：发送那一刻按正文里的 `@标签` 解析点名项（空态首条走 start；两处 start 都要带）
    const mentions = mentionSrc ? resolveMentions(override ?? text, mentionSrc.collectNow()).map(toMentionRef) : []
    // let：写码角色首次发送才建 worktree，会话真实 cwd 变了之后附件要重判、消息要重新拼（见下面 rebase）
    // /协作、/team（团队面板 P1b T9）：发给 AI 的改写成一段话 + 机读标记，界面显示原话（同 ChatToolbar.submit）
    const teamGoal = expanded ? parseTeamCommand(expanded.text) : null
    if(teamGoal!==null&&teamCard.mode==='open-bot'){startupAtts.flash(tr('chat.cmd.teamBotOnly'));return}
    const teamAiText = teamGoal === null ? undefined : teamCommandMessage(teamGoal)
    let firstMessage = startupAttachmentMessage(expanded?.text ?? '', startupAtts.items, override, extras, teamAiText)
    let message = firstMessage.payload
    if (!message || starting || sessionId) return
    // 还在准备（清单没拉回 / 刷新中 / 查登录中）：记下来，准备好由下面的 effect 自动发，界面上说一句
    if (isPreparingStartup(startupPhaseOf({ clis, selected, starting, startError }).k, refreshingClis, authChecking)) {
      if (override === undefined) setPendingSend(true)
      return
    }
    if (!selected || !selected.chatSupported) return
    if (!selected.available) {
      if (selected.off) { setSetupNudge((n) => n + 1); return } // 没打开：装了也没用，把人带到横幅
      if (override === undefined && (selected.id === 'claude' || selected.id === 'codex')) {
        requestConfirm({message:tr('chat.view.installFirst',{name:selected.displayName}),confirmLabel:tr('chat.view.installNow'),onConfirm:()=>installCli(selected)})
      } else if (override === undefined && selected.acp) setSetupFor({ cli: selected, from: 'login' }) // 新 agent 我们不替它装：直接打开它的面板（里面是安装说明），打的字留着（P2c-2 任务 5）
      return
    }
    if (takingOver) { await takeOver(selected, firstMessage, firstRefs, sentImageRefs, override === undefined); return }
    if (acct?.missing) return
    // 新 agent 被「待登录 / 待配置」拦下（P2c-2 任务 4）：用户可能刚在自己的终端里登好，先真的重查一次、按住这条（同「准备中按了发送」）；
    // 好了就由上面那个 pendingSend 的 effect 照常补发，还是没登好才提醒。一次按下最多重查一次；程序性发送不重查
    if (selected.acp) {
      const gate = acpSendGate(auth, selected.id, override === undefined && acpSendCheckedRef.current !== selected.id)
      if (gate === 'recheck') {
        acpSendCheckedRef.current = selected.id
        acpAskRef.current = { id: selected.id, how: 'force' }
        setPendingSend(true)
        setAuthChecking(true)
        setAcpRevision((v) => v + 1)
        return
      }
      if (gate === 'ask') {
        // 查出来是没装（列表可能还说装着）：同上面没装那支，打开面板；待登录 / 待配置只提醒
        if (override === undefined && auth?.installed === false) setSetupFor({ cli: selected, from: 'login' })
        else setSetupNudge((n) => n + 1)
        return
      }
    }
    if (blockedByAuth) {
      setSetupNudge((n) => n + 1)
      return
    }
    setStarting(true)
    setStartError(null)

    // Task 7 Step 1（Ruling 15）：第一次要在这个项目里装审批 hook 前，先问用户。
    // 判据是 CLI 自己声明的审批机制（usesApprovalHookFile ← CliInfo.approvalHook），
    // 跟主进程 restartAndDeliver 里 `adapter.approvalHook === 'claude-pretooluse'`
    // 是同一件事——2026-08-17 全分支最终评审 I3 之前这里用的是 capabilities.approval
    // 非空当替身，今天两个 adapter 恰好重合所以看不出来，但第三个 CLI 一接进来就分叉：
    // 那时 UI 会弹卡片问「要不要装审批钩子」→ 用户点「不装」→ 主进程那个分支对它
    // 从不进入 → 既不装、也不推 notice，用户以为自己拒绝了什么，实际什么都没发生。
    // （这不是按 CLI 名字分支：判的是机制声明，不是身份。）
    //
    // 用户选"不装"不再等于"不能用这个 CLI"（那是修复前的做法，跟内核 Ruling 14
    // "告知而非阻断"矛盾——那条裁定的原意就是"不装 hook 也能用，只是要让用户看见
    // 没保护"）。协调方补了 StartOpts.skipApprovalHook 这个开关（session.ts 的
    // restartAndDeliver 收到它就跳过装 hook，改发一条 notice），这里改成把用户的
    // 选择原样透传给 start()，会话照常起。
    // 审批保护现在是**设置里的一个开关，默认关**（2026-08-17）。
    // 原来这里会在首次发消息时弹一张卡片问「要不要装审批钩子」——那是每开一个新项目
    // 都要读一遍、按一次的打断，而绝大多数时候答案都是"不装"。
    //
    // 改成：默认不装，想要的人去右上角设置里开。对话框里不再出现任何相关 UI。
    // 内核那侧一个字没动 —— hook 的隔离标记、写前备份、一键卸载全都还在，
    // 只是入口从对话框搬进了设置面板（关掉开关会把已装的一并卸掉）。
    // 审批保护现在走**伪无头**那条路：不装 hook、不阻塞任何工具调用，
    // 而是把「先问再做」附进系统提示，让模型自己在动手前说明并等回复
    //（取舍见 shared/agentChat.ts 的 ASK_FIRST_PROMPT：软约定 vs 硬拦截）。
    // 所以 skipApprovalHook 恒为真 —— 那条 hook 路径整个不走了。

    const ordinaryPane = { agentLeafId: leafId, ...(nodeRef.split('|')[1] ? { agentNodeId: nodeRef.split('|')[1] } : {}) }
    const ordinaryOwner = (): boolean => {
      const st = useStore.getState(), tab = st.tabs.find(t => t.id === tabId)
      const pane = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
      if (!pane || pane.kind !== 'agent' || (pane.sessionId || '') !== (paneSessionId || '')) return false
      const node = st.canvas.frames.flatMap(f => f.nodes).find(n => n.leafId === leafId)
      return (node?.id ?? '') === (ordinaryPane.agentNodeId ?? '') && (!node || (node.chatId ?? node.id) === histKey)
    }
    // Ordinary human launch uses the SAME prep/write ownership gate, not a second parameter path.
    const ordinaryTicket = managedPaneConfig.track(ordinaryPane, ordinaryOwner)
    let firstEntry: SentMessage = { text: firstMessage.text, images: firstMessage.images, files: firstMessage.files.length ? firstMessage.files : undefined, ...(firstRefs?.length ? { refs: firstRefs } : {}), beforeTurnCount: turnCursor(reducerRef.current.view()), seq: nextSeq() }
    let firstHistory = trimForSave([...restored.turns,{role:'user',text:firstMessage.text,images:firstMessage.images,files:firstMessage.files,...(firstRefs?.length?{refs:firstRefs}:{}),execs:[],seq:firstEntry.seq}])
    // Persist before IPC: start may outlive this component; no assistant output is required.
    // This records the user's question, NOT a claim of dispatch or completion.
    const launch = (params: Parameters<typeof window.api.agentChat.start>[0]) => preserveBeforeStart(
      () => {
        // History write may outlive this panel. Preserve its referenced files before awaiting.
        // 只标记这次真正带出去的（override 时是空）：卸载不删、保留期续一次；同时记下「路径 → 条目」，未投递恢复时按路径认回芯片
        startupAtts.markSent(firstMessage.used)
        rememberSent(sentAttachmentsRef.current, firstMessage.used)
        return writeHistory(histKey,firstHistory,savedResumeId || null,cwd,savedResumeCli || null,nodeRef.split('|')[1] || leafId,params.accountId && params.accountId!=='default'?params.accountId:null)
      },
      () => {
        if (!aliveRef.current) throw Error(tr('chat.view.closedSaved'))
        if (!ordinaryTicket.current()) throw Error('stale')
        return window.api.agentChat.start(params)
      }
    )
    let result: AgentChatStartResult
    try {
      await ordinaryTicket.write(() => {})
      const prepared = await prepareStart(() => aliveRef.current && ordinaryTicket.current(), ordinaryTicket.write, async startCwd => {
      // 会话真实 cwd 变了（写码角色刚建好 worktree）：原地引用的文件（在项目目录里）对新 cwd 来说已经在外面，
      // 默认权限的 Claude 读不到。交给主进程按新 cwd 重判，在外面的改成暂存副本，再重新拼消息 / 气泡 / 落盘历史。
      // 任何一个失败（已经报了错）就中止发送，芯片原样留着
      // 文件引用同理：AI 读的是新 cwd（worktree）里的那份，气泡点开 / 复制也要指它
      if (override === undefined && startCwd !== effectiveCwd && firstRefs?.length) {
        firstRefs = refsFor(startCwd)
        firstEntry = { ...firstEntry, refs: firstRefs }
        firstHistory = trimForSave([...restored.turns,{role:'user',text:firstMessage.text,images:firstMessage.images,files:firstMessage.files,...(firstRefs?.length?{refs:firstRefs}:{}),execs:[],seq:firstEntry.seq}])
      }
      if (firstMessage.used.length && startCwd !== effectiveCwd) {
        const rebased = await startupAtts.rebase(startCwd)
        if (!rebased) throw Error('attachments-rebase')
        firstMessage = startupAttachmentMessage(expanded?.text ?? '', rebased, override, extras, teamAiText)
        message = firstMessage.payload
        firstEntry = { ...firstEntry, text: firstMessage.text, images: firstMessage.images, files: firstMessage.files.length ? firstMessage.files : undefined }
        firstHistory = trimForSave([...restored.turns,{role:'user',text:firstMessage.text,images:firstMessage.images,files:firstMessage.files,...(firstRefs?.length?{refs:firstRefs}:{}),execs:[],seq:firstEntry.seq}])
      }
      })
      // message 必填直接带上，不留到之后再 send()——Codex 的 exec 要靠它作为启动时的
      // 位置参数，没法「先开会话、再补第一条」；Claude 那边 start() 内部也已经把它
      // 当第一条写进 stdin 了，这里不需要（也不能）再调一次 send() 重复投递同一条消息。
      // resumeId：上次关掉这个节点时留下的 CLI 会话 id（随 canvas.json 落盘）。
      // 带上它，模型就接得住上次聊到哪；没有就是全新会话。
      // **失败要能退回全新会话** —— 见下面 catch 里那段：一个失效的 resumeId
      //（会话被 CLI 清理掉、换了机器…）不能让这个节点从此起不来。
      // 身份跟着会话走，不跟着节点走。两处 start 都要带 —— 漏掉哪条路径，
      // 走那条路起来的团队 agent 就成了面板认不出的匿名会话。
      const display = { text: firstEntry.text, seq: firstEntry.seq, images: firstEntry.images?.map((i) => i.path), files: firstEntry.files?.map((f) => ({ name: f.name, kind: f.kind, size: f.size })) }
      if (override === undefined || origin === 'desk') rememberPayload(sentPayloadsRef.current, message)
      // 云执行偏好、场景包范围限定都不在 prepareManagedPaneStart 的共享准备范围内
      // （只是这次启动的临时选择，不随角色/账号走），单独带上。
      // 场景包范围限定**两处 start 都要带**——漏掉哪条路径，走那条路起的会话就没有
      // 范围限定（AI 能看到全部技能），且不会报错。
      result = await launch({ ...prepared, message, display, cloudMachine: startupCloudMachine ?? undefined, ...(mentions.length ? { mentions } : {}), ...(scenarioPackId ? { scenarioPackId } : {}), ...(origin ? { origin } : {}) })
      if (!result.ok && savedResumeId && !prepared.personalRoleRestore && !result.personalRoleRestoreBlocked) {
        // Ordinary manual resume compatibility ONLY; explicit intent startup never calls this branch.
        setAgentResumeId(tabId, leafId, '')
        // 场景包范围限定同样要带——重试路径漏了的话，撞上一次重试范围限定就悄悄没了
        result = await launch({ ...prepared, resumeId: undefined, message, display, cloudMachine: startupCloudMachine ?? undefined, ...(mentions.length ? { mentions } : {}), ...(scenarioPackId ? { scenarioPackId } : {}), ...(origin ? { origin } : {}) })
      }
    } catch (e) {
      if (aliveRef.current) {
        setStarting(false)
        setStartError(e instanceof Error && e.message === 'canvas-save' ? tr('chat.view.canvasSaveFail') : e instanceof Error && e.message === 'cloud-blocked' ? tr('cloud.tip.blocked') : e instanceof Error && ['stale', 'not-ready', 'attachments-rebase', 'cancelled'].includes(e.message) ? tr('teamTasks.send.error.config') : e instanceof Error ? e.message : String(e))
        startupAtts.restore(firstMessage.used) // 芯片留着、撤销「已发出」标记，让用户能直接重试
        startupIr.restore(sentImageRefs)
      }
      return
    }
    if (!result.ok) {
      if (aliveRef.current) {
        setStarting(false)
        setStartError(result.error)
        startupAtts.restore(firstMessage.used)
        startupIr.restore(sentImageRefs)
      }
      return
    }
    // 会话已经真实建立（进程已经在跑，可能已经在花 token）。不管组件此刻是否还挂载，
    // 立刻把 sessionId 写回 store——这是 killPanePty 关闭节点时唯一找得到它的地方。
    // 必须放在 aliveRef 判断**之前**：如果等组件还活着才写，「start() 的 await 还没
    // 回来、面板就被切走/关掉」这种时序下 sessionId 会连本地变量都不落地，从诞生起
    // 就不可追踪，变成一个没人管的常驻会话（2026-08-15 审查 Important 点名的场景）。
    if (!ordinaryTicket.current()) {
      window.api.agentChat.stop(result.sessionId)
      if (aliveRef.current) { setStarting(false); setStartError(tr('teamTasks.send.phase.unknown')) }
      return
    }
    setAgentSessionId(tabId, leafId, result.sessionId, selected.id)
    // 起步项目的发送计数：会话真建起来才算（审批 / 换分支确认取消、启动失败都已在上面 return）；面板被切走也照算
    if (origin === 'desk') countStarterSend()
    const charter = result.charterCreated && tr('chat.view.charter', { role: role ? roleText(role, 'name') : tr('chat.view.thisRole'), file: result.charterCreated })
    if (charter && isTeamOwned) {
      reducerRef.current.push({ k: 'error', fatal: false, message: charter })
      pushView(reducerRef.current.view())
    } else if (charter) useStore.getState().requestConfirm({ message: charter, confirmLabel: tr('chat.view.gotIt'), onConfirm: () => {} })
    // 面板已经被切走/关掉：不再订阅事件、不再 setState，但会话已经能从 store 里
    // 追踪到了，killPanePty 收得到——上面那句写回不受这里提前 return 的影响。
    if (!aliveRef.current) return
    // 尽快订阅，别拖到下一次交互。首事件不会丢，但**理由已经变了**（2026-08-17 最终
    // 评审 C1）：不再是"start() 一 resolve 就开始缓冲"——那条时序假设是错的，主进程在
    // handler 返回前就同步推完了首批事件。现在 preload 从模块加载期就挂着一个常驻监听器
    // 按 sessionId 缓冲，这里订阅时把攒下的先回放再转实时（见 preload/index.ts 的
    // AGENT_CHAT_EVENT_CHANNEL 一节）。
    const sid = result.sessionId
    // beforeTurnCount 取 turnCursor——此刻订阅刚接上、一个事件都还没喂进去，必然是 0，
    // 但按公式算而不是硬编码 0：这条消息永远紧挨着插在它触发的第一个 assistant
    // 轮次之前，跟 mergeUserMessages 的合并逻辑对齐。
    setSentMessages((prev) => [
      ...prev,
      firstEntry
    ])
    attachTo(sid)
    // 甘特图：先挂上候选文本，等 turn.start 把它转成一条记录（见 collector.ts）。
    // **必须在 attachTo 之后** —— attachTo 会回放已缓冲的事件，turn.start 可能
    // 立刻就到；先订阅后挂候选的话，那一帧 pending 还是空的，首条就丢了。
    // 顺序反过来更安全：候选挂着但 turn.start 迟迟不来，最坏也只是这条不记，
    // 不会串到下一条上（同一个 sid 的候选被下一次 noteRunning 取走即清）。
    if (!isTeamOwned) noteSubmitted(sid, message)
    // 只在这次真的带了附件时清：程序性发送（override）没带的附件不该被清掉
    if (firstMessage.used.length > 0) startupAtts.clear()
    setSessionId(result.sessionId)
    setStarting(false)
    setText('')
    setChips([])
  }

  // **接管一个已经在跑的会话。**
  //
  // pane 上一挂载就带着 sessionId，只有一种来源：这个 leaf 是为了「去看一个
  // 已经存在的会话」而建的（从协作看板点进来 —— 那些 agent 默认不挂画布节点，
  // 或者用户早就把节点关掉了，而进程还在跑）。这种情况下不该等用户发消息才连上，
  // 挂载即订阅。
  //
  // 顺带修好另一件事：自己起的会话在切视图 / 重新挂载后，本地 sessionId 是空的，
  // 而 pane 上那份还在 —— 以前那时界面是空白的，现在同样从这条路接回去。
  //
  // 这个 hook 待在上面那道「必须在条件 return 上游」的线**之内**（紧挨着它写），
  // 别把它挪到 `if (sessionId)` 之后 —— 那正是 React #300 的成因。
  const adoptedRef = useRef(false)
  useEffect(() => {
    // **必须等 selected 就绪**（跟上面 initialMessage 那个 effect 同一个理由）。
    // 聊天界面那段有一条不变量：「sessionId 有值 → selected 必然非空」，
    // 它原本靠「只有 handleSend 能设 sessionId，而 handleSend 顶上有 !selected 的门槛」
    // 成立。接管这条路绕开了 handleSend，抢在 CLI 探测完成前设 sessionId 的话，
    // ChatToolbar 那句 `selected!.capabilities` 当场读 null ——
    // 2026-08-20 真机验证抓到，整个界面被 ErrorBoundary 兜成错误页。
    if (adoptedRef.current || !selected || sessionId) return
    if (!paneSessionId) return
    adoptedRef.current = true
    setSessionId(paneSessionId)
    attachTo(paneSessionId)
    // 解绑不在这里做 —— 卸载时统一走上面那个 unsubRef 的清理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, sessionId, paneSessionId])

  // 空态输入框的斜杠候选。**跟对话态那个共用同一套**（SlashPicker.tsx），
  // 「哪些命令能用」只有一个说法。
  const emptySlash = useSlashPicker(
    text,
    setText,
    undefined,
    effectiveCwd,
    emptyTaRef,
    // 预加载的 chip 也进 `@` 候选，且排在文件前面
    chips,
    { cli: selected?.id, agentName: selected?.displayName, nativeSlash: selected?.capabilities.nativeSlash, boundPluginIds: pluginIds,
      assistantMention: mentionSrc,
      // 新对话还没开始：@ 选中插件 = 把它绑到这个对话（建会话时按 pane.pluginIds 随 agentChat:start 带进去）并做接上后的界面副作用。
      // 选中的是新 agent 时插件行灰着、说明它接不了插件（pluginAttachPolicy）；已经选好的插件不会因为换 agent 丢掉，徽标标红、切回来照旧。
      // 还没有会话，渲染层直接改 pane——spec 7.1 里「只认主进程回传」的唯一例外，见 pluginChatCore.ts
      pluginCtx: { mode: 'new', cli: selected?.id, boundPluginIds: pluginIds },
      // 启动中（终审 I1）：pluginChatCore 不直写、回 reason 'starting'，这里说一句人话；@ 菜单照常可见
      attachPlugin: (id) => {
        void attachPlugins(undefined, [id], deps).then((r) => {
          if (r.some((x) => x.reason === PLUGIN_STARTING) && aliveRef.current) showEmptyPlugNote(tr('chat.plug.starting'), true)
        })
      },
      // 选中已接着的插件 = 打开 / 切到它的页签（统一入口，用户主动）
      openPlugin: openPluginBadge,
      model: !!selected?.available, effort: !!selected?.capabilities.effortLevels?.length, onAddChip: c => setChips(cur => addChip(cur, c)), imageRefs: startupIr.refs,
      pickedKey: 'startup:' + leafId, pickedRetained: composerLifetime.memory }
  )
  const startupPaste = useComposerPaste({ editor: () => emptyTaRef.current, setText, chips, setChips, attachments: startupAtts, imageRefs: startupIr, picked: emptySlash.picked, cwd: effectiveCwd, blocked: starting, onPlaced: emptySlash.dismissAt })

  /** 这个项目里「记录还在、但对应节点已经关掉了」的那些对话。
   *
   *  关节点不再删记录，于是它们成了孤儿 —— 新开的对话框是新 leafId，对不上。
   *  没有这个入口的话，留着跟删了没区别。 */
  const adoptOrphan = async (h: { leafId: string; resumeId: string | null }): Promise<void> => {
    if (!nodeRef || sessionId || restored.turns.length || switchingRef.current) throw new Error('current conversation is not empty')
    switchingRef.current = true
    try {
      const got = await window.api.agentChat.loadHistory(h.leafId)
      if (got.personalRoleRestoreBlocked) throw Error(tr('chat.view.personalRoleRestoreBlocked'))
      if (!got.turns.length || !got.resumeId) throw new Error('missing resume info')
      const owner = got.resumeCli ?? await window.api.agentChat.resumeOwner(got.resumeId, cwd)
      if (!owner || !clis?.some(c => c.id === owner && c.available)) throw new Error('original CLI unavailable')
      if (!aliveRef.current) return
      const [fid, nid] = nodeRef.split('|')
      // Recheck the original mount after async IO; never redirect a reused node.
      const node = useStore.getState().canvas.frames.find(f => f.id === fid)?.nodes.find(n => n.id === nid)
      if (!node || (node.chatId ?? node.id) !== histKey || node.leafId !== leafId) throw new Error('node changed')
      const resumeId = got.resumeId
      await managedPaneConfig.edit(leafId, () => {
      if (!useStore.getState().mountChatHistory(fid, nid, h.leafId)) throw new Error('record already open in another module')
      latestSaveRef.current = null
      pendingSaveRef.current = null
      if (got.hasPersonalRoleSnapshot) {
        void setAgentRole(tabId, leafId, got.personalRoleSnapshotRoleId ?? '')
        void setAgentWorktree(tabId, leafId, got.personalRoleSnapshotWorktree)
      }
      snapshotAt.current=got.hasPersonalRoleSnapshot?{key:h.leafId,roleId:got.personalRoleSnapshotRoleId}:null
      setRestored({ turns: settleOnLoad(got.turns as Turn[]), resumeId: got.resumeId, resumeCli: owner, crew: got.crew, model: owner === got.resumeCli ? got.model : null, agentRuns: got.agentRuns })
      setStartedAt(got.startedAt ?? null)
      setSummaryNodes(normalizeSummaryNodes(got.summaryNodes))
      setAgentResumeId(tabId, leafId, resumeId, owner)
      // 多账号：接上的这段是谁的账号起的，就绑回谁的（没记 = 默认账号）；账号已被删时 resolve 会报「账号已删除」
      if (got.accountId || paneAccountId || accountsState.accounts.length > 0) void useStore.getState().setAgentAccount(tabId, leafId, got.accountId || 'default')
      setHistoryOpen(false)
      })
    } finally { switchingRef.current = false }
  }

  /** 个人助理：从历史里点开一段 = 换成那一段（正在聊的这段记录在对话视图卸载时补写；在跑的不让换），见 assistantChat.ensureAssistantChat */
  const resumeAssistantChat = (h: { leafId: string; resumeId: string | null; resumeCli: string | null }): Promise<void> =>
    ensureAssistantChat({ open: { key: h.leafId, ...(h.resumeId ? { resumeId: h.resumeId, ...(h.resumeCli ? { resumeCli: h.resumeCli } : {}) } : {}) } })
  const historyPanel = historyOpen && <HistoryPanel cwd={cwd} moduleId={nodeRef.split('|')[1] || leafId} currentKey={histKey} leafId={leafId}
    onClose={() => setHistoryOpen(false)} onResume={assistantPane ? resumeAssistantChat : adoptOrphan}
    canResume={assistantPane ? !starting && !view?.busy : !!nodeRef && !sessionId && !restored.turns.length} assistant={!!assistantPane} />
  /** 「＋ 新对话」：先问保存并新建。确认之后的 handleNewChat **排到微任务里再跑**——ConfirmDialog 点确认是 onConfirm() 之后紧跟着同步 cancelConfirm()（单槽清空），
   *  而 handleNewChat 见还排着消息（含手机排的）会同步再弹一张「还有 n 条消息未发送」：不排开就被那一下 cancelConfirm 当场清掉，点了「保存并新建」什么都不发生
   *  （P1b Task 6 真机抓到，newChatRecovery.test.ts 按 ConfirmDialog 的顺序钉着） */
  const confirmNewChat = (): void => requestConfirm({
    message: tr('chat.view.newChatConfirm'),
    confirmLabel: tr('chat.view.saveAndNew'), onConfirm: () => { queueMicrotask(() => { void handleNewChat() }) }
  })
  /** 分屏头「⋯」菜单。**空态与会话态两条 return 各渲染一次**（同 branchMenuAt）：只放在空态那条里，会话进行中点「⋯」什么都不出现（发版前审查发现）。 */
  const openNewSplitChat = (): void => {
    const state = useStore.getState()
    const tab = state.tabs.find(t => t.id === tabId)
    const source = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
    if (!tab || source?.kind !== 'agent') return
    void state.openAgentPane({projectId: tab.projectId, ...(canOpenPersonalSibling(source) ? {manualRoleChoice: true} : {})})
  }
  const moreMenu = moreMenuAt ? (
    <CanvasContextMenu
      {...moreMenuAt}
      items={[
        { label: tr('chat.head.menuHistory'), onClick: () => setHistoryOpen(true) },
        // 分屏里顶部没有摘要条：摘要节点时间线的入口放这里（弹层锚在「⋯」上）。个人助理没有摘要，不摆
        ...(!assistantPane ? [{ label: tr('chat.sum.menuItem'), onClick: () => setSumOpen(true) }] : []),
        // 画布节点里：清空当前对话（要确认）；分屏的窗格没有画布节点：和侧栏「新对话」同一个动作（落到当前项目开一个新对话窗格）
        ...(nodeRef ? [{ label: tr('chat.head.menuNewChat'), onClick: confirmNewChat }] : !assistantPane ? [{ label: tr('chat.head.menuNewChat'), onClick: openNewSplitChat }] : [])
      ]}
      onClose={() => setMoreMenuAt(null)}
    />
  ) : null
  // 个人助理不常驻「当前对话 / 历史」这一条（D13A）：历史收进头部「⋯」，新对话是头部的「＋」
  const { head: headSlot, meta: metaSlot } = useContext(PaneHeadSlotContext)
  /** 分屏：空态那行「项目 / CLI / 角色 / 分支」进面板头的 meta 槽（标题与历史按钮之间），不再占输入卡下面一行 */
  const metaInHead = !!metaSlot && viewMode === 'split'
  const portalMeta = (node: JSX.Element): React.ReactNode => (metaInHead ? createPortal(node, metaSlot!) : node)
  // 顶部显示哪句：最新一次提炼 > 第一条消息的第一句（开场）> 兜底
  const originSummary = chatSummaryFrom(firstUserText)
  const summaryText = currentSummary(summaryNodes, originSummary) || tr('chat.view.curChat')
  /** 分屏头（方案 B，2026-11-04）：只留 AI 品牌图标（悬停说明 CLI · 角色 · 使用者）+ 计划槽 + 「⋯」（历史 / 新对话）。摘要不在分屏显示；CLI / 角色去了输入框下面那一行 */
  const slimHead = !!headSlot && viewMode === 'split'
  // 摘要节点时间线：第 0 个是开场那句，后面是每次提炼。锚在顶部摘要上；分屏里摘要条不显示，入口在「⋯」菜单、锚在那颗钮上
  const sumEntries = summaryTimeline({ nodes: summaryNodes, originText: originSummary, startedAt })
  const sumSeqOf = (e: TimelineEntry): number | undefined => (e.kind === 'origin' ? sumJump.originSeq : e.seq)
  const sumTimeline = assistantPane ? null : <SummaryTimeline anchor={slimHead ? moreBtnRef : sumAnchorRef} open={sumOpen} onClose={() => setSumOpen(false)}
    entries={sumEntries}
    canJump={(e) => { const s = sumSeqOf(e); return typeof s === 'number' && sumJump.seqs.has(s) }}
    onJump={(e) => { const s = sumSeqOf(e); setSumOpen(false); if (typeof s === 'number') jumpToSeqRef.current?.(s) }} />
  const distillCliId = savedResumeCli || selected?.id
  const distillAiName = clis?.find((c) => c.id === distillCliId)?.displayName ?? distillCliId ?? ''
  const distillTurn = (turn: Turn): void => {
    if (distillBusyRef.current || typeof turn.seq !== 'number' || !distillCliId) return
    const seq = turn.seq
    const key = histKey
    distillBusyRef.current = true
    setDistillBusy(seq)
    setDistillFail(null)
    void window.api.agentChat
      // 只送用户自己的话：宿主拼给 AI 的机读标记与「引用展开段」不是他说的（与气泡显示同一口径，shared/assistantMention.ts）。
      // 账号只在「提炼用的就是当前选中的这家」时带——那是这段对话绑的号
      .distillSummary({ cli: distillCliId, accountId: acctId, text: splitUserText(turn.text).visible })
      .catch((): { ok: false; code: string } => ({ ok: false, code: 'other' }))
      .then((r) => {
        distillBusyRef.current = false
        if (!aliveRef.current) return
        setDistillBusy(null)
        // 提炼期间换了一段对话（新对话 / 从历史接上另一段）：这句概述不属于现在这段，丢掉
        if (histKeyRef.current !== key) return
        if (!r.ok) { setDistillFail({ seq, code: r.code }); return }
        const next = appendSummaryNode(summaryNodesRef.current, { id: crypto.randomUUID(), text: r.text, at: Date.now(), seq })
        summaryNodesRef.current = next
        setSummaryNodes(next)
        persistSummaryNodes(key, next)
      })
  }
  const distillFailShown = distillFail ? distillFailView(distillFail.code) : null
  // 这家 AI 没有一次性调用就不画钮（不摆一颗点了必败的）；顶部摘要和时间线照常，只是只有「开场」那一句
  // 接着的是另一家的对话（savedResumeCli ≠ 当前选中）时不提供提炼：这段对话绑的是哪个账号我们这边不知道，带默认账号等于偷偷换号（评审）
  const distillProps: DistillProps | undefined = assistantPane || distillCliId !== selected?.id || !canDistillWith(distillCliId) ? undefined : {
    busySeq: distillBusy,
    onDistill: distillTurn,
    fail: distillFail && distillFailShown
      ? { seq: distillFail.seq, text: tr(`chat.sum.fail.${distillFailShown.key}`, { ai: distillAiName }), action: distillFailShown.action }
      : null,
    onDismissFail: () => setDistillFail(null),
    onOpenSettings: () => window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'ai' } }))
  }
  const roleNameText = (role ? roleText(role, 'name') : undefined) ?? tr('chat.role.none')
  // 分屏头：对话标题（P2c-1 任务 7）。2026-12-14 起不再显示 agent 头像与模型（用户：模块标题默认不出 agent 图标和模型名），两样进标题的悬停提示。
  // 标题同侧栏会话行（sessionTitle：标签自定义名 → 对话标题 → 「新对话」），模型是芯片那串（liveModel），见 nodeTitle.ts 的 splitHeadText
  const tabCustomName = useStore((s) => { const tab = s.tabs.find((t) => t.id === tabId); return tab?.customTitle ? tab.title : undefined })
  const head = splitHeadText({ customTitle: tabCustomName, chatTitle: latestSummary ?? chatTitleFrom(firstUserText), fallback: tr('settings.sidebar.untitledChat'), model: liveModel })
  // 标题的悬停提示：和对话行同一个 agentFaceText——「角色 · agent · 模型」，没套角色就不写（不写「无角色」）；绑了别的使用者时接在 agent 后面，模型仍在最后
  const headFace = agentFaceText(role, selected?.id, head.model)
  const headUser = acct && accountsState.accounts.length > 0 && !acct.missing ? acct.owner || tr('accounts.me') : ''
  const aiTip = [headFace.label, headUser, head.model].filter(Boolean).join(' · ')
  const slimBar = <div className="ac-history-bar in-head ac-head-slim">
    {selected && <span className="ac-head-title" data-tip={aiTip}>{head.title}</span>}
    <span className="ac-head-gap" />
    <span ref={setPlanSlot} className="ac-plan-slot" />
    <button ref={moreBtnRef} type="button" className="ac-head-more" aria-label={tr('chat.head.more')} data-tip={tr('chat.head.more')}
      onClick={(e) => setMoreMenuAt({ ...menuBelow(e.currentTarget), x: Math.max(8, e.currentTarget.getBoundingClientRect().right - 160) })}>⋯</button>
  </div>
  const historyBar = <div className={`ac-history-bar${headSlot ? ' in-head' : ''}`}><span className="ac-hist-sum" title={summaryText}>
      {/* 整句可点：打开摘要节点时间线（SummaryTimeline）。长相保持原来那一行，只在尾巴上多一个小箭头 */}
      <button ref={sumAnchorRef} type="button" className="ac-hist-open" data-testid="ac-hist-open" aria-haspopup="dialog" aria-expanded={sumOpen}
        aria-label={tr('chat.sum.openAria', { text: summaryText })} onClick={() => setSumOpen((v) => !v)}>
        <em className="ac-hist-lab">{tr('chat.view.summaryLabel')}</em>
        <span className="ac-hist-title">{summaryText}</span>
        <ChevronDownIcon size={10} className="ac-hist-caret" aria-hidden="true" />
      </button>
      {startedAt !== null && <time className="ac-hist-when" dateTime={new Date(startedAt).toISOString()}>{tr('chat.view.startedAt', { t: formatStart(startedAt) })}</time>}
    </span><div>
      <span ref={setPlanSlot} className="ac-plan-slot" />
      {/* 右上角两颗同级的胶囊：历史、新建（点开选对话 / Bot）。没有画布节点就没得新建，只剩历史 */}
      <button type="button" className="ui-btn ui-btn--sm ac-head-pill" data-testid="chat-history" aria-label={tr('chat.history.title')}
        onClick={() => setHistoryOpen(true)}><ClockIcon size={12} aria-hidden="true" />{tr('chat.view.historyBtn')}</button>
      {nodeRef && <ChatNewMenu frameId={nodeRef.split('|')[0]} ownerProjectId={panelProjectId} withBot={viewMode === 'canvas'}
        onNewChat={confirmNewChat} />}
    </div></div>
  const historyControls = assistantPane ? historyPanel : <>
    {/* 分屏里这条进面板头（主区头合一层）；没有槽就还在对话里。常驻的头不是弹层，别包 PopExit：它每次渲染都量尺寸 */}
    {slimHead ? createPortal(slimBar, headSlot!) : historyBar}
    {sumTimeline}
    {archiveError && <div className="ac-history-error" role="alert">{archiveError}</div>}
    {acct?.missing && selected && (selected.id === 'claude' || selected.id === 'codex') && (
      <AccountNotice cli={selected.id} acct={acct}
        onAdd={() => window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'ai' } }))}
        onUseDefault={sessionId || savedResumeId ? undefined : () => { void editPaneConfig(() => { void useStore.getState().setAgentAccount(tabId, leafId, 'default') }) }} />
    )}
    {historyPanel}
  </>
  // 个人助理头部「⋯」的菜单（两个 return 都摆它）。「用哪个 AI」：还没开聊 = 直接换（同空态的 CLI 菜单）；
  // 聊着 = 记成下一段用哪个（这段的 CLI 换不了，D13A 交互稿「下一段对话生效」）。「模型」：没开聊改首轮参数，聊着走 setParams
  const changeConversationParams = (patch: { model?: string; effort?: string }, userSelected = false): void => {
    if (!sessionId || !selected) return
    if (selected.auth === 'provider-key' && patch.model !== undefined)
      setOmpQuotaFocus({ leafId, cli: selected.id, provider: ompProviderFromSelector(patch.model) })
    void window.api.agentChat.setParams(sessionId, patch, userSelected && rememberModelPicks)
  }
  const asstChoice = sessionId ? view?.paramsPick : pageChoice
  const asstModelId = asstChoice?.model ?? ''
  const asstEffortId = asstChoice?.effort ?? ''
  const asstModels = !sessionId && asstCatalog && asstCatalog.cli === selected?.id ? asstCatalog.models : chipCaps?.models ?? []
  const asstEffectiveModel = asstModelId || (sessionId ? view?.model : undefined)
  const asstModel = asstModels.find(m => m.id === asstEffectiveModel)
  const asstLevels = asstModel?.effortLevels ?? chipCaps?.effortLevels ?? []
  // 常驻的「用哪个 AI · 哪个模型」：对话打开就看得见，点开即头部「⋯」里同一份菜单（换 AI / 模型 / 强度）
  const asstChipModel = asstModel?.label || asstEffectiveModel || (selected ? tr('chat.model.followCli') : '')
  const asstTier = asstEffortId ? effortLabel(tr, asstEffortId, asstLevels)
    : asstEffectiveModel && asstLevels.length ? tr('chat.effort.followCli') : ''
  const asstModelSummary = [asstChipModel, asstTier].filter(Boolean).join(' · ')
  const asstChip = assistantPane ? <div className="asst-ai-row">
    <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm asst-ai-chip" data-testid="asst-ai-chip"
      aria-haspopup="menu" aria-expanded={!!asstMenuAt}
      data-tip={tr('assistant.menu.aiChipTip')}
      onClick={(e) => openAsstMenu(menuBelow(e.currentTarget))}>
      <CliBrandIcon cliId={selected?.id} bundled={selected?.bundled} />
      <span className="asst-ai-chip-text">{[selected?.displayName, asstModelSummary].filter(Boolean).join(' · ') || tr('assistant.menu.ai')}</span>
      <ChevronDownIcon size={12} />
    </button>
  </div> : null
  // agent 下拉里每家的状态（P2c-1 任务 15，cliMenuStatus.ts）：普通下拉开着、或助理「⋯」菜单开着且还没开聊时（聊着时助理那份不标登录状态、不查）。
  // 初值在打开的那一下已经备好（openCliMenu / openAsstMenu 里的 primeMenuProbes，和设锚点同一批：挂载那一帧就是缓存里的结果）；
  // 这里起探测（选中的那家按这个对话的账号，10 秒缓存），并在菜单开着时 clis / 账号变了、或收到信号时重取一次初值。
  // 登录 / 配置 / 安装刚完成（CLI_SETUP_CHANGED）：缓存换一代、没就绪的几条作废，menuProbeEpoch 加一——菜单开着时当场重取重查
  // （不会停在「正在检测」），没就绪的那几行先写「正在检测」，不再多写 10 秒「待登录」。
  // 新 agent 那几行由 watchMenuAcp 各读一次（只读、不起进程）、开着期间跟着推送变；两边各回各的几家，所以结果是合进去、不是整份换掉
  const menuProbeOpen = !!cliMenuAt || switchMenuOpen || (!!asstMenuAt && !sessionId)
  const [menuProbeEpoch, setMenuProbeEpoch] = useState(0)
  useLayoutEffect(() => {
    if (!menuProbeOpen) return
    let live = true
    const list = clis ?? []
    const put = (p: Record<string, AuthProbe | null>): void => { if (live) setMenuProbes((cur) => ({ ...cur, ...p })) }
    setMenuProbes(peekMenuProbesForChat(list, selected?.id, acctId))
    void probeMenuForChat(list, selected?.id, acctId, window.api, Date.now()).then(put)
    const offAcp = watchMenuAcp(list, window.api, put)
    return () => { live = false; offAcp() }
  }, [menuProbeOpen, clis, selected?.id, acctId, menuProbeEpoch])
  useEffect(() => { initMenuProbeCacheReset() }, [])
  // 只有菜单开着的面板才听信号重查（P2c-1 终审 B-M1：原来每个对话面板无条件听，一次登录 / 关配置面板让全画布对话面板各重渲染一次）。
  // 菜单关着时缓存已由 forgetUnreadyMenuProbes 作废，下次打开照常重查；横幅的重查另有自己的监听（上面 entriesShown / auth.unchecked 那个 effect）
  useEffect(() => {
    if (!menuProbeOpen) return
    const again = (): void => setMenuProbeEpoch((n) => n + 1)
    window.addEventListener(CLI_SETUP_CHANGED, again)
    return () => window.removeEventListener(CLI_SETUP_CHANGED, again)
  }, [menuProbeOpen])
  const asstMenu = assistantPane && asstMenuAt ? <CanvasContextMenu {...asstMenuAt} role="menu" ariaLabel={tr('assistant.menu.more')} onClose={() => setAsstMenuAt(null)}
    items={assistantMenuItems(tr, {
      openHistory: () => setHistoryOpen(true),
      cli: {
        current: selected?.displayName ?? '',
        items: foldMoreAgents([
          ...(sessionId ? [{ label: tr('assistant.menu.aiNextNote'), group: true, onClick: () => {} }] : []),
          // 行与状态同普通下拉（cliMenuRows + cliMenuItemBase，当前那家打勾；超过 5 家同样收进「更多 agent（n）」）。聊着时这段的 CLI 换不了：右侧写什么交 assistantMenuHint
          // （装好能对话的写「这段在用 / 下一段」、不标登录状态；没装 / 运行文件缺失 / 仅终端可用照写，那几行聊着时点不了）
          ...cliMenuRows(assistantCliChoices(clis ?? []), menuProbes, selected?.id, tr).map((row): CanvasMenuItem => ({
            ...cliMenuItemBase({ ...row, hint: assistantMenuHint(row, { inSession: !!sessionId, nextId: asstNextCli }, tr) }),
            disabled: !!sessionId && (!row.cli.available || !row.cli.chatSupported),
            onClick: async () => {
              writeAssistantCli(row.cli.id)
              setAsstNextCli(row.cli.id)
              if (sessionId) return
              await pickFromMenu(row.cli)
            }
          }))
        ], assistantCliChoices(clis ?? []), selected?.id, tr)
      },
      model: {
        current: asstModelSummary,
        items: !selected?.available || !selected.chatSupported ? [] : modelMenuItems(tr, {
          models: asstModels,
          levels: asstLevels,
          model: asstModelId,
          effort: asstEffortId,
          loading: !sessionId && (asstCatalog?.cli !== selected.id || asstCatalog.loading),
          onModel: (id) => {
            if (sessionId) { changeConversationParams({ model: id, effort: '' }, true); return }
            void editPaneConfig(() => chooseStartup(selected.id, { model: id, effort: '' }))
          },
          onEffort: (id) => {
            if (sessionId) { changeConversationParams({ effort: id }, true); return }
            void editPaneConfig(() => chooseStartup(selected.id, { model: asstModelId, effort: id }))
          }
        })
      },
      reveal: () => { void window.api.assistant.reveal() }
    })} /> : null
  const openPlanDetails = (planId: string, from?: 'shelf'): void => {
    planReturn.current = from === 'shelf' && document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPlanPick({ planId, shelf: from === 'shelf' })
    setPlanOpen(true)
  }
  const closePlanDetails = (): void => {
    setPlanOpen(false)
    const back = planReturn.current
    planReturn.current = null
    if (back?.isConnected) back.focus({ preventScroll: true })
  }
  // 画布在 window 捕获阶段听 Esc 退出最大化，只给带 data-esc-claim 的让路；工作栏的 Esc 见弹窗开着也让开（ConversationShelf）
  const planOverlay = planOpen && <PopExit><div className="ac-plan-overlay" role="dialog" aria-modal="true" aria-label={tr('chat.plan.entryLabel')} data-esc-claim="" data-pop-scrim=""
    onKeyDown={(e) => { if (e.key !== 'Escape' || e.nativeEvent.isComposing) return; e.preventDefault(); e.stopPropagation(); closePlanDetails() }}>
    <div className="ac-plan-dialog chat-card is-float" data-pop="panel">
      <div className="ac-plan-dialog-head"><span>{tr('chat.plan.entryLabel')}</span><button ref={planCloseRef} type="button" className="chat-card-btn is-ghost is-icon" aria-label={tr('chat.view.planClose')} data-plan-dialog-close="" onClick={closePlanDetails}><CloseIcon size={14} /></button></div>
      <div className="ac-plan-dialog-body"><PluginPanel popup params={planPick.planId ? { planId: planPick.planId } : undefined}
        onPanelRpc={(method) => { if (PLAN_WRITE_RPC.test(method)) setPlanTick((n) => n + 1) }}
        ctx={{ nodeId: '', frameId: '', projectId: panelProjectId, cwd, props: { pluginId: 'eas:execution-plan', panelId: 'main' } }} /></div>
    </div>
  </div></PopExit>
  const confirmPlanStop = (proceed: () => void): void => requestConfirm({
    message: tr('chat.view.stopConfirm'),
    confirmLabel: tr('chat.view.stopAndEnd'), onConfirm: proceed
  })

  // 对话态：MessageList 渲染真正的消息流（Task 4），审批卡片挂在里面（Task 5）。
  // 后续消息一律进主进程的共用队列（P1b，电脑和手机同一份）：空闲且队列空时主进程当场投递（体验同原来的 agentChat:send，
  // 那条 IPC 留给脚本用），否则排着、真结束后才放。**气泡与甘特不在这里建**——放出去那一刻主进程推 queue.released，
  // 在下面的 queueOutRef 里建（排着的那几条只在队列条上，不进对话流）。
  // 返回「这条进去了吗（投递了或排上了）」：false = 没进去，工具栏把字放回输入框（评审 I4）。
  // 直接打字回答征询卡时旧卡的过期不在这里做：主进程 deliverMessage 在消息真被接收时推 card.status expired（手机 / iOS 同一处）
  // origin 必填：主进程把缺省当 host（审批工具只问电脑前亲手发的轮次，缺省 = 拒），输入框这一族每条路都要自己写 'desk'
  const enqueueFollowup = async (
    message: string,
    meta: SendMeta | undefined,
    mode: 'queue' | 'redirect' = 'queue',
    draft: SendDraft | undefined,
    kind: 'message' | 'cardAnswer' | 'retry' = 'message',
    origin: 'desk' | 'host'
  ): Promise<boolean> => {
    const trimmed = message.trim()
    const sid = sessionId
    if (switchingRef.current || !trimmed || !sid) return false
    setSendError(null)
    // 选了「让它去做这件事」：这句话交给另一段对话，这边不受影响，正忙着也能交
    if (dispatch.to && kind === 'message' && origin === 'desk') {
      const failed = await dispatch.send(trimmed)
      if (failed && aliveRef.current) setSendError({ text: failed, fatal: false })
      return !failed
    }
    // 选好了下一家：普通消息由它接手（卡片回应、失败重试仍归现在这家）
    if (stagedCli && kind === 'message' && origin === 'desk') {
      const failed = await switchAndSend(stagedCli, trimmed, meta ?? { text: trimmed, images: [] })
      if (failed && aliveRef.current) setSendError({ text: failed, fatal: false })
      return !failed
    }
    // 对话流里显示的是**你打的字 + 图本身**，不是拼给 CLI 的那串路径；没有 meta（/compact、卡片回应）时退回原样显示整条
    const shown = meta ? meta.text : trimmed
    const ref = crypto.randomUUID()
    const drafts = mainQueueRef.current.drafts
    // 草稿表：取消排队放回输入框用原文 + 芯片 + 附件（没有草稿就退回显示的那份，同原来的队列条目），放行建气泡用全文 / 缩略图 / 带路径的文件
    drafts.put(ref, { text: draft?.text ?? shown, chips: draft?.chips ?? [], items: draft?.items ?? [], ...(draft?.imageRefs ? { imageRefs: draft.imageRefs } : {}), thumbs: meta?.images ?? [], shown, files: meta?.files ?? [], ...(meta?.refs?.length ? { refs: meta.refs } : {}) })
    // 记在发之前：引擎当场拒收时，事件可能比 enqueue 的回包先到
    if (origin === 'desk' && kind !== 'cardAnswer') rememberPayload(sentPayloadsRef.current, trimmed)
    // 失败卡「重试」：框里要是还原样是放回去的这一份就先清掉（不然再按一下回车就发第二份）。发之前清：引擎当场又拒收时，才填得回来
    if (kind === 'retry') setRecoveredDraft((previous) => ({ text: '', id: (previous?.id ?? 0) + 1, retried: { text: meta?.text ?? trimmed, payload: trimmed, paths: [...(meta?.images ?? []), ...(meta?.files ?? [])].map((a) => a.path) } }))
    enqueuingRef.current++
    let r: EnqueueResult
    try {
      // 第三个参数：这条在界面上的样子（队列条、手机对话同源；送进去了主进程才记）；图只带路径、文件只带元数据
      r = await window.api.agentChat.enqueue(sid, trimmed, {
        text: shown,
        images: (meta?.images ?? []).map((i) => i.path),
        files: (meta?.files ?? []).map((f) => ({ name: f.name, kind: f.kind, size: f.size }))
      }, { ref, kind, origin, ...(meta?.mentions?.length ? { mentions: meta.mentions } : {}) })
    } catch (e) {
      // IPC 本身 reject（会话不存在之外的意外）：跟 I4 是同一个失败面，接住、字放回输入框
      r = { ok: false, error: e instanceof Error ? e.message : String(e) }
    } finally {
      enqueuingRef.current--
    }
    if (r.ok) {
      if (kind === 'message' && origin === 'desk') countStarterSend() // 投递或排上了才计；被拒、会话不在不算
      // 'redirect'：界面上已没有调用方（忙时发送一律进队列，调整方向只在队列那一行上），保留给 submit 的参数——排上了就挑到队首、打断这一轮
      if (mode === 'redirect' && !r.released) void window.api.agentChat.queueSteer(sid, r.id)
      return true
    }
    drafts.take(ref) // 直接投递被拒 / 会话不在：工具栏把草稿原样放回输入框，这边不留
    // 排满了（queue-full）是会自己消失的黄条，其余失败红条（enqueueFailNotice）
    if (aliveRef.current && mainQueueRef.current.sessionId === sid) {
      setSendError(enqueueFailNotice(r))
      if (kind === 'retry') restoreUnsentDraft(trimmed, true) // 重试根本没送进去：清掉的那份放回来，框里有别的字不动
    }
    return false
  }
  // 主进程队列的结果落到界面（attachTo 里每个事件先经 useMainQueue 看一遍，有要做的事才调这里）
  queueOutRef.current = (sid, out) => {
    if (out.k === 'released') {
      setSendError(null)
      // **turnCursor 不是 turns.length。** 后者到 MAX_LIVE_TURNS 就不再增长，
      // 于是第三问之后每条都记成同一个 60，减去 trimmedFromHead 后一起塌到 0
      // ——所有提问叠在开头，答案里一条吸顶路标都没有（turnCursor 注释里有实测）。
      // 放出去这一刻才插：它触发的那一轮紧挨在它后面（主进程同步推的 turn.start 在这条事件之后到）。
      // 这个窗口排的用草稿里的全文 / 缩略图 / 带路径的文件；别处排的只有主进程给的那份
      const d = out.draft
      const images = d ? d.thumbs : out.display.images.map((path) => ({ path, url: '' }))
      const files = d?.files ?? out.display.files.map((f) => ({ name: f.name, kind: f.kind as SentFile['kind'], size: f.size, path: '' }))
      const entry: SentMessage = {
        text: d?.shown ?? out.display.text,
        images: images.length ? images : undefined,
        files: files.length ? files : undefined,
        ...(d?.refs?.length ? { refs: d.refs } : {}),
        beforeTurnCount: turnCursor(reducerRef.current.view()),
        seq: nextSeq() // 完整归档按它并集；漏了会每次保存都复制一份（2026-09-14 审查发现）
      }
      // fatal 放回队首、继续后再放行的同一条：替换掉上一次那个气泡，不叠两条。按对象引用换，不按下标
      const previous = out.ref ? queuedEntriesRef.current.get(out.ref) : undefined
      if (out.ref) queuedEntriesRef.current.set(out.ref, entry)
      setSentMessages((prev) => [...prev.filter((m) => m !== previous), entry])
      // 甘特图：先挂候选，等这一条的 turn.start 转成记录（主进程先推 queue.released、再同步推 turn.start，顺序反了这条就不记）。
      // 只记这个窗口排的；记的是你打的字，不是拼了路径给 CLI 的那串
      if (out.local && !isTeamOwned) noteSubmitted(sid, entry.text)
      return
    }
    if (out.k === 'unreleased') {
      // 被同步拒收：它留在队首、队列暂停（主进程）；乐观气泡撤回——留着就是在骗人（那句话从来没有离开过这台机器）
      const entry = out.ref ? queuedEntriesRef.current.get(out.ref) : undefined
      if (entry) setSentMessages((prev) => prev.filter((m) => m !== entry))
      setSendError({ text: out.reason, fatal: true })
      return
    }
    // 取消排队（queue.returned）：放回输入框只在这一处——工具栏的「取消」只调 queueRemove，不自己放，免得放两遍
    draftRestoreRef.current?.(out.draft)
  }
  /** 空态（首轮）输入框登记成「最后聚焦的输入框」：创作参考插词条、语音插字插到这里。onFocus 与「创作参考」图标共用 */
  const registerStartupInsertTarget = (): void => {
    const st = useStore.getState()
    st.setComposerAppend((t) =>
      setText((v) => (v && !/\s$/.test(v) ? v + ' ' : v) + t)
    )
    st.setComposerAddChip((c) => setChips((cur) => addChip(cur, c)), effectiveCwd)
  }
  const startupDict = useComposerDict(registerStartupInsertTarget)
  /** 用户在征询卡上回应（2026-10-14，shared/chatCard.ts）：先把卡标成已回应（reducer，随历史落盘），
   *  再把「人话 + 末尾机读标记」作为一条追问发给 AI。走追问那条路：AI 还在说话就排队，失败把字放回输入框。 */
  const shelfQuestion=sumJump.seqs.size ? Math.max(...sumJump.seqs) : null
  useEffect(()=>{
    if(sessionId && shelfQuestion!==null && shelfFeed?.ctx.historyKey===histKey)
      return linkDispatchQuestion(sessionId,shelfFeed.ctx,shelfQuestion)
  },[sessionId,shelfQuestion,shelfFeed,histKey])
  useEffect(() => {
    if (!sessionId) return
    return listenDispatch(sessionId, (origin, dispatch) => {
      if (histKeyRef.current!==origin.historyKey || (nodeRef.split('|')[1]||leafId)!==origin.moduleId) return
      reducerRef.current.push({ k: 'turn.dispatch', dispatch })
      pushView(reducerRef.current.view())
      if (currentShelf.current?.ctx.historyKey===origin.historyKey) currentShelf.current.dispatched(dispatch)
    })
  },[sessionId,histKey,nodeRef,leafId])
  // 这一轮 AI 放进画板的文件 → 当前 assistant 轮的产出物（mcpHandler 在同一进程里发，见 turnOutputs.ts）
  useEffect(() => {
    if (!sessionId) return
    return subscribeTurnOutputs(sessionId, (output) => {
      if (currentShelf.current?.ctx.historyKey === histKey) currentShelf.current.output(output)
      reducerRef.current.push({ k: 'turn.output', output })
      pushView(reducerRef.current.view())
    })
  }, [sessionId, histKey])

  // 征询卡「选中即接上插件」（2026-10-16 终审 F-I1/F-I2）：⇢ 提示要真实显示名 → 按会话现读一次插件表；
  // 正在接的卡片 id 记在 attaching（按钮置灰、挡第二次点击），接完才「已回应 + 发回应」一起做——中途卸载什么都不落盘：重新加载时 settleOnLoad 把这张卡标成「已过期」（只读、不能再点），不会假装已回应；插件可能已在主进程接上，AI 收不到这次回应。
  // 也给徽标条的「正被调用」用（工具名 → 插件 name → id），所以是整份 PluginInfo；插件装 / 卸 / 停用时主进程推 plugins:changed，跟着重拉
  const [cardPlugins, setCardPlugins] = useState<readonly PluginInfo[]>([])
  pluginInfosRef.current = cardPlugins
  useEffect(()=>{
    if(shelfFeed && historyLoadedKey===histKey && shelfFeed.ctx.historyKey===histKey)
      {shelfFeed.history(historyPluginIds(restored.turns,cardPlugins));if(restored.crew||restored.turns.some(t=>t.dispatches?.length))shelfFeed.restoredCrew()}
  },[shelfFeed,historyLoadedKey,histKey,restored.turns,restored.crew,cardPlugins])
  useEffect(() => {
    let live = true
    const load = (): void => { void window.api.plugins.list().then((l) => { if (live) setCardPlugins(l) }).catch(() => {}) }
    load()
    const off = window.api.plugins.onChanged(load)
    return () => { live = false; off() }
  }, [sessionId])
  // 徽标状态点 tone=run：最近一轮里还没结束的工具调用属于哪些插件。先算成字符串键再建 Set——内容不变就是同一个引用，徽标条不白算。
  // **依赖是 view，不是 view?.turns**：归约器原地改 turns（view().turns 每次同一个数组），只依赖它 exec.start / exec.done 都不会重算（审查修复第 1 轮）；
  // 每个事件 setView 都是新对象，这里每次重算只扫最近一轮的执行项，便宜
  // 两个来源取并集（2026-10-19）：exec 事件按工具名认（Claude / Codex 够用）＋ 宿主网关报的 plugin.call（omp 的 exec 不带工具名，只能靠它）
  const runningKey = useMemo(() => [...new Set([...runningPluginIds(view?.turns ?? [], cardPlugins), ...(view?.pluginCalls ?? [])])].sort().join('\u0000'), [view, cardPlugins])
  const runningPlugins = useMemo<ReadonlySet<string>>(() => (runningKey ? new Set(runningKey.split('\u0000')) : NO_RUNNING), [runningKey])
  // 同一份「正被调用」也报给外层的页签侧面板（PluginDockHost 包在本组件外面、拿不到 view），页签 / 窄轨据此画活动小圆点（P2 Task 12）。
  // runningPlugins 内容不变就是同一个引用，对方 setState 原样跳过；卸载时清空，别让圆点停在最后一刻
  const dockActivity = useContext(DockActivityContext)
  useEffect(() => { dockActivity.setRunning(runningPlugins) }, [dockActivity, runningPlugins])
  useEffect(() => () => dockActivity.setRunning(NO_RUNNING), [dockActivity])
  // 当下这家 agent 接不接得了插件（P2c-2 任务 9）：空态的徽标条和侧面板的 ⋯ 菜单用同一份；对话态的徽标条在 ChatToolbar 里另并会话报的状态。
  // 内置三家恒是 NO_PLUGIN_STATES 那个引用（坏插件按清单判，和以前一样）
  const pluginAgent = pluginAgentOf({ clis, selected, pinned: pinnedCli, live: !!paneSessionId })
  const pluginAgentName = pluginAgent?.displayName ?? ''
  // 新 agent 的会话报上来的状态也并进来（P2e：角色关了这类能力是 role，只有会话装配时知道，侧面板标题条要说出来）；内置三家照旧给 NO_PLUGIN_STATES（坏插件按清单判）
  const reportedPlugins = pluginAgent && !isBuiltinAgentId(pluginAgent.id) ? view?.plugins ?? NO_PLUGIN_STATES : NO_PLUGIN_STATES
  const pluginStates = useMemo(() => pluginStatesForCli(pluginAgent?.id, pluginIds, reportedPlugins), [pluginAgent?.id, pluginIds, reportedPlugins])
  useEffect(() => { dockActivity.setStates(pluginStates); return () => dockActivity.setStates(NO_PLUGIN_STATES) }, [dockActivity, pluginStates])
  useEffect(() => { dockActivity.setAgentName(pluginAgentName) }, [dockActivity, pluginAgentName])
  // 侧面板出现（P2 Task 14）：清单改成侧面板的固定首页签，浮卡 / 芯片（及它们的「查看详情」）都不出了——刚出现时把开着的旧详情弹窗关掉，别两份清单叠着。
  // 只订阅那一个布尔（PlanSidePanelContext）：订阅整个 PlanSideContext 的话页签头槽 / refreshTick 一变整条对话就重渲染
  const planSidePanel = useContext(PlanSidePanelContext)
  useEffect(() => { if (planSidePanel && planOpen) setPlanOpen(false) }, [planSidePanel, planOpen])
  // 空态输入区改尺寸时报「输入区顶 → pane 底」给附属槽：最大化的工作栏面板停在它上方（composerClearance.ts，Ruling 12；对话态在 ChatToolbar）
  const composerRef = useComposerClearance()
  const [attachingCards, setAttachingCards] = useState<ReadonlySet<string>>(() => new Set())
  const attachingRef = useRef(new Set<string>())
  const setAttaching = (id: string, on: boolean): void => {
    if (on) attachingRef.current.add(id); else attachingRef.current.delete(id)
    setAttachingCards(new Set(attachingRef.current))
  }
  const cardAttach: CardAttachInfo = { infoOf: (id) => attachableInfo(cardPlugins, id), attaching: attachingCards }
  // 征询卡与兜底入口共用的接入编排：只有这一处（chatCardWiring 钉着）。一次投递给主进程插件操作队列——忙也收（本轮结束再停进程），
  // 所以不再等这一轮结束。isDisposed：卸载或换了会话（sessionId 不再是发起时那个）都算，对应的调用方什么都不落盘
  const runAttach = (ids: string[]): Promise<AttachResult[] | 'disposed'> => {
    const sid = sessionId
    if (!sid) return Promise.resolve('disposed')
    return runCardAttach({
      ids,
      list: () => window.api.plugins.list(),
      isDisposed: () => !aliveRef.current || sessionIdRef.current !== sid,
      attach: (x) => attachPlugins(sid, x, deps)
    })
  }
  // 兜底入口（卡片工具被 CLI 侧拒掉、卡没出来）：用户点「接上 X」= 授权，走同一条路径；不往 AI 发回应（它没摆出那张卡，也没有在等回应）。
  // 没接上要给一句人话（去掉 attachLines 外面包给 AI 看的括号），由 CardRejectedAttach 显示在按钮旁，不静默
  const attachRejected = async (pluginId: string): Promise<RejectedAttachResult> => {
    if (!sessionId) return { ok: false, line: '' }
    const results = await runAttach([pluginId])
    if (results === 'disposed') return { ok: false, line: '' }
    return { ok: results.some((r) => r.ok), line: attachLines(results, tr).replace(/^[（(]|[）)]$/g, '') }
  }

  const respondCard = (card: ChatCard, status: 'answered' | 'cancelled', answer?: CardAnswer): void => {
    // 只回应还在等的卡：快速双击 / 重渲染前连点，第二次不再给 AI 发第二条「卡片回应」（花钱确认卡尤其不能重复）；正在接插件的卡同样挡掉
    if (attachingRef.current.has(card.id)) return
    const current = reducerRef.current.view().turns.flatMap((t) => t.cards ?? []).find((c) => c.id === card.id)
    if (current && current.status !== 'pending') return
    const human = cardHumanText(card, status, answer, tr)
    const markAnswered = (): void => {
      reducerRef.current.push({ k: 'card.status', cardId: card.id, status, ...(answer ? { answer } : {}) })
      pushView(reducerRef.current.view())
    }
    const ids = status === 'answered' && sessionId ? pickedAttachIds(card, answer) : []
    // 照常排队，不用 redirect：AI 若还没停，宿主几秒内就会结束本轮（征询卡暂停）；redirect 会走中断，推「已停下」并记中断。
    // kind 'cardAnswer'：主进程把它插到队首、不受待答卡挡（共用队列 D2）
    if (!ids.length) { markAnswered(); void enqueueFollowup(cardReplyText(card, status, answer, human), undefined, 'queue', undefined, 'cardAnswer', 'desk'); return }
    // 用户这一下点击就是授权；接完（成功或失败）再标已回应并发回应，AI 下一轮按结果走。
    // 多选（P2）：选中的全部插件**一次投递**给主进程（合并成一次重启），不是逐个接
    setAttaching(card.id, true)
    void (async () => {
      const res = await runAttach(ids)
      setAttaching(card.id, false)
      if (res === 'disposed') return
      markAnswered()
      void enqueueFollowup(cardReplyText(card, status, answer, attachLines(res, tr) + '\n' + human), undefined, 'queue', undefined, 'cardAnswer', 'desk')
    })()
  }

  if (sessionId) {
    // 底栏那家的下拉：打勾的是下一条由谁答。换不了的行灰着、右侧写原因
    const switchItems = canSwitch ? foldMoreAgents(cliMenuRows(clis ?? [], menuProbes, stagedCli?.id ?? selected?.id, tr).map((row): CanvasMenuItem => {
      const self = row.cli.id === selected?.id
      const reason = self ? undefined : !isSwitchCli(row.cli.id) ? tr('chat.switch.unsupported') : effectOf(row.cli.id) === 'readonly' ? tr('chat.switch.effect.readonly') : undefined
      const base = cliMenuItemBase(row)
      return {
        ...base, ...(reason ? { icon: undefined, hint: reason } : {}),
        disabled: !self && (!!reason || !row.cli.available || !row.cli.chatSupported || menuProbes[row.cli.id]?.status?.loggedIn === false),
        onClick: () => stage(self ? null : row.cli.id)
      }
    }), clis ?? [], selected?.id, tr).flatMap((item): CanvasMenuItem[] => {
      // 能接手的那家下面多一项：另开一段对话单独做，这段不受影响
      const c = clis?.find((x) => x.displayName === item.label)
      if (!c || !isSwitchCli(c.id) || c.id === selected?.id || livePrefs?.experimentalAgentSwitch !== true) return [item]
      const id = c.id, full = dispatchFull(dispatch.tasks)
      return [item, {
        label: tr('chat.dispatch.menu', { name: c.displayName }), desc: tr('chat.dispatch.menuDesc'), testId: 'agent-dispatch', leadingIcon: <SemanticIcon kind="worktree" size={16} />,
        disabled: item.disabled || full, ...(full ? { hint: tr('chat.dispatch.full') } : {}), onClick: () => dispatch.pick({ cli: id })
      }]
    }) : null
    // resolveApproval 需要 sessionId——ApprovalCard/MessageList 都不持有它（各自的
    // 声明式 props 只有 pending/onDecide、view/onApprovalDecide），IPC 调用统一收在
    // 这个组件里，跟 start()/onEvent 用同一个「谁持有 sessionId 谁管 IPC」的分工。
    const handleApprovalDecide = (approvalId: string, decision: ApprovalDecision, scope: ApprovalScope): void => {
      void window.api.agentChat.resolveApproval(sessionId, approvalId, decision, scope)
    }
    const live = mergeUserMessages(view ?? EMPTY_VIEW, sentMessages)
    // 历史接在这次会话的轮次**前面**。CLI 那边靠 resumeId 接上了上下文，但它不会
    // 重放旧消息，所以这次会话的 view 里只有新轮次 —— 不拼的话，界面上看起来像
    // 从头开始，而模型的回答却带着上文，非常割裂。
    const displayView =
      restored.turns.length > 0 ? { ...live, turns: [...restored.turns, ...live.turns] } : live
    // 后续消息：首条已经在 start() 里投递过了（见文件头 handleSend 的注释），这里走
    // send(sessionId, text)。beforeTurnCount 的算法跟首条消息完全一致——reducerRef 的
    // turns 只增不减，所以在这里现读它的长度、跟 mergeUserMessages 的插入位置对齐，
    // 不会因为这是「第 N 条」而需要不同的公式（上一轮审查点名过这条不变量，见任务交底）。
    // 返回「这条真的送出去了吗」——工具栏据此决定要不要把文字放回输入框（评审 I4）。

    const markRead = (): void => { useStore.getState().clearAttention(sessionId) }
    const conversationOutputs = outputsForConversation(displayView.turns)
    return (
      <div ref={quotaRootRef} data-leaf-id={leafId} className={`agent-chat-view${assistantPane ? ' is-assistant' : ''}${fileDrag ? ' file-drag' : ''}`} {...viewDrop} onMouseDownCapture={markRead} onKeyDownCapture={markRead} onPointerDownCapture={reportQuotaFocus}>
      {fileDrag && <div className="ac-drop-hint" aria-hidden="true">{tr('chat.attach.dropHint')}</div>}
      {historyControls}
        {/* 会话停下来等登录 / 等配置（只有新 agent 会报，P2c-2 任务 5）：顶部提醒一条，不自己弹面板；内置三家这里什么都不画 */}
        <SessionAuthBanner id={`ac-session-auth-${leafId}`} cli={selected} sessionId={sessionId} authNeed={view?.authNeed} onSetup={(cli) => setSetupFor({ cli, from: 'login' })} />
        {/* 个人助理不接执行清单（X3），清单卡也就不摆 */}
        {!assistantPane&&!nodeRef&&<TemporaryCommandRows historyKey={histKey} sessionId={sessionId} resumeId={savedResumeId} t={tr}/>}
        {!assistantPane && <PlanCard leafId={leafId} ownerRef={{ ...(nodeRef ? { nodeId: nodeRef.split('|')[1] } : {}), sessionId }} busy={displayView.busy} docked={viewMode === 'canvas' && !!nodeRef} slot={planSlot}
          refreshKey={`${view?.plan?.version ?? 0}:${displayView.busy}:${planOpen}:${planTick}`} hasPlanHint={!!view?.plan}
          onDetails={openPlanDetails} confirmStop={confirmPlanStop} />}
        {!assistantPane && <RestoredBanner nodeRef={nodeRef} onResume={focusComposer} />}
        {asstMenu}
        {asstChip}
        {!assistantPane && <RoomReviewDraftShelf key={sessionId} snapshot={displayView.roomReviewDrafts} captureCurrent={() => { const generation = roomAttachGeneration.current; return () => aliveRef.current && roomAttachedSession.current === sessionId && roomAttachGeneration.current === generation }} />}
        {/* 协作建议卡要知道所在项目 Frame 与团队开关（TeamCardContext） */}
        <TeamCardContext.Provider value={teamCard}>
        <RulesNoteContext.Provider value={applyRulesNote}>
        <MessageList
          view={displayView}
          onApprovalDecide={handleApprovalDecide}
          leafId={leafId}
          pluginIds={pluginIds}
          // 对话摘要节点（2026-11-19）：气泡左侧的「提炼」小钮 + 时间线点节点跳回那条消息。
          // 放在 pluginIds 后面：chatToolbarAttachDeps.test.ts 钉着「view 之后 200 字符内出现 pluginIds」
          distill={distillProps}
          jumpRef={jumpToSeqRef}
          conversationIntro={roleId && !assistantPane && !schedulePane && !isTeamOwned ? (
            <RoleSafetyPanel key={sessionId} id={sessionId} cli={selected?.id} label={role && {id: role.id, name: roleNameText}}
              busy={displayView.busy} refresh={displayView.turns.length} />
          ) : undefined}
          onRestoreDraft={restoreUnsentDraft}
          onCardRespond={respondCard}
          cardAttach={cardAttach}
          rejectedAttach={{ plugins: cardPlugins, onAttach: attachRejected }}
          // 插件执行卡片 + 正文插件芯片（2026-10-20）：同一份插件清单；点芯片 / 「在面板中查看」走徽标同一个开面板入口
          plugins={cardPlugins}
          onOpenPlugin={openPluginBadge}
          cwd={effectiveCwd}
          teamHeld={teamHeld}
          onTeamHold={sessionId ? (held) => window.api.agentChat.inboxHold(sessionId, held) : undefined}
          // 失败卡片「重试」：同一条追问路径，把上一条提问连同它的图片和文件原样再发一次（路径重新拼）
          // 助理对话里重试要把正文里的 @标签 重新解析一遍，否则失败那次没送到的点名块这次也不会补上
          onRetry={(t, extras) => {
            const mentions = mentionSrc ? resolveMentions(t, mentionSrc.collectNow()).map(toMentionRef) : []
            void enqueueFollowup(
              composeAttachmentPayload(t, [...(extras?.images ?? []), ...(extras?.files ?? [])], { known: commandNamesRef.current }),
              extras || mentions.length ? { text: t, images: extras?.images ?? [], files: extras?.files, ...(extras?.refs?.length ? { refs: extras.refs } : {}), mentions: mentions.length ? mentions : undefined } : undefined,
              'queue', undefined, 'retry', 'desk'
            )
          }}
          assistant={!!assistantPane}
          beforeTurn={beforeTurn}
          tail={dispatchTail}
          agentName={selected?.displayName}
          switchName={switchTarget?.displayName}
          onSwitch={switchTarget && !switching ? (t, extras) => void switchFromFailure(t, extras) : undefined}
        />
        </RulesNoteContext.Provider>
        </TeamCardContext.Provider>
        <TurnOutputs outputs={conversationOutputs} key={histKey} leafId={leafId} historyKey={!assistantPane && !isTeamOwned && !schedulePane && historyLoadedKey === histKey ? histKey : undefined} />
        {planOverlay}
        <ContinueBar
          turns={displayView.turns}
          busy={displayView.busy}
          owner={schedulePane ? 'schedule' : assistantPane ? 'assistant' : isTeamOwned ? 'team' : undefined}
          plan={displayView.plan ? { done: displayView.plan.done, total: displayView.plan.total } : null}
          auto={displayView.autoContinue}
          onContinue={(text) => void enqueueFollowup(text, undefined, 'queue', undefined, 'message', 'desk')}
          onAuto={(on) => { if (sessionId) void window.api.agentChat.setAutoContinue(sessionId, on) }}
        />
        <DispatchBar id={`ac-dispatch-${leafId}`} busy={dispatch.going} onCancel={() => dispatch.pick(null)} onPlace={dispatch.place} next={dispatch.notice} />
        <AgentSwitchBar id={`ac-switch-${leafId}`} busy={!!switching} onCancel={() => stage(null)}
          next={switchNotice(stagedCli ?? (switching ? clis?.find((c) => c.id === switching) : undefined))} />
        {/* selected 在这里必然非空：走到 sessionId 有值这一步，start() 必然已经过了
            handleSend 顶部 `!selected` 的门槛，且 selected 之后没有任何路径会被清空。 */}
        <ChatToolbar
          teamBotOnly={teamCard.mode==='open-bot'}
          preservedComposer={preservedComposerSid === sessionId ? { captureSend: () => {
            const textRev = composerLifetime.memory.revision('startup:text:' + leafId)
            const chipsRev = composerLifetime.memory.revision('startup:chips:' + leafId)
            return () => aliveRef.current && composerLifetime.current() && composerLifetime.sessionId === sessionId && textRev === composerLifetime.memory.revision('startup:text:' + leafId) && chipsRev === composerLifetime.memory.revision('startup:chips:' + leafId)
          }, text, setText, chips, setChips, editorRef: emptyTaRef, attachments: startupAtts, imageRefs: startupIr, picked: emptySlash.picked } : undefined}
          recoveryKey={leafId}
          desktop={canUseDesktop ? head.title : undefined}
          boundPluginIds={pluginIds}
          taskRoles={dispatch.roles}
          agentLeafId={leafId}
          agentNodeId={nodeRef.split('|')[1] || undefined}
          onAttachPlugin={(id) => attachPlugins(sessionId, [id], deps).then((r) => ({ ok: r.some((x) => x.ok), reason: r.find((x) => !x.ok)?.reason }))}
          onOpenPluginPanel={openPluginBadge}
          // 输入框上沿的插件徽标条：「从对话移除」走同一份 detachPlugin（有会话 → 主进程插件操作队列，只写回包里的整份列表）
          pluginDock={pluginDock}
          runningPlugins={runningPlugins}
          onPluginOpen={openPluginBadge}
          onPluginClose={closePluginBadge}
          onPluginDetach={(id) => detachPlugin(sessionId, id, deps)}
          pluginBusyRemoveLine={busyRemoveLineOf}
          pluginsMovedOnCanvas={pluginsMovedOnCanvas}
          onPluginMove={movePluginBadge}
          onPluginDockBack={dockBackPluginBadge}
          /* 会话报过 capabilities 事件就用它覆盖静态清单——式子只在上面 chipCaps 一处（发布 chatLive、助理头部菜单共用同一个常量，缘由写在那里） */
          caps={chipCaps!}
          cli={selected!}
          pluginAgent={pluginAgent ?? selected!}
          approvalHook={selected!.approvalHook}
          agentSwitch={switchItems ? { items: switchItems, going: !!switching || dispatch.going, onOpen: () => { primeMenuProbes(); setSwitchMenuOpen(true) }, onClose: () => setSwitchMenuOpen(false),
            hold: stagedCli && displayView.busy ? tr('chat.switch.hold', { name: stagedCli.displayName }) : null } : undefined}
          view={displayView}
          pausedCard={pausedCard}
          cwd={cwd}
          sessionId={sessionId}
          onSend={(text, meta, mode, draft) => enqueueFollowup(text, meta, mode, draft, 'message', 'desk')}
          // 队列条读主进程共用队列的镜像（含手机排的）；取消 / 调整方向 / 继续 / 停止 / 仍然发送都交给主进程，状态经 queue.status 推回来。
          // 取消的那条放回输入框走 queue.returned（registerDraftRestore），停止 = 暂停队列 + 打断这一轮（不是结束整段会话）
          queue={mainQueue.view}
          onRemoveQueued={id => void window.api.agentChat.queueRemove(sessionId, id)}
          onSteerQueued={id => void window.api.agentChat.queueSteer(sessionId, id)}
          onRetryQueue={() => void window.api.agentChat.queueResume(sessionId)}
          onForceSend={() => void window.api.agentChat.queueForce(sessionId)}
          onStop={() => void window.api.agentChat.queueStop(sessionId)}
          registerDraftRestore={registerDraftRestore}
          // 分支徽标（空态那份在下面的上下文条上，同一个组件）。
          // **会话跑着的时候正是最该看到分支的时候** —— 菜单里「删除 worktree」
          // 会因为 sessionId 有值而置灰，看和开终端不受影响。
          {...(worktree ? { worktree, effectiveCwd, branchOverlap, onOpenBranchMenu: openBranchMenu } : {})}
          onRefreshModels={() => void window.api.agentChat.refreshModels(sessionId)}
          // 会话正等着登录时走它自己的那套（登好替它重连），不当成加账号
          onAddAccount={() => selected && setSetupFor({ cli: selected, from: 'login', adding: !view?.authNeed })}
          onSetParams={changeConversationParams}
          sendError={sendError}
          recoveredDraft={recoveredDraft}
          onRecoveredDraftConsumed={() => setRecoveredDraft(undefined)}
          attachKey={attachKey}
          registerAttachTake={registerAttachTake}
          registerAttachTakePaths={registerAttachTakePaths}
          onSentAttachments={(items) => rememberSent(sentAttachmentsRef.current, items)}
          onDismissSendError={() => setSendError(null)}
          onLogin={() => selected && setSetupFor({ cli: selected, from: 'login' })}
          assistant={!!assistantPane}
        />
        {/* 会话跑到一半掉线（token 过期）时的登录面板。
            **和空态那份是同一个组件**，摆在工具栏下面 —— 不用把人赶回空态，
            登完了直接接着聊。登录成功后 auth 也跟着更新，
            免得空态闸门那侧留着一份过期的判断。 */}
        {/* 面板按能力位分流在 EngineSetupPanel 里（新 agent → AcpSetupPanel，先走这个会话自己的登录、登好替它重连；
            provider-key → OmpSetupPanel，其余 → CliSetupPanel）。
            `from: 'install'` 只在用户**自己表过态要装这家**时置起（都经 installCli / onEntryAction）：
            下拉 / 助理「⋯ › 用哪个 AI」亲手点了没装的那家（pickFromMenu → autoInstallOnPick）、空 Frame 与分屏空态的按钮
            建出来的面板（pane.handPicked，挂载后同一个 autoInstallOnPick 自动弹）、顶部横幅的「安装」（onEntryAction）、
            发送时「先安装」确认框点了「现在安装」。那一下就是他的确认，所以不再停在「摆着命令等你点开始」那一屏。 */}
        {setupFor && <EngineSetupPanel key={setupFor.cli.id} cli={setupFor.cli} accountId={acctId}
          adding={setupFor.adding} sessionId={sessionId} authNeed={view?.authNeed}
          from={setupFor.from} autoStart={setupFor.from==='install'} onCancel={()=>setSetupFor(null)}
          onDone={selector=>completeSetup(setupFor.cli.id,selector)}/>}
        {/* 分支菜单。**两条 return 各渲染一次** —— 菜单本身走 portal 挂到 body，
            但 `branchMenuAt` 是同一份 state，哪条树在渲染就由哪条树摆出来。 */}
        {moreMenu}
        {branchMenuAt && (
          <CanvasContextMenu
            {...branchMenuAt}
            items={branchMenuItems}
            onClose={() => setBranchMenuAt(null)}
          />
        )}
      </div>
    )
  }

  // 启动分批（2026-10-19，Q2）：看不见、还没轮到的节点先只画外壳 —— 不画消息列表、输入框（每个一个 CodeMirror）、工具栏。
  // 能效核压测：启动时 47 个看不见的对话一起把这些画出来，渲染层一口气忙 3.3 秒（其中 CodeMirror 选区比对 0.36 秒、建编辑器 0.16 秒）。
  // **组件本身照常挂载**，订阅 / 信号都在上面的 hooks 里（03b「多画布空间」）；有活会话的走上面 sessionId 那支，不受影响；
  // 滚进视口时 hydrated 同一次渲染就变真，看得见的永远是完整内容。**这句之后不能再有 hook**（提前返回会打乱 hook 顺序）。
  if (!hydrated) return <div className="agent-chat-view" aria-busy="true" />

  // 空态：居中 logo + 多行输入框 + CLI 选择器。
  // 「现在处于哪一步」收敛在 startupPhaseOf 里（纯函数、可测），不再靠四个散落的
  // 变量在 JSX 里现场拼判断——那样能拼出「又在起又已失败」这类不可能状态。
  // 这份历史是在哪个 CLI 会话下写的，跟当前 pane 上的对不对得上。
  // 对不上 = 模型接不回它，界面必须说明（理由见下面那段注释）。
  // 换过 agent 的对话：主进程会按接手记录补上前文，不算接不上
  const contextLost = restored.turns.length > 0 && !agentRuns && !takingOver && contextLostOf(restored.resumeId, savedResumeId)

  const phase = startupPhaseOf({ clis, selected, starting, startError })
  const currentRoleDraftPane = () => {
    if (!aliveRef.current || selectableContext.current !== rolePickerContext || switchingRef.current ||
        startingRef.current || sessionIdRef.current || snapshotAt.current?.key === histKey) return
    const tab = useStore.getState().tabs.find(t => t.id === tabId)
    const pane = tab && collectLeaves(tab.root).find(l => l.id === leafId)?.pane
    return isManualPersonalPane(pane) && !pane.sessionId && !pane.resumeId ? pane : undefined
  }
  // Never clear a native resume ID to change roles. Only a fresh personal draft may bind one.
  const handlePickRole = async (next: string): Promise<void> => {
    const applied = await editPaneConfig(() => {
      if (!currentRoleDraftPane()) throw Error('stale')
      void setAgentRole(tabId, leafId, next)
    })
    if (!applied) throw Error('stale')
    // 「用不了云执行，先关掉再发」说的是上一个角色：换成了就收掉。只收这一句，别的启动错误和角色无关，照旧留着
    setStartError((cur) => cur === tr('cloud.tip.blocked') ? null : cur)
  }
  const editableRole = (id:string): boolean => {
    const pane = currentRoleDraftPane()
    return !!id && !!pane && pane.roleId === id && roleId === id && personalContextRef.current === personalContext &&
      useStore.getState().roles.some(r => r.id === id && !r.plugin) && !isPluginRoleId(id)
  }
  const applyPersonalSession = async (id:string,next:PersonalRoleSessionChange):Promise<void> => {
    if(!selected || !editableRole(id)) throw Error('stale')
    const ok=await editPaneConfig(()=>{
      if(!editableRole(id))throw Error('stale')
      personalRoleDrafts.apply(leafId,histKey,id,selected.id,next)
    })
    if(!ok)throw Error('stale')
  }
  const applyRoleDefaults = async (patch:RoleParameterPatch):Promise<void> => {
    if(!selected || patch.cli!==selected.id || !editableRole(patch.id))throw Error('stale')
    const epoch=++selectionEpoch.current
    await editManagedGlobals(async current=>{
      if(epoch!==selectionEpoch.current || !editableRole(patch.id))throw Error('stale')
      const r=await window.api.roles.patchParameters(patch)
      if(!r.ok){
        if(r.reason==='conflict')await useStore.getState().loadRoles()
        throw Error(r.reason)
      }
      if(current())useStore.setState({roles:r.roles})
      // The disk write succeeded. Never touch a sibling or a pane which moved on,
      // and never report a durable write as failed merely because its editor closed.
      if(current() && epoch===selectionEpoch.current && editableRole(patch.id))
        personalRoleDrafts.apply(leafId,histKey,patch.id,patch.cli,{})
    })
  }
  // A fresh personal pane keeps its CLI and role below the composer in both layouts.
  // Keeping the picker outside StartupModelPicker also preserves its exit and draft focus
  // when a new role remounts the model controls. Other split panes retain their compact strip.
  const inlineStartupContext = metaInHead && !(manualRoleChoice && !savedResumeId && restored.turns.length === 0)
  const cliChip = (
    <button
      type="button"
      className="ac-ctxbar-item as-btn"
      onClick={(e) => openCliMenu(e)}
      disabled={phase.k === 'starting' || !clis?.length}
      // 下拉开着时不带提示（任务 16 真机修正）：鼠标停在芯片上不动，「换一个 CLI」会盖住往上翻开的下拉第一行；做法同 TurnOutputsButton 等
      data-tip={cliMenuAt ? undefined : tr('chat.view.swapCli')}
    >
      <CliBrandIcon cliId={selected?.id} bundled={selected?.bundled} />
      <span className="ac-ctxbar-name">
        {selected?.displayName ?? (phase.k === 'detecting' ? tr('chat.view.detecting') : tr('chat.view.pickCli'))}
      </span>
      <ChevronDownIcon size={10} />
    </button>
  )
  const ctxChips = (
    <>
      {showRoleCards && selected ? (
        <span className="ac-ctxbar-cli-role">
          {cliChip}
          <NewChatRoleCards key={rolePickerContext} sandbox={sandboxChoice ?? defaultStartupSandbox(chatPermission,defaultSandbox)} roleId={roleId} cli={selected} accountId={acctId} authRevision={authRevision}
            readSession={readSession} onApplySession={applyPersonalSession} onSaveDefaults={applyRoleDefaults} onPick={handlePickRole} onChosen={() => {
              const el=emptyTaRef.current
              if(el?.isConnected){el.focus({preventScroll:true});el.setSelectionRange(el.value.length,el.value.length)}
            }} />
        </span>
      ) : cliChip}
      {/* 分支徽标。对话态那份在 ChatToolbar 的控件行上，同一个组件。 */}
      {worktree && (
        <BranchBadge
          worktree={worktree}
          effectiveCwd={effectiveCwd}
          overlap={branchOverlap}
          onOpenMenu={openBranchMenu}
        />
      )}
      {!worktree && !savedResumeId && role?.isolation === 'worktree' && <span className="ac-ctxbar-item" data-tip={tr('chat.view.wtTip')}>
        <SemanticIcon kind="worktree" size={16} /><span className="ac-ctxbar-name">{tr('chat.view.wtPending')}</span>
      </span>}
    </>
  )
  // 「使用者」头像菜单：下方信息行最前面，默认只显示头像（只在有后加账号、对话还没开始时出现）。换使用者后按他的账号重查登录态（上面 auth 的依赖里有 acctId）
  const acctMenu = acct && selected && (selected.id === 'claude' || selected.id === 'codex') && showOwnerMenu(accountsState, !!sessionId || !!savedResumeId) ? (
    <AccountAvatarMenu
      cli={selected.id}
      state={accountsState}
      acct={acct}
      disabled={phase.k === 'starting'}
      needsLogin={blockedByAuth}
      onPick={(id) => useStore.getState().setAgentAccount(tabId, leafId, id)}
      onAdd={() => window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: { tab: 'ai' } }))}
    />
  ) : null
  const showStartupModelControls = selected?.available && selected.chatSupported && !entriesShown
  const startupActions = (
    <div className="ac-message-actions">
      {canUseDesktop && selected && <DesktopLink chatKey={leafId} sessionId={null} title={head.title} busy={starting} />}
      <VoiceButton editorRef={emptyTaRef} ptyId={`agent-empty-${leafId}`} inline onText={(t) => { insertVoiceAtSelection(emptyTaRef.current, t, setText) }}
        handoffKey={leafId} context={{ cwd: effectiveCwd }} defer={starting} autoSend={{
          gate: () => refreshingClis || authChecking || startupAtts.busy || ['detecting', 'starting'].includes(phase.k) ? 'busy' : canSubmitStartup(phase.k) && !blockedByAuth ? 'ready' : 'blocked',
          send: () => void handleSend(undefined, undefined, 'desk')
        }} />
      <button
        type="button"
        className="ac-input-send"
        aria-label={tr('chat.view.sendAria')}
        data-tip={phase.k === 'starting' ? tr('chat.view.starting') : tr('chat.send.tip', { hint: tr('chat.send.hint') })}
        onClick={() => void handleSend(undefined, undefined, 'desk')}
        disabled={(!text.trim() && !chips.length && !startupAtts.items.length) || !canSubmitStartup(phase.k) || refreshingClis || authChecking || startupAtts.busy}
      >
        {phase.k === 'starting' ? (
          <span className="ac-dot" aria-hidden="true" />
        ) : (
          <SendIcon size={16} />
        )}
      </button>
    </div>
  )

  /** 助理的起手气泡：把开头填进输入框、光标放到末尾，不直接发（D16A） */
  const startAssistant = (prefix: string): void => {
    setText(prefix)
    requestAnimationFrame(() => { if (emptyTaRef.current?.isConnected) focusComposerEnd(emptyTaRef.current) })
  }

  /** 起步项目空对话的起手句（首启 C 期任务 11；设计稿 4.4）：只给 done、起步项目、空对话、发满 5 条之前；第几次启动换哪两颗见 shared/guideState.ts。
   *  这次启动还没记完（guide 为 null）先不出，免得第二次启动闪一下番茄钟 */
  const starterChipList = !assistantPane && guide ? starterChips({ inStarter: !!starterProject, flowDone: flowDone, empty: !restored.turns.length, g: guide }) : []
  /** fill：按钮上那句原样填进输入框、光标放末尾，**不发**；phone：打开设置 › 手机连接，不填 */
  const starterClick = (c: StarterChip): void => {
    if (c.k === 'phone') return openPhoneSettings()
    setText(tr(c.key))
    requestAnimationFrame(() => { if (emptyTaRef.current?.isConnected) focusComposerEnd(emptyTaRef.current) })
  }

  return (
    <div ref={quotaRootRef} data-leaf-id={leafId} className={`agent-chat-view${assistantPane ? ' is-assistant' : ''}${fileDrag ? ' file-drag' : ''}`} {...viewDrop} onPointerDownCapture={reportQuotaFocus} onKeyDownCapture={reportQuotaFocus}>
      {fileDrag && <div className="ac-drop-hint" aria-hidden="true">{tr('chat.attach.dropHint')}</div>}
      {historyControls}
      {!assistantPane&&!nodeRef&&<TemporaryCommandRows historyKey={histKey} resumeId={savedResumeId??(historyLoadedKey===histKey?restored.resumeId??undefined:undefined)} t={tr}/>}
      {nodeRef && <PlanCard leafId={leafId} ownerRef={{ nodeId: nodeRef.split('|')[1] }} busy={false} docked={viewMode === 'canvas'} slot={planSlot} refreshKey={`${histKey}:${planOpen}:${planTick}`} hasPlanHint={false}
        onDetails={openPlanDetails} confirmStop={confirmPlanStop} />}
      {planOverlay}
      {asstMenu}
      {asstChip}
      {!assistantPane && <RestoredBanner nodeRef={nodeRef} onResume={focusComposer} />}
      {/* 当前这家没配好：顶部通栏一行 + 至多一个行动点（2026-11-06；原来是一块常驻在输入框下面的入口列表）。P2c-1 任务 14：黄色设置卡删掉，
          未安装 / 运行文件缺失 / 只能在终端用 / 列表出错也在这里说；出现 / 消失有高度过渡，收起时还是最后那条一起收（setupBanner.entry） */}
      <MotionDisclosure open={setupBanner.open} id={`ac-setup-${leafId}`} className="ac-setup-reveal">
        {setupBanner.entry && <ChatSetupBanner entry={setupBanner.entry} busy={setupBanner.busy} nudge={setupNudge} onAction={onEntryAction} />}
      </MotionDisclosure>
      <div className="ac-empty" data-personal-entry={showRoleCards || undefined}>
        {/* 有上次的聊天记录就直接摆出来，没有才显示 slogan。
            这一步是「看得见」那一半 —— 另一半（模型记得）靠 pane.resumeId，
            用户发出下一条消息时 start() 会带上它。 */}
        {restored.turns.length > 0 ? (
          <div className="ac-restored">
            <MessageList
              onRestoreDraft={(value) => setText(current => current ? current + '\n' + value : value)}
              // 失败卡片「重试」：handleSend(override) 不带输入框里的芯片，上一次的图片和文件用 extras 带回来
              onRetry={(t, extras) => void handleSend(t, extras, 'desk')}
              view={{ ...EMPTY_VIEW, turns: restored.turns, busy: false }}
              onApprovalDecide={() => undefined}
              leafId={leafId}
              // 还没接着聊的历史也能提炼 / 跳回（提炼是旁路调用，不需要这段对话的会话在跑）
              distill={distillProps}
              jumpRef={jumpToSeqRef}
              plugins={cardPlugins}
              onOpenPlugin={openPluginBadge}
              cwd={cwd}
              assistant={!!assistantPane}
              beforeTurn={beforeTurn}
          tail={dispatchTail}
              agentName={clis?.find((c) => c.id === heldBy(agentRuns, savedResumeCli ?? restored.resumeCli))?.displayName}
              switchName={switchTarget?.displayName}
              onSwitch={switchTarget && !switching && !starting ? (t, extras) => void switchFromFailure(t, extras) : undefined}
            />
            {/* **接不接得回上下文，必须说清楚。**
                记录绑在画布节点上，而模型的记忆绑在 CLI 的会话 id（resumeId）上 ——
                两者会分家：CLI 那边清理了旧会话、你换了个 CLI、或者上次 resume 失败被
                清掉过（见 handleSend 里那段 fallback）。
                那时界面上摆着满屏历史、模型却完全不记得，人看着历史会以为它记得 ——
                比空白更糟，空白至少是诚实的。 */}
            {contextLost ? (
              <div className="ac-restored-hint lost">
                {tr('chat.view.lostA')}<b>{tr('chat.view.lostB')}</b>
                {tr('chat.view.lostC')}
              </div>
            ) : (
              <div className="ac-restored-hint">{tr('chat.view.lastA')}<b>{tr('chat.view.lastB')}</b></div>
            )}
          </div>
        ) : assistantPane ? (
          // 个人助理：一句开场 + 3 个起手气泡（交互稿 v2；无痕时只有一句）。选中的 AI 没登录 / 没配好时，提醒走顶部同一条横幅
          // （P2c-1 任务 14；原来这块整个换成黄色设置卡，未安装 / 运行文件缺失 / 列表出错时空态就只剩那张卡）
          <AssistantEmpty incognito={assistantPane === 'incognito'} onStart={startAssistant} />
        ) : (
          // 团子 + 开场白（每开一个新对话随机一句，深夜另有两句）：见 EmptySlogan.tsx。
          // 起步项目里固定「说吧，我在」，下面摆起手句（首启 C 期任务 11：落地这一屏只许起手句这一个新东西）
          <>
            <EmptySlogan fixed={starterProject ? 'imHere' : undefined} />
            {starterChipList.length > 0 && <StarterChips ariaLabel={tr('chat.starter.aria')} chips={starterChipList.map((c) => ({ label: tr(c.key), icon: STARTER_ICON[c.key], onClick: () => starterClick(c) }))} />}
          </>
        )}

        {/* 发送做成输入框右下角的图标，不再是底下那个独立的文字按钮：
            它就该长在输入框上，视线不用离开正在打字的地方。 */}
        {/* 托盘上沿（2026-11-12）：附件条在输入框**外面**，流内占位（不占位会压住上面的开场白），负下边距把下沿塞进框底下 */}
        {nodeRef && !assistantPane && !isTeamOwned && !schedulePane && historyLoadedKey === histKey && <TurnOutputs key={histKey} outputs={outputsForConversation(restored.turns)} leafId={leafId} historyKey={histKey} />}
        <AgentSwitchBar id={`ac-switch-${leafId}`} busy={!!switching} next={switchNotice(switching ? clis?.find((c) => c.id === switching) : takingOver ? selected ?? undefined : undefined)}
          onCancel={() => { const held = clis?.find((c) => c.id === heldBy(agentRuns, savedResumeCli ?? restored.resumeCli)); if (held) void pickCli(held) }} />
        <div ref={composerRef} className={`ac-composer-stack is-empty${restored.turns.length > 0 ? ' resumed' : ''}`}>
        {/* 承托（2026-11-19 并成一行）：插件徽标与文件附件同在这一条里，在输入框**外面**、压在框底下。
            徽标以前在 .ac-input-wrap 里面（框内最上一行），现在和附件一起挪到框外的承托上——
            「这条消息要带给 AI 的东西」只有一个地方。
            空态的插件：会话还没起，没有会话状态、也没有「正被调用」——缺失 / 停用按清单判，选中的 agent 接不了插件的逐个标红（pluginStates）；
            移除只改 pane（pluginChatCore 的空态分支），起会话时随 agentChat:start 带过去；
            启动中不执行、说一句 chat.plug.starting（终审 I1）。 */}
        <ComposerShelf
          empty
          plugins={<PluginBadgeBar ids={pluginIds} statuses={pluginStates} agentName={selected?.displayName} dock={pluginDock} running={NO_RUNNING} movedOnCanvas={pluginsMovedOnCanvas}
            onOpen={openPluginBadge} onClose={closePluginBadge}
            onRemove={(id, name) => confirmRemovePlugin(name, tr, () => detachPlugin(undefined, id, deps), (t, fail) => { if (aliveRef.current) showEmptyPlugNote(t, fail) }, () => chatStarting(leafId), busyRemoveLineOf(id))}
            onMove={(id) => { void movePluginBadge(id).then((ok) => { if (!ok && aliveRef.current) showEmptyPlugNote(tr('chat.plug.moveFail'), true) }) }}
            onDockBack={dockBackPluginBadge} />}
          files={<AttachmentChips items={startupAtts.items} busy={startupAtts.busy} disabled={starting} onRemove={removeStartupAtt} refLabelOf={startupIr.labelOf} onInsertRef={(id) => { const l = startupIr.labelOf(id); if (l) { insertStartupRefs([l], { focus: true }); emptyTaRef.current?.focus() } }} />}
        />
        <div className={`ac-input-wrap${restored.turns.length > 0 ? ' resumed' : ''}`}>
          <TaskQuickBar leafId={leafId} />
          {/* 落点是整个视图（viewDrop），不是这个框。播报与错误各用自己的类：播报视觉隐藏、读屏读得到；错误可见、role=alert */}
          {startupAtts.err && <div className="ac-attach-err" role="alert">{startupAtts.err}</div>}
          <div className="ac-attach-live" role="status" aria-live="polite">{startupAtts.announce}</div>

          <SlashList {...emptySlash} />
          {chips.length > 0 && (
            <div className="ac-attach-row in-empty">
              {chips.map((c) => (
                <ReferenceHover key={c.id} reference={{id:c.id,kind:"dict",label:c.label,raw:"@"+c.label,payload:c.text,detail:tr('chat.slash.dictPrompt') + ' · ' + (refIds.includes(c.id) ? tr('chat.tb.chipUsed') : tr('chat.tb.chipAlt'))}}><span
                  className={`ac-chip${refIds.includes(c.id) ? '' : ' idle'}`}
                  key={c.id}
                  data-kind="dict"
                >
                  <DictIcon size={12} />
                  <span className="ac-chip-label">{c.label}</span>
                  <button
                    type="button"
                    className="ac-chip-x"
                    aria-label={tr('chat.tb.chipDropAria', { label: c.label })}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      setChips((cur) => dropChip(cur, c.id))
                    }}
                  >
                    <CloseIcon size={10} />
                  </button>
                </span></ReferenceHover>
              ))}
            </div>
          )}
          <ComposerInput
            {...emptySlash.inputProps}
          references={emptySlash.references}
            history={composerHistory(restored.turns)}
            suggestion={composerSuggestion(restored.turns, starting || contextLost)}
            assistScope={leafId + ':' + (restored.resumeId ?? '')}
            ref={emptyTaRef}
            className="ac-input"
            value={text}
            onChange={setText}
            // 聚焦时把「往这儿追加」登记到 store，名词词典点条目就插进这里而不是终端。
            // 在 onFocus 里注册而不是 mount 时：拿到的一定是当前这次渲染的 setText，
            // 也天然表达了「最后聚焦的是我」。
            onFocus={() => {
              emptySlash.syncSelection()
              registerStartupInsertTarget()
            }}
            onKeyDown={(e) => {
              // 候选开着时先归它管 —— 上下键/Tab/Esc 在这一刻的意思跟平时不一样
              if (emptySlash.handleKey(e)) return
              // isComposing 只在**原生事件**上，React 的合成事件没有这个字段 ——
              // 取错了等于没做输入法保护（判据见 sendKey.ts）
              const k = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
                altKey: e.altKey, isComposing: e.isComposing, keyCode: e.keyCode }
              if (!isSendKey(k)) return
              if (shouldPreventDefault(k)) e.preventDefault()
              void handleSend(undefined, undefined, 'desk')
            }}
            onPaste={startupPaste.onPaste}
            copyCwd={effectiveCwd}
            placeholder={assistantPane ? tr('assistant.chat.placeholder') : tr('chat.view.placeholder', { hint: tr('chat.send.hint') })}
            rows={assistantPane ? 1 : 3}
            autoFocus
            disabled={phase.k === 'starting'}
          />
          {/* 首轮参数与消息动作共用输入卡片，CLI 切换仍由 key 隔离目录请求。
              个人助理（D13A）：一行输入 + 语音 + 发送；AI / 模型在头部「⋯」，附件靠拖进来 / 粘贴，不占按钮位 */}
          {assistantPane ? (
            <div className="ac-input-bar">{startupActions}</div>
          ) : (
            <div className={showStartupModelControls ? 'ac-startup-models' : undefined}>
            <div className={showStartupModelControls ? 'ac-startup-controls' : 'ac-input-bar'}>
            {showStartupModelControls ? (
            <StartupModelPicker
              key={personalContext}
              cli={selected}
              cwd={effectiveCwd}
              hideModelSettings={manualRoleChoice && !!roleId && !savedResumeId}
              cloudAllowed={startupCloudAllowed(selected, roleBounds, !!(schedulePane || assistantPane || isTeamOwned))}
              cloudMachine={startupCloudMachine}
              onCloudChange={(machine) => { setStartupCloudMachine(machine); setStartError((cur) => cur === tr('cloud.tip.blocked') ? null : cur) }}
              choice={personalSlot.choice??pageChoice}
              roleModel={role?.model?.[selected.id as HarnessId]}
              roleEffort={role?.effort?.[selected.id as HarnessId]}
              disabled={starting}
              agentLeafId={leafId}
              chips={inlineStartupContext ? <>{acctMenu}{ctxChips}</> : undefined}
              accountId={acctId}
              authRevision={authRevision}
              onAddAccount={() => setSetupFor({ cli: selected, from: 'login', adding: true })}
              lead={viewMode === 'split' ? <ComposerActions picker={emptySlash} text={text} chips={chips} attachments={startupAtts.items} onAttach={() => { if (!starting) startupAtts.pick() }} dict={startupDict} items={desktopItem} compact /> : undefined}
              actions={<>
                {viewMode !== 'split' && <ComposerActions picker={emptySlash} text={text} chips={chips} attachments={startupAtts.items} onAttach={() => { if (!starting) startupAtts.pick() }} dict={startupDict} items={desktopItem} />}
                {selected.id === 'codex' && <StartupSandboxButton
                  value={sandboxParams.sandbox!} disabled={starting} readOnlyRole={readOnlyRole}
                  onChange={v => { void editPaneConfig(() => setSandboxChoice(v)) }} />}
                {selected.id === 'omp' && <StartupSandboxButton variant="approval"
                  value={approvalChoice ?? globalApproval ?? 'yolo'} disabled={starting} readOnlyRole={false}
                  onChange={(v) => { void editPaneConfig(() => setApprovalChoice(v as 'always-ask' | 'write' | 'yolo')) }} />}
              </>}
              onUnavailable={(model) => {
                void editPaneConfig(() => {
                  if (personalContextRef.current !== personalContext || pageChoice?.model !== model) return
                  chooseStartup(selected.id, { model: '', effort: '' }, false)
                })
              }}
              onChange={(choice) => {
                void editPaneConfig(() => {
                  if(personalContextRef.current!==personalContext) return
                  setPageChoice(selected.id,choice)
                  if (selected.auth === 'provider-key') setOmpQuotaFocus({ leafId, cli: selected.id, provider: ompProviderFromSelector(choice.model) })
                })
              }}
            />
            ) : (
            <>{inlineStartupContext && <span className="ac-startup-chips">{acctMenu}{ctxChips}</span>}<ComposerActions picker={emptySlash} text={text} chips={chips} attachments={startupAtts.items} onAttach={() => { if (!starting) startupAtts.pick() }} dict={startupDict} items={desktopItem} compact={viewMode === 'split'} />{!(manualRoleChoice && roleId) && <span className="ac-model-unavailable">{tr('chat.view.needSetupModel')}</span>}</>
            )}
            {startupActions}
            </div></div>
          )}

        </div>
        </div>
        {pendingSend && <div className="ac-pending-send" role="status">{tr('chat.view.sendWhenReady')}</div>}
        {/* The context strip has one owner, even while a split header slot is mounting. */}
        {!assistantPane && (inlineStartupContext
          ? <PluginNoteLine note={emptyPlugNote} onDismiss={clearEmptyPlugNote} />
          : <div className="ac-ctxbar">
          {acctMenu}
          {/* 显示的是**真正跑在哪** —— 有 worktree 时它是那棵树，不是项目根。 */}
          <span className={`ac-ctxbar-item ac-ctxbar-cwd${worktree ? ' has-wt' : ''}`} data-tip={effectiveCwd}>
            <SemanticIcon kind={worktree ? 'worktree' : 'folder'} size={16} />
            <span className="ac-ctxbar-name">
              {/* 起步项目写项目名（「起步项目」/ Starter project），完整路径仍在悬停（data-tip）里。只是文字，不是按钮：建项目只走双击 */}
              {starterProject && !worktree ? starterProject.name : baseName(effectiveCwd)}
            </span>
          </span>
          {ctxChips}
          <PluginNoteLine note={emptyPlugNote} onDismiss={clearEmptyPlugNote} />
        </div>)}
        {savedResumeId && !restored.turns.length && (
          <div className="ac-resume-hint">{tr('chat.view.resumeHint')}</div>
        )}
        {/* 分流与 `from: 'install'` 的置起点同对话态那处（EngineSetupPanel）。黄色设置卡（StartupSetupCard）P2c-1 任务 14 已删，
            它管的几种情况由顶部横幅 ChatSetupBanner（bannerEntryOf）接住 */}
        {setupFor && <EngineSetupPanel key={setupFor.cli.id} cli={setupFor.cli} accountId={acctId} adding={setupFor.adding}
          from={setupFor.from} autoStart={setupFor.from==='install'} onCancel={closeStartupSetup}
          onDone={selector=>completeSetup(setupFor.cli.id,selector)}/>}
        {cliMenuAt && (
          <CanvasContextMenu
            {...cliMenuAt}
            role="menu"
            ariaLabel={tr('chat.view.swapCli')}
            items={cliMenuItems}
            onClose={() => setCliMenuAt(null)}
          />
        )}
        {moreMenu}
        {branchMenuAt && (
          <CanvasContextMenu
            {...branchMenuAt}
            items={branchMenuItems}
            onClose={() => setBranchMenuAt(null)}
          />
        )}
        {phase.k === 'failed' && <div className="ac-error chat-card is-compact" data-tone="danger" role="alert"><ChatStatusIcon fatal /><span>{phase.error}</span></div>}
      </div>
    </div>
  )
}
