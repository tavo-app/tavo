import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DesktopAskView, DesktopState } from '../../shared/desktop'
import { useBubbleMotion } from '../src/ui/motion/useBubbleMotion'
import { VoiceGlow, type VoiceSound } from '../src/features/voice/VoiceGlow'
import { fmtElapsed, splitInterim } from '../src/features/voice/voicePill'
import { ComputerUseIcon, MicIcon } from '../src/ui/Icons'
import { Dango } from '../src/ui/mascot/Dango'
import { SwapText } from '../src/ui/motion/SwapText'
import { useT } from './i18n'

const SETTLE_MS = 500
/** 回答完多久收成一行 */
const READ_MS = 15_000
// 和 DropIsland.tsx 同样的数
const BUB_W = 500
const BUB_TOP = 10
const BUB_PAD = 8

export function Deskbar(): JSX.Element | null {
  const [now, setNow] = useState<{ state: DesktopState; notchW: number } | null>(null)
  const [bubH, setBubH] = useState(58)
  useEffect(() => { const off = window.deskbar.onState(setNow); window.deskbar.ready(); return off }, [])
  const notchW = now?.notchW ?? 0
  // 平时那条岛的宽高，同 Island.tsx
  const barH = notchW ? 38 : 30
  const topW = notchW ? Math.max(382, notchW + 216) : 300
  const width = Math.max(topW, BUB_W + BUB_PAD * 2), height = barH + BUB_TOP + bubH + BUB_PAD
  useLayoutEffect(() => { if (now) window.deskbar.size(width, height, topW, barH) }, [!!now, width, height, topW, barH])
  const tr = useT()
  if (!now) return null
  const s = now.state
  const face = s.phase === 'asking' ? 'wait' : s.phase === 'idle' ? (s.reply ? 'done' : 'idle') : 'run'
  return (
    <div className="isl-root isd dkb" data-stage="compose" data-phase={s.phase} data-ask={s.ask ? 'true' : 'false'}
      style={{ width, height, '--isd-bar': `${barH}px`, '--isd-bub-top': `${barH + BUB_TOP}px` } as React.CSSProperties}>
      <div className="isd-stage">
        <div className={`isl-shell entering ${notchW ? 'pinned' : 'floating'}`} style={{ width: topW, height: barH }} onClick={() => window.deskbar.back()}>
          <div className="isl-toprow" style={{ height: barH }}>
            <div className="isl-ear left">
              <span className={`isl-dango ${face === 'wait' ? 'wait' : face === 'run' ? 'live' : 'idle'}`}><Dango state={face} size={24} pauseWhenBlurred={false} /></span>
              <span className="isl-earlabel dkb-line" role="status"><SwapText text={tr(`desktop.phase.${s.phase}`)} /></span>
            </div>
            {notchW ? <div className="isl-gap" style={{ width: notchW }} /> : <span className="isl-spacer" />}
            <div className="isl-ear right" />
          </div>
        </div>
      </div>
      <Bubble s={s} onSize={setBubH} />
    </div>
  )
}

