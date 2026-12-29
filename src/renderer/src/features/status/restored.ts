// 状态账的「恢复项」：重启前没消掉的状态，以合成任务 id `restored:<frameId>|<nodeId>` 放进 attentionPtys。
// 纯函数。**`restored:` 前缀只允许出现在 machine.ts / ledger.ts / 本文件。**
import type { LedgerMark } from '../../../../shared/statusLedger.ts'

export const RESTORED_PREFIX = 'restored:'
export const restoredId = (key: string): string => `${RESTORED_PREFIX}${key}`
/** 调用方偶尔会传 undefined 进来（locate 的空 id 守卫测试就是），所以先判类型 */
export const isRestoredId = (id: string): boolean => typeof id === 'string' && id.startsWith(RESTORED_PREFIX)
export const keyOfRestored = (id: string): string => id.slice(RESTORED_PREFIX.length)

export interface RestoredState {
  attentionPtys: string[]
  restoredInfo: Record<string, LedgerMark>
  ptyTiming: Record<string, unknown>
}

/** 某个画布节点上的恢复项整条清掉（用户点进节点 / 真实会话在这个节点上开始跑）。没有就返回 null。 */
export function applyClearRestoredByNode<S extends RestoredState>(s: S, frameId: string, nodeId: string, onlyDone = false): Partial<S> | null {
  const id = restoredId(`${frameId}|${nodeId}`)
  // onlyDone：「看过」只清完成待看；没处理完的（被中断的那一轮）要等「知道了」/ 真的发消息（turn.start）
  if (onlyDone && s.restoredInfo[id]?.kind === 'unfinished') return null
  if (!s.attentionPtys.includes(id) && !(id in s.restoredInfo)) return null
  const { [id]: _i, ...info } = s.restoredInfo
  const { [id]: _t, ...timing } = s.ptyTiming
  return { attentionPtys: s.attentionPtys.filter((p) => p !== id), restoredInfo: info, ptyTiming: timing } as unknown as Partial<S>
}
