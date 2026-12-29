import { useEffect, useState } from 'react'
import { useT } from '../../i18n.ts'
import { Switch } from '../../ui/Switch'
import { Segmented } from '../../ui/Segmented'
import { HelpTip } from '../../ui/HelpTip'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { isCommitEnter } from '../../ui/imeEnter'
import { clampTaskMinutes, machineErrorText } from './cloudMachinesModel.ts'
import type { AiSettingsPatch, CloudMachine } from '../../../../shared/cloudMachines.ts'
import type { AiPermission } from '../../../../shared/cloudTasks.ts'

// 设置 ·「机器」页 › 机器详情里的「远程 AI 子任务」一段（云执行机器库第二期 Task 6）。
// 父 = 「允许远程 AI 子任务」拨杆（每台机器单独同意，默认关；首次派活时卡片上同意也会把它打开）；
// 开着才出现两项子设置（15d 第五节：子项 1–2 个 → MotionDisclosure，父关即消失）：权限两档（ui/Segmented，默认「只在工作树里」，
// 选「放开」才常驻一句风险）、单个子任务时长（5–240 分钟，离开输入框 / 回车才存，存夹过的值）。
// 全走 window.api.cloudMachines.setAi：不加 revision，改这几样不作废冻结了这台机器的隔离命令轮。
export function CloudMachineAiSettings({ machine: m }: { machine: CloudMachine }): JSX.Element {
  const t = useT()
  const [on, setOn] = useState(m.consent.aiSubtasks)
  const [permission, setPermission] = useState<AiPermission>(m.aiPermission)
  const [minutes, setMinutes] = useState(String(m.aiTaskMinutes))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // 别处改了（卡片上同意、另一个窗口）：跟着机器走
  useEffect(() => { setOn(m.consent.aiSubtasks); setPermission(m.aiPermission); setMinutes(String(m.aiTaskMinutes)) }, [m.consent.aiSubtasks, m.aiPermission, m.aiTaskMinutes])

  const save = async (patch: AiSettingsPatch, undo: () => void): Promise<void> => {
    setBusy(true); setError('')
    try {
      const r = await window.api.cloudMachines.setAi(m.id, patch)
      if (!r.ok) { undo(); setError(machineErrorText(r.error, t)) }
    } catch { undo(); setError(machineErrorText('unknown', t)) }
    finally { setBusy(false) }
  }
  const commitMinutes = (): void => {
    const v = clampTaskMinutes(minutes)
    const prev = m.aiTaskMinutes
    if (v === null) { setMinutes(String(prev)); return }
    setMinutes(String(v))
    if (v !== prev) void save({ aiTaskMinutes: v }, () => setMinutes(String(prev)))
  }
  const pick = (v: AiPermission): void => {
    if (v === permission) return
    const prev = permission
    setPermission(v)
    void save({ aiPermission: v }, () => setPermission(prev))
  }
  const minutesId = `cloud-ai-minutes-${m.id}`

  return <div className="cloud-machine-ai" data-cloud-ai="">
    <div className="cloud-machine-sub-h">{t('cloud.machines.ai')}<HelpTip text={t('cloud.machines.ai.help')} label={t('cloud.machines.ai')} /></div>
    <label className="cset-row cloud-machine-consent">
      <Switch size="sm" checked={on} disabled={busy} data-cloud-ai-consent=""
        onChange={e => { const next = e.currentTarget.checked; setOn(next); void save({ aiSubtasks: next }, () => setOn(!next)) }} />
      <span className="cset-rowname">{t('cloud.machines.ai.consent')}</span>
    </label>
    <MotionDisclosure open={on} id={`cloud-ai-${m.id}`}>
      <div className="cloud-machine-ai-sub">
        <div className="cset-row" data-cloud-ai-permission="">
          <span className="cset-rowname">{t('cloud.machines.ai.permission')}<HelpTip text={t('cloud.machines.ai.permission.help')} label={t('cloud.machines.ai.permission')} /></span>
          <Segmented selectionMotion label={t('cloud.machines.ai.permission')} value={permission} disabled={busy} onPick={pick} options={[
            { value: 'worktree', label: t('cloud.machines.ai.permission.worktree') },
            { value: 'open', label: t('cloud.machines.ai.permission.open'), icon: <SemanticIcon kind="warning" size={12} /> },
          ]} />
        </div>
        {permission === 'open' && <p className="cset-warning"><SemanticIcon kind="warning" size={12} />{t('cloud.machines.ai.openRisk')}</p>}
        <div className="cset-row">
          <label className="cset-rowname" htmlFor={minutesId}>{t('cloud.machines.ai.minutes')}<HelpTip text={t('cloud.machines.ai.minutes.help')} label={t('cloud.machines.ai.minutes')} /></label>
          <span className="cloud-machine-minutes">
            <input id={minutesId} className="ui-input cloud-machine-minutes-input" type="number" inputMode="numeric" min={5} max={240} step={1} value={minutes}
              disabled={busy} data-cloud-ai-minutes="" onChange={e => setMinutes(e.target.value)} onBlur={commitMinutes}
              onKeyDown={e => { if (isCommitEnter(e)) e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setMinutes(String(m.aiTaskMinutes)) } }} />
            <span className="cloud-machine-minutes-unit">{t('cloud.machines.ai.minutesUnit')}</span>
          </span>
        </div>
      </div>
    </MotionDisclosure>
    {error && <p className="ui-input-msg ui-input-msg--error" role="alert">{error}</p>}
  </div>
}
