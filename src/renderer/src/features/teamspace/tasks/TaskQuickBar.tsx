import { RoomSendEntry } from './RoomSendEntry.tsx'
// 对话上的本机团队任务投影。状态写入只在按钮点击 / 原表单提交；不接 agent 消息与发送队列。
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { handoffScopes, selectHandoffScope } from './handoffScope.ts'
import type { Task, TaskEntry } from '../../../../../shared/roomTasks.ts'
import { collectLeaves } from '../../../layout.ts'
import { useStore } from '../../../store'
import { focusInputOf } from '../../../store/inputFocusTargets.ts'
import { useT } from '../../../i18n.ts'
import { MoreIcon, ChevronDownIcon } from '../../../ui/Icons'
import { isImeComposing } from '../../../ui/imeEnter.ts'
import { Menu, useMenuTrigger } from '../../../ui/Menu.tsx'
import { Notice, NoticeIcon } from '../../../ui/Notice'
import { Popover } from '../../../ui/Popover.tsx'
import { Tag } from '../../../ui/Tag.tsx'
import type { TagGlyph } from '../../../ui/tagModel.ts'
import type { CanvasMenuItem, MenuPoint } from '../../../ui/CanvasContextMenu.tsx'
import { useRoomStatusSnapshot } from '../roomStatusStore.ts'
import { memberNameOf, teamViewOf, type TeamView } from '../teamViewModel.ts'
import { isKeyRepeatActivation } from '../teamConfirmModel.ts'
import { handoffToAgent } from './handoff.ts'
import { bindingsOfLeaf, getBindingsVersion, subscribeBindings, unbindHandoff, type LeafBinding } from './handoffBindings.ts'
import { getHandoffRunning, subscribeHandoffRunning } from './handoffLock.ts'
import { orderBars, quickBarModel, WRITE_ACTIONS, type QbAction, type QuickBar } from './quickBarModel.ts'
import { quickBarFit, quickBarLayout, type QbFit } from './quickBarLayout.ts'
import { focusAfterQuickBar } from './quickBarFocus.ts'
import { isTextEntry, reviewIntent } from './reviewModel.ts'
import { HandoffNote, type HandoffFail } from './TaskHandoff.tsx'
import { ConfirmList } from './TaskConfirmList.tsx'
import { DeliverForm, ReasonForm } from './TaskForms.tsx'
import { LocalTaskDraftPreview } from './LocalTaskDraftPreview.tsx'
import { clearDraft, draftKey } from './taskFormModel.ts'
import { errorParams, useTaskAction } from './taskOps.ts'
import { taskEntryIntent } from './taskEntryIntent.ts'
import { openAssignForm, openTaskDetail } from './taskPanelActions.ts'
import { errorKey, taskMembersOf, taskPerspectiveOf, type TaskPerspective } from './tasksModel.ts'
import { getTasksSnapshot, getTasksVersion, subscribeTasks, useTeamTasks, watchTasks } from './tasksStore.ts'

type Choice = LeafBinding & { task: Task; persp: TaskPerspective; view: TeamView }
type PopAction = Extract<QbAction, 'deliver' | 'decline' | 'abandon' | 'confirm'>
const choiceKey = (c: LeafBinding): string => `${c.kind}\n${c.spaceId}\n${c.taskId}`
const isPopAction = (a: QbAction): a is PopAction => a === 'deliver' || a === 'decline' || a === 'abandon' || a === 'confirm'
const GLYPHS: Record<QuickBar['status']['key'], TagGlyph> = { todo: 'ring0', doing: 'ring50', doingReturned: 'back', waitReview: 'clock', toReview: 'boxCheck', returned: 'back', other: 'ring0' }

