import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { SETUP_STEPS, isLanIp, type SetupView } from '../../../../shared/cloudMachineSetup.ts'
import type { CloudMachine } from '../../../../shared/cloudMachines.ts'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { HelpTip } from '../../ui/HelpTip'
import { Segmented } from '../../ui/Segmented'
import { DUR_MED_MS } from '../../ui/motion/durations.ts'
import { machineErrorText, mergeMachineInput, latestMachine } from '../workspace/cloudMachinesModel.ts'
import { CONSOLES, MAC_FIX, checkAddress, downKey, isMine, loginMode, machineAddress, type AddressCheck, type Provider } from './machineSetupModel.ts'
import { useMachineSetup } from './useMachineSetup.ts'
import './cloudMachineSetup.css'

/** 添加机器：填 IP 就能用（2026-12-21，demo 与决定见 docs/plans/2026-12-21-添加机器-填IP就能用.md）。
 *  输入框「在哪跑」弹层与设置 ·「机器」页共用。状态全在主进程（machineSetup.ts），这里只照着画：关掉再打开接着看。
 *  每屏只留一件要做的事、最多一句话；解释进「?」，清单 / 指纹 / 报错原文进折叠（03b「向导每屏只说一句」）。
 *  密码只在下面这个输入框的 state 里，点「同意并安装」交给主进程的同时就清空。 */
