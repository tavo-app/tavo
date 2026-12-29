// 设置 › 账号（SPB 认证）。设计：docs/账号-A1-桌面登录设计.html。
// 令牌不在渲染层 —— 这里只有「是否登录 + 邮箱」，所有动作经 window.api.account 交给主进程。
// 不登录一切照旧；登录后可用的能力（在外面用手机、推送、团队空间）后续几期陆续开放，这里如实说。
//
// 版式（2026-11-19 设置页整理，契约见 docs/architecture/15d-设置页设计契约.md）：
//   · 已登录时原来是一张卡里从上到下堆五样：头像 + 昵称输入框 + 保存 + 更换头像、邮箱、退出、我的电脑、删除，中间靠两条分隔线隔开，
//     头像旁边就是一个撑满整行的输入框，看不出「我是谁」。现在拆成三组：
//       ① SPB 认证 —— 一行身份（头像 + 昵称 + 邮箱 · 登录日期，行尾「退出登录」）；改昵称 / 换头像收进「编辑资料」展开区（低频）；
//       ② 我的电脑 —— 设备列表；③ 删除 —— 两条不可逆操作，各一行。
//   · 自己渲染 SettingGroup（设置面板那边不再替它套一层），所以这个文件就是整页。
import { useEffect, useRef, useState } from 'react'
import type { AccountDevice, AccountError, AccountResult, AccountStatus } from '../../../../shared/account.ts'
import { getLang, useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { HelpTip } from '../../ui/HelpTip'
import { BellIcon, CanvasIcon, PhoneIcon } from '../../ui/Icons'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { SettingGroup } from '../workspace/SettingGroup'
import { SettingFold } from '../workspace/SettingFold'
import { Avatar, displayName } from './Avatar.tsx'
import { useProfileActions } from './profileActions.ts'

type Step = 'email' | 'code'

export function AccountPanel(): JSX.Element {
  const tr = useT()
  const requestConfirm = useStore((s) => s.requestConfirm)
  const [st, setSt] = useState<AccountStatus | null>(null)
  const [step, setStep] = useState<Step>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<AccountError | null>(null)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [, tick] = useState(0)
  // 删除整个账号：要求刚收到的验证码再确认一次
  const [delStep, setDelStep] = useState<'idle' | 'code'>('idle')
  const [delCode, setDelCode] = useState('')
  const codeRef = useRef<HTMLInputElement>(null)

  useSubscription(snapshotThenPush(() => window.api.account.status(), (cb) => window.api.account.onChanged(cb)), setSt)
  // 重发倒计时：只在倒计时期间每秒醒一次
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return
    const t = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(t)
  }, [cooldownUntil])
  const left = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))

  const run = async (fn: () => Promise<AccountResult>, onOk?: () => void): Promise<void> => {
    setBusy(true); setErr(null)
    try {
      const r = await fn()
      if (r.ok) onOk?.()
      else {
        setErr(r.error)
        // 验证码错了：清空并回到输入框，不用自己删掉旧码再输
        if (r.error === 'bad-code') { setCode(''); setDelCode(''); setTimeout(() => codeRef.current?.focus(), 0) }
      }
    } finally { setBusy(false) }
  }

  const sendCode = (to: string, then: () => void): Promise<void> =>
    run(() => window.api.account.requestCode(to), () => { setCooldownUntil(Date.now() + 60_000); then() })

  const openPrivacy = (): void => { void window.api.shell.openExternal(`https://eas.biily.top/${getLang() === 'en' ? 'en/' : ''}privacy.html`) }

  const group = tr('settings.account.group')
  // 「加载中」是状态行，用设置页的 .cset-sub。原来的 ph-loading 只有 `.ui-card.ph-loading` 这一条规则，
  // 这里外面已经是分组卡、不能再套一层 ui-card —— 光写 ph-loading 一条规则都匹配不上（落单的钩子类，见 15c）
  if (!st) return <SettingGroup title={group}><div className="cset-sub" role="status">{tr('account.loading')}</div></SettingGroup>

  const errBox = err && <div className="ph-err" role="alert" data-acct-error={err}>{tr(`account.err.${err}` as const)}</div>

  if (!st.configured) {
    return <SettingGroup title={group}><div className="ph"><div className="ph-note">{tr('account.notConfigured')}</div></div></SettingGroup>
  }

  // ── 已登录 ──────────────────────────────────────────────
  if (st.signedIn) {
    return (
      <div className="acct acct-page">
        <SettingGroup title={group}>
          <ProfileHead st={st} busy={busy} onSignOut={() => void run(() => window.api.account.signOut())} />
          {errBox}
        </SettingGroup>

        <SettingGroup title={tr('account.devicesTitle')} help={tr('account.devicesNote')}>
          <DevicesList />
        </SettingGroup>

        <SettingGroup title={tr('account.dangerTitle')}>
          <div className="cset-row cset-linkrow acct-danger-row">
            <span className="cset-rowname">{tr('account.deleteEasTitle')}<HelpTip text={tr('account.deleteEasNote')} label={tr('account.deleteEasTitle')} /></span>
            <button className="ph-btn ui-btn ui-btn--sm" disabled={busy} data-acct="deleteEas" onClick={() => requestConfirm({
              message: tr('account.deleteEasConfirm'), confirmLabel: tr('account.deleteEasTitle'),
              onConfirm: () => void run(() => window.api.account.deleteEasData())
            })}>{tr('account.delete')}</button>
          </div>
          <div className="cset-row cset-linkrow acct-danger-row">
            <span className="cset-rowname">{tr('account.deleteAllTitle')}</span>
            {delStep === 'idle' && (
              <button className="ph-btn ui-btn ui-btn--sm ui-btn--danger" disabled={busy} data-acct="deleteAll" onClick={() => requestConfirm({
                message: tr('account.deleteAllConfirm'), confirmLabel: tr('account.deleteAllContinue'),
                onConfirm: () => void sendCode(st.email ?? '', () => setDelStep('code'))
              })}>{tr('account.delete')}</button>
            )}
          </div>
          {/* 不可逆的后果常驻一行（15a「常驻只留」：危险操作的风险后果），不收进「?」 */}
          <p className="cset-warning acct-warn"><SemanticIcon kind="warning" size={12} />{tr('account.deleteAllNote')}</p>
          {delStep === 'code' && (
            <div className="acct-codebox">
              <div className="ph-note">{tr('account.deleteAllCodeSent', { email: st.email ?? '' })}</div>
              <div className="acct-line">
                <input className="acct-input acct-code ui-input ui-input--lg" inputMode="numeric" maxLength={8} autoFocus value={delCode} data-acct-input="deleteCode"
                  aria-label={tr('account.codeLabel')} placeholder={tr('account.codePlaceholder')}
                  onChange={(e) => setDelCode(e.target.value.replace(/\D/g, ''))} />
                <button className="ph-btn ui-btn ui-btn--danger" disabled={busy || delCode.length < 6} data-acct="confirmDeleteAll"
                  onClick={() => void run(() => window.api.account.deleteAccount(delCode), () => { setDelStep('idle'); setDelCode('') })}>
                  {tr('account.deleteAllFinal')}
                </button>
                <button className="ph-link" onClick={() => { setDelStep('idle'); setDelCode(''); setErr(null) }}>{tr('account.cancel')}</button>
              </div>
            </div>
          )}
        </SettingGroup>
      </div>
    )
  }

  // ── 没登录 ──────────────────────────────────────────────
  return (
    <SettingGroup title={group}>
    <div className="ph acct">
      <div className="ph-note acct-intro">{tr('account.intro')}<HelpTip text={tr('account.introHelp')} label={tr('account.intro')} /></div>
      <ul className="acct-unlocks">
        {/* 三条各一枚身份图标（手机 / 铃铛 / 画布），2026-11-02 设置页图标第二批 */}
        <li><PhoneIcon size={14} aria-hidden="true" />{tr('account.unlockPhone')}</li>
        <li><BellIcon size={14} aria-hidden="true" />{tr('account.unlockPush')}</li>
        <li><CanvasIcon size={14} aria-hidden="true" />{tr('account.unlockTeam')}</li>
      </ul>

      {step === 'email' ? (
        <form className="acct-line" onSubmit={(e) => { e.preventDefault(); void sendCode(email, () => { setStep('code'); setTimeout(() => codeRef.current?.focus(), 0) }) }}>
          <input className="acct-input ui-input ui-input--lg" type="email" autoComplete="email" value={email} data-acct-input="email"
            aria-label={tr('account.emailLabel')} placeholder={tr('account.emailPlaceholder')} onChange={(e) => setEmail(e.target.value)} />
          <button className="ph-btn ui-btn ui-btn--primary" type="submit" disabled={busy || !email.trim() || left > 0} data-acct="sendCode">
            {left > 0 ? tr('account.resendIn', { n: left }) : tr('account.sendCode')}
          </button>
        </form>
      ) : (
        <form className="acct-codebox" onSubmit={(e) => { e.preventDefault(); void run(() => window.api.account.verify(email, code, consent), () => { setCode(''); setStep('email') }) }}>
          <div className="ph-note">{tr('account.codeSent', { email })}</div>
          <div className="acct-line">
            <input ref={codeRef} className="acct-input acct-code ui-input ui-input--lg" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} data-acct-input="code"
              aria-label={tr('account.codeLabel')} placeholder={tr('account.codePlaceholder')} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <button className="ph-btn ui-btn ui-btn--primary" type="submit" disabled={busy || code.length < 6 || !consent} data-acct="verify">{tr('account.signIn')}</button>
          </div>
          <label className="acct-consent">
            {/* 「我同意隐私政策」是确认勾，不是开关：.ui-check */}
            <input type="checkbox" className="ui-check" checked={consent} data-acct-input="consent" onChange={(e) => setConsent(e.target.checked)} />
            <span>{tr('account.consentA')}<button type="button" className="ph-link" onClick={openPrivacy}>{tr('account.consentLink')}</button>{tr('account.consentB')}</span>
          </label>
          <div className="acct-line">
            <button type="button" className="ph-link" disabled={busy || left > 0} data-acct="resend" onClick={() => void sendCode(email, () => {})}>
              {left > 0 ? tr('account.resendIn', { n: left }) : tr('account.resend')}
            </button>
            <button type="button" className="ph-link" onClick={() => { setStep('email'); setCode(''); setErr(null) }}>{tr('account.changeEmail')}</button>
          </div>
        </form>
      )}
      {errBox}
    </div>
    </SettingGroup>
  )
}

