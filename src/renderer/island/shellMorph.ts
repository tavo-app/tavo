// 外壳宽高过渡的纯计算（2026-11-26 灵动岛第三批「过程动效」，用户：宽高一变不要硬切，要有过渡）。
//
// 难点不在 CSS，在窗口：岛的窗口严格跟内容等大（多出来的透明区会挡住底下的点击），而窗口不能逐帧改尺寸 ——
// 每帧一次跨进程往返，会一格一格地跳（island.css「高度每变一帧就触发一次上报」那段注释）。所以「先撑后收」：
//   · 过渡开始时把「新旧尺寸取大」的包络报给主进程，窗口一步撑到位；
//   · 外壳在窗口里做宽高过渡；要比窗口现在大时晚一点起步，等窗口先撑开，免得边缘被窗口裁掉；
//   · 过渡结束再把新尺寸报上去，窗口收回。
// 代价：过渡那几百毫秒里包络多出来的透明区会挡住底下的点击（方案页风险 2，决策码里认过的取舍）。
// 这里只放纯函数（有单测）；碰 DOM 的部分在 useShellMorph.ts。

export interface Size {
  w: number
  h: number
}

/** 外壳长高 / 收短的时长：方案页动效表「展开列表 / 收起 / 审批到达 / 行 → 详情」的外壳都是 350 */
export const MORPH_MS = 350
/** 要比窗口现在大时，外壳晚这么久再起步：等主进程把窗口撑开（Electron 一跳 IPC；原生宿主多两跳，实测都在几毫秒） */
export const GROW_DELAY_MS = 60
/** 收尾兜底：transitionend 没来（被打断、窗口不可见时动画不跑）也要按时把尺寸报回去，不能让窗口一直撑着 */
export const MORPH_SLACK_MS = 120
/** 半个像素以内当作没变：小数像素的上下取整不该触发一次过渡 */
export const SIZE_EPS = 0.5

export function sameSize(a: Size | null | undefined, b: Size | null | undefined, eps = SIZE_EPS): boolean {
  if (!a || !b) return a === b
  return Math.abs(a.w - b.w) <= eps && Math.abs(a.h - b.h) <= eps
}

/** 新旧两个尺寸逐维取大：过渡期间窗口要装得下外壳的每一帧 */
export function envelopeOf(a: Size, b: Size): Size {
  return { w: Math.max(a.w, b.w), h: Math.max(a.h, b.h) }
}

export interface MorphPlan {
  from: Size
  to: Size
  /** 过渡期间报给主进程的窗口尺寸 */
  envelope: Size
  /** 外壳晚多久起步（毫秒）：包络比窗口现在大就要等它先撑开 */
  delayMs: number
  /** 哪几维真的在变（只等真在变的那几维的 transitionend） */
  width: boolean
  height: boolean
}

/**
 * 从「现在看得见的尺寸」到「内容的自然尺寸」要不要过渡、怎么过渡。返回 null = 不用过渡（一样大）。
 * windowNow 是上一次报给主进程的尺寸（= 窗口现在多大；还没报过给 null，当作要等）。
 */
export function planMorph(cur: Size, target: Size, windowNow: Size | null): MorphPlan | null {
  if (sameSize(cur, target)) return null
  const envelope = envelopeOf(cur, target)
  const grows = !windowNow || envelope.w > windowNow.w + SIZE_EPS || envelope.h > windowNow.h + SIZE_EPS
  return {
    from: cur,
    to: target,
    envelope,
    delayMs: grows ? GROW_DELAY_MS : 0,
    width: Math.abs(cur.w - target.w) > SIZE_EPS,
    height: Math.abs(cur.h - target.h) > SIZE_EPS
  }
}

/** 视图身份：换了它，内容区就是「另一屏」，旧的一屏留一份副本淡出、新的一屏重新淡入。
 *  同一屏里的变化（列表多一行、结论展开）不换身份，只让外壳跟着长短 */
export function viewKeyOf(mode: 'collapsed' | 'list' | 'notice', viewId: string | null): string {
  return mode === 'notice' ? 'notice:' + (viewId ?? '') : mode
}
