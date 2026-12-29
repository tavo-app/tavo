import {ManualTestStart} from './ManualCloudTestControls'
import type {ConversationEvidence} from '../../../../shared/manualCloudTests'
type ManualCard={owner:PlanCardRef;leafId?:string;info:ConversationEvidence}
import {useCloudEvidence,EvidenceRows} from './CloudTestEvidence'
import type {CloudTestEvidence} from '../../../../shared/manualCloudTests'
import React, { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCanvasWheelPassthrough } from '../canvas/wheelPassthrough'
import { dockWheelReleasesToContent, scrollNodeOf } from './planDockWheel.ts'
import type { PlanCardRef, PlanCardResult, PlanCardSnapshot } from '../../../../shared/agentChat.ts'
import { useLang, useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import { planDockPlacement, planDockZ, type PlanDockPlacement } from './planDockPlacement.ts'
import { planChipModel } from './planChip.ts'
import { planErrorShown, planPresentation, type PlanError, type PlanSummary } from './planSide.ts'
import { PlanSideContext } from './PlanSideContext.ts'
import { usePaneHydrated } from '../workspace/paneVisibility'
import { PopExit } from '../../ui/PopExit'
import { RollingNumber } from '../../ui/motion/RollingNumber.tsx'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { SectionBoundary } from '../../ui/SectionBoundary'
import { Notice } from '../../ui/Notice'

// 单测用 vm 直接跑这个文件（require 只放行 react，其余 import 都是 undefined），PlanCardContent / PlanSideHeader 里不能调 i18n 模块，
// 模块顶层也不能用任何新 import 的值（只能在 PlanCard 函数体里用）：调用方（PlanCard）把 t 传进来；没传时（只有测试会这样）退回这份中文。文案的真身在 dict/chat.zh.ts。
const ZH_FALLBACK: Record<string, string> = { // i18n-allow: 仅测试回退
  'chat.planCard.cardAria': '本次任务清单', // i18n-allow: 仅测试回退
  'chat.planCard.collapse': '收起执行清单', // i18n-allow: 仅测试回退
  'chat.planCard.done': '已完成', // i18n-allow: 仅测试回退
  'chat.planCard.blocked': '受阻', // i18n-allow: 仅测试回退
  'chat.planCard.inProgress': '进行中', // i18n-allow: 仅测试回退
  'chat.planCard.todo': '待办', // i18n-allow: 仅测试回退
  'chat.planCard.running': '执行中', // i18n-allow: 仅测试回退
  'chat.planCard.waiting': '等待继续', // i18n-allow: 仅测试回退
  'chat.planCard.allDoneWaiting': '已全部完成 · 等待当前轮结束', // i18n-allow: 仅测试回退
  'chat.planCard.details': '查看详情', // i18n-allow: 仅测试回退
  'chat.planCard.stopTask': '终止本次任务', // i18n-allow: 仅测试回退
  'chat.planCard.clearPlan': '清除这份清单', // i18n-allow: 仅测试回退
  'chat.planCard.clearConfirm': '确认清除？', // i18n-allow: 仅测试回退
  'chat.planCard.clearCancel': '取消', // i18n-allow: 仅测试回退
  'chat.planCard.clearPlanHint': '清单不会再计入进度，对话内容不受影响', // i18n-allow: 仅测试回退
  'chat.planCard.ringLabel': '{title}：{label}', // i18n-allow: 仅测试回退
  'chat.planCard.stoppedUnsaved': '执行已停止，计划状态未保存。', // i18n-allow: 仅测试回退
  'chat.planCard.retrySave': '仅重试保存', // i18n-allow: 仅测试回退
  'chat.planCard.refresh': '刷新', // i18n-allow: 仅测试回退
  'chat.dock.plan': '✓ 执行清单 {done}/{total}' // i18n-allow: 仅测试回退
}
/** 状态过渡小件（数字滚动 / 文案淡化 / 一行出现消失）。和 t 一样由 PlanCard 传进来 —— 单测的沙箱里 import 进来的组件是 undefined，
 *  PlanChip / PlanCardContent 里直接用会炸；没传时退回纯文字 / 直接有无（只有测试会这样）。
 *  reveal（Task 8 修补轮 I-3）：工作栏清单页高度跟内容走，一行出现 / 消失（两句提示、出错条）要带高度过渡，不许硬切 */
export type PlanFx = {
  num: (text: string) => React.ReactNode
  swap: (text: string) => React.ReactNode
  reveal: (open: boolean, id: string, node: () => React.ReactNode) => React.ReactNode
}
const plainFx: PlanFx = { num: text => text, swap: text => text, reveal: (open, _id, node) => open ? node() : null }
const liveFx: PlanFx = {
  num: text => <RollingNumber text={text} />,
  swap: text => <SwapText text={text} />,
  reveal: (open, id, node) => <MotionDisclosure open={open} id={id} className="ac-plan-reveal">{node}</MotionDisclosure>
}

/** 步骤前的状态圆点。**刚变成完成的那一次**带 ac-plan-just-done（圆点弹开、对勾描出，见 agentChat.css）；
 *  首次渲染就已完成的不播 —— 展开清单、切对话时不该满屏对勾一起跳。 */
function StepCheck({ done, blocked, spinning }: { done: boolean; blocked: boolean; spinning: boolean }): JSX.Element {
  const [s, setS] = useState({ done, pop: false })
  if (s.done !== done) setS({ done, pop: done })
  const pop = s.done === done ? s.pop : done
  return <span className={`ac-plan-card-check${spinning ? ' is-spinning' : ''}${pop ? ' ac-plan-just-done' : ''}`} aria-hidden="true"
    onAnimationEnd={e => { if (e.target === e.currentTarget) setS(v => v.pop ? { done: v.done, pop: false } : v) }}>
    {done ? <span className="ac-plan-card-tick">✓</span> : blocked ? '!' : ''}
  </span>
}

const zhOnly = ((key: string, params?: Record<string, string | number>) =>
  (ZH_FALLBACK[key] ?? key).replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''))) as unknown as T
