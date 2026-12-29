// 一次来往是什么（派活 / 交付 / 验收…）：一枚图标，字在悬停里。成员详情的「来往」、协作关系图右边的清单、对话里的成员交付共用。
import type { I18nKey } from '../../../../shared/i18n'
import type { TeamMsgType } from '../../../../shared/teamProtocol'
import { useT } from '../../i18n'
import { ArrowRightIcon, CheckIcon, CloseIcon, HandInIcon, MessageIcon, PlusIcon, UndoIcon, WarnIcon } from '../../ui/Icons'

const LOOK: Partial<Record<TeamMsgType, { icon: typeof CheckIcon; tone?: 'ok' | 'warn'; text: I18nKey }>> = {
  assign: { icon: ArrowRightIcon, text: 'botWorkflow.live.assign' },
  revise: { icon: PlusIcon, text: 'botWorkflow.live.revise' },
  reject: { icon: UndoIcon, tone: 'warn', text: 'botWorkflow.live.reject' },
  accept: { icon: CheckIcon, tone: 'ok', text: 'botWorkflow.live.accept' },
  cancel: { icon: CloseIcon, text: 'botWorkflow.live.cancel' },
  ask: { icon: MessageIcon, tone: 'warn', text: 'botWorkflow.live.ask' },
  deliver: { icon: HandInIcon, tone: 'ok', text: 'botWorkflow.live.deliver' },
  fail: { icon: WarnIcon, tone: 'warn', text: 'botWorkflow.live.fail' }
}
/** 几点几分 */
export const talkClock = (at: number): string => new Date(at).toTimeString().slice(0, 5)
export const talkVerb = (type: TeamMsgType): I18nKey => (LOOK[type] ?? LOOK.assign!).text

/** label：同一种来往在那边另有说法时（「由你验收通过了」）用它 */
export function CrewTalkMark({ type, size = 14, label }: { type: TeamMsgType; size?: 12 | 14; label?: string }): JSX.Element {
  const tr = useT(),
    text = label ?? tr(talkVerb(type)),
    { icon: Icon, tone } = LOOK[type] ?? LOOK.assign!
  return (
    <span className="cs-talk-mark" data-tone={tone} role="img" aria-label={text} data-tip={text}>
      <Icon size={size} />
    </span>
  )
}
