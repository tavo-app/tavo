// 第一次操作电脑的通知卡（2026-12-21）：和 CLI 更新、语音模型同一个角落、同一套样式（.cliupd-*）。
// 一次只说一样：下组件 → 辅助功能 → 录屏 → 重开 → 可以开始。补上了自动跳到下一样；**绝不自己开始**，最后由用户点「开始」。
// 「稍后」与收起都进标题栏状态列表（notify/noticeTray.ts），在那儿往下走也不自己弹回来；再点一次「操作电脑」就回来。
// 系统设置只在用户点了「去打开」才打开；重开 TAVO 由用户自己来（可能有 AI 正在干活）。
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import { CheckIcon, CloseIcon, ComputerUseIcon, MinimizeIcon, RefreshIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { RootMark } from '../../ui/RootMark'
import { usePresence } from '../../ui/usePresence'
import { useTuckedNotices, type TrayKind } from '../notify/noticeTray'
import { flyToTray } from '../notify/trayFlight'
import { CliUpdateProgress } from '../workspace/CliUpdateProgress'
import { cliDisplayPct } from '../workspace/cliUpdateView'
import { beginDesktop, refreshDesktop, useDesktop, wireDesktop } from './desktopStore'
import { desktopNoticeKind, type DesktopNoticeKind } from './desktopView'

const POLL_MS = 1500
const tone = (k: DesktopNoticeKind): TrayKind => k === 'downloading' || k === 'ready' || k === 'failed' ? k : k === 'blocked' ? 'failed' : 'available'
function icon(k: DesktopNoticeKind): JSX.Element {
  if (tone(k) === 'failed') return <SemanticIcon kind="warning" size={16} />
  if (k === 'downloading') return <RefreshIcon size={16} aria-hidden="true" />
  if (k === 'ready') return <CheckIcon size={16} aria-hidden="true" />
  return <ComputerUseIcon size={16} aria-hidden="true" />
}

export function DesktopNotice(): JSX.Element | null {
  const tr = useT()
  const state = useDesktop(s => s.state)
  const notice = useDesktop(s => s.notice)
  const [tucked, setTucked] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  useEffect(wireDesktop, [])
  const kind = state && notice ? desktopNoticeKind(state, notice.why) : null
  // 又点了一次「操作电脑」：卡回来
  useEffect(() => { setTucked(false) }, [notice])
  useEffect(() => {
    if (tucked || (kind !== 'accessibility' && kind !== 'screen')) return
    const t = setInterval(() => void refreshDesktop(), POLL_MS)
    return () => clearInterval(t)
  }, [kind, tucked])
  const last = useRef<{ kind: DesktopNoticeKind; received: number; total: number; error?: string; status?: number } | null>(null)
  if (kind && state) last.current = { kind, received: state.component.received, total: state.component.total, error: state.component.error, status: state.component.status }
  const { mounted, dataState, onAnimationEnd } = usePresence(!!kind && !tucked)
  const wantFocus = useRef(false)
  const takeFocus = (el: HTMLButtonElement | null): void => { if (el && wantFocus.current) { wantFocus.current = false; el.focus({ preventScroll: true }) } }
  const close = (): void => { useDesktop.setState({ notice: null }); if (last.current?.kind === 'failed') void window.api.desktop.downloadCancel() }
  const tuck = (): void => { flyToTray(card.current); setTucked(true) }
  const got = state?.component
  useTuckedNotices('desktop', kind && tucked ? [{
    id: 'desktop', kind: tone(kind), icon: icon(kind), title: tr(`desktop.notice.${kind}`),
    note: kind === 'downloading' && got && got.received < got.total ? `${cliDisplayPct(got.received, got.total)}%` : undefined,
    // 收着的时候不去查权限，请回来先查一次
    open: () => { wantFocus.current = true; setTucked(false); void refreshDesktop() }, drop: kind === 'downloading' ? undefined : close
  }] : [])
  if (!mounted || !last.current) return null

  const { kind: k, received, total, error, status } = last.current
  const mb = Math.round(total / (1024 * 1024))
  const title = tr(`desktop.notice.${k}`)
  const sub = k === 'failed' ? tr(`desktop.notice.err.${(error ?? 'network') as 'network'}`, { status: status ?? '' }) : tr(`desktop.notice.${k}Sub`, { mb })
  const later = <button type="button" className="ui-btn ui-btn--ghost" data-desk="later" title={tr('status.tray.tuck')} onClick={tuck}>{tr('settings.cliUpdates.notice.later')}</button>
  return (
    <div ref={card} className="cliupd-notice" role="status" data-pop data-side="top" data-state={dataState} onAnimationEnd={onAnimationEnd} data-desktop-notice={k}>
      <RootMark name="desktop-notice" />
      <div className="cliupd-head">
        <span className="cliupd-ic" data-kind={tone(k)}><SwapIcon id={tone(k)}>{icon(k)}</SwapIcon></span>
        <div className="cliupd-txt">
          <div className="cliupd-title"><SwapText text={title} /></div>
          <div className="cliupd-sub"><SwapText text={sub} /></div>
        </div>
        {k === 'downloading'
          ? <button key="min" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-desk="minimize" aria-label={tr('status.tray.tuck')} title={tr('status.tray.tuck')} onClick={tuck}><MinimizeIcon /></button>
          : <button key="x" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-desk="close" aria-label={tr('settings.cliUpdates.notice.close')} onClick={close}><CloseIcon size={12} aria-hidden="true" /></button>}
      </div>
      <MotionDisclosure open={k === 'downloading'} id="desktop-notice-progress">
        <CliUpdateProgress progress={{ received, total }} label={title} note={null} />
      </MotionDisclosure>
      <div className="cliupd-acts">
        {k === 'downloading' && <button type="button" className="ui-btn ui-btn--ghost" data-desk="cancel" onClick={() => { close(); void window.api.desktop.downloadCancel() }}>{tr('settings.cliUpdates.cancel')}</button>}
        {(k === 'available' || k === 'failed') && <>{later}
          <button type="button" className="ui-btn ui-btn--primary" data-desk="download" onClick={() => void window.api.desktop.download()}>{tr(k === 'failed' ? 'settings.cliUpdates.retry' : 'desktop.notice.download')}</button></>}
        {(k === 'accessibility' || k === 'screen') && <>{later}
          <button type="button" className="ui-btn ui-btn--primary" data-desk="open" onClick={() => void window.api.desktop.openPermission(k)}>{tr('desktop.notice.open')}</button></>}
        {k === 'ready' && <button type="button" className="ui-btn ui-btn--primary" data-desk="start" onClick={() => { if (notice) void beginDesktop(notice.key) }}>{tr('desktop.notice.start')}</button>}
        {(k === 'restart' || k === 'busy' || k === 'session' || k === 'blocked') && <button type="button" className="ui-btn ui-btn--ghost" data-desk="ok" onClick={close}>{tr('desktop.notice.ok')}</button>}
      </div>
    </div>
  )
}
