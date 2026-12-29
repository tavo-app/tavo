// 把一件事交给另一段对话去做 · 两块界面：输入框上方「下一句交给谁单独做」、原对话里每件活的那一行。
import { useCallback, useEffect, useState } from 'react'
import type { CliInfo } from '../../../../shared/agentChat.ts'
import type { AgentRole } from '../../../../shared/types'
import { isOpen, type DispatchTask } from '../../../../shared/dispatchTask.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { useT } from '../../i18n.ts'
import { roleText } from '../../roleText'
import { useStore } from '../../store'
import { AgentAvatar } from '../../ui/AgentAvatar'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { CloseIcon, StopIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText.tsx'
import { StatusIcon } from '../status/StatusIcon'
import { OutputPreviewDialog } from './OutputPreviewDialog'
import type { SwitchEffect } from './agentSwitchModel.ts'
import { openDispatch, sessionOfChild } from './dispatchActions.ts'
import { placeLines, readOnlyRole, resultLine, shownState, type DispatchPlace, type DispatchRepo, type DispatchShown } from './dispatchModel.ts'

export interface DispatchNotice { cli: Pick<CliInfo, 'id' | 'displayName' | 'bundled'>; effect: SwitchEffect; place: DispatchPlace; repo: DispatchRepo | null; /** 用户 @ 的角色 */ role?: AgentRole }
/** 选好了、还没发：说清交给谁、在哪做、看不看得到没提交的改动。收起时留着最后一份内容，高度滑回去 */
export function DispatchBar({ id, next, busy, onPlace, onCancel }: { id: string; next: DispatchNotice | null; busy: boolean; onPlace: (p: DispatchPlace) => void; onCancel: () => void }): JSX.Element {
  const tr = useT()
  const [kept, setKept] = useState(next)
  if (next && (next.cli.id !== kept?.cli.id || next.effect !== kept.effect || next.place !== kept.place || next.repo !== kept.repo || next.role !== kept.role)) setKept(next)
  const n = next ?? kept, at = n && placeLines(n.place, n.repo, readOnlyRole(n.role))
  return <MotionDisclosure open={!!next} id={id} className="ac-switch-reveal">
    {n && at && <div className="ac-continue-bar" role="status" data-testid="dispatch-bar" data-place={at.where}>
      <span className="ac-switch-text">
        <b>{n.role ? <AgentAvatar cliId={n.cli.id} bundled={n.cli.bundled} card={n.role} /> : <CliBrandIcon cliId={n.cli.id} bundled={n.cli.bundled} />}{tr(busy ? 'chat.dispatch.going' : 'chat.dispatch.next', { name: n.role ? roleText(n.role, 'name') : n.cli.displayName })}</b>
        <span><SwapText text={tr(`chat.dispatch.place.${at.where}`)} />{at.where === 'look' || n.effect === 'usual' || n.effect === 'readonly' ? '' : ` ${tr(`chat.switch.effect.${n.effect}`)}`}</span>
        {at.note && <span className="ac-dispatch-note">{at.note === 'dirty' ? tr('chat.dispatch.dirty', { n: n.repo?.dirty ?? 0 }) : tr('chat.dispatch.noRepo')}</span>}
      </span>
      {!busy && <span className="ac-continue-actions">
        {at.other && <button type="button" className="ui-btn ui-btn--sm" data-testid="dispatch-place" onClick={() => onPlace(at.other!)}>{tr(`chat.dispatch.use.${at.other}`)}</button>}
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onCancel}>{tr('chat.dispatch.cancel')}</button>
      </span>}
    </div>}
  </MotionDisclosure>
}

/** 这段对话交出去的活。主进程一改就重读；对方的窗格没了也重读一次（主进程那时把「在做」改成停下） */
export function useDispatchTasks(from: string): DispatchTask[] {
  const [got, setGot] = useState<{ from: string; tasks: DispatchTask[] }>({ from, tasks: [] })
  const tasks = got.from === from ? got.tasks : NONE
  const gone = useStore(() => tasks.filter((t) => t.state === 'running' && !sessionOfChild(t.child)).map((t) => t.id).join())
  const load = useCallback(() => {
    void window.api.dispatch.list(from).then((l) => setGot((p) => (p.from === from && JSON.stringify(p.tasks) === JSON.stringify(l) ? p : { from, tasks: l }))).catch(() => undefined) // 读不到就先不画，下一次变化会再读
  }, [from])
  useEffect(() => {
    load()
    return window.api.dispatch.onChanged((k) => { if (k === from) load() })
  }, [from, load])
  useEffect(() => {
    if (!gone) return
    const timers = [600, 6000].map((ms) => window.setTimeout(load, ms)) // 进程收尾要几秒
    return () => timers.forEach(clearTimeout)
  }, [gone, load])
  return tasks
}
const NONE: DispatchTask[] = []