export function CloudMachineSetup({ machine, onUse, onClose, onAdvanced, cli }: {
  /** 设置页「编辑」一台填 IP 添加的机器：先给改名 / 换 IP / 重新安装 */
  machine?: CloudMachine
  /** 有对话在场才给：「这个对话就用它」 */
  onUse?: (id: string) => void
  onClose: () => void
  onAdvanced?: () => void
  /** 当前对话用的 CLI：让 AI 看报错时先用它 */
  cli?: string
}): JSX.Element {
  const t = useT()
  const { view, loaded, act } = useMachineSetup()
  const [page, setPage] = useState<'ip' | 'guide' | 'edit'>(machine ? 'edit' : 'ip')
  const [draft, setDraft] = useState(machine ? machineAddress(machine) : '')
  const [check, setCheck] = useState<AddressCheck>('ok')
  const root = useRef<HTMLDivElement>(null)
  // 有人正看着：装好 / 失败时不用再弹系统通知
  useEffect(() => { act({ type: 'attend', on: true }); return () => { void window.api.cloudMachines.setupAct({ type: 'attend', on: false }).catch(() => {}) } }, [act])
  // 编辑某台机器时，别处正在装 / 装完没关的那台不抢这一屏，也不许把它的 IP 填进来（一点「连接」就把这台改成那台了）
  const mine = isMine(view, machine?.id)
  // 已经连过就以主进程记着的那个为准；回到填 IP 时把它填回去（toIp）
  const address = (mine && view.address) || draft
  const stage = !mine || view.stage === 'idle' ? page : view.stage
  const busyElsewhere = !mine && view.stage === 'installing'
  const toIp = (): void => { setDraft(address); act({ type: 'reset' }); setCheck('ok'); setPage('ip') }
  const connect = (trust = false): void => act({ type: 'connect', address, ...(machine ? { machineId: machine.id } : {}), ...(trust ? { trust } : {}) })
  const submitIp = (): void => {
    const c = checkAddress(address)
    if (c === 'bad' || (c === 'private' && check !== 'private')) { setCheck(c); return }
    setCheck('ok'); connect()
  }
  useHeightMotion(root, `${stage}:${check}:${view.advice?.state ?? ''}:${view.loginError ?? ''}:${view.pasteSlow ?? ''}`)
  useStepFocus(root, stage, loaded)

  const ip = view.host
  return <div ref={root} className="cm-setup" data-machine-setup={stage}>
    {stage === 'edit' && machine && <EditStep machine={machine} onReinstall={() => setPage('ip')} onClose={onClose} />}
    {stage === 'ip' && <Step onSubmit={submitIp}>
      <Head lede={t('cloud.setup.ip.lede')} />
      <div>
        <input className="ui-input ui-input--lg cm-setup-ip" data-first="" aria-label={t('cloud.setup.ip.lede')} inputMode="decimal" autoComplete="off" spellCheck={false} placeholder={t('cloud.setup.ip.placeholder')}
          value={address} aria-invalid={check === 'bad' || undefined} onChange={e => { setDraft(e.target.value); setCheck('ok') }} />
        {check !== 'ok' && <p className={`ui-input-msg${check === 'bad' ? ' ui-input-msg--error' : ''}`} role="alert">{t(check === 'bad' ? 'cloud.setup.ip.bad' : 'cloud.setup.ip.private')}</p>}
        {busyElsewhere && <p className="ui-input-msg" role="status">{t('cloud.setup.ip.busy')}</p>}
      </div>
      <Actions left={<><Link onClick={() => setPage('guide')}>{t('cloud.setup.ip.where')}</Link>
        {onAdvanced && <Link onClick={onAdvanced} data-setup-advanced="" data-tip={t('cloud.setup.ip.advancedHint')}>{t('cloud.setup.ip.advanced')}</Link>}</>}>
        {machine && <button type="button" className="ui-btn" onClick={() => setPage('edit')}>{t('cloud.setup.back')}</button>}
        <button type="submit" className="ui-btn ui-btn--primary" disabled={!address.trim() || busyElsewhere}>{t(check === 'private' ? 'cloud.setup.ip.anyway' : 'cloud.setup.ip.connect')}</button>
      </Actions>
    </Step>}
    {stage === 'guide' && <GuideStep onBack={() => setPage('ip')} />}
    {stage === 'connecting' && <Step>
      <Busy text={t('cloud.setup.connecting', { ip })} />
      <Actions left={<button type="button" className="ui-btn" onClick={toIp}>{t('cloud.setup.back')}</button>} />
    </Step>}
    {stage === 'login' && <LoginStep key={`${ip}:${view.needs}:${view.user}`} view={view} act={act} onBack={toIp} />}
    {stage === 'paste' && <Step>
      <Head lede={t('cloud.setup.paste.lede')} help={t('cloud.setup.paste.why')} sub={t('cloud.setup.paste.path')} />
      {view.line && <Code text={view.line} copy />}
      <Busy small text={t('cloud.setup.paste.waiting')} />
      {view.pasteSlow && <p className="cm-setup-hint" role="status">{t('cloud.setup.paste.slow')}</p>}
      <Actions left={<button type="button" className="ui-btn" onClick={() => act({ type: 'use-password' })}>{t(view.passwordAllowed ? 'cloud.setup.paste.usePassword' : 'cloud.setup.back')}</button>} />
    </Step>}
    {stage === 'installing' && <Step>
      <Progress view={view} />
      <Actions><button type="button" className="ui-btn" onClick={onClose}>{t('cloud.setup.install.background')}</button></Actions>
    </Step>}
    {stage === 'done' && <DoneStep view={view} onUse={onUse} onClose={() => { act({ type: 'reset' }); onClose() }} />}
    {stage === 'down' && <Step>
      <Head lede={t('cloud.setup.down.lede', { ip })} sub={t(downKey(view), { port: view.port })} />
      {isLanIp(view.host) && view.downReason === 'refused' && <Fold label={t('cloud.setup.down.lan.how')}><p>{t('cloud.setup.guide.mac.path')}</p></Fold>}
      {isLanIp(view.host) && view.downReason === 'unreachable' && <Fold label={t('cloud.setup.down.lan.allow')}><p>{t('cloud.setup.down.lan.allowPath')}</p></Fold>}
      {view.downReason !== 'local' && view.downReason !== 'platform' && !isLanIp(view.host) &&
        <Fold label={t('cloud.setup.down.how')}>
          <Steps items={[t('cloud.setup.down.1'), t('cloud.setup.down.2'), t('cloud.setup.down.3', { port: view.port })]} />
          <p>{t('cloud.setup.down.howText', { port: view.port })}</p></Fold>}
      <Actions left={<button type="button" className="ui-btn" onClick={toIp}>{t('cloud.setup.editIp')}</button>}>
        {view.downReason !== 'platform' && <button type="button" className="ui-btn ui-btn--primary" data-first="" onClick={() => act({ type: 'retry' })}>{t('cloud.setup.retry')}</button>}
      </Actions>
    </Step>}
    {stage === 'changed' && <Step>
      <Head lede={t('cloud.setup.changed.lede')} sub={t('cloud.setup.changed.sub')} />
      {view.fingerprint && <Fold label={t('cloud.setup.login.fingerprint')}><p><code>{view.fingerprint}</code></p></Fold>}
      <Actions left={<button type="button" className="ui-btn" onClick={toIp}>{t('cloud.setup.editIp')}</button>}>
        <button type="button" className="ui-btn" onClick={() => connect(true)}>{t('cloud.setup.changed.trust')}</button>
      </Actions>
    </Step>}
    {stage === 'unsupported' && <Step>
      <Head lede={t('cloud.setup.os.lede', { os: view.os ?? 'Linux' })} sub={t(view.mac ? 'cloud.setup.os.macSub' : 'cloud.setup.os.sub')} />
      <Actions><button type="button" className="ui-btn ui-btn--primary" data-first="" onClick={toIp}>{t('cloud.setup.os.other')}</button></Actions>
    </Step>}
    {stage === 'failed' && <FailedStep view={view} onRetry={() => act({ type: 'retry' })} onAsk={() => act({ type: 'ask', ...(cli ? { cli } : {}) })}
      onApprove={id => act({ type: 'approve', id })} onDecline={() => act({ type: 'decline' })} onBack={toIp} />}
  </div>
}