/** 用户要求减弱动态（只读全局 matchMedia：单测的 vm 沙箱里没有它，当作没要求） */
const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function PlanTaskRings({ card, busy, t = zhOnly }: { card: PlanCardSnapshot; busy: boolean; t?: T }): JSX.Element {
  return <>{card.steps.map(step => {
    const state = step.status
    const label = step.status === 'reported_done' ? t('chat.planCard.done') : step.status === 'blocked' ? t('chat.planCard.blocked') : step.status === 'in_progress' ? (busy ? t('chat.planCard.running') : t('chat.planCard.waiting')) : t('chat.planCard.todo')
    return <span key={step.stepId} className={`ac-plan-task-ring is-${state}${step.status === 'in_progress' && busy ? ' is-spinning' : ''}`} role="img" aria-label={t('chat.planCard.ringLabel', { title: step.title, label })} title={t('chat.planCard.ringLabel', { title: step.title, label })} />
  })}</>
}

/** 进度环（纯装饰，aria-hidden；完成数已经在旁边的「n/N」里）。单测用 vm 跑这个文件，不能 import 图标模块，就地画。
 *  侧面板收起成窄轨时顶上那个清单图标也用它（PluginDockHost，P2 Task 14；n/N 在按钮的 aria-label / data-tip 里） */
export function PlanProgressRing({ done, total }: { done: number; total: number }): JSX.Element {
  const c = 2 * Math.PI * 8
  const off = total > 0 ? c * (1 - done / total) : c
  return <svg className="ac-plan-ring" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <circle className="bg" cx="10" cy="10" r="8" fill="none" strokeWidth="2.2" />
    <circle className="fg" cx="10" cy="10" r="8" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeDasharray={c.toFixed(2)} strokeDashoffset={off.toFixed(2)} transform="rotate(-90 10 10)" />
  </svg>
}

/** 分屏（非停靠）里的任务队列：工具行上一颗 chip，点开浮层（盖在对话上面，不推开对话）。
 *  浮层 portal 到 body、fixed 定位 —— 工具行里的 `.ac-history-bar button` 样式会污染里面的按钮，
 *  对话根节点的裁剪也碰不到它。Esc / 点别处 / 窗口尺寸变化都收起；点「终止」「查看详情」前先收起，
 *  免得浮层盖住随后弹出的确认框。 */
export function PlanChip({ card, busy, t = zhOnly, fx = plainFx, children }: { card: PlanCardSnapshot; busy: boolean; t?: T; fx?: PlanFx; children: (close: () => void) => React.ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const model = planChipModel(card)
  const close = (): void => setOpen(false)
  const toggle = (): void => {
    if (open) { setOpen(false); return }
    setRect(btn.current?.getBoundingClientRect() ?? null)
    setOpen(true)
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node
      if (!btn.current?.contains(target) && !pop.current?.contains(target)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus({ preventScroll: true }) } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', close) }
  }, [open])
  const label = model.tone === 'ok' ? t('chat.planCard.done') : model.currentTitle
  const width = 360
  const left = rect ? Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8)) : 8
  return <>
    <button type="button" ref={btn} className={`ac-plan-chip is-${model.tone}`} aria-expanded={open} aria-haspopup="dialog"
      aria-label={t('chat.planCard.chipAria', { done: model.done, total: model.total, title: label })} onClick={toggle}>
      <PlanProgressRing done={model.done} total={model.total} />
      <span className="ac-plan-chip-n">{fx.num(`${model.done}/${model.total}`)}</span>
      <span className="ac-plan-chip-t">{fx.swap(label)}</span>
      {busy && model.tone === 'run' && <span className="ac-plan-chip-busy" aria-hidden="true" />}
      <svg className="ac-plan-chip-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && rect && createPortal(
      <PopExit><div ref={pop} className="ac-plan-pop ac-plan-card-shell" role="dialog" aria-label={t('chat.planCard.cardAria')}
        style={{ left, top: rect.bottom + 6, width }}>{children(close)}</div></PopExit>, document.body)}
  </>
}

/** 对话不忙、清单还没全部完成 = 陈旧清单：入口文案从「终止本次任务」换成「清除这份清单」（没有在跑的任务可终止）。忙时保持原样 */
export const isStalePlan = (done: number, total: number, busy: boolean): boolean => !busy && done < total

/** 「清除这份清单」的二步内联确认：点一次变成「确认清除？ / 取消」；失焦 / Esc / 清单变了（resetKey）自动还原。清除不可撤销（终止写库），所以不能一击即成。
 *  样式由调用方传（浮卡 chat-card-btn、侧面板 ui-btn），这里不引入新 CSS */
