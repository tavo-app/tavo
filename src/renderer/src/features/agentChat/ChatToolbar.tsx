import { imageRefsOf, refChips, type ImageRefMap } from './imageRefs.ts'
import {ComposerFrame,ComposerBar} from './ComposerChrome'
import { composerSource, rebasedComposerRefs, type PreservedComposer } from './preservedComposer.ts'
import { ConversationModelPicker } from './ConversationModelPicker'
import { AddAccountRow } from './AddAccountRow'
import { TaskQuickBar } from '../teamspace/tasks/TaskQuickBar.tsx'
import { RunWherePicker } from './RunWherePicker'
import { useMentionChats } from '../assistant/useMentionChats'
import { appendMentions, drainMentions, onMentionInbox } from '../assistant/mentionInbox'
import { useSendCards } from '../assistant/useSendCards'
import { resolveMentions, splitUserText, toMentionRef } from '../../../../shared/assistantMention.ts'
import { OmpModelMenu } from './OmpModelMenu'
import { composerHistoryEntries, composerSuggestion, recallSnapshot, type RecallSnapshot } from './composerAssist'
import { messageSources } from './chipClipboard.ts'
import { useComposerPaste } from './useComposerPaste'
import { mergeRestoredText, shouldClearForRetry, type ComposerCopy } from './unsentRestore'
import {useRecoveryState} from '../../runtime/useRecoveryState'
import { insertVoiceAtSelection } from '../voice/voiceTarget'
import { queueRowPhoneTag, queueRowText, type QueueRow, type SendDraft, type SendMeta } from './useMainQueue'
import { ComposerInput, focusComposerEnd, type ComposerInputElement } from './ComposerInput'
import { registerInputFocus } from '../../store/inputFocusTargets.ts'
import { appendDraftText, registerDraftTarget } from '../../store/draftTargets.ts'
import { ComposerChipRow } from './ComposerChipRow'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { AgentSwitchChip } from './AgentSwitch'
import { ChatStatusIcon } from './ChatStatusIcon'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { useContext, useEffect, useRef, useState, useMemo, type ReactNode } from 'react'
import { PaneHiddenContext } from '../workspace/paneVisibility'
import { useComposerClearance } from './composerClearance'
import { registerChatInUse } from './chatInUse'
import { ComposerActions } from './ComposerActions'
import { useComposerDict } from './useComposerDict'
import { useSlashPicker, SlashList, type PickerOptions } from './SlashPicker'
import { type CliCapabilities, type CliInfo, type QueueViewWire } from '../../../../shared/agentChat.ts'
import type { ChatView } from './reduce.ts'
import { chipModelInputs } from './toolbarModel.ts'
import { useT } from '../../i18n.ts'
import type { DockState } from '../../layout'
import { PluginBadgeBar, PluginNoteLine, confirmRemovePlugin, usePluginNote } from './PluginBadgeBar'
import { pluginStatesForCli } from './pluginStatesForCli.ts'
import { statsSegments } from './chatStats.ts'
import { ChatStatsBadge } from './ChatStatsBadge'
import { VoiceButton } from '../voice/VoiceButton'
import { DesktopLink, useDesktopItem } from '../desktop/DesktopEntry'
import { stopVoiceOnSend } from '../voice/voiceControl'
import { useStore } from '../../store'
import { CloseIcon, CompressIcon, ImageIcon, SendIcon, StopIcon } from '../../ui/Icons'
import { autoDismisses, NOTICE_AUTO_MS } from './noticeDismiss.ts'
import { BranchBadge } from './BranchBadge'
import { useAttachments, type AttachmentItem } from './useAttachments'
import { useImageRefs } from './useImageRefs'
import { hoistCommand } from './imageRefs.ts'
import { bubbleReferences, usedSentRefs } from './sentRefs.ts'
import { imageRefNames } from '../../../../shared/refTokens.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { AttachmentChips } from './AttachmentChips'
import { ComposerShelf } from './ComposerShelf'
import { insertRefs } from './pasteText'
import { commitComposerInsert } from './composerCaret'
import { toSentFile, composeAttachmentPayload } from '../../../../shared/attachments.ts'
import { isSendKey, shouldPreventDefault } from './sendKey'
import { addChip, dropChip, expandChips, type DictChip } from './chips.ts'
import { parseTeamCommand, teamCommandMessage } from '../../../../shared/teamCommand.ts'

/** 一条飘在对话上方的提示。规矩见 `noticeDismiss.ts`：
 *  · 永远有关闭按钮（× 手动关）
 *  · **警告**（fatal=false）：挂载后 5s 自动关；hover 时暂停、移开重新计时
 *  · **红色报错**（fatal=true）：不自动关，只能手动关
 *
 *  自动关这件事有意做在**这个组件里**、按 `fatal` 分支，而不是在数据层给每条
 *  notice 塞一个「过期时间」—— hover 暂停必须贴着 DOM 事件，塞进数据反而绕。 */
function Notice({
  fatal,
  onClose,
  action,
  children
}: {
  fatal: boolean
  onClose: () => void
  action?: ReactNode
  children: ReactNode
}): JSX.Element {
  const tr = useT()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = (): void => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }
  const arm = (): void => {
    clear()
    if (autoDismisses(fatal)) timer.current = setTimeout(onClose, NOTICE_AUTO_MS)
  }
  // 挂载即起计时；fatal 变化或卸载时清掉。onClose 每帧新建不该重排定时器，故不入依赖。
  useEffect(() => {
    arm()
    return clear
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fatal])
  return (
    // 对话卡片材质的紧凑卡（chatCard.css）：警告 = 注意黄、致命 = 失败红，只染发丝线与图标
    <div
      className={`ac-notice${fatal ? ' ac-notice-fatal' : ' ac-notice-warn'} chat-card is-compact`}
      data-tone={fatal ? 'danger' : 'caution'}
      onMouseEnter={clear}
      onMouseLeave={arm}
      role={fatal ? 'alert' : 'status'}
    >
      <ChatStatusIcon fatal={fatal} />
      <span className="ac-notice-text">{children}</span>
      {action}
      <button
        type="button"
        className="ac-notice-close chat-card-btn is-ghost is-sm is-icon"
        aria-label={tr('chat.tb.close')}
        title={tr('chat.tb.close')}
        onClick={onClose}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  )
}

/** ↑ 召回停住多久才把附件放回来：连着翻历史时不来回拷文件 */
const RECALL_SETTLE_MS = 200

