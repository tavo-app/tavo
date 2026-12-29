// 任务半屏面板（右侧）：某位成员的任务窗口 —— 「进行中 / 已完成」两个页签的 todo 清单，点一行 = 面板内换成详情；底部「＋ 派活」。
// 开合走右侧面板仲裁点（store/rightPanel.ts 的 'task'，和「更多」「助理」互斥）；约 45% 宽（420–640，可拖，窄容器退化全宽）；
// 画布保持可见：不是遮罩，点画布舞台空白处关闭，但只在按下到抬起位移 < 4px 时（平移 / 拖卡片不算）；点画布上另一个人的窗口卡 = 换内容。
// 截图给 AI 看时整块隐藏（canvas.css 的 .app.snapshotting .task-sheet）。
// 当前宽度同时写到根上的 --task-sheet-w，画布控件（缩放条 / 团子 / 快照错误条）据此避让（canvas.css 的 .app.task-open）。
import { memberNameOf } from '../teamViewModel.ts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../../store'
import { useLang, useT } from '../../../i18n.ts'
import { ChevronLeftIcon, CloseIcon, PlusIcon } from '../../../ui/Icons'
import { Notice } from '../../../ui/Notice'
import { hasOpenRightPanelPortal, isInsideRightPanelRegion } from '../../../ui/rightPanelRegion.ts'
import { STAGE_CONTROL_SELECTOR } from '../../canvas/blankClickDeselect.ts'
import { isTerminal, type Task } from '../../../../../shared/roomTasks.ts'
import { formatDue } from '../../../../../shared/taskDue.ts'
import { useRoomStatusSnapshot } from '../roomStatusStore.ts'
import { teamViewOf } from '../teamViewModel.ts'
import { Avatar } from '../TeamStack.tsx'
import { AssignForm } from './TaskForms.tsx'
import { TaskDetail } from './TaskDetail.tsx'
import { TeamConfirm } from '../TeamConfirm.tsx'
import { GoReview } from './GoReview.tsx'
import { closeTaskPanel, watchTaskPanelArbitration } from './taskPanelActions.ts'
import { sweepSeenFor } from './seenStore.ts'
import { ensureUnreadBaseline, markTaskRead, sweepUnreadFor, useTaskUnread } from './unreadStore.ts'
import { unreadSigOf } from './unreadModel.ts'
import { useUnreadDwell } from './useUnreadDwell.ts'
import { pruneHandoffFor, sweepHandoffFor } from './handoffBindings.ts'
import { pruneImportedFor, sweepImportedFor } from './importedStore.ts'
import { HandoffPicker } from './HandoffPicker.tsx'
import { TaskMarks } from './TaskMarks.tsx'
import { TaskProgress } from './TaskProgress.tsx'
import { progressStepsOf, rowMarksOf, stateMarkOf } from './taskMarksModel.ts'
import {
  escAction, escInScope, isStageBlank, shouldCloseOnPointerUp, sheetWidth, startResize, stepResize, unsentCommentKey, type Pt, type ResizeDrag
} from './taskPanelClose.ts'
import { nextTabIndex } from './taskDetailModel.ts'
import { clearDraft, getDraft } from './taskFormModel.ts'
import { dispatchPanel, useTaskPanelState } from './taskPanelStore.ts'
import { loadEarlierTasks, useTeamTasks } from './tasksStore.ts'
import {
  addTaskMode, briefView, canWriteTasksNow, departedTasks, hasTasks2a, errorKey, finishedOf, formatTimestampDate, groupByMonth, inflightOf, needsMe, offlineNoteKey, showLoadEarlier, youSuffix,
  taskMembersOf, taskPerspectiveOf, type TaskMember, type TaskPerspective
} from './tasksModel.ts'
import './tasks.css'

export const DEPARTED_ID = '*left'
const WIDTH_KEY = 'eas-task-sheet-w'
const ROOT_VAR = '--task-sheet-w'
const savedWidth = (): number | null => { try { const n = Number(localStorage.getItem(WIDTH_KEY)); return Number.isFinite(n) && n > 0 ? n : null } catch { return null } }
/** 画布舞台之外但同样「不是空白」的东西：团队卡片层、快照错误条、助理团子 / 面板（和 STAGE_CONTROL_SELECTOR 一起构成 nonBlank） */
const EXTRA_NON_BLANK = '.team-card-layer, .csnap-err, .asst-dango, .asst-shell'
const NON_BLANK = `${STAGE_CONTROL_SELECTOR}, ${EXTRA_NON_BLANK}`

