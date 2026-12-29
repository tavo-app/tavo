import { PopExit } from '../../ui/PopExit.tsx'
import { memo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { crewSpan, type CrewLane } from '../../../../shared/crewTimeline.ts'
import { segmentTime, traceStep, waitedMs, type TraceStep, type WaitSpan } from '../../../../shared/execTrace.ts'
import type { ExecSubject } from '../../../../shared/execSubject.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { durText, wordsText } from '../../../../shared/execWords.ts'
import { crewStatus, type ShelfBatch } from '../../../../shared/shelfCrew.ts'
import { laneSpans, timelineRows } from '../../../../shared/timelineRows.ts'
import { useT } from '../../i18n.ts'
import { AgentAvatar } from '../../ui/AgentAvatar'
import { useOnElement, useOutsidePress } from '../../ui/effects'
import { CheckIcon, CloseIcon, GanttIcon } from '../../ui/Icons'
import { Dango } from '../../ui/mascot/Dango'
import { useDialogEscape } from '../../ui/useDialogEscape.ts'
import { crewGoing } from './crewPlacement.ts'
import { laneNow, roleCli, roleTitle, useCrewCards } from './CrewRun'
import { useCrewLanes } from './crewView.ts'
import { ExecActIcon } from './ExecActIcon'
import { useRunNow } from './ExecRun'
import type { Turn } from './reduce.ts'
import { SubjectChips } from './SubjectChips'
import { besideChips, stepSubjects, stepWords, type RowPlugin } from './toolSummary.ts'
import './execTimeline.css'

const ROW = 30, TOP = 6, GAP = 16, LEFT = 14
/** 一次多画几行，滚动时不用每行都重画 */
const BLOCK = 10
/** 放得下左右两栏的最小宽度；再窄就上下各半 */
const SIDE_MIN = 620, SIDE_MAX = 560
const mid = (i: number): number => TOP + ROW * i + ROW / 2

/** 让对话腾出一块、把自己摆进去。对话只重排这一次，之后的动画都不碰它 */
function dock(el: HTMLElement, s: HTMLElement): () => void {
  let right = 0, bottom = 0
  const fit = (): void => {
    const w = s.offsetWidth + right, h = s.offsetHeight + bottom, side = w >= SIDE_MIN
    const r = side ? Math.min(SIDE_MAX, Math.round(w / 2)) : 0, b = side ? 0 : Math.round(h / 2)
    if (r !== right || b !== bottom) { right = r; bottom = b; s.style.marginRight = `${r}px`; s.style.marginBottom = `${b}px` }
    s.toggleAttribute('data-slim', w - r < SIDE_MIN) // 对话这边窄了，芯片只留图标
    el.dataset.side = side ? 'right' : 'bottom'
    Object.assign(el.style, { left: `${s.offsetLeft + w - (r || w)}px`, top: `${s.offsetTop + h - (b || h)}px`, width: `${r || w}px`, height: `${b || h}px` })
  }
  fit()
  const o = new ResizeObserver(fit)
  o.observe(s)
  if (el.parentElement) o.observe(el.parentElement)
  return () => { o.disconnect(); s.style.marginRight = ''; s.style.marginBottom = ''; s.removeAttribute('data-slim') }
}

interface Lane {
  id: string; root?: boolean; face: JSX.Element; name: string; sub?: string; task: string; tone?: 'run' | 'ask' | 'bad' | 'rest'
  from?: number; to?: number; steps: TraceStep[]; waits: WaitSpan[]; used?: number; waited: number; bad?: boolean
  /** 线还没走完，但此刻不是它在做 */
  idle?: boolean
  /** 派给他的活 */
  job?: string
}

export function TimelineButton({ on, onClick }: { on: boolean; onClick: () => void }): JSX.Element {
  const tr = useT()
  return <button type="button" className="ac-line-open ui-btn ui-btn--ghost ui-btn--sm ui-btn--icon" data-testid="ac-line-open" aria-label={tr('chat.line.open')} data-tip={tr('chat.line.open')} aria-pressed={on} onClick={onClick}><GanttIcon size={14} /></button>
}

export function ExecTimeline({ turns, live, batches, plugins, name, scroller, onClose }: {
  /** 这一次回答的全部轮次 */
  turns: readonly Turn[]
  live: boolean
  batches: readonly ShelfBatch[]
  plugins?: readonly RowPlugin[]
  /** 主线叫什么：Bot 的名字 / 这家 agent 的显示名 */
  name?: string
  scroller: RefObject<HTMLDivElement>
  onClose: () => void
}): JSX.Element {
  const tr = useT(), cardOf = useCrewCards(batches), box = useRef<HTMLElement>(null)
  const going = live || crewGoing(batches), now = useRunNow(going)
  const crew = useCrewLanes(batches, now, true)
  useDialogEscape(box, onClose)
  useOutsidePress(box, onClose, '.ac-line-open') // 「时间线」按钮自己管开关
  // 直接写样式、不过一遍状态：外面的 PopExit 紧接着就要按它的位置算从哪一点放大
  useOnElement(box, (el) => (scroller.current ? dock(el, scroller.current) : undefined))
  // 焦点进来、关掉还回去；被别的东西拿走了就不抢
  useOnElement(box, (el) => {
    const from = document.activeElement
    el.focus({ preventScroll: true })
    return () => { if (from instanceof HTMLElement && from.isConnected && (!document.activeElement || document.activeElement === document.body)) from.focus({ preventScroll: true }) }
  }, { afterPaint: true })

  const steps = turns.flatMap((t) => t.execs).flatMap((e) => { const s = traceStep(e); return s ? [s] : [] })
  const waits = turns.flatMap((t) => t.waits ?? [])
  const span = batches.length ? crewSpan(batches[0], crew, now) : undefined
  const from = Math.min(...steps.map((s) => s.at), ...(span ? [span.from] : []))
  const ends = Math.max(...steps.map((s) => s.end ?? s.at), ...turns.map((t) => t.closedAt ?? 0), ...(span ? [span.to] : []))
  const to = going ? undefined : Math.max(from, ends) // 自己这一轮说完了、派出去的人还在干：主线没走完，别打勾
  const total = segmentTime(turns.filter((t) => t.execs.every((e) => e.at !== undefined)), live ? now : undefined)
  const waited = waitedMs(waits, from, to ?? now)
  const root: Lane = {
    id: 'root', root: true, face: <Dango state={live ? 'run' : going ? 'idle' : 'done'} size={20} />, name: name || tr('chat.line.lead'), sub: batches.length ? tr('chat.line.lead') : undefined,
    idle: !live, task: (() => { const s = [...steps].reverse().find((x) => x.state === 'running'); return s ? wordsText(stepWords(s, tr, plugins)) : live ? tr('chat.run.thinking') : tr(steps.length === 1 ? 'chat.line.stepOne' : 'chat.line.steps', { n: steps.length }) })(),
    tone: live ? 'run' : 'rest', from, to, steps, waits, used: batches.length ? undefined : total?.used, waited
  }
  if (root.sub === root.name) delete root.sub
  const nameOf = (role: string): string => { const l = crew.find((x) => x.role.role === role); return l ? roleTitle(l.role, cardOf) : role }
  const lanes: Lane[] = [root, ...crew.map((l: CrewLane): Lane => {
    const say = laneNow(l, tr, plugins, nameOf), cli = roleCli(l.role)
    return {
      id: l.key, face: <AgentAvatar cliId={cli} card={cardOf(l.role.roleId)} state={say.tone === 'run' ? 'run' : 'idle'} />, name: roleTitle(l.role, cardOf), sub: cli && agentDisplayName(cli),
      task: say.tone === 'run' || say.tone === 'ask' || l.from === undefined ? say.text : l.role.task || say.text, tone: say.tone, from: l.from, to: l.to, steps: l.steps, waits: l.waits, used: l.used, waited: l.waited, job: l.role.task, bad: ['failed', 'cancelled'].includes(crewStatus(l.role))
    }
  })]
  const handed = crew.filter((l) => ['delivered', 'accepted'].includes(crewStatus(l.role))).length
  const meta = [
    Number.isFinite(from) ? durText(batches.length ? (to ?? now) - from : total?.used ?? (to ?? now) - from - waited, tr) : '',
    waited >= 1000 ? tr('chat.run.waited', { t: durText(waited, tr) }) : '',
    batches.length ? tr('chat.line.handed', { n: handed, total: crew.length }) : tr(steps.length === 1 ? 'chat.line.stepOne' : 'chat.line.steps', { n: steps.length })
  ].filter(Boolean).join(' · ')
  const title = tr(batches.length ? 'chat.line.crewTitle' : 'chat.line.title')
  return (
    <PopExit><section ref={box} className="xl" data-pop="panel" role="dialog" aria-label={title} tabIndex={-1} data-esc-claim="" data-testid="ac-timeline">
      <Chart lanes={lanes} now={now} live={going} title={title} meta={meta} plugins={plugins} onClose={onClose} />
    </section></PopExit>
  )
}

function Chart({ lanes, now, live, title, meta, plugins, onClose }: {
  lanes: Lane[]; now: number; live: boolean; title: string; meta: string; plugins?: readonly RowPlugin[]; onClose: () => void
}): JSX.Element {
  const tr = useT(), scroll = useRef<HTMLDivElement>(null)
  /** 用户自己往上翻了：不再跟着往下走，翻回最下面接着跟。做完了的从头看 */
  const free = useRef(!live), lastTop = useRef(0), opened = useRef(false)
  const [port, setPort] = useState({ h: 600, block: 0 }), [only, setOnly] = useState<string | null>(null)
  const rows = timelineRows(lanes), spans = laneSpans(rows, lanes), many = lanes.length > 1
  const gap = Math.min(GAP, 112 / Math.max(1, lanes.length - 1)), x = (i: number): number => LEFT + i * gap
  const rail = x(lanes.length - 1) + LEFT, height = TOP * 2 + ROW * rows.length + (live ? ROW / 2 : 0)
  const picked = only !== null && lanes.some((l) => l.id === only && l.from !== undefined) ? only : null
  const dim = (l: Lane): '' | undefined => (picked !== null && picked !== l.id ? '' : undefined)
  useOnElement(scroll, (el) => {
    const o = new ResizeObserver(() => {
      setPort((p) => (p.h === el.clientHeight ? p : { ...p, h: el.clientHeight }))
      if (!free.current) el.scrollTop = el.scrollHeight
    })
    o.observe(el)
    return () => o.disconnect()
  })
  useOnElement(scroll, (el) => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, far = el.scrollHeight - el.clientHeight - el.scrollTop > ROW * 6
    if (!free.current) el.scrollTo({ top: el.scrollHeight, behavior: opened.current && !far && !still ? 'smooth' : 'auto' })
    opened.current = true
  }, { key: String(rows.length) })
  const from = Math.max(0, (port.block - 1) * BLOCK), to = (port.block + 2) * BLOCK + Math.ceil(port.h / ROW)
  return (
    <>
      <header className="xl-head">
        <div className="xl-title"><b>{title}</b><span>{meta}</span></div>
        <button type="button" className="ui-btn ui-btn--icon ui-btn--ghost" aria-label={tr('chat.line.close')} data-tip={tr('chat.line.close')} data-testid="ac-line-close" onClick={onClose}><CloseIcon size={14} /></button>
      </header>
      {many && <div className="xl-people">
        {lanes.map((l) => (
          <button key={l.id} type="button" className="xl-who ui-btn ui-btn--ghost" aria-pressed={picked === l.id} disabled={l.from === undefined}
            data-tip={[l.sub, l.task].filter(Boolean).join(' · ')} onClick={() => setOnly(picked === l.id ? null : l.id)}>
            {l.face}<span>{l.name}</span>{l.tone === 'ask' && <em data-tone="ask">{l.task}</em>}
          </button>
        ))}
      </div>}
      <div ref={scroll} className="xl-scroll" data-testid="ac-line-scroll" role="region" aria-label={title} tabIndex={0} onScroll={(e) => {
        const el = e.currentTarget, top = el.scrollTop, block = Math.floor(top / (ROW * BLOCK))
        if (top + el.clientHeight >= el.scrollHeight - 8) free.current = false
        else if (top < lastTop.current - 1) free.current = true
        lastTop.current = top
        setPort((p) => (p.block === block ? p : { ...p, block }))
      }}>
        {rows.length === 0 ? <p className="xl-empty">{tr('chat.line.empty')}</p> : <div className="xl-plot" style={{ height, '--xl-rail': `${rail}px` } as CSSProperties}>
          {lanes.map((l, i) => {
            const s = spans[i]
            if (!s) return null
            const a = mid(s.top), b = s.open ? mid(s.bottom) - ROW / 4 : mid(s.bottom), w = x(i) - x(0), asking = l.tone === 'ask' || l.waits.some((q) => q.end === undefined)
            return (
              <div key={l.id} className="xl-lane" data-dim={dim(l)} aria-hidden="true">
                <i className="xl-line" style={{ transform: `translate(${x(i)}px, ${a}px) scaleY(${Math.max(0, b - a)})` }} />
                {!l.root && <svg className="xl-bend" width={w + 2} height={ROW / 2} fill="none" style={{ transform: `translate(${x(0)}px, ${a - ROW / 2}px)` }}><path pathLength={1} d={`M.75 0C.75 11 ${w + 0.75} 4 ${w + 0.75} 15`} /></svg>}
                {!l.root && !s.open && !l.bad && <svg className="xl-bend xl-back" width={w + 2} height={ROW / 2} fill="none" style={{ transform: `translate(${x(0)}px, ${b}px)` }}><path pathLength={1} d={`M${w + 0.75} 0C${w + 0.75} 11 .75 4 .75 15`} /></svg>}
                {s.open && live && <i className="xl-tip" style={{ transform: `translate(${x(i)}px, ${b}px)` }}><i className="xl-head-dot" data-ask={asking ? '' : undefined} data-idle={l.idle && !asking ? '' : undefined} /></i>}
              </div>
            )
          })}
          <ol className="xl-rows">
            {rows.slice(from, to).map((r, j) => {
              const i = from + j, l = lanes[r.lane], s = r.step, before = rows[i - 1], who = s ? stepSubjects(s, plugins) : [], words = s && besideChips(stepWords(s, tr, plugins), who)
              const ms = s ? (s.end ?? now) - s.at : r.wait ? (r.wait.end ?? l.to ?? now) - r.wait.at : undefined, over = s ? s.end !== undefined : !!r.wait?.end
              return <Row key={r.id} y={TOP + ROW * i} x={x(r.lane)} kind={r.kind} act={s?.act} state={s?.state} bad={r.kind === 'end' && !!l.bad} fresh={live && now - r.at < 3000} dim={dim(l) === ''}
                name={many ? (before?.lane === r.lane && before.kind !== 'join' && r.kind === 'step' ? '' : l.name) : undefined}
                verb={words ? words.verb : r.kind === 'join' ? tr('chat.line.join') : r.kind === 'wait' ? tr('chat.line.waiting') : tr(l.bad ? 'chat.line.stopped' : l.root ? 'chat.line.done' : 'chat.line.delivered')}
                who={who.length ? JSON.stringify(who) : ''} plugins={plugins} target={words ? words.target : r.kind === 'join' ? l.job ?? '' : ''} failed={s?.state === 'failed' ? tr('chat.line.failed') : ''}
                time={ms !== undefined ? (over || ms >= 1000 ? durText(ms, tr, over) : '') : r.kind === 'end' && l.used !== undefined ? durText(l.used, tr) : ''} />
            })}
          </ol>
        </div>}
      </div>
    </>
  )
}

