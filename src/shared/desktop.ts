// 操作电脑（2026-12-21）：主进程一份状态，广播给主窗口和小条窗口。
import type { VoiceModelState } from './voiceModel.ts'

export const isOwnDesktopToolName = (name: unknown): boolean => typeof name === 'string' && /^mcp__eas-term__desktop_(windows|look|act|open)$/.test(name)
export const isDesktopToolName = (name: string): boolean => name.startsWith('desktop_')

/** listening 在听 / thinking AI 在想 / acting 正在做 / asking 等点头 / idle 等你说 */
export type DesktopPhase = 'idle' | 'listening' | 'thinking' | 'acting' | 'asking'
export interface DesktopAskView {
  id: string
  app: string
  window: string
  action: 'click' | 'fill' | 'key' | 'scroll' | 'drag' | 'open'
  /** 主进程查到的按钮文字；空 = 没有字 */
  target: string
  /** 拖动：终点上的字 */
  to?: string
  keys?: string
  why: 'risky' | 'unlabelled' | 'point' | 'enter' | 'drag' | 'open'
  /** 到这个时刻算不同意 */
  until: number
}
export interface DesktopState {
  /** 开关开着，且这台机器有对应的组件 */
  enabled: boolean
  component: VoiceModelState
  /** 还差的系统开关；都齐了是空 */
  missing: ('accessibility' | 'screen')[]
  /** 录屏刚开，要重开 TAVO 才生效 */
  restart: boolean
  /** 正在操作电脑的是哪段对话 */
  active: string | null
  phase: DesktopPhase
  /** 开始页点了、第一条消息还没发出去：小条先出来听着，还没有授权 */
  waiting: boolean
  /** 麦克风真的在录；胶囊和底部的光看它 */
  mic: boolean
  /** 那段对话叫什么 */
  title: string
  /** 刚听到的字，闪一下就走 */
  heard: string
  /** 你上一句说的（或打的）和它的回答；小条下面那一块 */
  said: string
  reply: string
  ask: DesktopAskView | null
  /** 上一次为什么停 */
  ended: 'stopped' | 'ended' | 'locked' | 'closed' | 'failed' | null
}
/** ready = 条件都齐了但还没有对话；blocked = 系统说给了权限，组件却拿不到 */
export type DesktopStartResult = 'ok' | 'ready' | 'blocked' | 'off' | 'component' | 'permission' | 'restart' | 'busy' | 'session'
