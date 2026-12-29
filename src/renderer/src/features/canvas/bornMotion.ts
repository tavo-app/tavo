// Frame / 节点的「出生」动画（2026-10-08）：只在**新建**之后第一次可见时播一次。
//
// 信号来自 `store/canvas/born.ts`（新建 action 登记、这里一次性取走）——
// 为什么不能拿「挂载」当信号，那边的文件头写着。这里只管「怎么动」。
//
// ── 为什么用 WAAPI（el.animate）而不是 CSS 类 ─────────────────────────────
// 1. **不碰 React 管的 className / style**：节点的 className 随选中、最大化随时重写，
//    手动加的类会被冲掉、动画半路断；而 `.pane` 的内联 transform 是 React 下发的
//    `scale(vp.scale)`，写内联样式会把它盖掉（useFlip.ts 记着 2026-09-07 那次坐标错乱）。
// 2. **CSS 动画在 display:none → 显示时会重播**（PaneView 隐藏 / 恢复、折叠展开都是这个），
//    WAAPI 跑完就没了，不会被「再次显示」唤醒。
// 3. 跑完自动还原（fill 默认 none），不需要 animationend 收尾 —— 减弱动效时干脆不建动画，
//    也就不存在「animation:none 时事件不来、标记清不掉」的问题。
//
// ── 只动独立的 `scale` / `translate` / `opacity` 属性，不动 `transform` ───────
// 独立变换属性与 `transform` **叠加**而不是互相覆盖：`.pane` 自己的 `scale(vp.scale)`、
// 最大化 FLIP 的 transform 关键帧、拖拽中的位置都不受影响；平移缩放画布时动画照常跑完。
// 只动合成属性 —— 不触发布局，不引起重渲染（这里没有任何 state）。
//
// 关键帧（交互稿的参数）：
//   frame-born  opacity 0→1 · scale .965→1                 --dur-slow  --ease-out
//   node-born   opacity 0→1 · translateY(8px) scale(.985)→无 --dur-med   --ease-out
// 时长与曲线读 base.css 的动效令牌（WAAPI 的 easing 不认 var()，只能读计算值）。
import { useLayoutEffect, type RefObject } from 'react'
import { takeBorn } from '../../store/canvas/born.ts'

export type BornKind = 'frame' | 'node'

/** 动画的 id —— 验收脚本靠它从 `document.getAnimations()` 里认出出生动画。 */
export const BORN_ANIMATION_ID: Record<BornKind, string> = { frame: 'frame-born', node: 'node-born' }

const FALLBACK = { ease: 'cubic-bezier(0.32, 0.72, 0, 1)', fast: 150, med: 240, slow: 350 }
type MotionTokens = { ease: string; fast: number; med: number; slow: number }
let tokens: MotionTokens | null = null

/** 读一次动效令牌并缓存（不分主题，切主题不用重读）。读不到就用同值兜底。
 *  也给面板层附属槽的最大化淡入用（workspace/paneAside.ts）——别再另写一份毫秒解析。
 *  调用方要先判掉减弱动态再读：那时令牌被压成 0.01s，先读会把它缓存下来。 */
export function motionTokens(): MotionTokens {
  if (tokens) return tokens
  const cs = getComputedStyle(document.documentElement)
  const ms = (name: string, fb: number): number => {
    const v = cs.getPropertyValue(name).trim()
    const n = parseFloat(v)
    if (!Number.isFinite(n) || n <= 0) return fb
    return v.endsWith('ms') ? n : n * 1000
  }
  tokens = {
    ease: cs.getPropertyValue('--ease-out').trim() || FALLBACK.ease,
    fast: ms('--dur-fast', FALLBACK.fast),
    med: ms('--dur-med', FALLBACK.med),
    slow: ms('--dur-slow', FALLBACK.slow)
  }
  return tokens
}

/**
 * 在元素上播一次出生动画。减弱动效时不播。**永远不抛错** —— 装饰动画失败不能把画布带进错误边界。
 *
 * @param originTopLeft 元素自己的 `transform-origin` 是 `0 0`（`.pane` 为了画布位图缩放这么设）。
 *   独立 `scale` 用的是同一个原点，缩放会往左上角收；这里用 translate 把中心补回来，
 *   看起来仍是「原地」缩放。**不能改 transform-origin** —— 那会连带改掉它自己的 scale(vp.scale)。
 */
export function playBorn(el: HTMLElement, kind: BornKind, opts: { originTopLeft?: boolean } = {}): Animation | null {
  try {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return null
    if (typeof el.animate !== 'function') return null
    const t = motionTokens()
    const s = kind === 'frame' ? 0.965 : 0.985
    const dy = kind === 'frame' ? 0 : 8
    let dx0 = 0
    let dy0 = dy
    if (opts.originTopLeft) {
      // 独立 translate 落在父层坐标里：.pane 浮在屏幕坐标层，8px 要乘上它自己的画布缩放，
      // 才跟画布世界里的节点（8px 随世界一起缩）看起来一样高
      const r = el.getBoundingClientRect()
      const k = el.offsetWidth > 0 ? r.width / el.offsetWidth : 1
      dx0 = ((1 - s) * r.width) / 2
      dy0 = ((1 - s) * r.height) / 2 + dy * k
    }
    const from: Keyframe = { opacity: 0, scale: String(s) }
    const to: Keyframe = { opacity: 1, scale: '1' }
    if (dx0 || dy0) {
      from.translate = `${dx0.toFixed(2)}px ${dy0.toFixed(2)}px`
      to.translate = '0px 0px'
    }
    return el.animate([from, to], {
      duration: kind === 'frame' ? t.slow : t.med,
      easing: t.ease,
      id: BORN_ANIMATION_ID[kind]
    })
  } catch {
    return null
  }
}

/**
 * 节点组件用：元素第一次「可见」且 id 刚被新建 action 登记过 → 播一次。
 *
 * 依赖只有 id 与 visible 两个原始值：平移 / 缩放 / 拖动时它们不变，effect 不跑；
 * 折叠再展开、切空间回来、看板 ↔ 画布切换时 visible 会翻，但登记早被取走（一次性），不会重播。
 * 不返回 cleanup：动画几百毫秒自己结束；元素卸载了动画也就跟着没了。
 *
 * @param opts.extra 与 `ref` 同一个盒子的附属元素（PaneView 的面板层附属槽，见 workspace/paneAside.ts）：
 *   登记只取一次，取到后两个元素各播一遍。关键帧是等比 scale + 按元素自身矩形算的 translate，盒子相同结果就相同。
 */
export function useBornMotion(
  ref: RefObject<HTMLElement | null>,
  id: string | null | undefined,
  visible: boolean,
  kind: BornKind,
  opts: { originTopLeft?: boolean; extra?: RefObject<HTMLElement | null> } = {}
): void {
  const originTopLeft = !!opts.originTopLeft
  const extra = opts.extra
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !id || !visible) return
    if (!takeBorn(id)) return
    playBorn(el, kind, { originTopLeft })
    const side = extra?.current
    if (side) playBorn(side, kind, { originTopLeft })
  }, [ref, id, visible, kind, originTopLeft, extra])
}
