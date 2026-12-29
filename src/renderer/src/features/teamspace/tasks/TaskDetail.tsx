import { RoomSendEntry } from './RoomSendEntry.tsx'
import { reviewDraftIntent } from './reviewDraftAdoption.ts'
import type { ReviewDraftOpenIntent } from '../../../../../shared/roomReviewDraft.ts'
// 任务详情：面板里的第二个视图（返回列表 / 状态 / 关闭记录 / 时间线（当前一轮交付可批注） + 说明两个页签 / 评论输入 / 动作栏）。
// 权限与「能不能点」全部来自 shared/roomTasks.ts 的 taskPerms / canEditEntry / canWithdrawEntry（和房主校验同源）；离线时置灰并说明。
// 终态（已完成 / 已关闭）整页只读，标「已留痕」，没有动作区也没有评论输入（只有房主能「撤回内容」，留可见占位，D85）。
// 并行动作各用自己的 formKey（开始 / 撤回内容 / 评论 / 每条评论的编辑与撤回），attempt 互不覆盖。
// 待验收时「去验收」是唯一主按钮（动作栏与末尾节点同一份 mainButtons），点它打开验收弹窗 ReviewDialog；验收 / 退回只在弹窗里（b1v）。
import { memberNameOf } from '../teamViewModel.ts'
import { taskEntryIntent } from './taskEntryIntent.ts'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  TASK_LIMITS, isResolved, isTerminal, suggestTalk, taskPerms,
  type Task, type TaskAnchor, type TaskEntry
} from '../../../../../shared/roomTasks.ts'
import { cpLen } from '../../../../../shared/roomCards.ts'
import { useLang, useT } from '../../../i18n.ts'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../../ui/CanvasContextMenu'
import { ChevronDownIcon, ChevronLeftIcon, CloseIcon, MoreIcon } from '../../../ui/Icons'
import { Notice } from '../../../ui/Notice'
import { Avatar } from '../TeamStack.tsx'
import { RoleChip } from '../RoleChip.tsx'
import { TeamConfirm } from '../TeamConfirm.tsx'
import { DeliverForm, ReasonForm } from './TaskForms.tsx'
import { AnnotationBatch } from './AnnotationBatch.tsx'
import { addAnnotationDraft, annotationDrafts, annotationDraftRevision, subscribeAnnotationDrafts, draftsKey } from './annotationDrafts.ts'
import { MetadataView } from './TaskMetadata.tsx'
import { LocalTaskDraftPreview } from './LocalTaskDraftPreview.tsx'
import { canGoReview, seenKey } from './goReviewModel.ts'
import { GoReview } from './GoReview.tsx'
import { ReviewDialog } from './ReviewDialog.tsx'
import { deliveryRoundsOf, reviewIntent, reviewOpenRound, viewDeliveryRound } from './reviewModel.ts'
import { TaskRefs } from './TaskRefs.tsx'
import { MarkTag, TaskMarks } from './TaskMarks.tsx'
import { TURN_MARK, provenanceMarksOf, entryMarksOf, headMarksOf, identityMarksOf } from './taskMarksModel.ts'
import { closeTaskPanel } from './taskPanelActions.ts'
import { buildCommentMsg, checkComment, clearDraft, draftKey, getDraft, setDraft, type ReasonKind } from './taskFormModel.ts'
import { closeEntryOf, deadKeyOf, defaultImportPicks, detailActions, editState, firstError, importable, isSendChord, livePicks, nextTabIndex, openAskIds, resultMode, timelineOf, type CommentDraft } from './taskDetailModel.ts'
import { errorParams, useTaskAction } from './taskOps.ts'
import { CLOSE_REASON_KEYS, briefView, canWriteTasks, canWriteTasksNow, detailAccess, dueHint, dueHintText, errorKey, formatWhen, type TaskErrorLike, type TaskMember, type TaskPerspective } from './tasksModel.ts'
import { HandoffNote, ImportBar, ImportedChip, useHandoff } from './TaskHandoff.tsx'
import { AnchorChip, AnchorQuote, AnchorableText, ConfirmBar, ResolvedLine } from './TaskComments.tsx'
import { boldParts, dayLabel, relWhen, timelineRows, weightOf, type Part, type RelWhen } from './timelineModel.ts'
import { NEXT, confirmIdsOf, cycleTurn, entryEmphasisOf, entryTurnOf, firstTargetOf, nextModeOf, nextStepOf, pendingForMeItems, stepIsMine, turnBarOf, type NextStep, type TurnKind } from './turnModel.ts'
import { ConfirmList } from './TaskConfirmList.tsx'
import { filterCounts, isFolded, passesFilter, pickableIds, type AnchorPick, type CommentFilter } from './taskAnchorModel.ts'
import { canCommentNow, entryActsOf, hasTasks2a, showCommentBox } from './tasksModel.ts'

/** 跳转高亮停留多久后自动消失（只是去掉描边 / 底色，没有动画，减弱动效下同样不闪） */
const HL_MS = 2400

/** 跳转高亮：文字锚的码点区间、说明 / 当前交付里的第 index 个引用，或时间线里的某条 */
type Hl = { field: 'brief' | 'delivery'; start: number; end: number } | { ref: 'brief' | 'delivery'; index: number } | { entry: string } | { next: true } | null

type DetailTab = 'timeline' | 'brief'

/** 相对时间（「n 分钟前」）要能自己刷新：详情开着时每分钟重渲染一次（只在本组件内，不新增全局订阅） */
function useMinuteTick(): void {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => clearInterval(id)
  }, [])
}

/** 条目旁短时间的文字（relWhen 的词典落地） */
function relText(t: ReturnType<typeof useT>, r: RelWhen): string {
  if (r.key === 'hm') return r.text
  if (r.key === 'now') return t('teamTasks.when.now')
  return t(r.key === 'min' ? 'teamTasks.when.min' : 'teamTasks.when.hr', { n: r.n })
}

/** 面板里瞬时滚到元素：考虑 sticky 头（返回列表 + 待你处理汇总条）的高度，不移动焦点、无动画；不在面板里就退回 scrollIntoView */
const REVEAL_PAD = 8
function revealInSheet(root: HTMLElement | null, el: Element | null): void {
  if (!root || !el) return
  const box = el.closest<HTMLElement>('.tk-sheet-body')
  if (!box) { el.scrollIntoView({ block: 'nearest' }); return }
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect()
  const top = Math.max(b.top, root.querySelector('.tk-sticky')?.getBoundingClientRect().bottom ?? b.top)
  if (r.top < top + REVEAL_PAD) box.scrollTop -= top + REVEAL_PAD - r.top
  else if (r.bottom > b.bottom - REVEAL_PAD) box.scrollTop += Math.min(r.bottom - b.bottom + REVEAL_PAD, r.top - top - REVEAL_PAD)
}
/** 打开详情那一刻的自动滚（b1 Task 9 修复）：只按 revealInSheet 滚，目标在视口底下露一截时会把标题 / 身份行顶进 sticky 汇总条底下（压住一半）。
 *  这里先算「标题不被 sticky 盖住」最多还能滚多少（room = 详情头顶 − sticky 底）：
 *  ① 目标整块露出所需的滚动量 ≤ room → 照滚（标题与目标都完整可见）；
 *  ② 滚 room 之后目标至少露出 REVEAL_PEEK → 只滚 room（标题留着，目标开头已在视野里，用户顺着往下看）；
 *  ③ 否则目标离得太远 → 同 revealInSheet 把目标露出来；这时详情头若还剩半截压在 sticky 底下，就多滚到详情头整个过去（目标顶不越过 sticky 底），不留「切掉一半的标题」。 */
