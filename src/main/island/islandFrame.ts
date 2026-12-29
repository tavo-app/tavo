
import { miniWindowLeft } from '../../shared/islandMini.ts'

/** 固定成多大：= 宿主 bounds 的上限（Host.swift）= handleIslandResize 的夹取上限 = 协议里 resize 的上限，岛长不出这个框。
 *  islandFrame.test.ts 钉着这几处一致 */
export const NATIVE_FRAME_W = 760
export const NATIVE_FRAME_H = 420

/**
 * @param mid 屏幕中线（全局坐标 x）：岛在网页里水平居中，窗口中线对准它，岛就在屏幕中线上
 * @param top 上沿：有刘海贴屏幕物理上沿，没刘海挂菜单栏下方（同 placeWindow）
 */
export function nativeIslandFrame(mid: number, top: number): { x: number; y: number; width: number; height: number } {
  return { x: Math.round(mid - NATIVE_FRAME_W / 2), y: top, width: NATIVE_FRAME_W, height: NATIVE_FRAME_H }
}

type Rect = { x: number; y: number; width: number; height: number }
/** 主屏几何：bounds / workArea 照 Electron 的 Display，notchW 是 island.ts notchOf 算的刘海宽（没刘海 0） */
export interface IslandScreenGeom { bounds: Rect; workArea: Rect; notchW: number }

/** 岛的上沿：有刘海贴屏幕物理上沿，没刘海挂菜单栏下方 4pt（placeWindow 与 islandContentRect 共用） */
export function islandTop(g: IslandScreenGeom): number {
  return g.notchW > 0 ? g.bounds.y : g.workArea.y + 4
}

/** 岛（看得见的那块，不是原生宿主的固定大窗口）在屏幕上占哪块：展开时按屏幕中线居中，收成点时挪到刘海左边
 *  （公式 shared/islandMini.ts，渲染层演「整块缩成点」、Electron 岛摆窗口都用它）。
 *  2026-12-06 起主窗口拿到焦点时用它核对「鼠标是不是真的指着岛」，不信岛页面的悬停记账。 */
export function islandContentRect(g: IslandScreenGeom, size: { w: number; h: number }, mini: boolean): Rect {
  const w = Math.round(size.w)
  const h = Math.round(size.h)
  const mid = g.bounds.x + g.bounds.width / 2
  const x = mini ? Math.round(mid + miniWindowLeft(g.notchW, w)) : Math.round(g.bounds.x + (g.bounds.width - w) / 2)
  return { x, y: islandTop(g), width: w, height: h }
}

/** 点（全局坐标）落没落在岛那块里；四边各留 slack 点的余量（指针贴着边缘读也算） */
export function pointInIsland(p: { x: number; y: number }, r: Rect, slack = 2): boolean {
  return p.x >= r.x - slack && p.x <= r.x + r.width + slack && p.y >= r.y - slack && p.y <= r.y + r.height + slack
}