export function ChatToolbar({
  preservedComposer,
  teamBotOnly,
  cli,
  agentLeafId,
  agentNodeId,
  recoveryKey,
  caps,
  approvalHook,
  view,
  pausedCard,
  cwd,
  sessionId,
  boundPluginIds,
  pluginAgent,
  onAttachPlugin,
  onOpenPluginPanel,
  pluginDock,
  runningPlugins,
  onPluginOpen,
  onPluginClose,
  onPluginDetach,
  pluginBusyRemoveLine,
  pluginsMovedOnCanvas,
  onPluginMove,
  onPluginDockBack,
  onSend,
  queue, onRemoveQueued, onSteerQueued, onRetryQueue, onForceSend, onStop, registerDraftRestore,
  onSetParams,
  onRefreshModels,
  onAddAccount,
  onLogin,
  sendError,
  onDismissSendError,
  recoveredDraft,
  onRecoveredDraftConsumed,
  attachKey,
  registerAttachTake,
  registerAttachTakePaths,
  onSentAttachments,
  worktree,
  effectiveCwd,
  branchOverlap,
  onOpenBranchMenu,
  agentSwitch,
  taskRoles,
  desktop,
  assistant
}: {
  /** 个人助理的对话（v2，D13A）：输入框只留语音 + 停止 / 发送，没有模型 / 强度、@ / 斜杠 / 词典 / 附件按钮，也没有底栏——
   *  AI 与模型在助理面板头部「⋯」（菜单由 AgentChatView 摆），附件靠拖进来 / 粘贴 */
  assistant?: boolean
  /** @ 里能交一件事给谁（useDispatch.ts）。没有 = 这段对话不出 */
  taskRoles?: PickerOptions['taskRoles']
  /** 中途换 agent：底栏那家的菜单。hold = 选好了下一家、但这一轮还没说完，发送先按住（字留在框里）。没有 = 这段对话不开放换 */
  agentSwitch?: { items: CanvasMenuItem[]; onOpen: () => void; onClose: () => void; going: boolean; hold: string | null }
  /** 这段对话能不能操作电脑（自己的普通对话才行；开关与哪家 CLI 由按钮自己看） */
  /** 能操作电脑的对话：它的标题（屏幕顶上的小条要写是哪段） */
  desktop?: string
  recoveryKey: string
  cli: Pick<CliInfo, 'id' | 'displayName' | 'bundled' | 'auth' | 'available' | 'acp'>
  /** 插件那几句话说的是哪家（pluginAgentOf）：平时就是 cli；会话还活着、钉着的那家已经不在名单里时 cli 落到别家，这里仍是在跑的那家 */
  pluginAgent: Pick<CliInfo, 'id' | 'displayName'>
  agentLeafId?: string
  agentNodeId?: string
  caps: CliCapabilities
  /** 这个 CLI 的逐次审批用哪种机制（原样来自 CliInfo.approvalHook）。**决定了工具栏
   *  那个「审批保护」chip 与「卸载」按钮出不出现**——它们读写的是
   *  <cwd>/.claude/settings.json 里 Claude 的 PreToolUse hook，对不走这套机制的 CLI
   *  显示它就是错的信息（2026-08-17 全分支最终评审 I2：在 Codex 节点上 chip 会显示
   *  「已开启」，而 Codex 根本没有逐次审批、权限由沙箱决定，工具栏另一侧同时还在显示
   *  沙箱级别，两条信息互相矛盾；那个「卸载」点下去删的还是 Claude 的 hook）。 */
  approvalHook?: CliInfo['approvalHook']
  view: ChatView
  /** 有待回应的征询卡且这一轮已停下：输入框上方显示「对话已暂停」条（判据 cardPauseView.pausedCardOf） */
  pausedCard?: { title: string } | null
  /** 装/查/卸审批 hook 都是按项目走的,不是按会话——同一个项目下别的 agent 节点/
   *  别的会话装过的痕迹,这里也要如实显示（见 shared/agentChat.ts 的 AgentApprovalHookStatus
   *  注释：状态按 cwd 查,不是全局唯一一份）。 */
  cwd: string
  /** 只用来给 VoiceButton 占位。它只在 onText 缺失时才会把定稿写去
   *  window.api.pty.write(ptyId, ...)——这里始终提供了 onText,那条兜底路径永远不会被真正
   *  调用。传会话 id 只是给它一个稳定、每个会话独立的占位值,不是真的 pty id。 */
  sessionId: string
  /** 这条对话已接着的插件（P2 可以多个；pane 上的整份列表，AgentChatView 传）：@ 里据此区分「已接 / 可接」 */
  boundPluginIds: readonly string[]
  /** @ 里选中一个没接的插件：就地接进这条对话（成功后 pane 的列表由调用方按主进程回包整份写） */
  onAttachPlugin?: (pluginId: string) => Promise<{ ok: boolean; reason?: string }>
  /** @ 里选中一个已接着的插件：打开 / 切到它的面板（统一入口 openPluginForChat，用户主动） */
  onOpenPluginPanel?: (pluginId: string) => void
  // ── 输入框上沿的插件徽标条（P2，PluginBadgeBar）。AgentChatView 给；名字 / 菜单 / 坏插件判断都在徽标条里 ──
  /** pane.dock：页签关着 / 移到画布 */
  pluginDock: DockState | undefined
  /** 正被调用的插件（状态点 tone=run）；同一内容同一个 Set 引用 */
  runningPlugins: ReadonlySet<string>
  /** 点徽标 / 菜单「打开面板」 */
  onPluginOpen: (pluginId: string) => void
  /** 菜单「关闭面板」（插件仍接着） */
  onPluginClose: (pluginId: string) => void
  /** 菜单「从对话移除」确认之后：走 pluginChatActions 的 detachPlugin，回「移除成功没有」 */
  onPluginDetach: (pluginId: string) => Promise<boolean>
  /** 「从对话移除」确认框里，面板还在忙时多加的那一句（panelBusyConfirm.busyRemoveLine；不忙给空串） */
  pluginBusyRemoveLine?: (pluginId: string) => string
  /** 画布上确实存在、属于这条对话的移出节点（useMovedOnCanvas；徽标 ↗ / 菜单「收回到侧面板」） */
  pluginsMovedOnCanvas: ReadonlySet<string>
  /** 菜单「移到画布」（pluginPanelEntry.movePluginToCanvas）：回「开出来没有」，没开出来说一句人话 */
  onPluginMove: (pluginId: string) => Promise<boolean>
  /** 菜单「收回到侧面板」 */
  onPluginDockBack: (pluginId: string) => void
  /** 返回「这条真的送出去了吗」。false = 没送成，工具栏会把文字放回输入框（评审 I4）。
   *  返回 void 也允许（比如将来某个调用方不关心结果），那时按"不知道"处理、不回填。 */
  /** 第一个参数是**真正发给 CLI 的内容**（图片路径拼在文字前面）。
   *  第二个是给界面用的：纯文字 + 缩略图，让对话流显示图本身而不是一串路径。 */
  /** 待发送队列：主进程共用队列的镜像（电脑和手机排的都在里面，P1b）。下面几个回调都只是把动作交给主进程，结果经 queue.status 推回来 */
  queue: QueueViewWire
  /** 取消排队。**这里不放回输入框**：放回由 queue.returned 统一做（registerDraftRestore 登记的那个），免得放两遍 */
  onRemoveQueued: (id: number) => void
  onSteerQueued: (id: number) => void
  /** 暂停后「继续」 */
  onRetryQueue: () => void
  /** 待答卡挡着时「仍然发送」：放行一条 */
  onForceSend: () => void
  onStop: () => void
  /** 把「草稿放回输入框」（取消排队那条的放法）登记给 AgentChatView，queue.returned 到了它来调；卸载时传 null */
  registerDraftRestore?: (fn: ((d: SendDraft) => void) | null) => void
  onSend: (
    text: string,
    meta?: SendMeta,
    mode?: 'queue' | 'redirect',
    draft?: SendDraft
  ) => Promise<boolean> | void
  onSetParams: (patch: { model?: string; effort?: string }, userSelected?: boolean) => void
  onRefreshModels?: () => void
  /** 模型弹层里「登录 X，用自己的模型」那一行（AddAccountRow 自己判给不给） */
  onAddAccount?: () => void
  /** 「新对话」：结束当前这段，给这个窗口挂一段新的。旧记录不删。 */
  // ⚠️ **这里曾经有 `roleId` / `onPickRole`，别再加回来。**
  // 角色契约走系统提示，`roleContract` 只在 `agentChat:start` 读一次 ——
  // 会话跑起来之后改它一点效果都没有。摆在对话态工具栏上等于给了一个
  // 改了也不生效的开关（当时只好用「确认 + 结束会话重开」兜着，
  // 那是在为放错位置的入口打补丁）。
  // 入口现在在**空态的上下文条**上，和「选哪个 CLI」并排 ——
  // 那两件事是同一类：都在 spawn 那一刻生效、之后改不了。
  /** 上一次发送失败的原因（会话已关闭/消息为空/被拒收等)——AgentChatView
   *  持有 sessionId、由它 await window.api.agentChat.enqueue() 的结果（或放行时的 queue.unreleased）,这里只负责显示。 */
  /** 上一次发送/起会话的即时错误。fatal 决定红条还是警告条（后者 5s 自动关）。 */
  sendError?: { text: string; fatal: boolean } | null
  /** 手动关掉 sendError。**必须给** —— 「关不掉」那个 bug 就是当时没有它。 */
  onDismissSendError?: () => void
  /** `onlyIfEmpty`：引擎拒收时的自动填回（消息兜底）——输入框里已经有用户新打的字 / 挂件就不动它，只留对话里那个按钮 */
  /** 带 `retried` 的是另一件事：失败卡点了「重试」，框里要是还原样是放回去的那一份就清掉（`unsentRestore.shouldClearForRetry`） */
  recoveredDraft?: {text: string; id: number; items?: AttachmentItem[]; onlyIfEmpty?: true; retried?: Parameters<typeof shouldClearForRetry>[2]}
  onRecoveredDraftConsumed?: () => void
  /** 暂存 key：画布节点 id（分屏模式没有画布节点时退回 leafId）。附件的暂存副本按它分目录、按它放行 --add-dir */
  attachKey: string
  /** 整个视图是落点：把自己的 take 登记给 AgentChatView（卸载时传 null） */
  registerAttachTake?: (fn: ((files: File[]) => void) | null) => void
  registerAttachTakePaths?: (fn: ((paths: string[]) => void) | null) => void
  /** 刚发出去的那批附件：AgentChatView 记「路径 → 条目」，未投递恢复时按路径认回芯片 */
  onSentAttachments?: (items: AttachmentItem[]) => void
  /** 点了 notice 上那颗「去登录」。不传就不显示那颗按钮（空态那侧另有入口） */
  onLogin?: () => void
  // ── 分支徽标 ────────────────────────────────────────────────────
  // 上面那条「角色入口别再加回来」的禁令**不适用于它**，两者的性质相反：
  // 角色契约只在 spawn 时读一次，摆在对话态是个改了也不生效的开关；
  // 分支是**这一刻的事实**，会话跑着的时候读它永远是对的，而且那正是最该看见
  // 「我在哪条分支上」的时候。四个字段一起给或一起不给（没 worktree 就不给）。
  /** 这次会话落在哪棵 worktree。没有就不渲染徽标 */
  worktree?: { relPath: string; branch: string }
  /** 真正跑在哪（项目根 + relPath） */
  effectiveCwd?: string
  /** 协同板上有没有别的分支在改同一个文件 */
  branchOverlap?: boolean
  onOpenBranchMenu?: (e: React.MouseEvent) => void
  /** 「/协作」只在 Bot 对话里用：这里打了只说一句在哪用，不发 */
  teamBotOnly?: boolean
  preservedComposer?: PreservedComposer
}): JSX.Element {
  const tr = useT()
  const [focusBusy, setFocusBusy] = useState(false)
  // 插件相关的一行人话（没接上 / 已移除 / 这一轮还没结束）：显示在底栏、不挂在专线条或徽标条里——没有专线插件、或移除了最后一个插件时也看得见；
  // 成功类几秒后自己收（悬停暂停），失败类不自动收（PluginNoteLine，照 noticeDismiss.ts 的规矩）
  const [focusNote, showFocusNote, clearFocusNote] = usePluginNote()
  const desktopItem = useDesktopItem(!!desktop && !assistant, recoveryKey, cli.id, sessionId)
  const [localText, setLocalText] = useRecoveryState('followup:text:'+recoveryKey, '')
  const text = preservedComposer?.text ?? localText
  const setText = preservedComposer?.setText ?? setLocalText
  /** 我们最近一次放回输入框的那一份（「重试」时拿来比：原样没动就清掉）。和输入框正文一样进恢复状态，面板卸了再挂还认得 */
  const [filled, setFilled] = useRecoveryState<ComposerCopy | undefined>('followup:filled:'+recoveryKey, undefined)
  useEffect(() => {
    if (!recoveredDraft) return
    if (recoveredDraft.retried) {
      // 清的只是输入框：`clear` 不删文件，重发那条引用的暂存副本还在
      if (shouldClearForRetry({ text, chips: chips.length, paths: atts.items.map(a => a.path) }, filled, recoveredDraft.retried)) { setText(''); atts.clear(); setFilled(undefined) }
    } else if (!(recoveredDraft.onlyIfEmpty && (text.trim() || chips.length || atts.items.length))) {
      setText(current => mergeRestoredText(current, recoveredDraft.text))
      // keepSent：这批文件可能已经被后来的一次发送投递了（未投递卡片的按钮一直在），不能因为放回芯片就撤销「已发出」——否则 × / 关节点会删掉已投递消息引用的副本
      atts.restore(recoveredDraft.items ?? [], { keepSent: true })
      setFilled({ text: recoveredDraft.text, paths: (recoveredDraft.items ?? []).map(a => a.path) })
    }
    onRecoveredDraftConsumed?.()
  }, [recoveredDraft])
  /** 挂在输入框上的创作参考提示词。输入框里只显示名字，submit 时才展开成全文（见 chips.ts） */
  const [localChips, setLocalChips] = useRecoveryState<DictChip[]>('followup:chips:'+recoveryKey, [])
  const chips = preservedComposer?.chips ?? localChips
  const setChips = preservedComposer?.setChips ?? setLocalChips
  // 按 leaf 登记「往这个对话态输入框挂 chip」（recoveryKey 就是 leafId，见 AgentChatView）。
  // 插件 ui/message 按 Frame 找到本节点后查它；卸载只删仍是自己的那个。
  useEffect(() => {
    const fn = (c: DictChip): void => setChips((cur) => addChip(cur, c))
    useStore.getState().registerChipTarget(recoveryKey, fn)
    return () => useStore.getState().unregisterChipTarget(recoveryKey, fn)
  }, [recoveryKey, setChips])
  /** 正文里**这一刻**引用到了哪些 chip（同空态那份的理由，见 AgentChatView）。 */
  const refIds = useMemo(() => expandChips(text, chips, false).usedIds, [text, chips])
  // Host launch configuration and both pickers (phone and desktop) use the same projection.
  // 模型芯片的输入与 AgentChatView 往 chatLive 发布对话行模型名的是同一份（chipModelInputs），别在这里再抄一份。
  const { modelSel, model } = chipModelInputs(view, caps, approvalHook)
  const effortSel = view.paramsPick?.effort ?? ''
  const effectiveModel = modelSel || view.model || undefined
  const changeModel = (value: string): void => onSetParams({ model: value, effort: '' }, true)
  // Only a current catalog can disprove a selected tier. Don't clear on initial load or probe failure.
  const confirmedLevels = caps.modelCatalog?.status === 'ready' && caps.modelCatalog.source === 'probe'
    ? model.models.find(m => m.id === effectiveModel)?.effortLevels : undefined
  useEffect(() => {
    if (effortSel && confirmedLevels && !confirmedLevels.some(level => level.id === effortSel)) {
      onSetParams({ effort: '' })
    }
  }, [confirmedLevels, effortSel, onSetParams])
  // 拖入 / 粘贴 / 回形针选择 / 带入画布快照——**任何文件都收**（不再只收图片）。
  // 路径判断、暂存副本、凭证拒收全在主进程（attachments:stage）；缩略图不能用 blob URL
  // （file:// 页面下 origin 是 null，<img> 会静默失败），规矩见 useAttachments.ts 文件头。
  // 终端输入框 P0 仍用旧的 usePastedImages（term=P1 才切过来）。
  // 图片进输入框：光标处自动插 `@图片N`（imageRefs.ts）。onAdded 经 ref 转一道——useImageRefs 要读 atts.items，atts 又要它的回调
  const imgAddedRef = useRef<(added: AttachmentItem[]) => void>(() => undefined)
  const localAtts = useAttachments({ attachKey, cwd: effectiveCwd ?? cwd, recoveryKey: recoveryKey + ':followup', onAdded: (added) => imgAddedRef.current(added) })
  const atts = composerSource(preservedComposer?.attachments, localAtts)
  const insertImageRefs = (labels: string[], opts: { focus: boolean } = { focus: false }): void => {
    const el = taRef.current
    const at = insertRefs(el?.value ?? '', el?.selectionStart ?? Infinity, el?.selectionEnd ?? Infinity, labels.map((l) => `@${l}`))
    // 文字和序号表同一批更新（输入框是受控的）；光标放到最后一个引用之后（见 composerCaret.ts）
    commitComposerInsert(el, setText, at.text, at.caret, opts)
  }
  const localIr = useImageRefs({ recoveryKey: recoveryKey + ':followup', items: localAtts.items, insertRefs: insertImageRefs, text: () => taRef.current?.value ?? text })
  const ir = composerSource(preservedComposer?.imageRefs, localIr)
  imgAddedRef.current = localIr.onAdded
  /** 删一张图：正文里它的 `@图片N` 一起删（不然正文指着一张不存在的图） */
  const removeAtt = (id: string): void => { setText((cur: string) => ir.stripFrom(cur, id)); atts.remove(id) }
  // 整个视图是落点：把自己的 take 登记给 AgentChatView。用 ref 拿最新的 atts，登记的函数是稳定的
  const attsRef = useRef(atts)
  attsRef.current = atts
  // 「在用」上报（档位 P3 会话预算）：对话看得见（画布视口内 / 分屏当前标签）或输入框里有草稿（文字 / 芯片 / 附件）时，
  // 主进程超出会话上限也不收这个会话的进程。判断函数读 ref，登记只跟着 sessionId 变
  const paneHidden = useContext(PaneHiddenContext)
  // 输入区改尺寸时报「输入区顶 → pane 底」给附属槽：最大化的工作栏面板停在它上方（composerClearance.ts，Ruling 12）
  const composerRef = useComposerClearance()
  const inUseRef = useRef(false)
  inUseRef.current = !paneHidden || text.trim().length > 0 || chips.length > 0 || atts.items.length > 0
  useEffect(() => registerChatInUse(sessionId, () => inUseRef.current), [sessionId])
  useEffect(() => {
    registerAttachTake?.((files) => void attsRef.current.take(files, 'drop'))
    registerAttachTakePaths?.((paths) => void attsRef.current.takePaths(paths, 'drop'))
    return () => { registerAttachTake?.(null); registerAttachTakePaths?.(null) }
  }, [registerAttachTake, registerAttachTakePaths])
  /** 分屏模式：更多按钮采用紧凑尺寸、摆在模型左侧 */
  const splitMode = useStore((s) => s.viewMode === 'split')
  const lastSnapshot = useStore((s) => s.lastSnapshot)
  const setLastSnapshot = useStore((s) => s.setLastSnapshot)
  /** 这个对话框属于哪个项目。**快照浮层必须按项目过滤** ——
   *  lastSnapshot 是全局单例（AI 在任何一个项目里拍一张，它就有值），
   *  不过滤的话你在 A 项目的对话框里会看到 B 项目刚拍的快照挂着不走。
   *  终端那侧（TerminalInput.tsx:202）一直是过滤的，这里漏了。 */
  const myProjectId = useStore((s) => s.projects.find((p) => p.path === cwd)?.id ?? null)
  const snapHere = lastSnapshot && myProjectId && lastSnapshot.projectId === myProjectId
  /** noticeId → 关闭那一刻它的 count（见下面 visibleNotices 的注释） */
  const [dismissed, setDismissed] = useState<Record<string, number>>({})
  // 中途换了 agent：新会话的提示从头数，别被上一家关掉过的同名提示压住
  useEffect(() => { setDismissed({}) }, [sessionId])
  const taRef = useRef<ComposerInputElement>(null)
  useEffect(() => {
    const original = preservedComposer?.editorRef
    const editor = taRef.current
    if (!original) return
    original.current = editor
    return () => { if (original.current === editor) original.current = null }
  }, [preservedComposer?.editorRef])

  // 按 leaf 登记「聚焦这个对话态输入框」（同 chipTargets 的键与交接规矩）—— ui/message 注入成功后用
  useEffect(() => registerInputFocus(recoveryKey, () => focusComposerEnd(taRef.current)), [recoveryKey])
  // 同键登记「往这个对话态输入框追加纯文字」（团队任务交给 agent / 导入批注；只填不发，正在回复时照样追加）
  const busyRef = useRef(view.busy)
  busyRef.current = view.busy
  useEffect(() => registerDraftTarget(recoveryKey, { append: (add) => setText((cur) => appendDraftText(cur, add)), busy: () => busyRef.current }), [recoveryKey, setText])
  const requestConfirm = useStore((s) => s.requestConfirm)
  const aliveRef = useRef(true)
  useEffect(() => () => {
    aliveRef.current = false
  }, [])

  // 审批保护的开关、状态与卸载入口 2026-08-17 全部搬到了右上角设置面板。
  // 工具栏这里原来有一个「审批保护 已开启/未开启」chip 加一个「卸载」按钮 ——
  // 它们占着每天都要看的那一行，说的却是一件装完就基本不动的事。
  // 内核那侧一个字没动（隔离标记 / 写前备份 / 一键卸载都还在），只是入口换了地方。

  const confirmCompact = (): void => {
    void stopVoiceOnSend()
    requestConfirm({
      message: tr('chat.tb.compactConfirm'),
      confirmLabel: tr('chat.tb.compactBtn'),
      onConfirm: () => onSend('/compact')
    })
  }

  // 斜杠候选：状态与键盘逻辑都在 useSlashPicker 里（跟空态那个输入框共用一套，
  // 免得「哪些命令能用」有两个说法 —— 那件事是靠实测维护的）
  // 已接插件以 pane 上的整份列表为准（AgentChatView 传进来；主进程回包 / 状态事件按 rev 写回，不再自己记「刚接上」）
  const mention = useMentionChats(!!assistant)
  const sendCardWaiting = useSendCards(!!assistant).some((c) => c.state === 'awaiting')
  // 右键「在助理里提到」放进来的 @标签：输入框挂载时 / 收到通知时取走，接到现有文字后面（助理面板关着时输入框没挂载，所以是先放着、挂载后取）
  useEffect(() => {
    if (!assistant) return
    const take = (): void => {
      const labels = drainMentions()
      if (!labels.length) return
      setText((cur: string) => appendMentions(cur, labels))
      requestAnimationFrame(() => taRef.current?.focus())
    }
    take()
    return onMentionInbox(take)
  }, [assistant]) // eslint-disable-line react-hooks/exhaustive-deps
  /** 对方在这个会话里报的命令名：带空格 / 带斜杠的（`model list`、`git/commit`）光看正文认不出来，拼消息、换位置、预览都拿它对 */
  const commandNames = useMemo(() => caps.nativeSlash?.map((c) => c.name) ?? [], [caps.nativeSlash])
  const slash = useSlashPicker(
    text,
    setText,
    undefined,
    effectiveCwd ?? cwd,
    // 浮层贴着输入框弹（它渲染在 body 上，需要一个锚点）
    taRef,
    // 预加载的 chip 也进 `@` 候选，且排在文件前面
    chips,
    { cli: cli.id, agentName: pluginAgent.displayName, boundPluginIds, assistantMention: mention, taskRoles,
      // @ 里的插件：选中没接的 = 接进这条对话（纯面板的应用也走接入）；选中已接着的 = 打开 / 切到它的面板。这家 agent 接不了插件就灰着并写原因；忙也能接
      pluginCtx: { mode: 'running', cli: pluginAgent.id, boundPluginIds },
      attachPlugin: async (pluginId) => {
        const r = await onAttachPlugin?.(pluginId)
        if (r && !r.ok) showFocusNote(tr('chat.tb.attachFail'), true)
      },
      openPlugin: onOpenPluginPanel,
      nativeSlash: caps.nativeSlash, model: model.showModel, effort: model.effortLevels.length > 0,
      compact: model.showCompact ? confirmCompact : undefined,
      onAddChip: c => setChips(cur => addChip(cur, c)), imageRefs: ir.refs,
      pickedKey: 'followup:' + recoveryKey, picked: preservedComposer?.picked }
  )

  // 徽标条的插件状态：新 agent 的会话接不了插件，主进程第一份状态到之前也照实画（内置三家回的就是 view.plugins 那个引用）
  const pluginStates = useMemo(() => pluginStatesForCli(pluginAgent.id, boundPluginIds, view.plugins), [pluginAgent.id, boundPluginIds, view.plugins])
  const composerPaste = useComposerPaste({ editor: () => taRef.current, setText, chips, setChips, attachments: atts, imageRefs: ir, picked: slash.picked, cwd: effectiveCwd ?? cwd, onPlaced: slash.dismissAt })
  // ↑ 召回：那条消息带的图片 / 文件 / 长文本也放回来（2026-11-24；以前只回文字，@图片1 没有图，再贴新图就指到新图上）。
  // 连着按 ↑ 时等停住了再放，换一条先把上一条放回来的收走；已经发出去的不动
  const historyEntries = useMemo(() => composerHistoryEntries(view.turns), [view.turns])
  const historyTexts = useMemo(() => historyEntries.map((e) => e.text), [historyEntries])
  const recalled = useRef<{ timer: number; pending: (() => Promise<boolean>) | null; /** 正在放（图还在搬）：这时按回车要等它 */ settling: Promise<boolean> | null; cancel: (() => void) | null; ids: string[]; chipIds: string[]; snap: RecallSnapshot<(typeof historyEntries)[number]['turn']> | null }>({ timer: 0, pending: null, settling: null, cancel: null, ids: [], chipIds: [], snap: null })
  useEffect(() => () => window.clearTimeout(recalled.current.timer), [])
  /** 换了一条 / 回到草稿：还没放的不放了，在搬的取消，放回来的收走 */
  const dropRecalled = (): void => {
    const r = recalled.current
    window.clearTimeout(r.timer)
    r.cancel?.()
    for (const id of r.ids) attsRef.current.remove(id)
    if (r.chipIds.length) { const gone = new Set(r.chipIds); setChips((cur) => cur.filter((c) => !gone.has(c.id))) }
    recalled.current = { ...r, timer: 0, pending: null, settling: null, cancel: null, ids: [], chipIds: [] }
  }
  const onRecall = (index: number | null, recalledText: string, items: readonly string[]): void => {
    dropRecalled()
    slash.dismissEnd(recalledText)
    if (index === null) { recalled.current.snap = null; return }
    // 下标按「开始翻的那一刻」的快照认，不按实时列表：中途来了新消息，同一个下标就是另一条了
    const snap = recalled.current.snap = recallSnapshot(recalled.current.snap, items, historyEntries)
    const entry = snap.entries[index]
    if (!entry) return
    const { turn } = entry
    const sources = messageSources(entry.text, bubbleReferences(splitUserText(turn.text).refs, turn.images, turn.refs), turn.images, turn.files, effectiveCwd ?? cwd)
    if (!sources.length) return
    /** 放回来；true = 都齐了 */
    const place = async (): Promise<boolean> => {
      const r = recalled.current
      window.clearTimeout(r.timer)
      r.pending = null
      // 停住之前已经接着打了字 / 贴了图：召回的那段还在就照放，不放弃
      const at = taRef.current?.value.indexOf(recalledText) ?? -1
      if (at < 0) return true
      const { plan, done, cancel } = composerPaste.put({ text: recalledText, sources }, at, at + recalledText.length)
      r.cancel = cancel
      r.chipIds = plan.chips.map((c) => c.id)
      const ids = await done
      if (recalled.current === r) { r.cancel = null; r.ids = ids }
      return ids.length === plan.adopt.length
    }
    const settle = (): Promise<boolean> => {
      const r = recalled.current
      const run = place().finally(() => { if (r.settling === run) r.settling = null })
      return r.settling = run
    }
    recalled.current.pending = settle
    recalled.current.timer = window.setTimeout(() => void settle(), RECALL_SETTLE_MS)
  }

  /** 把这个输入框登记成「最后聚焦的输入框」：创作参考（辞典）插词条、语音插字都插到这里。
   *  输入框 onFocus 与输入框里的「创作参考」图标共用 */
  const registerInsertTarget = (): void => {
    const st = useStore.getState()
    st.setComposerAppend(appendVoice)
    st.setComposerAddChip((c) => setChips((cur) => addChip(cur, c)), effectiveCwd ?? cwd)
  }

  const composerDict = useComposerDict(registerInsertTarget)

  const submitPrepared = (mode: 'queue' | 'redirect' = 'queue', rebased?: { items: AttachmentItem[]; refs: ImageRefMap }): void => {
    if (slash.consumeCommand()) return
    // 开头自动插的 @图片N 会把 /命令挤到第二位：发送时把命令换回最前面（imageRefs.ts hoistCommand）
    const t = hoistCommand(text.trim(), ir.refs.flatMap((r) => imageRefNames(r.n)), commandNames)
    // 只有附件没有字也该能发（同终端输入框：文件本身就是内容）。
    // **挂了创作参考 chip 一个字没打也算有内容** —— 用户就是想让模型照那条提示词做
    if (!t && !atts.items.length && !chips.length) return
    // 拷贝没完成就发出去，AI 收到的是半截 / 不存在的路径
    if (atts.busy) { atts.flash(tr('chat.attach.sendBlocked')); return }
    if (agentSwitch?.hold) { showFocusNote(agentSwitch.hold); return }
    // chip 在**发送这一刻**才展开成全文：输入框里始终只有名字，模型收到的是整条指令
    // 图片的对照表（refOnly）：只给正文里被 `@图片N` 到的；没 @ 的与现状逐字相同
    const { text: body, usedIds } = expandChips(t, chips, true, rebased ? refChips(imageRefsOf(rebased.items, rebased.refs, n => ir.refs.find(r => r.n === n)?.label ?? tr('chat.attach.imageRef', { n }))) : ir.chips)
    const sentRefs = rebased?.refs ?? ir.map
    // 助理对话：发送那一刻按正文里的 `@标签` 解析点名项（芯片以文字为载体，见计划 Ruling 1）；主进程登记授权并拼点名块
    const mentions = mention ? resolveMentions(t, mention.collectNow()).map(toMentionRef) : []
    // 快照一份：发送失败要原样放回
    const sentItems = rebased?.items ?? atts.items
    // /协作、/team（团队面板 P1b T9）：发给 AI 的改写成不以「/」开头的一段话 + 机读标记（shared/teamCommand.ts），
    // 界面上照旧显示用户打的原话（下面 onSend 的显示文字用 body）
    const teamGoal = parseTeamCommand(body)
    // 草稿、附件、芯片都留着
    if (teamGoal !== null && teamBotOnly) { showFocusNote(tr('chat.cmd.teamBotOnly')); return }
    const forAi = teamGoal === null ? body : teamCommandMessage(teamGoal)
    // 路径排在文字前面（agent 先看到「有文件」再读要求）；拼接只有一个出口：composeAttachmentPayload（shared/attachments.ts）
    const payload = composeAttachmentPayload(forAi, sentItems, { known: commandNames })
    // 界面要显示的是图本身 / 文件芯片和你打的字，不是拼好的那串路径 —— 缩略图这会儿还在内存里，
    // 跟着消息带过去就行，不用等下再去磁盘重读一遍。
    const images = sentItems.filter((a) => a.kind === 'image').map((a) => ({ path: a.path, url: a.thumb ?? '' }))
    const files = sentItems.filter((a) => a.kind !== 'image').map(toSentFile)
    const refs = usedSentRefs(t, slash.picked.value, effectiveCwd ?? cwd, chips.map((c) => '@' + c.label))
    onSentAttachments?.(sentItems) // AgentChatView 记「路径 → 条目」，未投递恢复时按路径认回芯片
    atts.markSent(sentItems) // 先标记（卸载不删、保留期续一次），再清空芯片
    atts.clear()
    // 召回放回来的已经随这条发出去了：不再归「换一条就收走」管
    recalled.current = { timer: 0, pending: null, settling: null, cancel: null, ids: [], chipIds: [], snap: null }
    // 回显 body 而不是 t：这条消息真正发出去的就是展开后的全文，
    // 而且会话恢复时回放的是 CLI 记的那份（也是全文）—— 只显示半截，前后会对不上
    // **只把「真的发出去了」的那些当作已发**（2026-09-02 起 chip 由正文里的
    // `@` 决定发不发）。没被引用的留在原地 —— 用户预加载它就是为了下次还能 @，
    // 发一次消息就被清空的话，等于每次都要重新加载一遍。
    const sentChips = chips.filter((c) => usedIds.includes(c.id))
    setChips((cur) => cur.filter((c) => !usedIds.includes(c.id)))
    // 任何"把用户的话发出去"的路径都该停一次麦——照抄 voiceControl.ts 的约定
    // （TerminalInput.tsx 的 send() 是唯一先例：不 await,消息该立刻走,收麦是它旁边的事）。
    void stopVoiceOnSend()
    setText('')
    if (taRef.current) {
      taRef.current.focus()
    }
    // 发送失败要把用户打的字放回输入框（2026-08-17 全分支最终评审 I4）。
    // 忙时入队由队列保留内容；空闲时直接投递失败才在这里恢复草稿。
    void Promise.resolve(onSend(payload, { text: body, images, files, ...(mentions.length ? { mentions } : {}), ...(refs.length ? { refs } : {}) }, mode, { text: t, chips: sentChips, items: sentItems, imageRefs: sentRefs })).then((ok) => {
      if (ok !== false || !aliveRef.current) return
      // 这几十毫秒里用户可能已经开始打下一句：那就把失败的这条接在前面，
      // 绝不覆盖他新打的内容——"不丢用户打的字"是这条修复的全部意义。
      setText((cur) => (cur ? `${t}\n${cur}` : t))
      // chip 也要放回来。只退字不退 chip 的话，用户重发时提示词悄悄少了 ——
      // 他看不出来，模型也就不知道该做那件事了
      setChips((cur) => sentChips.reduce((acc, c) => addChip(acc, c), cur))
      atts.restore(sentItems) // 芯片也放回来；以前只放回文字和创作参考 chip，图片丢了
      ir.restore(sentRefs) // 正文里的 @图片N 要对得上图
      requestAnimationFrame(() => {
        if (!taRef.current) return
        taRef.current.focus()
      })
    })
  }

  const submitPreparingRef = useRef(false)
  const [resend, setResend] = useState<{ mode: 'queue' | 'redirect' } | null>(null)
  const submit = (mode: 'queue' | 'redirect' = 'queue'): void => {
    // Ordinary composers retain the original synchronous path. Explicit preparation never calls this.
    if (submitPreparingRef.current) return
    // ↑ 完马上回车（重发上一条）：先把它的图放回来再发；没放齐（原文件不在…）就停下，让人看到提示
    // 停顿刚过、图正在搬也一样：只看 pending 的话，这一小段里的回车会被「正在复制」拦下、没有下文
    const placing = recalled.current.pending?.() ?? recalled.current.settling
    if (placing) {
      void placing.then((all) => { if (all && aliveRef.current) setResend({ mode }) })
      return
    }
    if (!preservedComposer || !atts.items.some(a => !a.staged)) { submitPrepared(mode); return }
    if (atts.busy) return
    const current = preservedComposer.captureSend()
    if (!current()) return
    submitPreparingRef.current = true
    let refs = ir.map
    void atts.rebase(effectiveCwd ?? cwd, current, (before, after) => {
      refs = rebasedComposerRefs(before, after, refs)
      ir.restore(refs)
    }).then(items => {
      if (items && aliveRef.current && current()) submitPrepared(mode, { items, refs })
    }).catch(() => { if (aliveRef.current && current()) atts.flash(tr('chat.attach.err.io', { name: '' })) })
      .finally(() => { submitPreparingRef.current = false })
  }

  const submitRef = useRef(submit)
  submitRef.current = submit
  // 补发排在「搬完了」那次状态更新之后提交，用的是最新的附件和忙闲——等下一帧不行：有时比 React 提交还早，又被「正在复制」拦一次
  useEffect(() => {
    if (!resend) return
    setResend(null)
    submitRef.current(resend.mode)
  }, [resend])

  /** 取消排队中的一条：交给主进程拿掉（队列在主进程）。**内容放回输入框不在这里做**——主进程推 queue.returned，
   *  AgentChatView 按 ref 找回发送时的草稿，调下面登记的 restoreQueued 放回，只放一次 */
  const cancelQueued = (item: QueueRow): void => { onRemoveQueued(item.id) }
  /** 放回输入框，**不丢**：有发送时的草稿（原文 + 创作参考 + 附件）就按草稿放；没有（别处排的）就是界面显示的那份文字。
   *  用户这会儿可能已经在打下一句，所以接在他现有内容的前面，不覆盖；附件撤销「已发送」标记 */
  const restoreQueued = (d: SendDraft): void => {
    if (d.text) setText((cur) => (cur ? `${d.text}\n${cur}` : d.text))
    if (d.chips.length) setChips((cur) => d.chips.reduce((acc, c) => addChip(acc, c), cur))
    if (d.items.length) attsRef.current.restore(d.items)
    irRef.current.restore(d.imageRefs)
    requestAnimationFrame(() => { if (taRef.current) focusComposerEnd(taRef.current) })
  }
  const irRef = useRef(ir)
  irRef.current = ir
  const restoreQueuedRef = useRef(restoreQueued)
  restoreQueuedRef.current = restoreQueued
  useEffect(() => {
    registerDraftRestore?.((d) => restoreQueuedRef.current(d))
    return () => registerDraftRestore?.(null)
  }, [registerDraftRestore])

  const appendVoice = (t: string): void => {
    insertVoiceAtSelection(taRef.current, t, setText)
  }

  // 【2026-08-18 摘掉】仪表盘（用量数字 + 两个额度条）与上下文占用条。
  // 摘的原因是上下文百分比不准：statusline 那份是**账号级**的，它报的是那个
  // Claude Code 进程当前的上下文，而这里一个 Frame 可能开着好几个会话，
  // 对不上号；回退用的事件流估算口径又偏小。与其显示一个错的数字，不如不显示。
  //
  // **底层管道原样留着**，没删：主进程的 statusline 通道、resources/agent-hooks/
  // eas-statusline.mjs、quotaBars.ts / quotaLabel.ts / toolbarModel 的 formatUsage。
  // 要装回来就在这里重新订阅 window.api.statusline.onData，把下面两处 JSX 恢复。

  // 关掉过的 notice 记的是「关闭那一刻它已经发生过几次」，不是一个"关过就永远别再出现"
  // 的开关（评审 I5 要求可关闭，但硬约束要求 {k:'error',fatal:false} 必须显示）：
  // 同一条 notice 之后**又发生了一次**（count 涨了）就重新出现——那是新信息，
  // 不是刚才那条的残留。归约器把重复内容合并成一条，所以这里靠 count 而不是靠新 id。
  // 统计行的数据。步数 = 所有轮次里的执行项总数（一次工具调用算一步）。
  const stats = statsSegments({
    turns: view.turns.filter((t) => t.role === 'assistant' && !t.failure).length,
    steps: view.turns.reduce((n, t) => n + t.execs.length, 0),
    // Historical Codex events predate the explicit inclusive flag.
    inputIncludesCached: view.usage?.inputIncludesCached ?? (cli.id === 'codex'),
    inputTokens: view.usage?.inputTokens,
    outputTokens: view.usage?.outputTokens,
    cachedInputTokens: view.usage?.cachedInputTokens,
    costUsd: view.costUsd
  })

  const visibleNotices = view.notices.filter((n) => n.count > (dismissed[n.id] ?? 0))

  // 菜单「从对话移除」：二次确认 → detachPlugin（AgentChatView 绑好的）→ 底栏一行人话
  const removePlugin = (id: string, name: string): void =>
    confirmRemovePlugin(name, tr, () => onPluginDetach(id), (t, fail) => { if (aliveRef.current) showFocusNote(t, fail) }, undefined, pluginBusyRemoveLine?.(id))
  // 移到画布成功的反馈就是画布上出现节点、徽标带 ↗；没开出来（项目不在画布上等）页签原样留着，说一句人话
  const movePlugin = (id: string): void => {
    void onPluginMove(id).then((ok) => { if (!ok && aliveRef.current) showFocusNote(tr('chat.plug.moveFail'), true) })
  }

  return (
    <div className="ac-toolbar">
      {view.dispatch?.queued && <div className="ac-dispatch-wait" role="status">{tr('chat.tb.dispatchLine', { status: view.dispatch.network?.offline ? tr('chat.tb.waitNet') : (view.dispatch.network?.intervalMs ?? 1000) > 1000 ? tr('chat.tb.backoff', { sec: view.dispatch.network!.intervalMs / 1000 }) : tr('chat.tb.waitSend'), pos: view.dispatch.position ?? '—' })}</div>}
      {(visibleNotices.length > 0 || sendError) && (
        <div className="ac-notices">
          {visibleNotices.map((n) => (
            <Notice
              key={n.id}
              fatal={n.fatal}
              onClose={() => setDismissed((prev) => ({ ...prev, [n.id]: n.count }))}
              action={
                (n.kind === 'auth' || n.kind === 'setup') && onLogin ? (
                  <button type="button" className="ac-notice-login chat-card-btn is-primary is-sm" onClick={onLogin}>
                    {n.kind === 'auth' ? tr('chat.tb.goLogin') : tr('chat.tb.goSetup')}
                  </button>
                ) : null
              }
            >
              {n.text}
              {n.count > 1 && <span className="ac-notice-count">×{n.count}</span>}
            </Notice>
          ))}
          {sendError && (
            <Notice fatal={sendError.fatal} onClose={() => onDismissSendError?.()}>
              {sendError.text}
            </Notice>
          )}
        </div>
      )}

      {queue.items.length > 0 && <div className="ac-message-queue chat-card" aria-label={tr('chat.tb.queueAria')}>
        <div className="ac-queue-heading"><span>{queue.interrupting ? tr('chat.tb.stopping') : queue.paused ? tr('chat.tb.queuePaused') : tr('chat.tb.queued')} · {queue.items.length}</span>
          {queue.paused && <button type="button" className="ac-queue-resume ui-btn ui-btn--sm" onClick={onRetryQueue}>{tr('chat.tb.resumeQueue')}</button>}
        </div>
        {/* 暂停着、队首的卡片回应照样会发（主进程 R9，headAnswerSends）：说一句，别让人为了发回应去点「继续」、把后面暂停着的一起放了 */}
        {queue.paused && queue.headAnswerSends && <div className="ac-queue-note" role="status">{tr('chat.tb.answerStillSends')}</div>}
        {/* 有待回应的征询卡：排着的普通消息不自动发（回应照发），点「仍然发送」放行一条 */}
        {queue.holdForCard && <div className="ac-queue-hold" role="status">
          <span className="ac-queue-hold-text">{tr('chat.tb.holdForCard')}</span>
          <button type="button" className="ui-btn ui-btn--sm" onClick={onForceSend}>{tr('chat.tb.forceSend')}</button>
        </div>}
        {queue.items.map((item, index) => {
          // 队列行文字在主进程 userQueue.row 已剥掉引用展开段（shared/refBlock.ts），这里只剥回应行的机读标记
          const shown = queueRowText(item)
          return <div className="ac-queue-item" key={item.id}>
            <span className="ac-queue-number">{index + 1}</span>
            {/* 回应那一行不画出处小标（团队面板答的卡也记成 phone，终审 M9） */}
            {queueRowPhoneTag(item) && <span className="ac-queue-origin ui-chip">{tr('chat.tb.fromPhone')}</span>}
            <span className="ac-queue-text" title={shown}>{shown}</span>
            {item.files ? <small>{tr('chat.attach.nFiles', { n: item.images + item.files })}</small>
              : item.images ? <small>{tr('chat.tb.nImages', { n: item.images })}</small> : null}
            <button type="button" className="ac-queue-steer ui-btn ui-btn--sm" disabled={queue.interrupting} onClick={() => onSteerQueued(item.id)}>{tr('chat.tb.steer')}</button>
            {/* 回应不给取消（任何一端，主进程同样拒）：卡上已显示回应过，取消了卡停在「已回应」、AI 却什么也没收到 */}
            {item.kind !== 'cardAnswer' && <button type="button" className="ac-queue-cancel ui-btn ui-btn--sm ui-btn--ghost" aria-label={tr('chat.tb.cancelQueuedAria', { n: index + 1 })} onClick={() => cancelQueued(item)}>{tr('chat.tb.cancel')}</button>}
          </div>
        })}
      </div>}

      {/* 助理代发卡挂着：输入框正上方提示「发新消息会取消它」（第 3 份，设计 §2.3） */}
      {assistant && sendCardWaiting && !pausedCard && (
        <div className="ac-pause-bar" role="status" data-send-card-pause="">
          <span>{tr('assistant.send.pause')}</span>
        </div>
      )}
      {/* 征询卡暂停条：输入框正上方，提示这一轮已停下、在卡上选或直接打字都行 */}
      {pausedCard && (
        <div className="ac-pause-bar" role="status">
          <b>{tr('chat.pause.title')}</b>
          <span>{tr('chat.pause.hint')}</span>
        </div>
      )}

      <TaskQuickBar leafId={recoveryKey} />

      {/* 承托（2026-11-12 的「A 托盘」→ 2026-11-19 并成一行）：输入框**外面**的一块承托，在流里占位
          （不占位会压住上面的消息），靠负的下外边距把下沿塞进输入框底下。所以它必须是 .ac-composer-box 的兄弟，不能再放回框里。
          插件徽标与文件附件同在这一条里（插件段在左、文件段在右，各自横滚），空的那段不画、两段都空整条不画。 */}
      <ComposerFrame ref={composerRef} shelf={<ComposerShelf
        plugins={<PluginBadgeBar ids={boundPluginIds} statuses={pluginStates} agentName={pluginAgent.displayName} dock={pluginDock} running={runningPlugins} movedOnCanvas={pluginsMovedOnCanvas}
          onOpen={onPluginOpen} onClose={onPluginClose} onRemove={removePlugin} onMove={movePlugin} onDockBack={onPluginDockBack} />}
        files={<AttachmentChips items={atts.items} busy={atts.busy} onRemove={removeAtt} refLabelOf={ir.labelOf} onInsertRef={(id) => { const l = ir.labelOf(id); if (l) { insertImageRefs([l], { focus: true }); taRef.current?.focus() } }} />}
      />}>
        {/* 落点是整个对话视图（AgentChatView 的 viewDrop），不是这个框——瞄不准也能收。
            播报与错误各用自己的类：播报视觉隐藏、读屏读得到；错误可见、role=alert */}
        {atts.err && <div className="ac-attach-err" role="alert">{atts.err}</div>}
        <div className="ac-attach-live" role="status" aria-live="polite">{atts.announce}</div>

        {/* 创作参考 chip 与快照占位块；文件芯片在下面的 AttachmentChips（独立容器，不和这一行共用） */}
        {(snapHere || chips.length > 0) && (
          <div className="ac-attach-row">
            <ComposerChipRow chips={chips} usedIds={refIds} onDropChip={(id) => setChips((cur) => dropChip(cur, id))} />
            {snapHere && (
              <span className="ac-attach-snap-wrap">
                <button
                  type="button"
                  className="ac-attach-snap"
                  data-tip={tr('chat.tb.snapTip')}
                  onClick={() => void atts.takeSnapshotIn()}
                >
                  <ImageIcon size={14} />
                  <span>{tr('chat.tb.snapLabel')}</span>
                </button>
                {/* **不想带它就得能划掉。** 没有这颗 X 时它只有一个出口：点进去带走。
                    于是不需要它的人只能看着它一直挂在输入框上（终端那侧一直有，这里漏了）。 */}
                <button
                  type="button"
                  className="ac-attach-snap-x"
                  aria-label={tr('chat.tb.snapDropAria')}
                  onClick={() => setLastSnapshot(null)}
                >
                  <CloseIcon size={10} />
                </button>
              </span>
            )}
          </div>
        )}

        <SlashList {...slash} />

        <ComposerInput
          {...slash.inputProps}
          references={slash.references}
          history={historyTexts}
          suggestion={composerSuggestion(view.turns, view.busy || !!view.pending || !!sendError || queue.items.length > 0)}
          assistScope={sessionId}
          ref={taRef}
          className="ac-composer"
          rows={1}
          value={text}
          // 对话态的登记口。**空态那个在 AgentChatView，两个都要登记** ——
          // 只改一个的话，对话一旦开始，词典就又插回终端去了（SlashPicker 开头
          // 那句「两个输入框共用」说的就是这两个）。
          // 直接复用 appendVoice 的空格分隔，编辑器自行处理内容高度，
          // 词典插入和语音插入本来就是同一件事。
          onFocus={() => {
            slash.syncSelection()
            registerInsertTarget()
          }}
          placeholder={assistant ? tr('assistant.chat.placeholder') : tr('chat.tb.placeholder')}
          onChange={setText}
          onKeyDown={(e) => {
            // 候选开着时先归它管 —— 这几个键在这一刻的意思跟平时不一样
            if (slash.handleKey(e)) return
            // isComposing 只在原生事件上（见 sendKey.ts）—— 中文输入法选候选词时
            // 按回车是「确认」不是「发送」，取错字段就会把没打完的句子发出去
            const k = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
              altKey: e.altKey, isComposing: e.isComposing, keyCode: e.keyCode }
            if (!isSendKey(k)) return
            if (shouldPreventDefault(k)) e.preventDefault()
            submit()
          }}
          onPaste={composerPaste.onPaste}
          copyCwd={effectiveCwd ?? cwd}
          onRecall={onRecall}
        />

        {/* 控件行在框内底部。模型/强度与压缩、用量同级——它们都是「这次对话怎么跑」，
            跟输入框是一体的，不该是上面另起的一条带子。
            个人助理（D13A）：只留语音 + 停止 / 发送；模型在头部「⋯」，附件靠拖进来 / 粘贴 */}
        <ComposerBar lead={<>
          {/* 分屏的「更多」在控件最左边；画布的同一个入口在右边语音之前。 */}
          {!assistant && splitMode && <ComposerActions picker={slash} text={text} chips={chips} attachments={atts.items} known={commandNames} onAttach={atts.pick} dict={composerDict} items={desktopItem} compact />}
          {/* 按钮上带出**实际在用的版本**（`Opus · 5.5`）：下拉里只能摆别名（Claude Code 没有列模型的接口），
              但 CLI 跑起来会自己报完整 id，不该只藏在悬停提示里让人猜。刚切过还没生效、或别名与实际不同系列时
              只显示别名——判断在 shared/modelBadge.ts，有单测 */}
        </>} model={!assistant && <ConversationModelPicker model={model} selected={modelSel} effort={effortSel} actual={view.model}
            catalog={caps.modelCatalog} onRefresh={onRefreshModels} maxHeight={cli.auth === 'provider-key' ? 640 : undefined}
            onModel={changeModel} onEffort={effort => onSetParams({ effort }, true)}
            account={onAddAccount && <AddAccountRow cli={cli} onAdd={onAddAccount} />}
            modelMenu={cli.auth === 'provider-key' ? <OmpModelMenu cli={cli} agentLeafId={agentLeafId}
              catalog={{ models: model.models, modelCatalog: caps.modelCatalog ?? { status: 'ready', source: 'none' } }}
              value={modelSel || view.model || undefined} onRefreshModels={onRefreshModels} onChange={changeModel}/> : undefined}
            after={<RunWherePicker supported={caps.cloudExecution === 'gateway-v1'} cli={cli.id} sessionId={sessionId} busy={view.busy}/>}/>} actions={<>
            {!assistant && !splitMode && <ComposerActions picker={slash} text={text} chips={chips} attachments={atts.items} known={commandNames} onAttach={atts.pick} dict={composerDict} items={desktopItem} />}
            {desktop && <DesktopLink chatKey={recoveryKey} sessionId={sessionId} title={desktop} busy={view.busy} turns={view.turns} approving={!!view.pending} />}
            <VoiceButton editorRef={taRef} ptyId={sessionId} inline onText={appendVoice} handoffKey={recoveryKey} context={{ cwd: effectiveCwd ?? cwd, chat: () => view.turns.slice(-40).map(t => t.text).join('\n') }} autoSend={{
              // 附件还在复制、换 AI 还没换完：等一下；会话在忙不用等，发送照常进队列
              gate: () => atts.busy || agentSwitch?.hold ? 'busy' : 'ready',
              send: () => submitRef.current()
            }} />
            {view.busy && <button type="button" className="ac-icon-button" aria-label={tr('chat.tb.stopAria')} data-tip={tr('chat.tb.stopTip')} onClick={onStop}><StopIcon size={16} /></button>}
            <button type="button"
              aria-label={view.busy || queue.items.length ? tr('chat.tb.queueAdd') : tr('chat.tb.sendMsg')}
              className="ac-bar-send"
              data-tip={view.busy || queue.items.length ? tr('chat.tb.queueTip') : tr('chat.send.tip', { hint: tr('chat.send.hintShort') })}
              onClick={() => submit()}
              disabled={(!text.trim() && !atts.items.length && !chips.length) || atts.busy}>
              <SendIcon size={16} />
            </button>
          </>}/>
      </ComposerFrame>
      {/* 个人助理没有底栏（D13A）：CLI / 模型在头部「⋯」，目录固定、不压缩不看用量 */}
      {!assistant && <div className="ac-toolbar-foot">
        <div className="ac-toolbar-context">
          <AgentSwitchChip cli={cli} items={agentSwitch?.items ?? null} onOpen={agentSwitch?.onOpen} onClose={agentSwitch?.onClose} disabled={agentSwitch?.going} />
          {worktree && effectiveCwd && onOpenBranchMenu ? <BranchBadge worktree={worktree} effectiveCwd={effectiveCwd} overlap={branchOverlap === true} onOpenMenu={onOpenBranchMenu} className="ac-bar-btn" />
            : <span className="ac-toolbar-location" data-tip={cwd}><SemanticIcon kind="folder" size={16} /><span>{baseName(cwd)}</span></span>}

          {/* 插件名不再写在底栏（2026-10-18 起由输入框上沿的徽标条显示）；专线条与「恢复完整工具」留在这里 */}
          {view.plugins.some((p) => p.focus) && <span className="ac-model-catalog" data-focus="1" title={tr('chat.tb.focusTip', { tools: [...new Set(view.plugins.flatMap((p) => p.focus?.tools ?? []))].join(', ') || '—' })}>
            {tr('chat.tb.focus')}
            <button type="button" className="ac-bar-btn" style={{ marginLeft: 6 }} disabled={focusBusy} onClick={() => {
              setFocusBusy(true)
              void window.api.agentChat.restoreFullTools(sessionId).then((r) => { if (!r.ok && r.reason === 'busy') showFocusNote(tr('chat.tb.focusBusy'), true) }).finally(() => setFocusBusy(false))
            }}>{tr('chat.tb.focusRestore')}</button>
          </span>}
          {/* 插件那一行人话（没接上 / 已移除 / 这一轮还没结束）：独立于专线条和徽标条，任何时候都看得见 */}
          <PluginNoteLine note={focusNote} onDismiss={clearFocusNote} />
          {view.bizone && <span className="ac-model-catalog" data-bizone={view.bizone} title={tr(view.bizone === 'attached' ? 'chat.tb.bizoneAttachedTip' : 'chat.tb.bizoneStandbyTip')}>{tr('chat.tb.bizone')} · {tr(view.bizone === 'attached' ? 'chat.tb.bizoneAttached' : 'chat.tb.bizoneStandby')}</span>}
          {caps.modelCatalog && (
            <span className="ac-model-catalog" role="status" title={caps.modelCatalog.note}>
              {caps.modelCatalog.status === 'loading' ? tr('chat.tb.catLoading') : caps.modelCatalog.status === 'error' ? (caps.modelCatalog.source === 'cache' ? tr('chat.tb.catFailCache') : caps.modelCatalog.source === 'fallback' ? tr('chat.tb.catFailBuiltin') : tr('chat.tb.catFail')) : caps.modelCatalog.source === 'cache' ? tr('chat.tb.catCache') : caps.modelCatalog.source === 'fallback' ? tr('chat.tb.catBuiltin') : ''}

            </span>
          )}

          {model.showCompact && (
            <button
              type="button"
              className="ac-bar-btn icon-only"
              aria-label={tr('chat.tb.compactBtn')}
              data-tip={tr('chat.tb.compactTip')}
              onClick={confirmCompact}
            >
              <CompressIcon size={12} />
            </button>
          )}


        </div>
        {/* 统计与上下文同一行、靠右。**只放有准确来源的数** —— 组装逻辑和「哪些不编」的
            理由都在 chatStats.ts。一段都凑不出来时这一截不渲染。 */}
        <ChatStatsBadge segments={stats} />
      </div>}
    </div>
  )
}
