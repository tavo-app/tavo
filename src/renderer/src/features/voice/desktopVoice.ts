// 「操作电脑」和那段对话的麦克风之间的一根线（2026-12-21）。
// 开始操作电脑 = 顺手把这段对话的麦克风打开，并且一定是「说完自动发送」；停了就关。听到什么转给屏幕顶上的小条。
// 不另开一路麦克风。按 handoffKey 认，界面从开始页换到对话页也认得。

export interface DesktopMic { start(): void; stop(): void }
export interface MicState { on: boolean; heard: string }
const mics = new Map<string, DesktopMic>()
const wanted = new Set<string>()
const states = new Map<string, MicState>()
const listeners = new Set<() => void>()

export function offerDesktopVoice(key: string, mic: DesktopMic): () => void {
  mics.set(key, mic)
  return () => { if (mics.get(key) === mic) { mics.delete(key); states.delete(key) } }
}
export const wantsDesktopVoice = (key: string | undefined): boolean => !!key && wanted.has(key)
export function startDesktopVoice(key: string): void { wanted.add(key); mics.get(key)?.start() }
/** 只关「操作电脑」自己打开的；用户本来就在听写的不动 */
export function stopDesktopVoice(key: string): void { if (wanted.delete(key)) mics.get(key)?.stop() }

const tell = (): void => { for (const fn of listeners) fn() }
export function reportDesktopVoice(key: string, on: boolean, heard: string): void {
  states.set(key, { on, heard })
  tell()
}
/** 说话的响度（一秒约 8 次）：小条底部那条光跟着它 */
type Sound = (level: number, bands: number[]) => void
const sounds = new Map<string, Sound>()
export function reportDesktopLevel(key: string | undefined, level: number, bands: number[]): void { if (key) sounds.get(key)?.(level, bands) }
export function onDesktopLevel(key: string, fn: Sound): () => void { sounds.set(key, fn); return () => { if (sounds.get(key) === fn) sounds.delete(key) } }
/** 一句定稿了：在小条上停一下再走。实时预览的模型只认中文，说英文时全靠这一下才看得到听成了什么 */
export const SETTLED_MS = 1800
const settled = new Map<string, { text: string; timer: ReturnType<typeof setTimeout> }>()
export function settleDesktopVoice(key: string, text: string): void {
  clearTimeout(settled.get(key)?.timer)
  settled.set(key, { text, timer: setTimeout(() => { settled.delete(key); tell() }, SETTLED_MS) })
  tell()
}
export function desktopMic(key: string): MicState | undefined {
  const s = states.get(key)
  return s?.on && !s.heard ? { on: true, heard: settled.get(key)?.text ?? '' } : s
}
export function onDesktopMic(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn) } }
