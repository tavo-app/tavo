// 顶层 Frame 去重叠（纯函数、零依赖，可被 node --test 直接加载）。layout.ts 重新导出。
import type { CanvasFrame } from './types'

export const FRAME_HEAD = 34 // Frame 头部高度（layout.ts 的 HEAD 取这里）
export const FRAME_GAP = 24

/** 某 Frame 的所有后代 Frame id（递归，用于拖父带子 / 删父连子） */
export function collectDescendants(frames: CanvasFrame[], id: string): Set<string> {
  const out = new Set<string>()
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    for (const f of frames) {
      if (f.parentId === cur && !out.has(f.id)) {
        out.add(f.id)
        stack.push(f.id)
      }
    }
  }
  return out
}

// 顶层 Frame 去重叠：按阅读顺序(先上后左)放置，后来者与已放置的重叠则下移到其下方(连同后代一起移)。
// 只在「加节点导致 Frame 长大」等结构增长后调用，不介入手动拖拽(moveFrame)——避免拖动时被弹开。
/** groupOf：Frame → 分组（多画布空间里是空间 id）。只有同组的顶层 Frame 互相避让；不传 = 全部一组（旧行为） */
export function deoverlapFrames(frames: CanvasFrame[], groupOf?: (frameId: string) => string): CanvasFrame[] {
  const fh = (f: CanvasFrame): number => (f.collapsed ? FRAME_HEAD : f.h)
  const overlap = (a: CanvasFrame, b: CanvasFrame): boolean =>
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + fh(b) && a.y + fh(a) > b.y
  const work = new Map(frames.map((f) => [f.id, { ...f }]))
  const tops = [...frames]
    .filter((f) => !f.parentId)
    .sort((a, b) => a.y - b.y || a.x - b.x)
  const placed: string[] = []
  for (const t of tops) {
    const f = work.get(t.id)!
    let guard = 0
    let moved = true
    while (moved && guard++ < 100) {
      moved = false
      for (const pid of placed) {
        if (groupOf && groupOf(pid) !== groupOf(t.id)) continue
        const p = work.get(pid)!
        if (overlap(f, p)) {
          f.y = p.y + fh(p) + FRAME_GAP // 下移到该 Frame 下方
          moved = true
        }
      }
    }
    placed.push(t.id)
  }
  // 顶层 Frame 的位移带上后代(子 Frame 世界坐标同步)
  const result = frames.map((f) => ({ ...f }))
  const rid = new Map(result.map((f) => [f.id, f]))
  for (const t of tops) {
    const nf = work.get(t.id)!
    const dx = nf.x - t.x
    const dy = nf.y - t.y
    if (dx === 0 && dy === 0) continue
    rid.get(t.id)!.x = nf.x
    rid.get(t.id)!.y = nf.y
    for (const d of collectDescendants(frames, t.id)) {
      const rd = rid.get(d)!
      rd.x += dx
      rd.y += dy
    }
  }
  return result
}
