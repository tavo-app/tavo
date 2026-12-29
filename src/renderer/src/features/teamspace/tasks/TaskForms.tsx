import { applyRejectSeed } from './reviewDraftAdoption.ts'
// 任务表单：派活（AssignForm，面板里的第三个视图）、交付（DeliverForm）、填理由（ReasonForm：婉拒 / 无法完成 / 退回 / 取消）。
// 规矩：校验与消息拼装全走 taskFormModel，发送与重试走 taskOps（useTaskAction，formKey 各表单不同，msg.id 与草稿同键）；
// 失败（超限 / 房主离线 / 落盘失败……）保留草稿并给具体原因，成功才 clearDraft；Esc 只关表单（preventDefault，面板不跟着关；输入法组字中的 Esc 不算）；
// 链接旁提示「文件内容不上传」，粘本机路径 / 非法链接当场显示具体原因并置灰提交（§三.9）。草稿只在内存，应用重启即丢。
// 截止时间用自绘的 DueTimePicker（不用原生 date 框：英文界面会按系统区域显示「日/月/年」，也选不了时刻）。
import { memberNameOf } from '../teamViewModel.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { cpLen } from '../../../../../shared/roomCards.ts'
import { TASK_LIMITS } from '../../../../../shared/roomTasks.ts'
import { useT } from '../../../i18n.ts'
import { CloseIcon, PlusIcon } from '../../../ui/Icons'
import { Notice, NoticeIcon } from '../../../ui/Notice'
import { Avatar } from '../TeamStack.tsx'
import { useTeamCards } from '../cards/cardsStore.ts'
import { cardRefTitle } from './TaskRefs.tsx'
import {
  EMPTY_ASSIGN, EMPTY_DELIVER, buildAssignMsg, buildDeliverMsg, buildReasonMsg, checkAssign, checkDeliver, checkReason, clearDraft, draftKey, getDraft, setDraft, shouldRefocusAfterSend, submitBlock, submitState,
  type AssignDraft, type DeliverDraft, type Problem, type ReasonKind
} from './taskFormModel.ts'
import { errorParams, useTaskAction } from './taskOps.ts'
import { canAssignTo, errorKey, hasTasks2a, type TaskErrorLike, type TaskMember, type TaskPerspective } from './tasksModel.ts'
import { MetadataFields } from './TaskMetadata.tsx'
import { DueTimePicker } from './DueTimePicker.tsx'

/** 发送失败后把焦点放回表单第一个可用字段（见 shouldRefocusAfterSend）；返回挂在表单根节点上的 ref */
function useRefocusAfterFail(busy: boolean): React.RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null)
  const prev = useRef(busy)
  useEffect(() => {
    const was = prev.current
    prev.current = busy
    const root = ref.current
    if (!root || !shouldRefocusAfterSend(was, busy, root.contains(document.activeElement))) return
    root.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled), button:not(:disabled)')?.focus()
  }, [busy])
  return ref
}

const problemKey = (p: Problem): `teamTasks.problem.${Problem}` => `teamTasks.problem.${p}`

/** Esc 只关表单：输入法组字中的 Esc 是取消候选，不处理；其余 preventDefault（面板看到 defaultPrevented 就不连带返回 / 关闭） */
function escClose(e: React.KeyboardEvent, onCancel: () => void): void {
  if (e.key !== 'Escape') return
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
  e.preventDefault()
  e.stopPropagation()
  onCancel()
}

function Counter({ n, max }: { n: number; max: number }): JSX.Element {
  return <span className={`tk-count${n > max ? ' is-over' : ''}`}>{n} / {max}</span>
}

function FieldProblem({ p }: { p: Problem | null | undefined }): JSX.Element | null {
  const t = useT()
  // 'empty' 只让提交置灰，不在字段下报「不能为空」（还没填就红字是打扰）
  if (!p || p === 'empty') return null
  return <div className="tk-field-err" role="alert" data-tk-problem={p}>{t(problemKey(p))}</div>
}

function ErrorLine({ code, onClear }: { code: TaskErrorLike | null; onClear?: () => void }): JSX.Element | null {
  const t = useT()
  if (!code) return null
  const msg = t(errorKey(code), errorParams(code))
  // onDismiss 与 dismissLabel 同给同不给（Notice 的联合类型）：没有 onClear 就不出 ×
  return onClear
    ? <Notice tone="error" data-tk-error={code} onDismiss={onClear} dismissLabel={t('teamTasks.dismiss')}>{msg}</Notice>
    : <Notice tone="error" data-tk-error={code}>{msg}</Notice>
}

