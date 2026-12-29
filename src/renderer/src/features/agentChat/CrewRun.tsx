import { useContext, useId, useRef, useState, type CSSProperties } from 'react'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { currentStep, crewSpan, foldRetries, type CrewLane, type FoldedStep } from '../../../../shared/crewTimeline.ts'
import { waitedMs } from '../../../../shared/execTrace.ts'
import { durText, wordsText } from '../../../../shared/execWords.ts'
import { crewStatus, type ShelfBatch, type ShelfRole } from '../../../../shared/shelfCrew.ts'
import { tallyActs } from '../../../../shared/toolTally.ts'
import type { AgentRole } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { roleText } from '../../roleText'
import { useOnElement } from '../../ui/effects'
import { ChevronRightIcon, RefreshIcon } from '../../ui/Icons'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { isPluginRoleId } from '../team/pluginRoles'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { PaneHiddenContext } from '../workspace/paneVisibility'
import { crewGoing } from './crewPlacement.ts'
import { CardSummary } from './CardView'
import { CrewStatusMark } from './CrewStatusMark'
import { useCrewLanes } from './crewView.ts'
import { ExecActIcon } from './ExecActIcon'
import { useRunNow } from './ExecRun'
import { SubjectChips } from './SubjectChips'
import { besideChips, stepSubjects, stepWords, tallyWho, type RowPlugin } from './toolSummary.ts'

export type CardOf = (id: string | undefined | null) => AgentRole | undefined
export const useCrewCards = (batches: readonly ShelfBatch[]): CardOf => useRoleCardOf(batches.some((b) => b.roles.some((r) => isPluginRoleId(r.roleId))))
export const roleTitle = (r: ShelfRole, cardOf: CardOf): string => { const c = cardOf(r.roleId); return (c && roleText(c, 'name')) || r.role }
export const roleCli = (r: ShelfRole): string | undefined => r.live?.cli ?? r.cli
export function CrewRun({ batches, plugins, extra }: { batches: readonly ShelfBatch[]; plugins?: readonly RowPlugin[]; extra?: JSX.Element | null }): JSX.Element {
  const tr = useT(), id = useId(), cardOf = useCrewCards(batches)
  const on = !useContext(PaneHiddenContext), live = crewGoing(batches), now = useRunNow(live)
  const lanes = useCrewLanes(batches, now, on), [open, setOpen] = useState(false)
  const states = lanes.map((l) => crewStatus(l.role)), handed = states.filter((s) => s === 'delivered' || s === 'accepted').length
  const nameOf = (role: string): string => { const l = lanes.find((x) => x.role.role === role); return l ? roleTitle(l.role, cardOf) : role }
  const sayOf = (l: CrewLane): ReturnType<typeof laneNow> => laneNow(l, tr, plugins, nameOf)
  // 进行中只说一位：先说在等用户的，再说在做的；还有别人在做就补个数
  const asking = lanes.find((_, i) => states[i] === 'asking'), busy = lanes.filter((_, i) => states[i] === 'running'), lead = asking ?? busy[0]
  // 收工后还有没做完的：点名，说清是谁、怎么了
  const undone = live ? [] : lanes.filter((_, i) => states[i] !== 'delivered' && states[i] !== 'accepted')
  const why = (r: ShelfRole): string => tr('chat.crew.undone', { who: roleTitle(r, cardOf), state: r.receipt?.state === 'failed' && r.receipt.failCause ? tr(`teamUi.msg.cause.${r.receipt.failCause}`) : tr(`chat.workbar.${crewStatus(r)}`) })
  const timed = lanes.some((l) => l.from !== undefined)
  const span = crewSpan(batches[0], lanes, now), waited = waitedMs(lanes.flatMap((l) => l.waits), span.from, span.to)
  return (
    <div className="ac-execs ac-crew" data-crew-run={batches[0].id} data-live={live ? '' : undefined}>
      <div className="ac-tsum-line">
        <button type="button" className="ac-tsum" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          <span className="ac-tsum-pill">
            <span className="ac-crew-faces" aria-hidden="true">
              {lanes.slice(0, FACES).map((l) => <RoleFace key={l.key} {...roleFaceOf(cardOf(l.role.roleId))} size={18} state={crewStatus(l.role) === 'running' ? 'run' : 'idle'} />)}
            </span>
            <span className="ac-tsum-text">
              {live && lead ? <><b>{roleTitle(lead.role, cardOf)}</b> <span className="ac-crew-now" data-tone={sayOf(lead).tone}>{sayOf(lead).text}</span></>
                : <b>{tr(live ? 'chat.crew.on' : 'chat.crew.done', { n: lanes.length })}</b>}
              {live && busy.filter((l) => l !== lead).length > 0 && <span className="ac-crew-bit">{tr('chat.crew.others', { n: busy.filter((l) => l !== lead).length })}</span>}
              {undone.slice(0, 2).map((l) => <span key={l.key} className="ac-crew-bit ac-crew-undone">{why(l.role)}</span>)}
            </span>
            <span className="ac-crew-time" data-crew-handed={handed} data-tip={tr('chat.line.handed', { n: handed, total: lanes.length })}>{handed}/{lanes.length}</span>
            {timed && <span className="ac-crew-time" data-tip={waited >= 1000 ? tr('chat.run.waited', { t: durText(waited, tr) }) : undefined}>{durText(span.to - span.from, tr)}</span>}
            <ChevronRightIcon size={12} className="ac-tsum-chev" />
          </span>
        </button>
        {extra}
      </div>
      <MotionDisclosure open={open} id={id} className="ac-execs-panel">
        {() => <div className="ac-crew-list">{lanes.map((l, i) => <Member key={l.key} lane={l} trunk={lanes.slice(i + 1).some((x) => !x.role.under)} next={lanes[i + 1] && (lanes[i + 1].role.under ? 'under' : 'top')} say={sayOf(l)} now={now} cardOf={cardOf} plugins={plugins} />)}</div>}
      </MotionDisclosure>
    </div>
  )
}
/** 那一行最多摆几张脸：再多就挤掉字了，人数看后面的数 */
const FACES = 4

