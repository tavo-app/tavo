import type { T } from './i18n/index.ts'
import { tm } from './i18n/current.ts'

export interface NoticeLike {
  kind: 'done' | 'approval'
  /** 有值（含空串）= 这一轮说完了但后台任务还在跑；值是任务名 */
  background?: string
}

export function isBackgroundNotice(n: NoticeLike): boolean {
  return n.kind === 'done' && n.background !== undefined
}

/** 通知卡右上角的状态字 */
export function noticeStatusText(n: NoticeLike, tr: T = tm): string {
  if (n.kind === 'approval') return tr('island.status.awaiting')
  return isBackgroundNotice(n) ? tr('island.status.bgRunning') : tr('island.status.completed')
}

/** Dock 右键菜单里的短标签 */
export function noticeDockTag(n: NoticeLike, tr: T = tm): string {
  if (n.kind === 'approval') return tr('dock.awaitingApproval')
  if (!isBackgroundNotice(n)) return tr('dock.done')
  return n.background ? tr('dock.bgRunningTask', { task: n.background }) : tr('dock.bgRunning')
}

/** 灵动岛列表态的组标题。没有后台运行中时保持原文案（审批也一直算在这个数里） */
export function noticeGroupTitle(notices: readonly NoticeLike[], tr: T = tm): string {
  const bg = notices.filter(isBackgroundNotice).length
  const rest = notices.length - bg
  if (!bg) return tr('island.finishedN', { n: rest })
  if (!rest) return tr('island.bgRunningN', { n: bg })
  return tr('island.finishedAndBgN', { done: rest, bg })
}

/** 折叠条的一句话。doneN 不含后台运行中那几条 */
export function islandBarLabel(c: { waiting: boolean; runN: number; doneN: number; bgN: number }, tr: T = tm): string {
  if (c.waiting) return tr('island.label.needApproval')
  if (c.runN) return tr('island.label.working')
  if (c.doneN > 0) return tr('island.label.done')
  if (c.bgN > 0) return tr('island.label.bgRunning')
  return tr('island.label.pending')
}

export function answerFirstLine(answer: unknown): string {
  if (typeof answer !== 'string') return ''
  for (const raw of answer.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (/^#{1,6}\s/.test(line)) continue // 标题是分段用的，不是内容
    if (/^(```|~~~|---|\*\*\*|___)/.test(line)) continue // 围栏 / 分隔线
    // 列表项与引用：剥掉记号留内容（「- 手机面板改走 /panel/data/」→「手机面板改走 …」）
    return line.replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/^>\s*/, '').trim()
  }
  return ''
}

/** 通知编号（`任务 id:时刻`，machine.noticeIdOf）→ 任务 id。从**最后**一个冒号切：项目 Bot 的任务 id 自己带冒号（`bot-chat:…`），
 *  从第一个切只剩 `bot-chat`，岛上点了跳不过去。 */
export const taskIdOfNotice = (id: string): string => { const i = id.lastIndexOf(':'); return i < 0 ? id : id.slice(0, i) }
