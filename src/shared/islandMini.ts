// 灵动岛「收成一颗点」的几何（2026-11-26 第三批）：点摆在哪，主进程摆窗口和渲染层演「整块缩成点」用同一份。
//
// 收成点时窗口挪到**刘海左边**，不再居中 —— 居中的话那颗点正好被刘海盖住。
// 没刘海的屏幕（外接显示器）没有可让的位置，就贴屏幕中线偏左一点，视觉上仍是「在摄像头那一侧」。
// 渲染层要在窗口还没挪过去的那几百毫秒里，先把外壳缩到「那颗点将来在的位置」，所以它也得知道这个位置。

/** 点和刘海之间留的缝 */
export const MINI_GAP = 8
/** 没刘海时，假装中间有这么宽的一半要让开 */
const NO_NOTCH_HALF = 60
/** 收成点时的窗口边长：.isl-mini 18 + .isl-root.mini 四周各 4（island.css；islandMini.test 钉着） */
export const MINI_WINDOW = 26

/** 收成点时窗口左缘相对屏幕中线的偏移（负数 = 在中线左边）。w = 窗口宽 */
export function miniWindowLeft(notchW: number, w: number): number {
  return -(notchW > 0 ? notchW / 2 : NO_NOTCH_HALF) - w - MINI_GAP
}

/** 那颗点的中心相对屏幕中线的偏移（也就是相对展开时外壳中线的偏移：外壳按屏幕中线居中） */
export function miniDotCenterX(notchW: number, w = MINI_WINDOW): number {
  return miniWindowLeft(notchW, w) + w / 2
}