function isBlankHit(target: EventTarget | null): boolean {
  const el = target as Element | null
  const c = (s: string): boolean => !!el?.closest?.(s)
  return isStageBlank({ inViewport: c('.canvas-viewport'), nonBlank: c(NON_BLANK), inRegion: isInsideRightPanelRegion(target), keep: c('[data-tk-keep]') })
}

export function TaskPanel(): JSX.Element {
  const t = useT()
  const open = useStore((s) => s.taskOpen)
  const ps = useTaskPanelState()
  const activeSpace = useStore((s) => s.canvas.activeSpaceId)
  const space = useStore((s) => s.spaces.find((x) => x.id === ps.spaceId))
  const st = useRoomStatusSnapshot()
  const spaceId = ps.spaceId
  const snap = useTeamTasks(open && spaceId ? spaceId : null)
  const view = useMemo(() => (space && st ? teamViewOf(space, st, Date.now(), { selfName: t('teamspace.self') }) : null), [space, st, t])
  const members = useMemo(() => taskMembersOf(view), [view])
  const persp = taskPerspectiveOf(view, snap)
  // 「已看过」只存本机：任务进入终态（或快照完整时已不存在）后清掉。只在面板开着时清——关着时 snap 是 useTeamTasks(null) 的空快照
  useEffect(() => { if (open && spaceId) { sweepSeenFor(spaceId, snap); sweepUnreadFor(spaceId, snap) } }, [open, spaceId, snap])
  // 未读圆点的本机基线在应用启动时就建好（时刻 ≤ 基线的事件视为已读；之后到来的，面板关着时也算新）
  useEffect(() => { ensureUnreadBaseline() }, [])
  // 2a：任务 ↔ 对话的本机绑定与「已导入」同样只存本机，任务终态后清（同「已看过」）
  useEffect(() => { if (open && spaceId) { sweepHandoffFor(spaceId, snap); sweepImportedFor(spaceId, snap) } }, [open, spaceId, snap])
  // 已删除 / 已离开的空间留下的本机绑定与「已导入」：空间表真的读出来之后（spacesLoadedOk，不是启动兜底的默认单空间）再清，只清不属于任何现存空间的
  const spacesOk = useStore((s) => s.spacesLoadedOk)
  const spaceIds = useStore((s) => s.spaces.map((x) => x.id).join('\n'))
  useEffect(() => {
    if (!spacesOk || !spaceIds) return // 空表不可能是真实状态（至少有默认空间），别据此清光
    const alive = spaceIds.split('\n')
    pruneHandoffFor(alive); pruneImportedFor(alive)
  }, [spacesOk, spaceIds])
  const asideRef = useRef<HTMLElement>(null)
  const [userW, setUserW] = useState<number | null>(() => savedWidth())
  // 容器宽度：量到之前不给宽度（样式回退到 45%），不用 window.innerWidth 猜，免得首帧闪错误宽度
  const [containerW, setContainerW] = useState<number | null>(null)
  const viewRef = useRef(ps.view)
  viewRef.current = ps.view

  // 别的右侧面板把它顶掉了（仲裁点是唯一真相）：挂载时先对齐一次，之后订阅同步；卸载取消
  // （被顶掉时若有未发评论草稿：草稿留在内存里，重开该任务详情会还原——拦不住别的面板的打开，所以不弹确认）
  useEffect(() => watchTaskPanelArbitration(), [])
  // 关闭入口统一走 requestClose：有没发出去的评论草稿先确认（走 TeamConfirm），否则直接关
  const [confirmKey, setConfirmKey] = useState<string | null>(null)
  const psRef = useRef(ps)
  psRef.current = ps
  const requestClose = useCallback(() => {
    const k = unsentCommentKey(psRef.current, (key) => getDraft<{ text?: string }>(key))
    if (k) setConfirmKey(k); else closeTaskPanel()
  }, [])
  // 面板关了 / 换了任务：确认框作废
  useEffect(() => { if (!open || ps.taskId == null) setConfirmKey(null) }, [open, ps.taskId])
  // 切到别的空间：关（面板属于那个团队空间）
  useEffect(() => { if (open && spaceId && activeSpace !== spaceId) closeTaskPanel() }, [open, spaceId, activeSpace])
  // 容器宽度（画布区域）：ResizeObserver，窄到放不下就全宽
  useEffect(() => {
    const parent = asideRef.current?.parentElement
    if (!parent) return
    const measure = (): void => setContainerW(parent.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    return () => ro.disconnect()
  }, [])
  const width = containerW == null ? null : sheetWidth(containerW, userW)
  // 当前宽度写到根上，画布控件据此避让
  useEffect(() => {
    if (!open || width == null) return
    const root = document.documentElement
    root.style.setProperty(ROOT_VAR, `${width}px`)
    return () => { root.style.removeProperty(ROOT_VAR) }
  }, [open, width])

  // 打开时把焦点移进面板、关闭后还给触发点（窗口卡 / 团队面板按钮；元素没了就不处理）
  useEffect(() => {
    if (!open) return
    const trigger = document.activeElement as HTMLElement | null
    // 面板里已有焦点（表单标题框 autoFocus 先于这一帧）或当前视图是表单时不抢，免得盖掉表单的自动聚焦
    const id = requestAnimationFrame(() => {
      const el = asideRef.current
      if (!el || el.contains(document.activeElement) || el.querySelector('[data-tk-form]')) return
      el.focus({ preventScroll: true })
    })
    return () => {
      cancelAnimationFrame(id)
      const a = document.activeElement
      if (trigger && trigger !== document.body && trigger.isConnected && (a === document.body || asideRef.current?.contains(a))) trigger.focus({ preventScroll: true })
    }
  }, [open])

  // 点画布空白处关闭（位移 < 4px）。判据 isStageBlank：只认画布舞台的空白，节点 / 终端 / 控件 / 侧栏 / 标题栏 / 窗口卡(data-tk-keep) 都不算
  useEffect(() => {
    if (!open) return
    let down: Pt | null = null
    let downBlank = false
    const onDown = (e: PointerEvent): void => { down = { x: e.clientX, y: e.clientY }; downBlank = isBlankHit(e.target) }
    const onUp = (e: PointerEvent): void => {
      const d = down
      down = null   // 抬起 / 取消后必清空（Task 1 约定），免得下一次没有按下的抬起拿旧点判成「点空白」
      if (shouldCloseOnPointerUp({ down: d, up: { x: e.clientX, y: e.clientY }, downOutside: downBlank, upOutside: isBlankHit(e.target) })) requestClose()
    }
    const onCancel = (): void => { down = null }
    const id = window.setTimeout(() => {
      document.addEventListener('pointerdown', onDown, true); document.addEventListener('pointerup', onUp, true); document.addEventListener('pointercancel', onCancel, true)
    }, 0)
    return () => {
      window.clearTimeout(id); down = null
      document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('pointerup', onUp, true); document.removeEventListener('pointercancel', onCancel, true)
    }
  }, [open, requestClose])

  // Esc：弹层 / 表单先处理（它们 preventDefault 或在 window 捕获阶段记下 overlayWasOpen），其次详情返回列表，最后关面板。
  // 范围与助理面板一致：焦点在面板内、或在 body / 画布舞台上且不在别的节点的输入框里
  useEffect(() => {
    if (!open) return
    let overlayWasOpen = false
    const first = (e: KeyboardEvent): void => { if (e.key === 'Escape') overlayWasOpen = hasOpenRightPanelPortal() }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      const el = e.target as Element | null
      if (!escInScope({
        insidePanel: !!el?.closest?.('[data-task-sheet]'),
        onBodyOrStage: el === document.body || el === document.documentElement || !!el?.closest?.('.canvas-viewport, .team-card-layer'),
        editable: !!el?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
      })) return
      const a = escAction({ key: e.key, defaultPrevented: e.defaultPrevented, overlayWasOpen, open, view: viewRef.current, composing: e.isComposing || e.keyCode === 229 })
      if (a === 'none') return
      e.preventDefault()
      if (a === 'back') dispatchPanel({ type: 'back' })
      else requestClose()
    }
    window.addEventListener('keydown', first, true)
    document.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', first, true); document.removeEventListener('keydown', onKey) }
  }, [open, requestClose])

  // 拖左边缘改宽度：pointer capture（窗口外 / 网页节点上松手也收尾）；拖动中只直写 CSS 变量（rAF 节流，不重渲染整个面板、不写盘），结束时 setState + 写盘一次
  const dragRef = useRef<ResizeDrag | null>(null)
  const rafRef = useRef(0)
  const applyWidth = (w: number): void => {
    asideRef.current?.style.setProperty('--sheet-w', `${w}px`)
    document.documentElement.style.setProperty(ROOT_VAR, `${w}px`)
  }
  useEffect(() => () => cancelAnimationFrame(rafRef.current), [])
  const onResizeDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const aside = asideRef.current
    dragRef.current = startResize(e.clientX, aside?.getBoundingClientRect().width ?? 0, aside?.parentElement?.clientWidth ?? 0)
  }
  const onResizeMove = (e: React.PointerEvent): void => {
    if (!dragRef.current) return
    dragRef.current = stepResize(dragRef.current, { type: 'move', x: e.clientX }).drag
    if (!rafRef.current) rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; if (dragRef.current) applyWidth(dragRef.current.width) })
  }
  const endResize = (): void => {
    const d = dragRef.current
    if (!d) return   // up 之后 lostpointercapture 还会来一次
    dragRef.current = null
    cancelAnimationFrame(rafRef.current); rafRef.current = 0
    const { save } = stepResize(d, { type: 'end' })
    if (save == null) return
    applyWidth(save); setUserW(save)
    try { localStorage.setItem(WIDTH_KEY, String(save)) } catch { /* 存不了就只在本次有效 */ }
  }

  const myId = persp?.me ?? null
  // 窗口主人不在成员表里（刚离开 / 状态未到）→ 回退显示我自己的窗口（taskPanelStore 约定）
  const memberId = ps.memberId && (ps.memberId === DEPARTED_ID || members.some((m) => m.id === ps.memberId)) ? ps.memberId : myId
  const task = ps.view === 'detail' && ps.taskId ? snap.tasks.find((x) => x.id === ps.taskId) ?? null : null

  return (
    <aside ref={asideRef} className={`task-sheet${open ? ' open' : ''}`} role="complementary" aria-label={t('teamTasks.panel.aria')} tabIndex={-1} aria-hidden={!open}
      style={width != null ? { ['--sheet-w' as string]: `${width}px` } : undefined} data-rp-region data-task-sheet>
      <div className="tk-resize" role="separator" aria-orientation="vertical" aria-label={t('teamTasks.resize')}
        onPointerDown={onResizeDown} onPointerMove={onResizeMove} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} />
      <div className="tk-sheet-body">
        {open && spaceId && persp && memberId && (
          ps.view === 'detail' ? (
            task
              // 钻入动效：这层包裹 div 每次从列表切到详情才新挂载（class 自带入场动画，--dur-slow + --ease-out，减弱动效下关掉），不额外加状态机
              ? <div className="tk-detail-enter"><TaskDetail key={task.id} spaceId={spaceId} task={task} members={members} persp={persp} onBack={() => dispatchPanel({ type: 'back' })} onClose={requestClose} /></div>
              : <div className="tk-empty" data-tk-missing>{snap.ready ? t('teamTasks.missing') : t('teamTasks.loading')}<button type="button" className="ui-btn ui-btn--sm" onClick={() => dispatchPanel({ type: 'back' })}>{t('teamTasks.back')}</button></div>
          ) : ps.view === 'assign' ? (
            <>
              <SheetHead title={t('teamTasks.assign.title2')} onClose={requestClose} onBack={() => dispatchPanel({ type: 'back' })} />
              <AssignForm key={`${ps.assignee ?? ''}:${ps.seq}`} spaceId={spaceId} members={members} persp={persp} preset={ps.assignee} onDone={() => dispatchPanel({ type: 'back' })} onCancel={() => dispatchPanel({ type: 'back' })} />
            </>
          ) : (
            <WindowList spaceId={spaceId} memberId={memberId} members={members} persp={persp} tasks={snap.tasks} ready={snap.ready} stale={snap.stale} truncated={snap.truncated} more={snap.more}
              tab={ps.tab} scrollTo={ps.scrollTo} seq={ps.seq} onClose={requestClose} />
          )
        )}
        {open && (!persp || !spaceId) && <div className="tk-empty">{t('teamTasks.loading')}</div>}
      </div>
      <HandoffPicker />
      {confirmKey && (
        <TeamConfirm title={t('teamTasks.draft.title')} message={t('teamTasks.draft.body')} okLabel={t('teamTasks.draft.discard')} cancelLabel={t('teamTasks.draft.keep')} busy={false} error={null}
          onOk={() => { clearDraft(confirmKey); setConfirmKey(null); closeTaskPanel() }} onCancel={() => setConfirmKey(null)} />
      )}
    </aside>
  )
}