/** 提交按钮为什么灰着：发送中 / 有问题 / 没填完 → 中性小字（没碰字段前不报红）。房主离线不在这里，见 OfflineIcon */
function SubmitHint({ block, id }: { block: ReturnType<typeof submitBlock>; id: string }): JSX.Element | null {
  const t = useT()
  if (!block || block.kind === 'offline') return null
  return <div id={id} className="tk-hint" role="status" data-tk-block={block.kind}>{t(block.key)}</div>
}

/** 房主离线：提交钮旁一个纯 icon 提示（悬停 / 聚焦看全文；提交钮的 aria-describedby 指向它的 hidden 说明节点）。
 *  不再用红色错误条——用户会读成「我填错了」（盘点割裂点 2，demo 1a） */
function OfflineIcon({ block, id }: { block: ReturnType<typeof submitBlock>; id: string }): JSX.Element | null {
  const t = useT()
  if (block?.kind !== 'offline') return null
  return <NoticeIcon tone="warn" text={t(block.key)} descId={id} data-tk-offline />
}

/** 链接输入列表：每行一个 https 链接，逐行校验（本机路径 / 非法链接当场给原因）；链接 + 团队卡片合计最多 TASK_LIMITS.refs 条 */
function LinkInputs({ links, problems, onChange, max }: { links: string[]; problems: Array<Problem | null>; onChange: (v: string[]) => void; max: number }): JSX.Element {
  const t = useT()
  return (
    <div className="tk-links">
      {links.map((v, i) => (
        <div key={i} className="tk-link-row">
          <input className={`ui-input tk-mono${problems[i] ? ' is-error' : ''}`} value={v} placeholder="https://…" aria-label={t('teamTasks.form.link')} aria-invalid={!!problems[i]}
            onChange={(e) => onChange(links.map((x, j) => (j === i ? e.target.value : x)))} />
          <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.form.linkRemove')} onClick={() => onChange(links.filter((_, j) => j !== i))}><CloseIcon size={12} /></button>
          {problems[i] && <div className="tk-field-err" role="alert" data-tk-link-problem={problems[i]}>{t(problemKey(problems[i] as Problem))}</div>}
        </div>
      ))}
      <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-link-add" disabled={links.length >= max} title={links.length >= max ? t('teamTasks.problem.refs', { n: TASK_LIMITS.refs }) : undefined}
        onClick={() => onChange([...links, ''])}><PlusIcon size={12} />{t('teamTasks.form.linkAdd')}</button>
      <div className="tk-hint">{t('teamTasks.form.linkHint')}</div>
    </div>
  )
}

/** 理由表单（婉拒 / 无法完成 / 退回 / 取消）：必填的不填不让提交；Esc 只关表单。
 *  offline = 房主离线（表单内部自己显示离线提示并置灰提交，调用方只传布尔）。
 *  注意：useState 初值（草稿）只在挂载时读一次——调用方必须用 key（任务 id + kind）强制重挂 */
