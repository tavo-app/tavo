import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { SettingGroup } from './SettingGroup'
import { SettingFold } from './SettingFold'
import { ManualTestProject } from './ManualTestProject'
import { Switch } from '../../ui/Switch'
import { HelpTip } from '../../ui/HelpTip'
import { isCommitEnter } from '../../ui/imeEnter'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { MoreIcon, PencilIcon, PlusIcon, ServerIcon, TrashIcon } from '../../ui/Icons'
import { AddMachine, CloudMachineWizard } from '../agentChat/CloudExecutionWizard'
import { CloudMachineSetup } from '../agentChat/CloudMachineSetup'
import { cliChipText, cliChipTone, detailsSummary, filesDraftFrom, machineErrorText, machineRowModel, parseIncludeFiles, pathErrorText, removeMachineFlow, saveMachinePatch, syncFilesDraft,
  type MachineInputPatch } from './cloudMachinesModel.ts'
import { CloudMachineAiSettings } from './CloudMachineAiSettings'
import type { CloudMachine, CloudMachineView } from '../../../../shared/cloudMachines.ts'
import './cloudMachinesSettings.css'

// 设置 ·「机器」页（机器库第一期，2026-12-16）：取代原来按项目一个节点的「云执行」页。页签 id 仍是 'cloud'
// （别处用 eas:open-settings {tab:'cloud'} 跳过来）。视觉对照 docs/design/2026-12-16-云执行机器库-演示.html 面板 ①。
// 一行一台机器：图标 + 名字 + 状态胶囊、副行（系统 · SSH 别名或 IP · 上次检查）、连不上时一句原因、「重新检查」与 ⋯（编辑 / 停用 / 删除）；
// 项目文件夹对应、同意开关、额外文件收在每台机器的「机器详情」展开区（默认收起，15d 第四节）。
// 第二期（Task 6）：行上加远程 CLI 小芯片（已登录 / 没登录 / 没装）与 runner 旧的一句提示（带「重新生成安装脚本」= 打开编辑向导，安装脚本那一步）；
// 机器详情里加「远程 AI 子任务」一段（CloudMachineAiSettings.tsx）。
// data-setting="cloud-execution" 原样保留在最外层，旧验收脚本靠它定位整页。
export function CloudMachinesSettings(): JSX.Element {
  const t = useT()
  const projects = useStore(s => s.projects)
  const activeId = useStore(s => s.activeProjectId)
  const [views, setViews] = useState<CloudMachineView[] | null>(null)
  const [wizard, setWizard] = useState<{ machine?: CloudMachine } | null>(null)
  const [note, setNote] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const seq = useRef(0)
  const refresh = useCallback((): void => {
    const n = ++seq.current
    void window.api.cloudMachines.list().then(v => { if (n === seq.current) { setViews(v); setNow(Date.now()) } })
      .catch(() => { if (n === seq.current) { setViews([]); setNote(machineErrorText('configuration', t)) } })
  }, [t])
  useEffect(() => {
    refresh()
    const off = window.api.cloudMachines.onChange(refresh)
    // 「N 分钟前检查」跟着走；一分钟一次，不碰主进程
    const tick = setInterval(() => setNow(Date.now()), 60_000)
    return () => { seq.current++; off(); clearInterval(tick) }
  }, [refresh])
  const active = projects.find(p => p.id === activeId) ?? projects[0]

  return <div className="cloud-machines" data-setting="cloud-execution" aria-label={t('cloud.machines.title')}>
    {wizard && <SettingGroup title={t(wizard.machine ? 'cloud.wizard.editTitle' : 'cloud.wizard.title')}>
      {/* 填 IP 添加的机器改名 / 换 IP / 重装走新向导；走 SSH 别名的照旧（高级） */}
      {!wizard.machine ? <AddMachine onClose={() => { setWizard(null); refresh() }} onAdded={refresh} />
        : wizard.machine.transport.direct ? <CloudMachineSetup key={wizard.machine.id} machine={wizard.machine} onClose={() => { setWizard(null); refresh() }} />
          : <CloudMachineWizard key={wizard.machine.id} machine={wizard.machine} onCancel={() => setWizard(null)} onDone={() => { setWizard(null); refresh() }} />}
    </SettingGroup>}

    <SettingGroup title={t('cloud.machines.list')} help={t('cloud.machines.hint')}
      extra={!wizard && <button type="button" className="ui-btn ui-btn--primary ui-btn--sm cloud-machines-add" data-cloud-add="" onClick={() => setWizard({})}><PlusIcon size={12} aria-hidden="true" />{t('cloud.machines.add')}</button>}>
      {views && !views.length && <div className="cset-row"><span className="cset-rowname cloud-machines-empty">{t('cloud.machines.empty')}</span></div>}
      {views?.map(v => <MachineRow key={v.id} view={v} now={now} projects={projects}
        onEdit={m => setWizard({ machine: m })} onNote={setNote} />)}
      {note && <p className="cloud-machines-note" role="status">{note}</p>}
    </SettingGroup>

    {active && <ManualTestProject key={active.id} id={active.id} />}
  </div>
}