function SheetHead({ title, onClose, onBack }: { title: string; onClose: () => void; onBack?: () => void }): JSX.Element {
  const t = useT()
  return (
    <div className="tk-head">
      {onBack && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onBack} data-tk-back><ChevronLeftIcon size={14} />{t('teamTasks.back')}</button>}
      <span className="tk-head-t">{title}</span>
      <span className="tk-grow" />
      <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.close')} onClick={onClose} data-tk-close><CloseIcon size={14} /></button>
    </div>
  )
}

const LIST_TABS = ['active', 'done'] as const

function WindowList({ spaceId, memberId, members, persp, tasks, ready, stale, truncated, more, tab, scrollTo, seq, onClose }: {
  spaceId: string; memberId: string; members: TaskMember[]; persp: TaskPerspective; tasks: Task[]; ready: boolean; stale: boolean; truncated: boolean
  more: boolean | undefined; tab: 'active' | 'done'; scrollTo: 'review' | null; seq: number; onClose: () => void
}): JSX.Element {
  const t = useT()
  const bodyRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const aliveRef = useRef(true)
  const flashRef = useRef(0)
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; window.clearTimeout(flashRef.current) } }, [])
  const departed = memberId === DEPARTED_ID
  const owner = members.find((m) => m.id === memberId)
  const mine = memberId === persp.me
  const live = useMemo(() => (departed ? departedTasks(tasks, members).filter((x) => !isTerminal(x.state)) : inflightOf(tasks, memberId, persp.me)), [tasks, members, memberId, persp.me, departed])
  const done = useMemo(() => (departed ? departedTasks(tasks, members).filter((x) => isTerminal(x.state)) : finishedOf(tasks, memberId)), [tasks, members, memberId, departed])
  const groups = useMemo(() => groupByMonth(done), [done])
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)

  // 点窗口卡上的「待验收 n」：数据到了、找到第一条待验收行，才滚过去并闪一下，然后清掉 scrollTo
  useEffect(() => {
    if (scrollTo !== 'review' || tab !== 'active' || !ready) return
    const el = bodyRef.current?.querySelector<HTMLElement>('[data-task-state="review"]')
    if (!el) return
    el.scrollIntoView({ block: 'nearest' }); el.classList.add('is-flash')
    window.clearTimeout(flashRef.current)
    flashRef.current = window.setTimeout(() => el.classList.remove('is-flash'), 1600)
    dispatchPanel({ type: 'scrolled' })
  }, [scrollTo, tab, seq, ready, live.length])

  const addMode = addTaskMode(persp, owner, memberId, departed)
  const nameShown = departed ? t('teamTasks.departed') : owner ? memberNameOf(owner, t) : tasks.find((x) => x.assignee === memberId)?.assigneeName ?? ''
  const noteKey = offlineNoteKey(persp, stale)
  const tabLabel = (k: 'active' | 'done'): string => `${t(k === 'active' ? 'teamTasks.tab.active' : 'teamTasks.tab.done')}${(k === 'active' ? live : done).length > 0 ? ` · ${(k === 'active' ? live : done).length}` : ''}`
  return (
    <>
      <div className="tk-head" data-tk-head={memberId}>
        {owner && <Avatar m={{ name: owner.name, nameKey: owner.nameKey, color: owner.color, online: owner.online }} size="md" presence={false} />}
        <span className="tk-head-t">{nameShown}{youSuffix(nameShown, mine, t('teamspace.self'), t('teamTasks.you'))}</span>
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.close')} onClick={onClose} data-tk-close><CloseIcon size={14} /></button>
      </div>
      <div className="tk-seg" role="tablist">
        {LIST_TABS.map((k) => (
          <button key={k} type="button" role="tab" id={`tk-ltab-${k}`} aria-selected={tab === k} aria-controls="tk-lpanel" tabIndex={tab === k ? 0 : -1} ref={(el) => { tabRefs.current[k] = el }}
            className={tab === k ? 'is-selected' : ''} data-tk-tab={k} onClick={() => dispatchPanel({ type: 'tab', tab: k })}
            onKeyDown={(e) => {
              const i = nextTabIndex(LIST_TABS.length, LIST_TABS.indexOf(k), e.key)
              if (i === null) return
              e.preventDefault(); dispatchPanel({ type: 'tab', tab: LIST_TABS[i] }); tabRefs.current[LIST_TABS[i]]?.focus()
            }}>{tabLabel(k)}</button>
        ))}
      </div>
      {noteKey && <Notice tone={noteKey === 'teamTasks.roomGone' ? 'muted' : 'warn'} role="status" className="tk-offline" data-tk-offline>{t(noteKey)}</Notice>}
      {truncated && <Notice tone="info">{t('teamTasks.truncated')}</Notice>}
      <div className="tk-list" ref={bodyRef} role="tabpanel" id="tk-lpanel" aria-labelledby={`tk-ltab-${tab}`} data-tk-list={tab}>
        {tab === 'active' ? (
          live.length === 0
            ? <div className="tk-empty" data-tk-empty>{ready ? t('teamTasks.empty.active') : t('teamTasks.loading')}</div>
            : live.map((x) => <TaskRow key={x.id} task={x} spaceId={spaceId} memberId={memberId} members={members} persp={persp} />)
        ) : (
          <>
            {done.length === 0 && <div className="tk-empty" data-tk-empty>{ready ? t('teamTasks.empty.done') : t('teamTasks.loading')}</div>}
            {groups.map((g) => (
              <div key={g.key} className="tk-month" data-tk-month={g.key}>
                <div className="tk-grp">{t('teamTasks.month', { y: String(g.year), m: String(g.month) })}</div>
                {g.tasks.map((x) => <TaskRow key={x.id} task={x} spaceId={spaceId} memberId={memberId} members={members} persp={persp} readonly />)}
              </div>
            ))}
            {showLoadEarlier(done.length, more) && (
              <button type="button" className="ui-btn ui-btn--sm tk-more" disabled={loadingMore} data-tk-more
                onClick={() => {
                  setLoadingMore(true); setMoreError(null)
                  void loadEarlierTasks(spaceId).then((r) => { if (!aliveRef.current) return; setLoadingMore(false); if (!r.ok) setMoreError(r.error) })
                }}>{t('teamTasks.loadEarlier')}</button>
            )}
            {moreError && <Notice tone="error" data-tk-error={moreError}>{t(errorKey(moreError as Parameters<typeof errorKey>[0]))}</Notice>}
          </>
        )}
      </div>
      {addMode && tab === 'active' && (
        <div className="tk-foot">
          <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={!canWriteTasksNow(persp)} data-tk-add
            onClick={() => dispatchPanel({ type: 'openAssign', spaceId, assignee: addMode === 'mine' ? null : memberId, memberId })}>
            <PlusIcon size={12} />{t(addMode === 'mine' ? 'teamTasks.add.mine' : 'teamTasks.add.other')}
          </button>
        </div>
      )}
    </>
  )
}

