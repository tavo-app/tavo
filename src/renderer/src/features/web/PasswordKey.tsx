// 网页节点地址栏的钥匙按钮（阶段 D，设计稿样张 1 / 2）：只在 https 顶层页、主文档里有密码框时由 WebView 挂出来。
// 点开列出用户自己 1Password 里这个网站的条目（只有标题），选一个由主进程取密码、写进网页。渲染层从不经手密码：
// 拿到的只有标题和一次性令牌（src/main/web/passwordFill.ts）。状态 → 文案 / 按钮的规则在 passwordKey.ts。
import { useCallback, useEffect, useRef, useState } from 'react'
import { Popover } from '../../ui/Popover'
import { KeyIcon } from '../../ui/Icons'
import { useT } from '../../i18n'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { fillMessageKey, keyPanelOf, type PwAction, type PwStatus } from './passwordKeyModel.ts'

type Account = { ref: string; label: string; source: '1Password' }

export function PasswordKey({ guestRef, host }: { guestRef: { readonly current: number }; host: string }): JSX.Element {
  const guestId = useCallback((): number => guestRef.current, [guestRef])
  const tr = useT()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<PwStatus>('loading')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // 只认最后一次要的列表：换了网站再打开时，上一个网站的账号晚到不能摆到这个网站名下
  const asks = useRef(0)
  const load = useCallback(async (): Promise<void> => {
    const mine = ++asks.current
    setStatus('loading')
    setAccounts([])
    const gid = guestId()
    if (gid < 0) { setStatus('error'); return }
    try {
      const r = await window.api.passwordFill.list(gid)
      if (mine !== asks.current) return
      setStatus(r.status)
      setAccounts(r.accounts)
    } catch {
      if (mine === asks.current) setStatus('error')
    }
  }, [guestId])

  useEffect(() => { if (open) { setMsg(null); void load() } }, [open, load])
  // 换了网站：弹层收起，旧令牌主进程那边已经作废
  useEffect(() => { setOpen(false) }, [host])

  const close = (): void => setOpen(false)
  const pick = async (ref: string): Promise<void> => {
    const gid = guestId()
    if (busy || gid < 0) return
    setBusy(true)
    setMsg(null)
    try {
      const key = fillMessageKey(await window.api.passwordFill.fill(gid, ref))
      if (!key) { close(); return }
      setMsg(tr(key))
      void load() // 令牌是一次性的：失败后换一批新的
    } catch {
      setMsg(tr('web.pw.error'))
    } finally {
      setBusy(false)
    }
  }
  const act = async (a: PwAction): Promise<void> => {
    if (a === 'download') { void window.api.passwordFill.openDownload(); close() }
    else if (a === 'open1p') void window.api.passwordFill.open1Password()
    else if (a === 'retry') void load()
    else if (a === 'connect') {
      const r = await window.api.passwordFill.setAccount(name)
      if (r.ok) void load()
    }
  }

  const panel = keyPanelOf(status, accounts.length)
  const actionLabel: Record<PwAction, string> = { download: tr('web.pw.download'), open1p: tr('web.pw.open1p'), retry: tr('web.pw.retry'), connect: tr('web.pw.connect') }

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="web-pw-key ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost"
        aria-label={tr('web.pw.key')}
        aria-expanded={open}
        data-tip={tr('web.pw.key')}
        data-testid="web-pw-key"
        onClick={() => setOpen((v) => !v)}
      >
        <KeyIcon size={12} />
      </button>
      <Popover anchor={anchor} open={open} onClose={close} side="bottom" keepOnWindowBlur className="web-pw-pop" ariaLabel={tr('web.pw.title', { host })} portalAttrs={{ 'data-testid': 'web-pw-pop', 'data-status': status }}>
        <div className="web-pw-title" data-pop-item style={{ '--i': 0 } as React.CSSProperties}>{tr('web.pw.title', { host })}</div>
        {panel.list && (
          <div className="web-pw-list" role="list">
            {accounts.map((a, i) => (
              <button
                key={a.ref}
                type="button"
                role="listitem"
                className="ui-btn ui-btn--ghost web-pw-item"
                data-pop-item
                style={{ '--i': i + 1 } as React.CSSProperties}
                aria-disabled={busy}
                onClick={() => void pick(a.ref)}
              >
                <span className="web-pw-label">{a.label}</span>
                <span className="ui-chip web-pw-source">{tr('web.pw.source')}</span>
              </button>
            ))}
          </div>
        )}
        {panel.text && <p className="web-pw-text" data-pop-item>{tr(panel.text)}</p>}
        {panel.input && (
          <input
            className="ui-input"
            value={name}
            spellCheck={false}
            autoComplete="off"
            placeholder={tr('web.pw.accountPlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (isCommitEnter(e)) void act('connect') }}
          />
        )}
        {msg && <p className="web-pw-text web-pw-msg" role="status">{msg}</p>}
        {panel.actions.length > 0 && (
          <div className="web-pw-actions">
            {panel.actions.map((a, i) => (
              <button key={a} type="button" className={`ui-btn ui-btn--sm ${i === 0 ? 'ui-btn--primary' : 'ui-btn--ghost'}`} disabled={a === 'connect' && !name.trim()} onClick={() => void act(a)}>{actionLabel[a]}</button>
            ))}
          </div>
        )}
        <p className="web-pw-foot">{tr('web.pw.foot')}</p>
      </Popover>
    </>
  )
}
