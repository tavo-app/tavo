// 灵动岛「过程动效」的纯计算（2026-11-26 第三批）：飞行怎么配对、行怎么从旧位置滑到新位置、卡片从哪一行铺开。
// 碰 DOM 的部分在 MotionStage.tsx / iconMorph.ts；这里只放纯函数（motionPlan.test.ts 钉着）。
//
// **坐标一律相对外壳「上沿中点」**：x 是离外壳竖直中线多远，y 是离外壳上沿多远。
// 外壳过渡宽高时左右对称地伸缩、上沿不动（窗口按屏幕中线居中摆，见 useShellMorph.ts），内容区也居中，
// 所以同一个东西在过渡前、过渡中、过渡后用这个原点量出来的位置都算数；窗口先撑后收、页面跟着变宽也不影响。

import { taskIdOfNotice } from '../../shared/noticeLabel.ts'

/** 一个元素的位置和大小，相对外壳上沿中点 */
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export const centerOf = (b: Box): { x: number; y: number } => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

// ── 时长与错峰：方案页动效表的数（令牌只有 150 / 240 / 350，余韵 700，错峰一档 35）──
export const FAST_MS = 150
export const MED_MS = 240
export const SLOW_MS = 350
export const TRAIL_MS = 700
export const STAGGER_MS = 35

// ── 曲线：WAAPI 的 easing 只认字面值、不认 var()。和 island.css 里 .isl-root 的 --ease-out / --ease-in / --ease-spring
// 同值（motionPlan.test.ts 钉着，改那边这里跟着改）──
export const EASE_OUT = 'cubic-bezier(0.32, 0.72, 0, 1)'
export const EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)'
export const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
/** 飞行的横向用缓入缓出、纵向用缓出：两轴曲线不同，轨迹才是一道弧（方案页「飞行两轴曲线不同」） */
export const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)'

/** cubic-bezier(x1, y1, x2, y2) 在时间进度 x（0–1）处的进度。要在 JS 里知道「一段 CSS / WAAPI 过渡此刻走到哪了」时用 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const at = (a: number, b: number, s: number): number => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  return (x: number): number => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (at(x1, x2, mid) < x) lo = mid
      else hi = mid
    }
    return at(y1, y2, (lo + hi) / 2)
  }
}
/** EASE_OUT 那条曲线 */
export const easeOutAt = cubicBezier(0.32, 0.72, 0, 1)

/**
 * 一个正从 from 滑向 to 的东西（SLOW_MS、EASE_OUT、从 0 时刻起步）在 t 毫秒时在哪。
 * 展开列表时摞被多出来的收成点按钮挤着往左滑（MotionStage.flipTop），飞行的团子晚一点才起飞，起点要取摞那时滑到的地方
 */
export function slidingAt(from: Box, to: Box, t: number): Box {
  const k = 1 - easeOutAt(t / SLOW_MS)
  return { x: to.x + (from.x - to.x) * k, y: to.y + (from.y - to.y) * k, w: to.w, h: to.h }
}

/** 展开列表：摞里第 n 只团子晚多久起飞。比外壳晚一拍（35），之后一只隔两档（70）—— 方案页「飞行 350，错峰 70」。
 *  外壳要等窗口先撑开才起步（shellMorph.GROW_DELAY_MS），飞行跟着它一起往后挪，不然团子起飞时外壳还是一条，下半截被裁掉 */
export function expandFlightDelay(n: number, shellDelay: number): number {
  return shellDelay + STAGGER_MS + n * STAGGER_MS * 2
}

/** 列表一行一行进：第 n 个（分组标题也算一个）晚多久。展开时比飞行晚两拍起步（70），回到列表时不用等飞行 */
export function rowEnterDelay(n: number, afterFlights: boolean): number {
  return (afterFlights ? STAGGER_MS * 2 : 0) + Math.min(n, 8) * STAGGER_MS
}

