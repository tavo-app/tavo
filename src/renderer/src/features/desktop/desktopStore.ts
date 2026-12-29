// 操作电脑在主窗口这边的一份状态：主进程推来的 + 这个窗口里点出来的那张卡。
import { create } from 'zustand'
import type { DesktopStartResult, DesktopState } from '../../../../shared/desktop'
import { startDesktopVoice, stopDesktopVoice } from '../voice/desktopVoice'
import { ARM_HANDOFF_MS, type Armed } from './desktopView'

const VOICE_ASKED = 'desktop-voice-asked'
interface Store {
  state: DesktopState | null
  /** 刚才没开始成：为什么、是哪段对话点的 */
  notice: { why: DesktopStartResult; key: string } | null
  armed: Armed | null
}
export const useDesktop = create<Store>(() => ({ state: null, notice: null, armed: null }))
const set = useDesktop.setState

/** 对话 → 它现在的会话编号（开始页没有） */
const sessions = new Map<string, string>()
export function holdDesktopSession(key: string, sessionId: string): () => void {
  sessions.set(key, sessionId)
  return () => { if (sessions.get(key) === sessionId) sessions.delete(key) }
}

let wired = false
export function wireDesktop(): void {
  if (wired) return
  wired = true
  window.api.desktop.onState(state => {
    const { state: was, armed } = useDesktop.getState()
    set({ state })
    // 还没发第一条就在小条上点了停止（或锁屏）：这边记着的也作废，麦克风关掉
    if (was?.waiting && !state.waiting && !state.active && armed) { set({ armed: null }); stopDesktopVoice(armed.key) }
  })
  void refreshDesktop()
}
export const refreshDesktop = (): Promise<void> => window.api.desktop.get().then(state => set({ state }), () => {})

/** 语音模型没下的：第一次顺带请出下载卡，之后不再打扰 —— 打字也能用 */
async function listen(key: string): Promise<void> {
  const ready = await window.api.stt.modelStatus().then(s => s.phase === 'ready', () => false)
  if (!ready) {
    if (localStorage.getItem(VOICE_ASKED)) return
    localStorage.setItem(VOICE_ASKED, '1')
  }
  const { state, armed } = useDesktop.getState()
  if (state?.active !== sessions.get(key) && armed?.key !== key) return
  // 真的听上了主窗口才退开：没有麦克风时退开了，用户就没有地方说话打字了
  leaving = ready ? key : null
  startDesktopVoice(key)
}
let leaving: string | null = null
export function leaveWhenListening(key: string, listening: boolean): void {
  if (!listening || leaving !== key) return
  leaving = null
  void window.api.desktop.away()
}
/** 开始页只是重排了一下、又回来了 */
export function armedBack(key: string): void {
  const a = useDesktop.getState().armed
  if (a?.key === key && a.leftAt) set({ armed: { ...a, leftAt: 0 } })
}
/** 开始页的按钮没了：过一会儿还没换成对话，就当取消 */
export function armedLeft(key: string): void {
  const a = useDesktop.getState().armed
  if (a?.key !== key) return
  set({ armed: { ...a, leftAt: Date.now() } })
  setTimeout(() => { const now = useDesktop.getState().armed; if (now?.key === key && now.leftAt) endDesktop(key) }, ARM_HANDOFF_MS + 100)
}

export async function beginDesktop(key: string): Promise<void> {
  const why = await window.api.desktop.start(sessions.get(key) ?? '').catch(() => 'blocked' as const)
  await refreshDesktop()
  set({ notice: why === 'ok' || why === 'ready' ? null : { why, key }, armed: why === 'ready' ? { key, leftAt: 0 } : null })
  if (why === 'ok' || why === 'ready') void listen(key)
}
export function endDesktop(key: string): void {
  const waiting = useDesktop.getState().armed?.key === key
  leaving = null; set({ armed: null }); stopDesktopVoice(key)
  const id = sessions.get(key)
  if (id || waiting) void window.api.desktop.end(id)
}
