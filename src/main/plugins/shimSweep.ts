// 插件转发连接（shim）的清理节拍：刚从长时间停顿里醒来时先别清（2026-11-20）。
//
// 背景：shim 每 15 秒发一次心跳，宿主每 15 秒清一次、45 秒没心跳就注销。电脑睡眠 / 合盖时两边的定时器一起停；
// 唤醒后如果宿主的清理先于 shim 的心跳触发，它看到的是「上次心跳在很久以前」，把一条其实还活着的连接注销了 ——
// 那个会话之后每次调插件都报「插件连接已失效」。所以清理前先看自己是不是刚醒：上一次清理离现在远超一个周期，
// 说明进程停过（睡眠、被挂起、主线程长时间卡住），这一轮不清，并给各连接留出一整个超时窗口重新报到。
// 纯函数、零依赖，单测在 shimSweep.test.ts。

export interface SweepClock {
  /** 上一次清理的时刻；还没清过是 0 */
  lastSweepAt: number
  /** 在这个时刻之前不清（刚醒过来的宽限期） */
  graceUntil: number
}

/**
 * 这一轮要不要清超时的连接。返回新的时钟状态 —— 调用方每轮都要存回去。
 * `intervalMs` 清理周期，`staleMs` 心跳超时；间隔超过两个周期就算停顿过。
 */
export function sweepTick(clock: SweepClock, now: number, intervalMs: number, staleMs: number): { sweep: boolean; stalled: boolean; clock: SweepClock } {
  const stalled = clock.lastSweepAt > 0 && now - clock.lastSweepAt > intervalMs * 2
  const graceUntil = stalled ? now + staleMs : clock.graceUntil
  return { sweep: now >= graceUntil, stalled, clock: { lastSweepAt: now, graceUntil } }
}
