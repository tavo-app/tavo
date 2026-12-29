// 手机操作电脑和手机共用的消息队列（P1b Task 7，spec 6.4–6.5）：取参、分派与错误码映射的纯函数部分（server.ts 引 electron，单测进不去，所以拆出来）。
// 判断全在 session.ts 一处（enqueueExternal / queue*External / stopExternal，同 answerCardExternal）；server.ts 只取参、调它、留痕、回包。
// 回包照答卡的样板：error = 电脑界面语言的人话（网页直接显示，页面语言就是电脑语言），reason = 机读码（iOS 按它换自己的词条）
import type { I18nKey, T } from '../../shared/i18n/index.ts'
import type { ExternalQueueError, ExternalQueueResult } from '../agentChat/session.ts'
import { SID_MAX } from './chatAction.ts'
import { isHostCommand } from '../../shared/hostCommands.ts'
import { QUEUE_MAX } from '../agentChat/userQueue.ts'

/** 五个新写动作（都进 pairing.ts 的 ACTIONS + WRITE_ACTIONS）。stop = 暂停队列 + 打断这一轮，**不是**结束整段会话（agentChat:stop） */
export const QUEUE_ACTIONS = ['queueSteer', 'queueCancel', 'queueResume', 'queueForce', 'stop'] as const
export type QueueAction = (typeof QUEUE_ACTIONS)[number]
export function isQueueAction(a: string): a is QueueAction {
  return (QUEUE_ACTIONS as readonly string[]).includes(a)
}

/** 留痕里这个动作怎么说（按电脑界面语言，不写接口名） */
export const QUEUE_OP_KEY: Record<QueueAction, I18nKey> = {
  queueSteer: 'errCore.phone.opQueueSteer',
  queueCancel: 'errCore.phone.opQueueCancel',
  queueResume: 'errCore.phone.opQueueResume',
  queueForce: 'errCore.phone.opQueueForce',
  stop: 'errCore.phone.opStop'
}

export interface QueueOps {
  steer(sid: string, id: number): ExternalQueueResult
  cancel(sid: string, id: number): ExternalQueueResult
  resume(sid: string): ExternalQueueResult
  force(sid: string): ExternalQueueResult
  stop(sid: string): ExternalQueueResult
}

/** 取参并分派。会话号缺了 / 不是字符串 / 超过 SID_MAX → null（server 回 400 missingSession）。
 *  调整方向 / 取消要正整数 id：不是的当「这条已经不在了」（not-found），不调 session.ts——队列里没有哪一条的 id 不是正整数 */
export function runQueueAction(action: QueueAction, args: Record<string, unknown>, ops: QueueOps): { sid: string; r: ExternalQueueResult } | null {
  const sid = typeof args.sessionId === 'string' && args.sessionId.length <= SID_MAX ? args.sessionId : ''
  if (!sid) return null
  if (action === 'queueSteer' || action === 'queueCancel') {
    const id = typeof args.id === 'number' && Number.isSafeInteger(args.id) && args.id > 0 ? args.id : 0
    if (!id) return { sid, r: { ok: false, error: 'not-found' } }
    return { sid, r: action === 'queueSteer' ? ops.steer(sid, id) : ops.cancel(sid, id) }
  }
  return { sid, r: action === 'queueResume' ? ops.resume(sid) : action === 'queueForce' ? ops.force(sid) : ops.stop(sid) }
}

const ERRORS: Record<ExternalQueueError, { code: 400 | 403 | 409; key: I18nKey }> = {
  gone: { code: 400, key: 'errCore.phone.sessionGone' },
  'read-only': { code: 403, key: 'errCore.phone.readOnly' },
  'desk-command': { code: 403, key: 'errCore.phone.deskCommand' },
  empty: { code: 400, key: 'errCore.phone.emptyMessage' },
  // 409 同答卡过期：请求本身没错，是这一条的状态已经变了（发出去了 / 被别的那端取消了）
  'not-found': { code: 409, key: 'errCore.phone.queueGone' },
  'card-answer': { code: 409, key: 'errCore.phone.queueAnswerFixed' },
  // deliverMessage 的拒收原句是写死的中文，不转给手机（英文界面的手机会冒中文）：一律换成电脑语言的「发不出去」
  refused: { code: 400, key: 'errCore.phone.cantSend' },
  // 排满了（两端一起 30 条，P1b 尾巴 T2）：同 not-found 的 409——请求没错，是队列此刻不让排；网页 / iOS 按 reason 说自己那句
  'queue-full': { code: 409, key: 'errCore.phone.queueFull' }
}

/** 错误码 → HTTP 码 + 回包 */
export function queueErrorReply(error: ExternalQueueError, t: T): { code: 400 | 403 | 409; body: { error: string; reason: ExternalQueueError } } {
  const e = ERRORS[error]
  // { n }：排满了那句带上限（QUEUE_MAX），别的词条没有占位符、多给不碍事
  return { code: e.code, body: { error: t(e.key, { n: QUEUE_MAX }), reason: error } }
}

/** send 的「还没启动的对话、第一条消息顺带拉起来」那支（Task 7 修复轮 M-2）：那条路走渲染层 startSession，不经 enqueueExternal，
 *  宿主命令（D3）要在这里先拒——同 enqueueExternal 用同一个判据（shared/hostCommands.ts）、同一个 403 desk-command。普通话回 null 照常启动 */
export function firstMessageRefusal(text: string, t: T): ReturnType<typeof queueErrorReply> | null {
  return isHostCommand(text) ? queueErrorReply('desk-command', t) : null
}

/** send（已有会话那支）的回包：当场发出 queued:false、position 0；排进去 queued:true + 第几条（从 1 起）。
 *  忙时从 400 变成 200 = 旧 App 眼里就是「发出去了」（spec §10，只加不改）；失败走同一张映射表 */
export function sendReplyOf(r: ExternalQueueResult, t: T): { code: number; body: unknown } {
  if (!r.ok) return queueErrorReply(r.error, t)
  return { code: 200, body: { ok: true, queued: !r.released, position: r.position ?? 0 } }
}
