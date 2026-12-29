import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AccountStatus } from '../../../../shared/account.ts'
import { useT } from '../../i18n.ts'
import { useMenuAnchor } from '../../ui/CanvasContextMenu'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { focusablesIn,menuNavTarget, wrapTab } from '../../ui/focusNav.ts'
import { Avatar, displayName } from './Avatar.tsx'
import { ProfileDialog } from './ProfileDialog.tsx'
import { useAvatar } from './useAvatar.ts'
import { dismissDangoHint, setDangoHidden, startDangoHintIfFirst, useDangoHidden, useDangoHint } from '../assistant/dangoVisibility.ts'
import { useScheduleReports } from '../assistant/assistantReports.ts'
import { badgeOf } from '../assistant/reportsFacts.ts'
import { PopExit } from '../../ui/PopExit'

type Secrets = Awaited<ReturnType<typeof window.api.secrets.status>>

/** titlebar = 标题栏最右；sidebar = 分屏左侧栏底部一行；rail = 那条侧栏收成窄条时，只剩头像 */
export type AccountPlacement = 'titlebar' | 'sidebar' | 'rail'

/** 切视图、收放侧栏都会换一个按钮挂载：先用上一次的状态和头像画，不等主进程回话，免得那一行闪空 */
let lastStatus: AccountStatus | null = null

function Menu({ anchor, inSidebar, btnRef, st, avatar, onClose, onProfile }: {
  anchor: { x: number; y: number; w?: number }; inSidebar: boolean; btnRef: React.RefObject<HTMLButtonElement>; st: AccountStatus; avatar: string | null; onClose: () => void; onProfile: () => void
}): JSX.Element {
  const tr = useT()
  const menuRef = useRef<HTMLDivElement>(null)
  const pos = useMenuAnchor(anchor.x, anchor.y, menuRef, [], inSidebar)
  const [sec, setSec] = useState<Secrets | null>(null)
  const dangoHidden = useDangoHidden()
  const hint = useDangoHint()
  const reportsBadge = badgeOf(useScheduleReports())

  useEffect(() => { void window.api.secrets.status().then(setSec) }, [])
  // 点外面收起 —— 触发按钮单独放行（同 ModeSwitch：它是常驻开关，不放行会先关后开）
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      onClose()
      btnRef.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [btnRef, onClose])

  // 打开后焦点进第一项。要等 pos 算出来：算出来之前菜单是 visibility:hidden，隐藏的元素聚焦不上
  const placed = pos !== null
  useEffect(() => {
    if (!placed || !menuRef.current) return
    if (menuRef.current.contains(document.activeElement)) return
    focusablesIn(menuRef.current)[0]?.focus({ preventScroll: true })
  }, [placed])

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const root = menuRef.current
    if (!root) return
    if (e.key === 'Tab') { wrapTab(e, root); return }
    const items = focusablesIn(root)
    const to = menuNavTarget(e.key, items.indexOf(document.activeElement as HTMLElement), items.length)
    if (to === null) return
    e.preventDefault()
    items[to].focus({ preventScroll: true })
  }

  const go = (f: () => void) => () => { btnRef.current?.focus(); onClose(); f() }
  const openSettings = (tab?: string): void => { window.dispatchEvent(new CustomEvent('eas:open-settings', { detail: tab ? { tab } : {} })) }
  const secTag = !sec ? '' : !sec.configured ? tr('account.menu.keysOff') : sec.locked ? tr('account.menu.keysLocked') : tr('account.menu.keysUnlocked')

  return createPortal(
    <PopExit><div className="mode-menu acct-menu" ref={menuRef} role="menu" aria-label={tr(inSidebar ? 'account.menu.tipSidebar' : 'account.menu.tip')} data-acct-menu="" onKeyDown={onMenuKeyDown}
         style={{ left: pos?.x ?? anchor.x, top: pos?.y ?? anchor.y, minWidth: anchor.w, visibility: pos ? 'visible' : 'hidden' }}>
      {st.signedIn && (
        <button className="acct-menu-who" role="menuitem" data-acct-menu-item="profile" onClick={go(onProfile)}>
          <Avatar name={st.name} email={st.email} src={avatar} size={36} />
          <div className="acct-menu-who-t">
            <b data-acct-menu-name="">{displayName(st.name, st.email)}</b>
            <span>{st.email}</span>
          </div>
          <svg className="acct-menu-who-go" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      )}
      {st.signedIn && <div className="acct-menu-sep" />}
      {!st.signedIn && st.configured && (
        <button className="mode-menu-item" role="menuitem" data-acct-menu-item="signIn" onClick={go(() => openSettings('account'))}>{tr('account.menu.signIn')}</button>
      )}
      <button className="mode-menu-item" role="menuitem" data-acct-menu-item="secrets" onClick={go(() => window.dispatchEvent(new Event('eas:open-secrets')))}>
        {tr('settings.secrets.button')}{secTag && <span className="acct-menu-tag">{secTag}</span>}
      </button>
      {!inSidebar && (
        <button className="mode-menu-item" role="menuitem" data-acct-menu-item="settings" onClick={go(() => openSettings())}>{tr('settings.title')}</button>
      )}
      {/* 助手入口（右下角的团子）：隐藏后从这里唤回；没隐藏时给一个对称的「隐藏助手」。第一次隐藏后「开启助手」带高亮 */}
      <button className={`mode-menu-item${dangoHidden && hint ? ' is-hinted' : ''}`} role="menuitem" data-acct-menu-item="assistant"
        onClick={go(() => { dismissDangoHint(); if (dangoHidden) setDangoHidden(false, { reveal: true }); else { setDangoHidden(true); startDangoHintIfFirst() } })}>
        {dangoHidden ? tr('account.menu.assistantOn') : tr('account.menu.assistantOff')}
        {dangoHidden && reportsBadge.count > 0 && <i className={`acct-asst-dot${reportsBadge.failed ? ' is-warn' : ''}`} aria-hidden="true" />}
      </button>
      {st.signedIn && (
        <>
          <div className="acct-menu-sep" />
          <button className="mode-menu-item" role="menuitem" data-acct-menu-item="signOut" onClick={go(() => void window.api.account.signOut())}>{tr('account.signOut')}</button>
        </>
      )}
    </div></PopExit>,
    document.body
  )
}

