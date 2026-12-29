// 「交给哪个项目里的 agent？」选择器：项目与 CLI 都只在本机选；确认只预填，绝不自动发送。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { HarnessId } from '../../../../../shared/types.ts'
import { useT } from '../../../i18n.ts'
import { CliBrandIcon } from '../../../ui/CliBrandIcon.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { RadioList } from '../../../ui/RadioList.tsx'
import { Tag } from '../../../ui/Tag.tsx'
import { isImeComposing } from '../../../ui/imeEnter.ts'
import { useFocusTrap } from '../../../ui/useFocusTrap'
import { globalLastTeamAgent, listTeamAgents, probeTeamAgents, type AgentOption } from '../../team/teamCliProbe.ts'
import { loadHandoffAgents } from './handoffAgentLoad.ts'
import { agentReasonKey, agentSelectable, keepOrRepick, parseAgentMemory, PROBE_TIMEOUT_MS } from './handoffAgents.ts'
import { lastPickedAgent } from './handoffBindings.ts'
import type { HandoffProject } from './handoffCore.ts'
import { answerHandoffPick, currentHandoffPick, subscribeHandoffPick, type PickRequest } from './handoffPick.ts'
import { PopExit } from '../../../ui/PopExit'

export function HandoffPicker(): JSX.Element | null {
  const req = useSyncExternalStore(subscribeHandoffPick, currentHandoffPick)
  // TaskPanel 卸载时结束请求，不让交接锁永远等待。
  useEffect(() => () => answerHandoffPick(null), [])
  return req ? <PickerDialog key={req.seq} {...req} /> : null
}

function PickerDialog({ kind, candidates, preselect, text }: PickRequest): JSX.Element {
  const t = useT()
  const [sel, setSel] = useState<string | null>(preselect)
  const [agents, setAgents] = useState<AgentOption[] | null>(null)
  const [agentSel, setAgentSel] = useState<HarnessId | null>(null)
  const [copied, setCopied] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const mem = useMemo(() => ({ last: lastPickedAgent(kind), globalLast: globalLastTeamAgent() }), [kind])
  useEffect(() => loadHandoffAgents(listTeamAgents, probeTeamAgents, (next) => {
    setAgents(next)
    setAgentSel((cur) => keepOrRepick(cur, next, mem))
  }, PROBE_TIMEOUT_MS), [mem])
  // 未预选项目时保持原来的「取消」初始焦点；两组各自仍只有一个 Tab 停靠点。
  useFocusTrap(ref, preselect && candidates.some((c) => c.projectId === preselect) ? '[data-tk-pick-project][tabindex="0"]' : '[data-autofocus]')
  useEffect(() => { ref.current?.querySelector('[data-tk-pick-project][tabindex="0"]')?.scrollIntoView({ block: 'nearest' }) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      e.preventDefault(); e.stopPropagation(); answerHandoffPick(null)
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [])
  const chosen = candidates.find((c) => c.projectId === sel) ?? null
  const selectable = (agents ?? []).filter(agentSelectable)
  const confirm = (project: HandoffProject | null = chosen, cli: HarnessId | null = agentSel): void => {
    if (!project || !cli || !selectable.some((o) => o.id === cli)) return
    answerHandoffPick({ project, cli })
  }
  return createPortal(
    <PopExit><div className="confirm-overlay" data-tk-picker-overlay onMouseDown={() => answerHandoffPick(null)} data-tk-keep>
      <div className="confirm-dialog ts-dlg tk-hpick" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tk-pick-t" onMouseDown={(e) => e.stopPropagation()} data-tk-picker>
        <div className="ts-dlg-title" id="tk-pick-t">{t(kind === 'review' ? 'teamTasks.picker.titleReview' : 'teamTasks.picker.title')}</div>
        <div className="confirm-message ts-dlg-msg">{t(kind === 'review' ? 'teamTasks.picker.msgReview' : 'teamTasks.picker.msg')}</div>
        <div className="ui-rl-gh" id="tk-pick-proj-h">{t('teamTasks.picker.projects')}</div>
        <RadioList ariaLabelledBy="tk-pick-proj-h" value={sel} onChange={setSel}
          onCommit={(v) => confirm(candidates.find((c) => c.projectId === v) ?? null)}
          options={candidates.map((c) => ({ value: c.projectId, text: c.name, label: c.name,
            group: c.spaceName || t('teamTasks.picker.defaultSpace'), hook: { 'data-tk-pick-project': c.projectId } }))} />
        <div className="ui-rl-gh" id="tk-pick-agent-h">{t('teamTasks.picker.agents')}</div>
        {agents === null ? <Notice tone="muted" role="status">{t('teamTasks.picker.loadingAgents')}</Notice> : selectable.length === 0 ? (
          <Notice tone="warn" data-tk-pick-noagent>{t('teamTasks.picker.noAgent')}</Notice>
        ) : <RadioList ariaLabelledBy="tk-pick-agent-h" value={agentSel} onChange={(v) => setAgentSel(parseAgentMemory(v))}
          onCommit={(v) => confirm(chosen, parseAgentMemory(v))}
          options={agents.map((o) => { const reason = agentReasonKey(o); return {
            value: o.id, text: o.displayName, label: o.displayName, disabled: !agentSelectable(o),
            leading: <CliBrandIcon cliId={o.id} bundled={o.bundled} />,
            sub: reason ? <Tag tier="identity" tone="muted" glyph="clock" label={t(reason)} /> : undefined,
            hook: { 'data-tk-pick-agent': o.id }
          } })} />}
        <div className="confirm-actions">
          <button type="button" className="ui-btn ui-btn--ghost" data-tk-pick-copy
            onClick={() => { void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false)) }}>{copied ? t('teamTasks.handoff.copied') : t('teamTasks.handoff.copy')}</button>
          <span className="tk-grow" />
          <button type="button" className="ui-btn" data-autofocus="" onClick={() => answerHandoffPick(null)}>{t('teamTasks.picker.cancel')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-tk-pick-ok disabled={!chosen || !agentSel || !selectable.some((o) => o.id === agentSel)} onClick={() => confirm()}>{t('teamTasks.picker.ok')}</button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
