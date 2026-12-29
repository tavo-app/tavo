import { personalRoleDrafts } from '../features/agentChat/personalRoleDraft.ts'
import { didRemoveVectorNode } from '../features/vector/dismissGuard.ts'
import { sweepPreservedComposers } from '../features/agentChat/preservedComposer.ts'
import { managedPaneConfig } from '../features/agentChat/managedPaneConfig.ts'
import { collectLeaves } from '../layout'
import { bindingsOfLeaf } from '../features/teamspace/tasks/handoffBindings.ts'
// zustand 全局状态：按域切片（项目 / 标签+面板树 / UI），此处组合导出。
// 组件一律 `import { useStore } from '../store'`，对外 API 与切片划分无关。

import { create } from 'zustand'
import { createProjectsSlice } from './projectsSlice'
import { createTabsSlice } from './tabsSlice'
import { createUiSlice } from './uiSlice'
import { createCanvasSlice } from './canvasSlice'
import { createSpacesSlice } from './spacesSlice'
import { createBoardSlice } from './boardSlice'
import type { AppState } from './types'
import { bindLiveStore } from './liveStore.ts'
import { pushUndo, snapshotOf } from './canvas/undo'
import { pruneDeadArtifacts } from '../features/status/artifacts'

export type { AppState } from './types'
export type { TermTab } from './shared'
export type {
  ViewMode,
  CanvasScene,
  CanvasFrame,
  CanvasNode,
  CanvasShape,
  FrameStatus,
  NodeAgent,
  TodoBoard,
  TodoItem
} from './canvasSlice'
export { serializeCanvas } from './canvasSlice'
export type { PersistedCanvas } from './canvasSlice'
export { paneKindForFile } from './shared'

export const useStore = create<AppState>()((...a) => ({
  ...createProjectsSlice(...a),
  ...createTabsSlice(...a),
  ...createUiSlice(...a),
  ...createCanvasSlice(...a),
  ...createSpacesSlice(...a),
  ...createBoardSlice(...a)
}))
// 给被 store 反向引用、又要在运行时读 store 的模块（如 panelBusyConfirm）登记取用口，免得它们直接 import 本文件成环（见 liveStore.ts）
bindLiveStore(useStore)

managedPaneConfig.configure(leaf => {
  const bindings = bindingsOfLeaf(leaf, useStore.getState().canvas.frames)
  return bindings.length ? { agentLeafId: leaf, ...(bindings[0].binding.nodeId ? { agentNodeId: bindings[0].binding.nodeId } : {}) } : null
}, leafId => {
  // Config identity intentionally excludes editable settings; includes the actual tab,
  // canvas node and conversation mount. No late ACK can edit a replaced conversation.
  const identity = (): string => {
    const st = useStore.getState()
    const tab = st.tabs.find(t => collectLeaves(t.root).some(l => l.id === leafId && l.pane.kind === 'agent'))
    if (!tab) return ''
    const node = st.canvas.frames.flatMap(f => f.nodes).find(n => n.leafId === leafId)
    return JSON.stringify([tab.id, tab.cwd, node?.id, node?.chatId])
  }
  const initial = identity()
  return () => !!initial && identity() === initial
})

// Owner cleanup does not depend on whether AgentChatView happens to be mounted.
// Unmounting an offscreen chat is not deletion: only evict when its pane actually disappears.
useStore.subscribe((state, before) => {
  if (state.tabs===before.tabs || !personalRoleDrafts.hasEntries()) return
  const active=new Set(state.tabs.flatMap(t=>collectLeaves(t.root).map(leaf=>leaf.id)))
  personalRoleDrafts.prune(leaf=>active.has(leaf))
})
useStore.subscribe(() => sweepPreservedComposers())
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('beforeunload', () => sweepPreservedComposers(true))

// ── 画布撤销的记录触发器 ──────────────────────────────────────────────────
//
// **在这里 subscribe，而不是在 53 个改 canvas 的 action 里各写一句 record()。**
// 那 53 处只要漏一处，漏的那步就撤不回来，而且是「平时好好的、某个操作之后
// 突然撤销跳了一步」这种最难查的漏法。订阅拿到的是结果，不挑操作，也就漏不掉；
// 以后新增第 54 个 action 同样自动被覆盖。
//
// 记的是**变化前**那份。撤销就是「回到变化前」，存旧值最直接，也不需要在撤销时
// 再去 flush 什么待落栈的东西。
//
// 合并窗口 250ms：拖一个节点会连着产生几十帧变化，不合并的话一次拖动就把 20 步
// 吃光了。250ms 挑得住手动的连续两次删除（人手没那么快），又能把一次拖拽收成一步。
let lastRecordAt = 0
let prevSnapshot: string | null = null
const MERGE_MS = 250

// ── 未读文件条目随画布节点同步修剪（2026-10-15，状态栏审计 C1）──
// 用户把 AI 放进画板的预览节点关掉后，对应的 ptyArtifacts 条目必须一起丢：否则显示端（只列「画布上还在的」）、
// 消除端、手机端三处对「还有几个文件没看」说法不一。同样在这里订阅而不是在每个关节点的 action 里各写一句（关闭路径不止一条：
// 关节点 / 删 Frame / 撤销 / 空间移动…，订阅拿到的是结果，漏不掉）。
useStore.subscribe((state, prev) => {
  if (state.canvas.frames === prev.canvas.frames) return
  const arts = state.ptyArtifacts
  if (!arts || !Object.keys(arts).length) return
  const alive = new Set<string>()
  for (const f of state.canvas.frames) for (const n of f.nodes) alive.add(`${f.id}:${n.id}`)
  const next = pruneDeadArtifacts(arts, (fid, nid) => alive.has(`${fid}:${nid}`))
  if (next !== arts) useStore.setState({ ptyArtifacts: next })
})

useStore.subscribe((state, prev) => {
  if (!state.undoReady) return
  // 撤销/重做自己改 canvas 时，栈是同一次 set 里换掉的 —— 用它区分「用户操作」
  // 和「撤销本身」，不然按一次撤销会把撤销的结果又记成一步，越撤越乱
  if (state.canvasUndo !== prev.canvasUndo) {
    prevSnapshot = snapshotOf(state.canvas)
    return
  }
  if (state.canvas === prev.canvas) return
  const before = prevSnapshot ?? snapshotOf(prev.canvas)
  const after = snapshotOf(state.canvas)
  prevSnapshot = after
  if (before === after) return // 只动了 viewport，或者数组重建但内容没变
  const now = Date.now()
  // Save+close can finish within 250ms: deletion needs its own pre-delete snapshot with the NEW ref.
  // Keep the single recording point and the existing merge window for ordinary layout changes.
  if (now - lastRecordAt < MERGE_MS && !didRemoveVectorNode(prev.canvas.frames, state.canvas.frames)) return
  lastRecordAt = now
  useStore.setState((s) => ({ canvasUndo: pushUndo(s.canvasUndo, before) }))
})
