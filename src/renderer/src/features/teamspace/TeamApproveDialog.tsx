// 批准加入弹窗：**只由用户点「查看」打开**（申请卡 / 状态面板行 / 系统通知 → reviewJoinRequest → 宿主按 teamReview 挂载本组件）。
// 钉住打开时的 reqId：队列里来了别的单不换；那一单过期 / 被处理 / 房间关了 → 就地显示「这一单已失效」，不自动关、不碰别的申请。
// 这是房主放人进来的人工闸：回车不确认、默认聚焦「拒绝」；默认权限「仅查看」。
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { useFocusTrap } from '../../ui/useFocusTrap'
import { Notice } from '../../ui/Notice'
import { useRoomStatusSnapshot } from './roomStatusStore.ts'
import { approveErrorKey, approveStateOf, rovingIndex, type TeamKey } from './teamPopoverModel.ts'
import { AskAvatar, SasTiles } from './TeamStack'
import './teamspace.css'
import { PopExit } from '../../ui/PopExit'

type Role = 'viewer' | 'collab'
const ROLES: readonly Role[] = ['viewer', 'collab']

export function TeamApproveDialog({ spaceId, reqId, onClose }: { spaceId: string; reqId: string; onClose: () => void }): JSX.Element {
  const tr = useT()
  const st = useRoomStatusSnapshot()
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  // 打开那一刻的 reqId 钉死：props 之后再变也不换单
  const [pinned] = useState(reqId)
  const state = approveStateOf(st, spaceId, pinned)
  // 那一单消失前最后一次见到的名字与安全码（失效后标题仍能说清是谁）
  const lastReq = useRef(state.kind === 'live' ? state.req : null)
  if (state.kind === 'live') lastReq.current = state.req
  const [role, setRole] = useState<Role>('viewer')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<TeamKey | null>(null)
  const gone = state.kind === 'gone' || msg === 'teamspace.approve.gone'

  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, '[data-autofocus]')
  // 翻成「已失效」时「拒绝 / 允许」随之卸载：焦点移到「知道了」，别掉到 body
  const okRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (gone) okRef.current?.focus({ preventScroll: true }) }, [gone])
  const radioRefs = useRef<Record<Role, HTMLButtonElement | null>>({ viewer: null, collab: null })
  const busyRef = useRef(busy); busyRef.current = busy
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault(); e.stopPropagation()
      if (!busyRef.current) onClose() // 处理中不关（与点遮罩一致）
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  const act = async (f: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    setBusy(true)
    try {
      const r = await f()
      if (r.ok) { onClose(); return }
      setMsg(approveErrorKey(r.error))
    } catch {
      setMsg('teamspace.err.unknown')
    } finally { setBusy(false) }
  }

  const req = lastReq.current
  const spaceName = space?.name ?? ''
  // 角色分段（单选组）：方向键 / Home / End 切换选中，焦点跟着新选中的那一项（roving tabindex）
  const roleKey = (e: React.KeyboardEvent): void => {
    const i = rovingIndex(ROLES.indexOf(role), ROLES.length, e.key, 'both')
    if (i === null) return
    e.preventDefault()
    const next = ROLES[i]
    setRole(next)
    radioRefs.current[next]?.focus({ preventScroll: true })
  }

  return createPortal(
    <PopExit><div className="confirm-overlay" onMouseDown={() => { if (!busy) onClose() }}>
      <div className="confirm-dialog ts-dlg" ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="ts-approve-t" data-team-approve={pinned} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ts-dhead">
          <AskAvatar size="lg" label={req?.name} />
          <div className="ts-dhead-meta">
            <div className="ts-dlg-title" id="ts-approve-t">{tr('teamspace.approve.title', { name: req?.name ?? '?', space: spaceName })}</div>
            {!gone && <div className="ts-sub">{tr('teamspace.approve.hint')}</div>}
          </div>
        </div>

        {gone ? (
          <>
            <Notice tone="warn" role="alert" data-team-approve-gone="">{tr('teamspace.approve.gone')}</Notice>
            <div className="confirm-actions">
              <button type="button" ref={okRef} className="ui-btn ui-btn--primary" data-autofocus="" onClick={onClose}>{tr('teamspace.approve.ok')}</button>
            </div>
          </>
        ) : (
          <>
            {req && <SasTiles sas={req.sas} label={tr('teamspace.approve.sas')} />}
            <div>
              <div className="ts-sub ts-sub--label" id="ts-approve-can">{tr('teamspace.approve.can')}</div>
              <div className="ts-seg" role="radiogroup" aria-labelledby="ts-approve-can" onKeyDown={roleKey}>
                {ROLES.map((r) => (
                  <button
                    key={r}
                    ref={(el) => { radioRefs.current[r] = el }}
                    type="button"
                    role="radio"
                    aria-checked={role === r}
                    tabIndex={role === r ? 0 : -1}
                    className={`ts-seg-opt${role === r ? ' is-selected' : ''}`}
                    data-team-role={r}
                    onClick={() => setRole(r)}
                  >
                    {tr(r === 'viewer' ? 'teamspace.role.viewer' : 'teamspace.role.collab')}
                  </button>
                ))}
              </div>
            </div>
            {msg && <Notice tone="error" data-team-approve-err={msg}>{tr(msg)}</Notice>}
            <div className="confirm-actions">
              <button type="button" className="ui-btn" data-autofocus="" disabled={busy} data-team-action="reject" onClick={() => void act(() => window.api.room.reject(spaceId, pinned))}>{tr('teamspace.approve.reject')}</button>
              <button type="button" className="ui-btn ui-btn--primary" disabled={busy} aria-busy={busy || undefined} data-team-action="approve" onClick={() => void act(() => window.api.room.approve(spaceId, pinned, role))}>{tr('teamspace.approve.allow')}</button>
            </div>
          </>
        )}
      </div>
    </div></PopExit>,
    document.body
  )
}
