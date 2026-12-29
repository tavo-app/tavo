import type { ReviewDraftOpenIntent } from '../../../../../shared/roomReviewDraft.ts'
import { MetadataView } from './TaskMetadata.tsx'
import { TaskMarks } from './TaskMarks.tsx'
import { provenanceMarksOf } from './taskMarksModel.ts'
// 「去验收」弹窗（团队任务 b1v）：钉在某一轮交付上的居中模态，看交付说明全文、链接与卡片（打开 / 复制 / 已看过）、说明与验收标准、前几轮。
// 判断全在 reviewModel.ts（纯）：reviewDialogView 每次渲染按最新 task 重算——这一轮的条目没了（gone）弹窗自己关；不再待验收（stale）只能看。
// 外壳规矩（15a「任务弹窗 ReviewDialog」）：
//  · createPortal 到 body（任务面板 / 画布节点都在带 transform 的容器里）；遮罩恒带 data-rp-portal（右侧面板「点外面收起」与 TaskPanel 的 Esc 认「弹层开着」）
//    与 data-tk-keep（画布空白判据）；层级 --z-dialog（15b）。盒子 onMouseDown 不冒泡：在弹窗里按下拖到遮罩上松手不算点外面。
//  · 焦点：useFocusTrap，初始焦点落在标题 h2（tabIndex=-1）——不落在任何按钮上：用户在「去验收」上按住回车，键盘重复会打进弹窗。关闭后 useFocusTrap 还给触发钮。
//  · window 捕获 keydown：先判归属（reviewOwnsKey：上面压着 .confirm-overlay 或焦点在别的弹层里 → 不管，免得一下 Esc 关两层），
//    再吞按键重复（swallowRepeat：只吞按钮等非输入目标，退回理由 textarea 里按住回车照常换行），
//    再按 reviewEscPlan 分层（组字中不管 / 提交中吞掉 / 先收退回表单 / 再关弹窗），处理了就 preventDefault + 原生 stopPropagation。
//  · 链接只经 openTaskRef → 主进程按（任务, 第几个）从账本取 URL、只开 https；渲染层自己不开外链、不把 URL 传给主进程。旧轮次的链接主进程取不到（它只认当前一轮），只展示与复制。
//  · 卡片「在画布上定位」成功后关弹窗（模态挡着画布）；失败行内 Notice。
// 操作区（[data-tk-rv-acts]）只给 view.canAct（当前一轮的验收人）：「验收」（主色，onClick 过 okIntent；不可撤回，但不加二次确认框——
// 初始焦点在标题 + 吞重复 + okIntent 三道已挡住按住回车）与「退回…」（原地展开 ReasonForm kind="reject"，草稿键与详情同）。
// 离线置灰 + 纯 icon；失败行内 Notice（可 × 清除、可重试，formKey 与原动作栏同键 → 重试复用 msg.id）；成功调 onLanded。
// 任务在打开期间变了（canAct 由真变假）：操作区消失、退回表单收起（草稿在草稿表里不丢），stale 提示由上面的 Notice 给。
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { suggestTalk, type Task, type TaskRef } from '../../../../../shared/roomTasks.ts'
import { useLang, useT } from '../../../i18n.ts'
import { ChevronDownIcon, CloseIcon, CopyIcon, FileIcon, GlobeIcon } from '../../../ui/Icons'
import { isImeComposing } from '../../../ui/imeEnter.ts'
import { Notice, NoticeIcon } from '../../../ui/Notice'
import { useFocusTrap } from '../../../ui/useFocusTrap.ts'
import { useTeamCards } from '../cards/cardsStore.ts'
import { okIntent } from '../teamConfirmModel.ts'
import { isSeen, linkLabelOf, reviewTargets, seenKey } from './goReviewModel.ts'
import { openTaskRef } from './openTaskRef.ts'
import { isTextEntry, refShapeOk, reviewBusy, reviewDialogView, reviewEscPlan, reviewOwnsKey, swallowRepeat, type DeliveryRound } from './reviewModel.ts'
import { getSeen } from './seenStore.ts'
import { ReasonForm } from './TaskForms.tsx'
import { ReviewHandoffButton } from './ReviewHandoffButton.tsx'
import { clearDraft, draftKey, shouldRefocusAfterSend } from './taskFormModel.ts'
import { errorParams, useTaskAction } from './taskOps.ts'
import { realRefDeps } from './taskRefDeps.ts'
import { cardRefTitle } from './TaskRefs.tsx'
import { canWriteTasksNow, hasTasksV3, errorKey, formatWhen, type TaskPerspective } from './tasksModel.ts'
import { PopExit } from '../../../ui/PopExit'

