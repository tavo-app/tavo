export type IslandMode = 'collapsed' | 'list' | 'notice'

/**
 * 命中区上报（原生宿主按它切点穿，Host.swift applyMouse）：每次渲染后量一次，取整后和上一次发出的一样就不发。
 * 不能只在「尺寸变了」时报（发版前审查 R1）：收成点后刘海宽一变（合盖、接外接屏），点挪了位置、尺寸没变，
 * ResizeObserver 不触发，宿主还按旧矩形接鼠标 —— 点看得见点不着，旧位置一块看不见的区域吞点击。
 * 取整和原来一样：左上往外取整、右下往外取整，矩形只会比岛大一点、不会小
 */
export function createHitReporter(send: (x: number, y: number, w: number, h: number) => void): (r: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>) => void {
  let last = ''
  return (r) => {
    const x = Math.floor(r.left), y = Math.floor(r.top)
    const w = Math.ceil(r.right) - x, h = Math.ceil(r.bottom) - y
    const key = `${x},${y},${w},${h}`
    if (key === last) return
    last = key
    send(x, y, w, h)
  }
}

export function modeAfterTap(_mode: IslandMode): 'list' {
  // 三种都去列表：折叠着 → 展开；在详情里 → 回到列表；已经是列表 → 原样
  return 'list'
}
