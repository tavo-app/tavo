// 快捷终端钮右上角的小记号（2026-12-21）：纯状态机，不碰 DOM、不碰 pty。
//   在跑（running）= 转圈小环；人不在终端页时跑完了（done）= 小蓝点，切回终端页就消失。
// 「上一条命令失败」这一期没有：现有 pty 通道拿不到单条命令的退出码，而往用户的 shell 里塞钩子 / 改 PROMPT / 写 rc 文件是不许的。

export interface TermMarkState {
  /** 有命令在跑 */
  running: boolean
  /** 人不在终端页的时候跑完了，还没回来看过 */
  done: boolean
}
export type TermMark = 'running' | 'done' | null
export type TermMarkEvent =
  /** 查到的「在不在跑」，和那一刻人在不在终端页 */
  | { k: 'busy'; busy: boolean; viewing: boolean }
  /** 人回到终端页 */
  | { k: 'view' }
  /** 结束并重开 / shell 自己退了 */
  | { k: 'reset' }

export const TERM_MARK_IDLE: TermMarkState = Object.freeze({ running: false, done: false })

/** 没变化返回同一个对象（调用方按引用判要不要通知界面） */
export function termMarkAfter(s: TermMarkState, e: TermMarkEvent): TermMarkState {
  let next: TermMarkState
  if (e.k === 'reset') next = TERM_MARK_IDLE
  else if (e.k === 'view') next = { running: s.running, done: false }
  else if (e.busy) next = { running: true, done: s.done }
  // 跑完的那一下：人不在才留蓝点；本来就没在跑，什么都不变
  else next = { running: false, done: s.done || (s.running && !e.viewing) }
  return next.running === s.running && next.done === s.done ? s : next
}

/** 画哪一个：在跑优先（又起了一条时蓝点先让给转圈） */
export const termMarkOf = (s: TermMarkState): TermMark => (s.running ? 'running' : s.done ? 'done' : null)