const COPIED_MS = 1500

export function ReviewDialog({ spaceId, task, persp, round, openedActable, nameOf, onClose, onLanded, adoption }: {
  adoption?: ReviewDraftOpenIntent
  spaceId: string; task: Task; persp: TaskPerspective
  /** 钉住的轮次 */
  round: number
  /** 打开那一刻能不能验收（判「已过时」用） */
  openedActable: boolean
  nameOf: (id: string, fallback: string) => string
  /** ×、遮罩、Esc、定位卡片成功、这一轮的条目没了 */
  onClose: () => void
  /** 验收 / 退回成功（Task 4 接） */
  onLanded: () => void
}): JSX.Element | null {
  const t = useT()
  const lang = useLang()
  const cards = useTeamCards(spaceId).cards
  const view = reviewDialogView(task, { id: persp.me, role: persp.role }, round, openedActable)
  const ref = useRef<HTMLDivElement>(null)
  const tid = useId()
  const briefId = useId()
  const pastId = useId()
  const [seenTick, setSeenTick] = useState(0)
  const [failed, setFailed] = useState<{ index: number; why: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [copyFail, setCopyFail] = useState<string | null>(null)
  const [briefOpen, setBriefOpen] = useState(false)
  const [pastOpen, setPastOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectAttempt, setRejectAttempt] = useState<'pending' | 'unknown' | null>(null)
  const openedAt = useRef(performance.now()) // 「验收」的 okIntent 闸
  const kAccept = draftKey(spaceId, `accept:${task.id}`)
  const accept = useTaskAction(spaceId, kAccept, adoption)
  const writable = canWriteTasksNow(persp)
  const unsupported = !!adoption && !hasTasksV3(persp)
  const offId = useId()
  const busyRef = useRef(false); busyRef.current = accept.busy
  /** 提交中 = 验收或退回任一在途（只读 ref，[] 依赖的 keydown effect 里用首轮这一份也对） */
  const busyNow = (): boolean => reviewBusy(ref.current, busyRef.current)
  // 「验收」失败：按钮发送中被禁用、焦点掉到 body（body 在面板的 Esc 范围内）——还给「验收」，与 ReasonForm 的 useRefocusAfterFail 同理
  const acceptWas = useRef(accept.busy)
  useEffect(() => {
    const was = acceptWas.current
    acceptWas.current = accept.busy
    const box = ref.current
    if (!box || !accept.error || !shouldRefocusAfterSend(was, accept.busy, box.contains(document.activeElement))) return
    box.querySelector<HTMLElement>('[data-tk-rv-act=accept]')?.focus({ preventScroll: true })
  }, [accept.busy, accept.error])
  const rejectRef = useRef(rejectOpen); rejectRef.current = rejectOpen
  const onCloseRef = useRef(onClose); onCloseRef.current = onClose
  const actable = view.kind === 'ok' && view.canAct
  useEffect(() => { if (!actable && !rejectAttempt) setRejectOpen(false) }, [actable, rejectAttempt])
  useEffect(() => { if (view.kind === 'gone') onClose() }, [view.kind]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!copied) return
    const id = setTimeout(() => setCopied(null), COPIED_MS)
    return () => clearTimeout(id)
  }, [copied])
  useFocusTrap(ref, '[data-autofocus]')
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const box = ref.current
      const ae = document.activeElement
      if (!reviewOwnsKey({ focusInside: !ae || ae === document.body || (!!box && box.contains(ae)), overlayAbove: document.querySelector('.confirm-overlay:not([data-pop-ghost] *)') !== null })) return
      if (swallowRepeat(e, isTextEntry(e.target as HTMLElement | null))) { e.preventDefault(); return } // 按住回车 / 空格的键盘重复：不激活弹窗里的按钮
      const a = reviewEscPlan({ key: e.key, composing: isImeComposing(e), busy: busyNow(), rejectOpen: rejectRef.current })
      if (a === 'ignore') return
      e.preventDefault(); e.stopPropagation()
      if (a === 'close-reject') {
        setRejectOpen(false); setRejectAttempt(null)
        requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[data-tk-rv-act=reject]')?.focus({ preventScroll: true }))
      } else if (a === 'close') onCloseRef.current()
      // ↑ 收表单的这段与 closeReject 同义；这里在 [] 依赖的 effect 里，用不了每次渲染新建的 closeReject
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])

  if (view.kind !== 'ok') return null

  void seenTick // 打开成功后 +1 触发重渲染，重读本机「已看过」
  const cur = view.round
  const delivery = task.delivery
  const open = async (index: number, r: TaskRef): Promise<void> => {
    setFailed(null)
    const res = await openTaskRef({ spaceId, taskId: task.id, from: 'delivery', index, ref: r, seenKey: view.trackSeen && delivery ? seenKey(delivery, index) : undefined }, realRefDeps)
    if (!res.ok) { setFailed({ index, why: res.why }); return }
    if (r.kind === 'card') onClose()
    else setSeenTick((n) => n + 1)
  }
  /** 复制失败（剪贴板拒绝写入 / 窗口没焦点）：行内说清楚 + 完整链接可手动选中复制 + 再试一次；原因进 console，不给用户看 */
  const copy = (key: string, url: string): void => {
    setCopyFail(null)
    const fail = (err: unknown): void => { console.error('[review] copy failed', err); setCopyFail(key) }
    try {
      void navigator.clipboard.writeText(url).then(() => setCopied(key), fail)
    } catch (err) { fail(err) } // navigator.clipboard 缺失时同步抛 TypeError
  }
  const onAccept = (): void => {
    if (accept.unconfirmed) { void accept.reconcile(); return }
    accept.clearError()
    void accept.run((id) => ({ id, type: 'accept', task: task.id, payload: {} }), () => { clearDraft(kAccept); onLanded() })
  }
  const closeReject = (): void => {
    if (busyNow()) return // 退回在途：表单的「取消」在 fieldset 外点得到，收起表单会让「验收」在退回还在路上时重新可点
    setRejectOpen(false); setRejectAttempt(null)
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[data-tk-rv-act=reject]')?.focus({ preventScroll: true }))
  }
  const whoWhen = (by: string, byName: string, at: number): { name: string; when: string } => ({ name: nameOf(by, byName), when: formatWhen(at, lang) })

  /** 当前一轮：reviewTargets 已滤掉坏引用、下标对齐 delivery.refs（主进程按它取 URL）；旧轮次：原样（只展示与复制） */
  const itemsOf = (r: DeliveryRound): Array<{ index: number; ref: TaskRef }> => r.current
    ? reviewTargets(task).flatMap((x) => { const it = delivery?.refs[x.index]; return it ? [{ index: x.index, ref: it }] : [] })
    : r.refs.flatMap((it, index) => (refShapeOk(it) ? [{ index, ref: it }] : []))

  /** main = 钉住的这一轮（带 data-tk-rv-* 钩子、可打开 / 定位）；否则是「前几轮」里的只读列表 */
  const renderItems = (rd: DeliveryRound, main: boolean): JSX.Element | null => {
    const items = itemsOf(rd)
    if (items.length === 0) return null
    const ck = (i: number): string => `${rd.round}:${i}`
    return (
      <ul className="tk-rv-items">
        {items.map(({ index: i, ref: r }) => {
          const hooks = main ? { 'data-tk-rv-item': i } : {}
          const seen = main && view.trackSeen && delivery && isSeen(getSeen(), spaceId, task.id, seenKey(delivery, i))
          const fail = main && failed?.index === i ? failed : null
          return (
            <li key={i} className="ui-card ui-card--sub ui-card--xs tk-rv-item" data-kind={r.kind} {...hooks}>
              {r.kind === 'link' ? (
                <>
                  <GlobeIcon size={14} />
                  <span className="tk-rv-lk" title={r.url}>{linkLabelOf(r.url)}</span>
                  {seen && <span className="ui-chip tk-rv-seen" data-tk-rv-seen>{t('teamTasks.go.seen')}</span>}
                  {main && view.canOpenRefs && <button type="button" className="ui-btn ui-btn--sm" data-tk-rv-open={i} onClick={() => { void open(i, r) }}>{t('teamTasks.rv.open')}</button>}
                  <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamTasks.ref.copy')} data-tip={copied === ck(i) ? t('teamTasks.ref.copied') : t('teamTasks.ref.copy')}
                    {...(main ? { 'data-tk-rv-copy': i } : {})} onClick={() => copy(ck(i), r.url)}><CopyIcon size={12} /></button>
                </>
              ) : r.kind === 'card' ? (
                <>
                  <FileIcon size={14} />
                  <span className="tk-rv-lk">{cardRefTitle(cards, r.cardId) ?? t('teamTasks.ref.card')}</span>
                  {seen && <span className="ui-chip tk-rv-seen" data-tk-rv-seen>{t('teamTasks.go.seen')}</span>}
                  {cardRefTitle(cards, r.cardId) === null
                    ? <span className="tk-rv-dim" data-tk-rv-card-gone>{t('teamTasks.rv.cardGone')}</span>
                    : main && view.canOpenRefs && <button type="button" className="ui-btn ui-btn--sm" data-tk-rv-open={i} onClick={() => { void open(i, r) }}>{t('teamTasks.rv.locate')}</button>}
                </>
              ) : null}
              {r.kind === 'link' && copyFail === ck(i) && (
                <Notice tone="error" data-tk-rv-copy-fail onDismiss={() => setCopyFail(null)} dismissLabel={t('teamTasks.dismiss')}
                  actions={<button type="button" className="ui-btn ui-btn--sm" onClick={() => copy(ck(i), r.url)}>{t('teamTasks.rv.copyRetry')}</button>}>
                  {t('teamTasks.rv.copyFail')}<span className="tk-rv-url">{r.url}</span>
                </Notice>
              )}
              {fail && <Notice tone="error" data-tk-go-error={fail.why}>{t('teamTasks.go.openFail', { why: t(`teamTasks.go.why.${fail.why}` as 'teamTasks.go.why.other') })}</Notice>}
            </li>
          )
        })}
      </ul>
    )
  }
  const summaryOf = (r: DeliveryRound, main: boolean): JSX.Element => r.redacted
    ? <p className="tk-rv-dim">{t('teamTasks.tl.redacted')}</p>
    : r.summary.trim() === ''
      ? <p className="tk-rv-dim">{t('teamTasks.rv.summaryEmpty')}</p>
      : <p className="tk-rv-sum" {...(main ? { 'data-tk-rv-summary': '' } : {})}>{r.summary}</p>
  /** 这一轮的结局一句话：「退回：谁 · 何时」/「验收：谁 · 何时」 */
  const outcomeLine = (o: NonNullable<DeliveryRound['outcome']>): string =>
    t(o.kind === 'reject' ? 'teamTasks.rv.rejected' : 'teamTasks.res.accepted', whoWhen(o.by, o.byName, o.at))
  const hasOldLinks = !cur.current && cur.refs.some((x) => x.kind === 'link')
  const nItems = itemsOf(cur).length

  return createPortal(
    <PopExit><div className="tk-rv-mask" data-rp-portal data-tk-keep data-tk-review-overlay data-room-review-draft={adoption ? true : undefined} onMouseDown={() => { if (!busyNow()) onClose() }}>
      <div className="tk-rv" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={tid} data-tk-review-dialog={task.id} data-tk-rv-round={cur.round} onMouseDown={(e) => e.stopPropagation()}>
        <div className="tk-rv-head">
          <h2 className="tk-rv-title" id={tid} tabIndex={-1} data-autofocus>{t(view.canAct ? 'teamTasks.rv.title' : 'teamTasks.rv.titleView')}</h2>
          <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('canvas.common.close')} data-tip={t('canvas.common.close')} data-tk-rv-close disabled={accept.busy} onClick={() => { if (!busyNow()) onClose() }}><CloseIcon size={14} /></button>
          <p className="tk-rv-task">{task.title}</p>
        </div>
        <div className="tk-rv-body">
          <p className="tk-rv-meta">{t('teamTasks.res.by', whoWhen(cur.by, cur.byName, cur.at))} · {t('teamTasks.mark.round', { n: cur.round })}</p>
          {adoption && <Notice tone="info" data-tk-rv-adoption>{t('teamTasks.rv.adoption')}</Notice>}
          {view.stale && <Notice tone="muted" data-tk-rv-stale>{t('teamTasks.rv.stale')}</Notice>}
          {/* 钉住的这一轮已有结局（「查看交付」打开被退回 / 已验收的那一轮）：放在最上面，先看到「为什么退回」 */}
          {cur.outcome && (
            <Notice tone="muted" role="note" data-tk-rv-outcome={cur.outcome.kind}>
              {outcomeLine(cur.outcome)}
              <TaskMarks marks={provenanceMarksOf(cur.outcome)} />
              {cur.outcome.reason && <span className="tk-rv-reason">{cur.outcome.reason}</span>}
            </Notice>
          )}
          <section className="tk-rv-sec">
            <h3 className="tk-rv-h">{t('teamTasks.rv.summary')}</h3>
            {summaryOf(cur, true)}
            {!cur.redacted && <MetadataView git={cur.git} />}
          </section>
          {nItems === 0 ? (
            // 没有成果项：不出「链接与卡片（0）」标题，只留一行（「只有文字说明」+ 文件不进房间的隐私提示合成一句）
            <p className="tk-rv-dim" data-tk-rv-nofiles>{t('teamTasks.rv.itemsEmpty')}</p>
          ) : (
            <section className="tk-rv-sec">
              <h3 className="tk-rv-h">{t('teamTasks.rv.items', { n: nItems })}</h3>
              {renderItems(cur, true)}
              {/* 旧一轮有链接：「只能复制」与「文件不进房间」合成一句，不叠两行弱化说明 */}
              <p className="tk-rv-dim" data-tk-rv-nofiles>{t(hasOldLinks ? 'teamTasks.rv.oldRefs' : 'teamTasks.rv.noFiles')}</p>
            </section>
          )}
          {task.project && <MetadataView project={task.project} />}
          {view.brief !== null && (
            <section className="tk-rv-sec">
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-rv-tog" aria-expanded={briefOpen} aria-controls={briefId} data-tk-rv-brief-toggle onClick={() => setBriefOpen((v) => !v)}>
                <ChevronDownIcon size={12} />{t('teamTasks.rv.brief')}
              </button>
              <p className="tk-rv-sum" id={briefId} hidden={!briefOpen} data-tk-rv-brief>{view.brief}</p>
            </section>
          )}
          {view.earlier.length > 0 && (
            <section className="tk-rv-sec">
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost tk-rv-tog" aria-expanded={pastOpen} aria-controls={pastId} data-tk-rv-history-toggle onClick={() => setPastOpen((v) => !v)}>
                <ChevronDownIcon size={12} />{t('teamTasks.rv.history', { n: view.earlier.length })}
              </button>
              <ol className="tk-rv-past" id={pastId} hidden={!pastOpen}>
                {view.earlier.map((r) => (
                  <li key={r.entryId} className="tk-rv-sec" data-tk-rv-past={r.round}>
                    <p className="tk-rv-meta">{t('teamTasks.mark.round', { n: r.round })} · {t('teamTasks.res.by', whoWhen(r.by, r.byName, r.at))}</p>
                    {summaryOf(r, false)}
                    {!r.redacted && <MetadataView git={r.git} />}
                    {renderItems(r, false)}
                    {r.outcome && (
                      <p className="tk-rv-meta">
                        {outcomeLine(r.outcome)}
                        {r.outcome.reason ? ` · ${r.outcome.reason}` : ''}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
        <div className="tk-rv-acts" data-tk-rv-acts>
          {(view.canAct || accept.busy || accept.unconfirmed || rejectAttempt) && (
            <>
              {unsupported && !accept.unconfirmed && rejectAttempt !== 'unknown' && <Notice tone="warn" data-tk-rv-cap>{t('teamTasks.err.v3-unsupported')}</Notice>}
              {accept.unconfirmed && <Notice tone="info" data-tk-rv-unconfirmed>{t('teamTasks.rv.unconfirmed')}</Notice>}
              {suggestTalk(task) && <Notice tone="info" role="note" data-tk-rv-talk>{t('teamTasks.talk')}</Notice>}
              {accept.error && (
                <Notice tone="error" data-tk-error={accept.error} onDismiss={accept.clearError} dismissLabel={t('teamTasks.dismiss')}>
                  {t(errorKey(accept.error), errorParams(accept.error))}
                </Notice>
              )}
              {rejectOpen ? (
                <>
                  <p className="tk-rv-dim">{t('teamTasks.reason.rejectRound', { n: task.round + 1 })}</p>
                  <ReasonForm key={`${task.id}:reject`} kind="reject" spaceId={spaceId} taskId={task.id} offline={!writable} onDone={onLanded} onCancel={closeReject} adoption={adoption} rejectReason={adoption?.rejectReason} unsupported={unsupported} onAdoptionPending={() => setRejectAttempt('pending')} onAdoptionResult={(unknown) => setRejectAttempt(unknown ? 'unknown' : null)} />
                </>
              ) : (
                <div className="tk-btnrow">
                  {view.canAct && !accept.unconfirmed && <ReviewHandoffButton spaceId={spaceId} taskId={task.id} />}
                  <span className="tk-grow" />
                  {view.canAct && !accept.unconfirmed && <button type="button" className="ui-btn ui-btn--sm" data-tk-rv-act="reject" disabled={!writable || unsupported || accept.busy} aria-describedby={!writable && !accept.unconfirmed ? offId : undefined}
                    onClick={() => { accept.clearError(); setRejectOpen(true) }}>{t('teamTasks.act.reject')}</button>}
                  {!writable && !accept.unconfirmed && <NoticeIcon tone="warn" text={t('teamTasks.offline')} descId={offId} data-tk-offline />}
                  <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-tk-rv-act="accept" disabled={accept.busy || (!accept.unconfirmed && (!writable || unsupported))} aria-busy={accept.busy || undefined}
                    aria-describedby={!writable && !accept.unconfirmed ? offId : undefined}
                    onClick={(e) => { if (!okIntent(e.detail, performance.now() - openedAt.current)) return; onAccept() }}>{t(accept.unconfirmed ? 'teamTasks.rv.retryAccept' : 'teamTasks.act.accept')}</button>
                </div>
              )}
            </>
          )}
          {!view.canAct && cur.current && task.state === 'review' && !view.stale && (
            <p className="tk-rv-dim" data-tk-rv-wait>{t('teamTasks.rv.waitReviewer', { name: nameOf(task.assigner, task.assignerName) })}</p>
          )}
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
