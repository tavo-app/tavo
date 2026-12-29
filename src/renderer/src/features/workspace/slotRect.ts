// 元素在整页里的**排版**位置与尺寸（累加 offset*），不含 transform：外壳正在滑入时也量得到它最终的位置。
// 只用于祖先都不滚动的槽位（看板 / 时间线右侧对话窗、.pane-layer 自己）。
export function slotRect(el: HTMLElement): { left: number; top: number; w: number; h: number } {
  let left = 0, top = 0
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) {
    left += e.offsetLeft + (e === el ? 0 : e.clientLeft)
    top += e.offsetTop + (e === el ? 0 : e.clientTop)
  }
  return { left, top, w: el.offsetWidth, h: el.offsetHeight }
}