function LoginStep({ view, act, onBack }: { view: SetupView; act: ReturnType<typeof useMachineSetup>['act']; onBack: () => void }): JSX.Element {
  const t = useT()
  const [user, setUser] = useState(view.user) // 服务器说了该用哪个用户名时，key 会变，这里重新取
  const [password, setPassword] = useState('')
  const [other, setOther] = useState(false)
  const userId = useId(), pwId = useId()
  const mode = loginMode(view)
  const submit = (): void => {
    if (mode === 'ready') { act({ type: 'install' }); return }
    if (!password) return
    act({ type: 'login', user, password })
    setPassword('') // 交出去就不留
  }
  const mac = !!view.mac
  const head = mode === 'ready' && view.recheck ? <Head lede={t(mac ? 'cloud.setup.login.recheckMac' : 'cloud.setup.login.recheckLinux')} help={t('cloud.setup.login.recheckHelp')} />
    : mode === 'ready' ? <Head lede={t('cloud.setup.login.keyLede')} help={t(view.keyPasted ? 'cloud.setup.login.pastedHelp' : 'cloud.setup.login.keyHelp')} />
    : mode === 'sudo' ? <Head lede={t('cloud.setup.login.sudoLede')} help={t('cloud.setup.login.sudoHelp', { user: view.user })} />
      : mode === 'paste-only' ? <Head lede={t(mac ? 'cloud.setup.login.macPasteLede' : 'cloud.setup.login.pasteLede')} sub={mac ? t('cloud.setup.login.macPasteSub') : undefined} />
        : <Head lede={t(mac ? 'cloud.setup.login.macLede' : 'cloud.setup.login.lede')} />
  const why = view.loginError
  const error = why && <p className="ui-input-msg ui-input-msg--error" role="alert">
    {t(mac && why === 'password' ? 'cloud.setup.error.macPassword' : mac && why === 'blocked' ? 'cloud.setup.error.macBlocked' : `cloud.setup.error.${why}`)}</p>
  if (mode === 'paste-only') return <Step>
    {head}{error}
    <Actions left={<button type="button" className="ui-btn" onClick={onBack}>{t('cloud.setup.back')}</button>}>
      {!mac && <button type="button" className="ui-btn ui-btn--primary" data-first="" onClick={() => act({ type: 'paste' })}>{t('cloud.setup.login.pasteGo')}</button>}</Actions>
  </Step>
  // 用户名平时收着；没登录上时多半就是它不对，自己打开。Mac 没有「一般是 root」这回事，一直摆着
  const askUser = mode === 'password' && (mac || other || view.loginError === 'password' || view.loginError === 'input')
  const pwLabel = mac && mode === 'password' ? t('cloud.setup.login.macPassword') : t('cloud.setup.login.sudoPassword', { user: (mode === 'password' && user.trim()) || view.user })
  return <Step onSubmit={submit}>
    {head}
    {mode !== 'ready' && <div className="cm-setup-login">
      <div className={askUser ? 'cm-setup-two' : undefined}>
        {askUser && <div className="cm-setup-field"><div className="cm-setup-label"><label htmlFor={userId}>{t('cloud.setup.login.user')}</label><HelpTip label={t('cloud.setup.login.user')} text={t(mac ? 'cloud.setup.login.macUserHelp' : 'cloud.setup.login.userHelp')} /></div>
          <input id={userId} className="ui-input ui-input--lg" value={user} autoComplete="off" spellCheck={false} onChange={e => setUser(e.target.value)} /></div>}
        <div className="cm-setup-field"><div className="cm-setup-label"><label htmlFor={pwId}>{pwLabel}</label><HelpTip label={pwLabel} text={t(mac ? 'cloud.setup.login.macPasswordHelp' : 'cloud.setup.login.passwordHelp')} />
          {mode === 'password' && !askUser && <Link onClick={() => setOther(true)} data-setup-user="">{t('cloud.setup.login.otherUser')}</Link>}</div>
          <input id={pwId} className="ui-input ui-input--lg" type="password" data-first="" autoComplete="off" placeholder={t('cloud.setup.login.once')} value={password}
            aria-invalid={!!view.loginError && !password || undefined} onChange={e => setPassword(e.target.value)} /></div>
      </div>
      {error}
    </div>}
    {/* 同意什么必须看得见：三件事就写在折叠的这一行上，细节与指纹展开看 */}
    <Fold label={t('cloud.setup.will.summary')}>
      <ul><li>{t(mac ? 'cloud.setup.will.macAccount' : 'cloud.setup.will.account')}</li><li>{t(mac ? 'cloud.setup.will.macPackages' : 'cloud.setup.will.packages')}</li><li>{t('cloud.setup.will.sandbox')}</li></ul>
      <p>{t(mac ? 'cloud.setup.will.macNote' : 'cloud.setup.will.note')}</p>
      {view.fingerprint && <p>{t('cloud.setup.login.fingerprint')} <code>{view.fingerprint}</code>{!view.knownHost && !mac && <><br />{t('cloud.setup.login.fingerprintHint')}</>}</p>}
    </Fold>
    <Actions left={mode === 'password' && !mac ? <Link onClick={() => act({ type: 'paste' })}>{t('cloud.setup.login.noPassword')}</Link>
      : <button type="button" className="ui-btn" onClick={onBack}>{t('cloud.setup.back')}</button>}>
      <button type="submit" className="ui-btn ui-btn--primary" data-first={mode === 'ready' ? '' : undefined} disabled={mode !== 'ready' && (!password || !user.trim())}>{t('cloud.setup.login.agree')}</button>
    </Actions>
  </Step>
}

