// 普通对话说完了一轮，可它派出去的人还在干：不算做完。先撑着「进行中」，等他们都停下来、它自己也没有下一句要说了，再报完成。
//
// 「还在不在干」由主进程算（SessionBrief.crew），这里只管什么时候问、问到了怎么办。不引 React / store，node --test 直接跑。
// 项目 Bot 不走这里：它的状态直接读 crew（useTeamBriefs.ts 的 useBotCrewPulse）。

import type { SessionBrief } from '../../../../shared/agentChat'
import { memberMoving } from '../../../../shared/teamProtocol.ts'
import { subtreeOf } from './delegation.ts'

/** 这段对话派出去的人（隔几层都算）还在干，或者他们交的活正要送给它。别的对话、项目 Bot 派的人跟它无关：算进来的话，
 *  他们干多久它就多久不报完成。有人停下来等用户时，别人也都停了就不算 —— 该叫用户了，一直写「进行中」没有谁来叫 */
export function crewStillOut(all: readonly SessionBrief[], id: string): boolean {
  const crew = all.find((b) => b.id === id)?.crew
  return crew === 'asking' ? subtreeOf(id, all).some(memberMoving) : !!crew
}

export interface CrewRound {
  /** 还是刚说完的那一轮。又开了一轮、换了对话、关了窗格就不用再等 */
  current(): boolean
  /** 有人还在干：撑着「进行中」 */
  hold(): void
  /** 都停下来了，报完成。`waited` = 撑过，「进行中」要由这里放下来 */
  done(waited: boolean): void
}

export interface CrewWait {
  begin(round: CrewRound): void
  /** 再问一遍（快照没变、但别的条件变了的时候用） */
  look(): void
  /** 此刻的「进行中」是替派出去的人撑着的 */
  holding(): boolean
  /** 不等了，也不补报 */
  drop(): void
}

/** `out` 现问主进程、不拿手里那份快照判：推送是攒着发的，刚派出去的人可能还不在里面，会当场报完成。
 *  先订阅再问，快照每变一次问一次，不轮询 */
export function createCrewWait(out: () => Promise<boolean>, subscribe: (fn: () => void) => () => void): CrewWait {
  let round: CrewRound | undefined
  let off: (() => void) | undefined
  let held = false
  let asked = 0
  const drop = (): void => {
    off?.()
    off = round = undefined
    held = false
    asked++
  }
  const look = (): void => {
    if (!round) return
    const mine = ++asked
    // 问不到就按没人在干算：不因为一次失败把「跑完了」这个提示整个吞掉
    void out().catch(() => false).then((still) => {
      if (mine !== asked || !round) return
      const r = round, waited = held
      if (!r.current()) return drop()
      if (still) {
        held = true
        return r.hold()
      }
      drop()
      r.done(waited)
    })
  }
  return {
    begin(r) {
      const was = held
      drop()
      held = was // 没见到新一轮开头就又说完了一次：「进行中」还是这里撑着的，都停下来时得由这里放
      round = r
      off = subscribe(look)
      look()
    },
    look,
    holding: () => held,
    drop
  }
}