export function AccountMenu({ placement = 'titlebar' }: { placement?: AccountPlacement } = {}): JSX.Element | null {
  const tr = useT()
  const inSidebar = placement !== 'titlebar'
  const [st, setSt] = useState<AccountStatus | null>(() => lastStatus)
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ x: number; y: number; w?: number }>({ x: 0, y: 0 })
  const btnRef = useRef<HTMLButtonElement>(null)
  const dangoHint = useDangoHint()
  // 团子被隐藏时，定时任务汇报的未读改挂在头像上（同一个点，菜单里「开启助手」那项也带）
  const dangoHiddenNow = useDangoHidden()
  const reportsDot = badgeOf(useScheduleReports())
  const [hintPos, setHintPos] = useState<React.CSSProperties | null>(null)
  // 第一次隐藏团子后，在头像下面摆一个高亮提示（点开头像菜单时先收起，菜单里「开启助手」那项接着高亮）
  useLayoutEffect(() => {
    if (!dangoHint || !btnRef.current) { setHintPos(null); return }
    const r = btnRef.current.getBoundingClientRect()
    setHintPos(inSidebar
      ? { left: Math.max(8, r.left), bottom: window.innerHeight - r.top + 10 }
      : { right: Math.max(8, window.innerWidth - r.right), top: r.bottom + 10 })
  }, [dangoHint, inSidebar])

  useSubscription(snapshotThenPush(() => window.api.account.status(), (cb) => window.api.account.onChanged(cb)), (s) => { lastStatus = s; setSt(s) })
  const avatar = useAvatar(st?.signedIn ? st.avatarRev : 0)

  // 侧栏里先把这一行的位置占住：等状态回来再冒出来，会把上面的「设置」顶上去一截
  if (!st) return inSidebar ? <div className="sidebar-foot-row" aria-hidden="true" /> : null
  // 没配账号服务的构建（开发版）标题栏只画图标；侧栏是一整行，留一个说得清的名字
  const label = st.signedIn ? displayName(st.name, st.email) : st.configured ? tr('account.menu.signIn') : inSidebar ? tr('settings.nav.account.label') : ''
  const tip = tr(inSidebar ? 'account.menu.tipSidebar' : 'account.menu.tip')
  const face = st.signedIn
    ? <Avatar name={st.name} email={st.email} src={avatar} size={inSidebar ? 18 : 20} />
    : <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20a7 7 0 0114 0" /></svg>

  return (
    <div className={inSidebar ? 'sidebar-foot-acct' : 'mode-switch-wrap'}>
      <button
        ref={btnRef}
        type="button"
        className={`${inSidebar ? 'sidebar-new sidebar-foot-row' : 'tb-item'} acct-trigger${open ? ' on' : ''}${dangoHint ? ' is-hinted' : ''}`}
        data-acct-trigger=""
        data-tip={placement === 'sidebar' ? undefined : placement === 'rail' ? label : tip}
        aria-label={placement === 'rail' ? label : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => {
          // 标题栏与侧栏都 overflow:hidden：菜单 portal 到 body、锚点现算（同 ModeSwitch）
          const r = btnRef.current!.getBoundingClientRect()
          // 侧栏里往上弹，和那一行一样宽
          setAnchor({ x: r.left, y: inSidebar ? r.top - 6 : r.bottom + 6, w: placement === 'sidebar' ? r.width : undefined })
          if (!open && st.signedIn) void window.api.account.refreshProfile()
          setOpen((v) => !v)
        }}
      >
        {inSidebar ? <span className="sidebar-foot-icon">{face}</span> : face}
        {label && placement !== 'rail' && <span className="acct-trigger-name">{label}</span>}
        {dangoHiddenNow && reportsDot.count > 0 && <i className={`acct-asst-dot${reportsDot.failed ? ' is-warn' : ''}`} data-testid="acct-asst-dot" aria-hidden="true" />}
      </button>
      {dangoHint && !open && hintPos && createPortal(
        <PopExit><div className={`acct-dango-hint${inSidebar ? ' is-above' : ''}`} role="status" style={hintPos}>
          <span className="acct-dango-hint-arrow" aria-hidden="true" />
          <p>{tr('assistant.dango.hint')}</p>
          <button type="button" className="ui-btn ui-btn--sm" onClick={dismissDangoHint}>{tr('assistant.dango.hintOk')}</button>
        </div></PopExit>,
        document.body
      )}
      {open && <Menu anchor={anchor} inSidebar={inSidebar} btnRef={btnRef} st={st} avatar={avatar} onClose={() => setOpen(false)} onProfile={() => setProfileOpen(true)} />}
      {/* 退出登录 / 删号后状态变成未登录：弹窗跟着消失 */}
      {profileOpen && st.signedIn && <ProfileDialog st={st} onClose={() => setProfileOpen(false)} />}
    </div>
  )
}