function FailedStep({ view, onRetry, onAsk, onApprove, onDecline, onBack }: {
  view: SetupView; onRetry: () => void; onAsk: () => void; onApprove: (id: string) => void; onDecline: () => void; onBack: () => void
}): JSX.Element {
  const t = useT()
  const a = view.advice
  const canAsk = !!view.log && (!a || a.state === 'error' || a.state === 'declined')
  return <Step>
    <Head lede={t('cloud.setup.fail.lede', { step: t(`cloud.setup.step.${view.step}`) })} sub={view.failReason && view.failReason !== 'script' ? t(`cloud.setup.fail.${view.failReason}`) : undefined} />
    {(view.failReason === 'tools' || view.failReason === 'license') && <Code text={MAC_FIX[view.failReason]} copy />}
    {a && a.state !== 'declined' && <div className="cm-setup-box" role="status">
      {a.state === 'running' && <Busy small text={t('cloud.setup.ai.running')} />}
      {a.state === 'error' && <p>{t(`cloud.setup.ai.error.${a.code}`)}</p>}
      {a.state === 'ready' && <><p>{a.explain}</p>{a.command && <><b>{t('cloud.setup.ai.command')}</b><Code text={a.command} /></>}</>}
    </div>}
    {view.log && <Fold label={t('cloud.setup.fail.log')} tail>
      <Code text={view.log} />
      {canAsk && <p className="cm-setup-hint">{t('cloud.setup.fail.askHint')}</p>}</Fold>}
    {a?.state === 'ready' && a.command
      ? <Actions left={<button type="button" className="ui-btn" onClick={onDecline}>{t('cloud.setup.ai.decline')}</button>}>
        <button type="button" className="ui-btn ui-btn--primary" onClick={() => onApprove(a.id)}>{t('cloud.setup.ai.approve')}</button></Actions>
      : <Actions left={<button type="button" className="ui-btn" onClick={onBack}>{t('cloud.setup.os.other')}</button>}>
        {canAsk && <button type="button" className="ui-btn" data-tip={t('cloud.setup.fail.askHint')} onClick={onAsk}>{t('cloud.setup.fail.ask')}</button>}
        <button type="button" className="ui-btn ui-btn--primary" data-first="" disabled={a?.state === 'running'} onClick={onRetry}>{t('cloud.setup.retry')}</button></Actions>}
  </Step>
}

