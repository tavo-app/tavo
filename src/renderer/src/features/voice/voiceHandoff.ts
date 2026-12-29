// 语音在两个输入框组件之间交接（2026-12-21）。
//
// 新对话的第一条发出去后，界面从「开始页的输入框」换成「对话里的输入框」，是两个组件，麦克风跟着旧组件一起卸载。
// 开了「说完自动发送」的人这时多半还在说：旧的把没写进去的字和「还要继续听」留在这里，新的挂上来就接走。
// 只在同一次界面替换里有效（HANDOFF_MS）：隔一会儿再打开这段对话，绝不能自己把麦克风打开。

export const HANDOFF_MS = 1500
export interface VoiceHandoff {
  key: string
  /** 接着听 */
  resume: boolean
  /** 旧的收完麦才兑现；没写进输入框的字 */
  text: Promise<string>
}
let slot: (VoiceHandoff & { at: number }) | null = null

export function leaveVoice(h: VoiceHandoff, now = Date.now()): void { slot = { ...h, at: now } }
export function takeVoice(key: string | undefined, now = Date.now()): VoiceHandoff | null {
  if (!slot || !key || slot.key !== key) return null
  const h = slot
  slot = null
  return now - h.at <= HANDOFF_MS ? h : null
}
