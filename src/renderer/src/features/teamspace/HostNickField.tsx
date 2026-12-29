// 本机称呼只写固定 profile IPC；不是房间名或成员身份。失败保留编辑内容，供失焦 / 回车重试。
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { Notice } from '../../ui/Notice'

const NICK_MAX = 24
export function HostNickField(): JSX.Element {
  const t = useT()
  const [nick, setNick] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const edited = useRef(false)
  const saved = useRef<string | null>(null)
  const saving = useRef(false)
  const writeStarted = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    let cancelled = false
    void window.api.room.profileGet().then((p) => {
      if (cancelled || writeStarted.current) return
      saved.current = p.nick
      if (!edited.current) setNick(p.nick)
    }).catch(() => { if (!cancelled && !writeStarted.current) setFailed(true) })
    return () => { cancelled = true; alive.current = false }
  }, [])
  const commit = async (): Promise<void> => {
    // 读默认值还没回来时，未经编辑的 blur / Enter 绝不能把旧称呼清空。
    if (!edited.current || saving.current || nick === saved.current) return
    writeStarted.current = true
    saving.current = true; setBusy(true); setFailed(false)
    try {
      const r = await window.api.room.profileSet(nick)
      if (!alive.current) return
      if (r.ok) { saved.current = r.nick; setNick(r.nick) }
      else setFailed(true)
    } catch { if (alive.current) setFailed(true) }
    finally { saving.current = false; if (alive.current) setBusy(false) }
  }
  const change = (v: string): void => { edited.current = true; setNick(Array.from(v).slice(0, NICK_MAX).join('')) }
  return (
    <div className="ts-host-nick">
      <label className="ts-sub ts-host-nick-label">{t('teamspace.hostNick')}
        <input className="ui-input" data-ts-host-nick="" maxLength={NICK_MAX * 2} value={nick} disabled={busy} aria-busy={busy || undefined}
          aria-describedby="ts-host-nick-hint" onChange={(e) => change(e.target.value)} onBlur={() => void commit()}
          onKeyDown={(e) => { if (isCommitEnter(e) && !e.repeat) { e.preventDefault(); void commit() } }} />
      </label>
      <div className="ts-sub" id="ts-host-nick-hint">{t('teamspace.hostNickHint', { name: nick.trim() || t('teamspace.self') })}</div>
      {failed && <Notice tone="error" data-ts-host-nick-error="">{t('teamspace.hostNickFail')}</Notice>}
    </div>
  )
}