function DoneStep({ view, onUse, onClose }: { view: SetupView; onUse?: (id: string) => void; onClose: () => void }): JSX.Element {
  const t = useT()
  const { name, setName, error, busy, save } = useRename(view.machineId, view.name ?? '')
  const finish = async (use: boolean): Promise<void> => {
    if (!await save()) return
    if (use && view.machineId) onUse?.(view.machineId)
    onClose()
  }
  return <Step onSubmit={() => { void finish(!!onUse) }}>
    <div className="cm-setup-ok"><i aria-hidden="true" /><Head lede={t('cloud.setup.done.lede')} /></div>
    <NameField name={name} setName={setName} error={error} />
    {view.keyLeft && <p className="cm-setup-hint">{t('cloud.setup.done.keyLeft')}<HelpTip label={t('cloud.setup.done.keyLeft')} text={t('cloud.setup.done.keyLeftHelp')} /></p>}
    {view.sleeps && <p className="cm-setup-hint">{t('cloud.setup.done.sleeps')}<HelpTip label={t('cloud.setup.done.sleeps')} text={t('cloud.setup.done.sleepsHelp')} /></p>}
    {view.reposLeft && <p className="cm-setup-hint">{t('cloud.setup.done.reposLeft')}<HelpTip label={t('cloud.setup.done.reposLeft')} text={t('cloud.setup.done.reposLeftHelp')} /></p>}
    <Actions left={onUse ? <button type="button" className="ui-btn" disabled={busy} onClick={() => { void finish(false) }}>{t('cloud.setup.done.later')}</button> : undefined}>
      <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || !name.trim()}>{t(onUse ? 'cloud.setup.done.use' : 'cloud.wizard.finish')}</button></Actions>
  </Step>
}

function EditStep({ machine, onReinstall, onClose }: { machine: CloudMachine; onReinstall: () => void; onClose: () => void }): JSX.Element {
  const t = useT()
  const { name, setName, error, busy, save } = useRename(machine.id, machine.name)
  return <Step onSubmit={() => { void save().then(ok => { if (ok) onClose() }) }}>
    <NameField name={name} setName={setName} error={error} first />
    <div className="cm-setup-field"><div className="cm-setup-label">{t('cloud.setup.ip.lede')}<HelpTip label={t('cloud.setup.edit.reinstall')} text={t('cloud.setup.edit.sub')} /></div>
      <div className="cm-setup-addr"><code>{machineAddress(machine)}</code>
        <button type="button" className="ui-btn ui-btn--sm" data-setup-reinstall="" onClick={onReinstall}>{t('cloud.setup.edit.reinstall')}</button></div></div>
    <Actions left={<button type="button" className="ui-btn" onClick={onClose}>{t('cloud.wizard.cancel')}</button>}>
      <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || !name.trim()}>{t('cloud.setup.edit.save')}</button></Actions>
  </Step>
}