/** 一位成员此刻的一句话 */
export function laneNow(lane: CrewLane, tr: ReturnType<typeof useT>, plugins?: readonly RowPlugin[], nameOf: (role: string) => string = (r) => r): { tone: 'run' | 'ask' | 'bad' | 'rest'; text: string } {
  const r = lane.role, s = crewStatus(r)
  if (s === 'asking') return { tone: 'ask', text: tr('chat.workbar.asking') }
  if (s === 'running') { const step = currentStep(lane.steps); return { tone: 'run', text: step ? wordsText(stepWords(step, tr, plugins)) : tr('chat.run.thinking') } }
  if (s === 'queued') return { tone: 'rest', text: r.after?.length ? tr('chat.crew.after', { who: r.after.map(nameOf).join(tr('chat.crew.whoSep')) }) : tr('chat.crew.idle') }
  const tally = lane.steps.length ? tallyWho(tallyActs(lane.steps), lane.steps.map((s) => stepSubjects(s, plugins)), tr).text : ''
  return { tone: s === 'failed' ? 'bad' : 'rest', text: [tr(`chat.workbar.${s}`), tally].filter(Boolean).join(' · ') }
}

/** trunk = 后面还有 Bot 直接派的人（主干要接着往下画）；next = 紧挨着的下一位是下级还是 Bot 直接派的 */
function Member({ lane, trunk, next, now, cardOf, say, plugins }: { lane: CrewLane; trunk: boolean; next?: 'under' | 'top'; say: ReturnType<typeof laneNow>; now: number; cardOf: CardOf; plugins?: readonly RowPlugin[] }): JSX.Element {
  const tr = useT(), id = useId(), [opened, setOpened] = useState<'live' | 'rest' | null>(null)
  const r = lane.role, cli = roleCli(r), status = crewStatus(r), steps = foldRetries(lane.steps)
  // 干活时点开的，他交了活就收回去；收工后再点开的不动
  const phase = ['running', 'asking', 'waiting', 'queued'].includes(status) ? 'live' : 'rest', open = opened === phase
  const going = status === 'running' || status === 'asking'
  const found = status === 'delivered' || status === 'accepted' ? r.receipt?.delivered?.summary?.trim() : undefined
  // 在做的那一步已经列在下面、结论也写在下面：名字后面就不再说一遍
  const said = found || (status === 'running' && currentStep(lane.steps)) ? '' : say.text
  return (
    <div className="ac-crew-member" data-under={r.under ? '' : undefined} data-trunk={trunk ? '' : undefined} data-next={next}>
      <button type="button" className="ac-crew-row" data-crew-lane={r.role} aria-expanded={open} aria-controls={open ? id : undefined} disabled={lane.from === undefined && !r.task} onClick={() => setOpened(open ? null : phase)}>
        <CrewStatusMark status={status} bare />
        <span data-tip={cli && agentDisplayName(cli)}><RoleFace {...roleFaceOf(cardOf(r.roleId))} size={18} state={say.tone === 'run' ? 'run' : 'idle'} /></span>
        <b>{roleTitle(r, cardOf)}</b>
        <span className="ac-crew-now" data-tone={say.tone}>{said}</span>
        {lane.used !== undefined && <span className="ac-crew-time" data-tip={lane.waited >= 1000 ? tr('chat.run.waited', { t: durText(lane.waited, tr) }) : undefined}>{durText(lane.used, tr)}</span>}
        <ChevronRightIcon size={12} className="ac-tsum-chev" />
      </button>
      <MotionDisclosure open={going && !open && steps.length > 0} id={id + 'r'} className="ac-crew-steps">
        {() => <RecentSteps steps={steps} now={now} plugins={plugins} />}
      </MotionDisclosure>
      <MotionDisclosure open={open} id={id} className="ac-crew-steps">
        {() => <>
          {r.task && <p className="ac-crew-task" dir="auto">{r.task}</p>}
          {steps.length ? <StepList steps={steps} live={going} now={now} plugins={plugins} /> : lane.from !== undefined && <p className="ac-crew-none">{tr('chat.crew.noSteps')}</p>}
        </>}
      </MotionDisclosure>
      <MotionDisclosure open={!!found} id={id + 'f'} className="ac-crew-found">
        {() => <CardSummary text={found ?? ''} tr={tr} className="ac-crew-say" />}
      </MotionDisclosure>
    </div>
  )
}

