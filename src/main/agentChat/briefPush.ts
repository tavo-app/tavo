// 协作看板与工作栏「协作」页用的会话快照改成主进程推（替代渲染层每 2 秒 listSessions 轮询）。
//
// 规矩：
//   · **固定频道** `agentChat:briefs`（03 号「事件频道固定命名」），推的是这个窗口的**整份**快照 ——
//     渲染层只留最新一份，不用担心丢中间状态
//   · 状态变化（起会话 / 一轮开始结束 / 进程退出 / 叫停 / 改参数 / 排队）→ touch：按窗口 200ms 防抖合并成一次
//   · 输出活动（流式文字、工具调用）→ activity：**每会话每 20 秒最多推一次**。不推的话 lastActiveAt
//     在面板上一直停在一轮开始那刻，跑 5 分钟的长轮次会被 agentAge 的 4 分钟阈值误判成「卡住」；
//     每块输出都推又太吵
//
// 时钟与定时器由调用方注入，node --test 直接跑。

export const BRIEF_DEBOUNCE_MS = 200
export const BRIEF_ACTIVITY_MS = 20_000

export interface BriefPusherDeps<T> {
  /** 现算这个窗口的快照（session.ts 的 listSessionBriefs） */
  list: (wcId: number) => T[]
  /** 送出去；窗口没了由调用方自己判 */
  send: (wcId: number, list: T[]) => void
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
}

export interface BriefPusher {
  touch: (wcId: number) => void
  activity: (wcId: number, sessionId: string) => void
  /** 会话没了：清掉它的节流记录，免得 Map 只涨不落 */
  forget: (sessionId: string) => void
}

export function createBriefPusher<T>(deps: BriefPusherDeps<T>): BriefPusher {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const pending = new Set<number>()
  const lastActivityPush = new Map<string, number>()

  const touch = (wcId: number): void => {
    if (pending.has(wcId)) return
    pending.add(wcId)
    setTimer(() => {
      pending.delete(wcId)
      try { deps.send(wcId, deps.list(wcId)) } catch { /* 推送失败不能影响会话 */ }
    }, BRIEF_DEBOUNCE_MS)
  }

  return {
    touch,
    activity(wcId, sessionId) {
      const t = now()
      const last = lastActivityPush.get(sessionId)
      if (last !== undefined && t - last < BRIEF_ACTIVITY_MS) return
      lastActivityPush.set(sessionId, t)
      touch(wcId)
    },
    forget(sessionId) {
      lastActivityPush.delete(sessionId)
    }
  }
}
