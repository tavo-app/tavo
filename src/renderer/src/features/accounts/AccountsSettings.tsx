// 设置 → AI 助手 → 账号与使用者（多账号，2026-11-02；演示稿 docs/reports/2026-11-02-multi-account-demo.html）。
// 只做登记表的增删改与登录入口；登录由官方 CLI 完成（CliSetupPanel → CliLoginPanel，带 accountId），这里不碰任何凭证。
// 2026-11-07 重做：按「人」分组而不是按 CLI 分组——同一个人在 Claude / Codex 下不再各占一行。
// 卡片材质用 .ui-card（同 features/team/TeamMemberCard 的路线，15 号图纸 ②：渐变发丝线只限对话流的卡，这里不挂那个例外）；
// 卡片只露头像 / 名字 / 两个 CLI 的明暗图标，登录方式 / 标识 / 配置目录挪进悬停提示（同 TeamMemberCard 的 L1 层级），
// 重新检测 / 改名 / 删除收进「⋯」菜单。**不用 CanvasContextMenu**：它的 `.canvas-ctxmenu` 固定 z-index 1000，
// 设置弹窗 `.cset-overlay` 是 1200（runtimeSettings.css 同款注释），菜单会被设置面板盖住、点不到（真机验收踩到过）。
// 改用 `.glass-menu`（同 ui/ThemeSelect.tsx 的写法）+ 本文件把层级单独提到 1200 之上。
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { CliSetupPanel } from '../agentChat/CliSetupPanel'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { ACCOUNT_CLIS, DEFAULT_ACCOUNT_ID, DEFAULT_OWNER_KEY, MAX_ACCOUNTS_PER_CLI, OWNER_NAME_MAX, type AccountCli } from '../../../../shared/accounts.ts'
import { useAccounts } from './useAccounts'
import './accounts.css'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { ClaudeIcon, CodexIcon, MoreIcon, PencilIcon, RefreshIcon, TrashIcon } from '../../ui/Icons'
import { PopExit } from '../../ui/PopExit'

const CLI_NAME: Record<AccountCli, string> = { claude: 'Claude Code', codex: 'Codex' }
type Dlg = { k: 'add'; cli: AccountCli } | { k: 'rename'; old: string | null }
/** 一个「人」：默认账号的主人，或某个 owner 名下跨 CLI 合并出来的身份。clis 只含这个人实际有登记的 CLI */
type Person = { key: string; name: string; isDefault: boolean; clis: { cli: AccountCli; id: string }[] }

