// 放大手势中「临时钉住栅格比例」（2026-11-02，缩放闪屏调查路线 1）。
//
// 背景：画布缩放是脚本每步改世界层 transform: scale()。Chrome 53 起，没有 `will-change: transform` 的内容在**每一步**缩放变化时
// 都按新倍率重新栅格（Chrome 官方：will-change: transform = 「请快速动画它」）。120Hz 屏上每帧只有 8ms，一张 30+ Frame 的画布
// 连续放大时图块跟不上，合成器就画缺了块的一帧（白卡 + 底色闪一下）。2026-11-02 在正式版上抓 40 秒追踪：缺内容帧 44、缺图块 7189、丢帧 486。
//
// 做法（Chrome 博客的建议：手势开始加、结束撤）：**只在放大时**给世界层挂 will-change: transform，手势中图块不再逐步重栅格，
// GPU 直接把旧图块放大合成（会暂时变糊）；停手 SETTLE_MS 后撤掉，一次性按终值重栅格变清晰。
//
// ⚠️ 03b「画布世界层不加 will-change」是为**常驻**钉住写的：1.0 倍栅格好的层缩到 0.3 倍还按 1.0 倍栅格，图块内存 ×11~25、顶满 512MB 预算。
// 所以这里的约束一条都不能松：
//   1. 只在放大（scale 变大）时钉；一旦开始缩小立刻撤，缩小的每一步照旧按新倍率重栅格（图块只会变少）；
//   2. 钉住后相对钉住时的倍率最多放大 MAX_BLUR 倍（Chromium 自己捏合时也是 2 倍一档），再大就撤了重钉：先撤掉让它在下一帧按当前倍率重栅格，再 rAF 里挂回；
//   3. 单步跨度 > MAX_BLUR（「适应全部」这类跳变）不钉；
//   4. 停手 SETTLE_MS 一定撤；没撤的话下一次缩放时 pin 状态也会被 reset 纠正；
//   5. 应急关闭 localStorage['eas.zoomPin']='0'（立即生效）。
//
// 纯状态机在这里（可单测），DOM 副作用只有 applyZoomPin 里那几行。

export const MAX_BLUR = 2
export const SETTLE_MS = 200
const FLAG = 'eas.zoomPin'
/** 低于这个倍率放大不钉。默认 0 = 放大一律钉。
 *  一度设成 1（担心带 will-change 的层栅格比例不低于原生倍率，低倍率时图块更多更重——03b 记过 3.3~5 倍 / 图块内存 ×11~25）；
 *  2026-11-02 配对实测推翻了这个担心：夹具 / 真实画布副本从 0.25、0.35、0.4、0.6 起放大，钉住后缺内容帧 5~13 → 0~3、
 *  图块超限警告 174~350 → 36~60（0.25 起点）/ 0~15 → 0~4（0.35）、GPU 内存 ±100MB、输入延迟中位数持平——因为只在放大时钉、停手即撤、缩小立刻撤，
 *  钉住的是「刚栅格好的当前倍率」，不是常驻的 1 倍。实验开关 localStorage['eas.zoomPinMin']（数字）覆盖默认值。 */
export const MIN_PIN_SCALE = 0
export function minPinScale(): number {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem('eas.zoomPinMin') : null
    const n = v === null ? NaN : Number(v)
    return Number.isFinite(n) ? n : MIN_PIN_SCALE
  } catch {
    return MIN_PIN_SCALE
  }
}

export type PinAction = 'pin' | 'unpin' | 'repin' | null

export interface ZoomPinState {
  pinned: boolean
  /** 钉住时的栅格倍率（= 钉住那一刻之前的缩放） */
  pinScale: number
  last: number | null
}

export function initialPinState(): ZoomPinState {
  return { pinned: false, pinScale: 1, last: null }
}

/** 缩放值变了一次：返回要对 DOM 做的动作，并就地更新状态 */
export function onScale(st: ZoomPinState, scale: number): PinAction {
  const prev = st.last
  st.last = scale
  if (prev === null || scale === prev || !(scale > 0) || !(prev > 0)) return null
  if (scale < prev) {
    // 缩小：马上撤（缩小时钉住 = 图块栅格比屏幕需要的大，内存爆炸，见 03b）
    if (st.pinned) {
      st.pinned = false
      return 'unpin'
    }
    return null
  }
  // 放大
  if (!st.pinned) {
    if (scale / prev > MAX_BLUR || prev < minPinScale()) return null // 跳变式放大、低于原生倍率都不钉，照旧一次重栅格
    st.pinned = true
    st.pinScale = prev
    return 'pin'
  }
  if (scale / st.pinScale > MAX_BLUR) {
    st.pinScale = scale // 撤了重钉：下一帧按当前倍率重栅格，之后相对它再放大 MAX_BLUR 倍
    return 'repin'
  }
  return null
}

/** 停手了（SETTLE_MS 内没有新的缩放变化） */
export function onSettle(st: ZoomPinState): PinAction {
  if (!st.pinned) return null
  st.pinned = false
  return 'unpin'
}

// ───────── DOM 副作用 ─────────

/** 应急开关每次缩放变化时现读（只在倍率真变了才走到这里，一次 getItem 微秒级）；这样测量脚本 / 用户改了不用重载也生效 */
function off(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(FLAG) === '0'
  } catch {
    return false
  }
}

interface Ctl {
  st: ZoomPinState
  timer: ReturnType<typeof setTimeout> | null
  gen: number
}
const ctls = new WeakMap<HTMLElement, Ctl>()

function apply(el: HTMLElement, action: PinAction, ctl: Ctl): void {
  if (action === 'pin') el.style.willChange = 'transform'
  else if (action === 'unpin') el.style.willChange = ''
  else if (action === 'repin') {
    el.style.willChange = ''
    const gen = ++ctl.gen
    requestAnimationFrame(() => {
      // 这一帧里又缩小 / 停手撤掉了就不挂回
      if (ctl.gen === gen && ctl.st.pinned) el.style.willChange = 'transform'
    })
  }
}

/** 世界层 transform 每次写入后调：按缩放值变化钉住 / 撤掉 will-change（每次只在放大时短暂挂着） */
export function applyZoomPin(el: HTMLElement, scale: number): void {
  let ctl = ctls.get(el)
  if (ctl && ctl.st.last === scale) return // 倍率没变（纯平移 / 每次渲染后的补写）：什么都不做
  if (off()) {
    if (ctl?.st.pinned) {
      ctl.st.pinned = false
      el.style.willChange = ''
    }
    return
  }
  if (!ctl) {
    ctl = { st: initialPinState(), timer: null, gen: 0 }
    ctls.set(el, ctl)
  }
  const had = ctl.st.last
  const action = onScale(ctl.st, scale)
  if (action) {
    ctl.gen++ // 任何动作都让还没跑的 repin 回调作废
    apply(el, action, ctl)
  }
  if (scale !== had) {
    if (ctl.timer) clearTimeout(ctl.timer)
    ctl.timer = setTimeout(() => {
      ctl!.timer = null
      const a = onSettle(ctl!.st)
      if (a) {
        ctl!.gen++
        apply(el, a, ctl!)
      }
    }, SETTLE_MS)
  }
}
