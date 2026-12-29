// 有手机要连这台电脑时的全局弹窗（A3 定稿 D2）。原来「允许」只在 设置 › 手机连接 页面里，
// 人在画布上干活时看不到，60 秒就过期了。现在任何页面都弹，主进程同时发系统通知（窗口不在前台时）。
//
// 局域网扫码：显示「某某扫了配对码」。在外面绑定：额外显示 6 位安全码 —— 必须和手机上的一样才点允许，
// 这是防「连到冒充的电脑」的那一层（见 docs/账号-A3-在外面绑定设计.html）。
// 这是整套配对里唯一一道**必须由人做**的闸，按钮不设默认焦点、不响应回车：免得手一快就放行。
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PhoneStatus } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { snapshotThenPush, useSubscription } from '../../ui/effects.ts'
import { PopExit } from '../../ui/PopExit'

export function PairRequestHost(): JSX.Element | null {
  const tr = useT()
  const [st, setSt] = useState<PhoneStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [, tick] = useState(0)

  useSubscription(snapshotThenPush(() => window.api.phone.status(), (cb) => window.api.phone.onStatus(cb)), setSt)
  const open = !!st?.claimingName
  // 倒计时：只在弹窗开着时每秒醒一次；到点了主动再问一次状态（过期的那一单界面要收起）
  useEffect(() => {
    if (!open) return
    const t = window.setInterval(() => {
      tick((n) => n + 1)
      if (st?.pairExpiresAt && Date.now() >= st.pairExpiresAt) void window.api.phone.status().then(setSt)
    }, 1000)
    return () => window.clearInterval(t)
  }, [open, st?.pairExpiresAt])

  if (!st || !open) return null
  const left = st.pairExpiresAt ? Math.max(0, Math.ceil((st.pairExpiresAt - Date.now()) / 1000)) : 0
  if (st.pairExpiresAt && left === 0) return null
  const act = async (f: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    try { await f() } finally { setBusy(false); void window.api.phone.status().then(setSt) }
  }

  return createPortal(
    <PopExit><div className="confirm-overlay pairreq-overlay" data-pair-request="">
      <div className="confirm-dialog pairreq" role="alertdialog" aria-modal="true" aria-labelledby="pairreq-t">
        <div className="pairreq-t" id="pairreq-t">{tr('shell.phone.pairReq.title')}</div>
        <div className="confirm-message">
          {st.sas ? tr('shell.phone.pairReq.remote', { name: st.claimingName ?? '' }) : tr('shell.phone.pairReq.lan', { name: st.claimingName ?? '' })}
        </div>
        {st.sas && (
          <>
            <div className="pairreq-sas-t">{tr('shell.phone.pairReq.sasLabel')}</div>
            <div className="pairreq-sas" data-pair-sas={st.sas} aria-label={tr('shell.phone.pairReq.sasLabel')}>
              {st.sas.slice(0, 3)}<span> </span>{st.sas.slice(3)}
            </div>
            <div className="pairreq-note">{tr('shell.phone.pairReq.sasNote')}</div>
          </>
        )}
        <div className="pairreq-left">{tr('shell.phone.pairReq.left', { n: left })}</div>
        <div className="confirm-actions">
          <button className="ghost-btn" disabled={busy} data-pair-action="reject" onClick={() => void act(() => window.api.phone.rejectPair(st.claimId))}>
            {st.sas ? tr('shell.phone.pairReq.mismatch') : tr('shell.phone.pairReq.reject')}
          </button>
          <button className="primary-btn" disabled={busy} data-pair-action="approve" onClick={() => void act(() => window.api.phone.approve(st.claimId))}>
            {st.sas ? tr('shell.phone.pairReq.allowMatch') : tr('shell.phone.pairReq.allow')}
          </button>
        </div>
      </div>
    </div></PopExit>,
    document.body
  )
}
