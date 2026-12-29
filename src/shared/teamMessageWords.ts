// 团队消息卡上写哪几个字：电脑（TeamMessageCard.tsx）与手机（main/phone/chatView.ts）共用这一份，别各写各的。
import type { I18nKey } from './i18n/index.ts'
import type { TeamMessageItem } from './teamProtocol.ts'

/** 「交付了 / 在问你 / 上级退回」这几个字；'' = 没有可写的 */
export function teamItemHead(it: TeamMessageItem, up: boolean): I18nKey | '' {
  return it.type === 'deliver' ? 'teamUi.msg.deliver'
    : it.type === 'ask' ? 'teamUi.msg.ask'
    : it.type === 'fail' ? (it.halted ? 'teamUi.msg.halted' : it.declined ? 'teamUi.msg.unstarted' : 'teamUi.msg.fail')
    // 没写是谁 = 宿主捎的话，不是上级追加（项目 Bot 没有上级）
    : it.type === 'revise' ? (it.role ? 'teamUi.msg.revise' : 'teamUi.msg.host')
    : it.type === 'reject' ? 'teamUi.msg.reject'
    : it.type === 'cancel' ? (up ? 'teamUi.msg.userStopped' : 'teamUi.msg.cancel')
    : it.type === 'accept' ? 'teamUi.msg.userAccepted'
    : ''
}
/** 正文那一句。用户自己刚点的停掉：理由是写进账本给 AI 看的，不念回给他 */
export const teamItemBody = (it: TeamMessageItem, up: boolean): string =>
  it.summary ?? it.question ?? (up && it.type === 'cancel' ? undefined : it.reason) ?? it.change ?? ''
export const teamTone = (items: readonly TeamMessageItem[]): 'warn' | 'caution' | 'run' =>
  items.some((i) => (i.type === 'fail' && !i.declined) || i.type === 'reject') ? 'warn' : items.some((i) => i.type === 'ask') ? 'caution' : 'run'