/** 一行。属性全是字和数，没变就不重画：对话在输出时外面每来一段字都会走一遍 */
const Row = memo(function Row({ y, x, kind, act, state, bad, fresh, dim, name, verb, target, who, plugins, failed, time }: {
  y: number; x: number; kind: 'join' | 'step' | 'wait' | 'end'; act?: TraceStep['act']; state?: TraceStep['state']; bad: boolean; fresh: boolean; dim: boolean
  /** 没有 = 只有一个人，不留这一列；空 = 和上一行是同一个人 */
  name?: string; verb: string; target: string
  /** 芯片，写成一串字传：数组每次都是新的，memo 就白做了 */
  who: string; plugins?: readonly RowPlugin[]; failed: string; time: string
}): JSX.Element {
  return (
    <li className="xl-row" data-kind={kind} data-state={state} data-bad={bad ? '' : undefined} data-fresh={fresh ? '' : undefined} data-dim={dim ? '' : undefined} style={{ transform: `translateY(${y}px)` }}>
      <div className="xl-in">
        <span className="xl-dot" style={{ left: x }} aria-hidden="true">{kind === 'end' && (bad ? <CloseIcon size={10} /> : <CheckIcon size={10} />)}</span>
        {name !== undefined && <span className="xl-name">{name}</span>}
        {act && <ExecActIcon act={act} />}
        <span className="xl-what" data-tip={target.length > 24 ? target : undefined}>{verb && <b>{verb}</b>} {who && <SubjectChips items={JSON.parse(who) as ExecSubject[]} plugins={plugins} />}{target}</span>
        {failed && <span className="xl-bad">{failed}</span>}
        <span className="xl-time">{time}</span>
      </div>
    </li>
  )
})
