// 多选整组拖拽的纯判定（零 import，node --test 直接跑）。真正读写 store 的部分在 groupDragRun.ts。
//
// 背景（2026-10-13）：框选出一组模块后，再按住其中一个拖，选中集合先被「非累加选中」收成这一个，
// 拖起来也只动它自己——用户要的是：按在已选中的模块上不取消框选，直接当成整组拖拽。
// 选中集合的 key 约定见 store：`n:<frameId>:<nodeId>` Frame 内节点 / `p:<id>` 自由节点 / `s:<id>` 图形 / `f:<id>` Frame。

/** 按下这个节点时要不要保住现有的多选：已经多选、按的这个在里面、没按 Shift（Shift 是累加/取消累加，照旧）。 */
export function keepsGroupOnPress(sel: readonly string[], key: string, shift: boolean): boolean {
  return !shift && sel.length > 1 && sel.includes(key)
}

/** 按下→松手之间挪动不到这么多像素，算「点了一下」而不是「拖了一下」 */
export const CLICK_SLOP_PX = 4

export function isClick(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < CLICK_SLOP_PX
}

export interface SelTargets {
  /** Frame 内节点 */
  nodes: { fid: string; nid: string }[]
  /** 自由节点 id */
  free: string[]
  /** 图形 id */
  shapes: string[]
}

/** 把选中 key 拆成能整组移动的三类。Frame（`f:`）不跟着动：框选本来就不选 Frame，点它标题栏选中的 Frame 自己有拖法。 */
export function groupTargets(sel: readonly string[]): SelTargets {
  const out: SelTargets = { nodes: [], free: [], shapes: [] }
  for (const k of sel) {
    if (k[0] === 'n') {
      const [, fid, nid] = k.split(':')
      if (fid && nid) out.nodes.push({ fid, nid })
    } else if (k[0] === 'p') out.free.push(k.slice(2))
    else if (k[0] === 's') out.shapes.push(k.slice(2))
  }
  return out
}

/** 整组拖拽是否成立：选中里至少 2 个可移动对象，且被拖的这个在里面 */
export function isGroupDrag(sel: readonly string[], key: string): boolean {
  if (!sel.includes(key)) return false
  const t = groupTargets(sel)
  return t.nodes.length + t.free.length + t.shapes.length > 1
}
