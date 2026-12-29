import { flushSync } from 'react-dom'
import { ToolCards, hasToolCard } from './toolCards'
import { ReplyPreview, TurnFiles } from './TurnOutputsButton'
import { filesForRun, makeOutput, rulesForRun, type RunFiles, type TurnOutput } from './turnOutputs.ts'
import { createMessageScroll } from './messageScroll'
import { keepReadingPosition } from './readingAnchor'
import { onChatScaleChange } from '../../chatSizeDom'
import { ImagePopup } from '../../ui/ImagePopup'
import { zoomLabelsFrom } from '../../ui/ZoomableImage'
import { ReturnedImages, ReturnedImageNotice } from './ReturnedImages'
import { hasExecMedia } from './execMedia'
import { imageGroupPlan } from './imageGroups.ts'
import { isReplyTurn } from '../../../../shared/replyTurns.ts'
import type { ChatImage } from '../../../../shared/chatImages.ts'
// 对话流渲染：把 ChatView 变成看得见的消息列表。
//
// 三条视觉规则（task-4-brief.md，背景 spec §B.2）：
// ① 对话区只有用户消息与模型文字是主体（正常字号/对比度）；执行内容整体弱视觉层级。
// ② 执行区默认折成一行摘要胶囊（2026-10-29 起，对齐手机端；原来是 visibleExecs 的三行窗口，
//    函数仍留在 chatReduce.ts、界面已不调），随任务推进就地改写那一句；
//    计数只走 toolSummary.ts → shared/toolTally.ts，别在这里另数。
// ③ 失败计数仍可辨但比其他摘要更弱——折叠摘要里的「N 个失败」不用红色，避免工具历史反过来抢过当前任务
//    （展开后的失败行仍保留红点与「失败」，真正的错误详情不在这次弱化范围内）。
//
// **不要给这里任何一层加 React.memo，也不要按 ExecItem/Turn 的引用做 useMemo 依赖**：
// reduce.ts 的 view() 里 ExecItem 是原地 mutate（running → ok/failed 不换对象引用，
// turns 数组也是同一个引用被 push）。按引用比较的优化会把「状态变了」判定成「没变」，
// 第③条会因此彻底失效——这不是随手的代码风格建议，是专门为这条坑写的注释。
//
// 审批卡片（Task 5）挂在这里：view.pending 非空时插在「当前最后一个轮次」的执行区
// 上方——它是唯一不弱化的例外（ApprovalCard.tsx 头部注释），别的都遵守规则①。
import { QuestionNavigator } from './QuestionNavigator'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useId, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { PaneHiddenContext } from '../workspace/paneVisibility'
import type { ChatView, Turn } from './reduce.ts'
import type { ShelfBatch } from '../../../../shared/shelfCrew.ts'
import { capsulePlan, liveCapsuleIndex, toolSummaryLine, type CapsuleSlot } from './toolSummary.ts'
import { isPunctOnly } from './punctOnly.ts'
import { capsuleModel } from './capsuleModel.ts'
import { SummaryCapsule } from './SummaryCapsule.tsx'
import { ExecRun, type CapsuleOpen } from './ExecRun.tsx'
import { CrewRun } from './CrewRun.tsx'
import { ExecTimeline, TimelineButton } from './ExecTimeline.tsx'
import { useCrewBatches } from './crewView.ts'
import { crewPlacement, crewSpots, replyRange, type CrewSpot } from './crewPlacement.ts'
import { UserAttachments } from './UserAttachments.tsx'
import { CardList, type CardRespond, type CardAttachInfo } from './CardView.tsx'
import { CardRejectedAttach, type RejectedAttachResult } from './CardRejectedAttach.tsx'
import { rejectedCardAttachIds, rejectedEntryOpen } from './cardRejected.ts'
import type { AttachablePlugin } from './cardAttach.ts'
import type { ChatCard } from '../../../../shared/chatCard.ts'
import { isCardTool } from '../../../../shared/chatCard.ts'
import { memoryMarkOf } from '../assistant/memoryMarkOf.ts'
import { MemoryMark } from '../assistant/MemoryMark'
import { MemoryUsedFold } from '../memory/MemoryUsedFold'
import { RulesSyncNotes } from './RulesSyncNotes'
import { useMemoryHost } from '../memory/memoryHost.ts'
import { assistantFileOf } from '../assistant/assistantFileOf.ts'
import { AssistantFileCard } from '../assistant/AssistantFiles'
import { remoteTaskOf } from './remoteTaskOf.ts'
import { RemoteTaskCard } from './RemoteTaskCard'
import { assistantSentVia, splitUserText } from '../../../../shared/assistantMention.ts'
import { ApprovalCard, type ApprovalDecision } from './ApprovalCard'
import type { ApprovalScope } from '../../../../shared/agentChat.ts'
import { CheckIcon, ChevronDownIcon, CopyIcon, SparkleIcon } from '../../ui/Icons'
import { layoutScale, QUESTION_SCROLL_INSET } from './questionIndex'
import { Notice } from '../../ui/Notice'
import type { DistillFailAction } from '../../../../shared/summaryNodes.ts'
import './summaryNodes.css'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { renderMarkdown, bindCodeCopy } from '../editor/markdown'
import { useLinkify } from './useLinkify.ts'
import { Dango } from '../../ui/mascot/Dango'
import { FailureCard, openModelPicker } from './FailureCard'
import { TeamMessageCard } from './TeamMessageCard'
import { useT, getLang } from '../../i18n.ts'
import { useStore } from '../../store'
import type { MentionChat } from '../../../../shared/assistantMention.ts'
import { UserText } from './UserText.tsx'
import { bubbleReferences } from './sentRefs.ts'
import type { AgentRole } from '../../../../shared/types'
import { machineReferences, roleReferences } from './composerReferences.ts'
import { useCloudMachineViews } from './useCloudMachineViews.ts'
import { copyWithSources, messageSources, payloadOfChips, selectedRefs, writeToEvent, type ChipPayload } from './chipClipboard.ts'
import type { ComposerReference } from './composerReferences.ts'
import { collectChatCatalog, snapshotFromStore } from '../assistant/chatCatalog'
import { jevUsable, openJevJudge } from '../jev/jevEntry'
import { retryFor, type RetryExtras } from './retry.ts'
import { cardPlacement } from './cardPlacement.ts'
import '../editor/editor.css'
import type { PluginInfo } from '../../../../shared/types'
import { mentionNames, type MentionName } from './pluginMentions.ts'
import { usePluginChips } from './usePluginChips.ts'
import { useStreamFade } from './useStreamFade.ts'
import './pluginExecCard.css' // 只剩正文插件芯片的样式（执行卡片已取消，文件名沿用）

/** 没排队（或旧的 view 没带 pendingPos）时：就这一张，不显示「1/1」 */
const SINGLE_APPROVAL = { index: 1, total: 1 } as const

/** 面板在屏外（display:none）时消息列表只渲染最后几轮 —— 正在进行的回答、待审批与征询卡都在这里面 */
const OFFSCREEN_KEEP_TURNS = 3
/** 可见对话最多渲染的轮数（2026-10-25，画布流畅度）：真实画布副本里每个可见对话约 100 轮 / 3000 个元素，拖动 / 缩放时的命中测试、
 *  样式、排版、IntersectionObserver 都按它算；窗口 30 实测 0.3 倍拖拽卡顿帧 33.8% → 3.5%、渲染 CPU −16~35%。往上翻到顶自动再加载一段。 */
export const CHAT_WINDOW_TURNS = 40
/** 往上翻到顶时一次多加载几轮 */
export const CHAT_LOAD_CHUNK = 40
let windowOff: boolean | null = null
/** 应急关闭：localStorage['eas.chatWindow']='0'（重载生效）→ 可见对话一律整段渲染（回到窗口化之前的样子） */
function chatWindowDisabled(): boolean {
  if (windowOff === null) {
    try {
      windowOff = localStorage.getItem('eas.chatWindow') === '0'
    } catch {
      windowOff = false
    }
  }
  return windowOff
}
let signpostOn: boolean | null = null
function signpostEnabled(): boolean {
  if (signpostOn === null) {
    try {
      signpostOn = localStorage.getItem('eas.signpost') === '1'
    } catch {
      signpostOn = false
    }
  }
  return signpostOn
}
/** 用户自己的消息不做插件芯片：给 usePluginChips 一个永远空的 ref（hook 不能条件调用） */
const NO_REF: RefObject<HTMLDivElement> = { current: null }

const NO_CHATS: readonly MentionChat[] = []
const NO_REFS: ComposerReference[] = []
const noop = (): void => {}
/** 用户气泡左侧「提炼成对话摘要」小钮要的东西（AgentChatView 传；见 MessageList 的 distill 参数） */
export interface DistillProps {
  busySeq: number | null
  onDistill: (turn: Turn) => void
  /** 上一次没提炼成：在**那条气泡下面**说一句人话（文案调用方已按失败分类拼好，带 AI 的名字）＋ 一个有用的按钮 */
  fail: { seq: number; text: string; action: DistillFailAction } | null
  onDismissFail: () => void
  /** 「去设置」：没装 / 没登录时带用户去设置页的 AI 那一页 */
  onOpenSettings: () => void
}
/** 时间线跳到某条消息后，气泡上那一圈提示留多久（毫秒；动效本身在 summaryNodes.css） */
const SUM_FLASH_MS = 1600