export function TaskQuickBar({ leafId }: { leafId: string }): JSX.Element | null {
  const t = useT()
  const tabs = useStore((s) => s.tabs)
  const canvas = useStore((s) => s.canvas)
  const spaces = useStore((s) => s.spaces)
  const room = useRoomStatusSnapshot()
  const bindingVersion = useSyncExternalStore(subscribeBindings, getBindingsVersion)
  useSyncExternalStore(subscribeTasks, getTasksVersion)
  useSyncExternalStore(handoffScopes.subscribe, handoffScopes.revision)
  const selected = handoffScopes.selected(leafId)
  const [held, setHeld] = useState<string | null>(null)
  const pane = tabs.flatMap((tab) => collectLeaves(tab.root)).find((leaf) => leaf.id === leafId)?.pane
  const eligible = !!pane && pane.kind === 'agent' && !pane.owner
  const bindings = useMemo(() => eligible ? bindingsOfLeaf(leafId, canvas.frames) : [], [eligible, leafId, canvas.frames, bindingVersion])
  const watchedSpaces = [...new Set(bindings.map((b) => b.spaceId))].sort().join('\n')
  // 多绑定排序需看全部空间；与面板 / 选中项的 useTeamTasks 共用引用计数，不多开隧道连接。
  useEffect(() => { const offs = watchedSpaces ? watchedSpaces.split('\n').map(watchTasks) : []; return () => { for (const off of offs) off() } }, [watchedSpaces])
  const choices: Choice[] = []
  for (const b of bindings) {
    const space = spaces.find((s) => s.id === b.spaceId && s.kind === 'team')
    const snap = getTasksSnapshot(b.spaceId)
    const task = snap.tasks.find((item) => item.id === b.taskId)
    const view = space && room ? teamViewOf(space, room, Date.now(), { selfName: t('teamspace.self') }) : null
    const persp = taskPerspectiveOf(view, snap)
    if (task && view && persp) choices.push({ ...b, task, view, persp })
  }
  const active = choices.filter((c) => quickBarModel(c.task, c.persp, c.kind) !== null)
  const ordered = orderBars(active).map((i) => active[i])
  // 弹层开着时保留同一组件到用户关闭，让动作失效 Notice 可见；不自动换到另一条任务。
  const current = choices.find((c) => choiceKey(c) === held) ?? ordered.find((c) => choiceKey(c) === selected) ?? ordered[0]
  return eligible && current ? <BoundQuickBar key={choiceKey(current)} leafId={leafId} choice={current} choices={ordered}
    onSelect={(key) => {
      const c = choices.find((c) => choiceKey(c) === key)
      if (c) void selectHandoffScope({ agentLeafId: leafId, ...(c.binding.nodeId ? { agentNodeId: c.binding.nodeId } : {}), kind: c.kind, spaceId: c.spaceId, taskId: c.taskId }).then(() => setHeld(null))
    }} onHold={(open) => setHeld(open ? choiceKey(current) : null)} /> : null
}

