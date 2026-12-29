// 「点了麦克风但模型没下载」→ 右下角通知卡 VoiceModelNotice（2026-12-21）。
// 只在点的那个窗口里弹；记住是哪颗麦克风点的，下完后卡片上的「开始说话」回到它。那颗麦克风没了就没有这个按钮。

export type VoiceStarter = () => void
let starter: VoiceStarter | null = null
const listeners = new Set<(asked: boolean) => void>()

export function askVoiceModel(start: VoiceStarter): void {
  starter = start
  for (const fn of listeners) fn(true)
}
/** 麦克风卸载 */
export function forgetVoiceStarter(start: VoiceStarter): void {
  if (starter !== start) return
  starter = null
  for (const fn of listeners) fn(false)
}
export const voiceStarter = (): VoiceStarter | null => starter
/** asked=true：用户刚点了麦克风；false：只是那颗麦克风没了 */
export function onVoiceModelAsk(fn: (asked: boolean) => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
