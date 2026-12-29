// 加入团队弹窗（空间下拉底部「加入团队…」打开）：粘贴邀请链接 + 昵称 → room.join → 显示 6 位安全码 → 等房主批准。
// 「后台等待」/ Esc / 点遮罩只是关掉弹窗，加入请求照常在主进程里等；「不等了」才 room.leave 作废这次加入（P0 语义）。
// 批准后建 peer 空间是宿主的事（TeamSpaceHost：room:joined → syncPeerSpaces → 切过去），这里只报结果。错误码一律经 teamPopoverModel 转人话。
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { useFocusTrap } from '../../ui/useFocusTrap'
import { Notice } from '../../ui/Notice'
import { useRoomStatusSnapshot } from './roomStatusStore.ts'
import { JOIN_RESULT_KEY, errorInfo, joinPhaseOf } from './teamPopoverModel.ts'
import { SasTiles } from './TeamStack'
import './teamspace.css'
import { PopExit } from '../../ui/PopExit'

export function JoinTeamDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const tr = useT()
  const st = useRoomStatusSnapshot()
  const [link, setLink] = useState('')
  const [nick, setNick] = useState('')
  const nickEdited = useRef(false)
  useEffect(() => {
    let cancelled = false
    void window.api.room.profileGet().then((p) => {
      if (!cancelled && !nickEdited.current) setNick((current) => current || p.nick)
    }).catch(() => { /* 没有本机默认称呼不妨碍手动加入 */ })
    return () => { cancelled = true }
  }, [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null) // 错误码；渲染时转人话
  // tunnelId 来自 room:join 的返回（不等状态刷新），「不等了」直接用它 room.leave
  const [started, setStarted] = useState<{ sas: string; tunnelId: string; at: number } | null>(null)
  const phase = started ? joinPhaseOf(st, started.tunnelId, started.at) : null

  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, '[data-autofocus]')
  const busyRef = useRef(busy); busyRef.current = busy
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      // 输入框里的 Esc 也直接关：弹窗里没有需要「先取消输入」的状态；处理中不关（与点遮罩一致）
      e.preventDefault(); e.stopPropagation()
      if (!busyRef.current) onClose()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  const canGo = !busy && !!link.trim() && !!nick.trim()
  const go = async (): Promise<void> => {
    if (!canGo) return
    setBusy(true); setErr(null)
    const at = Date.now()
    try {
      const r = await window.api.room.join(link.trim(), nick.trim())
      if (r.ok) setStarted({ sas: r.sas, tunnelId: r.tunnelId, at })
      else setErr(r.error ?? 'unknown')
    } catch {
      setErr('unknown')
    } finally { setBusy(false) }
  }
  const stop = async (): Promise<void> => {
    const key = started?.tunnelId
    if (!key) return // 防御：没有 tunnelId 时按钮本来就是禁用的
    setBusy(true)
    try { await window.api.room.leave(key) } catch { /* 作废失败也关掉弹窗：主进程那边会在超时后自己收尾 */ } finally { setBusy(false) }
    onClose()
  }
  const onEnter = (e: React.KeyboardEvent): void => {
    if (isCommitEnter(e)) { e.preventDefault(); void go() }
  }
  const info = err ? errorInfo(err) : null

  let body: JSX.Element
  if (!started) {
    body = (
      <>
        <div className="ts-dlg-title" id="ts-join-t">{tr('teamspace.join.title')}</div>
        <div className="confirm-message ts-dlg-msg">{tr('teamspace.join.intro')}</div>
        <input className="ui-input ts-join-input" data-autofocus="" value={link} placeholder="eas-room://join?…" aria-label={tr('teamspace.join.linkAria')} spellCheck={false}
          onChange={(e) => setLink(e.target.value)} onKeyDown={onEnter} />
        <input className="ui-input ts-join-input" value={nick} maxLength={40} placeholder={tr('teamspace.join.namePh')} aria-label={tr('teamspace.join.namePh')}
          onChange={(e) => { nickEdited.current = true; setNick(e.target.value) }} onKeyDown={onEnter} />
        {info && (
          <Notice tone="error" data-team-join-err="">{tr(info.key)}</Notice>
        )}
        <div className="confirm-actions">
          <button type="button" className="ui-btn" onClick={onClose}>{tr('teamspace.join.cancel')}</button>
          <button type="button" className="ui-btn ui-btn--primary" disabled={!canGo} aria-busy={busy || undefined} data-team-action="join" onClick={() => void go()}>
            {info?.action === 'retry' ? tr('teamspace.act.retry') : tr('teamspace.join.go')}
          </button>
        </div>
      </>
    )
  } else if (phase?.p === 'done') {
    body = (
      <>
        <div className="ts-dlg-title" id="ts-join-t">{tr('teamspace.join.title')}</div>
        {phase.result === 'approved'
          ? <div className="confirm-message ts-dlg-msg" role="status" data-team-join-result={phase.result}>{tr(JOIN_RESULT_KEY[phase.result])}</div>
          : <Notice tone="warn" role="status" data-team-join-result={phase.result}>{tr(JOIN_RESULT_KEY[phase.result])}</Notice>}
        <div className="confirm-actions">
          <button type="button" className="ui-btn ui-btn--primary" data-autofocus="" onClick={onClose}>{tr('teamspace.join.ok')}</button>
        </div>
      </>
    )
  } else {
    body = (
      <>
        <div className="ts-dlg-title" id="ts-join-t">{tr('teamspace.join.waitTitle')}</div>
        <div className="confirm-message ts-dlg-msg">{tr('teamspace.join.waitIntro')}</div>
        <SasTiles sas={started.sas} label={tr('teamspace.approve.sas')} />
        <div className="ts-sub ts-wait" role="status"><i className="ts-wait-dot" />{tr('teamspace.join.waiting')}</div>
        <div className="confirm-actions">
          <button type="button" className="ui-btn" disabled={busy || !started.tunnelId} data-team-action="stop-join" onClick={() => void stop()}>{tr('teamspace.join.stop')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-autofocus="" onClick={onClose}>{tr('teamspace.join.hide')}</button>
        </div>
      </>
    )
  }

  return createPortal(
    <PopExit><div className="confirm-overlay" onMouseDown={() => { if (!busy) onClose() }}>
      <div className="confirm-dialog ts-dlg" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ts-join-t" data-team-join="" onMouseDown={(e) => e.stopPropagation()}>
        {body}
      </div>
    </div></PopExit>,
    document.body
  )
}