function BoundQuickBar({ leafId, choice, choices, onSelect, onHold }: { leafId: string; choice: Choice; choices: Choice[]; onSelect: (key: string) => void; onHold: (open: boolean) => void }): JSX.Element | null {
  const t = useT()
  const { kind, spaceId, taskId, view, persp } = choice
  const snap = useTeamTasks(spaceId)
  const task = snap.tasks.find((item) => item.id === taskId) ?? choice.task
  const model = quickBarModel(task, persp, kind)
  const root = useRef<HTMLDivElement>(null)
  const wideProbe = useRef<HTMLDivElement>(null)
  const midProbe = useRef<HTMLDivElement>(null)
  const popAnchor = useRef<HTMLElement | null>(null)
  const [fit, setFit] = useState<QbFit>('narrow')
  const [pop, setPop] = useState<{ action: PopAction; initialIds: string[] } | null>(null)
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const [switchMenu, setSwitchMenu] = useState<MenuPoint | null>(null)
  const more = useMenuTrigger(menu !== null)
  const switcher = useMenuTrigger(switchMenu !== null)
  const [live, setLive] = useState({ seq: 0, text: '' })
  const [refillFail, setRefillFail] = useState<HandoffFail | null>(null)
  const running = useSyncExternalStore(subscribeHandoffRunning, getHandoffRunning)
  const tid = useId()
  const offId = useId()
  const kStart = draftKey(spaceId, `start:${task.id}`)
  const start = useTaskAction(spaceId, kStart)
  const previous = useRef(model)
  if (model) previous.current = model
  const bar = model ?? (pop ? previous.current : null)
  const members = taskMembersOf(view)
  const nameOf = (id: string, fallback: string): string => { const member = members.find((m) => m.id === id); return member ? memberNameOf(member, t) : fallback }
  const assigner = nameOf(task.assigner, task.assignerName)
  const statusText = bar ? t(`teamTasks.qbar.st.${bar.status.key}`, { n: task.round, name: assigner }) : ''
  const announce = (text: string): void => setLive((old) => ({ seq: old.seq + 1, text }))
  const focusRoot = (action: PopAction | 'start'): void => focusAfterQuickBar(action, {
    frame: (run) => { requestAnimationFrame(run) }, root: () => root.current, input: () => { focusInputOf(leafId) }
  })
  const closePop = (): void => { setPop(null); onHold(false) }
  const finish = (action: PopAction): void => {
    closePop(); focusRoot(action)
    const text = action === 'deliver' ? t('teamTasks.qbar.done.deliver', { name: assigner }) : t('teamTasks.qbar.done.reason')
    announce(text)
    if (action === 'decline' || action === 'abandon') useStore.getState().showSpaceToast({ text, actions: [] })
  }
  const openPop = (action: PopAction, anchor: HTMLElement | null): void => { popAnchor.current = anchor; setPop({ action, initialIds: model?.confirmIds ?? [] }); onHold(true) }
  const confirmed = useRef(0)
  useEffect(() => {
    if (pop?.action !== 'confirm') { confirmed.current = 0; return }
    const done = pop.initialIds.filter((id) => !model?.confirmIds.includes(id)).length
    if (done > confirmed.current) { confirmed.current = done; announce(t('teamTasks.qbar.done.confirm', { n: done })) }
  }, [pop, model?.confirmIds.join('\n'), t])
  useLayoutEffect(() => {
    const measure = (): void => {
      const el = root.current
      if (!el) return
      const next = quickBarFit(el.clientWidth, { wide: wideProbe.current?.scrollWidth ?? 0, mid: midProbe.current?.scrollWidth ?? 0 })
      setFit((old) => old === next ? old : next)
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    for (const el of [root.current, wideProbe.current, midProbe.current]) if (el) ro?.observe(el)
    return () => ro?.disconnect()
  }, [statusText, task.title, model?.primary, model?.secondary, choices.length, t])

  if (!bar) return null
  const layout = quickBarLayout(bar, fit)
  const allActions = model ? [model.primary, model.secondary, ...model.extra] : []
  const actionBlocked = (action: QbAction): boolean => action === 'confirm' ? bar.confirmBlocked : WRITE_ACTIONS.has(action) && bar.writeBlocked
  const actionDisabled = (action: QbAction): boolean => !allActions.includes(action) || start.busy || actionBlocked(action)
  const label = (action: QbAction, short = false): string => action === 'confirm' ? t('teamTasks.qbar.act.confirm', { n: bar.confirmIds.length }) : t(`teamTasks.qbar.act.${short && action === 'deliver' ? 'deliverShort' : action}`)
  const statusTag = (): JSX.Element => <Tag tier="progress" tone="neutral" glyph={GLYPHS[bar.status.key]} label={statusText} data-tk-qbar-status={bar.status.key} />
  const actionButton = (action: QbAction): JSX.Element => (
    <button key={action} type="button" className={`ui-btn ui-btn--sm${action === (bar.primary ?? bar.secondary) ? ' ui-btn--primary' : ''}`} data-tk-qbar-act={action}
      disabled={actionDisabled(action)} aria-busy={start.busy && action === 'start' || undefined} aria-describedby={bar.offline && actionBlocked(action) ? offId : undefined}
      onClick={(e) => {
        if (e.defaultPrevented || actionDisabled(action)) return
        start.clearError(); setRefillFail(null)
        if (action === 'start') {
          void start.run((id) => ({ id, type: 'start', task: task.id, payload: {} }), () => { clearDraft(kStart); announce(t('teamTasks.qbar.done.start')); focusRoot('start') })
        } else if (action === 'review') {
          useStore.getState().setActiveSpace(spaceId)
          reviewIntent.request(spaceId, task.id, Date.now())
          if (!openTaskDetail(spaceId, task.id)) reviewIntent.take(spaceId, task.id, Date.now())
        } else if (isPopAction(action)) openPop(action, e.currentTarget)
      }}>{label(action, layout.shortLabel)}</button>
  )
  const menuItems: CanvasMenuItem[] = layout.menu.map((item): CanvasMenuItem => {
    if (item === 'status') return { label: statusText, disabled: true, onClick: () => undefined }
    if (item === 'open') return { label: t('teamTasks.qbar.menu.open'), onClick: () => { useStore.getState().setActiveSpace(spaceId); openTaskDetail(spaceId, task.id) } }
    if (item === 'assign') return { label: t('teamTasks.qbar.menu.assign'), onClick: () => { useStore.getState().setActiveSpace(spaceId); openAssignForm(spaceId) } }
    if (item === 'unbind') return { label: t('teamTasks.qbar.menu.unbind'), onClick: () => unbindHandoff(kind, spaceId, task.id) }
    if (item === 'refill') return { label: t('teamTasks.qbar.menu.refill'), disabled: running !== null, onClick: async () => {
      if (getHandoffRunning()) return
      setRefillFail(null)
      const mode = kind === 'review' ? 'review' : 'handoff'
      const result = await handoffToAgent(spaceId, taskId, { mode, target: { kind: 'leaf', leafId }, noPick: true })
      if (!result.ok && result.reason === 'cancelled') useStore.getState().showSpaceToast({ text: t('teamTasks.qbar.refillGone'), actions: [{ label: t('teamTasks.qbar.menu.open'), run: () => { useStore.getState().setActiveSpace(spaceId); openTaskDetail(spaceId, task.id) } }] })
      else if (!result.ok && result.reason !== 'busy') setRefillFail({ ...result, mode })
    } }
    return { label: label(item), disabled: actionDisabled(item), onClick: () => { if (isPopAction(item) && !actionDisabled(item)) openPop(item, more.ref.current) } }
  })
  const stale = !!pop && (!model || !allActions.includes(pop.action))
  const probe = (mode: 'wide' | 'mid', ref: RefObject<HTMLDivElement>): JSX.Element => {
    const sample = quickBarLayout(bar, mode)
    return <div ref={ref} className="tk-qbar-measure" aria-hidden="true"><Tag tier="progress" tone="neutral" glyph={GLYPHS[bar.status.key]} label={statusText} />{sample.title && <span className="tk-qbar-measure-title">{task.title}</span>}{choices.length > 0 && <span className="ui-btn ui-btn--sm ui-btn--icon"><ChevronDownIcon size={12} /></span>}{sample.inline.map((a) => <span key={a} className="ui-btn ui-btn--sm">{label(a)}</span>)}{bar.offline && <span className="ui-btn ui-btn--sm ui-btn--icon">!</span>}<span className="ui-btn ui-btn--sm ui-btn--icon"><MoreIcon size={12} /></span></div>
  }
  return (
    <div ref={root} className="tk-qbar" data-tk-qbar data-tk-qbar-kind={kind} data-tk-qbar-task={task.id} data-tk-qbar-fit={fit} role="toolbar" tabIndex={-1} aria-label={t('teamTasks.qbar.aria', { title: task.title })}
      onKeyDownCapture={(e) => {
        if (isImeComposing(e) || isTextEntry(e.target as HTMLElement)) return
        if (isKeyRepeatActivation(e)) { e.preventDefault(); e.stopPropagation() }
        else if (e.key === ' ') e.stopPropagation()
      }}>
      <div className="tk-qbar-row">
        {layout.statusInline && statusTag()}
        {choices.length > 0 && <button type="button" ref={switcher.ref} {...switcher.props} className="ui-btn ui-btn--sm ui-btn--icon" data-tk-qbar-switch aria-label={t('teamTasks.qbar.scopeSelect', { n: choices.length })} data-tip={t('teamTasks.qbar.scopeSelect', { n: choices.length })}
          onClick={(e) => setSwitchMenu(switcher.intent(e) === 'close' ? null : switcher.pointOf(e.currentTarget))}><ChevronDownIcon size={12} /></button>}
        {layout.title && <span className="tk-qbar-ttl" title={task.title}>{task.title}</span>}
        {!layout.title && <span className="tk-grow" />}
        {layout.inline.map(actionButton)}
        {bar.offline && <NoticeIcon tone="warn" text={t('teamTasks.qbar.offline')} descId={offId} />}
        <button type="button" ref={more.ref} {...more.props} className="ui-btn ui-btn--sm ui-btn--icon" data-tk-qbar-more aria-label={t('teamTasks.qbar.more')} data-tip={t('teamTasks.qbar.more')}
          onClick={(e) => setMenu(more.intent(e) === 'close' ? null : more.pointOf(e.currentTarget))}><MoreIcon size={12} /></button>
      </div>
      <RoomSendEntry leafId={leafId} spaceId={spaceId} taskId={task.id} selection={{ kind: kind === 'review' ? 'delivery' : 'brief' }} />
      {probe('wide', wideProbe)}{probe('mid', midProbe)}
      <span key={live.seq} className="tk-qbar-live" data-tk-qbar-live aria-live="polite">{live.text}</span>
      {start.error && <Notice tone="error" onDismiss={start.clearError} dismissLabel={t('teamTasks.dismiss')}>{t(errorKey(start.error), errorParams(start.error))}</Notice>}
      <HandoffNote fail={refillFail} onDismiss={() => setRefillFail(null)} />
      {menu && <Menu {...menu} items={menuItems} ariaLabel={t('teamTasks.qbar.more')} returnFocusTo={more.ref} onClose={() => setMenu(null)} portalAttrs={{ 'data-tk-qbar-pop': 'menu', 'data-tk-keep': '' }} />}
      {switchMenu && <Menu {...switchMenu} items={choices.map((c) => ({ label: c.task.title, hint: t(c.kind === 'review' ? 'teamTasks.qbar.binding.review' : 'teamTasks.qbar.binding.work'), onClick: () => onSelect(choiceKey(c)) }))} ariaLabel={t('teamTasks.qbar.scopeSelect', { n: choices.length })} returnFocusTo={switcher.ref} onClose={() => setSwitchMenu(null)} portalAttrs={{ 'data-tk-qbar-pop': 'switch', 'data-tk-keep': '' }} />}
      {pop && <Popover anchor={popAnchor} open side="top" onClose={closePop} role="dialog" ariaLabelledBy={tid} className="tk-qbar-pop" portalAttrs={{ 'data-tk-qbar-pop': pop.action, 'data-tk-keep': '' }}>
        <div className="tk-qbar-pop-title" id={tid}>{label(pop.action)}</div>
        {stale ? <><Notice tone="info" data-tk-qbar-stale>{t('teamTasks.qbar.stale')}</Notice>{pop.action !== 'confirm' && <LocalTaskDraftPreview spaceId={spaceId} taskId={task.id} kind={pop.action} />}<button type="button" className="ui-btn ui-btn--sm" onClick={closePop}>{t('teamTasks.qbar.close')}</button></> : <>
          {pop.action === 'deliver' && <DeliverForm key={task.id} spaceId={spaceId} taskId={task.id} caps={persp.caps} offline={bar.writeBlocked} onDone={() => finish('deliver')} onCancel={closePop} />}
          {(pop.action === 'decline' || pop.action === 'abandon') && <ReasonForm key={`${task.id}:${pop.action}`} kind={pop.action} spaceId={spaceId} taskId={task.id} offline={bar.writeBlocked} onDone={() => finish(pop.action)} onCancel={closePop} />}
          {pop.action === 'confirm' && <ConfirmList id={`${tid}:confirm`} open spaceId={spaceId} task={task} ids={bar.confirmIds} canAct={!bar.confirmBlocked} nameOf={(e: TaskEntry) => nameOf(e.by, e.byName)} onLocate={(entryId) => { closePop(); useStore.getState().setActiveSpace(spaceId); taskEntryIntent.request(spaceId, task.id, entryId, Date.now()); if (!openTaskDetail(spaceId, task.id)) taskEntryIntent.take(spaceId, task.id, Date.now()) }} />}
        </>}
      </Popover>}
    </div>
  )
}