export function ReasonForm({ kind, spaceId, taskId, onDone, onCancel, offline, adoption, rejectReason, unsupported, onAdoptionPending, onAdoptionResult }: {
  unsupported?: boolean; onAdoptionPending?: () => void; onAdoptionResult?: (unknown: boolean) => void
  adoption?: { draftId: string }; rejectReason?: string
  kind: ReasonKind; spaceId: string; taskId: string; onDone: () => void; onCancel: () => void; offline?: boolean
}): JSX.Element {
  const t = useT()
  const key = draftKey(spaceId, `reason:${taskId}:${kind}`)
  const dirty = useRef(false)
  const [reason, setReason] = useState(() => applyRejectSeed(getDraft<string>(key), rejectReason ?? '', dirty.current))
  useEffect(() => {
    if (rejectReason === undefined || dirty.current || getDraft<string>(key) !== undefined) return
    const seeded = applyRejectSeed(undefined, rejectReason, dirty.current)
    setReason(seeded); setDraft(key, seeded)
  }, [key, rejectReason])
  const act = useTaskAction(spaceId, key, adoption)
  const shownReason = act.unconfirmed?.reason ?? reason
  const problem = checkReason(kind, shownReason)
  const required = kind !== 'cancel'
  const update = (v: string): void => { dirty.current = true; act.clearError(); setReason(v); setDraft(key, v) }
  const formRef = useRefocusAfterFail(act.busy)
  const block = submitBlock(submitState([problem]), { offline: !!offline, busy: act.busy }, kind)
  const submit = (): void => {
    if (act.unconfirmed) { void act.reconcile(); return }
    if (block || unsupported) return
    if (adoption) onAdoptionPending?.()
    void act.run((id) => buildReasonMsg(kind, taskId, reason, id), () => { clearDraft(key); onDone() }, adoption ? (result) => onAdoptionResult?.(!result.ok && result.error === 'adoption-unknown') : undefined)
  }
  return (
    <div ref={formRef} className="ui-card ui-card--sub tk-form" data-tk-form={`reason-${kind}`} onKeyDown={(e) => escClose(e, onCancel)}>
      <fieldset className="tk-fs" disabled={act.busy}>
      <label className="tk-fl">
        <span>{t(`teamTasks.reason.${kind}` as 'teamTasks.reason.reject')}{required ? '' : ` · ${t('teamTasks.form.optional')}`}</span>
        <Counter n={cpLen(shownReason.trim())} max={TASK_LIMITS.reason} />
      </label>
      <textarea className={`ui-input tk-ta${problem === 'too-long' ? ' is-error' : ''}`} rows={3} autoFocus value={shownReason} readOnly={!!act.unconfirmed} aria-invalid={problem === 'too-long'}
        placeholder={t(`teamTasks.reason.${kind}Ph` as 'teamTasks.reason.rejectPh')} onChange={(e) => { if (!act.unconfirmed) update(e.target.value) }} />
      <FieldProblem p={problem} />
      </fieldset>
      {act.unconfirmed && <Notice tone="info" data-tk-reason-unconfirmed>{t('teamTasks.rv.unconfirmed')}</Notice>}
      <ErrorLine code={act.error} onClear={act.clearError} />
      <SubmitHint block={act.unconfirmed ? null : block} id={`${key}:why`} />
      <div className="tk-form-f">
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{t('teamTasks.form.cancel')}</button>
        <OfflineIcon block={act.unconfirmed ? null : block} id={`${key}:why`} />
        <button type="button" className={`ui-btn ui-btn--sm ${kind === 'cancel' || kind === 'abandon' ? 'ui-btn--danger' : 'ui-btn--primary'}`} disabled={act.busy || (!act.unconfirmed && (!!block || unsupported))} aria-describedby={!act.unconfirmed && block ? `${key}:why` : undefined}
          data-tk-submit={`reason-${kind}`} onClick={submit}>{t(act.unconfirmed ? 'teamTasks.rv.retryReject' : `teamTasks.reason.${kind}Go` as 'teamTasks.reason.rejectGo')}</button>
      </div>
    </div>
  )
}

