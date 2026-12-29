// 语音设置里的「自动整理」：一个开关，开着时下面是用户自己的词。
import { useId, useState } from 'react'
import { t as tr } from '../../i18n.ts'
import { HelpTip } from '../../ui/HelpTip'
import { Switch } from '../../ui/Switch'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { getOwnWords, getTidyOn, setOwnWords, setTidyOn } from './voiceTidy.ts'

export function VoiceTidySettings(): JSX.Element {
  const id = useId()
  const [on, setOn] = useState(getTidyOn)
  const [words, setWords] = useState(getOwnWords)
  return (
    <div className="voice-auto-set" data-voice-tidy-set>
      <div className="voice-auto-row"><span className="voice-set-name"><label htmlFor={id}>{tr('shell.voice.tidy.name')}</label>
        <HelpTip label={tr('shell.voice.tidy.name')} text={tr('shell.voice.tidy.hint')} /></span>
        <Switch size="sm" id={id} checked={on} onChange={(e) => { setOn(e.target.checked); setTidyOn(e.target.checked) }} /></div>
      <MotionDisclosure open={on} id={`${id}-words`}>
        <div className="voice-set-field"><span className="voice-set-name"><label htmlFor={`${id}-own`}>{tr('shell.voice.tidy.words')}</label>
          <HelpTip label={tr('shell.voice.tidy.words')} text={tr('shell.voice.tidy.wordsHint')} /></span>
          <textarea id={`${id}-own`} className="ui-input voice-own-words" rows={3} spellCheck={false} value={words} placeholder={tr('shell.voice.tidy.wordsPh')}
            onChange={(e) => { setWords(e.target.value); setOwnWords(e.target.value) }} /></div>
      </MotionDisclosure>
    </div>
  )
}
