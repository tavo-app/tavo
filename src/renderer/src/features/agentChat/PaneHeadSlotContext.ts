// 分屏里 AI 对话面板头的「槽」（2026-11-01，向 Codex 看齐二、三期）：PaneView 在面板头里留两个空 span，经这个 context 交给 AgentChatView：
//  · head = 原来独占一行的「当前对话 / 历史 / ＋新对话」条 portal 进去；
//  · meta = 空态输入卡下面那行「项目 / CLI / 角色 / 分支」portal 进去（标题与历史按钮之间），不再另占一行。
// 没有槽（画布模式、助理、测试）= 两个都是 null，这两块照旧渲染在对话里。value 必须稳定（PaneView 用 useMemo 包）。
import { createContext } from 'react'

export interface PaneHeadSlots { head: HTMLElement | null; meta: HTMLElement | null }

export const PaneHeadSlotContext = createContext<PaneHeadSlots>({ head: null, meta: null })
