import { useEffect, useState, type RefObject } from 'react'
import { useT } from '../../i18n.ts'
import { ComposerPopover } from './ComposerPopover'
import { CloudMachineSetup } from './CloudMachineSetup'
import { DEFAULT_ACCOUNT, accountFromRunnerPath, defaultRunnerPath, defaultWorkRoot, resolveNextStep, wizardCanSave, wizardConsentPatch, type CloudWizardStep } from './cloudWizardSteps.ts'
import { latestMachine, machineErrorText, machineRowModel, mergeMachineInput } from '../workspace/cloudMachinesModel.ts'
import type { CloudMachine } from '../../../../shared/cloudMachines.ts'

/** 「高级」：用 SSH 别名添加 / 编辑一台机器的步骤内容（机器库第一期，2026-12-16）。默认那条「填 IP 就能用」在 CloudMachineSetup.tsx（2026-12-21）。不挂在任何项目上：项目在那台机器上的文件夹第一次跑时才建。
 *  真实调用 window.api.cloudMachines（provisionScript / save / probe）。这条路上安装脚本只生成给用户自己跑。
 *  设置 ·「机器」页把它直接摆在页面里；输入框「在哪跑」弹层的「添加机器…」经下面的 AddMachine 套进弹层。 */
export function CloudMachineWizard({ machine, onDone, onCancel }: {
  /** 给了就是编辑：从第一步开始、字段预填、跳过安装脚本 */
  machine?: CloudMachine
  onDone: () => void
  onCancel?: () => void
}): JSX.Element {
  const t = useT()
  const editing = !!machine
  const [history, setHistory] = useState<CloudWizardStep[]>(['name'])
  const step = history[history.length - 1]
  const [name, setName] = useState(machine?.name ?? '')
  const [alias, setAlias] = useState(machine?.transport.alias ?? '')
  const [account, setAccount] = useState(() => (machine ? accountFromRunnerPath(machine.runnerPath) : DEFAULT_ACCOUNT))
  const [runner, setRunner] = useState<string | null>(machine?.runnerPath ?? null)
  const [workRoot, setWorkRoot] = useState<string | null>(machine?.workRoot ?? null)
  const [consent, setConsent] = useState(machine?.consent.isolatedCommands ?? false)
  const [script, setScript] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedId, setSavedId] = useState<string | null>(machine?.id ?? null)
  const [check, setCheck] = useState<'running' | 'ok' | 'fail'>('running')
  // 没手改过的 runner 路径与工作根目录跟着账号走
  const runnerPath = runner ?? defaultRunnerPath(account)
  const root = workRoot ?? defaultWorkRoot(account)

  const go = (next: CloudWizardStep): void => { setError(''); setHistory(h => [...h, next]) }
  const next = (): void => go(resolveNextStep(step, { editing }))
  const back = (): void => { setError(''); setHistory(h => (h.length > 1 ? h.slice(0, -1) : h)) }

  useEffect(() => {
    if (step !== 'script') return
    let live = true
    setScript(null); setCopied(false); setError('')
    // Editing: the main process adds this machine's existing folders outside the work root to the grants (rerun never loses them).
    void window.api.cloudMachines.provisionScript({ account: account.trim() || DEFAULT_ACCOUNT, runnerPath: runnerPath.trim(), workRoot: root.trim(), ...(savedId ? { machineId: savedId } : {}) })
      .then(r => { if (live) { if (r.ok) setScript(r.script); else setError(machineErrorText(r.error, t)) } })
      .catch(() => { if (live) setError(machineErrorText('configuration', t)) })
    return () => { live = false }
  }, [step, account, runnerPath, root, savedId, t])

  const copyScript = (): void => { if (script) { void window.api.clipboard.writeText(script); setCopied(true); setTimeout(() => setCopied(false), 1200) } }

  const probe = async (id: string): Promise<void> => {
    setCheck('running'); setError('')
    try {
      const r = await window.api.cloudMachines.probe(id)
      if (r.ok && r.view.status === 'online') { setCheck('ok'); return }
      setCheck('fail')
      if (!r.ok) { setError(machineErrorText(r.error, t)); return }
      const reason = machineRowModel(r.view, Date.now(), t).reasonKey
      setError(reason ? t(reason) : t('cloud.machines.reason.unknown'))
    } catch { setCheck('fail'); setError(t('cloud.machines.reason.unknown')) }
  }
  const save = async (): Promise<void> => {
    if (busy || !wizardCanSave(editing, consent)) return
    setBusy(true); setError('')
    try {
      // Only the fields this wizard edits, merged onto the machine as it is NOW (not the snapshot from when the wizard
      // opened): includeFiles / aiSubtasks may have been changed in the details panel meanwhile.
      const current = savedId ? await latestMachine(savedId) : null
      // Couldn't re-read an existing machine: refuse rather than save with empty files / AI consent off.
      if (savedId && !current) { setError(machineErrorText('unknown', t)); return }
      const r = await window.api.cloudMachines.save(mergeMachineInput(current, {
        name: name.trim(), transport: { kind: 'ssh', alias: alias.trim() }, runnerPath: runnerPath.trim(), workRoot: root.trim(),
        consent: wizardConsentPatch(editing, consent),
      }), savedId ?? undefined)
      if (!r.ok) { setError(machineErrorText(r.error, t)); return }
      setSavedId(r.view.id)
      go('check')
      void probe(r.view.id)
    } catch { setError(machineErrorText('configuration', t)) }
    finally { setBusy(false) }
  }

  const backBtn = history.length > 1
    ? <button type="button" className="cset-btn ui-btn" disabled={busy} onClick={back}>{t('cloud.wizard.back')}</button>
    : onCancel ? <button type="button" className="cset-btn ui-btn" onClick={onCancel}>{t('cloud.wizard.cancel')}</button> : <span />
  const field = (label: string, value: string, set: (v: string) => void, autoFocus = false): JSX.Element =>
    <label className="ac-cloud-wizard-field">{label}<input className="cset-input ui-input" value={value} autoFocus={autoFocus} autoComplete="off" spellCheck={false} onChange={e => set(e.target.value)} /></label>

  return <div className="ac-cloud-wizard" data-cloud-wizard={editing ? 'edit' : 'add'}>
    {history.length > 1 && <div className="ac-cloud-wizard-dots" aria-hidden="true">
      {history.map((_, i) => <i key={i} className={i < history.length - 1 ? 'done' : 'cur'} />)}
    </div>}

    {step === 'name' && <div className="ac-cloud-wizard-step">
      <p className="lede">{t('cloud.wizard.name.lede')}</p>
      {field(t('cloud.wizard.name.label'), name, setName, true)}
      {field(t('cloud.wizard.alias.label'), alias, v => { if (!name || name === alias) setName(v); setAlias(v) })}
      <p className="sub">{t('cloud.wizard.alias.sub')}</p>
      <div className="actions">{backBtn}
        <button type="button" className="cset-btn ui-btn ui-btn--primary" disabled={!name.trim() || !alias.trim()} onClick={next}>{t('cloud.wizard.next')}</button></div>
    </div>}

    {step === 'server' && <div className="ac-cloud-wizard-step">
      <p className="lede">{t('cloud.wizard.server.lede')}</p>
      <p className="sub">{t('cloud.wizard.server.sub')}</p>
      {field(t('cloud.wizard.account'), account, setAccount)}
      {field(t('cloud.wizard.runner'), runnerPath, setRunner)}
      {field(t('cloud.wizard.workRoot'), root, setWorkRoot)}
      <div className="actions">{backBtn}
        <button type="button" className="cset-btn ui-btn ui-btn--primary" disabled={!runnerPath.trim() || !root.trim()} onClick={next}>{t('cloud.wizard.next')}</button></div>
    </div>}

    {step === 'script' && <div className="ac-cloud-wizard-step">
      <p className="lede">{t('cloud.wizard.script.lede')}</p>
      <p className="sub">{t('cloud.wizard.script.sub')}</p>
      <textarea className="cset-input ui-input ac-cloud-wizard-script" value={script ?? t('cloud.wizard.generating')} readOnly rows={8} spellCheck={false} />
      {error && <p className="ac-cloud-wizard-error" role="alert">{error}</p>}
      <div className="actions">{backBtn}
        <button type="button" className="cset-btn ui-btn" disabled={!script} onClick={copyScript}>{t(copied ? 'cloud.wizard.copied' : 'cloud.wizard.copy')}</button>
        {editing && <button type="button" className="cset-btn ui-btn" onClick={next}>{t('cloud.wizard.script.skip')}</button>}
        <button type="button" className="cset-btn ui-btn ui-btn--primary" disabled={!script} onClick={next}>{t('cloud.wizard.script.done')}</button></div>
    </div>}

    {step === 'save' && <div className="ac-cloud-wizard-step">
      <p className="lede">{t('cloud.wizard.save.lede')}</p>
      {/* 同意是确认勾不是开关（15d 第二节）。新机器勾了「保存」才可点、存 isolatedCommands:true；编辑时照勾选框的状态存（预填机器原值），
          只开了远程 AI 的机器重跑安装脚本不会被悄悄打开跑命令（wizardConsentPatch）。aiSubtasks 不经这里 */}
      <label className="ac-cloud-wizard-consent"><input type="checkbox" className="ui-check" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} /><span>{t('cloud.wizard.save.consent')}</span></label>
      {error && <p className="ac-cloud-wizard-error" role="alert">{error}</p>}
      <div className="actions">{backBtn}
        <button type="button" className="cset-btn ui-btn ui-btn--primary" disabled={busy || !wizardCanSave(editing, consent)} onClick={() => { void save() }}>{t('cloud.wizard.save.action')}</button></div>
    </div>}

    {step === 'check' && <div className="ac-cloud-wizard-step">
      {check === 'running' && <p className="lede" role="status">{t('cloud.wizard.check.lede')}</p>}
      {check === 'fail' && <>
        <p className="lede">{t('cloud.wizard.check.fail')}</p>
        {error && <p className="ac-cloud-wizard-error" role="alert">{error}</p>}
      </>}
      {check === 'ok' && <div className="ac-cloud-wizard-done" role="status"><span className="dot" aria-hidden="true" /><span>{t('cloud.wizard.done.lede')} · {t('cloud.wizard.done.sub')}</span></div>}
      <div className="actions">
        {check === 'fail' ? <button type="button" className="cset-btn ui-btn" onClick={onDone}>{t('cloud.wizard.finish')}</button> : <span />}
        {check === 'fail' && savedId && <button type="button" className="cset-btn ui-btn ui-btn--primary" onClick={() => { void probe(savedId) }}>{t('cloud.wizard.retry')}</button>}
        {check === 'ok' && <button type="button" className="cset-btn ui-btn ui-btn--primary" onClick={onDone}>{t('cloud.wizard.finish')}</button>}
      </div>
    </div>}
  </div>
}