function Bubble({ s, onSize }: { s: DesktopState; onSize: (h: number) => void }): JSX.Element {
  const tr = useT()
  const ref = useRef<HTMLDivElement>(null)
  const { ask, mic, heard, said, reply } = s
  const [armed, setArmed] = useState(false)
  useEffect(() => { setArmed(false); if (!ask) return; const t = setTimeout(() => setArmed(true), SETTLE_MS); return () => clearTimeout(t) }, [ask?.id])

  // 回答：来了就展开，静下来一阵收成一行；鼠标在上面不收
  const settled = s.phase === 'idle' || s.phase === 'listening'
  const [fresh, setFresh] = useState(false), [hover, setHover] = useState(false)
  useEffect(() => {
    if (!reply) { setFresh(false); return }
    setFresh(true)
    if (!settled) return
    const t = setTimeout(() => setFresh(false), READ_MS)
    return () => clearTimeout(t)
  }, [reply, settled])

  const sound = useRef<VoiceSound>({ level: 0, bands: [] })
  useEffect(() => window.deskbar.onLevel((v) => { sound.current = v }), [])
  const [secs, setSecs] = useState(0)
  useEffect(() => {
    if (!mic) return
    setSecs(0)
    const t0 = Date.now()
    const timer = window.setInterval(() => setSecs(Math.floor((Date.now() - t0) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [mic])

  // 正在说的那几个字：新长出来的尾巴淡入
  const prev = useRef('')
  const [same, tail] = splitInterim(prev.current, heard)
  useEffect(() => { prev.current = heard }, [heard])

  useBubbleMotion(ref, { from: null, leaving: null, onSize })

  // 小字那行：平时是哪段对话；它答了，就换成你问的那句，好对上
  const answered = !heard && !!reply && !!said
  const stop = tr('desktop.bar.stopAria')
  return (
    <div className="isd-bub" ref={ref} {...(mic ? { 'data-voice-rec': '' } : {})} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <VoiceGlow on={mic} sound={() => sound.current} />
      <span className="isd-file"><ComputerUseIcon size={20} aria-hidden="true" /></span>
      {ask ? <Ask ask={ask} /> : (
        <button type="button" className="isd-mid dkb-talk" aria-label={tr('desktop.bar.back')} onClick={() => window.deskbar.back()}>
          <span className="isd-to">
            {answered ? <b className="dkb-said">{tr('desktop.bar.said', { text: said })}</b> : <><b>{s.title}</b>{mic && <span>{tr('desktop.bar.auto')}</span>}</>}
            <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" /></svg>
          </span>
          {heard ? <span className="dkb-text dkb-heard voice-ghost">{same}{tail && <span key={`${same.length}:${heard.length}`} className="voice-fresh">{tail}</span>}</span>
            : reply ? <span className="dkb-text dkb-reply" data-open={fresh || hover ? 'true' : 'false'} role="status">{reply}</span>
              : said ? <span className="dkb-text dkb-said">{said}</span>
                : <span className="dkb-text dkb-hint">{tr(mic ? 'desktop.bar.speak' : 'desktop.bar.type')}</span>}
        </button>
      )}
      {/* 样子就是语音胶囊：在录时是「麦克风 · 计时 · 停止」，没在录时只剩停止。点哪都是停止操作电脑，麦克风跟着关 */}
      <span className="voice-ctl inline">
        <button type="button" className={`voice-btn dkb-stop${mic ? ' rec' : ''}`} aria-label={stop} title={stop} onClick={() => window.deskbar.stop()}>
          <span className="voice-mic"><MicIcon size={16} /><i className="dkb-square" aria-hidden="true" /></span>
          <span className="voice-time" aria-hidden={!mic}>{fmtElapsed(secs)}</span>
          <span className="voice-stop" aria-hidden="true"><i /></span>
        </button>
      </span>
      {ask && <div className="dkb-acts">
        <button type="button" className="isl-btn dkb-choice" onClick={() => window.deskbar.answer(ask.id, false)}>{tr('desktop.ask.no')}</button>
        <button type="button" className="isl-btn primary dkb-choice" disabled={!armed} onClick={() => window.deskbar.answer(ask.id, true)}>{tr('desktop.ask.yes')}</button>
      </div>}
    </div>
  )
}

function Ask({ ask: a }: { ask: DesktopAskView }): JSX.Element {
  const tr = useT()
  const { target } = a
  const what = a.action === 'key' ? tr('desktop.ask.key', { keys: a.keys ?? '' })
    : a.action === 'open' ? tr('desktop.ask.open', { target })
      : a.action === 'drag' ? (!target ? tr('desktop.ask.dragPoint') : a.to && a.to !== target ? tr('desktop.ask.dragTo', { target, to: a.to }) : tr('desktop.ask.drag', { target }))
        : target ? tr('desktop.ask.click', { target }) : tr(a.why === 'point' ? 'desktop.ask.point' : 'desktop.ask.unlabelled')
  return (
    <span className="isd-txt dkb-ask" role="alert">
      <b>{what}</b>
      <small>{a.action === 'open' ? a.window : a.window ? `${a.app} · ${a.window}` : a.app}</small>
    </span>
  )
}