export function StaleClearButton({ resetKey, onConfirm, disabled = false, btnClass, cancelClass, initialConfirming = false, t = zhOnly }: {
  resetKey: string; onConfirm(): void; disabled?: boolean; btnClass: string; cancelClass: string; initialConfirming?: boolean; t?: T
}): JSX.Element {
  const [confirming, setConfirming] = useState(initialConfirming)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const first = useRef(true)
  useEffect(() => { if (first.current) { first.current = false; return } setConfirming(false) }, [resetKey])
  useEffect(() => { if (confirming) confirmRef.current?.focus() }, [confirming])
  // data-plan-clear / data-plan-clear-cancel：工作栏的 Esc 逐层退（ConversationShelf 的 back）认它们——确认态先退回「清除这份清单」，
  // 再按一下才关面板（工作栏在 window 捕获阶段收 Esc，轮不到下面这个 onKeyDown）
  if (!confirming) return <button type="button" className={btnClass} data-plan-clear="" onClick={() => setConfirming(true)} disabled={disabled} title={t('chat.planCard.clearPlanHint')}>{t('chat.planCard.clearPlan')}</button>
  return <span style={{ display: 'contents' }}
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setConfirming(false) } }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setConfirming(false) }}>
    <button type="button" ref={confirmRef} className={btnClass} onClick={() => { setConfirming(false); onConfirm() }} disabled={disabled}>{t('chat.planCard.clearConfirm')}</button>
    <button type="button" className={cancelClass} data-plan-clear-cancel="" onClick={() => setConfirming(false)}>{t('chat.planCard.clearCancel')}</button>
  </span>
}

/** 一行步骤。`entering`：这一行是列表已经挂上之后才多出来的（AI 追加了一步）——工作栏里它从 0 高长出来（`data-enter`，
 *  conversationShelf.css 的 cs-plan-row-enter：height 0 → auto，靠 .cs-window 的 interpolate-size），高度跟着内容走的面板随之
 *  过渡；播完自己摘掉。首次渲染的行一律不播（打开清单、切对话时不该满屏一起长，同 StepCheck 的刚完成对勾）。
 *  多出来那一刻列表看不见（面板关着、在看别的种类、工作栏被藏 / 裁掉）也不播（修补轮 M-1）：display:none / visibility:hidden 里
 *  动画不跑、animationend 不来，行会一直挂着 data-enter，下次打开时和面板入场一起长出来。只在新行挂上那一刻查一次，不是跟随。
 *  减弱动态下也一开始就不标（终审修补 B5）：那里长出动画是 animation: none，animationend 同样不来，data-enter 的 overflow: hidden
 *  会一直留在行上、裁掉刚完成对勾弹出的那一下。 */
function PlanStepRow({ step, busy, entering, t, runs, start, manual }: { start?:React.ReactNode;manual?:ManualCard;runs:CloudTestEvidence[]; step: PlanCardSnapshot['steps'][number]; busy: boolean; entering: boolean; t: T }): JSX.Element {
  const [enter, setEnter] = useState(() => entering && !reducedMotion())
  const row = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    if (entering && row.current && !row.current.checkVisibility({ visibilityProperty: true })) setEnter(false)
    // 只看挂上那一刻：之后可见与否都不再改它
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const done = step.status === 'reported_done'
  const state = done ? t('chat.planCard.done') : step.status === 'blocked' ? t('chat.planCard.blocked') : step.status === 'in_progress' ? t('chat.planCard.inProgress') : t('chat.planCard.todo')
  return <li ref={row} data-has-evidence={runs.length||start?1:undefined} data-state={done ? 'accepted' : step.status} data-enter={enter ? '1' : undefined}
    onAnimationEnd={enter ? (e => { if (e.target === e.currentTarget) setEnter(false) }) : undefined}>
    <StepCheck done={done} blocked={step.status === 'blocked'} spinning={step.status === 'in_progress' && busy} />
    <span className="ac-plan-card-step-title">{step.title}</span><span className="ac-plan-card-step-state">{state}</span>
    {runs.length>0&&<EvidenceRows runs={runs} t={t} owner={manual?.owner} leafId={manual?.leafId}/>}
    {start}
  </li>
}

