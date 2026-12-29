import { useEffect, useRef, useState } from 'react'
import { cliNoticeKind, cliNotices, cliProgressView, type CliNotice, type CliNoticeKind, type CliUpdateRow, type CliUpdateSnapshot, type UpdatableCli } from '../../../../shared/cliUpdates'
import { shouldShowFirstRunChoice } from '../../../../shared/firstRunChoice'
import { useT } from '../../i18n.ts'
import { usePrefsLive } from '../../prefsLive'
import { CheckIcon, CloseIcon, InfoIcon, MinimizeIcon, RefreshIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { usePresence } from '../../ui/usePresence'
import { useTuckedNotices } from '../notify/noticeTray'
import { flyToTray } from '../notify/trayFlight'
import { CliUpdateProgress } from './CliUpdateProgress'
import { useStore } from '../../store'
import { CLI_UPDATE_NAMES, cliDisplayPct, cliEtaSeconds, cliNoticeGateNext, type CliEtaStart, type CliNoticeGate } from './cliUpdateView'

const TITLES = {
  available: 'settings.cliUpdates.notice.availTitle', downloading: 'settings.cliUpdates.notice.downTitle',
  ready: 'settings.cliUpdates.notice.readyTitle', failed: 'settings.cliUpdates.notice.failTitle'
} as const
const versionsOf = ({ row, kind }: CliNotice): string | null => {
  const target = kind === 'ready' ? row.pending : row.latest
  return row.current && target ? `${row.current} → ${target}` : null
}
const pctOf = (row: CliUpdateRow): number | undefined =>
  row.phase === 'downloading' && row.progress && !cliProgressView(row.progress).verifying ? cliDisplayPct(row.progress.received, row.progress.total) : undefined

function statusIcon(kind: CliNoticeKind): JSX.Element {
  if (kind === 'failed') return <SemanticIcon kind="warning" size={16} />
  if (kind === 'downloading') return <RefreshIcon size={16} aria-hidden="true" />
  if (kind === 'ready') return <CheckIcon size={16} aria-hidden="true" />
  return <InfoIcon size={16} aria-hidden="true" />
}

export function CliUpdateNotice(): JSX.Element | null {
  const tr = useT()
  const prefs = usePrefsLive()
  const [rows, setRows] = useState<CliUpdateSnapshot>([])
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [tucked, setTucked] = useState<ReadonlySet<UpdatableCli>>(() => new Set())
  // 从状态列表请回来的那家
  const [open, setOpen] = useState<UpdatableCli | null>(null)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    const off = window.api.cliUpdates.onChange(s => { if (alive) setRows(s) })
    void window.api.cliUpdates.get().then(s => { if (alive) setRows(s) }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  // 「这次运行里收起」只管当下这一回：那一回结束（不再进行中 / 不再是失败）就忘掉，下一回更新照常出卡
  useEffect(() => {
    setHidden(prev => {
      let next: Set<string> | null = null
      for (const row of rows) {
        const working = row.phase === 'checking' || row.phase === 'downloading'
        for (const [kind, still] of [['downloading', working], ['failed', row.phase === 'failed']] as const) {
          const key = `${row.id}:${kind}`
          if (!still && prev.has(key)) { next ??= new Set(prev); next.delete(key) }
        }
      }
      return next ?? prev
    })
    // 这一家没事可说了：收没收过、请没请回来都从头算
    const over = rows.filter(row => !cliNoticeKind(row)).map(row => row.id)
    setTucked(prev => over.some(id => prev.has(id)) ? new Set([...prev].filter(id => !over.includes(id))) : prev)
    setOpen(prev => prev && over.includes(prev) ? null : prev)
  }, [rows])

  const firstRunOpen = useStore(s => s.firstRunOpen)
  const onboarding = !prefs || shouldShowFirstRunChoice(prefs) || firstRunOpen !== null
  const [gate, setGate] = useState<CliNoticeGate>('open')
  useEffect(() => {
    if (!prefs) return
    setGate(g => cliNoticeGateNext(g, onboarding ? 'onboarding-open' : 'onboarding-closed'))
  }, [prefs, onboarding])
  useEffect(() => {
    if (gate !== 'waiting') return
    // 只认真人的按键 / 点击（isTrusted）；引导自己落地起步项目时程序派发的事件不算
    const act = (e: Event): void => { if (e.isTrusted) setGate(g => cliNoticeGateNext(g, 'user-act')) }
    window.addEventListener('pointerdown', act, true)
    window.addEventListener('keydown', act, true)
    return () => { window.removeEventListener('pointerdown', act, true); window.removeEventListener('keydown', act, true) }
  }, [gate])

  const quiet = onboarding || gate !== 'open'
  const all = cliNotices(quiet ? [] : rows, { hidden, tucked, open })
  const hit = all.card
  // 退场动画那一小段还要画着上一张的内容
  const lastHit = useRef<CliNotice | null>(null)
  if (hit) lastHit.current = hit
  const shown = hit ?? lastHit.current
  const { mounted, dataState, onAnimationEnd } = usePresence(!!hit)

  // 从状态列表请回来的：把焦点交给卡上的按钮（键盘用户不丢焦点）
  const wantFocus = useRef(false)
  const takeFocus = (el: HTMLButtonElement | null): void => {
    if (el && wantFocus.current) { wantFocus.current = false; el.focus({ preventScroll: true }) }
  }

  // 「剩余约 N 秒」：用收到的进度样本估，样本不够 / 没有总量就不显示
  const downloading = hit?.kind === 'downloading' && hit.row.phase === 'downloading'
  const progress = downloading ? hit.row.progress : undefined
  const lastProgress = useRef<CliUpdateRow['progress']>(undefined)
  if (progress) lastProgress.current = progress
  const etaStart = useRef<CliEtaStart | null>(null)
  const [eta, setEta] = useState<number | null>(null)
  const received = progress?.received, total = progress?.total
  useEffect(() => {
    if (received === undefined) { etaStart.current = null; setEta(null); return }
    const now = performance.now()
    if (!etaStart.current || received < etaStart.current.received) etaStart.current = { at: now, received }
    setEta(cliEtaSeconds(etaStart.current, now, received, total))
  }, [received, total])

  const api = window.api.cliUpdates
  const send = (run: () => Promise<CliUpdateSnapshot>): void => { void run().then(setRows).catch(() => {}) }
  const without = (id: UpdatableCli) => (prev: ReadonlySet<UpdatableCli>): ReadonlySet<UpdatableCli> => new Set([...prev].filter(x => x !== id))
  const drop = ({ row, kind }: CliNotice): void => {
    setOpen(null)
    if (kind === 'available' || kind === 'ready') send(() => api.dismiss(row.id, true))
    else setHidden(prev => new Set(prev).add(`${row.id}:${kind}`))
  }
  const tuck = ({ row, kind }: CliNotice): void => {
    flyToTray(card.current)
    setOpen(null); setTucked(prev => new Set(prev).add(row.id))
    // 记到盘上之后就按版本号算，这次运行里那条可以放手：再出新版本照常弹
    if (kind === 'available' || kind === 'ready') void api.dismiss(row.id).then(s => { setRows(s); setTucked(without(row.id)) }).catch(() => {})
  }
  useTuckedNotices('cli', all.tucked.map(n => {
    const pct = pctOf(n.row)
    return {
      id: n.row.id, kind: n.kind, icon: statusIcon(n.kind), title: tr(TITLES[n.kind], { name: CLI_UPDATE_NAMES[n.row.id] }),
      note: n.kind !== 'downloading' ? versionsOf(n) ?? undefined : pct === undefined ? undefined : `${pct}%`,
      open: () => { wantFocus.current = true; setTucked(without(n.row.id)); setOpen(n.row.id) },
      drop: n.kind === 'downloading' ? undefined : () => drop(n)
    }
  }))

  if (!mounted || !shown) return null
  const { row, kind } = shown
  const name = CLI_UPDATE_NAMES[row.id]
  const verifying = cliProgressView(row.progress).verifying
  const versions = versionsOf(shown)
  const title = tr(TITLES[kind], { name })
  const sub = kind === 'available' ? tr('settings.cliUpdates.notice.availSub')
    : kind === 'ready' ? tr('settings.cliUpdates.notice.readySub')
      : kind === 'failed' ? row.error ?? ''
        : tr(row.phase === 'checking' ? 'settings.cliUpdates.notice.checkSub' : verifying ? 'settings.cliUpdates.notice.verifySub' : 'settings.cliUpdates.notice.downSub')
  return (
    <div ref={card} className="cliupd-notice" role="status" data-pop data-side="top" data-state={dataState} onAnimationEnd={onAnimationEnd}
      data-cliupd-notice={kind} data-cliupd-id={row.id}>
      <div className="cliupd-head">
        <span className="cliupd-ic" data-kind={kind}><SwapIcon id={kind}>{statusIcon(kind)}</SwapIcon></span>
        <div className="cliupd-txt">
          <div className="cliupd-title"><SwapText text={title} /></div>
          <div className="cliupd-sub"><SwapText text={sub} /></div>
        </div>
        {kind === 'downloading'
          ? <button key="minimize" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-cliupd="minimize"
              aria-label={tr('status.tray.tuck')} title={tr('status.tray.tuck')} onClick={() => tuck(shown)}>
              <MinimizeIcon />
            </button>
          : <button key="close" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-cliupd="close" aria-label={tr('settings.cliUpdates.notice.close')} onClick={() => drop(shown)}>
              <CloseIcon size={12} aria-hidden="true" />
            </button>}
      </div>
      {versions ? <div className="cliupd-vers" data-cliupd-versions>{versions}</div> : null}
      <MotionDisclosure open={!!downloading} id={`cliupd-notice-progress-${row.id}`}>
        <CliUpdateProgress progress={progress ?? lastProgress.current} label={tr('settings.cliUpdates.notice.downTitle', { name })}
          note={downloading && eta !== null ? tr('settings.cliUpdates.left', { s: eta }) : null} />
      </MotionDisclosure>
      <div className="cliupd-acts">
        {kind === 'available' && <>
          <button type="button" className="ui-btn ui-btn--ghost" data-cliupd="later" title={tr('status.tray.tuck')} onClick={() => tuck(shown)}>{tr('settings.cliUpdates.notice.later')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-cliupd="update" onClick={() => send(() => api.update(row.id))}>{tr('settings.cliUpdates.updateNow')}</button>
        </>}
        {kind === 'downloading' && <button type="button" className="ui-btn ui-btn--ghost" data-cliupd="cancel" onClick={() => send(() => api.cancel(row.id))}>{tr('settings.cliUpdates.cancel')}</button>}
        {kind === 'ready' && <>
          <button type="button" className="ui-btn ui-btn--ghost" data-cliupd="later" title={tr('status.tray.tuck')} onClick={() => tuck(shown)}>{tr('settings.cliUpdates.notice.restartLater')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-cliupd="restart" onClick={() => { void api.restart().catch(() => {}) }}>{tr('settings.cliUpdates.restart')}</button>
        </>}
        {kind === 'failed' && <>
          <button type="button" className="ui-btn ui-btn--ghost" data-cliupd="later" title={tr('status.tray.tuck')} onClick={() => tuck(shown)}>{tr('settings.cliUpdates.notice.later')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-cliupd="retry" onClick={() => send(() => api.update(row.id))}>{tr('settings.cliUpdates.retry')}</button>
        </>}
      </div>
    </div>
  )
}
