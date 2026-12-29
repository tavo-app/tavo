// 团队消息收件箱的纯逻辑（2026-10-21 从 session.ts 抽出，0.4.139 发版前审查 A 组第 3 条）。
// session.ts 只负责「什么时候投、投给谁的进程」；箱子怎么排、怎么去重、先投哪个在这里，node --test 裸跑。
//
// 原来一个会话只有**一个**箱子（带方向），修了两处静默丢消息：
//   · 中间层成员同时是下级的上级：上行（下级交付给它）与下行（它的上级追加 / 退回）会同时排着。
//     原来新方向的消息一来就新建箱子，把另一方向排着的整箱丢掉 —— 现在上行、下行各一个箱子，flush 一次投一个，另一个留到下一轮结束再投。
//   · 去重键是「同一个成员 + 同一类」：上级连发两条追加（revise），后一条覆盖前一条；宿主捎话（team:hostNote，也记成 revise、task = 成员自己）
//     与上级的追加也互相覆盖。现在只有交付（deliver）按成员去重（重交 / 改了再交，上级只需要看最后那份），
//     追加 / 退回 / 提问 / 失败 / 宿主捎话一律追加 —— 每条都是独立的话，丢一条就是少听一句。

import type { TeamMessageItem } from '../../shared/teamProtocol.ts'

/** 交付合并窗口：同一批里第一份交付到达后最多等这么久，其余人还没交也先投 */
export const INBOX_MERGE_MS = 60_000

export type InboxDir = 'up' | 'down'
export interface InboxBox { items: TeamMessageItem[]; dueAt: number }
/** up = 下级交给我的（交付 / 提问 / 失败）；down = 上级给我的（追加 / 退回）。两个方向互不影响 */
export type TeamInbox = Partial<Record<InboxDir, InboxBox>>

/** 只有交付按「同一个成员」去重：留最新一份。别的类型一律追加（见文件头） */
const dedupes = (item: TeamMessageItem): boolean => item.type === 'deliver'

/**
 * 排一条进对应方向的箱子，返回新的收件箱（不改入参）。
 * `merge` = 交付类，按批合并（窗口 INBOX_MERGE_MS）；`ready` = 这一批已经齐了，不用再等窗口；其余（提问、失败、下行）能投就投。
 */
export function enqueueTeamItem(inbox: TeamInbox | undefined, dir: InboxDir, item: TeamMessageItem, opts: { merge?: boolean; ready?: boolean }, now: number): TeamInbox {
  const prev = inbox?.[dir]
  const kept = prev ? (dedupes(item) ? prev.items.filter((i) => !(i.task === item.task && i.type === item.type)) : prev.items) : []
  const box: InboxBox = { items: [...kept, item], dueAt: prev ? prev.dueAt : now + INBOX_MERGE_MS }
  if (!opts.merge || opts.ready) box.dueAt = now
  return { ...inbox, [dir]: box }
}

/** 最早该投的时刻（两个箱子取早的）；收件箱空了返回 undefined */
export function nextInboxDue(inbox: TeamInbox | undefined): number | undefined {
  const due = (['down', 'up'] as const).map((d) => inbox?.[d]).filter((b): b is InboxBox => !!b && b.items.length > 0).map((b) => b.dueAt)
  return due.length ? Math.min(...due) : undefined
}

/** 这一次投哪个箱子：到点的优先（下行先于上行 —— 上级对我的追加 / 退回关系到我手上这份活怎么做）；都没到点（例如用户刚点了「恢复投递」）投最早到点的那个 */
export function pickInboxBox(inbox: TeamInbox | undefined, now: number): InboxDir | undefined {
  const dirs = (['down', 'up'] as const).filter((d) => (inbox?.[d]?.items.length ?? 0) > 0)
  if (!dirs.length) return undefined
  return dirs.find((d) => inbox![d]!.dueAt <= now) ?? dirs.reduce((a, b) => (inbox![b]!.dueAt < inbox![a]!.dueAt ? b : a))
}

/** 取走一个方向的箱子；两个都空了返回 undefined（session.ts 以「有没有收件箱」判断要不要再排一次投递） */
export function withoutInboxBox(inbox: TeamInbox | undefined, dir: InboxDir): TeamInbox | undefined {
  if (!inbox) return undefined
  const { [dir]: _taken, ...rest } = inbox
  return nextInboxDue(rest) === undefined ? undefined : rest
}

/** 没送进去（进程正好在退出之类）：放回去，排在这期间新来的同方向消息前面，不丢、不乱序（同一成员的交付仍只留新的那份） */
export function putBackInboxBox(inbox: TeamInbox | undefined, dir: InboxDir, box: InboxBox): TeamInbox {
  const now = inbox?.[dir]
  if (!now) return { ...inbox, [dir]: box }
  const older = box.items.filter((i) => !(dedupes(i) && now.items.some((n) => n.task === i.task && n.type === i.type)))
  return { ...inbox, [dir]: { items: [...older, ...now.items], dueAt: Math.min(box.dueAt, now.dueAt) } }
}
