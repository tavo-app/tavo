// 「这个对话绑定了谁」（2026-11-04）：AgentChatView 知道账号解析结果，画布模块左上角的白框（PaneView 的 .cfile-badge）在另一个组件里，
// 两边靠这个按 leafId 存的小仓库对话。有第二位使用者之后、对话已经开始（绑定了账号）才会有值；其余时候是 null，白框和以前一模一样。
import { useSyncExternalStore } from 'react'

export interface BoundOwner { owner: string; missing: boolean }

const map = new Map<string, BoundOwner>()
const subs = new Set<() => void>()

export function publishBoundOwner(leafId: string, v: BoundOwner | null): void {
  const cur = map.get(leafId)
  if (!v) { if (!cur) return; map.delete(leafId) } else {
    if (cur && cur.owner === v.owner && cur.missing === v.missing) return
    map.set(leafId, v)
  }
  for (const f of subs) f()
}

export function useBoundOwner(leafId: string): BoundOwner | null {
  return useSyncExternalStore(
    (f) => { subs.add(f); return () => { subs.delete(f) } },
    () => map.get(leafId) ?? null
  )
}
