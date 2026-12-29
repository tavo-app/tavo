// 看板：每段对话自己的状态、右侧开着的对话窗。列的定义还在 uiSlice（那边已经有一批调用方）。
import type { StateCreator } from 'zustand'
import type { AppState } from './types'
import { inversePatch, isRunKey, patchChatStatus, rekeyPatch, type ChatStatusMap, type ChatStatusPatch } from '../../../shared/chatStatus.ts'
import { collectLeaves } from '../layout'
import { winsAfterOpen, type WinSpot } from './boardWins.ts'

/** 去掉已经关掉的：对话被关掉后它的 leaf 就没了，窗跟着消失 */
export function liveLeaves(wins: readonly string[], tabs: AppState['tabs']): string[] {
  if (!wins.length) return []
  const ids = new Set(tabs.flatMap((t) => collectLeaves(t.root).map((l) => l.id)))
  return wins.filter((x) => ids.has(x))
}

export interface BoardSlice {
  /** 对话存档名 → 在哪一列。没有 = 跟着派它的对话 / 项目走（boardTree.effectiveOf） */
  chatStatus: ChatStatusMap
  loadChatStatus: () => Promise<void>
  /** 改一批，返回「改回去」的那份（撤销用） */
  setChatStatus: (patch: ChatStatusPatch) => ChatStatusPatch
  /** 刚有对话放上画布：把它的状态挪到新的存档名下 */
  rekeyChatStatus: () => void
  /** 右侧开着的对话窗，从上到下，最多两扇（leafId）。看板和时间线共用 */
  boardWins: string[]
  openBoardWin: (leafId: string, spot?: WinSpot) => void
  /** 不给 = 全收起 */
  closeBoardWin: (leafId?: string) => void
}

export const createBoardSlice: StateCreator<AppState, [], [], BoardSlice> = (set, get) => ({
  chatStatus: {},
  loadChatStatus: async () => set({ chatStatus: await window.api.board.chats() }),
  setChatStatus: (patch) => {
    const before = get().chatStatus, undo = inversePatch(before, patch)
    set({ chatStatus: patchChatStatus(before, patch) })
    // 成员的状态只在内存里，不送主进程
    const kept: ChatStatusPatch = {
      set: Object.fromEntries(Object.entries(patch.set ?? {}).filter(([k]) => !isRunKey(k))),
      clear: (patch.clear ?? []).filter((k) => !isRunKey(k))
    }
    if (kept.clear!.length || Object.keys(kept.set!).length) void window.api.board.patchChats(kept)
    return undo
  },
  rekeyChatStatus: () => {
    const patch = rekeyPatch(get().chatStatus, get().canvas.frames.flatMap((f) => f.nodes))
    if (patch) get().setChatStatus(patch)
  },
  boardWins: [],
  openBoardWin: (leafId, spot) => set((s) => ({ boardWins: winsAfterOpen(liveLeaves(s.boardWins, s.tabs), leafId, spot) })),
  closeBoardWin: (leafId) => set((s) => (s.boardWins.length ? { boardWins: leafId ? s.boardWins.filter((x) => x !== leafId) : [] } : s))
})