/** 交付表单：一句话摘要 + 链接（文件内容不上传）。失败保留草稿。offline 同 ReasonForm；useState 初值只在挂载读，调用方须用 key（任务 id）强制重挂 */
export function DeliverForm({ spaceId, taskId, onDone, onCancel, offline, caps = 1 }: {
  spaceId: string; taskId: string; onDone: () => void; onCancel: () => void; offline?: boolean; caps?: number
}): JSX.Element {
  const t = useT()
  const key = draftKey(spaceId, `deliver:${taskId}`)
  const [d, setD] = useState<DeliverDraft>(() => getDraft<DeliverDraft>(key) ?? EMPTY_DELIVER)
  const act = useTaskAction(spaceId, key)
  const check = useMemo(() => checkDeliver(d), [d])
  const update = (n: DeliverDraft): void => { act.clearError(); setD(n); setDraft(key, n) }
  const formRef = useRefocusAfterFail(act.busy)
  const unsupported = !!d.git && caps < 3
  const block = submitBlock(submitState([check.summary, check.refs, check.git, ...(unsupported ? ['bad' as const] : []), ...check.links]), { offline: !!offline, busy: act.busy }, 'deliver')
  const submit = (): void => {
    if (block) return
    void act.run((id) => buildDeliverMsg(taskId, d, id, caps), () => { clearDraft(key); onDone() })
  }
  return (
    <div ref={formRef} className="ui-card ui-card--sub tk-form" data-tk-form="deliver" onKeyDown={(e) => escClose(e, onCancel)}>
      <fieldset className="tk-fs" disabled={act.busy}>
      <label className="tk-fl"><span>{t('teamTasks.deliver.summary')}</span><Counter n={cpLen(d.summary.trim())} max={TASK_LIMITS.summary} /></label>
      <textarea className={`ui-input tk-ta${check.summary === 'too-long' ? ' is-error' : ''}`} rows={3} autoFocus value={d.summary} placeholder={t('teamTasks.deliver.summaryPh')}
        aria-invalid={check.summary === 'too-long'} onChange={(e) => update({ ...d, summary: e.target.value })} />
      <FieldProblem p={check.summary} />
      <MetadataFields kind="git" value={d.git} supported={caps >= 3} onChange={(git) => update({ ...d, git: git as DeliverDraft['git'] })} />
      <FieldProblem p={check.git} />
      <div className="tk-fl"><span>{t('teamTasks.deliver.links')}</span></div>
      <LinkInputs links={d.links} problems={check.links} max={TASK_LIMITS.refs - d.cards.length} onChange={(links) => update({ ...d, links })} />
      {check.refs && <div className="tk-field-err" role="alert" data-tk-problem="refs">{t('teamTasks.problem.refs', { n: TASK_LIMITS.refs })}</div>}
      </fieldset>
      <ErrorLine code={act.error} onClear={act.clearError} />
      <SubmitHint block={block} id={`${key}:why`} />
      <div className="tk-form-f">
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{t('teamTasks.form.cancel')}</button>
        <OfflineIcon block={block} id={`${key}:why`} />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={!!block} aria-describedby={block ? `${key}:why` : undefined} data-tk-submit="deliver" onClick={submit}>{t('teamTasks.deliver.go')}</button>
      </div>
    </div>
  )
}