/** 添加机器的全部内容：默认填 IP（CloudMachineSetup），点「高级」换成上面那套 SSH 别名 + 自己跑脚本。弹层与设置页共用。 */
export function AddMachine({ onUse, onClose, onAdded, cli }: { onUse?: (id: string) => void; onClose: () => void; onAdded: () => void; cli?: string }): JSX.Element {
  const [advanced, setAdvanced] = useState(false)
  return advanced ? <CloudMachineWizard onCancel={() => setAdvanced(false)} onDone={() => { onAdded(); onClose() }} />
    : <CloudMachineSetup onUse={onUse} onClose={onClose} onAdvanced={() => setAdvanced(true)} cli={cli} />
}

/** 弹层宽度（px）：放得下「用户名 + 密码」并排和那一行要贴的命令 */
const SETUP_WIDTH = 460
/** 封顶高度：登录与教程两屏要整屏摆得下，主按钮不能藏在下沿外面 */
const SETUP_HEIGHT = 560

/** 输入框「在哪跑」弹层里「添加机器…」打开的弹层版（RunWherePicker）：外壳复用 ComposerPopover（锚定、翻转、Esc / 点外关闭）。
 *  关掉不等于取消：安装在主进程里接着跑，再打开接着看。 */
export function CloudExecutionWizard({ open, anchor, onClose, onAdded, onUse, cli }: {
  open: boolean
  anchor: RefObject<HTMLButtonElement>
  onClose: () => void
  onAdded: () => void
  onUse: (id: string) => void
  cli?: string
}): JSX.Element {
  const t = useT()
  return <ComposerPopover open={open} anchor={anchor} onClose={onClose} title={t('cloud.wizard.title')} minWidth={SETUP_WIDTH} maxHeight={SETUP_HEIGHT} anchored>
    <AddMachine onUse={onUse} onClose={onClose} onAdded={onAdded} cli={cli} />
  </ComposerPopover>
}
