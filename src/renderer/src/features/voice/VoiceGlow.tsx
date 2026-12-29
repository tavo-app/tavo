// 录音时气泡底部那条光（灵动岛的语音气泡、操作电脑的小条共用；主窗口输入框那份由 VoiceButton 命令式挂）。
// 每股一个频带，涨得快、落得慢，和 VoiceButton 同一套数；样子在 voice.css。
import { useEffect, useRef } from 'react'
import { VOICE_BAND_LAYOUT } from './voicePill'

export interface VoiceSound { level: number; bands: number[] }

export function VoiceGlow({ on, sound }: { on: boolean; sound: () => VoiceSound }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const now = useRef(sound)
  now.current = sound
  useEffect(() => {
    const plumes = Array.from(ref.current?.children ?? []) as HTMLElement[]
    if (!on) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { plumes.forEach((el) => { el.style.transform = 'scaleY(0.5)' }); return }
    let raf = 0
    const shown = plumes.map(() => 0)
    const frame = (): void => {
      const { level, bands } = now.current()
      plumes.forEach((el, i) => {
        const target = level * (0.3 + 0.7 * (bands[VOICE_BAND_LAYOUT[i]] ?? 0))
        shown[i] += (target - shown[i]) * (target > shown[i] ? 0.3 : 0.07)
        el.style.transform = `scaleY(${(0.18 + shown[i] * 0.82).toFixed(3)})`
      })
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [on])
  return (
    <div className={`voice-glow${on ? ' on' : ''}`} aria-hidden="true">
      <div className="voice-glow-in" ref={ref}>{VOICE_BAND_LAYOUT.map((b) => <i key={b} />)}</div>
      <div className="voice-glow-line"><i /></div>
      <div className="voice-glow-dots"><i /><i /><i /><i /><i /><i /></div>
    </div>
  )
}
