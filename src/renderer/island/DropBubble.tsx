// 选好对话之后那个单独的气泡（2026-12-21）：不长在岛上，悬在岛下面，弹出来就开始听。
// 录音在主窗口做（features/voice/islandVoice.ts），这里只画字、胶囊和底部的光，样子直接用产品的 voice.css。
import { useEffect, useRef, useState } from 'react'
import { useT } from './i18n.ts'
import { type DropView, type DropVoice } from '../../shared/islandDrop.ts'
import { fmtElapsed } from '../src/features/voice/voicePill'
import { VoiceGlow } from '../src/features/voice/VoiceGlow'
import { StatusDangoView } from '../src/features/status/StatusDangoView'
import { MicIcon } from '../src/ui/Icons'
import '../src/features/voice/voice.css'
import { filesText } from './DropPicker.tsx'
import { DropFile } from './DropFile.tsx'
import { SpokenField } from './SpokenField.tsx'
import { useBubbleMotion } from '../src/ui/motion/useBubbleMotion'
import type { SpokenText } from './useSpokenText.ts'

export function DropBubble({ view, voice, spoken, leaving, from, onSize, onBack }: {
  view: DropView
  voice: DropVoice
  /** 框里的字：说的和改的都在这一份里 */
  spoken: SpokenText
  leaving: 'up' | 'fade' | null
  /** 选中的那一格在页面里的位置：气泡从那里弹出来 */
  from: DOMRect | null
  onSize: (h: number) => void
  onBack: () => void
}): JSX.Element {
  const tr = useT()
  const ref = useRef<HTMLDivElement>(null)
  const target = view.target
  const done = view.stage === 'receipt'
  const { listening } = spoken
  const sending = view.stage === 'sending' || spoken.waiting
  const rec = voice.phase === 'recording'
  const name = target ? target.name || target.projectName : ''

  useBubbleMotion(ref, { from, leaving, onSize })

  const [secs, setSecs] = useState(0)
  useEffect(() => {
    if (!rec) return
    setSecs(0)
    const t0 = Date.now()
    const timer = window.setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [rec])

  const { mic, send } = spoken
  const sendLabel = tr(target?.how === 'queue' ? 'island.drop.sendQueued' : 'island.drop.send')
  const micLabel = tr(listening ? 'island.drop.micStop' : 'island.drop.mic')
  const problem = view.error ?? (voice.phase === 'error' ? voice.error || tr('island.drop.micFailed') : '')
  const hint = tr(voice.phase === 'starting' ? 'island.drop.micStarting' : voice.phase === 'downloading' ? 'island.drop.micLoading' : 'island.drop.speak')

  if (done && view.receipt) {
    const sub = [view.receipt === 'started' && target?.name ? target.projectName : target?.name ? target.projectName : '', filesText(view, tr), view.receipt === 'queued' ? tr('island.drop.done.wait') : ''].filter(Boolean).join(' · ')
    return (
      <div className="isd-bub done" ref={ref} role="status">
        <StatusDangoView state="running" size={28} label={tr('status.icon.running')} />
        <span className="isd-txt"><b>{tr(`island.drop.done.${view.receipt}`, { name })}</b><small>{sub}</small></span>
        <svg className="isd-ok" viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
      </div>
    )
  }
  return (
    <div className={`isd-bub${sending ? ' sending' : ''}`} ref={ref} {...(rec ? { 'data-voice-rec': '' } : {})}>
      <VoiceGlow on={rec} sound={() => voice} />
      <DropFile view={view} />
      <div className="isd-mid">
        <div className="isd-top">
        <button className="isd-to" title={tr('island.drop.change')} disabled={sending} onClick={onBack}>
          <b>{name}</b>
          {target && <span>{tr(`island.drop.how.${target.how}`)}{view.files.some((f) => f.inPlace) && ` · ${tr('island.drop.inPlace')}`}</span>}
          <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" /></svg>
        </button>
        {spoken.tidied && !sending && <button className="isd-to isd-raw" onMouseDown={(e) => e.preventDefault()} onClick={spoken.restore}>{tr('island.drop.restore')}</button>}
        </div>
        <SpokenField spoken={spoken} disabled={sending} hint={listening ? hint : tr('island.drop.say')} label={tr('island.drop.sayLabel')} />
        {problem && !listening && <div className="isd-err" role="alert">{problem}</div>}
      </div>
      <span className="voice-ctl inline">
        <button className={`voice-btn${rec ? ' rec' : ''}${voice.phase === 'starting' || voice.phase === 'downloading' ? ' init' : ''}`} aria-label={micLabel} title={micLabel} disabled={sending || voice.phase === 'finishing'} onClick={() => mic(!listening)}>
          <span className="voice-mic">{voice.phase === 'starting' || voice.phase === 'downloading' ? <i className="voice-spin" /> : <MicIcon size={16} />}</span>
          <span className="voice-time">{fmtElapsed(secs)}</span>
          <span className="voice-stop" aria-hidden="true"><i /></span>
        </button>
      </span>
      <button className="isd-send" aria-label={sendLabel} title={sendLabel} disabled={sending} onClick={send}>
        {sending ? <i className="voice-spin" /> : <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>}
      </button>
      {!sending && <button className="isd-close" aria-label={tr('island.drop.cancel')} title={tr('island.drop.cancel')} onClick={() => window.island.drop?.({ op: 'cancel' })}>
        <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>}
    </div>
  )
}
