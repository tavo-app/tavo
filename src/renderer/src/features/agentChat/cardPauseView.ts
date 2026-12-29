// 征询卡暂停的界面判据（纯函数，spec 5.4）：暂停条什么时候出。
// 用户直接打字回复时旧卡的过期不在渲染层：主进程 deliverMessage 在消息真被接收时判（chatCards.skipPendingCards：第一句就推 card.status expired，2026-11-25 起；此前 2026-10-21 是「两轮」）
import type { Asking } from './asking.ts'

/** 暂停条：有待回应的征询卡、且这一轮已经停下（AI 还在跑说明宿主还没收尾，先不出） */
export function pausedCardOf(asking: Asking | null, busy: boolean): { title: string } | null {
  return asking?.kind === 'card' && !busy ? { title: asking.title } : null
}