/** 没点开时露出最近几步；更早的只报个数，点那个人看全部 */
const RECENT = 3
function RecentSteps({ steps, now, plugins }: { steps: readonly FoldedStep[]; now: number; plugins?: readonly RowPlugin[] }): JSX.Element {
  const tr = useT(), earlier = Math.max(0, steps.length - RECENT)
  return (
    <div className="ac-crew-recent" style={{ '--crew-rows': Math.min(steps.length, RECENT) + (earlier ? 1 : 0) } as CSSProperties}>
      {earlier > 0 && <div className="ac-exec-row" data-crew-earlier={earlier}><span className="ac-exec-row-head"><span className="ac-exec-label">{tr('chat.crew.earlier', { n: earlier })}</span></span></div>}
      {steps.slice(-RECENT).map((s) => <StepRow key={s.step.id + '@' + s.step.at} s={s} now={now} plugins={plugins} />)}
    </div>
  )
}

const STEPS = 60
function StepList({ steps, live, now, plugins }: { steps: readonly FoldedStep[]; live: boolean; now: number; plugins?: readonly RowPlugin[] }): JSX.Element {
  const tr = useT(), box = useRef<HTMLDivElement>(null), free = useRef(false) // free = 用户自己往上翻了：不再跟着新的一步往下走
  // 在 ResizeObserver 的头一次回调里量，理由同 ExecRun 的 ExecList
  useOnElement(box, (el) => {
    if (!live) return
    const ro = new ResizeObserver(() => { ro.disconnect(); if (!free.current) el.scrollTop = el.scrollHeight })
    ro.observe(el)
    return () => ro.disconnect()
  }, { key: `${steps.length}:${live}` })
  return (
    <div ref={box} className="ac-execs-list" role="region" aria-label={tr('chat.crew.log')} tabIndex={0} onScroll={(e) => { const el = e.currentTarget; free.current = el.scrollTop + el.clientHeight < el.scrollHeight - 4 }}>
      {steps.slice(-STEPS).map((s) => <StepRow key={s.step.id + '@' + s.step.at} s={s} now={now} plugins={plugins} />)}
    </div>
  )
}

function StepRow({ s: { step: s, retry }, now, plugins }: { s: FoldedStep; now: number; plugins?: readonly RowPlugin[] }): JSX.Element {
  const tr = useT(), who = stepSubjects(s, plugins), w = besideChips(stepWords(s, tr, plugins), who), run = s.state === 'running', ms = (s.end ?? now) - s.at
  const note = s.state === 'failed' ? tr('chat.ml.failed') : retry ? tr(run ? 'chat.crew.retrying' : 'chat.crew.retried') : ''
  return (
    <div className={`ac-exec-row ac-exec-${s.state}`} data-inner={s.inner ? '' : undefined} data-retry={retry ? '' : undefined}>
      <span className="ac-exec-row-head">
        {retry && s.state !== 'failed' ? <span className="ac-act" aria-hidden="true"><RefreshIcon size={14} /></span> : <ExecActIcon act={s.act} />}
        <span className="ac-exec-label">{w.verb && <b>{w.verb}</b>}{w.verb && ' '}<SubjectChips items={who} plugins={plugins} />{w.target}</span>
        {note && <span className="ac-exec-status">{note}</span>}
        {(!run || ms >= 1000) && (s.end !== undefined || run) && <span className="ac-exec-time">{durText(ms, tr, !run)}</span>}
      </span>
    </div>
  )
}
