// 设置 · 声音与提醒：提示音套组的四张瓷片（选项瓷片第 1 期；契约 docs/architecture/15e-选项瓷片契约.md）。
// 点瓷片 = 选中并响一声「任务完成」；点右下角的键 = 只试听这一套（先「任务完成」再「等待审批」），不改选中。
// 偏好在 localStorage（features/notify/soundPrefs.ts）；「正在试听哪一套」只听 sound.ts 的通知，这里不自己计时 ——
// 试听会被真实提醒、音量滑块、总开关打断，自己计时的话键会停在「正在试听」上。
import { useEffect, useState } from 'react'
import { useT } from '../../i18n'
import { getSoundSet, isSoundEnabled, onPreviewChange, previewCue, previewSet, setSoundSet, stopPreview } from '../notify/sound'
import { DEFAULT_SOUND_SET, SET_ORDER, type SoundSetId } from '../notify/soundSets'
import { OptionTiles, type OptionTile } from '../../ui/OptionTiles'
import { PlayIcon } from '../../ui/Icons'
import { SOUND_FIGURES, SOUND_HUES } from './soundSetFigures'

export function SoundSetTiles({ disabled }: { disabled: boolean }): JSX.Element {
  const tr = useT()
  const [set, setSet] = useState<SoundSetId>(getSoundSet)
  // 初值就是「没有在试听」：只有这个组件会发起试听，离开这一页时又会把它停掉（下面第三个 effect）
  const [playing, setPlaying] = useState<SoundSetId | null>(null)
  const [progressSec, setProgressSec] = useState(0)

  // 另一个窗口改了套组 → 这里跟着变
  useEffect(() => {
    const on = (): void => setSet(getSoundSet())
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  // 试听开始 / 结束 / 被打断：由声音那边通知
  useEffect(() => onPreviewChange(setPlaying), [])
  // 离开这一页：别让试听在背后接着响
  useEffect(() => () => stopPreview(), [])

  const pick = (id: SoundSetId): void => {
    setSet(id)
    setSoundSet(id)
    if (isSoundEnabled()) previewCue('done', id)
  }
  const togglePreview = (id: SoundSetId): void => {
    if (playing === id) {
      stopPreview()
      return
    }
    const sec = previewSet(id)
    if (sec > 0) setProgressSec(sec)
  }

  const options: OptionTile[] = SET_ORDER.map((id) => ({
    value: id,
    label: tr(`settings.sound.set.${id}` as const),
    tag: id === DEFAULT_SOUND_SET ? tr('settings.sound.setDefault') : id === 'wood' ? tr('settings.sound.setLegacy') : undefined,
    figure: SOUND_FIGURES[id],
    hue: SOUND_HUES[id]
  }))

  return (
    <div className="snd-block">
      <div className="cset-rowname" id="snd-set-label">{tr('settings.sound.set')}</div>
      <OptionTiles
        options={options}
        value={set}
        onChange={(v) => pick(v as SoundSetId)}
        // 一选就响：方向键只挪焦点，不然扫一遍就是一串声音
        activation="manual"
        tone="tinted"
        disabled={disabled}
        ariaLabelledBy="snd-set-label"
        hook={{ 'data-snd-sets': '' }}
        action={{
          icon: <PlayIcon size={20} aria-hidden="true" />,
          activeValue: playing,
          progressSec,
          label: (o) => tr('settings.sound.previewSet', { set: o.label }),
          activeLabel: (o) => tr('settings.sound.previewingSet', { set: o.label }),
          onTrigger: (v) => togglePreview(v as SoundSetId)
        }}
      />
    </div>
  )
}