/** 派活表单（面板里的第三个视图）：选人（不含自己与「仅查看」）+ 标题 + 说明 / 验收标准 + 期望时间 + 链接 / 团队卡片引用。房主离线时提交置灰（persp.online）。useState 初值（草稿 / 预选人）只在挂载读，调用方须用 key（预选人 id）强制重挂 */
export function AssignForm({ spaceId, members, persp, preset, onDone, onCancel }: {
  spaceId: string; members: TaskMember[]; persp: TaskPerspective; preset: string | null; onDone: () => void; onCancel: () => void
}): JSX.Element {
  const t = useT()
  const key = draftKey(spaceId, 'assign')
  const eligible = useMemo(() => members.filter((m) => canAssignTo(persp, m)), [members, persp])
  // 旧房主（taskCaps < 2）只收纯日期截止：选择器只给选日期，草稿里已有的带时刻值报 due-time
  const dueTime = hasTasks2a(persp)
  const ctx = useMemo(() => ({ selfId: persp.me, members: members.map((m) => ({ id: m.id, role: m.role })), dueTime }), [members, persp.me, dueTime])
  const [d, setD] = useState<AssignDraft>(() => {
    const saved = getDraft<AssignDraft>(key) ?? EMPTY_ASSIGN
    const pick = preset && eligible.some((m) => m.id === preset) ? preset : eligible.some((m) => m.id === saved.assignee) ? saved.assignee : ''
    return { ...saved, assignee: pick }
  })
  const act = useTaskAction(spaceId, key)
  const cards = useTeamCards(spaceId).cards
  const check = useMemo(() => checkAssign(d, ctx), [d, ctx])
  const update = (n: AssignDraft): void => { act.clearError(); setD(n); setDraft(key, n) }
  const offline = !persp.online
  const formRef = useRefocusAfterFail(act.busy)
  const unsupported = !!d.project && (persp.caps ?? 1) < 3
  const block = submitBlock(submitState([check.project, ...(unsupported ? ['bad' as const] : []), check.assignee, check.title, check.brief, check.due, check.refs, ...check.links]), { offline, busy: act.busy }, 'assign')
  const submit = (): void => {
    if (block) return
    void act.run((id) => buildAssignMsg(d, id, persp.caps ?? 1), () => { clearDraft(key); onDone() })
  }
  const refMax = TASK_LIMITS.refs - d.cards.length
  return (
    <div ref={formRef} className="tk-assign" data-tk-form="assign" onKeyDown={(e) => escClose(e, onCancel)}>
      <fieldset className="tk-fs" disabled={act.busy}>
      <div className="tk-fl"><span>{t('teamTasks.assign.to')}</span></div>
      <div className="tk-pick" role="radiogroup" aria-label={t('teamTasks.assign.to')}>
        {eligible.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={d.assignee === m.id} className={`tk-pick-row${d.assignee === m.id ? ' is-selected' : ''}`} data-tk-assignee={m.id}
            onClick={() => update({ ...d, assignee: m.id })}>
            <Avatar m={{ name: m.name, nameKey: m.nameKey, color: m.color, online: m.online }} size="sm" presence={false} />
            <span>{memberNameOf(m, t)}</span>
          </button>
        ))}
        {eligible.length === 0 && <div className="tk-hint">{t('teamTasks.assign.noOne')}</div>}
      </div>
      <FieldProblem p={check.assignee} />
      <label className="tk-fl"><span>{t('teamTasks.assign.title')}</span><Counter n={cpLen(d.title.trim())} max={TASK_LIMITS.title} /></label>
      <input className={`ui-input${check.title === 'too-long' ? ' is-error' : ''}`} value={d.title} autoFocus placeholder={t('teamTasks.assign.titlePh')} aria-invalid={check.title === 'too-long'}
        onChange={(e) => update({ ...d, title: e.target.value })} />
      <FieldProblem p={check.title} />
      <label className="tk-fl"><span>{t('teamTasks.assign.brief')}</span><Counter n={cpLen(d.brief.trim())} max={TASK_LIMITS.brief} /></label>
      <textarea className={`ui-input tk-ta${check.brief ? ' is-error' : ''}`} rows={5} value={d.brief} placeholder={t('teamTasks.assign.briefPh')} aria-invalid={!!check.brief}
        onChange={(e) => update({ ...d, brief: e.target.value })} />
      <FieldProblem p={check.brief} />
      <div className="tk-hint">{t('teamTasks.assign.briefHint')}</div>
      <MetadataFields kind="project" value={d.project} supported={(persp.caps ?? 1) >= 3} onChange={(project) => update({ ...d, project: project as AssignDraft['project'] })} />
      <FieldProblem p={check.project} />
      <div className="tk-fl"><span id={`${key}:due`}>{t('teamTasks.assign.due')}</span></div>
      <DueTimePicker value={d.due} dateOnly={!dueTime} invalid={!!check.due} labelId={`${key}:due`} onChange={(due) => update({ ...d, due })} />
      <FieldProblem p={check.due} />
      <div className="tk-hint">{t('teamTasks.assign.dueHint')}</div>
      <div className="tk-fl"><span>{t('teamTasks.assign.refs')}</span></div>
      <LinkInputs links={d.links} problems={check.links} max={refMax} onChange={(links) => update({ ...d, links })} />
      {cards.length > 0 && d.links.length + d.cards.length < TASK_LIMITS.refs && (
        <select className="ui-input tk-card-pick" value="" aria-label={t('teamTasks.assign.cardPick')} onChange={(e) => { if (e.target.value) update({ ...d, cards: [...d.cards, e.target.value] }) }}>
          <option value="">{t('teamTasks.assign.cardPick')}</option>
          {cards.filter((c) => !d.cards.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{cardRefTitle(cards, c.id) ?? t('teamTasks.ref.card')}</option>)}
        </select>
      )}
      {d.cards.length > 0 && (
        <div className="tk-cardrefs">
          {d.cards.map((id) => (
            <span key={id} className="ui-chip tk-card-chip" data-tk-card-ref={id}>
              {cardRefTitle(cards, id) ?? t('teamTasks.ref.card')}
              <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.form.linkRemove')} onClick={() => update({ ...d, cards: d.cards.filter((x) => x !== id) })}><CloseIcon size={10} /></button>
            </span>
          ))}
        </div>
      )}
      {check.refs && <div className="tk-field-err" role="alert" data-tk-problem="refs">{t('teamTasks.problem.refs', { n: TASK_LIMITS.refs })}</div>}
      </fieldset>
      <ErrorLine code={act.error} onClear={act.clearError} />
      <SubmitHint block={block} id={`${key}:why`} />
      <div className="tk-form-f">
        <span className="tk-grow" />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{t('teamTasks.form.cancel')}</button>
        <OfflineIcon block={block} id={`${key}:why`} />
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={!!block} aria-describedby={block ? `${key}:why` : undefined} data-tk-submit="assign" onClick={submit}>{t('teamTasks.assign.go')}</button>
      </div>
    </div>
  )
}