function MachineRow({ view, now, projects, onEdit, onNote }: {
  view: CloudMachineView; now: number; projects: { id: string; name: string; path: string }[]
  onEdit: (m: CloudMachine) => void; onNote: (s: string) => void
}): JSX.Element {
  const t = useT()
  const requestConfirm = useStore(s => s.requestConfirm)
  const m = view.machine
  const row = machineRowModel(view, now, t)
  const [checking, setChecking] = useState(false)
  const [at, setAt] = useState<MenuPoint | null>(null)
  const trigger = useMenuTrigger(at !== null)
  const fail = (code: Parameters<typeof machineErrorText>[0]): void => onNote(machineErrorText(code, t))

  const recheck = async (): Promise<void> => {
    if (checking) return
    setChecking(true); onNote('')
    // 失败原因写进档案（probe.error），行上那句原因会跟着变；这里只报 IPC 本身的错
    try { const r = await window.api.cloudMachines.probe(view.id); if (!r.ok && r.error !== 'transport' && r.error !== 'unsupported') fail(r.error) }
    catch { fail('unknown') }
    finally { setChecking(false) }
  }
  const setDisabled = (on: boolean): void => {
    onNote('')
    void window.api.cloudMachines.setDisabled(view.id, on).then(r => { if (!r.ok) fail(r.error) }, () => fail('unknown'))
  }
  // 这台上还有远程 AI 子任务在跑时，流程里会再弹一张危险确认（放弃它们才删），见 removeMachineFlow
  const remove = (): void => removeMachineFlow({ id: view.id, name: m?.name ?? view.id }, {
    t, fail, confirm: requestConfirm,
    remove: (id, opts) => { onNote(''); return window.api.cloudMachines.remove(id, opts) },
  })
  const items: CanvasMenuItem[] = [
    ...(m ? [
      { label: t('cloud.machines.edit'), leadingIcon: <PencilIcon size={12} />, onClick: () => onEdit(m) },
      { label: t(m.disabled ? 'cloud.machines.enable' : 'cloud.machines.disable'), onClick: () => setDisabled(!m.disabled) },
      { label: '', sep: true, onClick: () => undefined },
    ] : []),
    { label: t('cloud.machines.delete'), danger: true, leadingIcon: <TrashIcon size={12} />, onClick: remove },
  ]
  const meta = m ? [m.probe?.os, m.transport.direct ? t('cloud.machines.ip', { ip: m.transport.alias }) : `${t('cloud.machines.alias')} ${m.transport.alias}`, row.lastCheckedText].filter(Boolean).join(' · ') : view.id

  return <div className="cloud-machine" data-cloud-machine={view.id} data-status={view.status}>
    <div className="cloud-machine-row">
      <span className="ui-tile" aria-hidden="true"><ServerIcon size={16} /></span>
      <div className="cloud-machine-main">
        <div className="cloud-machine-name"><span className="cloud-machine-title">{m?.name ?? view.id}</span>
          <span className={`ui-chip ui-chip--status${row.tone === 'neutral' ? '' : ` ui-chip--${row.tone}`}`} data-tone={row.tone}>{t(row.labelKey)}</span></div>
        <div className="cloud-machine-meta">{meta}</div>
        {row.reasonKey && <div className="cloud-machine-why">{t(row.reasonKey)}</div>}
        {row.clis.length > 0 && <div className="cloud-machine-clis" data-cloud-clis="">{row.clis.map(c => {
          const tone = cliChipTone(c)
          return <span key={c.id} className={`ui-chip ui-chip--status${tone === 'neutral' ? '' : ` ui-chip--${tone}`}`} data-cli={c.id} data-cli-state={c.state}>{cliChipText(c, t)}</span>
        })}</div>}
        {m && row.aiHintKey && <div className="cloud-machine-why cloud-machine-ai-hint" data-cloud-ai-outdated="">
          <span>{t(row.aiHintKey)}</span>
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-cloud-regenerate="" onClick={() => onEdit(m)}>{t(m.transport.direct ? 'cloud.machines.ai.reinstall' : 'cloud.machines.ai.regenerate')}</button>
        </div>}
      </div>
      <div className="cloud-machine-act">
        {m && <button type="button" className={`ui-btn ui-btn--sm ${view.status === 'offline' ? 'ui-btn--secondary' : 'ui-btn--ghost'}`} data-cloud-recheck=""
          disabled={checking || m.disabled} aria-busy={checking || undefined} onClick={() => { void recheck() }}>{t(checking ? 'cloud.machines.checking' : 'cloud.machines.recheck')}</button>}
        <button ref={trigger.ref} {...trigger.props} type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" data-cloud-more=""
          aria-label={t('cloud.machines.more')} data-tip={t('cloud.machines.more')}
          onClick={e => setAt(trigger.intent(e) === 'close' ? null : trigger.pointOf(e.currentTarget))}><MoreIcon size={14} /></button>
        {at && <Menu {...at} items={items} ariaLabel={t('cloud.machines.more')} returnFocusTo={trigger.ref} onClose={() => setAt(null)} portalAttrs={{ 'data-cloud-menu': view.id, 'data-over-dialog': '' }} />}
      </div>
    </div>
    {m && <SettingFold label={t('cloud.machines.details')} hook={`cloud-machine-${view.id}`}
      summary={detailsSummary(m, t)}>
      <MachineDetails machine={m} projects={projects} />
    </SettingFold>}
  </div>
}