function useRename(id: string | undefined, initial: string): { name: string; setName: (v: string) => void; error: string; busy: boolean; save: () => Promise<boolean> } {
  const t = useT()
  const [name, setName] = useState(initial), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const save = async (): Promise<boolean> => {
    if (busy || !name.trim()) return false
    if (!id || name.trim() === initial) return true
    setBusy(true); setError('')
    try {
      const current = await latestMachine(id)
      const r = current ? await window.api.cloudMachines.save(mergeMachineInput(current, { name: name.trim() }), id) : { ok: false as const, error: 'unknown' as const }
      if (!r.ok) setError(machineErrorText(r.error, t))
      return r.ok
    } catch { setError(machineErrorText('unknown', t)); return false } finally { setBusy(false) }
  }
  return { name, setName, error, busy, save }
}
function NameField({ name, setName, error, first }: { name: string; setName: (v: string) => void; error: string; first?: boolean }): JSX.Element {
  const t = useT()
  return <div><label className="cm-setup-field">{t('cloud.setup.done.name')}
    <input className="ui-input ui-input--lg" data-first={first ? '' : undefined} value={name} maxLength={80} autoComplete="off" spellCheck={false} onChange={e => setName(e.target.value)} /></label>
    {error && <p className="ui-input-msg ui-input-msg--error" role="alert">{error}</p>}</div>
}

function GuideStep({ onBack }: { onBack: () => void }): JSX.Element {
  const t = useT()
  const [who, setWho] = useState<Provider>('ali')
  const mac = who === 'mac', url = mac ? null : CONSOLES[who]
  return <Step>
    <Head lede={t(mac ? 'cloud.setup.guide.macLede' : 'cloud.setup.guide.lede')} help={t(mac ? 'cloud.setup.guide.macHelp' : 'cloud.setup.guide.help')} />
    <Segmented<Provider> label={t('cloud.setup.guide.who')} value={who} onPick={setWho} selectionMotion
      options={(['ali', 'tx', 'hw', 'ot', 'mac'] as const).map(v => ({ value: v, label: t(`cloud.setup.guide.${v}`) }))} />
    <p className="cm-setup-sub">{t(`cloud.setup.guide.${who}.path`)}</p>
    <div className="cm-setup-mock" aria-hidden="true">
      {mac ? <span className="is-hit"><b>ssh me@192.168.1.20</b><em>{t('cloud.setup.guide.macLine')}</em></span>
        : <><span className="is-hit"><b>203.0.113.24</b><em>{t('cloud.setup.guide.public')}</em></span>
          <span><b>172.16.0.8</b><em>{t('cloud.setup.guide.privateIp')}</em></span></>}
    </div>
    <Actions left={<button type="button" className="ui-btn" data-first={url ? undefined : ''} onClick={onBack}>{t('cloud.setup.back')}</button>}>
      {url && <button type="button" className="ui-btn ui-btn--primary" data-first="" onClick={() => openInside(url)}>{t('cloud.setup.guide.console')}</button>}</Actions>
  </Step>
}
/** 用内置浏览器打开，同 App.tsx 的 onOpenExternalUrl：画布里有 Frame 就放进去，没有就在分屏开网页面板 */
function openInside(url: string): void {
  const s = useStore.getState()
  const frame = s.canvas.frames.find(f => !f.parentId && f.projectId === s.activeProjectId) ?? s.canvas.frames.find(f => !f.parentId)
  if (s.viewMode === 'canvas' && frame) { s.addWebNode(frame.id, url); return }
  if (s.viewMode === 'canvas') s.setViewMode('split')
  s.openWeb(url)
}