export function AccountsSettings(): React.JSX.Element {
  const t = useT()
  const st = useAccounts()
  const requestConfirm = useStore((s) => s.requestConfirm)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const [name, setName] = useState('')
  const [ack, setAck] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [login, setLogin] = useState<{ cli: AccountCli; accountId: string } | null>(null)
  const [menu, setMenu] = useState<{ person: Person; x: number; y: number } | null>(null)
  // 每个账号的登录信息（只有 CLI 自己的 status 命令肯说的几样：登没登录 / 登录方式 / 账号标识），**不读不显示令牌**；key = `${cli}:${账号 id | 'default'}`
  type Info = { installed: boolean; loggedIn: boolean | null; method?: string; account?: string }
  const [info, setInfo] = useState<Record<string, Info>>({})
  const [dirs, setDirs] = useState<{ default: Record<AccountCli, string>; accounts: Record<string, string> } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const keyOf = (cli: AccountCli, id: string): string => `${cli}:${id}`

  const check = (cli: AccountCli, id: string): void => {
    void window.api.cliAuth.check(cli, true, id === DEFAULT_ACCOUNT_ID ? undefined : id)
      .then((s) => setInfo((o) => ({ ...o, [keyOf(cli, id)]: { installed: s.installed, loggedIn: s.status ? !!s.status.loggedIn : null, method: s.status?.method, account: s.status?.account } })))
      .catch(() => undefined)
  }
  const refreshLogin = (): void => {
    for (const cli of ACCOUNT_CLIS) check(cli, DEFAULT_ACCOUNT_ID)
    for (const a of st.accounts) check(a.cli, a.id)
    void window.api.accounts.configDirs().then(setDirs).catch(() => undefined)
  }
  useEffect(refreshLogin, [st.accounts])
  useEffect(() => { if (dlg) inputRef.current?.focus() }, [dlg])

  const open = (d: Dlg, init = ''): void => { setDlg(d); setName(init); setAck(false); setErr(''); setBusy(false) }
  const close = (): void => setDlg(null)
  const meName = (n: string): string => n || t('accounts.me')

  const submit = async (): Promise<void> => {
    if (!dlg || busy) return
    setBusy(true)
    setErr('')
    if (dlg.k === 'add') {
      if (!ack) { setErr(t('accounts.needDeclare')); setBusy(false); return }
      const r = await window.api.accounts.add(dlg.cli, name, true)
      setBusy(false)
      if (!r.ok) { setErr(r.message); return }
      close()
      if (r.accountId) setLogin({ cli: dlg.cli, accountId: r.accountId })
    } else {
      const r = dlg.old === null ? await window.api.accounts.setDefaultOwner(name) : await window.api.accounts.renameOwner(dlg.old, name)
      setBusy(false)
      if (!r.ok) { setErr(r.message); return }
      close()
    }
  }
  const remove = (id: string, owner: string, cli: AccountCli): void =>
    requestConfirm({
      message: t('accounts.deleteConfirm', { owner, cli: CLI_NAME[cli] }),
      confirmLabel: t('accounts.deleteGo'),
      danger: true,
      onConfirm: () => { void window.api.accounts.remove(id).then((r) => { if (!r.ok) requestConfirm({ message: r.message, confirmLabel: t('accounts.cancel'), onConfirm: () => {} }) }) }
    })

  // ── 按人分组：默认账号的主人 + 每个添加出来的 owner（同名跨 CLI 合并，大小写不敏感） ──
  const people: Person[] = (() => {
    const out: Person[] = [{ key: DEFAULT_OWNER_KEY, name: meName(st.defaultOwner), isDefault: true, clis: ACCOUNT_CLIS.map((cli) => ({ cli, id: DEFAULT_ACCOUNT_ID })) }]
    const byOwner = new Map<string, Person>()
    for (const a of st.accounts) {
      const k = a.owner.toLocaleLowerCase()
      let p = byOwner.get(k)
      if (!p) { p = { key: a.owner, name: a.owner, isDefault: false, clis: [] }; byOwner.set(k, p); out.push(p) }
      p.clis.push({ cli: a.cli, id: a.id })
    }
    return out
  })()
  const cliOf = (p: Person, cli: AccountCli): { cli: AccountCli; id: string } | undefined => p.clis.find((c) => c.cli === cli)
  const cliOk = (p: Person, cli: AccountCli): boolean => info[keyOf(cli, cliOf(p, cli)?.id ?? '')]?.loggedIn === true
  const personOk = (p: Person): boolean => ACCOUNT_CLIS.some((cli) => cliOk(p, cli))
  // 只有登录了至少一个 CLI 的人才占一张卡；默认账号永远在（可改名，不会被删）。没登录的「添加出来的人」改在下面引导区提示
  const visiblePeople = people.filter((p) => p.isDefault || personOk(p))
  const needsLogin = people.filter((p) => !p.isDefault && !personOk(p))

  const personTip = (p: Person): string => {
    const lines = p.isDefault ? [t('accounts.defaultNote')] : []
    for (const cli of ACCOUNT_CLIS) {
      const e = cliOf(p, cli)
      if (!e) { lines.push(`${CLI_NAME[cli]} · ${t('accounts.notAdded')}`); continue }
      const i = info[keyOf(cli, e.id)]
      const ok = i?.loggedIn === true
      const dir = e.id === DEFAULT_ACCOUNT_ID ? dirs?.default[cli] : dirs?.accounts[e.id]
      const bits = [ok ? t('accounts.loggedIn') : t('accounts.notLoggedIn'), i?.method ? t('accounts.method', { v: i.method }) : '', i?.account ? t('accounts.identity', { v: i.account }) : '', dir ? t('accounts.dir', { v: dir }) : ''].filter(Boolean)
      lines.push(`${CLI_NAME[cli]} · ${bits.join(' · ')}`)
    }
    return lines.join('\n')
  }

  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent): void => { if (e.target instanceof Node && menuRef.current?.contains(e.target)) return; setMenu(null) }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  const avatarChar = (n: string): string => [...n.trim()][0] ?? '?'
  const fullOf = (cli: AccountCli): boolean => 1 + st.accounts.filter((a) => a.cli === cli).length >= MAX_ACCOUNTS_PER_CLI

  // 每个 CLI 在这个人名下的状态：已登录 / 未登录 / 未添加（这个人没登记这家）
  const cliState = (p: Person, cli: AccountCli): string => (!cliOf(p, cli) ? t('accounts.notAdded') : cliOk(p, cli) ? t('accounts.loggedIn') : t('accounts.notLoggedIn'))

  return (
    <div className="macct-set">
      {/* 2026-11-19 人物卡片重做：原来是 164px 宽的居中小卡，一个人时孤零零贴在一整行的左上角，两家 CLI 只有两个没字的小方块。
          改成和上面「AI 助手」同一种行：头像 + 名字（+ 默认账号）在左，两家 CLI 各一枚带字的状态芯片在右，「⋯」常驻在行尾。
          一个人到很多人都不会孤悬；登录方式 / 标识 / 配置目录仍在整行的悬停提示里（L1）。分组标题与「?」由外层 SettingGroup 给。 */}
      <div className="macct-list" role="list">
        {visiblePeople.map((p) => (
          <div key={p.key} role="listitem" className="macct-person" data-tip={personTip(p)} data-tip-prose>
            <div className="macct-av macct-av-lg" aria-hidden="true">{avatarChar(p.name)}</div>
            <div className="macct-pname">
              <strong>{p.name}</strong>
              {p.isDefault && <span className="ui-chip macct-dft">{t('accounts.defaultBadge')}</span>}
            </div>
            <div className="macct-clis">
              {ACCOUNT_CLIS.map((cli) => (
                // role="img"：没有角色的 <span> 上的 aria-label 读屏多半不念，只会念出「未登录」而听不出是哪一家
                <span key={cli} role="img" className={`ui-chip ui-chip--status macct-cli ${cli}${cliOk(p, cli) ? '' : ' is-off'}`} aria-label={`${CLI_NAME[cli]} · ${cliState(p, cli)}`}>
                  {cli === 'claude' ? <ClaudeIcon size={12} aria-hidden="true" /> : <CodexIcon size={12} aria-hidden="true" />}
                  {cliState(p, cli)}
                </span>
              ))}
            </div>
            <button
              type="button"
              className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost macct-more"
              aria-label={t('accounts.more')}
              aria-haspopup="menu"
              aria-expanded={menu?.person === p}
              onClick={(e) => {
                e.stopPropagation()
                const r = e.currentTarget.getBoundingClientRect()
                setMenu(menu?.person === p ? null : { person: p, x: r.right - 170, y: r.bottom + 4 })
              }}
            >
              <MoreIcon size={14} />
            </button>
          </div>
        ))}
      </div>

      {menu && createPortal(
        <PopExit><div ref={menuRef} className="glass-menu macct-cardmenu" style={{ left: menu.x, top: menu.y }}>
          <button
            type="button"
            className="glass-menu-item"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => { for (const c of menu.person.clis) check(c.cli, c.id); setMenu(null) }}
          >
            <RefreshIcon size={14} /><span>{t('accounts.recheck')}</span>
          </button>
          <button
            type="button"
            className="glass-menu-item"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => { const p = menu.person; setMenu(null); open(p.isDefault ? { k: 'rename', old: null } : { k: 'rename', old: p.name }, p.name) }}
          >
            <PencilIcon size={14} /><span>{t('accounts.rename')}</span>
          </button>
          {!menu.person.isDefault && menu.person.clis.length > 0 && <div className="menu-sep" />}
          {!menu.person.isDefault && menu.person.clis.map((c) => (
            <button
              key={c.cli}
              type="button"
              className="glass-menu-item danger"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => { const p = menu.person; setMenu(null); remove(c.id, p.name, c.cli) }}
            >
              <TrashIcon size={14} /><span>{menu.person.clis.length > 1 ? t('accounts.deleteCli', { cli: CLI_NAME[c.cli] }) : t('accounts.delete')}</span>
            </button>
          ))}
        </div></PopExit>,
        document.body
      )}

      <div className="macct-guide">
        {ACCOUNT_CLIS.map((cli) => {
          const full = fullOf(cli)
          return (
            <div className="macct-guide-item" key={cli}>
              <button type="button" className="ui-btn ui-btn--sm macct-add-ghost" disabled={full} onClick={() => open({ k: 'add', cli })}>
                <CliBrandIcon cliId={cli} size={14} />{t('accounts.add', { cli: CLI_NAME[cli] })}
              </button>
              {full && <span className="macct-meta">{t('accounts.full', { max: MAX_ACCOUNTS_PER_CLI })}</span>}
            </div>
          )
        })}
      </div>

      {needsLogin.length > 0 && (
        <div className="macct-notice-list">
          {needsLogin.flatMap((p) => p.clis.map((c) => (
            <div className="macct-notice" key={`${p.key}:${c.cli}`}>
              <span>{t('accounts.needsLoginNotice', { name: p.name, cli: CLI_NAME[c.cli] })}</span>
              <button type="button" className="ui-btn ui-btn--sm" onClick={() => setLogin({ cli: c.cli, accountId: c.id })}>{t('accounts.login')}</button>
            </div>
          )))}
        </div>
      )}

      {dlg && (
        <PopExit><div className="ac-setup-mask" data-pop-scrim="" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close() }}>
          <div className="ac-setup macct-dlg" data-pop="panel" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <h3>{dlg.k === 'add' ? t('accounts.addTitle', { cli: CLI_NAME[dlg.cli] }) : dlg.old === null ? t('accounts.renameDefaultTitle') : t('accounts.renameTitle')}</h3>
            <p className="macct-meta">{dlg.k === 'add' ? t('accounts.addHint') : t('accounts.renameHint')}</p>
            <input
              ref={inputRef}
              className="ui-input"
              value={name}
              maxLength={OWNER_NAME_MAX}
              placeholder={t('accounts.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (isCommitEnter(e)) void submit(); else if (e.key === 'Escape') close() }}
            />
            {dlg.k === 'add' && (
              <label className="macct-decl">
                {/* 「我确认这是本人账号」是确认勾，不是开关：.ui-check */}
                <input type="checkbox" className="ui-check" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                <span>{t('accounts.declare')}</span>
              </label>
            )}
            {err && <p role="alert" className="macct-err">{err}</p>}
            <div className="macct-act">
              <button className="ui-btn" onClick={close} disabled={busy}>{t('accounts.cancel')}</button>
              <button className="ui-btn ui-btn--primary" onClick={() => void submit()} disabled={busy || (dlg.k === 'add' && !name.trim())}>{dlg.k === 'add' ? t('accounts.addGo') : t('accounts.save')}</button>
            </div>
          </div>
        </div></PopExit>
      )}
      {login && (
        <CliSetupPanel
          cliId={login.cli}
          accountId={login.accountId}
          displayName={CLI_NAME[login.cli]}
          from="login"
          onCancel={() => { setLogin(null); refreshLogin() }}
          onDone={() => { setLogin(null); refreshLogin() }}
        />
      )}
    </div>
  )
}
