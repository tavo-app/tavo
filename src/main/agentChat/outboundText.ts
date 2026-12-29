// 发给 CLI 的最终文本怎么拼 —— session.ts 5 处写出点共用的一个纯函数（W3-7，2026-12-15）。
//
// 原来每处各写一遍 `explicit ? message : withChatCardPreference(live, withPlanHint(云执行说明 + 正文, hint))`，
// 套哪几层靠各处自己记。收到这里之后，「哪处套哪层」只剩调用处传不传那个参数：
//   · body  —— 带记忆块的正文（deliverMessage 的两处）；不传就是原文
//   · cloud —— 云执行说明原文（session.ts 的 CLOUD_GUIDANCE_TEXT）；这一轮没开云执行传 null。
//              位置参数那处（Codex 起进程）不传：它的云执行说明走系统提示，不拼进消息
//   · card  —— 征询卡偏好那一层（chatCardPolicy.ts 的 withChatCardPreference，**有副作用**：记下「已告知」）。
//              ACP 两处不传：它们的偏好在 transport 的 preparePrompt 里套
// 顺序不能换：云执行说明 → 正文 → 续接提示 → 征询卡偏好。显式发送发的是用户预览过的冻结原文，一层都不套、也不调 card。
// 不引 electron / fs，node --test 直接跑。
import { withPlanHint } from './planResumeHint.ts'

export interface OutboundTextInput {
  /** 用户原文（时间线提醒已经在更前面拼好） */
  message: string
  /** 显式发送的句柄；有值 = 原样发 message */
  explicit?: unknown
  body?: string
  cloud?: string | null
  hint: string | null
  card?: (message: string) => string
  handoff?: (message: string) => string
}

export function outboundText(input: OutboundTextInput): string {
  if (input.explicit) return input.message
  const body = input.body ?? input.message
  const hinted = withPlanHint(input.cloud ? input.cloud + '\n\n' + body : body, input.hint)
  const full = input.card ? input.card(hinted) : hinted
  return input.handoff ? input.handoff(full) : full
}