const REVEAL_PEEK = REVEAL_PAD * 4
function revealOnOpen(root: HTMLElement | null, el: Element | null): void {
  const box = el?.closest<HTMLElement>('.tk-sheet-body')
  const head = root?.querySelector('.tk-d-head')
  if (!root || !el || !box || !head) { revealInSheet(root, el); return }
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), h = head.getBoundingClientRect()
  const top = Math.max(b.top, root.querySelector('.tk-sticky')?.getBoundingClientRect().bottom ?? b.top)
  const need = r.bottom - b.bottom + REVEAL_PAD
  if (r.top < top || need <= 0) { revealInSheet(root, el); return }
  const room = Math.max(0, h.top - top)
  const maxUp = r.top - top - REVEAL_PAD // 再多滚，目标顶就进 sticky 底下了
  if (need <= room) { box.scrollTop += need; return }
  if (r.top - room <= b.bottom - REVEAL_PEEK) { box.scrollTop += room; return }
  const s = Math.min(need, maxUp)
  box.scrollTop += h.bottom - s > top ? Math.min(Math.max(s, h.bottom - top), maxUp) : s
}
/** 跳转目标（条目 id 或下一步节点）对应的元素 */
const targetEl = (root: HTMLElement | null, target: string): Element | null =>
  root?.querySelector(target === NEXT ? '[data-tk-nextstep]' : `[data-tk-entry="${CSS.escape(target)}"]`) ?? null
const inSheetView = (root: HTMLElement | null, el: Element | null): boolean => {
  const box = el?.closest('.tk-sheet-body')
  if (!root || !el || !box) return true
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect()
  const top = root.querySelector('.tk-sticky')?.getBoundingClientRect().bottom ?? b.top
  return r.top >= top && r.bottom <= b.bottom
}

/** 事件行文字：名字加粗（<b>），词条原文不变 */
function PartsText({ parts }: { parts: Part[] }): JSX.Element {
  return <>{parts.map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : <span key={i}>{p.text}</span>))}</>
}

function ErrorBar({ code }: { code: TaskErrorLike | null }): JSX.Element | null {
  const t = useT()
  if (!code) return null
  return <Notice tone="error" data-tk-error={code}>{t(errorKey(code), errorParams(code))}</Notice>
}

