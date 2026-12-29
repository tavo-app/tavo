// 助理面板的界面状态（不落盘）：当前在哪个页签。PaneLayer 要知道「对话槽位在不在」才能把对话窗格浮上去，
// 所以放在组件外面的小存储里，两处读（AssistantPanel / PaneLayer），不进主 store。
//
// 还有一条命令通道（v2，D13A）：头部「⋯」菜单里的历史对话 / 用哪个 AI / 模型都要用对话视图里的状态（CLI 列表、
// 正在跑的会话、模型目录），所以菜单由对话视图（AgentChatView 的助理分支）自己摆，面板只把「在哪儿打开」递过去。
// 同一时刻只有一个助理对话，处理者至多一个；没人接（对话还在准备 / 起不来）时面板自己摆一个只有「打开文件夹」的菜单。
import { useSyncExternalStore } from 'react'
import type { MemoryFocus } from '../memory/memoryFocus.ts'

export type AssistantTab = 'chat' | 'memory' | 'reports'

let tab: AssistantTab = 'chat'
const subs = new Set<() => void>()

export function setAssistantTab(t: AssistantTab): void {
  if (t === tab) return
  tab = t
  subs.forEach((f) => f())
}
export function useAssistantTab(): AssistantTab {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => tab)
}

let unread = 0
export function noteAssistantReply(): void { unread++; subs.forEach((f) => f()) }
export function clearAssistantUnread(): void {
  if (!unread) return
  unread = 0
  subs.forEach((f) => f())
}
export function useAssistantUnread(): number {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => unread)
}
useAssistantUnread.getState = (): number => unread

let fileRequest: string | null = null
export function requestAssistantFile(path: string): void { fileRequest = path; subs.forEach((f) => f()) }
export function closeAssistantFile(): void { fileRequest = null; subs.forEach((f) => f()) }
export function useAssistantFileRequest(): string | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => fileRequest)
}

type MenuHandler = (at: { x: number; y: number }) => void
let menuHandler: MenuHandler | null = null

/** 对话视图登记「⋯」菜单的处理者；返回注销函数（只注销自己，不误删后来者） */
export function onAssistantMenu(h: MenuHandler): () => void {
  menuHandler = h
  return () => { if (menuHandler === h) menuHandler = null }
}

/** 面板点「⋯」：交给对话视图在 at 处摆菜单。没有处理者返回 false */
export function requestAssistantMenu(at: { x: number; y: number }): boolean {
  if (!menuHandler) return false
  menuHandler(at)
  return true
}

/** 「用到 N 条记忆」/「记住了 N 条」点开：切到记忆页，并请它定位到某一条（n 每次递增，同一条连点也会再定位） */
export type { MemoryFocus }
let memoryFocus: MemoryFocus | null = null
export function requestAssistantMemory(slug?: string): void {
  if (slug) memoryFocus = { slug, n: (memoryFocus?.n ?? 0) + 1 }
  tab = 'memory'
  subs.forEach((f) => f())
}
export function useAssistantMemoryFocus(): MemoryFocus | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => memoryFocus)
}