function Progress({ view }: { view: SetupView }): JSX.Element {
  const t = useT()
  const at = SETUP_STEPS.indexOf(view.step), n = at + 1, total = SETUP_STEPS.length
  const now = view.fixing ? t('cloud.setup.install.fixing') : t(`cloud.setup.step.${view.step}`)
  return <div className="cm-setup-prog">
    <div className="cm-setup-now" role="status"><i aria-hidden="true" /><span key={now} className="cm-setup-lede">{now}</span></div>
    <div className="cm-setup-bar" role="progressbar" aria-label={now} aria-valuemin={0} aria-valuemax={total} aria-valuenow={n} aria-valuetext={t('cloud.setup.install.progress', { n, total })}>
      {SETUP_STEPS.map((s, i) => <span key={s} data-step={s} className={i < at ? 'is-done' : i === at ? 'is-cur' : undefined} />)}</div>
  </div>
}
const Head = ({ lede, sub, help }: { lede: string; sub?: string; help?: string }): JSX.Element => <div className="cm-setup-head"><p className="cm-setup-lede">{lede}{help && <HelpTip label={lede} text={help} />}</p>{sub && <p className="cm-setup-sub">{sub}</p>}</div>
/** 收起来的细节。tail：展开时滚到末尾（报错总在最后） */
const Fold = ({ label, tail, children }: { label: string; tail?: boolean; children: ReactNode }): JSX.Element =>
  <details className="cm-setup-fold" onToggle={e => { const c = tail && e.currentTarget.querySelector('code'); if (c) c.scrollTop = c.scrollHeight }}><summary>{label}</summary>{children}</details>
const Steps = ({ items }: { items: string[] }): JSX.Element => <ol className="cm-setup-steps">{items.map(x => <li key={x}>{x}</li>)}</ol>
const Busy = ({ text, small }: { text: string; small?: boolean }): JSX.Element => <div className={`cm-setup-busy${small ? ' is-sm' : ''}`} role="status"><i aria-hidden="true" /><span>{text}</span></div>
const Actions = ({ left, children }: { left?: ReactNode; children?: ReactNode }): JSX.Element => <div className="cm-setup-actions">{left}<span>{children}</span></div>
const Link = ({ children, onClick, ...rest }: { children: ReactNode; onClick: () => void } & Record<`data-${string}`, string>): JSX.Element =>
  <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm cm-setup-link" onClick={onClick} {...rest}>{children}</button>
function Step({ children, onSubmit }: { children: ReactNode; onSubmit?: () => void }): JSX.Element {
  return onSubmit ? <form className="cm-setup-step" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit() }}>{children}</form> : <div className="cm-setup-step">{children}</div>
}
function Code({ text, copy }: { text: string; copy?: boolean }): JSX.Element {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return <div className={copy ? 'cm-setup-code is-line' : 'cm-setup-code'}><code>{text}</code>
    {copy && <button type="button" className="ui-btn ui-btn--sm" data-first="" onClick={() => { void window.api.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1200) }}>{t(copied ? 'cloud.wizard.copied' : 'cloud.wizard.copy')}</button>}</div>
}

/** 换一屏时高度过渡，不硬切 */
function useHeightMotion(ref: RefObject<HTMLDivElement>, key: string): void {
  const last = useRef<number>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const from = last.current, to = el.offsetHeight
    last.current = to
    if (from === undefined || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ease = getComputedStyle(el).getPropertyValue('--ease-out').trim() || 'ease'
    const a = el.animate([{ height: `${from}px`, overflow: 'clip' }, { height: `${to}px`, overflow: 'clip' }], { duration: DUR_MED_MS, easing: ease })
    return () => a.cancel()
  }, [ref, key])
}
/** 换屏后焦点落到这一屏该填 / 该点的地方；没有就留在弹层自己身上，别掉到页面上。等一帧：弹层刚打开时会先把焦点放到自己身上 */
function useStepFocus(ref: RefObject<HTMLDivElement>, stage: string, ready: boolean): void {
  useEffect(() => {
    if (!ready) return
    const f = requestAnimationFrame(() => (ref.current?.querySelector<HTMLElement>('[data-first]') ?? ref.current?.closest<HTMLElement>('.ac-composer-popover'))?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(f)
  }, [ref, stage, ready])
}
