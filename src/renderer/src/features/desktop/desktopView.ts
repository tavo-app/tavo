// 操作电脑：通知卡这会儿该说什么（纯函数，desktopView.test.ts）。
import { isReplyTurn } from '../../../../shared/replyTurns.ts'
import type { DesktopStartResult, DesktopState } from '../../../../shared/desktop.ts'

export type DesktopNoticeKind = 'available' | 'downloading' | 'failed' | 'accessibility' | 'screen' | 'restart' | 'ready' | 'busy' | 'session' | 'blocked'

/** 开始没成时出卡；差什么按最新状态算，一次只说一样，补上了自动跳到下一样 */
export function desktopNoticeKind(s: Pick<DesktopState, 'component' | 'missing' | 'restart'>, why: DesktopStartResult): DesktopNoticeKind | null {
  if (why === 'ok' || why === 'ready' || why === 'off') return null
  if (why === 'busy' || why === 'session' || why === 'blocked') return why
  if (s.component.phase === 'missing') return 'available'
  if (s.component.phase !== 'ready') return s.component.phase
  if (s.missing.length) return s.missing[0]
  return s.restart ? 'restart' : 'ready'
}

/** 开始页点了按钮，对话还没有：等第一条消息发出去、界面换成对话再接着。隔久了就作废，绝不能过后自己开 */
export const ARM_HANDOFF_MS = 1500
export interface Armed { key: string; /** 开始页的按钮什么时候没的；0 = 还在 */ leftAt: number }
export const armedFor = (a: Armed | null, key: string, now: number): boolean => !!a && a.key === key && (!a.leftAt || now - a.leftAt <= ARM_HANDOFF_MS)

/** 小条下面那一块：从开始操作电脑之后算起，你最近说的一句和它的回答。from = 开始时已经有几句，之前的不翻出来 */
interface TalkTurn { role: string; text: string; compact?: unknown; team?: unknown; failure?: unknown; cards?: readonly { status: string }[] }
export const saidCount = (turns: readonly TalkTurn[]): number => turns.filter(t => t.role === 'user').length
export function desktopTalk(turns: readonly TalkTurn[], from: number): { said: string; reply: string; needs: 'failed' | 'card' | null } {
  const at = turns.map(t => t.role).lastIndexOf('user')
  if (at < 0 || saidCount(turns) <= from) return { said: '', reply: '', needs: null }
  const after = turns.slice(at + 1)
  return {
    said: plainTalk(turns[at].text).replace(/\s+/g, ' '),
    reply: plainTalk(after.filter(t => isReplyTurn(t) && t.text.trim()).at(-1)?.text ?? ''),
    needs: after.at(-1)?.failure ? 'failed' : after.some(t => t.cards?.some(c => c.status === 'pending')) ? 'card' : null
  }
}
/** 去掉 Markdown 记号、留住分行；小条里只当纯文字 */
export function plainTalk(md: string): string {
  return md.replace(/```[^\n]*\n?/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s{0,3}(#{1,6}|>)\s+/gm, '').replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/`([^`\n]*)`/g, '$1').replace(/\*\*|__|~~/g, '').replace(/\n{2,}/g, '\n').trim()
}
