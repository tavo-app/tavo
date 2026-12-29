import { XiaoeAvatar, type Mouth } from '../../../ui/mascot/XiaoeAvatar'
import type { GuideKey } from './guideVoice.ts'

export interface GuideSayProps {
  key: GuideKey
  /** 气泡里的短句（settings.guide.c.*） */
  text: string
  /** 她说的整句（settings.guide.v.*），悬停看得到；读屏念的也是它 */
  full: string
  talking: boolean
  mouth: Mouth
}

export function GuideSay({ say }: { say: GuideSayProps }): JSX.Element {
  const { text, full, talking, mouth } = say
  return (
    <div className={`fr2-say${talking ? ' talk' : ''}`} data-say={say.key}>
      <span className="fr2-say-av">
        <XiaoeAvatar crop="face" mouth={mouth} round />
      </span>
      <span className="fr2-say-b" title={full}>
        <span className="fr2-say-t" aria-live="polite">{text}</span>
        <span className="fr2-wave" aria-hidden="true"><i /><i /><i /></span>
      </span>
    </div>
  )
}