export function TaskDetail({ spaceId, task, members, persp, onBack, onClose }: {
  spaceId: string; task: Task; members: TaskMember[]; persp: TaskPerspective; onBack: () => void
  /** ✕：面板层的 requestClose（有未发评论草稿先确认）；不传就直接关面板 */
  onClose?: () => void
}): JSX.Element {
  const t = useT()
  const lang = useLang()
  const [tab, setTab] = useState<DetailTab>('timeline')
  useMinuteTick()
  const [form, setForm] = useState<ReasonKind | 'deliver' | null>(null)
  const [ask, setAsk] = useState<'brief' | 'delivery' | null>(null)
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const me = useMemo(() => ({ id: persp.me, role: persp.role }), [persp.me, persp.role])
  const perms = taskPerms(task, me)
  const reviewer = canGoReview(task, me)
  const writable = canWriteTasksNow(persp)
  const terminal = isTerminal(task.state)
  const openAsk = openAskIds(task)
  const access = detailAccess(task, persp)
  const bv = briefView(task)
  // 并行动作：不同 formKey，互不踩 attempt；没有草稿的动作其 key 只用来隔离 attempt，成功后 clearDraft 一并清
  // 验收不在这里：弹窗 ReviewDialog 用同一个 formKey（accept:${taskId}）自己发
  const kStart = draftKey(spaceId, `start:${task.id}`)
  const kRedact = draftKey(spaceId, `redact:${task.id}`)
  const start = useTaskAction(spaceId, kStart)
  const redact = useTaskAction(spaceId, kRedact)
  const anyBusy = start.busy || redact.busy
  const actError = firstError(start.error, redact.error)
  const clearErrors = (): void => { start.clearError(); redact.clearError() }
  const tabs = ['timeline', 'brief'] as const
  const nameOf = (id: string, fallback: string): string => {
    if (id === 'system') return t('teamTasks.system')
    if (id === persp.me) return t('teamTasks.you')
    const m = members.find((x) => x.id === id)
    return m ? memberNameOf(m, t) : fallback || t('teamTasks.someone')
  }
  const colorOf = (id: string): TaskMember['color'] => members.find((x) => x.id === id)?.color ?? 'blue'
  const now = Date.now()
  const due = dueHint(task.due, now)
  const dueTx = due ? dueHintText(due, task.due, now, lang) : null
  const idm = identityMarksOf(task, members)
  const closeEntry = closeEntryOf(task)
  const result = resultMode(task)
  const acts = detailActions(perms)
  // 2a「交给我的 agent」：只有接活人本人且角色可写；进行中（含被退回后）离线也能用（文字来自本机镜像）
  const ho = useHandoff(spaceId, task.id)
  const mine = persp.me === task.assignee && canWriteTasks(persp)
  const canHandoff = mine && task.state === 'doing'
  // 勾选批注导入：只服务接活人、任务非终态；null = 不在选择模式（离开详情 / 切任务即退出，不存）
  const canImport = mine && !terminal
  const [picks, setPicks] = useState<Set<string> | null>(null)
  const hasComments = task.entries.some(importable)
  // 2a 锚点与确认：房主 taskCaps ≥ 2 才出现；能批注 = 能评论（评论框可见）且任务在途
  const caps2a = hasTasks2a(persp)
  const commentNow = canCommentNow(persp)
  const canAnchor = caps2a && perms.comment && showCommentBox(persp) && !terminal
  const kComment = draftKey(spaceId, `comment:${task.id}`)
  const [pick, setPickState] = useState<AnchorPick | null>(() => getDraft<CommentDraft>(kComment)?.anchor ?? null)
  const rootRef = useRef<HTMLDivElement>(null)
  const setPick = (p: AnchorPick | null): void => {
    setPickState(p)
    setDraft(kComment, { ...(getDraft<CommentDraft>(kComment) ?? { text: '', ask: false }), anchor: p })
    if (p) requestAnimationFrame(() => rootRef.current?.querySelector<HTMLTextAreaElement>('[data-tk-comment-box] textarea')?.focus())
  }
  const [hl, setHl] = useState<Hl>(null)
  const [filter, setFilter] = useState<CommentFilter>('all')
  const counts = filterCounts(task, persp.me)
  // 轮到我处理（turnModel）：评论卡强调 / 末尾下一步 / 顶部汇总条；口径只来自 shared（taskPerms / canConfirmEntry / openAskIds）
  // 分两档：第一档（开始 / 交付 / 验收 / 回复）在时间线里强调、汇总条逐条跳；第二档（确认）只在汇总条「确认 N」里展开成紧凑列表
  const turnItems = pendingForMeItems(task, me, caps2a)
  const bar = turnBarOf(turnItems)
  const targets = bar.targets
  const confirmIds = confirmIdsOf(turnItems)
  const step = nextStepOf(task)
  const stepMine = stepIsMine(task, me, step)
  const nextMode = nextModeOf(task, me, turnItems)
  const [turnAt, setTurnAt] = useState(-1)
  const [listOpen, setListOpen] = useState(false)
  const listId = `tk-cl-${task.id}`
  const jumpTo = (target: string): void => {
    setTab('timeline'); setFilter('all')
    const i = targets.indexOf(target)
    if (i >= 0) setTurnAt(i)
    setHl(target === NEXT ? { next: true } : { entry: target })
  }
  // 打开详情时：第一处待处理不在视口里就瞬时滚过去一次（只在打开那一刻；不抢焦点）。标记在 rAF 里置，StrictMode 的二次 effect 不会吞掉它
  const autoScrolled = useRef(false)
  useEffect(() => {
    const first = targets[0]
    if (autoScrolled.current || !first) return
    const id = requestAnimationFrame(() => {
      autoScrolled.current = true
      const el = targetEl(rootRef.current, first)
      if (!inSheetView(rootRef.current, el)) revealOnOpen(rootRef.current, el)
    })
    return () => cancelAnimationFrame(id)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- 只在打开时一次
  useEffect(() => {
    if (!hl) return
    const id = requestAnimationFrame(() => revealInSheet(rootRef.current, rootRef.current?.querySelector('[data-tk-hl]') ?? null))
    const off = setTimeout(() => setHl(null), HL_MS)
    return () => { cancelAnimationFrame(id); clearTimeout(off) }
  }, [hl, tab])
  // 已解决评论的折叠：本次详情里点开过的 id（切任务即清，TaskDetail key={task.id}）
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const setOpen = (id: string, on: boolean): void => {
    setOpened((cur) => { const n = new Set(cur); if (on) n.add(id); else n.delete(id); return n })
    // 折回去就看不见勾选框了：顺手取消勾选，「已选 n」只数看得见的
    if (!on) setPicks((cur) => { if (!cur || !cur.has(id)) return cur; const n = new Set(cur); n.delete(id); return n })
  }
  const entryIntentVersion = useSyncExternalStore(taskEntryIntent.subscribe, taskEntryIntent.version)
  useEffect(() => {
    const entry = taskEntryIntent.take(spaceId, task.id, Date.now())
    if (!entry || !task.entries.some((e) => e.id === entry)) return
    setTab('timeline'); setFilter('all')
    setOpened((cur) => new Set([...cur, entry]))
    setHl({ entry })
  }, [entryIntentVersion, spaceId, task.id])
  // 勾选只算此刻有勾选框的（过滤后可见、活评论、没折叠）
  const pickable = pickableIds(task, persp.me, filter, caps2a, opened)
  const shownPicks = picks ? new Set([...picks].filter((id) => pickable.has(id))) : null
  const deliverOf = (round: number | undefined): TaskEntry | undefined => task.entries.find((x) => x.kind === 'deliver' && x.round === round)
  /** 点引文跳过去：ok 的文字锚在当前文本里高亮（当前一轮交付在时间线那条交付条目里：先切时间线并清过滤）；已失效的旧一轮交付跳到时间线里那条交付（原文，位置仍对） */
  const jump = (a: TaskAnchor, st: 'ok' | 'stale'): void => {
    if (a.kind === 'whole') return
    if (a.kind === 'text') {
      if (st === 'ok') {
        if (a.field === 'brief') setTab('brief')
        else { setTab('timeline'); setFilter('all') }
        setHl({ field: a.field, start: a.start, end: a.end }); return
      }
      const d = deliverOf(a.round)
      if (d) { setTab('timeline'); setFilter('all'); setHl({ entry: d.id }) }
      return
    }
    if (a.target === 'entry') { setTab('timeline'); setFilter('all'); setHl({ entry: a.entry }); return }
    if (a.target === 'brief-ref') { setTab('brief'); setHl({ ref: 'brief', index: a.index }); return }
    if (st === 'ok') { setTab('timeline'); setFilter('all'); setHl({ ref: 'delivery', index: a.index }); return } // 当前一轮交付在时间线那条交付条目里
    const d = deliverOf(a.round)
    if (d) { setTab('timeline'); setFilter('all'); setHl({ entry: d.id }) }
  }
  const hlText = (field: 'brief' | 'delivery'): { start: number; end: number } | null => (hl && 'field' in hl && hl.field === field ? hl : null)
  const hlRef = (from: 'brief' | 'delivery'): number | undefined => (hl && 'ref' in hl && hl.ref === from ? hl.index : undefined)
  const entryPick = (id: string): AnchorPick => ({ wire: { kind: 'item', target: 'entry', entry: id }, quote: '' })
  // 当前一轮交付（= task.delivery 那一轮）对应的时间线条目：它的正文换成可批注的交付文字 + 可打开 / 可批注的引用（主进程按 delivery.refs 下标开）
  const currentDeliverId = deliveryRoundsOf(task).find((r) => r.current)?.entryId
  // 验收弹窗（ReviewDialog，portal 到 body）：钉住某一轮；actable = 打开那一刻能不能验收（弹窗据此判「已过时」）。
  // 「打开哪一轮」只经 reviewOpenRound（current 那一轮；旧数据缺 round 时是序号，别用 delivery.round）
  const [review, setReview] = useState<{ round: number; actable: boolean; adoption?: ReviewDraftOpenIntent } | null>(null)
  const openReview = (round: number): void => setReview(previous => previous ?? { round, actable: canGoReview(task, me) && reviewOpenRound(task) === round })
  // 列表/对话按钮条先登记一次性意图；订阅使详情已挂载时再次点也能弹窗。
  // 仍按任务 id 绑定、3秒内消费且重查权限；绝不自动验收。
  const reviewIntentVersion = useSyncExternalStore(reviewIntent.subscribe, reviewIntent.version)
  useEffect(() => {
    if (reviewIntent.take(spaceId, task.id, Date.now()) && canGoReview(task, me)) { const r = reviewOpenRound(task); if (r !== null) openReview(r) }
  }, [reviewIntentVersion, spaceId, task.id]) // eslint-disable-line react-hooks/exhaustive-deps -- 只消费新的意图，不因任务更新重复打开
  const draftIntentVersion = useSyncExternalStore(reviewDraftIntent.subscribe, reviewDraftIntent.version)
  useEffect(() => {
    const intent = reviewDraftIntent.take(spaceId, task.id, Date.now())
    if (intent && intent.round === reviewOpenRound(task) && canGoReview(task, me)) {
      // A newer/late intent cannot replace an already-open human dialog or its edited reason.
      setReview(previous => previous ?? { round: intent.round, actable: true, adoption: intent })
    }
  }, [draftIntentVersion, spaceId, task.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // 验收 / 退回成功：关弹窗 → 时间线、过滤回全部、高亮末尾节点（已完成 / 等待对方交付）→ 焦点给详情标题（触发钮已随动作区消失）
  const landAfterReview = (): void => {
    setReview(null); setTab('timeline'); setFilter('all'); setHl({ next: true })
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('.tk-d-title')?.focus({ preventScroll: true }))
  }
  // ×、遮罩、Esc 关闭：触发钮还在时 useFocusTrap 已把焦点还给它，这里不抢；焦点掉到 body（列表行来的 / 触发钮已卸载）→ 动作栏的「去验收」，没有就给标题
  const closeReview = (): void => {
    setReview(null)
    requestAnimationFrame(() => {
      const a = document.activeElement
      if (a && a !== document.body) return
      (rootRef.current?.querySelector<HTMLElement>('[data-tk-go-review="bar"]') ?? rootRef.current?.querySelector<HTMLElement>('.tk-d-title'))?.focus({ preventScroll: true })
    })
  }
  const currentDelivery = (d: NonNullable<Task['delivery']>): JSX.Element => (d.redacted
    ? <p className="tk-redacted">{t('teamTasks.tl.redacted')}</p>
    : <>
      <AnchorableText text={d.summary} field="delivery" round={d.round} canAnchor={canAnchor} hl={hlText('delivery')} onPick={setPick} className="tk-e-t tk-res-sum" />
      <TaskRefs refs={d.refs} spaceId={spaceId} open={{ taskId: task.id, from: 'delivery', seenKey: reviewer ? (i) => seenKey(d, i) : undefined }} hl={hlRef('delivery')}
        onAnchor={canAnchor ? (i) => setPick({ wire: { kind: 'item', target: 'delivery-ref', index: i, round: d.round }, quote: '' }) : undefined} />
    </>)

  const goto = (k: ReasonKind | 'deliver'): void => { clearErrors(); setForm(k) }
  const doStart = (): void => {
    clearErrors()
    void start.run((id) => ({ id, type: 'start', task: task.id, payload: {} }), () => clearDraft(kStart))
  }
  const doRedact = (target: 'brief' | 'delivery'): void => {
    clearErrors()
    void redact.run((id) => ({ id, type: 'redact', task: task.id, payload: { target } }), () => { clearDraft(kRedact); setAsk(null) })
  }

  const rows = timelineRows(timelineOf(task).filter((e) => passesFilter(task, e, persp.me, filter)))
  const menuItems: CanvasMenuItem[] = []
  if (perms.redact && task.brief !== '' && task.brief !== null && !task.briefRedacted) menuItems.push({ label: t('teamTasks.redact.brief'), danger: true, onClick: () => { clearErrors(); setAsk('brief') } })
  if (perms.redact && task.delivery && !task.delivery.redacted) menuItems.push({ label: t('teamTasks.redact.delivery'), danger: true, onClick: () => { clearErrors(); setAsk('delivery') } })

  const offlineHintId = `tk-off-${task.id}`
  // 动作按钮只有这一份：底部动作栏（data-tk-act）与时间线末尾「轮到你」卡（data-tk-next-act）同源——同一组权限、同一批 useTaskAction / 表单入口
  type ActAttr = 'data-tk-act' | 'data-tk-next-act'
  const btn = (a: (typeof acts.main)[number], cls: string, onClick: () => void, busy = false, attr: ActAttr = 'data-tk-act'): JSX.Element => (
    <button key={a} type="button" className={`ui-btn ui-btn--sm ${cls}`} disabled={!writable || anyBusy || busy} aria-describedby={!writable ? offlineHintId : undefined}
      {...{ [attr]: a }} onClick={onClick}>{t(`teamTasks.act.${a}` as 'teamTasks.act.start')}</button>
  )
  const mainButtons = (attr: ActAttr): Array<JSX.Element | undefined> => acts.main.map((a) => {
    switch (a) {
      case 'start': return (
        <span key="start" className="tk-accept">
          {mine && <button type="button" className={`ui-btn ui-btn--sm ui-btn--primary${ho.busy === 'start' ? ' is-loading' : ''}`} disabled={!writable || anyBusy || ho.locked} aria-busy={ho.busy === 'start' || undefined}
            aria-describedby={!writable ? offlineHintId : undefined} {...{ [attr]: 'startHandoff' }} onClick={() => { clearErrors(); void ho.run('start') }}>{t('teamTasks.act.startHandoff')}</button>}
          <button type="button" className={`ui-btn ui-btn--sm${mine ? '' : ' ui-btn--primary'}`} disabled={!writable || anyBusy || start.busy || ho.locked}
            aria-describedby={!writable ? offlineHintId : undefined} {...{ [attr]: 'start' }} onClick={doStart}>{t(mine ? 'teamTasks.act.startOnly' : 'teamTasks.act.start')}</button>
        </span>
      )
      case 'decline': return btn(a, '', () => goto('decline'), false, attr)
      case 'deliver': return btn(a, 'ui-btn--primary', () => { goto('deliver'); if (attr === 'data-tk-next-act') revealForm() }, false, attr)
      case 'abandon': return btn(a, '', () => goto('abandon'), false, attr)
      // 待验收时唯一的主按钮：打开验收弹窗（离线不置灰——查看不需要在线，弹窗里的验收 / 退回再按离线置灰）
      case 'review': return <GoReview key="review" spaceId={spaceId} task={task} persp={persp} attr={attr} onOpen={() => { clearErrors(); const r = reviewOpenRound(task); if (r !== null) openReview(r) }} />
    }
  })
  // 从「轮到你」卡点开交付 / 退回表单：表单在底部动作区，瞬时滚过去（不移动焦点）
  const revealForm = (): void => { requestAnimationFrame(() => revealInSheet(rootRef.current, rootRef.current?.querySelector('[data-tk-actions]') ?? null)) }
  // 「回复」：只聚焦评论框（能批注时顺手锚在这条提问上），绝不发送
  const reply = (id: string): void => {
    if (canAnchor) { setPick(entryPick(id)); return }
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLTextAreaElement>('[data-tk-comment-box] textarea')?.focus())
  }
  const turnLabel = (k: TurnKind, n: number): string => t(`teamTasks.turn.k.${k}` as 'teamTasks.turn.k.reply', { n })

  return (
    <div ref={rootRef} className="tk-detail" data-tk-detail={task.id} data-tk-detail-state={task.state}>
      <div className="tk-sticky">
      <div className="tk-back-row">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onBack} data-tk-back><ChevronLeftIcon size={14} />{t('teamTasks.back')}</button>
        <span className="tk-grow" />
        {terminal && <span className="ui-chip tk-lock" data-tk-locked>{t('teamTasks.locked')}</span>}
        {menuItems.length > 0 && (
          <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.menu.more')} aria-haspopup="menu" disabled={!writable || anyBusy} data-tk-menu
            onClick={(e) => setMenu(menuBelow(e.currentTarget))}><MoreIcon size={14} /></button>
        )}
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.close')} onClick={onClose ?? closeTaskPanel} data-tk-close><CloseIcon size={14} /></button>
      </div>
      {/* 待你处理汇总条：只在有待处理项时出现。第一档芯片跳到这一类的第一处，上一个 / 下一个只在第一档目标间循环（跳转高亮沿用 data-tk-hl）；
          确认类合并成一个「确认 N」芯片（不强调色），点开下方的紧凑确认列表（aria-expanded / aria-controls）。只剩确认时整条降成低调样式（is-quiet） */}
      {turnItems.length > 0 && (
        <div className={`tk-turnbar${bar.decide.length === 0 ? ' is-quiet' : ''}`} role="group" aria-label={t('teamTasks.turn.label')} data-tk-turnbar={turnItems.length}>
          <span className="tk-turnbar-t" role="status">{bar.decide.length === 0 ? t('teamTasks.cl.bar', { n: bar.confirm }) : t('teamTasks.turn.bar', { n: turnItems.length })}</span>
          {bar.decide.map((c) => (
            <button key={c.kind} type="button" className="ui-chip ui-chip--accent tk-turn-c" data-tk-turn-chip={c.kind}
              onClick={() => { const x = firstTargetOf(turnItems, c.kind); if (x) jumpTo(x) }}>{turnLabel(c.kind, c.n)}</button>
          ))}
          {bar.confirm > 0 && (
            <button type="button" className="ui-chip tk-turn-c tk-turn-cf" aria-expanded={listOpen} aria-controls={listId} data-tk-turn-chip="confirm" data-tk-turnbar-confirm={bar.confirm}
              onClick={() => setListOpen((v) => !v)}>{turnLabel('confirm', bar.confirm)}<ChevronDownIcon size={12} /></button>
          )}
          <span className="tk-grow" />
          {targets.length > 1 && <>
            <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost tk-turn-prev" aria-label={t('teamTasks.turn.prev')} data-tk-turn-prev
              onClick={() => { const i = cycleTurn(turnAt, targets.length, -1); if (i >= 0) jumpTo(targets[i]) }}><ChevronDownIcon size={14} /></button>
            <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.turn.next')} data-tk-turn-next
              onClick={() => { const i = cycleTurn(turnAt, targets.length, 1); if (i >= 0) jumpTo(targets[i]) }}><ChevronDownIcon size={14} /></button>
          </>}
          {bar.confirm > 0 && (
            <ConfirmList id={listId} open={listOpen} spaceId={spaceId} task={task} ids={confirmIds} canAct={commentNow}
              nameOf={(e) => nameOf(e.by, e.byName)} onLocate={(id) => { setTab('timeline'); setFilter('all'); setHl({ entry: id }) }} />
          )}
        </div>
      )}
      </div>

      {/* 所有状态都渲染（终态的「撤回内容」失败也要看得到）；表单展开时开始 / 验收 / 撤回的错误同样不隐藏 */}
      {!ask && <ErrorBar code={actError} />}
      <RoomSendEntry spaceId={spaceId} taskId={task.id} selection={shownPicks?.size ? { kind: 'comments', commentIds: [...shownPicks] } : { kind: tab === 'brief' || !task.delivery ? 'brief' : 'delivery' }} />
      <HandoffNote fail={ho.fail} onDismiss={ho.clear} />

      <div className="tk-d-head">
        <h3 className="tk-d-title" tabIndex={-1}>{task.title}</h3>
        <div className="tk-d-meta">
          <Avatar m={{ name: nameOf(task.assigner, task.assignerName), color: colorOf(task.assigner), online: true }} size="sm" presence={false} />
          <span>{nameOf(task.assigner, task.assignerName)}</span>
          {idm.assigner.map((m) => <MarkTag key={m.kind} m={m} />)}
          <span className="tk-arr">→</span>
          <Avatar m={{ name: nameOf(task.assignee, task.assigneeName), color: colorOf(task.assignee), online: true }} size="sm" presence={false} />
          <span>{nameOf(task.assignee, task.assigneeName)}</span>
          {idm.assignee.map((m) => <MarkTag key={m.kind} m={m} />)}
          {/* 截止时间本身（本地时区）总是显示；在途时的提示是下面标记组里的截止 Tag（later 档的提示就是日期本身，不重复） */}
          {dueTx && <span className="tk-due-at" data-tk-due-at={task.due}>{t('teamTasks.dueAt', { when: dueTx.params.date })}</span>}
        </div>
        <TaskMarks marks={headMarksOf(task, { now, lang })} size="md" className="tk-d-marks" />
        {suggestTalk(task) && <Notice tone="info" role="note" data-tk-talk>{t('teamTasks.talk')}</Notice>}
      </div>

      {/* 顶部只剩关闭记录；交付（含批注 / 引用打开 / 跳转高亮）在时间线当前一轮那条交付条目里 */}
      {result === 'closed' && (
        <section className="ui-card ui-card--sub tk-res" data-tk-result>
          <h4 className="tk-h4">{t('teamTasks.res.closed')}</h4>
          <div className="tk-res-f">
            {task.closeReason && closeEntry && (
              <span>{t(CLOSE_REASON_KEYS[task.closeReason])}{closeEntry.by !== 'system' ? ` · ${nameOf(closeEntry.by, closeEntry.byName)}` : ''} · {formatWhen(closeEntry.at, lang)}{closeEntry.text ? ` · ${closeEntry.text}` : ''}</span>
            )}
          </div>
        </section>
      )}

      <div className="tk-seg" role="tablist" aria-label={t('teamTasks.tabs.label')}>
        {tabs.map((k) => (
          <button key={k} type="button" role="tab" id={`tk-tab-${task.id}-${k}`} aria-selected={tab === k} aria-controls={`tk-panel-${task.id}`} tabIndex={tab === k ? 0 : -1}
            ref={(el) => { tabRefs.current[k] = el }} className={tab === k ? 'is-selected' : ''} data-tk-tab={k} onClick={() => setTab(k)}
            onKeyDown={(e) => {
              const i = nextTabIndex(tabs.length, tabs.indexOf(k), e.key)
              if (i === null) return
              e.preventDefault(); setTab(tabs[i]); tabRefs.current[tabs[i]]?.focus()
            }}>{t(`teamTasks.tab.${k}` as 'teamTasks.tab.timeline')}</button>
        ))}
      </div>

      {tab === 'brief' ? (
        <div className="tk-brief" data-tk-brief role="tabpanel" id={`tk-panel-${task.id}`} aria-labelledby={`tk-tab-${task.id}-brief`}>
          {bv === 'hidden' && <p className="ui-card ui-card--sub tk-ph" data-tk-brief-hidden>{t('teamTasks.brief.hidden')}</p>}
          {bv === 'redacted' && <p className="tk-redacted">{t('teamTasks.tl.redacted')}</p>}
          {bv === 'empty' && <p className="ui-card ui-card--sub tk-ph">{t('teamTasks.brief.empty')}</p>}
          {bv !== 'hidden' && !task.briefRedacted && <MetadataView project={task.project} />}
          {bv === 'text' && <AnchorableText text={task.brief ?? ''} field="brief" canAnchor={canAnchor} hl={hlText('brief')} onPick={setPick} className="tk-brief-t" />}
          {bv !== 'hidden' && <TaskRefs refs={task.refs} spaceId={spaceId} open={{ taskId: task.id, from: 'brief' }} hl={hlRef('brief')}
            onAnchor={canAnchor && (bv === 'text' || bv === 'empty') ? (i) => setPick({ wire: { kind: 'item', target: 'brief-ref', index: i }, quote: '' }) : undefined} />}
        </div>
      ) : (
        <>
          {canImport && hasComments && (shownPicks === null
            ? <div className="tk-import"><span className="tk-grow" /><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-import-enter onClick={() => setPicks(defaultImportPicks(task))}>{t('teamTasks.import.enter')}</button></div>
            : <ImportBar task={task} picks={shownPicks} setPicks={setPicks} busy={ho.locked}
                onImport={() => { void ho.run('import', livePicks(task, shownPicks)).then((ok) => { if (ok) setPicks(null) }) }} onCancel={() => setPicks(null)} />)}
          {caps2a && (hasComments || filter !== 'all') && (
            <div className="tk-filter" role="group" aria-label={t('teamTasks.filter.label')}>
              <button type="button" className={`ui-chip tk-filter-c${filter === 'unresolved' ? ' is-on' : ''}`} aria-pressed={filter === 'unresolved'} data-tk-filter="unresolved" data-tk-filter-n={counts.unresolved}
                onClick={() => setFilter(filter === 'unresolved' ? 'all' : 'unresolved')}>{t('teamTasks.filter.unresolved', { n: counts.unresolved })}</button>
              {/* 开着「待我确认」时确认完最后一条，芯片得留着（计数 0），不然过滤关不掉、列表一直空 */}
              {(counts.mine > 0 || filter === 'mine') && <button type="button" className={`ui-chip tk-filter-c${filter === 'mine' ? ' is-on' : ''}`} aria-pressed={filter === 'mine'} data-tk-filter="mine" data-tk-filter-n={counts.mine}
                onClick={() => setFilter(filter === 'mine' ? 'all' : 'mine')}>{t('teamTasks.filter.mine', { n: counts.mine })}</button>}
            </div>
          )}
          <ol className="tk-tl" data-tk-timeline role="tabpanel" id={`tk-panel-${task.id}`} aria-labelledby={`tk-tab-${task.id}-timeline`}>
            {/* 按本地日期分组：日期分隔只给眼睛看（aria-hidden），日期由每条 <time aria-label> 念；head / tail 让轨线在每天一段内连续 */}
            {rows.map((r) => {
              if ('day' in r) {
                const d = dayLabel(r.at, now, lang)
                return <li key={`day-${r.day}`} className="tk-day" aria-hidden="true" data-tk-day={r.day}>{d.pre ? t('teamTasks.day.label', { pre: t(`teamTasks.day.${d.pre}`), date: d.date }) : d.date}</li>
              }
              const e = r.e
              return (
              <TimelineEntry key={e.id} e={e} head={r.head} tail={r.tail && r !== rows[rows.length - 1]} now={now} turn={entryTurnOf(turnItems, e)} emphasis={entryEmphasisOf(turnItems, e)} onReply={() => reply(e.id)} openAsk={openAsk.has(e.id)} task={task} spaceId={spaceId} persp={persp} nameOf={nameOf} colorOf={colorOf}
                showImported={canImport} caps2a={caps2a} commentNow={commentNow} hl={!!hl && 'entry' in hl && hl.entry === e.id}
                onJump={jump} onAnchor={canAnchor ? () => setPick(entryPick(e.id)) : undefined}
                body={e.id === currentDeliverId ? (task.delivery ? currentDelivery(task.delivery) : undefined) : undefined}
                onViewDelivery={e.kind === 'deliver' ? (() => { const r = viewDeliveryRound(task, me, e.id); return r === null ? undefined : () => openReview(r) })() : undefined}
                folded={isFolded(task, e, caps2a, opened)} onFold={(on) => setOpen(e.id, !on)}
                pick={shownPicks && pickable.has(e.id) ? { on: shownPicks.has(e.id), toggle: () => setPicks((cur) => { const n = new Set(cur); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); return n }) } : null} />
              )
            })}
            {/* 末尾下一步节点：轨线的终点。别人的步骤弱化；轮到我 = 待处理卡 + 动作栏同一组按钮；终态 = 静态终点 */}
            <NextStepNode step={step} mine={stepMine} confirmOnly={nextMode === 'confirm-only' ? bar.confirm : 0} onOpenList={() => { setListOpen(true); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('[data-tk-turnbar-confirm]')?.focus()) }}
              head={rows.length === 0} hl={!!hl && 'next' in hl} who={step.kind === 'step' ? nameOf(step.who, step.who === task.assignee ? task.assigneeName : task.assignerName) : ''}>
              {stepMine && mainButtons('data-tk-next-act')}
            </NextStepNode>
          </ol>
        </>
      )}

      {/* 动作区：终态整块不存在（只读留痕）；表单展开时替换按钮行 */}
      {access.actions && (
        <div className="tk-actions" data-tk-actions>
          {form && form !== 'deliver' && <ReasonForm key={`${task.id}:${form}`} kind={form} spaceId={spaceId} taskId={task.id} offline={!writable} onDone={() => setForm(null)} onCancel={() => setForm(null)} />}
          {form === 'deliver' && <DeliverForm key={task.id} spaceId={spaceId} taskId={task.id} caps={persp.caps} offline={!writable} onDone={() => setForm(null)} onCancel={() => setForm(null)} />}
          {!form && (acts.main.length > 0 || acts.cancel) && (
            <div className="tk-btnrow">
              {mainButtons('data-tk-act')}
              {canHandoff && <button type="button" className={`ui-btn ui-btn--sm${ho.busy === 'handoff' ? ' is-loading' : ''}`} disabled={ho.locked} aria-busy={ho.busy === 'handoff' || undefined} data-tk-act="handoff"
                onClick={() => { void ho.run('handoff') }}>{t('teamTasks.act.handoff')}</button>}
              <span className="tk-grow" />
              {acts.cancel && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={!writable || anyBusy} aria-describedby={!writable ? offlineHintId : undefined} data-tk-act="cancel" onClick={() => goto('cancel')}>{t('teamTasks.act.cancel')}</button>}
            </div>
          )}
          {!form && !writable && <Notice tone="warn" id={offlineHintId} data-tk-offline>{t('teamTasks.offline')}</Notice>}
        </div>
      )}
      {/* 终态只读取回本机未提交草稿，不依赖动作权限或已被清理的对话绑定。 */}
      {terminal && <LocalTaskDraftPreview spaceId={spaceId} taskId={task.id} />}
      {/* 2a：评论框移出动作区——「仅查看」也能评论（房主支持 2a 时）；终态整块不存在 */}
      {perms.comment && !form && showCommentBox(persp) && (
        <CommentBox key={task.id} spaceId={spaceId} task={task} persp={persp} writable={commentNow} pick={caps2a ? pick : null} onClearPick={() => setPick(null)}
          offlineNote={!commentNow && !access.actions} />
      )}
      {(!showCommentBox(persp) || terminal) && <AnnotationBatch spaceId={spaceId} taskId={task.id} caps={persp.caps ?? 1} writable={false} version={0} />}
      {access.note === 'roomGone' && <Notice tone="muted" role="status" data-tk-readonly>{t('teamTasks.roomGone')}</Notice>}
      {/* 身份用芯片（RoleChip），后面只跟一句短说明，不再写「你是仅查看：」免得和芯片重复；房主版本旧（不支持 2a）时观众没有评论框，说明照实写 */}
      {access.note === 'viewOnly' && <Notice tone="muted" role="status" className="tk-role-note" data-tk-readonly data-tk-view-only={caps2a ? 'comment' : 'old-host'}>
        <RoleChip role={persp.role} /><span>{t(caps2a ? 'teamTasks.viewOnly' : 'teamTasks.viewOnlyOldHost')}</span></Notice>}
      {access.note === 'locked' && <Notice tone="muted" data-tk-locked-note>{t('teamTasks.lockedNote')}</Notice>}
      {/* 验收弹窗：portal 到 body（遮罩带 data-rp-portal / data-tk-keep）。React 合成事件会顺 portal 冒泡到这里的祖先——
          本组件根、.task-sheet、App 外壳都没有 onKeyDown / onClick / onMouseDown，冒上来无害；Esc 在弹窗自己的捕获监听里已 stopPropagation */}
      {review && <ReviewDialog spaceId={spaceId} task={task} persp={persp} round={review.round} openedActable={review.actable} adoption={review.adoption} nameOf={nameOf} onClose={closeReview} onLanded={landAfterReview} />}
      {ask && (
        <TeamConfirm title={t(ask === 'brief' ? 'teamTasks.confirm.redactBriefTitle' : 'teamTasks.confirm.redactDeliveryTitle')} message={t(ask === 'brief' ? 'teamTasks.confirm.redactBriefMsg' : 'teamTasks.confirm.redactDeliveryMsg')}
          okLabel={t(ask === 'brief' ? 'teamTasks.redact.brief' : 'teamTasks.redact.delivery')} cancelLabel={t('teamTasks.form.cancel')} busy={redact.busy}
          error={actError ? t(errorKey(actError), errorParams(actError)) : null} onOk={() => doRedact(ask)} onCancel={() => { clearErrors(); setAsk(null) }} />
      )}
      {menu && menuItems.length > 0 && <CanvasContextMenu {...menu} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** 评论输入：≤500 字，接活人可以勾「向对方提问」（派活人回复后「等回复」标记自动清除）。草稿存内存，失败保留、成功才清。
 *  2a：左下锚点芯片（默认「整体」）；锚点由 TaskDetail 管（说明 / 交付 / 引用 / 时间线的入口都在内容旁边） */
function CommentBox({ spaceId, task, persp, writable, pick, onClearPick, offlineNote }: {
  spaceId: string; task: Task; persp: TaskPerspective; writable: boolean; pick: AnchorPick | null; onClearPick: () => void
  /** 发不出去且上面没有动作区的离线说明（「仅查看」成员）时，在评论框里自己说原因 */
  offlineNote: boolean
}): JSX.Element {
  const t = useT()
  const key = draftKey(spaceId, `comment:${task.id}`)
  const [d, setD] = useState<CommentDraft>(() => getDraft<CommentDraft>(key) ?? { text: '', ask: false })
  const act = useTaskAction(spaceId, key)
  const batchVersion = useSyncExternalStore(subscribeAnnotationDrafts, annotationDraftRevision, annotationDraftRevision)
  const batchKey = draftsKey(spaceId, task.id)
  const problem = checkComment(d.text)
  const isAssignee = persp.me === task.assignee
  const asking = d.ask && isAssignee
  const update = (n: CommentDraft): void => { act.clearError(); setD(n); setDraft(key, { ...n, anchor: getDraft<CommentDraft>(key)?.anchor ?? null }) }
  const n = cpLen(d.text.trim())
  const send = (): void => {
    if (problem || !writable || act.busy) return
    void act.run((id) => buildCommentMsg(task.id, d.text, asking, id, pick?.wire), () => { clearDraft(key); setD({ text: '', ask: false }); onClearPick() })
  }
  return (
    <div className="tk-cbox" data-tk-comment-box>
      <textarea className={`ui-input tk-ta${problem === 'too-long' ? ' is-error' : ''}`} rows={2} value={d.text} disabled={act.busy}
        placeholder={t(asking ? 'teamTasks.comment.phAsk' : 'teamTasks.comment.ph')} aria-label={t('teamTasks.comment.ph')} aria-invalid={problem === 'too-long'}
        onChange={(e) => update({ ...d, text: e.target.value })} onKeyDown={(e) => { if (isSendChord(e)) { e.preventDefault(); send() } }} />
      <div className="tk-cbox-f">
        {hasTasks2a(persp) && <AnchorChip task={task} pick={pick} onClear={onClearPick} />}
        {isAssignee && (
          <label className="tk-ask"><input type="checkbox" checked={d.ask} onChange={(e) => update({ ...d, ask: e.target.checked })} />{t('teamTasks.comment.ask')}</label>
        )}
        <span className={`tk-count${n > TASK_LIMITS.comment ? ' is-over' : ''}`}>{n} / {TASK_LIMITS.comment}</span>
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--sm" disabled={!!problem || act.busy || !writable} title={t('teamTasks.comment.sendHint')} aria-keyshortcuts="Control+Enter Meta+Enter"
          data-tk-act="comment" onClick={send}>{t('teamTasks.comment.send')}</button>
      </div>
      {problem === 'too-long' && <div className="tk-field-err" role="alert" data-tk-problem="too-long">{t('teamTasks.problem.too-long')}</div>}
      {offlineNote && <Notice tone="warn" data-tk-comment-offline>{t('teamTasks.comment.offline')}</Notice>}
      <ErrorBar code={act.error} />
      {(persp.caps ?? 1) >= 3 && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-annotation-add disabled={!!problem || asking || act.busy || !writable || annotationDrafts(batchKey).length >= 10} onClick={() => {
        if (!addAnnotationDraft(batchKey, { id: crypto.randomUUID(), text: d.text, ...(pick?.wire ? { anchor: pick.wire } : {}) })) return
        clearDraft(key); setD({ text: '', ask: false }); onClearPick()
      }}>{t('teamTasks.v3.addDraft')}</button>}
      <AnnotationBatch spaceId={spaceId} taskId={task.id} caps={persp.caps ?? 1} writable={writable} version={batchVersion} />
    </div>
  )
}

/** 时间线末尾的下一步节点（轨线终点）：别人的步骤 = 弱化行「等待 小林 交付」；轮到我 = 待处理卡「轮到你：验收」+ 动作栏同一组按钮（children）；
 *  终态 = 静态终点「已完成 / 已关闭」。不是条目：没有 data-tk-entry，不算进「时间线第 n 条」 */
function NextStepNode({ step, mine, confirmOnly, onOpenList, who, head, hl, children }: {
  step: NextStep; mine: boolean; who: string; head: boolean; hl: boolean; children?: React.ReactNode
  /** 只剩确认类待处理时的条数（> 0 → 弱化行下面一行低调的「有 N 条评论等你确认」，不用主按钮卡）；onOpenList = 展开汇总条的确认列表 */
  confirmOnly: number; onOpenList: () => void
}): JSX.Element {
  const t = useT()
  const hlAttr = hl ? { 'data-tk-hl': '' } : {}
  const cls = `tk-e tk-next is-tail${head ? ' is-head' : ''}${hl ? ' is-hl' : ''}`
  if (step.kind === 'terminal') {
    return (
      <li className={`${cls} tk-e-sys is-end`} data-tk-nextstep={step.state} {...hlAttr}>
        <i className="tk-e-node" aria-hidden="true" />
        <div className="tk-e-main"><div className="tk-e-h"><span className="tk-e-line">{t(step.state === 'done' ? 'teamTasks.next.done' : 'teamTasks.next.closed')}</span></div></div>
      </li>
    )
  }
  if (!mine) {
    return (
      <li className={`${cls} tk-e-sys is-wait`} data-tk-nextstep={step.action} {...hlAttr}>
        <i className="tk-e-node" aria-hidden="true" />
        <div className="tk-e-main">
          <div className="tk-e-h"><span className="tk-e-line">{t(`teamTasks.next.wait.${step.action}` as 'teamTasks.next.wait.start', { name: who })}</span></div>
          {confirmOnly > 0 && (
            <div className="tk-next-cf" data-tk-next-confirm={confirmOnly}>
              <span>{t('teamTasks.cl.bar', { n: confirmOnly })}</span>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-next-confirm-open onClick={onOpenList}>{t('teamTasks.cl.open')}</button>
            </div>
          )}
        </div>
      </li>
    )
  }
  return (
    <li className={`${cls} is-turn`} data-tk-nextstep={step.action} data-tk-turn={step.action} aria-current="step" {...hlAttr}>
      <i className="tk-e-node" aria-hidden="true" />
      <div className="tk-e-main">
        <div className="ui-card ui-card--sub tk-e-box tk-next-box">
          <div className="tk-next-h"><b className="tk-next-t">{t(`teamTasks.next.mine.${step.action}` as 'teamTasks.next.mine.start')}</b><MarkTag m={TURN_MARK} /></div>
          <div className="tk-btnrow">{children}</div>
        </div>
      </div>
    </li>
  )
}

function TimelineEntry({ e, head, tail, now, turn, emphasis, onReply, openAsk, task, spaceId, persp, nameOf, colorOf, pick, showImported, caps2a, commentNow, hl, onJump, onAnchor, folded, onFold, body, onViewDelivery }: {
  e: TaskEntry; openAsk: boolean; task: Task; spaceId: string; persp: TaskPerspective
  /** 当天这一段的首 / 末条（轨线在段内连续，首条从节点起、末条到节点止）；now = 相对时间的基准 */
  head: boolean; tail: boolean; now: number
  /** 轮到我处理这条（turnModel.entryTurnOf）：reply = 提问等我回复、confirm = 等我确认；null = 无关（保持弱化） */
  turn: 'reply' | 'confirm' | null; onReply: () => void
  /** 分两档（turnModel.entryEmphasisOf）：strong = 第一档（回复）强调卡；quiet = 只差我确认（不强调，确认条照旧、按钮次级）；null = 无关 */
  emphasis: 'strong' | 'quiet' | null
  nameOf: (id: string, fallback: string) => string; colorOf: (id: string) => TaskMember['color']
  /** 选择批注模式里的勾选框（只给活评论）；null = 不在选择模式 */
  pick: { on: boolean; toggle: () => void } | null
  /** 接活人看得到自己本机的「已导入」芯片 */
  showImported: boolean
  /** 2a：房主支持锚点 / 确认；commentNow = 现在能点确认（在线）；hl = 跳转高亮这条 */
  caps2a: boolean; commentNow: boolean; hl: boolean
  onJump: (a: TaskAnchor, st: 'ok' | 'stale') => void
  /** 「批注这条」：给了才显示 */
  onAnchor?: () => void
  /** 已解决且没点开 → 折成一行；onFold(true) 折回、onFold(false) 展开（状态在 TaskDetail，勾选计数要用） */
  folded: boolean; onFold: (on: boolean) => void
  /** 回执类条目的正文：给了就替换默认的正文 + 只读引用（当前一轮交付 = 可批注的交付文字 + 可打开的引用） */
  body?: React.ReactNode
  /** 交付条目（没被撤回的）的「查看交付」：打开验收弹窗、钉在这一轮（已验收 / 已退回 / 旧轮次只读）；TaskDetail 按 deliveryRoundsOf 算好轮次 */
  onViewDelivery?: () => void
}): JSX.Element {
  const t = useT()
  const lang = useLang()
  const [editing, setEditing] = useState(false)
  const [confirmWd, setConfirmWd] = useState(false)
  const [draft, setDraftText] = useState(e.text ?? '')
  const kEdit = draftKey(spaceId, `edit:${task.id}:${e.id}`)
  const kWd = draftKey(spaceId, `withdraw:${task.id}:${e.id}`)
  const edit = useTaskAction(spaceId, kEdit)
  const wd = useTaskAction(spaceId, kWd)
  const me = { id: persp.me, role: persp.role }
  const who = nameOf(e.by, e.byName)
  const when = formatWhen(e.at, lang)
  const dead = deadKeyOf(e)
  const { edit: canEdit, withdraw: canWithdraw } = entryActsOf(task, e, persp)
  const showEdit = editing && !isTerminal(task.state) // 任务变终态时编辑框收起
  const es = editState(e.text ?? '', draft)
  // 2a：已解决的评论折成一行；任何人撤回确认 → 不再已解决，自动展开（展开状态只记「用户点开过」）
  const resolved = caps2a && !dead && isResolved(task, e)
  const hlAttr = hl ? { 'data-tk-hl': '' } : {}
  // 轨线段首 / 段尾 + 跳转高亮（类名拼在每种形态的 li 上）
  const seg = `${head ? ' is-head' : ''}${tail ? ' is-tail' : ''}${hl ? ' is-hl' : ''}`
  // 短时间：当天 6 小时内相对、其余 HH:mm（日期在分隔行）；悬停 / 读屏给全量时间（formatWhen）
  const time = <time dateTime={new Date(e.at).toISOString()} title={when} aria-label={when}>{relText(t, relWhen(e.at, now))}</time>
  const anchorBtn = onAnchor && !dead && e.kind !== 'auto-close'
    ? <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-e-anchor" data-tk-anchor-entry={e.id} onClick={onAnchor}>{t('teamTasks.anchor.entry')}</button>
    : null
  if (e.kind === 'comment' && folded && !showEdit) {
    return (
      <li className={`tk-e tk-e-comment is-resolved${seg}`} data-tk-entry={e.id} data-tk-kind="comment" {...hlAttr}>
        <i className="tk-e-node is-ok" aria-hidden="true" />
        <ResolvedLine task={task} e={e} who={who} onOpen={() => onFold(false)} /><TaskMarks marks={provenanceMarksOf(e)} />
      </li>
    )
  }
  if (e.kind === 'comment' && dead) {
    // 已撤回 / 房主撤回的评论降成事件行：节点 + 斜体「名字 · 评论已撤回」+ 时间（占位文案不变，仍不显示原文）
    return (
      <li className={`tk-e tk-e-sys tk-e-dead k-dead${seg}`} data-tk-entry={e.id} data-tk-kind="comment" data-tk-dead="" {...hlAttr}>
        <i className="tk-e-node" aria-hidden="true" />
        <div className="tk-e-main">
          <div className="tk-e-h"><span className="tk-e-line"><b>{who}</b> · <span className="tk-redacted">{t(dead)}</span></span>{time}<TaskMarks marks={provenanceMarksOf(e)} /></div>
        </div>
      </li>
    )
  }
  if (e.kind === 'comment') {
    // 头部工具层：「批注这条」「编辑」「撤回」「收起」悬停或键盘聚焦才出现（opacity，仍在 Tab 顺序里），绝对定位不占行
    const tools = [
      anchorBtn,
      !showEdit && canEdit && <button key="edit" type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-edit disabled={wd.busy} onClick={() => { setDraftText(e.text ?? ''); setEditing(true) }}>{t('teamTasks.comment.edit')}</button>,
      !showEdit && canWithdraw && <button key="wd" type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-tk-withdraw disabled={wd.busy}
        onClick={() => { wd.clearError(); setConfirmWd(true) }}>{t('teamTasks.comment.withdraw')}</button>,
      resolved && <button key="fold" type="button" className="ui-btn ui-btn--sm ui-btn--ghost" aria-expanded data-tk-fold={e.id} onClick={() => onFold(true)}>{t('teamTasks.cf.fold')}</button>
    ].filter(Boolean)
    return (
      <li className={`tk-e tk-e-comment${openAsk ? ' is-open-ask' : ''}${emphasis === 'strong' ? ' is-turn' : ''}${seg}`} data-tk-entry={e.id} data-tk-kind="comment" {...(turn ? { 'data-tk-turn': turn, 'data-tk-tier': emphasis === 'strong' ? 'decide' : 'confirm' } : {})} {...hlAttr}>
        <Avatar m={{ name: who, color: colorOf(e.by), online: true }} size="sm" presence={false} />
        <div className="tk-e-main">
          <div className="tk-e-h">
            {pick && <input type="checkbox" className="tk-e-pick" checked={pick.on} onChange={pick.toggle} aria-label={t('teamTasks.import.pick')} data-tk-pick={e.id} />}
            <span className="tk-e-who">{who}</span>{time}
            <TaskMarks marks={[...entryMarksOf(openAsk, emphasis === 'strong'), ...provenanceMarksOf(e)]} />
            {showImported && <ImportedChip spaceId={spaceId} taskId={task.id} e={e} />}
            {e.editedAt && <span className="tk-edited">{t('teamTasks.tl.edited')}</span>}
            {tools.length > 0 && <span className="tk-e-tools">{tools}</span>}
          </div>
          {/* 评论卡：引文 → 正文（或编辑框）→ 确认条，一条评论 = 一张 lift-1 卡；还在等回复的提问才是橙底（is-open-ask） */}
          <div className="ui-card ui-card--sub tk-e-box">
            {caps2a && <AnchorQuote task={task} e={e} onJump={onJump} />}
            {showEdit ? (
              <div className="tk-edit" onKeyDown={(ev) => {
                if (ev.key !== 'Escape' || ev.nativeEvent.isComposing || ev.nativeEvent.keyCode === 229) return
                ev.preventDefault(); ev.stopPropagation(); setEditing(false)
              }}>
                <textarea className="ui-input tk-ta" rows={2} autoFocus value={draft} disabled={edit.busy} onChange={(ev) => { edit.clearError(); setDraftText(ev.target.value) }} />
                {caps2a && (e.confirm?.by.length ?? 0) > 0 && <Notice tone="info" role="note" data-tk-edit-warn>{t('teamTasks.cf.editWarn', { n: e.confirm?.by.length ?? 0 })}</Notice>}
                <ErrorBar code={edit.error} />
                {es === 'too-long' && <div className="tk-field-err" role="alert" data-tk-problem="too-long">{t('teamTasks.problem.too-long')}</div>}
                <div className="tk-form-f"><span className={`tk-count${es === 'too-long' ? ' is-over' : ''}`}>{cpLen(draft.trim())} / {TASK_LIMITS.comment}</span><span className="tk-grow" />
                  <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={edit.busy} onClick={() => setEditing(false)}>{t('teamTasks.form.cancel')}</button>
                  <button type="button" className="ui-btn ui-btn--sm" disabled={es !== 'ok' || edit.busy || !commentNow} data-tk-save
                    onClick={() => { void edit.run((id) => ({ id, type: 'edit-comment', task: task.id, payload: { entry: e.id, text: draft.trim() } }), () => { clearDraft(kEdit); setEditing(false) }) }}>{t('teamTasks.comment.save')}</button>
                </div>
              </div>
            ) : <p className="tk-e-t">{e.text}</p>}
            {caps2a && !showEdit && <ConfirmBar spaceId={spaceId} task={task} e={e} me={me} canAct={commentNow}
              extra={turn === 'reply' ? <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-tk-reply={e.id} onClick={onReply}>{t('teamTasks.turn.reply')}</button> : null} nameOf={(id) => nameOf(id, id === e.by ? e.byName : id === task.assignee ? task.assigneeName : id === task.assigner ? task.assignerName : '')} />}
          </div>
          {!showEdit && !confirmWd && <ErrorBar code={wd.error} />}
          {confirmWd && (
            <TeamConfirm title={e.by === persp.me ? t('teamTasks.confirm.withdrawTitle') : t('teamTasks.confirm.withdrawOtherTitle', { name: who })}
              message={e.by === persp.me ? t('teamTasks.confirm.withdrawMsg') : t('teamTasks.confirm.withdrawOtherMsg')}
              okLabel={t('teamTasks.comment.withdraw')} cancelLabel={t('teamTasks.form.cancel')} busy={wd.busy}
              error={wd.error ? t(errorKey(wd.error), errorParams(wd.error)) : null} onCancel={() => { wd.clearError(); setConfirmWd(false) }}
              onOk={() => { void wd.run((id) => ({ id, type: 'withdraw-comment', task: task.id, payload: { entry: e.id } }), () => { clearDraft(kWd); setConfirmWd(false) }) }} />
          )}
        </div>
      </li>
    )
  }
  // 回执类条目：弱化行（轨线节点 + 11 号字，名字加粗）+ 可选理由 / 摘要；结果类（交付 / 退回 / 验收 / 关闭）is-outcome 提一档颜色、节点上色
  const to = nameOf(task.assignee, task.assigneeName)
  const parts = boldParts((s) => (e.kind === 'assign' ? t('teamTasks.tl.assign', { name: s.name, to: s.to })
    : e.kind === 'deliver' ? t('teamTasks.tl.deliver', { name: s.name, n: e.round ?? 1 })
      : e.kind === 'reject' ? t('teamTasks.tl.reject', { name: s.name, n: (e.round ?? 1) + 1 })
        : e.kind === 'auto-close' ? t('teamTasks.tl.auto-close', { why: task.closeReason ? t(CLOSE_REASON_KEYS[task.closeReason]) : '' })
          : t(`teamTasks.tl.${e.kind}` as 'teamTasks.tl.start', { name: s.name })), e.kind === 'auto-close' ? {} : e.kind === 'assign' ? { name: who, to } : { name: who })
  const detail = e.kind === 'assign' || e.kind === 'start' || e.kind === 'accept' || e.kind === 'auto-close' ? null : e.text
  const tool = !e.redacted && anchorBtn
  return (
    <li className={`tk-e tk-e-sys k-${e.kind}${weightOf(e) === 'outcome' ? ' is-outcome' : ''}${seg}`} data-tk-entry={e.id} data-tk-kind={e.kind} {...hlAttr}>
      <i className="tk-e-node" aria-hidden="true" />
      <div className="tk-e-main">
        <div className="tk-e-h"><span className="tk-e-line"><PartsText parts={parts} /></span>{time}<TaskMarks marks={provenanceMarksOf(e)} />{tool && <span className="tk-e-tools">{tool}</span>}</div>
        {body ?? (e.redacted ? <p className="tk-redacted">{t('teamTasks.tl.redacted')}</p> : detail ? <p className="tk-e-t">{detail}</p> : null)}
        {e.kind === 'deliver' && !e.redacted && <MetadataView git={e.git} />}
        {body === undefined && e.kind === 'deliver' && !e.redacted && e.refs && e.refs.length > 0 && <TaskRefs refs={e.refs} spaceId={spaceId} />}
        {onViewDelivery && e.kind === 'deliver' && !e.redacted && (
          <div className="tk-e-more"><button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" aria-haspopup="dialog" data-tk-view-delivery={e.round ?? ''} onClick={onViewDelivery}>{t('teamTasks.rv.view')}</button></div>
        )}
      </div>
    </li>
  )
}
