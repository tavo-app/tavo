// 自建编排模板（协作面板 P3 T36）：两种用法共用一个小框。
//   · save：把当前这批存成模板（岗位、任务、先后；任务里的目标原文换成 {goal}）
//   · start：选模板（内置三个 + 自建的）、填目标 → 以发起这批的那段对话的身份派（userTeamSpawn，照弹批次确认卡）
// 自建模板只在界面里用；AI 用的仍是内置三个（team_spawn 的参数说明是静态的，见 TEMPLATE_HINT）。
// 选模板的那一块是 TemplatePicker（选项瓷片第 3 期 a：预览形态瓷片 / 多于 6 个退回行式单选），不再是下拉。

import { useEffect, useId, useState } from 'react'
import { expandTemplateObj, TEAM_TEMPLATES, templateFromBatch, type TeamTemplate } from '../../../../shared/teamTemplates'
import type { RosterBatch } from '../../../../shared/teamRoster'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { userTeamSpawn } from '../../mcpHandler'
import { TemplatePicker } from './TemplatePicker'
import { ModalShell } from '../../ui/ModalShell'

export function TeamTemplateDialog({ mode, cwd, leadId, batch, onClose }: {
  mode: 'save' | 'start'
  cwd: string
  /** start：以这段对话的身份派（发起这批的编排者） */
  leadId?: string
  /** save：从花名册里的这一批存 */
  batch?: RosterBatch
  onClose: () => void
}): JSX.Element {
  const tr = useT()
  const [mine, setMine] = useState<TeamTemplate[]>([])
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [pick, setPick] = useState(TEAM_TEMPLATES[0].id)
  const [note, setNote] = useState('')
  useEffect(() => { void window.api.agentChat.teamTemplates().then(setMine).catch(() => setMine([])) }, [])
  const all: TeamTemplate[] = [...TEAM_TEMPLATES, ...mine]
  const pickLabelId = useId()

  const save = async (): Promise<void> => {
    if (!batch || !name.trim()) return
    // 只存这一批本身的人：交活触发 / 依赖 / 用户追加的都在各自的批次（via）里，不在这里 ——
    // 交活触发的人靠角色卡 handoffTo 自己会来，写进模板就会派两份（03a「依赖只写一处」）
    const t = templateFromBatch(`u-${Date.now().toString(36)}`, name.trim(), batch.goal, batch.agents)
    const next = [...mine, t]
    const r = await window.api.agentChat.teamTemplatesSave(next)
    // 主进程会丢掉不合格的模板（角色名、先后成环…）：比对一下条数，别装作存上了
    if (!r.ok || !r.templates.some((x) => x.id === t.id)) { setNote(tr('teamUi.tpl.saveFailed')); return }
    onClose()
  }
  const start = (): void => {
    const t = all.find((x) => x.id === pick)
    if (!t || !goal.trim() || !leadId) return
    onClose()
    // 内置模板按 id 派（同 AI 那条路）；自建的在这里展开成 agents
    const args = t.name ? { goal: goal.trim(), agents: expandTemplateObj(t, goal.trim(), undefined).agents } : { goal: goal.trim(), template: t.id }
    void userTeamSpawn(args, { agentSessionId: leadId, project: cwd }).catch((e: unknown) =>
      useStore.getState().requestConfirm({ message: tr('teamUi.add.failed', { why: String((e as Error).message ?? e) }), confirmLabel: tr('teamUi.add.ok'), onConfirm: () => {} }))
  }

  return (
    <ModalShell onClose={onClose} initialFocus={mode === 'save' ? 'input' : 'textarea'} mask={{ className: 'tm-add-mask', 'data-testid': 'tm-tpl', 'data-rp-portal': '' }} box={{ className: `tm-add${mode === 'start' ? ' tm-add--tpl' : ''}`, 'aria-label': tr(mode === 'save' ? 'teamUi.tpl.saveTitle' : 'teamUi.tpl.startTitle') }}>
        <div className="tm-add-h">{tr(mode === 'save' ? 'teamUi.tpl.saveTitle' : 'teamUi.tpl.startTitle')}</div>
        {mode === 'save' ? (
          <label className="tm-field">
            <span>{tr('teamUi.tpl.name')}</span>
            <input className="ui-input" data-testid="tm-tpl-name" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        ) : (
          <>
            {/* 不能用 <label> 包着瓷片：点标签会转发给里面第一个按钮，等于点了第一张。组名由 aria-labelledby 指到这行文字 */}
            <div className="tm-field">
              <span id={pickLabelId}>{tr('teamUi.tpl.which')}</span>
              <TemplatePicker templates={all} value={pick} onChange={setPick} labelId={pickLabelId} />
            </div>
            <label className="tm-field">
              <span>{tr('teamUi.tpl.goal')}</span>
              <textarea className="ui-input" data-testid="tm-tpl-goal" rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} />
            </label>
          </>
        )}
        {note && <span className="tm-hint" role="status">{note}</span>}
        <div className="tm-row">
          <button className="ui-btn ui-btn--sm ui-btn--ghost" onClick={onClose}>{tr('teamUi.add.cancel')}</button>
          {mode === 'save'
            ? <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-tpl-save" disabled={!name.trim()} onClick={() => void save()}>{tr('teamUi.tpl.save')}</button>
            : <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-tpl-go" disabled={!goal.trim() || !leadId} data-tip={tr('teamUi.add.hint')} onClick={start}>{tr('teamUi.add.go')}</button>}
        </div>
    </ModalShell>
  )
}
