import { useEffect, useRef, useState } from 'react'
import type { VoiceModelState } from '../../../../shared/voiceModel'
import { useT } from '../../i18n.ts'
import { CheckIcon, CloseIcon, MicIcon, MinimizeIcon, RefreshIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { SwapText } from '../../ui/motion/SwapText'
import { SemanticIcon } from '../../ui/SemanticIcons'
import { RootMark } from '../../ui/RootMark'
import { usePresence } from '../../ui/usePresence'
import { useTuckedNotices } from '../notify/noticeTray'
import { flyToTray } from '../notify/trayFlight'
import { CliUpdateProgress } from '../workspace/CliUpdateProgress'
import { cliDisplayPct, cliEtaSeconds, type CliEtaStart } from '../workspace/cliUpdateView'
import { onVoiceModelAsk, voiceStarter } from './voiceModelAsk'
import { voiceModelKind, type VoiceModelKind } from './voiceModelView'

function statusIcon(kind: VoiceModelKind): JSX.Element {
  if (kind === 'failed') return <SemanticIcon kind="warning" size={16} />
  if (kind === 'downloading') return <RefreshIcon size={16} aria-hidden="true" />
  if (kind === 'ready') return <CheckIcon size={16} aria-hidden="true" />
  return <MicIcon size={16} aria-hidden="true" />
}

export function VoiceModelNotice(): JSX.Element | null {
  const tr = useT()
  const [state, setState] = useState<VoiceModelState | null>(null)
  const [asked, setAsked] = useState(false)
  /** 这一回收起了（换了状态或再点麦克风就重新出） */
  const [closed, setClosed] = useState(false)
  const [tucked, setTucked] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const [canStart, setCanStart] = useState(false)
  const phase = useRef<VoiceModelState['phase'] | null>(null)
  useEffect(() => {
    let alive = true
    const take = (s: VoiceModelState): void => {
      if (!alive) return
      if (phase.current !== s.phase) setClosed(false)
      phase.current = s.phase; setState(s)
    }
    const off = window.api.stt.onModelState(take)
    const offAsk = onVoiceModelAsk(on => {
      setCanStart(!!voiceStarter())
      if (!on) return
      setAsked(true); setClosed(false); setTucked(false)
      void window.api.stt.modelStatus().then(take).catch(() => {})
    })
    // 后开的窗口：正在下就接着显示；早就下好的、早先失败的不翻旧账
    void window.api.stt.modelStatus().then(s => { if (phase.current === null && s.phase === 'downloading') take(s) }).catch(() => {})
    return () => { alive = false; off(); offAsk() }
  }, [])

  const kind = state && !closed ? voiceModelKind(state, asked) : null
  const last = useRef<{ kind: VoiceModelKind; state: VoiceModelState } | null>(null)
  if (kind && state) last.current = { kind, state }
  const { mounted, dataState, onAnimationEnd } = usePresence(!!kind && !tucked)
  const wantFocus = useRef(false)
  const takeFocus = (el: HTMLButtonElement | null): void => { if (el && wantFocus.current) { wantFocus.current = false; el.focus({ preventScroll: true }) } }

  const downloading = kind === 'downloading'
  const received = downloading ? state!.received : undefined, total = downloading ? state!.total : undefined
  const etaStart = useRef<CliEtaStart | null>(null)
  const [eta, setEta] = useState<number | null>(null)
  useEffect(() => {
    if (!received) { etaStart.current = null; setEta(null); return }
    const now = performance.now()
    if (!etaStart.current || received < etaStart.current.received) etaStart.current = { at: now, received }
    setEta(cliEtaSeconds(etaStart.current, now, received, total))
  }, [received, total])

  const run = (p: Promise<VoiceModelState>): void => { void p.catch(() => {}) }
  const close = (): void => {
    setClosed(true); setAsked(false); setTucked(false)
    if (last.current?.kind === 'failed') run(window.api.stt.modelCancel())
  }
  const tuck = (): void => { flyToTray(card.current); setTucked(true) }
  const pct = state && downloading && state.received < state.total ? cliDisplayPct(state.received, state.total) : undefined
  useTuckedNotices('voice', kind && tucked ? [{
    id: 'voice', kind, icon: statusIcon(kind), title: tr(`shell.voice.model.${kind}`), note: pct === undefined ? undefined : `${pct}%`,
    open: () => { wantFocus.current = true; setTucked(false) }, drop: kind === 'downloading' ? undefined : close
  }] : [])

  if (!mounted || !last.current) return null
  const { kind: k, state: s } = last.current
  const begin = (): void => { close(); voiceStarter()?.() }
  const mb = Math.round(s.total / (1024 * 1024))
  const sub = k === 'available' ? tr('shell.voice.model.askSub', { mb })
    : k === 'downloading' ? tr('shell.voice.model.downSub')
      : k === 'ready' ? tr('shell.voice.model.readySub')
        : tr(`shell.voice.model.err.${s.error ?? 'network'}`, { status: s.status ?? '' })
  const title = tr(`shell.voice.model.${k}`)
  return (
    <div ref={card} className="cliupd-notice" role="status" data-pop data-side="top" data-state={dataState} onAnimationEnd={onAnimationEnd} data-voice-model={k}>
      <RootMark name="voice-model" />
      <div className="cliupd-head">
        <span className="cliupd-ic" data-kind={k}><SwapIcon id={k}>{statusIcon(k)}</SwapIcon></span>
        <div className="cliupd-txt">
          <div className="cliupd-title"><SwapText text={title} /></div>
          <div className="cliupd-sub"><SwapText text={sub} /></div>
        </div>
        {k === 'downloading'
          ? <button key="min" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-vm="minimize" aria-label={tr('status.tray.tuck')} title={tr('status.tray.tuck')} onClick={tuck}><MinimizeIcon /></button>
          : <button key="x" ref={takeFocus} type="button" className="ui-btn ui-btn--icon ui-btn--sm cliupd-x" data-vm="close" aria-label={tr('settings.cliUpdates.notice.close')} onClick={close}><CloseIcon size={12} aria-hidden="true" /></button>}
      </div>
      <MotionDisclosure open={k === 'downloading'} id="voice-model-progress">
        <CliUpdateProgress progress={{ received: s.received, total: s.total }} label={title} note={downloading && eta !== null ? tr('settings.cliUpdates.left', { s: eta }) : null} />
      </MotionDisclosure>
      <div className="cliupd-acts">
        {k === 'downloading' && <button type="button" className="ui-btn ui-btn--ghost" data-vm="cancel" onClick={() => { setAsked(false); run(window.api.stt.modelCancel()) }}>{tr('settings.cliUpdates.cancel')}</button>}
        {(k === 'available' || k === 'failed') && <>
          <button type="button" className="ui-btn ui-btn--ghost" data-vm="later" title={tr('status.tray.tuck')} onClick={tuck}>{tr('settings.cliUpdates.notice.later')}</button>
          <button type="button" className="ui-btn ui-btn--primary" data-vm="download" onClick={() => run(window.api.stt.modelDownload())}>{tr(k === 'failed' ? 'settings.cliUpdates.retry' : 'shell.voice.model.download')}</button>
        </>}
        {k === 'ready' && (canStart
          ? <button type="button" className="ui-btn ui-btn--primary" data-vm="start" onClick={begin}>{tr('shell.voice.model.start')}</button>
          : <button type="button" className="ui-btn ui-btn--ghost" data-vm="ok" onClick={close}>{tr('shell.voice.model.ok')}</button>)}
      </div>
    </div>
  )
}
