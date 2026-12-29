// 多选整组拖拽 / 按下选中：读写 store 的那一半（纯判定在 groupDrag.ts，有单测）。
// 三种节点（文件 / 组件 / 终端·对话）与自由节点、图形各有一份「按下选中 + 拖」的实现，
// 这里只放它们共用的两件事，免得再长出第四份：
//   pressSelect —— 按下时怎么改选中集合（已多选就保住，点一下才收成单个）
//   startGroupDrag —— 被拖的在多选里就整组一起动
import { useStore } from '../../store'
import type { useCanvasDrag } from './useResizeDrag.ts'
import { groupTargets, isClick, isGroupDrag, keepsGroupOnPress } from './groupDrag.ts'

type BeginDrag = ReturnType<typeof useCanvasDrag>

/** 节点 / 图形被按下时更新选中集合。
 *  · Shift：累加 / 取消累加，照旧
 *  · 按的是已多选里的一个：保住整组（拖和右键菜单都要它）；左键没拖就松手 = 点了一下，这时才收成这一个
 *  · 其余：非累加选中这一个（右键按下也一样，右键菜单对着它） */
export function pressSelect(key: string, ev: { shiftKey: boolean; button: number; clientX: number; clientY: number }): void {
  const st = useStore.getState()
  if (ev.shiftKey) { st.toggleCanvasSel(key, true); return }
  if (keepsGroupOnPress(st.canvasSel, key, false)) {
    if (ev.button !== 0) return
    const x0 = ev.clientX, y0 = ev.clientY
    window.addEventListener('mouseup', (up) => {
      const cur = useStore.getState().canvasSel
      if (isClick(up.clientX - x0, up.clientY - y0) && keepsGroupOnPress(cur, key, false)) useStore.getState().toggleCanvasSel(key, false)
    }, { once: true, capture: true })
    return
  }
  st.toggleCanvasSel(key, false)
}

/** 被拖的这个在多选里 → 整组（Frame 内节点、自由节点、图形）按同一个位移一起动，返回 true；否则返回 false 让调用方走自己的单个拖拽。
 *  整组拖不做「悬停 1 秒吸入子 Frame」和「落到终端插路径」——那两个只对单个模块有意义，一次吸入 / 插入一堆太容易误触。 */
export function startGroupDrag(key: string, e: { clientX: number; clientY: number }, beginDrag: BeginDrag): boolean {
  const st = useStore.getState()
  if (!isGroupDrag(st.canvasSel, key)) return false
  const t = groupTargets(st.canvasSel)
  const cv = st.canvas
  const nodes = t.nodes.flatMap(({ fid, nid }) => {
    const n = cv.frames.find((f) => f.id === fid)?.nodes.find((x) => x.id === nid)
    return n ? [{ fid, nid, x: n.x, y: n.y }] : []
  })
  const free = t.free.flatMap((id) => { const n = cv.freeNodes.find((x) => x.id === id); return n ? [{ id, x: n.x, y: n.y }] : [] })
  const shapes = t.shapes.flatMap((id) => { const s = cv.shapes.find((x) => x.id === id); return s ? [{ id, x: s.x, y: s.y }] : [] })
  const scale = cv.viewport.scale
  const sx = e.clientX, sy = e.clientY
  beginDrag(
    (ev) => {
      const dx = (ev.clientX - sx) / scale, dy = (ev.clientY - sy) / scale
      const s = useStore.getState()
      nodes.forEach((n) => s.moveNode(n.fid, n.nid, n.x + dx, n.y + dy))
      free.forEach((n) => s.moveFreeNode(n.id, n.x + dx, n.y + dy))
      shapes.forEach((sh) => s.updateShape(sh.id, { x: sh.x + dx, y: sh.y + dy }))
    },
    () => {
      const s = useStore.getState()
      nodes.forEach((n) => s.settleNode(n.fid, n.nid)) // 松手若与组外的模块重叠则挪开（和单个拖拽同一规则）
      free.forEach((n) => s.settleFreeNode(n.id))
    }
  )
  return true
}