function MachineDetails({ machine: m, projects }: { machine: CloudMachine; projects: { id: string; name: string; path: string }[] }): JSX.Element {
  const t = useT()
  const [editing, setEditing] = useState<{ root: string; path: string } | null>(null)
  const [pathError, setPathError] = useState<{ root: string; text: string } | null>(null)
  // 草稿跟着机器版本走：没动过就换成新值，动过且别处也改了文件清单 → 两边都不悄悄覆盖，下面出一句提示（syncFilesDraft）
  const [draft, setDraft] = useState(() => filesDraftFrom(m))
  useEffect(() => { setDraft(d => syncFilesDraft(d, m)) }, [m])
  const [filesError, setFilesError] = useState('')
  const [filesNote, setFilesNote] = useState('')
  const [busy, setBusy] = useState(false)
  const label = (root: string): string => projects.find(p => p.path === root)?.name ?? root.split('/').filter(Boolean).pop() ?? root
  const roots = Object.keys(m.projects).sort((a, b) => label(a).localeCompare(label(b)))

  const setPath = async (root: string, path: string | null): Promise<void> => {
    if (busy) return
    setBusy(true); setPathError(null)
    try {
      const r = await window.api.cloudMachines.setProject(m.id, root, path === null ? null : path.trim())
      if (r.ok) setEditing(null); else setPathError({ root, text: pathErrorText(r.error, t) })
    } catch { setPathError({ root, text: pathErrorText('unknown', t) }) }
    finally { setBusy(false) }
  }
  // 只改这一样，叠到保存那一刻读到的机器上（不拿渲染时的 m 整份回写，免得盖掉向导刚改的名字 / 别名、刚改的远程 AI 设置）
  const save = async (patch: MachineInputPatch): Promise<CloudMachine | null> => {
    setBusy(true)
    try {
      // 现读失败就不存（saveMachinePatch）：拿渲染时的 m 兜底会盖掉刚由 setAi 改的远程 AI 设置
      const r = await saveMachinePatch(m.id, patch, window.api.cloudMachines)
      if (!r.ok) { setFilesError(machineErrorText(r.error, t)); return null }
      return r.view.machine
    } catch { setFilesError(machineErrorText('unknown', t)); return null }
    finally { setBusy(false) }
  }
  const saveFiles = async (): Promise<void> => {
    setFilesNote(''); setFilesError('')
    const parsed = parseIncludeFiles(draft.text)
    if (parsed.bad.length) { setFilesError(t('cloud.machines.files.bad', { paths: parsed.bad.join(', ') })); return }
    const saved = await save({ includeFiles: parsed.files })
    if (saved) { setDraft(filesDraftFrom(saved)); setFilesNote(t('cloud.machines.saved')) }
  }

  return <div className="cloud-machine-detail">
    <div className="cloud-machine-sub-h">{t('cloud.machines.projects')}<HelpTip text={t('cloud.machines.projects.help')} label={t('cloud.machines.projects')} /></div>
    {!roots.length && <div className="cloud-machine-empty">{t('cloud.machines.projects.empty')}</div>}
    {roots.map(root => {
      const entry = m.projects[root]
      const isEditing = editing?.root === root
      return <div key={root} className="cloud-machine-proj" data-cloud-project-root={root}>
        <div className="cloud-machine-proj-row">
          <span className="cloud-machine-proj-name">{label(root)}</span>
          {isEditing
            ? <input className="ui-input cloud-machine-path-input" value={editing.path} autoFocus autoComplete="off" spellCheck={false} disabled={busy}
                aria-label={t('cloud.machines.path.label', { project: label(root) })} aria-invalid={pathError?.root === root || undefined}
                onChange={e => setEditing({ root, path: e.target.value })} onKeyDown={e => { if (isCommitEnter(e)) void setPath(root, editing.path); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null) } }} />
            : <code className="cloud-machine-proj-path">{entry.path}</code>}
          <span className="cloud-machine-proj-act">
            {isEditing ? <>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={busy || !editing.path.trim()} onClick={() => { void setPath(root, editing.path) }}>{t('cloud.machines.path.save')}</button>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} onClick={() => { setEditing(null); setPathError(null) }}>{t('cloud.machines.path.cancel')}</button>
            </> : <>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} onClick={() => { setPathError(null); setEditing({ root, path: entry.path }) }}>{t('cloud.machines.path.edit')}</button>
              <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" disabled={busy} onClick={() => { void setPath(root, null) }}>{t('cloud.machines.path.remove')}</button>
            </>}
          </span>
        </div>
        {pathError?.root === root && <p className="ui-input-msg ui-input-msg--error" role="alert">{pathError.text}</p>}
      </div>
    })}

    <label className="cset-row cloud-machine-consent">
      <Switch size="sm" checked={m.consent.isolatedCommands} disabled={busy} data-cloud-consent=""
        onChange={e => { setFilesError(''); void save({ consent: { isolatedCommands: e.currentTarget.checked } }) }} />
      <span className="cset-rowname">{t('cloud.machines.consent')}</span>
    </label>

    <CloudMachineAiSettings machine={m} />

    <div className="cloud-machine-sub-h">{t('cloud.machines.files')}<HelpTip text={t('cloud.machines.files.help')} label={t('cloud.machines.files')} /></div>
    <textarea className="ui-input cloud-machine-files" value={draft.text} rows={3} spellCheck={false} disabled={busy} aria-label={t('cloud.machines.files')}
      aria-invalid={!!filesError || undefined} onChange={e => { const text = e.target.value; setDraft(d => ({ ...d, text })); setFilesNote('') }} />
    {draft.conflict && <p className="ui-input-msg cloud-machine-conflict" role="status">{t('cloud.machines.files.conflict')}
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={busy} onClick={() => { setFilesError(''); setDraft(filesDraftFrom(m)) }}>{t('cloud.machines.files.reload')}</button></p>}
    {filesError && <p className="ui-input-msg ui-input-msg--error" role="alert">{filesError}</p>}
    <div className="cloud-machine-files-act">
      {filesNote && <span className="cloud-machine-saved" role="status">{filesNote}</span>}
      <button type="button" className="ui-btn ui-btn--sm" disabled={busy} onClick={() => { void saveFiles() }}>{t('cloud.machines.files.save')}</button>
    </div>
  </div>
}
