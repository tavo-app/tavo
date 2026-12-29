import type {I18nKey} from '../../../../shared/i18n/index.ts'
import {useStore} from '../../store'
import {useT} from '../../i18n'
import {Tag} from '../../ui/Tag'
import {statusTagOf} from '../status/statusTag'
import type {BotActivityKind} from '../status/botActivity'
import type {TagGlyph,TagTier,TagTone} from '../../ui/tagModel'

function appearance(k:BotActivityKind):{tier:TagTier;tone:TagTone;glyph:TagGlyph}{
 if(k==='review'||k==='planWait'||k==='crewWait'||k==='askCard')return statusTagOf('approval',0)
 if(k==='planWork'||k==='replying'||k==='build'||k==='inspect'||k==='crew')return statusTagOf('running',0)
 if(k==='done'||k==='answered')return statusTagOf('done',0)
 if(k==='failed'||k==='replyFailed')return {tier:'attention',tone:'danger',glyph:'x'}
 if(k==='returned')return {tier:'attention',tone:'warn',glyph:'back'}
 if(k==='cancelled'||k==='replyStopped'||k==='interrupted')return {tier:'terminal',tone:'muted',glyph:'stop'}
 return {tier:'progress',tone:'neutral',glyph:k==='externalReview'?'clockAlert':'clock'}
}
export function BotActivityTag({taskId,surface}:{taskId:string;surface:'canvas'|'conversation'}){
 const kind=useStore(s=>s.botActivities[taskId]?.kind),t=useT()
 if(!kind)return null
 const label:I18nKey=kind==='planWait'||kind==='planWork'?`teamUi.bot.plan.${kind}`:kind==='done'||kind==='crew'||kind==='crewWait'||kind==='askCard'||kind==='replying'||kind==='answered'||kind==='replyFailed'||kind==='replyStopped'?`teamUi.bot.activity.${kind}`:`teamUi.bot.tl.stage.${kind}`
 const {tier,tone,glyph}=appearance(kind)
 return <Tag tier={tier} tone={tone} glyph={glyph} label={t(label)} className="pbot-activity-tag" data-bot-activity={kind} data-bot-surface={surface} aria-label={t(label)}/>
}