export function PlanCardContent({ card, busy, onStop, onDetails, onCollapse, disabled = false, t = zhOnly, fx = plainFx, variant = 'card', notice = null, noticeOpen = false, evidence=[],manual }: {
  manual?:ManualCard
  evidence?:CloudTestEvidence[]
  card: PlanCardSnapshot
  busy: boolean
  onStop(): void
  onDetails(): void
  onCollapse?(): void
  disabled?: boolean
  t?: T
  fx?: PlanFx
  /** card = 对话里的浮卡 / 分屏芯片浮层（对话卡片材质）；shelf = 工作栏清单页（Task 8，2026-11-30 Q6）：同一张列表，
   *  不套卡片外框 / 投影（底是工作栏的 --cs-surface），按钮用 .ui-btn（15a）、以后追加的步骤从 0 高长出来 */
  variant?: 'card' | 'shelf'
  /** 只在工作栏形态用（修补轮 I-1）：「未保存 / 读失败」两行放进列表里、按钮行之上（不再是列表的兄弟节点，样式才落得到），
   *  noticeOpen 管出现 / 消失（带高度过渡）；收起那一段 notice 仍是最后那份内容（PlanCard 留着），别在关的同时把它清空 */
  notice?: React.ReactNode
  noticeOpen?: boolean
}): JSX.Element {
  const [compactOpen, setCompactOpen] = useState(false)
  const shelf = variant === 'shelf'
  // 工作栏里一行出现 / 消失走 fx.reveal（高度过渡）；浮卡照旧直接有无
  const uid = useId()
  const reveal = (open: boolean, key: string, node: () => React.ReactNode): React.ReactNode =>
    shelf ? fx.reveal(open, uid + key, node) : open ? node() : null
  // 列表已经挂上之后才出现的行才算「新增」：第一次提交之后置位（只在工作栏形态；浮卡不播）
  const [listed, setListed] = useState(false)
  useEffect(() => { if (shelf) setListed(true) }, [shelf])
  const ghostBtn = shelf ? 'ui-btn ui-btn--sm ui-btn--ghost' : 'chat-card-btn is-ghost is-sm'
  const dangerBtn = shelf ? 'ui-btn ui-btn--sm ui-btn--danger' : 'chat-card-btn is-secondary is-sm is-danger'
  const cancelBtn = shelf ? 'ui-btn ui-btn--sm' : 'chat-card-btn is-ghost is-sm'
  const completed = card.steps.filter(step => step.status === 'reported_done').length
  const total = card.steps.length
  // 对话卡片材质的标准卡（chatCard.css）：进行中 = 运行蓝，全部完成（等这一轮收尾）= 完成绿；只染发丝线
  return <section className={shelf ? 'ac-plan-card ac-plan-shelf' : `ac-plan-card chat-card${compactOpen ? ' is-compact-open' : ''}`} data-tone={completed === total ? 'ok' : 'run'} aria-label={t('chat.planCard.cardAria')}>
    <div className="ac-plan-card-head">
      <PlanProgressRing done={completed} total={total} />
      <button type="button" className="ac-plan-card-collapse" aria-expanded={compactOpen} onClick={() => setCompactOpen(value => !value)}><span className="ac-plan-card-collapse-text">{completed}/{total} · {card.title}</span><svg className="chat-card-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></button>
      <span className="ac-plan-card-count">{fx.num(`${completed}/${total}`)}</span>
      <span className="ac-plan-card-title" title={card.title}>{card.title}</span>
      {onCollapse && <button type="button" className="ac-plan-dock-toggle chat-card-btn is-ghost is-sm is-icon" aria-label={t('chat.planCard.collapse')} title={t('chat.planCard.collapse')} onClick={onCollapse}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
      </button>}
    </div>
    <div className="ac-plan-card-body">
      <ul className="ac-plan-card-steps">{card.steps.map(step =>
        <PlanStepRow key={step.stepId} step={step} busy={busy} entering={shelf && listed} t={t} runs={evidence.filter(r=>r.planId===card.planId&&r.stepId===step.stepId)} manual={manual}
          start={manual&&manual.info.presets?.length&&!disabled&&!step.accepted&&step.status!=='reported_done'?<ManualTestStart
            key={JSON.stringify([manual.owner.nodeId,manual.owner.sessionId,card.planId,card.version,step.stepId,manual.info.presets,manual.info.canSubmit])}
            origin={{...manual.owner,planId:card.planId,stepId:step.stepId}} version={card.version} presets={manual.info.presets} allowed={manual.info.canSubmit===true}
            pending={evidence.some(r=>['unknown','accepted','running','stop-unconfirmed'].includes(r.state))} t={t}/>:undefined}/>)}</ul>
      {reveal(completed === total && busy, 'wait', () => <div className="ac-plan-card-wait" role="status">{t('chat.planCard.allDoneWaiting')}</div>)}
      {shelf && reveal(noticeOpen, 'notice', () => notice)}
      <div className="ac-plan-card-actions chat-card-actions">
        <button type="button" className={ghostBtn} data-plan-details="" onClick={onDetails}>{t('chat.planCard.details')}</button>
        <span className="chat-card-grow" />
        {isStalePlan(completed, total, busy)
          ? <StaleClearButton resetKey={`${card.planId}:${card.version}:${total}:${completed}`} onConfirm={onStop} disabled={disabled} t={t}
              btnClass={dangerBtn} cancelClass={cancelBtn} />
          : <button type="button" className={dangerBtn} data-plan-stop="" onClick={onStop} disabled={disabled}>{t('chat.planCard.stopTask')}</button>}
      </div>
    </div>
  </section>
}

/** 侧面板形态的清单页签头（P2 Task 14，spec 7.9）：PlanCard 把它 portal 进 PluginDockHost 给的 headerSlot（清单页签里、面板标注条上方）。
 *  纯展示、带中文回退（单测用 vm 渲染它）。「终止本次任务」仍走 PlanCard 的 stop()（confirmStop 二次确认保持）；未保存 / 错误两条与浮卡同一套文案键，
 *  终止失败、读失败不能被静默吞掉（错误条的「刷新」必须在：expectedVersion 是整个项目的 db 版本，同项目别的对话一改就要刷新）。样式在 pluginDock.css */
