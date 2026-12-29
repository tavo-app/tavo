// 换手时「新会话接上了没有」的判据（handoff.ts 用）。单独成文件是为了 node --test 能直接跑 —— handoff.ts 依赖 store。

import type { SessionBrief } from '../../../../shared/agentChat'

/** 新会话活着、忙着这么久没出事才算接上。快速失败（模型不支持 / 没登录 / 额度满）都在几秒内露头：
 *  2026-10-20 真机验收，Codex 默认模型 ChatGPT 账号不支持，进程起来 13 秒后 code=1 退出 —— 当时一看到进程起来就停了旧的，两头落空 */
export const HANDOFF_GRACE_MS = 30_000

/** 纯函数：新会话这一刻算不算接上了。`'failed'` = 已经中断、不会自己爬起来 */
export function handoffVerdict(
  b: Pick<SessionBrief, 'queued' | 'ended' | 'recovering' | 'busy' | 'alive' | 'startedAt' | 'tally'>,
  now: number
): 'ok' | 'wait' | 'failed' {
  if (b.queued) return 'ok' // 排队等名额：起不起得来要等别人让位，没法当场验，先算接上
  if (b.ended === 'interrupted') return b.recovering ? 'wait' : 'failed'
  if (b.ended === 'ok' || (b.busy === false && !b.alive)) return 'ok' // 第一轮跑完了（Codex 一轮一个进程，跑完就退）
  // 常驻进程（Claude）第一轮跑完 = 活着、空闲、真产出过 token。当场失败的那轮（模型不支持 / 没登录）没有输出 token，
  // 落不到这里；没有这一档的话 Claude 换手一律干等满 30 秒（P3 夹具撞到）
  if (b.alive && b.busy === false && (b.tally?.tokensOut ?? 0) > 0) return 'ok'
  if (b.alive && now - b.startedAt >= HANDOFF_GRACE_MS) return 'ok'
  return 'wait'
}