export function MessageList({
  view,
  onApprovalDecide,
  leafId,
  pluginIds,
  onCardRespond,
  cardAttach,
  rejectedAttach,
  onRestoreDraft,
  onRetry,
  historyPreview = false,
  plugins,
  onOpenPlugin,
  onTeamHold,
  teamHeld,
  cwd,
  assistant = false,
  distill,
  jumpRef,
  conversationIntro, afterTurn, beforeTurn, tail, onSwitch, agentName, switchName, leadName, roles
}: {
  afterTurn?: (seq:number)=>ReactNode
  /** 这条用户消息前面要画的东西（换 agent 的分隔线）；没有就回 null */
  beforeTurn?: (seq: number) => ReactNode
  /** 摆在最后一条消息下面的（交给另一段对话去做的活，之后还没人说过话） */
  tail?: ReactNode
  /** 失败卡片上的「换 X 接着答」：把上一条提问连同图片和文件交给另一家。不给 = 不摆 */
  onSwitch?: (text: string, extras?: RetryExtras) => void
  /** 时间线上主对话那条线叫什么（项目 Bot 的名字）；不给就用 agentName */
  leadName?: string
  /** Bot 对话：用户气泡里 `@角色名` 画成角色芯片 */
  roles?: readonly AgentRole[]
  /** 现在这家 / 能换过去的那家的显示名 */
  agentName?: string
  switchName?: string
  /** Live session controls share the transcript gutter and scroll; never replay them as a historical turn. */
  conversationIntro?: ReactNode
  /** 用户气泡左侧的「提炼成对话摘要」小钮（2026-11-19，shared/summaryNodes.ts）。busySeq = 正在提炼的那条（它转圈，别的先禁用）。
   *  不给 = 不画（历史预览、个人助理、这家 AI 不支持提炼）。读档来的、还没接着聊的历史照样画——提炼是旁路调用，不需要会话在跑 */
  distill?: DistillProps
  /** 「滚到序号为 seq 的那条用户消息」：摘要时间线点节点用。滚动容器和渲染窗口都在这里，所以由这里填、调用方只管调；找不到返回 false */
  jumpRef?: MutableRefObject<((seq: number) => boolean) | null>
  /** 个人助理的对话（v2，D13A）：你的话是右侧气泡（样式在 assistant.css）、没有吸顶路标和提问导航条，
   *  工具调用与普通对话共用摘要胶囊（查记忆不显示）。普通对话不传 */
  assistant?: boolean
  view: ChatView
  /** 团队消息卡上的「先别投递 / 恢复投递」（P2）：暂停这段对话的团队消息收件箱。不给 = 不摆按钮（历史预览、不是编排者的对话） */
  onTeamHold?: (held: boolean) => void
  /** 那个按钮此刻按下了没有（useInboxHeld） */
  teamHeld?: boolean
  historyPreview?: boolean
  /** 已安装插件清单（plugins:list，AgentChatView 传）：正文插件名变芯片用它。不给 = 不做（历史预览等） */
  plugins?: readonly PluginInfo[]
  /** 点插件芯片：开这个插件的面板（只走 openPluginForChat，03b「多插件与页签侧面板」⑤）。不给 = 芯片只能看 */
  onOpenPlugin?: (id: string) => void
  /** 会话真实目录（worktree 会话不是项目根）：复制气泡里的文件引用时，相对路径按它认 */
  cwd?: string
  /** 这条对话已接着的插件（P2 可以多个；pane 上的整份列表，AgentChatView 传）：资源链接只认它们声明过的面板，兜底入口不再列它们。不给 = 没接插件 */
  pluginIds?: readonly string[]
  /** 卡片工具被 CLI 侧拒掉时的兜底入口（CardRejectedAttach.tsx）：插件表 + 点「接上」的处理。不给 = 不补入口（历史预览等） */
  rejectedAttach?: { plugins: readonly AttachablePlugin[]; onAttach: (id: string) => Promise<RejectedAttachResult> }
  /** 失败卡片上的「重试」：把这一轮之前那条提问原样再发一次——连同它带的图片和文件（extras），调用方重新拼 payload */
  onRetry?: (text: string, extras?: RetryExtras) => void
  onApprovalDecide: (approvalId: string, decision: ApprovalDecision, scope: ApprovalScope) => void
  /** 用户在征询卡上回应（点选 / 提交 / 取消）。不给 = 卡片只读（历史预览等）。见 CardView.tsx、shared/chatCard.ts */
  onCardRespond?: CardRespond
  /** 征询卡接插件的显示名 / 进行中状态（见 CardView.tsx CardAttachInfo） */
  cardAttach?: CardAttachInfo
  onRestoreDraft?: (text: string) => void
  /** 这个对话节点自己的 leafId —— 正文里点开网址时用它找「同一个 Frame」，
   *  好把网页开在旁边而不是系统浏览器里 */
  leafId?: string
}): JSX.Element {
  const tr = useT()
  // 助理对话里你的话带 @标签：按当前画布上的对话把它画成芯片（只依赖名字 / 项目，状态不影响，所以不订阅状态信号）
  const frames = useStore((st) => st.canvas.frames)
  const tabs = useStore((st) => st.tabs)
  const mentionChats = useMemo(() => (assistant ? collectChatCatalog(snapshotFromStore(useStore.getState(), { asks: {}, lastAt: {} }, (n) => tr('assistant.mention.untitled', { n }))).chats : []), [assistant, frames, tabs, tr]) // eslint-disable-line react-hooks/exhaustive-deps
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string; path?: string; thumb?: string } | null>(null)
  // 自己贴的图在消息里只有 96px 的缩略图（usePastedImages.THUMB_PX）——拿它放大必然糊成一片。
  // 磁盘上的原图还在（发给 CLI 的就是那个路径），放大时换成原图；读不到就退回缩略图。
  // 用户消息附件里的图：有原图路径时先显示「加载中」，读到原图再出图（先出 96px 缩略图再换，会闪一下小图）
  const previewImage = useCallback((v: { path: string; thumb: string; alt: string }): void => {
    setZoomImage(v.path ? { src: '', alt: v.alt, path: v.path, thumb: v.thumb } : { src: v.thumb, alt: v.alt })
  }, [])
  const fullPath = zoomImage?.path
  useEffect(() => {
    if (!fullPath) return
    let alive = true
    void window.api.fs.readImageFile(fullPath).then(r => r, () => null).then(r => {
      if (alive) setZoomImage(z => z && z.path === fullPath ? { ...z, src: r?.ok && r.dataUrl ? r.dataUrl : z.thumb ?? '' } : z)
    })
    return () => { alive = false }
  }, [fullPath])
  const scrollRef = useRef<HTMLDivElement>(null)
  // 贴底滚动：新内容到达时，如果用户本来就在（接近）底部，跟着滚下去；如果用户
  // 手动往上翻了历史，不打断他——判据是「滚动前离底部够不够近」，不是「有新内容就强制滚」。
  const scrollController = useRef<ReturnType<typeof createMessageScroll> | null>(null)
  /** 是否离底部够近。**这是滚动控制器的 state 镜像**，专门给「回到最新」按钮
   *  用——ref 变了不会触发渲染，按钮的出现/消失得靠 state。判据与 ref 同一条（<80px），
   *  两边不一致的话会出现「已经贴底了按钮还在」或反过来。 */
  const [atBottom, setAtBottom] = useState(true)

  // ── 长对话窗口（见 CHAT_WINDOW_TURNS）──
  // winStart：null = 窗口跟着最新滑动（只渲染最后 CHAT_WINDOW_TURNS 轮）；数字 = 冻结在这个下标（用户往上翻了 / 加载过更早的，
  // 新消息不能再把正在读的内容从顶上抽走）。回到底部又变回 null。key 一直是绝对下标，窗口移动不会让还在的轮次重挂载。
  const [winStart, setWinStart] = useState<number | null>(null)
  /** 此刻实际的窗口起点，给事件回调读 */
  const winStartRef = useRef(0)
  /** 加载更早的轮次前记下滚动状态，提交后补偿 scrollTop，阅读位置不跳 */
  const keepRef = useRef<{ top: number; height: number } | null>(null)
  const earlierRef = useRef<HTMLButtonElement>(null)
  const loadEarlier = useCallback((): void => {
    const el = scrollRef.current
    if (el) keepRef.current = { top: el.scrollTop, height: el.scrollHeight }
    setWinStart(Math.max(0, winStartRef.current - CHAT_LOAD_CHUNK))
  }, [])
  /** 提问导航要跳到窗口之外的提问：先同步把窗口拉到它，再让导航去滚（导航自己负责滚动，不需要补偿） */
  const ensureRendered = useCallback((turnIndex: number): void => {
    if (turnIndex >= winStartRef.current) return
    flushSync(() => setWinStart(turnIndex))
  }, [])
  // 摘要时间线点节点 → 滚到那条用户消息。做法照 QuestionNavigator.jump：窗口外的先展开、展开过就瞬间到位（平滑滚会被滚动锚定拉回底部）；
  // 落地后在气泡上闪一下，不然一屏好几条提问时看不出落在哪条。属性由这里直接挂 / 摘，React 不管它
  const turnsRef = useRef(view.turns)
  turnsRef.current = view.turns
  useEffect(() => {
    if (!jumpRef) return
    jumpRef.current = (seq: number): boolean => {
      const root = scrollRef.current
      const idx = turnsRef.current.findIndex((t) => t.role === 'user' && t.seq === seq)
      if (!root || idx < 0) return false
      const find = (): HTMLElement | null => root.querySelector<HTMLElement>('[data-question-index="' + idx + '"]')
      let target = find()
      let expanded = false
      if (!target) { ensureRendered(idx); target = find(); expanded = !!target }
      if (!target) return false
      scrollController.current?.jumpAway()
      setAtBottom(false)
      const r = root.getBoundingClientRect()
      const scale = layoutScale(r.width, root.offsetWidth)
      root.scrollTo({ top: root.scrollTop + (target.getBoundingClientRect().top - r.top) / scale - QUESTION_SCROLL_INSET, behavior: expanded || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      const el = target
      el.setAttribute('data-sum-flash', '')
      setTimeout(() => el.removeAttribute('data-sum-flash'), SUM_FLASH_MS)
      return true
    }
    return () => { jumpRef.current = null }
  }, [jumpRef, ensureRendered])

  // 工具列表按所属聊天视口限高，分屏和缩放时不借用整窗高度。
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = (): void => {
      el.style.setProperty('--ac-tool-region-height', `${Math.min(320, Math.max(96, Math.floor(el.clientHeight / 3)))}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])


  // Observe actual geometry, including delayed images and restored hidden panes.
  // No wrapper: direct-child CSS and question-navigation geometry stay unchanged.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || historyPreview) return
    const controller = createMessageScroll(el)
    scrollController.current = controller
    let frame = 0
    const sync = (): void => { setAtBottom(controller.layout()) }
    const follow = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(sync)
    }
    // 贴底直接放在 ResizeObserver 回调里做（2026-10-25）：它在本帧排版之后、绘制之前触发，此时读 scrollHeight 不会额外强制排版、
    // 写 scrollTop 也不会再触发排版，而且与内容增长在同一帧到位（不滞后）。原来每次 React 提交后的 `[view]` effect 同步读写一遍，
    // 多个对话在各自的定时器上分别提交 = 一帧里整页强制排版好几遍（真实画布 4 路流式 0.5 倍：贴底 layout 自身 3.6s / 12s）。
    // **别把同步 layout() 加回提交后的 effect**；内容变了但盒子没变的情况不存在（children 全被观察，增删走 MutationObserver）。
    const resize = new ResizeObserver(sync)
    const observe = (): void => {
      resize.disconnect()
      resize.observe(el, { box: 'border-box' })
      for (const child of el.children) resize.observe(child, { box: 'border-box' })
      follow()
    }
    const mutation = new MutationObserver(observe)
    mutation.observe(el, { childList: true })
    observe()
    // 换「对话字号」时保住读到的位置：浏览器自带的滚动锚定在这种改外边距的布局里会失效（readingAnchor.ts 头部）
    // 贴底跟随的列表（绝大多数）直接跳过：isFollowing() 是纯变量，不读 DOM，不会为了「看一眼」把整页布局提前冲刷
    const stopKeeping = onChatScaleChange(() => (controller.isFollowing() ? undefined : keepReadingPosition(el)))
    return () => {
      stopKeeping()
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutation.disconnect()
      scrollController.current = null
    }
  }, [historyPreview])

  /** Immediate positioning avoids smooth-scroll intermediate events cancelling follow. */
  const jumpToLatest = (): void => {
    scrollController.current?.latest()
    setAtBottom(true)
  }

  // 代码块的复制按钮：渲染器生成 .md-copy，行为要单独绑一次（同 WikiView / CodeView）
  useEffect(() => bindCodeCopy(scrollRef.current), [])

  // 选中文字后右键 → 复制。沿用画布那套 CanvasContextMenu（终端输入框也是它），
  // 不另起一套菜单。**没选中就不接管**：那时候右键该交给底下的画布菜单
  // （新建节点之类），凭空弹一个只有「复制」且点了没用的菜单更糟。
  // jev：「用 Jev 判断…」入口，打开菜单时查一次可用性（已装 + 已启用 + v2），不轮询
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; payload: ChipPayload; text: string; jev?: boolean } | null>(null)
  /** 选中的这段文字 + 里面气泡芯片的源数据（助手正文没有） */
  const selectionPayload = (text: string): ChipPayload => {
    const root = scrollRef.current, sel = window.getSelection()
    return payloadOfChips(text, root && sel && !sel.isCollapsed ? selectedRefs(root, sel) : [], cwd ?? '')
  }
  // ⌘C / 菜单复制一段选区：带芯片的另带源数据（chipClipboard.ts）；没有芯片走浏览器默认，格式不变
  const onCopy = (e: React.ClipboardEvent): void => {
    const sel = window.getSelection(), text = sel?.toString() ?? ''
    if (!sel || !text) return
    const payload = selectionPayload(text)
    if (!payload.sources.length) return
    writeToEvent(e.clipboardData, payload)
    // 连着选了助手正文时富文本也要留着（默认行为被接管了）：芯片还原成原文，别把隐去的字和图标带出去
    const box = document.createElement('div')
    for (let i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents())
    for (const el of box.querySelectorAll('.ac-user-ref')) el.replaceWith(el.textContent ?? '')
    for (const el of box.querySelectorAll('button, svg')) el.remove()
    e.clipboardData.setData('text/html', box.innerHTML)
    e.preventDefault()
  }
  const onContextMenu = (e: React.MouseEvent): void => {
    const sel = window.getSelection()?.toString() ?? ''
    if (!sel.trim()) return
    e.preventDefault()
    // 画布/终端各自还挂着别的右键监听，这里既然接管了就摁住别往外冒
    // （同 TerminalInput 的处理）
    e.stopPropagation()
    setCtxMenu({ x: e.clientX, y: e.clientY, text: sel, payload: selectionPayload(sel) })
    void jevUsable().then((ok) => {
      if (ok) setCtxMenu((m) => (m && m.text === sel ? { ...m, jev: true } : m))
    })
  }

  function handleScroll(): void {
    const el = scrollRef.current
    if (!el) return
    const following = scrollController.current?.scroll() ?? true
    setAtBottom(following)
    // 离开底部：把窗口起点冻结在此刻（新消息不再把顶上的轮次挤掉）；回到底部：恢复随最新滑动。函数式更新，值没变时 React 直接跳过
    setWinStart((cur) => (following ? null : (cur ?? winStartRef.current)))
  }

  // 正文插件芯片（2026-10-20）。**插件执行卡片 2026-11-20 取消**（用户：每次调用一张卡太占地方）：
  // 插件的工具调用和普通工具一样进摘要胶囊、点开是一行，别再单独拿出来画卡
  const chipNames = useMemo(() => mentionNames(plugins ?? []), [plugins])

  // 卡片放在「一次回答」的最底部（cardPlacement.ts），不跟着摆卡的那一轮走
  const cardsAt = cardPlacement<ChatCard, Turn>(view.turns)
  const lastIdx = view.turns.length - 1
  const lastTeamUpIdx = view.turns.reduce((at, t, i) => (t.team?.dir === 'up' ? i : at), -1)
  // 审批卡片挂在「当前最后一个轮次」的执行区上方（task-5-brief.md Step 2）。
  // 但 pending 到达时轮次列表可能还是空的（比如第一个工具调用在任何文字之前就要审批），
  // 或者最后一个轮次恰好是刚合并进来的用户消息（还没有对应的 assistant 轮次）——
  // 这两种情况都没有「执行区」可挂，卡片改为单独渲染在消息列表末尾，见下面的兜底分支。
  // **「是不是助手轮」必须用 isReplyTurn，不能只看 role**：压缩线 / 团队消息卡 / 失败卡的 role 也是 assistant，但走的是别的组件、
  // 不画审批卡 —— 只看 role 的话，最后一轮是它们时审批卡哪儿都不出现，这一轮一直卡在等批准（2026-11-26 实测，原来就是这么写的）。
  const last = lastIdx >= 0 ? view.turns[lastIdx] : undefined
  const lastTurnIsAssistant = !!last && isReplyTurn(last)
  // 派出去的人派在哪一轮（crewAt）、画在哪（spots）：还在干的那块固定在列表最底下（dock），收工后停在收工那一刻的位置
  const crewBatches = useCrewBatches(historyPreview ? undefined : leafId)
  const crewAt = crewPlacement(view.turns, crewBatches)
  const spots = crewSpots(view.turns, crewBatches, crewAt), dock = spots.find((s) => s.live)
  // 要用户点的排在协作块下面、离输入框最近：审批卡不挂进最后一轮，还没回答的征询卡也拿出来；拿出来过的一直放在那儿直到答完，填到一半不丢
  const pendingOnLastTurn = view.pending !== null && lastTurnIsAssistant && !dock
  const [liftedIds, setLiftedIds] = useState<readonly string[]>([])
  const liftNow = dock ? cardsAt.flatMap((list) => list ?? []).filter((c) => c.status === 'pending' && !liftedIds.includes(c.id)).map((c) => c.id) : []
  if (liftNow.length) setLiftedIds([...liftedIds, ...liftNow])
  const lifted = (c: ChatCard): boolean => c.status === 'pending' && (liftedIds.includes(c.id) || liftNow.includes(c.id))
  const askCards = cardsAt.flatMap((list) => list?.filter(lifted) ?? [])
  // 忙碌胶囊的宿主：最后一轮是普通助手回答（不是压缩线 / 团队消息卡 / 失败卡）才挂在那一轮里，否则走列表末尾的占位胶囊
  const liveHost = view.busy && lastTurnIsAssistant
  const offscreen = useContext(PaneHiddenContext) && !historyPreview
  // 可见对话只渲染一个窗口（CHAT_WINDOW_TURNS）。冻结的起点不能超过「最新窗口」的起点：对话被重置 / 变短时自动落回
  const slideStart = chatWindowDisabled() ? 0 : Math.max(0, view.turns.length - CHAT_WINDOW_TURNS)
  const windowStart = winStart === null ? slideStart : Math.min(winStart, slideStart)
  winStartRef.current = windowStart
  const renderFrom = offscreen ? Math.max(0, view.turns.length - OFFSCREEN_KEEP_TURNS) : windowStart
  // 摘要按「一次回答」分组（2026-11-06，对标 Claude Code）：连续 assistant 轮只出一行工具摘要，
  // 中间的文字各轮照常渲染。每次渲染现算 —— ExecItem 是原地 mutate 的，缓存会拿到旧计数。
  // **只在可见窗口里分组**：一次回答可能长到几十轮（deepseek 每轮一次调用），摘要必须落在窗口内的
  // 那一轮上，否则它会落在被窗口切掉的头上 —— 用户看到的是「整段回答没有摘要」。
  const capsuleSlots = capsulePlan(view.turns.slice(renderFrom))
  // 返回图片同样按段归组（2026-11-26，imageGroups.ts）：一段拿到的图并成一张卡，挂在这一段的第一轮。
  // 同样每次渲染现算、同样只在可见窗口里分 —— 理由同上面的摘要。
  const imageGroups = imageGroupPlan(view.turns.slice(renderFrom))
  // 忙碌形态只发给最后这一段回答的槽位（liveCapsuleIndex）：liveHost 是整条对话的标志，
  // 发给每个槽位的话，历史里没调过工具的那一段会被点亮成「正在思考…」（2026-11-10 实拍）
  const liveSlot = liveCapsuleIndex(capsuleSlots)
  // 摘要胶囊的展开状态存在这里，而不是 MessageTurn 自己：流式时胶囊会从上一轮挪到新的最后一轮，
  // 状态留在组件里会跟着卸载、刚点开的明细又被收起（2026-11-11）。键是这段回答第一轮的**绝对**下标，
  // 往上加载更早的轮次（renderFrom 变）也不会串到别的段落。
  // 进行中与做完各记各的：进行中默认展开（时间线跟着长），做完默认收成一行；用户在进行中点开过某一步（pin），做完也留着不收。
  const [capsuleOpen, setCapsuleOpen] = useState<Record<number, CapsuleOpen>>({})
  const setCapsule = useCallback((runKey: number, next: CapsuleOpen) => setCapsuleOpen((m) => ({ ...m, [runKey]: { ...m[runKey], ...next } })), [])
  // 时间线按「一次回答」开，记的是这次回答第一轮的绝对下标
  const [lineAt, setLineAt] = useState<number | null>(null)
  const lineTurn = lineAt !== null && isReplyTurn(view.turns[lineAt] ?? { role: '' }) ? lineAt : null
  const line = lineTurn === null ? null : replyRange(view.turns, lineTurn)
  const crewIn = (r: { start: number; end: number }): ShelfBatch[] => [...crewAt].flatMap(([i, b]) => (i >= r.start && i <= r.end ? b : []))
  /** 这一行摘要后面放不放「时间线」：每次回答放一个 —— 有人协作就放在协作那一行（最新这次回答后面还有摘要行的，那一行也放：协作那行可能早滚上去了），否则放在最后一段调过工具的摘要上；
   *  旧的回答要展开了才出，免得满屏都是钮。没记过时间的旧对话不放 */
  const lineButton = (i: number, on: 'run' | 'crew', opened = false): JSX.Element | null => {
    const reply = replyRange(view.turns, i), latest = reply.end === lastIdx, crewed = spots.flatMap((s) => s.from !== undefined && s.from >= reply.start && s.from <= reply.end ? [s.after ?? lastIdx] : [])
    if (!latest && !opened && on === 'run') return null
    if (on === 'run' ? (crewed.length > 0 && !(latest && i > Math.max(...crewed))) || capsuleSlots.some((s, j) => s.show && s.execs.length > 0 && j + renderFrom > i && j + renderFrom <= reply.end) : false) return null
    if (!view.turns.slice(reply.start, reply.end + 1).some((t) => t.execs.some((e) => e.at !== undefined))) return null
    const mine = line?.start === reply.start
    return <TimelineButton on={mine} onClick={() => setLineAt(mine ? null : reply.start)} />
  }
  /** 一块协作：底下那块和停在正文里的是同一个 key，收工时原地收起，不重挂 */
  const crewBlock = (s: CrewSpot): JSX.Element => <CrewRun key={`crew-${s.key}`} batches={s.batches} plugins={plugins}
    extra={s.from === undefined || spots.findLast((x) => x.from !== undefined && replyRange(view.turns, x.from).start === replyRange(view.turns, s.from!).start) !== s ? null : lineButton(s.from, 'crew')} />
  // 忙不忙**只有一个真相**：归约器从事件流推出来的 view.busy（turn.start 起、turn.done 止）。渲染层曾经自己另记一个 awaiting，
  // 于是同一件事记在两处，必然漏掉某条路径——先是漏了「首字之前」，补上之后又漏了「第二条消息」。见 reduce.ts 里 turnActive 的说明。
  // 2026-11-01 起**没有独立的「正在处理…」行**：忙碌由摘要胶囊最前面的猫表达（capsuleModel.ts）。
  // 最后一轮是助手回答时胶囊就在那一轮里（MessageTurn 的 live）；刚发出消息、还没有助手轮次时，这里放一个只含「猫 + 正在思考…」的占位胶囊。
  const solo = view.busy && !liveHost && (
    <div key="solo" className="ac-execs ac-execs-solo" data-testid="ac-capsule-solo">
      <SummaryCapsule
        model={capsuleModel({ summary: null, live: true, retry: view.retry, resuming: !!view.resuming, agentBusy: !!view.agentBusy, queued: !!view.dispatch?.queued }, tr)!}
        expanded={false}
        onToggle={noop}
        carry={`live:${leafId ?? ''}`}
      />
    </div>
  )
  // 有后台任务在跑就显示这一行，两种情况：
  // ① 本轮说完了、后台任务还在跑（Claude 的 run_in_background、omp 的 `cmd &`）。Claude 跑完会自己接着说
  // （omp 引擎 19 不会：结果等它下一轮里去取，或并进用户下一条消息），这段不能是一片静止 —— 用户会以为已经完成（2026-09-28 实拍）。
  // ② 本轮还开着、在等被挪到后台的命令（omp 引擎 19 起，前台命令超过 60 秒被挪到后台、这一轮不结束，跑完在同一轮里接着说）：
  // 只有上面「猫 + 正在思考…」的话，用户不知道其实在等命令（2026-12-17），所以 busy 时也显示。
  const background = view.background.length > 0 && (
    <div key="bg" className="ac-busy-hint ac-bg-hint" role="status">
      <Dango state="bg" size={24} className="ac-orb" />
      <span className="ac-bg-hint-text">
        {view.background.length > 1 ? tr('chat.ml.bgMany', { n: view.background.length }) : tr('chat.ml.bgOne')}
        <span className="ac-bg-hint-label" title={view.background.map((t) => t.label).join('\n')}>
          {view.background[0].label}
        </span>
      </span>
    </div>
  )
  // 加载更早的轮次后补偿滚动位置（提交之后、绘制之前）：内容插在上面，scrollTop 要加上多出来的高度，读到哪还停在哪
  useLayoutEffect(() => {
    const keep = keepRef.current
    const el = scrollRef.current
    if (!keep || !el) return
    keepRef.current = null
    el.scrollTop = keep.top + (el.scrollHeight - keep.height)
  }, [windowStart])
  // 往上翻到「显示更早的对话」那一行附近就自动再加载一段。只在用户离开过底部（following 为假）时才自动：
  // 刚挂载、还没滚到底的瞬间按钮也在视口里，不能被它误触发
  const hasEarlier = !offscreen && renderFrom > 0
  // 窗口起点前移（跟随时新一轮把最旧的一轮挤出去）：让滚动控制器知道随后浏览器锚定造成的位置下调不是用户往上滑（messageScroll.ts）
  const prevRenderFrom = useRef(renderFrom)
  useLayoutEffect(() => {
    if (renderFrom > prevRenderFrom.current) scrollController.current?.expectShift()
    prevRenderFrom.current = renderFrom
  }, [renderFrom])
  useEffect(() => {
    const btn = earlierRef.current
    const root = scrollRef.current
    if (!hasEarlier || !btn || !root) return
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting) && !(scrollController.current?.isFollowing() ?? true)) loadEarlier() },
      { root, rootMargin: '240px 0px 0px 0px' }
    )
    io.observe(btn)
    return () => io.disconnect()
  }, [hasEarlier, loadEarlier])

  return (
    <>{zoomImage && <ImagePopup key={zoomImage.path ?? zoomImage.src.slice(0, 64)} src={zoomImage.src} status={tr('viewer.common.loading')} alt={zoomImage.alt || tr('viewer.imagePreview')} closeLabel={tr('viewer.closeImagePreview')} zoomLabels={zoomLabelsFrom(tr)} onClose={() => setZoomImage(null)} />}
    <div className="ac-messages" onClickCapture={e => {
      const target = e.target
      // 就地展开的控件（带 data-hold-scroll，现有：返回图片的「+N」）：点它的那一下先停掉贴底跟随。
      // 贴底时列表把任何高度增长都当成「新内容到了」往下跟（messageScroll.layout），展开出来的那几行会把刚点的东西顶出原位
      // （历史预览没有滚动控制器，也就没有跟随可停）
      if (scrollController.current && target instanceof Element && target.closest('[data-hold-scroll]')) { scrollController.current.pause(); setAtBottom(false) }
      if (!(target instanceof HTMLImageElement) || !target.closest('.ac-md')) return
      e.preventDefault()
      e.stopPropagation()
      setZoomImage({ src: target.currentSrc || target.src, alt: target.alt })
    }} ref={scrollRef} onScroll={handleScroll} onContextMenu={onContextMenu} onCopy={onCopy}>
      {hasEarlier && (
        <button ref={earlierRef} type="button" className="ac-load-earlier ui-btn ui-btn--ghost ui-btn--sm" data-testid="ac-load-earlier" onClick={loadEarlier}>
          {tr('chat.ml.loadEarlier', { n: renderFrom })}
        </button>
      )}
      {conversationIntro}
      <ReturnedImageNotice notices={view.turns.flatMap(t=>[t.imageNotice,...t.execs.map(e=>e.imageNotice)]).filter((n):n is string=>Boolean(n))}/>
      {/* 消息、停在正文里的协作块、底下那块、占位胶囊是同一个数组：协作块换位置时靠 key 认回来 */}
      {[...view.turns.flatMap((turn, i) => {
        if(i < renderFrom)return []
        const message=
        // 压缩标记不是一条消息，走另一条渲染路径。**在这里分流而不是在
        // MessageTurn 里提前返回**：那个组件顶上有一串 hook，条件返回会违反
        // hook 规则（返回的分支少调几个 hook，React 直接报错）。
        turn.compact ? (
          <CompactDivider key={i} c={turn.compact} />
        ) : turn.team ? (
          // 团队消息卡（P2）：同样在这里分流。「先别投递」只给最新那张上行卡
          <TeamMessageCard key={i} view={turn.team} batches={crewBatches} held={teamHeld} onHold={!historyPreview && turn.team.dir === 'up' && i === lastTeamUpIdx ? onTeamHold : undefined} />
        ) : turn.failure ? (
          // 失败卡片同样在这里分流（理由同上）。按钮只给最新那一轮、且不在忙时 —— 见 FailureCard 文件头
          <Fragment key={i}>
            <FailureCard
              failure={turn.failure}
              onRetry={!historyPreview && i === lastIdx && !view.busy && onRetry ? retryFor(view.turns, i, onRetry) : undefined}
              onPickModel={!historyPreview && i === lastIdx && !view.busy ? openModelPicker : undefined}
              onSwitch={!historyPreview && i === lastIdx && !view.busy && onSwitch ? retryFor(view.turns, i, onSwitch) : undefined}
              agentName={i === lastIdx ? agentName : undefined}
              switchName={switchName}
            />
            {/* 消息兜底：原话退回的说明与按钮挂在失败卡下面（同一轮，见 chatReduce `message.unsent`） */}
            {typeof turn.unsentText === 'string' && <div className="ac-turn ac-turn-assistant">
              <div className="ac-turn-text">{turn.text}</div>
              {onRestoreDraft && <button type="button" className="ac-unsent-recover chat-card-btn is-secondary is-sm" data-tip={tr('chat.ml.restoreTip')} onClick={() => onRestoreDraft(turn.unsentText!)}>{tr('chat.ml.restoreDraft')}</button>}
            </div>}
          </Fragment>
        ) : (
          <MessageTurn
            key={i}
            turn={turn}
            turnIndex={i}
            files={filesForRun(view.turns, i, cwd ?? '', !(i === lastIdx && view.busy))}
            rules={rulesForRun(view.turns, i)}
            live={liveHost && i - renderFrom === liveSlot ? { retry: view.retry, resuming: !!view.resuming, agentBusy: !!view.agentBusy, queued: !!view.dispatch?.queued } : undefined}
            capsuleSlot={capsuleSlots[i - renderFrom]}
            segment={capsuleSlots[i - renderFrom]?.show ? view.turns.slice(renderFrom + capsuleSlots[i - renderFrom].runStart, i + 1) : undefined}
            capsuleOpen={capsuleOpen[renderFrom + (capsuleSlots[i - renderFrom]?.runStart ?? -1)]}
            line={capsuleSlots[i - renderFrom]?.show ? lineButton(i, 'run', !!capsuleOpen[renderFrom + capsuleSlots[i - renderFrom].runStart]?.done) : null}
            onCapsule={(next) => setCapsule(renderFrom + (capsuleSlots[i - renderFrom]?.runStart ?? -1), next)}
            imageGroup={imageGroups[i - renderFrom]}
            onPreviewImage={previewImage}
            cards={askCards.length ? cardsAt[i]?.filter((c) => !lifted(c)) : cardsAt[i]}
            pluginIds={pluginIds}
            approval={i === lastIdx && pendingOnLastTurn ? view.pending : null}
            approvalPos={view.pendingPos}
            permissionMode={view.permissionMode}
            onApprovalDecide={onApprovalDecide}
            leafId={leafId}
            onCardRespond={onCardRespond}
            cardAttach={cardAttach}
            rejectedAttach={rejectedEntryOpen(view.turns, i, view.busy) ? rejectedAttach : undefined}
            onRestoreDraft={onRestoreDraft}
            chipNames={chipNames}
            plugins={plugins}
            onOpenPlugin={onOpenPlugin}
            assistant={assistant}
            roles={roles}
            mentionChats={mentionChats}
            cwd={cwd}
            distill={historyPreview || assistant ? undefined : distill}
          />
        )
        const before = turn.role === 'user' && turn.seq !== undefined ? beforeTurn?.(turn.seq) : null
        return [afterTurn||before?<Fragment key={turn.seq??i}>{before}{message}{afterTurn?.(turn.seq??i)}</Fragment>:message, ...spots.filter((s) => !s.live && s.after === i).map(crewBlock)]
      }), solo, background, dock && crewBlock(dock)]}
      {view.pending && !pendingOnLastTurn && (
        <ApprovalCard
          pending={view.pending}
          position={view.pendingPos ?? SINGLE_APPROVAL}
          permissionMode={view.permissionMode}
          onDecide={(d, s) => onApprovalDecide(view.pending!.approvalId, d, s)}
        />
      )}
      {askCards.length > 0 && <CardList cards={askCards} onRespond={onCardRespond} attach={cardAttach} leafId={leafId} />}
      {tail}
      {!atBottom && (
        <div className="ac-jump-wrap">
          <button type="button" className="ac-jump" data-busy={view.busy || !!dock || undefined} onClick={jumpToLatest}
            aria-label={tr(view.busy ? 'chat.ml.jumpAriaBusy' : 'chat.ml.jumpAria')}>
            {(view.busy || dock) && <i className="ac-jump-dot" aria-hidden="true" />}
            <ChevronDownIcon size={12} />
            <span>{dock ? tr('chat.crew.on', { n: dock.batches.reduce((n, b) => n + b.roles.length, 0) }) : tr(view.busy ? 'chat.ml.jumpLabelBusy' : 'chat.ml.jumpLabel')}</span>
          </button>
        </div>
      )}
      {ctxMenu && (
        <CanvasContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: tr('chat.ml.copy'),
              onClick: () => void copyWithSources(ctxMenu.payload)
            },
            ...(ctxMenu.jev
              ? [{ label: tr('jev.menu.judge'), onClick: () => openJevJudge(ctxMenu.x, ctxMenu.y, 'ai', ctxMenu.text, { leafId }) }]
              : [])
          ]}
        />
      )}
    </div>{line && <ExecTimeline key={line.start} turns={view.turns.slice(line.start, line.end + 1)} live={view.busy && line.end === lastIdx} batches={crewIn(line)}
      plugins={plugins} name={leadName ?? agentName} scroller={scrollRef} onClose={() => setLineAt(null)} />}{!historyPreview && !assistant && <QuestionNavigator turns={view.turns} scrollRef={scrollRef} leafId={leafId} ensureRendered={ensureRendered} onNavigate={() => { scrollController.current?.jumpAway(); setAtBottom(false) }} />}</>
  )
}

/** 「上下文在这里被压缩了」的那道线。
 *
 *  **它的用途是止损，不是报喜**：这条线以上的内容 agent 已经不记得了，
 *  用户必须一眼看见，否则会拿着满屏历史继续追问「你刚才不是说过吗」。
 *  所以文案写的是「不再记得」而不是「已优化」。
 *
 *  token 数拿得到就写出来（「从 100 万压到 3.7 万」比「已压缩」有信息量得多），
 *  拿不到就不写 —— 不编。 */
function CompactDivider({ c }: { c: NonNullable<Turn['compact']> }): JSX.Element {
  const tr = useT()
  const zh = getLang() === 'zh'
  const k = (n: number): string =>
    zh ? (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n)) // i18n-allow: 中文万进位
      : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K' : String(n)
  const nums = c.preTokens > 0 && c.postTokens > 0 ? `${k(c.preTokens)} → ${k(c.postTokens)} token` : ''
  return (
    <div className="ac-compact" role="separator">
      <span className="ac-compact-line" />
      <span className="ac-compact-txt">
        <SemanticIcon kind="compact" size={16} />
        {/* **不知道就说中性的话。** stream 里多数时候不带 trigger，
            默认说成「自动」会把手动压缩说成「上下文满了」—— 编一件没发生的事 */}
        {c.trigger === 'auto'
          ? tr('chat.ml.compactAuto')
          : c.trigger === 'manual'
            ? tr('chat.ml.compactManual')
            : tr('chat.ml.compactUnknown')}
        {c.droppedTurns > 0 && tr('chat.ml.compactDropped', { n: c.droppedTurns })}
        {nums && ` · ${nums}`}
        <em>{tr('chat.ml.compactForgot')}</em>
      </span>
      <span className="ac-compact-line" />
    </div>
  )
}


function MessageTurn({
  cards,
  turn,
  turnIndex,
  files,
  rules,
  live,
  capsuleSlot,
  segment,
  line,
  capsuleOpen,
  onCapsule,
  imageGroup,
  onPreviewImage,
  pluginIds,
  approval,
  approvalPos,
  permissionMode,
  onApprovalDecide,
  leafId,
  onCardRespond,
  cardAttach,
  rejectedAttach,
  onRestoreDraft,
  chipNames,
  plugins,
  onOpenPlugin,
  assistant = false,
  roles,
  mentionChats = NO_CHATS,
  distill,
  cwd
}: {
  /** 用户气泡左侧的「提炼成对话摘要」小钮（见 MessageList 的同名参数）。只对用户轮次有意义 */
  distill?: DistillProps
  /** 个人助理的对话：没有吸顶路标，工具调用画成一行摘要（见 MessageList 的同名参数） */
  /** 助理对话里你的话里的 @标签 按它们画成芯片（MessageList 算好传下来） */
  mentionChats?: readonly MentionChat[]
  assistant?: boolean
  roles?: readonly AgentRole[]
  /** 会话目录：复制消息时，文件引用的相对路径按它认 */
  cwd?: string
  chipNames?: readonly MentionName[]
  plugins?: readonly PluginInfo[]
  onOpenPlugin?: (id: string) => void
  /** 这次回答里摆过的卡（cardPlacement.ts）：只有这次回答的最后一轮拿到，渲染在这一轮的最底部 */
  cards?: ChatCard[]
  turn: Turn
  turnIndex: number
  /** 这次回复（连续几条 assistant 轮）新增、修改的文件，只有最后一轮拿到；显示在整次回复末尾 */
  files?: RunFiles
  /** 同上，这次回复改的规范文件带去了哪（2026-12-22） */
  rules?: import('../../../../shared/rulesSync.ts').RulesSyncNote[]
  /** 这一轮正在进行（view.busy 且是最后一轮）：摘要胶囊换成忙碌形态（猫 + 思考 / 工具 / 重试…，capsuleModel.ts）。不给 = 已结束 */
  live?: { retry: ChatView['retry']; resuming: boolean; agentBusy?: boolean; queued: boolean }
  /** 这一轮在它所属的「一次回答」里负责画那唯一一行摘要（见 capsulePlan）；不给 = 不画 */
  capsuleSlot?: CapsuleSlot
  /** 这一段的全部轮次（算用时要连等用户的那几段一起看）；与 capsuleSlot 同时给 */
  segment?: readonly Turn[]
  /** 「时间线」按钮；这一行不放就是 null */
  line?: JSX.Element | null
  /** 摘要行展开没有（状态在 MessageList，见那边的 capsuleOpen） */
  capsuleOpen?: CapsuleOpen
  onCapsule?: (next: CapsuleOpen) => void
  /** 这一段拿到的全部返回图片（imageGroupPlan）：只有这一段的第一轮拿到，画成一张卡；不给 = 这一轮不画 */
  imageGroup?: ChatImage[]
  /** 点用户消息附件里的图 → 大图预览（MessageList 的 setZoomImage） */
  onPreviewImage?: (v: { path: string; thumb: string; alt: string }) => void
  pluginIds?: readonly string[]
  approval: ChatView['pending']
  approvalPos: ChatView['pendingPos']
  /** Claude 自己报的权限模式：审批卡据此说一行真值（首启 B 期任务 7） */
  permissionMode?: ChatView['permissionMode']
  onApprovalDecide: (approvalId: string, decision: ApprovalDecision, scope: ApprovalScope) => void
  leafId?: string
  onCardRespond?: CardRespond
  /** 征询卡接插件的显示名 / 进行中状态（见 CardView.tsx CardAttachInfo） */
  cardAttach?: CardAttachInfo
  rejectedAttach?: { plugins: readonly AttachablePlugin[]; onAttach: (id: string) => Promise<RejectedAttachResult> }
  onRestoreDraft?: (text: string) => void
}): JSX.Element {
  const tr = useT()
  // 远程子任务卡「丢弃」的确认走应用自己的确认框（危险档）
  const requestConfirm = useStore((s) => s.requestConfirm)
  /** 回复末尾「复制」点过后的 1.2 秒反馈（只在分屏出现的回复操作行，见 .ac-reply-actions） */
  const [copied, setCopied] = useState(false)
  // 正文里的网址/本地路径 → Ctrl+点击可跳。**依赖 turn.text**：流式输出时正文每帧
  // 都在变，不跟着重做的话只有第一帧那部分是可点的
  const mdRef = useRef<HTMLDivElement>(null)
  const hasVisibleExec = turn.role === 'assistant' && turn.execs.some((e) => !isCardTool(e.tool?.name))
  const punctOnlyBody = hasVisibleExec && isPunctOnly(turn.text)
  const bodyText = punctOnlyBody ? '' : turn.text
  const [preview, setPreview] = useState<TurnOutput | null>(null)
  useLinkify(mdRef, bodyText, leafId, cwd, (path) => setPreview(makeOutput(path, {})))
  // 正文里提到的已装插件 → 芯片（在 useLinkify 之后：链接先认出来，芯片跳过链接）。只做助手的回答
  usePluginChips(turn.role === 'assistant' ? mdRef : NO_REF, bodyText, chipNames, plugins, onOpenPlugin)
  // 流式回复里新到的字淡入（useStreamFade.ts）：排在链接化和芯片之后 —— 它要拆文本节点，那两个按单个文本节点匹配。
  // 三个都在绘制前按声明顺序执行（useBeforePaint.ts），这三行的先后别调换。屏外的对话不淡（PaneHiddenContext）
  const paneHidden = useContext(PaneHiddenContext)
  const memoryHost = useMemoryHost()
  useStreamFade(turn.role === 'assistant' ? mdRef : NO_REF, bodyText, turn.role === 'assistant' && !!live && !paneHidden, [chipNames, plugins])
  // 卡片工具（card_*）的执行记录不进工具列表——卡片本身就是结果，留着会重复。能认出工具名的 CLI（Claude / Codex）才过滤；
  // omp 的开始事件里没有工具名，那一行保留（见 docs/reports/2026-10-14-chat-card-protocol-feasibility.html 冲突 #6 / #7）
  const callExecs = turn.role === 'assistant' ? turn.execs.filter((e) => !isCardTool(e.tool?.name)) : turn.execs
  // 插件的调用不再单独画卡（2026-11-20 取消插件执行卡片）：和普通工具一样留在工具列表 / 摘要胶囊里
  const nonPex = callExecs
  // 个人助理的记忆写入（memory_note / memory_forget）成功后合成回复末尾一个「● 记住了 N 条」轻标记，不进工具列表 / 摘要（判据在 memoryMarkOf.ts）
  const memItems = turn.role === 'assistant' ? nonPex.flatMap((e) => { const info = memoryMarkOf(e); return info ? [{ e, info }] : [] }) : []
  // 个人助理存下的文件（assistant_save_file 成功）画成文件卡留在消息流里，点开预览（v2 D17A）；不进工具列表 / 摘要，也不进会话底部「会话文件」（那里只收新增到画板的）
  const fileItems = turn.role === 'assistant' ? nonPex.flatMap((e) => { const file = assistantFileOf(e); return file ? [{ e, file }] : [] }) : []
  // 摘要胶囊统计的是**整段回答**的工具（capsule.execs），不是这一轮自己的 —— 一句「运行了 N 条命令」
  // 要覆盖这次回答里所有轮次的调用（2026-11-06）。过滤规则与逐轮一致：卡片工具 /
  // 记忆标记 / 助理文件各有各的呈现，不进摘要。插件调用进摘要（2026-11-20 起不再画卡）。
  // 成功派出的远程 AI 子任务（remote_task_start）画成子任务卡跟着账本变（云执行机器库第二期）；同样不进摘要，没派出去的照旧留在摘要里
  const remoteItems = turn.role === 'assistant' ? nonPex.flatMap((e) => { const task = remoteTaskOf(e); return task ? [{ e, task }] : [] }) : []
  const capsuleExecs = (capsuleSlot?.execs ?? []).filter((e) =>
    !isCardTool(e.tool?.name) && !memoryMarkOf(e) && !assistantFileOf(e) && !remoteTaskOf(e))
  // 摘要胶囊那一句：每次渲染现算（ExecItem 原地 mutate，见文件头，不许 useMemo）
  const summary = turn.role === 'assistant' && capsuleSlot?.show ? toolSummaryLine(capsuleExecs, tr, plugins) : null
  const aside = !summary && capsuleSlot?.show && capsuleSlot.execs.length > 0 ? toolSummaryLine(capsuleSlot.execs, tr, plugins) : null
  const capsule = turn.role === 'assistant'
    ? capsuleModel({ summary, aside, live: !!live, retry: live?.retry ?? null, resuming: !!live?.resuming, agentBusy: !!live?.agentBusy, queued: !!live?.queued }, tr)
    : null
  // 卡片工具被 CLI 侧拒掉（卡没出来）时的兜底入口：候选取自被拒调用的入参，同一轮多处只取第一处；已经绑定在这条对话上的插件不再列
  const rejected = rejectedAttach && turn.role === 'assistant'
    ? turn.execs.map((e) => ({ e, ids: rejectedCardAttachIds(e).filter((id) => !pluginIds?.includes(id)) })).find((x) => x.ids.length > 0)
    : undefined
  // 认不认得出「它在问你选哪个」。**流式输出时正文每帧都在变**，所以要跟着 text 走；
  // 但识别只在 assistant 轮次上做，用户自己发的话不解析
  // 提问吸顶的两种形态：**在原位**时把话完整摊开（那是用户刚敲的原话，
  // 凭什么只给看两行）；**滚过去之后**收成一行路标，点它能滚回来。
  //
  // 为什么要哨兵：CSS 没有 `:stuck` 伪类，而 IntersectionObserver 直接观察
  // sticky 元素**测不出来** —— 它粘住时相对 root 静止、交叉比例不再变化，
  // 回调根本不触发。所以放一个高度为 0 的探针在它**外面**（放里面会跟着一起
  // 粘住、永远可见），探针滚出容器顶部的那一刻，就是这条开始吸顶的那一刻。
  // 个人助理不吸顶（气泡式对话，窄面板里路标只会挡住正文）：哨兵与路标都不画，下面的观察者也就不启动
  const isUser = turn.role === 'user' && !assistant
  // 用户这条的显示文字：剥掉宿主机读标记与「引用展开段」（refs = 展开段逐条内容，给气泡下的「引用 N」用）
  const userText = useMemo(() => (turn.role === 'user' ? splitUserText(turn.text) : { visible: turn.text, refs: null }), [turn.role, turn.text])
  // 气泡里的芯片：展开段（图片 / 长文本 / 辞典，老历史也有）+ 发送时记下的文件 / 技能 / 插件
  // 机器芯片和输入框一样按正文里的 `@机器名` 现算（machineMentions 同源判据）；助理的气泡不画（助理 @ 只点对话）
  const machineViews = useCloudMachineViews()
  const visibleOf = (u: { visible: string }): string => u.visible
  const userRefs = useMemo(() => {
    if (turn.role !== 'user') return NO_REFS
    const base = bubbleReferences(userText.refs, turn.images, turn.refs)
    const machines = assistant ? NO_REFS : roles ? roleReferences(visibleOf(userText), roles) : machineReferences(visibleOf(userText), machineViews)
    return machines.length ? [...base, ...machines] : base
  }, [turn.role, userText, turn.images, turn.refs, machineViews, roles, assistant])
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const s = sentinelRef.current
    if (!isUser || !signpostEnabled() || !s) return
    const root = s.closest('.ac-messages')
    if (!root) return
    // rootMargin 把顶边上放 1px：滚动位置是小数、边界判定会抖，
    // 差一个像素就在「原位」和「吸顶」之间来回跳，看着像闪烁
    // 判据只有一处，IO 和滚动兜底都用它。
    //
    // **不能只看「不相交」** —— IntersectionObserver 对「滚出顶部」和「还在下方
    // 没滚到」报的是同一件事（都不相交）。只判 !isIntersecting 的话，一屏之外
    // **下方**那些还没读到的提问会被一起判成吸顶：提前收成一行、图片提前隐藏，
    // 滚到它跟前时再弹回原样——那一下又是一次高度突变。
    // 2026-08-23 实测：滚动位置 0% 时，5 条提问里有 4 条被误判成吸顶。
    const compute = (): void => {
      const r = s.getBoundingClientRect()
      setStuck(r.bottom <= root.getBoundingClientRect().top + 1)
    }
    const io = new IntersectionObserver(compute, { root, rootMargin: '1px 0px 0px 0px' })
    io.observe(s)

    // **IO 单独用不够**：它只在相交状态**发生变化**时回调，而
    // `el.scrollTop = el.scrollHeight`（上面那个自动滚到底）是一步到位的跳跃——
    // 哨兵从「下方不相交」直接变成「上方不相交」，布尔值没变，回调根本不触发，
    // 状态就此停在错的那一档。实测：跳着设 scrollTop 时，滚到底也只有第一条亮。
    // 用 debounce 而不是每帧重算：跳跃后内容已经静止，晚 120ms 校正看不出来，
    // 而每帧给每条提问读一次 rect 会在长对话里拖慢滚动。
    let t: number | undefined
    const onScroll = (): void => {
      window.clearTimeout(t)
      t = window.setTimeout(compute, 120)
    }
    root.addEventListener('scroll', onScroll, { passive: true })
    compute()
    return () => {
      io.disconnect()
      root.removeEventListener('scroll', onScroll)
      window.clearTimeout(t)
    }
  }, [isUser])

  return (
    <>
      {isUser && signpostEnabled() && <div ref={sentinelRef} className="ac-stick-sentinel" aria-hidden="true" />}
      {/* 吸顶路标：**零高度 sticky 壳 + 绝对定位的条**，完全不占流。
          
          为什么不能像原来那样「让提问本身 sticky、吸顶时把图片收起来」——
          2026-08-23 在真实样式表上量到的自激振荡：图片一 display:none，
          这条提问的流内高度掉 104px，滚动容器随之变矮，浏览器的滚动锚定
          把 scrollTop 补偿回去，哨兵又回到视野内 → 判定翻回「在原位」→
          图片重现 → 再翻。实测是个稳定极限环：
            top=456 stuck=true  H=2549
            top=560 stuck=false H=2653   ← 无限来回
          一次匀速滚过全程，带图的提问翻转 7 次、不带图的 1 次。
          **状态的后果抵消了状态的成因**，这类环只能靠「让后果不影响成因」来断。
          
          只加 `overflow-anchor: none` 也能不闪（实测翻转降到 1 次），但那只是
          切断反馈路径 —— 高度突变还在，滚动中容器仍出现 6 种高度，表现为内容跳。
          路标改成不占流之后，全程只有 1 种高度（实测），两个毛病一起没。 */}
      {isUser && signpostEnabled() && (
        <div className={`ac-signpost-wrap${stuck ? ' on' : ''}`} aria-hidden={!stuck}>
          <div
            className="ac-signpost"
            role="button"
            tabIndex={stuck ? 0 : -1}
            data-tip={tr('chat.ml.jumpToQuestion')}
            // 滚回**哨兵**而不是路标本身 —— 路标是固定在顶上的覆盖层，
            // scrollIntoView 到它等于原地不动
            onClick={(): void =>
              sentinelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          >
            {userText.visible}
          </div>
        </div>
      )}
      <div className={`ac-turn ac-turn-${turn.role}`} data-question-index={isUser ? turnIndex : undefined}>
      {/* 模型的回答按 Markdown 渲染 —— 它本来就是拿 Markdown 写的（标题、列表、代码块、
          粗体），当纯文本铺开就丢掉了全部层级，长回答会糊成一片。
          复用仓库里那个零依赖渲染器（WikiView / CodeView 同一个）：它**先把所有文本
          转义、再拼自己生成的标签**，所以模型输出里的原始 HTML 一律当纯文本显示 ——
          渲染别人生成的内容，这个性质比功能覆盖更要紧。
          第二个参数是「相对图片路径的基准目录」，对话没有对应的文件，给空串。
          用户自己发的消息保持纯文本：那是他刚敲进输入框的原话，照他写的样子显示才对。 */}
      {/* 助手轮次用 bodyText（已剥过纯标点正文，见上面 punctOnlyBody）；
          用户轮次用那段剥过宿主机读标记的可见正文（CLI 自己注入的通知整条为空）——
          不直接用 turn.text，那段原文可能整条都是机器留给自己看的簿记，不是人说的话。 */}
      {(turn.role === 'assistant' ? bodyText : userText.visible) &&
        (turn.role === 'assistant' ? (
          <>
          <div
            ref={mdRef}
            // **md-view 这个类不能少** —— editor.css 里所有 markdown 样式都写成
            // `.md-view .md-h1` 这种带容器前缀的形式，少了它渲染器生成的类一条都匹配不上，
            // 出来的是浏览器默认样式的裸 HTML（标题巨大、间距全乱）。
            // ac-md 只做对话场景的收紧覆盖，见 agentChat.css。
            className="ac-turn-text ac-md md-view"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(bodyText, '') }}
          />
          {/* 回复操作行（分屏向 Codex 看齐三期）：悬停回复才显；只在分屏下显示（CSS 作用域），画布里整行 display:none */}
          <div className="ac-reply-actions">
            <button type="button" className="ac-reply-copy" data-tip={tr('chat.ml.copy')} aria-label={tr('chat.ml.copy')}
              onClick={() => { void navigator.clipboard.writeText(bodyText); setCopied(true); setTimeout(() => setCopied(false), 1200) }}>
              <CopyIcon size={14} /><span>{copied ? tr('chat.ml.copied') : tr('chat.ml.copy')}</span>
            </button>
          </div>
          </>
        ) : (
          // 提问正文**永远是摊开的原位形态**，不再随吸顶变形 ——
          // 「收成一行」那件事交给上面那个不占流的路标做。
          // 这是高度恒定的前提：这个盒子一旦会变形，振荡就回来了。
          // 引用展开段（`@图片1` 等对照表）是宿主拼给 AI 的：气泡默认只显示用户自己的话（shared/refBlock.ts），点「引用 N」才展开
          <>{((bubble: JSX.Element): JSX.Element => {
            // 气泡左侧两枚小钮：复制整条（2026-11-24，连图片 / 文件 / 引用）+「提炼成对话摘要」（2026-11-19，只在能提炼的气泡旁画——得有稳定序号，时间线靠它跳回来）。
            // 「这句话得有字」不用在这里再判：外层那个显示判断已经保证没字不画气泡（refBlockConsumers.test.ts 还钉着可见文字的引用处数）。
            // 包一层行容器把钮放在气泡**左侧**；助理对话不画钮、结构原样不变（`.ac-turn-user .ac-turn-text` 的后代选择器两种结构都成立）
            if (!isUser) return bubble
            const canDistill = !!distill && typeof turn.seq === 'number'
            const busy = canDistill && distill.busySeq === turn.seq
            // 悬停提示固定是动作名：全局 Tooltip 读的是出现那一刻的 data-tip，跟着状态换文案的话，提炼完了鼠标没挪开它还停在「正在提炼…」。
            // 进行中由转圈表达，读屏名（aria-label）跟着状态变
            return <div className="ac-user-row">
              {/* 复制整条：连图片、文件、引用一起（2026-11-24）。助理对话不画 */}
              <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ac-user-copy" data-testid="ac-user-copy"
                aria-label={tr('chat.ml.copyMessage')} data-tip={copied ? tr('chat.ml.copied') : tr('chat.ml.copyMessage')}
                onClick={() => { copyWithSources({ text: userText.visible, sources: messageSources(userText.visible, userRefs, turn.images, turn.files, cwd ?? '') }).then((ok) => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1200) } }) }}>{copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}</button>
              {canDistill && <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ac-distill" data-testid="ac-distill"
                aria-label={tr(busy ? 'chat.sum.distilling' : 'chat.sum.distill')} data-tip={tr('chat.sum.distill')} aria-busy={busy || undefined}
                disabled={!busy && distill.busySeq !== null}
                onClick={() => { if (distill.busySeq === null) distill.onDistill(turn) }}><SparkleIcon size={14} /></button>}
              {bubble}
            </div>
          })(<div className="ac-turn-text"><UserText text={userText.visible} refs={userRefs} chats={assistant ? mentionChats : undefined} plugins={plugins} onPreviewImage={onPreviewImage} onOpenPlugin={onOpenPlugin} /></div>)}
          {/* 目标对话里这条是助理代用户发的（第一行出处行，stripHostMarkers 已剥）：气泡下方右对齐一行小字；吸顶路标不带（第 3 份，设计 §2.4） */}
          {!punctOnlyBody && assistantSentVia(turn.text) && <div className="ac-sent-by-assistant" data-sent-by-assistant="">{tr('chat.sentByAssistant')}</div>}
          {/* 没提炼成：就在这条气泡下面说（用户刚在这里点的），不弹窗、不进对话流；关掉 / 再点提炼 / 换一段对话就消失 */}
          {distill?.fail && isUser && distill.fail.seq === turn.seq && (
            <Notice tone="error" className="ac-distill-fail" data-testid="ac-distill-fail"
              onDismiss={distill.onDismissFail} dismissLabel={tr('chat.sum.dismiss')}
              actions={distill.fail.action === 'retry'
                ? <button type="button" className="ui-btn ui-btn--sm" disabled={distill.busySeq !== null} onClick={() => distill.onDistill(turn)}>{tr('chat.sum.retry')}</button>
                : distill.fail.action === 'settings'
                  ? <button type="button" className="ui-btn ui-btn--sm" onClick={distill.onOpenSettings}>{tr('chat.sum.openSettings')}</button>
                  : undefined}>
              {distill.fail.text}
            </Notice>
          )}</>
        ))}
      {/* 附件：气泡**正下方独立一行**的简易图标（UserAttachments.tsx），走文档流、不压任何东西；发给 CLI 的始终是磁盘路径，这里只是让你看见自己发了什么。
          放在发送者标注之后：标注是气泡的一部分（紧贴气泡下沿），附件行是再下面一行 */}
      {turn.role === 'user' && ((turn.images?.length ?? 0) > 0 || (turn.files?.length ?? 0) > 0 || (userText.refs?.length ?? 0) > 0) && onPreviewImage && (
        <UserAttachments images={turn.images} files={turn.files} refs={userText.refs} onPreview={onPreviewImage} />
      )}
      {approval && (
        <ApprovalCard pending={approval} position={approvalPos ?? SINGLE_APPROVAL} permissionMode={permissionMode} onDecide={(d, s) => onApprovalDecide(approval!.approvalId, d, s)} />
      )}
      {turn.role === 'assistant' && <>
        {/* 一段一张图片卡（2026-11-26）：这一段里回答正文带的图 + 各次工具调用拿到的图，归组见 imageGroups.ts。
            原来是每次调用各一张卡 —— 连着读三张截图就叠三张「1 张」的卡 */}
        <ReturnedImages images={imageGroup} />
        {/* 团队房间的私密调用不并进上面那张卡：图要留在自己带遮蔽标记的子树里，截图 / 快照时才遮得住 */}
        {turn.execs.filter((item) => item.roomTaskPrivate === true && hasExecMedia(item)).map(item => <div key={item.execId} data-room-task-private="">
          <ReturnedImages images={item.images} roomTaskPrivate />
        </div>)}
      </>}
      {fileItems.map(({ e, file }) => <AssistantFileCard key={e.execId} file={file} />)}
      {remoteItems.map(({ e, task }) => <RemoteTaskCard key={e.execId} task={task} requestConfirm={requestConfirm} />)}
      {/* 流式时新的记录只会往后追加，撤销状态按下标记着不乱 */}
      {memItems.length > 0 && <MemoryMark marks={memItems.map((x) => x.info)} />}
      {/* 这一轮宿主拼进消息的记忆（turn.memoryUsed，统一记忆第一期）：一行「用到 N 条记忆」默认收起，点一条去记忆页（助理 / Bot 按 memoryHost） */}
      {turn.role === 'assistant' && !!turn.memoryUsed?.length && <MemoryUsedFold used={turn.memoryUsed} onOpen={memoryHost.open} />}
      {/* 工具调用 = 一行弱化的摘要（ExecRun.tsx）：进行中自动展开成时间线、最多五行，做完收成一句 */}
      {capsule && segment && <ExecRun model={capsule} turns={segment} execs={capsuleExecs} live={!!live} assistant={assistant} open={capsuleOpen} onOpen={onCapsule}
        leafId={leafId} pluginIds={pluginIds} plugins={plugins} extra={line} />}
      {rejected && rejectedAttach && <CardRejectedAttach ids={rejected.ids} plugins={rejectedAttach.plugins} execId={rejected.e.execId} onAttach={rejectedAttach.onAttach} />}
      {turn.role === 'assistant' && <ToolCards execs={turn.execs.filter(e => e.roomTaskPrivate !== true)} assistant={assistant} />}
      {typeof turn.unsentText === 'string' && onRestoreDraft && <button type="button" className="ac-unsent-recover chat-card-btn is-secondary is-sm" data-tip={tr('chat.ml.restoreTip')} onClick={() => onRestoreDraft(turn.unsentText!)}>{tr('chat.ml.restoreDraft')}</button>}
      {turn.role === 'assistant' && files && <TurnFiles files={files} onOpen={setPreview} />}
      {preview && <ReplyPreview output={preview} leafId={leafId} onClose={() => setPreview(null)} />}
      {turn.role === 'assistant' && rules && <RulesSyncNotes notes={rules} />}
      {turn.role === 'assistant' && <CardList cards={cards} onRespond={onCardRespond} attach={cardAttach} leafId={leafId} />}

      </div>
    </>
  )
}