export function PlanSideHeader({ summary, working, partial, error, onStop, onRetry, onRefresh, t = zhOnly }: {
  summary: PlanSummary
  working: boolean
  partial: { planId: string; error: string } | null
  error: string
  onStop(): void
  onRetry(): void
  onRefresh(): void
  t?: T
}): JSX.Element {
  return <div className="plugin-dock-plan-side" data-plan-side="1">
    <div className="plugin-dock-plan-row">
      <span className="plugin-dock-plan-title">{t('chat.dock.plan', { done: summary.done, total: summary.total })}</span>
      {isStalePlan(summary.done, summary.total, summary.busy)
        ? <StaleClearButton resetKey={`${summary.planId}:${summary.done}:${summary.total}`} onConfirm={onStop} disabled={working || !!partial} t={t}
            btnClass="ui-btn ui-btn--sm ui-btn--danger" cancelClass="ui-btn ui-btn--sm" />
        : <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" onClick={onStop} disabled={working || !!partial}>{t('chat.planCard.stopTask')}</button>}
    </div>
    {partial && <div className="plugin-dock-plan-alert" role="alert">
      <span className="plugin-dock-plan-alert-text">{t('chat.planCard.stoppedUnsaved')}</span>
      <button type="button" className="ui-btn ui-btn--sm" onClick={onRetry} disabled={working}>{t('chat.planCard.retrySave')}</button>
    </div>}
    {error && <div className="plugin-dock-plan-alert" role="alert">
      <span className="plugin-dock-plan-alert-text">{error}</span>
      <button type="button" className="ui-btn ui-btn--sm" onClick={onRefresh}>{t('chat.planCard.refresh')}</button>
    </div>}
  </div>
}

export function PlanCard({ ownerRef, leafId, busy, refreshKey, hasPlanHint, onDetails, confirmStop, docked = false, slot = null }: {
  leafId?:string
  ownerRef: PlanCardRef
  busy: boolean
  refreshKey: string
  hasPlanHint: boolean
  /** 「查看详情」：带上这份清单的 planId，详情弹窗默认选中它（修补轮 Ruling 22 ①）；from = 'shelf' 是从工作栏清单页点的
   *  （弹窗开着时焦点进弹窗、Esc 先关弹窗，修补轮 I-2 / M-2） */
  onDetails(planId: string, from?: 'shelf'): void
  confirmStop(proceed: () => void): void
  docked?: boolean
  /** 分屏里放 chip 的位置（工具行上那个槽）。没有就退到对话上方一条单独的行 */
  slot?: HTMLElement | null
}): JSX.Element | null {
  const t = useT()
  // 页签侧面板（P2 Task 14）：侧面板出现时不出浮卡 / 芯片，改为页签头 + 摘要（PlanSideContext.ts）。不挂 provider 时默认关，下面一字不变
  const side = useContext(PlanSideContext)
  // 浮卡只在「画布里、且侧面板没出现」时测量 / 预览；侧面板出现就不再进几何（planDockPlacement.ts 一字不改，03b「任务清单固定模块锚点」）
  const floating = docked && !side.sidePanel
  const [result, setResult] = useState<PlanCardResult>({ kind: 'empty' })
  // 真读到过一次（初始的 { kind: 'empty' } 只是占位，不是「没有清单」）：之前不向宿主发布，免得重启后首读未回就把清单页签判成没了（调查·单坑 4）
  const readOnce = useRef(false)
  // 出错从哪来 + 主进程原文（终审修补 C3）：显示时经 planErrorMessage 换成词典句子，英文界面不出现原始中文
  const [error, setError] = useState<PlanError | null>(null)
  const [partial, setPartial] = useState<{ planId: string; error: string } | null>(null)
  const [working, setWorking] = useState(false)
  const actionRef = useRef(false)
  const requestRef = useRef(0)
  // 启动分批：看不见的节点排队再读（首读未回本来就不向宿主发布，见 readOnce）；有活会话的由对话那边当场放行
  const hydrated = usePaneHydrated(busy)
  const info=useCloudEvidence(ownerRef,hydrated && result.kind==='active'),evidence=info.tests
  const manual:ManualCard|undefined=ownerRef.nodeId?{owner:ownerRef,leafId,info}:undefined
  const anchorRef = useRef<HTMLSpanElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [tightOpen, setTightOpen] = useState(false)
  const focused = useRef(false)
  const introUntil = useRef(0)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const markerRef = useRef<HTMLButtonElement>(null)
  const restoringFocus = useRef(false)
  // 工作栏清单页收起那一段（清单没了、两行提示消失）要画的最后一份内容（修补轮 I-3）
  const lastCard = useRef<PlanCardSnapshot | null>(null)
  const lastAlerts = useRef<React.ReactNode>(null)
  const returnFocus = useRef(false)
  const planId = result.kind === 'active' ? result.card.planId : null
  const cancelLeave = (): void => { if (leaveTimer.current) clearTimeout(leaveTimer.current) }
  const collapse = (): void => { returnFocus.current = !!dockRef.current?.contains(document.activeElement); setCollapsed(true); setTightOpen(false) }
  const expand = (): void => { cancelLeave(); setCollapsed(false); setTightOpen(true) }
  const deferCollapse = (): void => {
    cancelLeave()
    leaveTimer.current = setTimeout(() => {
      if (!focused.current) collapse()
    }, Math.max(240, introUntil.current - Date.now()))
  }
  useEffect(() => {
    if (!floating || !planId) return
    // Keyed by plan identity, not version: step updates must not restart the preview.
    introUntil.current = Date.now() + 3000
    setCollapsed(false)
    setTightOpen(true)
    const timer = setTimeout(() => {
      if (!focused.current) collapse()
    }, 3000)
    return () => { clearTimeout(timer); cancelLeave() }
  }, [floating, planId])
  const [placement, setPlacement] = useState<(PlanDockPlacement & { zIndex: number }) | null>(null)
  const read = (): void => {
    const request = ++requestRef.current
    void window.api.agentChat.planCardRead(ownerRef).then(next => {
      if (request !== requestRef.current) return
      // A disabled/replaced plugin is an error, not evidence that the task vanished.
      if (next.kind !== 'unavailable') { readOnce.current = true; setResult(next) }
      if (next.kind !== 'unavailable') setError(null)
      else setError({ op: 'read', raw: next.error ?? '' })
      // IPC 调用本身被拒：原文（「Error invoking remote method …」）只进日志，出错行只说读不到（0.7.1，界面审查第 7 条）
    }).catch(cause => { if (request === requestRef.current) { console.error('[plan-card] read failed', cause); setError({ op: 'read', raw: '' }) } })
  }
  // side.refreshTick：面板里撤回完成 / 归档后宿主递增它（PluginPanel 的 onPanelRpc），页签标签与窄轨进度环跟着重读（调查·单坑 3）
  useEffect(() => { if (!hydrated) return; read(); return () => { requestRef.current++ } }, [ownerRef.nodeId, ownerRef.sessionId, refreshKey, side.refreshTick, hydrated])
  // 给页签侧面板的摘要：done / total / tone 复用 planChipModel（与分屏芯片同一口径）
  const chipModel = result.kind === 'active' ? planChipModel(result.card) : null
  const summary: PlanSummary | null = result.kind === 'active' && chipModel
    ? { planId: result.card.planId, version: result.card.version, done: chipModel.done, total: chipModel.total, tone: chipModel.tone, busy } : null
  // 发布：每次读回（result 换了对象）/ 终止成功（result 变 empty）/ busy 翻转都发一次（宿主按内容去重）；读回 empty → 发 null（清单确实没了，页签才收）。
  // **卸载时不发 null**：节点切视图 / 重挂那几百毫秒里页签不能消失、iframe 不能卸载，宿主自己持有最后一次摘要（调查·单坑 5）
  const publish = side.publish
  useEffect(() => {
    if (readOnce.current) publish(summary)
    // summary 由 result + busy 算出；按它们触发（result 每次读回都是新对象，宿主按内容去重）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, busy, publish])
  const act = (op: PlanError['op'], fn: () => Promise<void>): void => {
    if (actionRef.current) return
    actionRef.current = true
    setWorking(true)
    void fn().catch(cause => { console.error('[plan-card] ' + op + ' failed', cause); setError({ op, raw: '' }) }).finally(() => { actionRef.current = false; setWorking(false) })
  }
  // 主进程返回的原文不一定显示（planErrorShown 只放行我们自己写的中文），都留一份在日志里
  useEffect(() => { if (error?.raw) console.error('[plan-card] ' + error.op + ' failed', error.raw) }, [error])
  const stop = (): void => {
    if (result.kind !== 'active') return
    // 不忙的陈旧清单：没有在跑的任务，「清除」不弹「终止并结束」确认（那句话说的是打断 AI）；忙时仍二次确认
    const run = (proceed: () => void): void => isStalePlan(result.card.steps.filter(x => x.status === 'reported_done').length, result.card.steps.length, busy) ? proceed() : confirmStop(proceed)
    run(() => act('stop', async () => {
      const next = await window.api.agentChat.planCardStop({ ...ownerRef, planId: result.card.planId, expectedVersion: result.card.version })
      if (next.kind === 'terminated') { setPartial(null); setResult({ kind: 'empty' }); setError(null) }
      else if (next.kind === 'stopped-unpersisted') { setPartial({ planId: result.card.planId, error: next.error }); setError(null) }
      else setError({ op: 'stop', raw: next.error, unconfirmed: next.kind === 'stop-unconfirmed' })
    }))
  }
  const retry = (): void => {
    if (!partial) return
    act('retry', async () => {
      const next = await window.api.agentChat.planCardRetryTermination({ ...ownerRef, planId: partial.planId })
      if (next.kind === 'terminated') { setPartial(null); setResult({ kind: 'empty' }); setError(null) }
      else setError({ op: 'retry', raw: next.error })
    })
  }
  // 出错行的文字（C3）：认得的原因一句准确的话；不认得的按来源一句通用的话，主进程自己写的中文原文只在中文界面括在后面作补充——
  // 英文界面永远只是那句英文（中英词典占位符要一致，所以按界面语言判，不靠模板里有没有 {raw}）；不是我们写的中文（IPC 包装、
  // 插件的英文报错）一律不括（planErrorShown，0.7.1 界面审查第 7 条）
  const lang = useLang()
  const errorText = ((): string => {
    if (!error) return ''
    const m = planErrorShown(error)
    return m.raw && lang === 'zh' ? t('chat.planCard.err.withDetail', { msg: t(m.key), raw: m.raw }) : t(m.key)
  })()
  const visible = result.kind === 'active' || !!partial || !!(error && hasPlanHint)
  const presentation = planPresentation({ docked, sidePanel: side.sidePanel, hasPlan: visible })
  useLayoutEffect(() => {
    if (!floating || !visible) { setPlacement(null); return }
    const pane = anchorRef.current?.closest<HTMLElement>('.pane')
    const layer = pane?.closest<HTMLElement>('.pane-layer')
    if (!pane || !layer) return
    let raf = 0
    let signature = ''
    const measure = (): void => {
      raf = 0
      const isMax = getComputedStyle(pane).zIndex === '200'
      if (getComputedStyle(pane).display === 'none' || getComputedStyle(pane).visibility === 'hidden') {
        if (dockRef.current) dockRef.current.style.visibility = 'hidden'
        if (signature !== 'hidden') { signature = 'hidden'; setPlacement(null) }
        return
      }
      const r = pane.getBoundingClientRect()
      const l = layer.getBoundingClientRect()
      const bounds = { left: Math.max(0, l.left), top: Math.max(0, l.top), right: Math.min(innerWidth, l.right), bottom: Math.min(innerHeight, l.bottom) }
      const scale = isMax ? 1 : r.width / pane.offsetWidth
      const next = planDockPlacement(r, bounds, collapsed, tightOpen, scale, isMax)
      const positioned = next && { ...next, zIndex: planDockZ(isMax) }
      // Apply geometry before paint, not one RAF + React render behind the pane.
      if (dockRef.current) {
        dockRef.current.style.visibility = positioned ? '' : 'hidden'
        if (positioned) {
          Object.assign(dockRef.current.style, { left: `${positioned.left}px`, top: `${positioned.top}px`,
            width: `${positioned.width}px`, transform: `scale(${positioned.scale})` })
          if (detailRef.current) detailRef.current.style.maxHeight = `${positioned.maxHeight}px`
        }
      }
      const key = JSON.stringify(positioned)
      if (key !== signature) { signature = key; setPlacement(positioned) }
      // 活内容层自己也可能在动：镜头滑行（canvas/cameraGlide.ts）把 FLIP 挂在 .pane-layer 上，不在 pane 上
      if ([pane, layer].some(el => el.getAnimations().some(animation => animation.playState === 'running'))) raf = requestAnimationFrame(measure)
    }
    const schedule = (): void => { cancelAnimationFrame(raf); measure() }
    const resize = new ResizeObserver(schedule)
    resize.observe(pane)
    resize.observe(layer)
    const geometry = new MutationObserver(schedule)
    for (let element: HTMLElement | null = pane; element && element !== document.body; element = element.parentElement)
      geometry.observe(element, { attributes: true, attributeFilter: ['style', 'class'] })
    measure()
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, true)
    return () => { cancelAnimationFrame(raf); resize.disconnect(); geometry.disconnect(); window.removeEventListener('resize', schedule); document.removeEventListener('scroll', schedule, true) }
  }, [floating, visible, collapsed, tightOpen, ownerRef.nodeId, ownerRef.sessionId])
  useEffect(() => {
    if (!tightOpen) return
    const close = (event: MouseEvent): void => { if (!dockRef.current?.contains(event.target as Node)) setTightOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [tightOpen])
  const compact = result.kind === 'active' && placement?.compact
  useEffect(() => {
    if (compact) detailRef.current?.setAttribute('inert', '')
    else detailRef.current?.removeAttribute('inert')
    if (compact && returnFocus.current) {
      returnFocus.current = false
      restoringFocus.current = true
      markerRef.current?.focus({ preventScroll: true })
      restoringFocus.current = false
    } else if (!compact && document.activeElement === markerRef.current) {
      detailRef.current?.querySelector<HTMLButtonElement>('.ac-plan-dock-toggle')?.focus({ preventScroll: true })
    }
  }, [compact])
  useCanvasWheelPassthrough(dockRef, floating && !!placement, e => {
    const dock = dockRef.current
    return dockWheelReleasesToContent(scrollNodeOf(e.target as HTMLElement | null), n => n.raw === dock, e.deltaY)
  })
  // 工作栏清单页（Task 8）里这两行的按钮用 .ui-btn（15a；agentChat.css 的 .ac-plan-card-error button 已让开 .ui-btn），别处照旧
  const alertBtn = side.listSlot ? 'ui-btn ui-btn--sm' : undefined
  if (result.kind === 'active') lastCard.current = result.card
  else if (!side.listSlot) lastCard.current = null
  const shelfCard = side.listSlot ? (result.kind === 'active' ? result.card : lastCard.current) : null
  // 未保存 / 读失败两行：浮卡、分屏流内、工作栏清单页、侧面板没有清单页签时共用（终止失败、读失败不能被静默吞掉）。
  // 画进工作栏清单页的（有 shelfCard）用 ui/Notice（0.7.1 界面审查第 8 条：工作栏里别的提示都是 Notice——底中性、色只给图标，
  // 这里原先是自己写的红底红字条）；浮卡 / 分屏 / 侧面板流内照旧是对话卡片材质那条
  const alerts = shelfCard ? <>
    {partial && <Notice tone="error" className="ac-plan-shelf-note" data-plan-alert="unsaved"
      actions={<button type="button" className={alertBtn} onClick={retry} disabled={working}>{t('chat.planCard.retrySave')}</button>}>{t('chat.planCard.stoppedUnsaved')}</Notice>}
    {error && <Notice tone="error" className="ac-plan-shelf-note" data-plan-alert="error"
      actions={<button type="button" className={alertBtn} onClick={read}>{t('chat.planCard.refresh')}</button>}>{errorText}</Notice>}
  </> : <>
    {partial && <div className="ac-plan-card-error" role="alert">{t('chat.planCard.stoppedUnsaved')}<button type="button" className={alertBtn} onClick={retry} disabled={working}>{t('chat.planCard.retrySave')}</button></div>}
    {error && <div className="ac-plan-card-error" role="alert">{errorText}<button type="button" className={alertBtn} onClick={read}>{t('chat.planCard.refresh')}</button></div>}
  </>
  // 工作栏里两行收起时还要有内容可收（高度过渡），留着最后一份；最后一张清单同理（上面的 shelfCard）
  if (partial || error) lastAlerts.current = alerts
  if (side.listSlot && shelfCard) {
    const live = result.kind === 'active'
    // 传送进工作栏的清单要自己包一层局部兜底：React 的出错边界按组件树冒泡、不按 DOM 位置，
    // 工作栏在槽外面包的那层（ConversationShelf 的 shelf-plan）管不到这里，不包的话清单一出错就冒到整窗兜底（2026-11-30 第二轮审查）
    return createPortal(<SectionBoundary key={shelfCard.planId} label="shelf-plan-list"><PlanCardContent variant="shelf" card={shelfCard} busy={live && busy} t={t} fx={liveFx} evidence={evidence} manual={manual}
      onStop={stop} onDetails={() => onDetails(shelfCard.planId, 'shelf')} disabled={!live || working || !!partial}
      notice={lastAlerts.current} noticeOpen={live && !!(partial || error)} /></SectionBoundary>, side.listSlot)
  }
  if (!visible) return null
  // 侧面板出现（P2 Task 14；插件列表首次到达前的等待期也算，见 PlanSideContext）：在 return 处直接分支——不渲染锚点、不 portal 浮卡、不出芯片，
  // 页签头 portal 进宿主的槽（清单页签还没挂上时什么都不画）。不靠 effect 清 placement：placement 是 state，等 layout effect 清的话
  // 侧面板出现那一帧浮卡还在（残影，调查·单坑 2）；反过来侧面板消失时 placement 从 null 起步、layout effect 在绘制前量完，也不会闪
  if (presentation === 'side') {
    if (summary && result.kind === 'active') {
      // 单页标签（没有工作栏）：页签头
      return side.headerSlot ? createPortal(<PlanSideHeader summary={summary} working={working} partial={partial} error={errorText}
        onStop={stop} onRetry={retry} onRefresh={read} t={t} />, side.headerSlot) : null
    }
    // 没有活动清单（清单页签不会出现）却有未保存 / 读失败（首读就失败、清单插件停用等）：按分屏芯片形态的办法把这两行放在对话流里，
    // 保证有「刷新 / 仅重试保存」入口——不走浮卡（侧面板形态不进几何）
    return <div className="ac-plan-card-shell">{alerts}</div>
  }
  // 分屏：清单本体收进 chip 的浮层；只有错误 / 未保存提示还留在流里（它们要让人看见）
  const inlineChip = presentation === 'chip' && result.kind === 'active'
    ? <PlanChip card={result.card} busy={busy} t={t} fx={liveFx}>{close => <PlanCardContent card={result.card} busy={busy} t={t} fx={liveFx} evidence={evidence} manual={manual} disabled={working || !!partial}
        onStop={() => { close(); stop() }} onDetails={() => { close(); onDetails(result.card.planId) }} />}</PlanChip>
    : null
  const content = <div ref={dockRef}
    // 只有点击（或键盘聚焦）才展开详情：悬停不展开 —— 用户在画布上滑动 / 平移经过任务环时，不能被它劫持（2026-10-29）
    onFocusCapture={docked ? () => { focused.current = true; if (!restoringFocus.current) expand() } : undefined}
    onBlurCapture={docked ? event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) { focused.current = false; deferCollapse() } } : undefined}
    onKeyDown={docked ? event => { if (event.key === 'Escape') { event.stopPropagation(); introUntil.current = 0; collapse() } } : undefined} className={`ac-plan-card-shell${docked ? ' ac-plan-dock' : ''}${compact ? ' is-collapsed' : ''}`}
    style={docked && placement ? { left: placement.left, top: placement.top, width: placement.width, zIndex: placement.zIndex, transform: `scale(${placement.scale})`, transformOrigin: 'top left' } : undefined}>
    {result.kind === 'active' && docked && <button type="button" ref={markerRef} tabIndex={compact ? 0 : -1} className="ac-plan-dock-marker"
      aria-label={t('chat.planCard.expandAria', { n: result.card.steps.length })} aria-expanded={!compact}
      onClick={expand}><PlanTaskRings card={result.card} busy={busy} t={t} /></button>}
    <div ref={detailRef} className={docked ? 'ac-plan-dock-detail' : undefined} style={docked && placement ? { maxHeight: placement.maxHeight, overflowY: 'auto' } : undefined} aria-hidden={compact || undefined}>
    {result.kind === 'active' && !inlineChip && <PlanCardContent card={result.card} busy={busy} onStop={stop} onDetails={() => onDetails(result.card.planId)} t={t} fx={liveFx} evidence={evidence} manual={manual}
      onCollapse={docked ? () => { introUntil.current = 0; collapse() } : undefined} disabled={working || !!partial} />}
    {!compact && alerts}
    </div>
  </div>
  if (presentation === 'chip') {
    const chip = inlineChip && (slot ? createPortal(inlineChip, slot) : <div className="ac-plan-chip-row">{inlineChip}</div>)
    return <>{chip}{(!inlineChip || partial || error) && content}</>
  }
  return <><span ref={anchorRef} className="ac-plan-dock-anchor" aria-hidden="true" />{placement && createPortal(<PopExit>{content}</PopExit>, document.body)}</>
}