function TaskRow({ task, spaceId, memberId, members, persp, readonly }: {
  task: Task; spaceId: string; memberId: string; members: TaskMember[]; persp: TaskPerspective; readonly?: boolean
}): JSX.Element {
  const t = useT()
  const lang = useLang()
  const other = members.find((m) => m.id === task.assigner)
  const fromName = other ? memberNameOf(other, t) : task.assignerName
  const needs = needsMe(task, persp.me)
  const marks = rowMarksOf(task, { now: Date.now(), lang, readonly: !!readonly, needs })
  // 任务卡改版（2026-11-12 v2，照用户给的参考卡重做版式）：浮出角标只给最紧急的一个标记（轮到你 > 等回复），
  // 不跟别的标记挤在一起；次要标记（截止 / 第 n 轮）挪到标题下方一小行。状态本身交给底部分段进度条表达，角标不重复。
  const badge = marks.find((m) => m.kind === 'turn') ?? marks.find((m) => m.kind === 'ask') ?? null
  const steps = progressStepsOf(task.state)
  const secondaryMarks = marks.filter((m) => m !== badge && m.kind !== stateMarkOf(task))
  const now = Date.now()
  const created = formatTimestampDate(task.createdAt, now, lang)
  const dueText = task.due ? formatDue(task.due, now, lang) : null
  const briefShown = briefView(task) === 'text' ? task.brief : null
  // 未读圆点（b1u）：轮到我的待处理项（确认 / 回复 / 开始 / 再交付 / 验收）里最新事件的时刻 = 签名，与本机已读签名不同即未读；
  // 点开该行，或在可见面板里连续停留 UNREAD_DWELL_MS（2 秒）即已读。「待你确认 n」不再在行上显示（详情头 / 汇总条 / 窗口卡照旧）
  const sig = readonly ? 0 : unreadSigOf(task, { id: persp.me, role: persp.role }, hasTasks2a(persp))
  const unread = useTaskUnread(spaceId, task.id, sig)
  const rowRef = useRef<HTMLDivElement>(null)
  useUnreadDwell(rowRef, unread, sig, () => markTaskRead(spaceId, task.id, sig))
  return (
    // 卡片容器带 [data-task-id][data-task-state]：「待验收 n」的滚动 + 闪烁作用在整卡；钩子名与旧界面逐字一致不改（verify 脚本按它们取元素）。
    // .ui-card.ui-card--interactive 给卡片视觉（令牌化圆角/描边/悬停）；.tk-card-open 是进详情的唯一真实交互面（button 里不能再套 button，
    // 「去验收」是并列的第二个真按钮，和参考卡右下角的独立 CTA 按钮同一个位置关系）。
    // 整体轮到我（needsMe，与窗口卡徽标同口径）：行左 accent 竖条；不弹窗、不抢焦点。未读：行加 is-unread（出场后微弱呼吸的边缘高亮）
    <div ref={rowRef} className={`ui-card ui-card--interactive tk-todo-row st-${task.state}${needs && !readonly ? ' is-turn' : ''}${unread ? ' is-unread' : ''}`} data-task-id={task.id} data-task-state={task.state}>
      {/* 浮出角标：叠在卡片右上角外缘，带小尖角指回卡内（参考卡的分类标签位置），只放一个最紧急的标记 */}
      {badge && <span className="tk-card-badge"><TaskMarks marks={[badge]} /></span>}
      <button type="button" className={`tk-todo st-${task.state}`} data-tk-row-open
        onClick={() => { if (unread) markTaskRead(spaceId, task.id, sig); dispatchPanel({ type: 'openDetail', spaceId, taskId: task.id, memberId }) }}>
        <span className="tk-card-head">
          {other && <Avatar m={{ name: other.name, nameKey: other.nameKey, color: other.color, online: other.online }} size="sm" presence={false} />}
          <span className="tk-card-from">{t('teamTasks.from', { name: fromName })}</span>
          {unread && <i className="ui-dot tk-unread-dot" role="img" aria-label={t('teamTasks.unread')} data-tk-unread-dot />}
        </span>
        <h3 className="tk-card-title">{task.title}</h3>
        {secondaryMarks.length > 0 && <span className="tk-card-marks"><TaskMarks marks={secondaryMarks} /></span>}
        <div className="tk-card-meta">
          <div className="tk-card-meta-col"><span className="lb">{t('teamTasks.card.createdLabel')}</span><span className="v">{created}</span></div>
          {dueText && <div className="tk-card-meta-col"><span className="lb">{t('teamTasks.card.dueLabel')}</span><span className="v">{dueText}</span></div>}
        </div>
        {briefShown && <p className="tk-card-brief">{briefShown}</p>}
      </button>
      <div className="tk-card-foot">
        {steps && <TaskProgress state={task.state} />}
        {!readonly && <GoReview spaceId={spaceId} task={task} persp={persp} compact emphasize onBeforeOpen={() => { if (unread) markTaskRead(spaceId, task.id, sig) }} />}
      </div>
    </div>
  )
}
