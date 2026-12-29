// 设置 · 声音与提醒：小E 语音播报方式 + 逐态试听。总开关与音量在 SettingsPanel 里；
// 提示音套组是四张瓷片（SoundSetTiles.tsx，选项瓷片第 1 期 a，2026-11-19 从这里拆出去），
// 小E 的性格是三张瓷片（VoicePersonaTiles.tsx，第 1 期 b，原来是这里的下拉 + 试听钮）。
// 偏好都在 localStorage（features/notify/soundPrefs.ts），这里只读写它；别的窗口改了靠 storage 事件同步。
import { useEffect, useState } from 'react'
import { useT } from '../../i18n'
import { getVoiceMode, previewCue, setVoiceMode } from '../notify/sound'
import { VOICE_MODES, type VoiceMode } from '../notify/soundPrefs'
import { NOTICE_KINDS, WIRED_KINDS, type NoticeKind } from '../notify/soundSets'
import './soundSettings.css'
import { HelpTip } from '../../ui/HelpTip'
import { Segmented } from '../../ui/Segmented'
// 试听按钮用统一的播放图标，不再用文字三角「▶」（字重和对齐都不一致；2026-11-02 设置页图标第二批）
import { PlayIcon } from '../../ui/Icons'
import { SettingFold } from './SettingFold'
import { VoicePersonaTiles } from './VoicePersonaTiles'

export function SoundSettings({ disabled }: { disabled: boolean }): JSX.Element {
  const tr = useT()
  const [mode, setMode] = useState<VoiceMode>(getVoiceMode)

  // 另一个窗口改了偏好 → 这里跟着变
  useEffect(() => {
    const on = (): void => setMode(getVoiceMode())
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])

  const kindLabel = (k: NoticeKind): string =>
    tr(k === 'approval' ? 'settings.sound.approval' : (`settings.sound.${k}` as 'settings.sound.done'))

  return (
    <div className="snd-set">
      <div className="snd-block">
        {/* 4 个短取值（关 / 仅提示音 / 提示音 + 语音 / 仅语音）：按 15d 的判据是分段，不是下拉（2026-11-20，选项瓷片第 1 期 c；整组是 role="group"，读屏名就是这一行的名字） */}
        <div className="cset-row snd-field">
          <span className="cset-rowname">{tr('settings.voice.mode')}<HelpTip text={tr('settings.voice.note')} label={tr('settings.voice.mode')} /></span>
          <Segmented
            selectionMotion
            label={tr('settings.voice.mode')}
            value={mode}
            disabled={disabled}
            options={VOICE_MODES.map((m) => ({ value: m, label: tr(`settings.voice.mode.${m}` as const) }))}
            onPick={(v) => {
              setMode(v)
              setVoiceMode(v)
            }}
          />
        </div>
      </div>

      {/* 小E 的性格：三张瓷片，说明行写它真会说的那句话，右下角的键只试听不改选中（15e） */}
      <VoicePersonaTiles disabled={disabled} />

      {/* 逐态试听是「细节里的细节」：再收一层，用和外层同一个展开件（bare：按钮排自己就够，不再垫一层浅底） */}
      <SettingFold label={tr('settings.sound.advanced')} help={tr('settings.sound.advancedNote')} hook="sound-advanced" bare>
        <div className="cset-try snd-adv-btns">
          {NOTICE_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className="ui-btn ui-btn--sm"
              disabled={disabled}
              onClick={() => previewCue(k)}
            >
              <PlayIcon size={12} aria-hidden="true" />{kindLabel(k)}
              {!WIRED_KINDS.includes(k) && <span className="snd-tag">{tr('settings.sound.notWired')}</span>}
            </button>
          ))}
        </div>
      </SettingFold>
    </div>
  )
}