/** 「我的电脑」：同账号登记过的电脑（A2）。打开账号页时拉一次 —— 这一下会顺手刷新本机那一行。分组标题与「?」由外层 SettingGroup 给 */
function DevicesList(): JSX.Element {
  const tr = useT()
  const requestConfirm = useStore((s) => s.requestConfirm)
  const [list, setList] = useState<AccountDevice[] | null>(null)
  const [self, setSelf] = useState<string | null>(null)
  const [err, setErr] = useState<AccountError | null>(null)

  const load = (): void => {
    void window.api.account.devices().then((r) => {
      if (r.ok) { setList(r.devices); setSelf(r.thisDevice); setErr(null) } else { setErr(r.error); setList([]) }
    })
  }
  useEffect(load, [])

  const locale = getLang() === 'en' ? 'en-US' : 'zh-CN'
  const remove = (d: AccountDevice): void => requestConfirm({
    message: tr('account.devicesRemoveConfirm', { name: d.name }), confirmLabel: tr('account.devicesRemove'),
    onConfirm: () => void window.api.account.removeDevice(d.deviceId).then((r) => { if (r.ok) load(); else setErr(r.error) })
  })

  return (
    <div className="acct-devices" data-acct-devices>
      {list === null ? <div className="ph-note">{tr('account.loading')}</div>
        : list.length === 0 && !err ? <div className="ph-note" data-acct-devices-empty>{tr('account.devicesEmpty')}</div>
        : list.map((d) => (
          <div className="cset-row cset-linkrow acct-device" key={d.deviceId} data-acct-device={d.deviceId}>
            <span className="cset-rowname acct-device-b">
              <span className="acct-device-n"><b>{d.name}</b>{d.deviceId === self && <span className="acct-badge ui-chip ui-chip--status">{tr('account.devicesThis')}</span>}</span>
              <span className="acct-device-w">{tr('account.devicesSeen', { when: new Date(d.lastSeen).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}</span>
            </span>
            {d.deviceId !== self && <button className="ph-btn ui-btn ui-btn--sm" data-acct="removeDevice" onClick={() => remove(d)}>{tr('account.devicesRemove')}</button>}
          </div>
        ))}
      {err && <div className="ph-err" role="alert" data-acct-error={err}>{tr(`account.err.${err}` as const)}</div>}
    </div>
  )
}

/** 身份行 + 「编辑资料」展开区：头像与昵称是通用资料（spb.profiles，笔纵画板等产品共用）。
 *  一级只回答「我是谁」：头像、昵称、邮箱 · 登录日期，行尾「退出登录」；改昵称 / 换头像低频，收进展开区。 */
function ProfileHead({ st, busy, onSignOut }: { st: AccountStatus; busy: boolean; onSignOut: () => void }): JSX.Element {
  const tr = useT()
  const p = useProfileActions(st)
  const fileRef = useRef<HTMLInputElement>(null)
  const since = st.since ? tr('account.since', { when: new Date(st.since).toLocaleDateString(getLang() === 'en' ? 'en-US' : 'zh-CN') }) : ''

  return (
    <>
      <div className="acct-profile acct-id" data-acct-profile="">
        <Avatar name={st.name} email={st.email} src={p.avatar} size={48} />
        <div className="acct-id-b">
          <b className="acct-id-name" data-acct-display-name="">{displayName(st.name, st.email)}</b>
          <span className="acct-id-meta">
            {/* 邮箱单独一个节点（验收脚本读它的 textContent）；登录后的能力说明与「退出只影响这台电脑」在旁边的「?」里 */}
            <span data-acct-email>{st.email}</span>
            {since && <span className="acct-id-since">{since}</span>}
            <HelpTip text={tr('account.signedInNote')} label={tr('settings.nav.account.label')} />
          </span>
        </div>
        <button className="ph-btn ui-btn ui-btn--sm" disabled={busy} data-acct="signOut" onClick={onSignOut}>{tr('account.signOut')}</button>
      </div>
      <SettingFold label={tr('account.profile.edit')} help={tr('account.profile.note')} hook="acct-profile">
        <div className="cset-row acct-profile-row">
          <span className="cset-rowname">{tr('account.profile.name')}</span>
          <input className="acct-input ui-input" value={p.name} maxLength={40} placeholder={tr('account.profile.namePlaceholder')} aria-label={tr('account.profile.name')}
                 data-acct-input="name" onChange={(e) => p.setName(e.target.value)}
                 onKeyDown={(e) => { if (isCommitEnter(e)) p.saveName() }} />
          <button className="ph-btn ui-btn ui-btn--sm" disabled={p.busy || !p.dirty} data-acct="saveName" onClick={p.saveName}>{tr('account.profile.save')}</button>
        </div>
        <div className="cset-row acct-profile-row">
          <span className="cset-rowname">{tr('account.profile.avatar')}</span>
          <button className="ph-btn ui-btn ui-btn--sm" disabled={p.busy} data-acct="changeAvatar" onClick={() => fileRef.current?.click()}>{tr('account.profile.changeAvatar')}</button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden data-acct-input="avatarFile"
                 onChange={(e) => { p.pickAvatar(e.target.files?.[0]); e.target.value = '' }} />
        </div>
        {/* 「已保存」是昵称与头像共用的一个状态：放在两行之后，不偏向哪一行（放进头像那行的话，改完昵称看着像是头像保存了） */}
        {p.saved && <div className="cset-sub" role="status" data-acct-saved="">{tr('account.profile.saved')}</div>}
        {p.err && <div className="ph-err" role="alert" data-acct-profile-error={p.err}>{tr(`account.err.${p.err}` as const)}</div>}
      </SettingFold>
    </>
  )
}