// ── 行的身份（data-fk）──
// 在跑的一行是 r:<ptyId>，一条待处理是 n:<通知 id>，分组标题是 g:<组名>。
// 通知 id 是「ptyId:完成时刻」（machine.noticeIdOf），所以从通知认得出它是哪个终端的
export const fkRun = (ptyId: string): string => 'r:' + ptyId
export const fkNotice = (id: string): string => 'n:' + id
export const fkGroup = (group: string): string => 'g:' + group
/** 通知 id → 它的终端（和 Island.tsx 里 一样走 taskIdOfNotice） */
export const ptyOfNotice = taskIdOfNotice

/**
 * 换了状态的行：这一次新出现的一条待处理，它的终端上一次还是「在跑」那一行、这一次那一行没了 ——
 * 是同一件事从「在跑」变成了「完成 / 等你」。返回 新行 → 旧行（新行的「之前」借用在跑那一行的位置和图标）。
 * 终端还在跑、同时又冒出一条（响铃 / 问你一句）不算：两行讲的是两件事，在跑那一行还在
 */
export function turnedRows(before: Iterable<string>, after: Iterable<string>): Map<string, string> {
  const was = new Set(before)
  const now = new Set(after)
  const out = new Map<string, string>()
  for (const fk of now) {
    if (!fk.startsWith('n:') || was.has(fk)) continue
    const run = fkRun(ptyOfNotice(fk.slice(2)))
    if (was.has(run) && !now.has(run)) out.set(fk, run)
  }
  return out
}

export interface RelistPlan {
  /** 留下来的行 / 标题：从旧位置（dx, dy 是旧 − 新）滑到新位置；turned = 换了状态、借用旧行位置的那一行 */
  moved: { fk: string; from: string; dx: number; dy: number; turned: boolean }[]
  /** 新出现的：原地淡入 */
  entered: string[]
  /** 走掉的：留个副本在旧位置淡出 */
  left: string[]
}

/** 列表里增减、换分组：哪些滑、哪些进、哪些走（FLIP）。eps 以内的位移不算动 */
export function planRelist(before: Map<string, Box>, after: Map<string, Box>, eps = 0.5): RelistPlan {
  const turned = turnedRows(before.keys(), after.keys())
  const used = new Set<string>()
  const moved: RelistPlan['moved'] = []
  const entered: string[] = []
  for (const [fk, a] of after) {
    const from = before.has(fk) ? fk : turned.get(fk)
    const b = from ? before.get(from) : undefined
    if (!from || !b) { entered.push(fk); continue }
    used.add(from)
    const dx = b.x - a.x
    const dy = b.y - a.y
    const isTurned = from !== fk
    if (isTurned || Math.abs(dx) > eps || Math.abs(dy) > eps) moved.push({ fk, from, dx, dy, turned: isTurned })
  }
  const left = [...before.keys()].filter((fk) => !after.has(fk) && !used.has(fk))
  return { moved, entered, left }
}

/**
 * 行长成详情卡：卡片从那一行的位置铺开到自己的位置。返回起点的 clip-path inset（上右下左各缩进多少）。
 * 那一行在卡片外面（列表很长、点的是下面的行）时贴着卡片那一侧的边起步，至少留 2px，别让裁剪区变成空的
 */
export function unfoldInset(row: Box, card: Box): { top: number; right: number; bottom: number; left: number } {
  const MIN = 2
  let top = Math.max(0, row.y - card.y)
  let bottom = Math.max(0, card.y + card.h - (row.y + row.h))
  let left = Math.max(0, row.x - card.x)
  let right = Math.max(0, card.x + card.w - (row.x + row.w))
  if (top + bottom > card.h - MIN) {
    if (top > card.h - MIN) { top = card.h - MIN; bottom = 0 } else bottom = card.h - MIN - top
  }
  if (left + right > card.w - MIN) {
    if (left > card.w - MIN) { left = card.w - MIN; right = 0 } else right = card.w - MIN - left
  }
  return { top, right, bottom, left }
}

/** 飞行配对：按 id 把起点和终点对上（顺序跟起点走）；任一边没有的不飞 */
export function pairFlights(from: Map<string, Box>, to: Map<string, Box>): { id: string; from: Box; to: Box }[] {
  const out: { id: string; from: Box; to: Box }[] = []
  for (const [id, f] of from) {
    const t = to.get(id)
    if (t) out.push({ id, from: f, to: t })
  }
  return out
}
