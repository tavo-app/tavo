// 设置 · 声音与提醒 › 调整细节：小E 性格的三张瓷片（选项瓷片第 1 期 b；契约 docs/architecture/15e-选项瓷片契约.md）。
// 点瓷片 = 选中并念一句「任务完成」；点右下角的键 = 只试听这一个性格，不改选中。说明行写它真会说的那句话。
// 偏好在 localStorage（features/notify/soundPrefs.ts）；「正在试听哪个」只听 sound.ts 的通知，这里不自己计时 ——
// 念完、再按一次、被真实提醒或套组试听打断、总开关被关，键都跟着变回去（谁打断谁的规矩见 sound.ts 文件头，sound.wiring.test.mjs 钉着）。
import { useEffect, useState } from 'react'
import { useT } from '../../i18n'
import { getPersona, isSoundEnabled, onVoicePreviewChange, previewPersona, setPersona, stopVoicePreview } from '../notify/sound'
import { DEFAULT_PERSONA, PERSONAS, type Persona } from '../notify/soundPrefs'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'
import { PlayIcon } from '../../ui/Icons'
import { PERSONA_FIGURES, PERSONA_HUES } from './voicePersonaFigures'

export function VoicePersonaTiles({ disabled }: { disabled: boolean }): JSX.Element {
  const tr = useT()
  const [persona, setPers] = useState<Persona>(getPersona)
  // 初值就是「没有在试听」：只有这个组件会发起性格试听，离开时又会把它停掉（下面第三个 effect）
  const [playing, setPlaying] = useState<Persona | null>(null)

  // 另一个窗口改了性格 → 这里跟着变
  useEffect(() => {
    const on = (): void => setPers(getPersona())
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  // 试听开始 / 念完 / 被打断：由声音那边通知
  useEffect(() => onVoicePreviewChange(setPlaying), [])
  // 离开这一页（展开区收起时里面的内容会卸载，同样算）：别让试听在背后接着念
  useEffect(() => () => stopVoicePreview(), [])

  const pick = (p: Persona): void => {
    setPers(p)
    setPersona(p)
    if (isSoundEnabled()) previewPersona(p)
  }
  const togglePreview = (p: Persona): void => {
    if (playing === p) stopVoicePreview()
    else previewPersona(p)
  }

  const options: OptionTile[] = PERSONAS.map((p) => ({
    value: p,
    label: tr(`settings.voice.persona.${p}` as const),
    tag: p === DEFAULT_PERSONA ? tr('settings.sound.setDefault') : undefined,
    desc: tr(`settings.voice.persona.say.${p}` as const),
    figure: PERSONA_FIGURES[p],
    hue: PERSONA_HUES[p]
  }))

  return (
    <div className="snd-block">
      <div className="cset-rowname" id="snd-persona-label">{tr('settings.voice.persona')}</div>
      <OptionTiles
        options={options}
        value={persona}
        onChange={(v) => pick(v as Persona)}
        // 一选就念：方向键只挪焦点，不然扫一遍就是一串声音
        activation="manual"
        tone="tinted"
        figureGlow
        disabled={disabled}
        ariaLabelledBy="snd-persona-label"
        hook={{ 'data-snd-persona': '' }}
        action={{
          icon: <PlayIcon size={20} aria-hidden="true" />,
          activeValue: playing,
          label: (o) => tr('settings.voice.playPersona', { persona: o.label }),
          activeLabel: (o) => tr('settings.voice.previewingPersona', { persona: o.label }),
          onTrigger: (v) => togglePreview(v as Persona)
        }}
      />
    </div>
  )
}