const icon = (s: DispatchShown): JSX.Element => s === 'done' ? <StatusIcon state="done" size={14} /> : s === 'asking' ? <StatusIcon state="approval" size={14} />
  : s === 'starting' || s === 'running' ? <StatusIcon state="running" size={14} /> : s === 'stopped' ? <StopIcon size={14} /> : <CloseIcon size={14} />

function DispatchRow({ t, projectId, leafId }: { t: DispatchTask; projectId: string | null; leafId?: string }): JSX.Element {
  const tr = useT()
  const sid = useStore(() => (isOpen(t) ? sessionOfChild(t.child) : undefined)) // 了结的不查：这一句每次 store 变化都要扫一遍节点
  const asking = useStore((s) => !!sid && !!s.ptyAsking[sid])
  const [note, setNote] = useState<'open' | null>(null)
  const [record, setRecord] = useState(false)
  const card = useStore((s) => (t.role ? s.roles.find((r) => r.id === t.role!.id) : undefined))
  const state = shownState(t, asking), agent = agentDisplayName(t.cli), name = card ? roleText(card, 'name') : t.role?.name ?? agent
  const result = state === 'done' ? resultLine(t.result) : state === 'failed' ? (t.cause === 'quota' ? tr('chat.fail.quotaTitle', { name: agent }) : t.cause === 'network' ? tr('chat.fail.networkTitle') : t.cause === 'route-timeout' ? tr('chat.fail.routeTitle') : t.cause === 'model-unsupported' ? tr('chat.fail.modelTitleNoName') : t.error ?? '') : ''
  const where = [t.worktree?.branch, t.changed?.length ? tr('chat.dispatch.files', { n: t.changed.length }) : ''].filter(Boolean).join(' · ')
  const more = !!(result || (t.changed?.length && state !== 'starting' && state !== 'running'))
  const label = tr(`chat.dispatch.state.${state}`)
  return <section className="ac-dispatch" data-testid="dispatch-row" data-state={state} aria-label={tr('chat.dispatch.rowAria', { name, title: t.title })}>
    <div className="ac-dispatch-head">
      {card ? <AgentAvatar cliId={t.cli} card={card} still /> : <CliBrandIcon cliId={t.cli} />}
      <span className="ac-dispatch-title" data-tip={t.title}>{tr('chat.dispatch.row', { name, title: t.title })}</span>
      <span className="ac-dispatch-state" role="status" data-state={state}><SwapIcon id={state}>{icon(state)}</SwapIcon><SwapText text={label} /></span>
    </div>
    <MotionDisclosure open={more} id={`ac-dispatch-more-${t.id}`}>
      <div className="ac-dispatch-more">
        {result && <p>{result}</p>}
        {where && <span className="ac-dispatch-where">{where}</span>}
      </div>
    </MotionDisclosure>
    <div className="ac-dispatch-actions">
      <button type="button" className="ui-btn ui-btn--sm" data-testid="dispatch-open" onClick={() => void openDispatch(t, projectId).then((ok) => setNote(ok ? null : 'open'), () => setNote('open'))}>{tr('chat.dispatch.open')}</button>
      {sid && (state === 'running' || state === 'asking') && <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-testid="dispatch-stop" onClick={() => void window.api.agentChat.queueStop(sid)}>{tr('chat.dispatch.stop')}</button>}
      {t.record && <button type="button" className="ac-handoff-open" onClick={() => setRecord(true)}>{tr('chat.switch.record')}</button>}
      {note && <span className="ac-dispatch-note" role="alert">{tr('chat.dispatch.openFail')}</span>}
    </div>
    {record && t.record && <OutputPreviewDialog output={{ path: t.record, title: tr('chat.switch.recordTitle'), kind: 'file', at: 0 }} leafId={leafId} onClose={() => setRecord(false)} />}
  </section>
}
export function DispatchRows({ tasks, projectId, leafId }: { tasks: readonly DispatchTask[]; projectId: string | null; leafId?: string }): JSX.Element {
  return <>{tasks.map((t) => <DispatchRow key={t.id} t={t} projectId={projectId} leafId={leafId} />)}</>
}
