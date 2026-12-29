// 低频切帧：按帧序列里每一帧自己的时长一格格往下走，看不见时落回第 0 帧停表。纯逻辑，定时器由外面给（测试里用假时钟）。
//
// 走法和像素团子（Dango.tsx）里内联的那段一致：不用 CSS 无限动画（scripts/check-animations.mjs 那道闸的由来 ——
// 常驻的呼吸点把 GPU 烧到过 23%），只在换帧的那一刻动一下。「什么时候算看不见」由调用方判（卸载、隐藏、滚出屏幕、
// 窗口失焦、系统减弱动态效果），这里只管走与停。
//
// 同屏有好几个头像时另有两条（2026-11-27，头像进了侧栏和协作看板之后）：
//   · 在跑的灯要一起闪 —— 给 `now`，帧的位置就由「现在几点」算出来，先后出现的实例落在同一个节拍上；
//   · 空闲的眼睛别一起眨 —— 给 `firstDelay`，第一下各等各的（之后各按自己的周期），一列头像不会同一刻齐刷刷眨眼。
//     各等多久由名额号定（`createSlotPool` 发号、`blinkStagger` 换算），号要连续才错得开。
export interface TickerClock {
  after(cb: () => void, ms: number): number
  clear(id: number): void
}

export interface TickerOptions {
  /** 现在几点（毫秒，同一个窗口里大家用同一个钟）。给了就对齐到全局节拍，不给就各走各的 */
  now?: () => number
  /** 从第 0 帧起步时先等多久：乘在第一帧时长上的系数（0.05–1，默认 1）。**每次起步都用** —— 刚出现时用，
   *  停过再回来（窗口重新拿到焦点、滚回屏幕）也用，不然一屏头像同时恢复就会一起眨。只在没给 `now` 时有用 */
  firstDelay?: number
}

export interface FrameTicker {
  /** 看得见就走；看不见就落回第 0 帧停表，回来从第 0 帧重新计时（对齐模式下回来直接接上当下的节拍） */
  setVisible(visible: boolean): void
  dispose(): void
}

/** 观察器一次回调可能攒了同一个元素的好几条记录（快速滚出又滚回）：最新的状态是最后一条 */
export function latestIntersecting(entries: ReadonlyArray<{ isIntersecting: boolean }>): boolean {
  return entries[entries.length - 1]?.isIntersecting ?? false
}

/** 头像占的名额号 → 0.3–1 之间的一个数，给 `firstDelay` 用。
 *  按黄金分割一步步跳：挨着的两个号差得最开，一整段连续的号也铺得匀（随手散列的话，十个里总有两个凑到一起）。
 *  **只对连续的号管用**：号是散的时候，差 13 / 21 / 34 的两个几乎同时眨，而且周期一样、会一直一起眨下去 ——
 *  所以号不能用「第几个出现」这种只增不减的计数，要从 `createSlotPool` 领（同时挂着的头像的号始终连续） */
export function blinkStagger(slot: number): number {
  const n = Number.isFinite(slot) ? Math.abs(Math.trunc(slot)) : 0
  return 0.3 + 0.7 * ((n * 0.6180339887498949) % 1)
}

export interface SlotPool {
  /** 领一个号：最小的空号 */
  claim(): number
  /** 还号（卸载时）。还一个没占着的号不出错 */
  release(slot: number): void
}

/** 错开眨眼用的名额：同时挂着的头像各占一个号，卸载时还回来，新来的先补空出来的号。
 *  这样不管头像挂了卸、卸了挂多少轮，同时在的那几个的号都是 0、1、2…… 连着的 */
export function createSlotPool(): SlotPool {
  const taken = new Set<number>()
  return {
    claim() {
      let n = 0
      while (taken.has(n)) n++
      taken.add(n)
      return n
    },
    release(slot) {
      taken.delete(slot)
    }
  }
}

/** 角色头像的走法：在跑的对齐到全局节拍（灯一起闪），空闲的按名额号把第一下错开（眼睛不一起眨）。在跑的用不着号 */
export function faceTickerOptions(state: 'idle' | 'run', slot: number, now: () => number): TickerOptions {
  return state === 'run' ? { now } : { firstDelay: blinkStagger(slot) }
}

export function createFrameTicker(durations: readonly number[], onStep: (step: number) => void, clock: TickerClock, options: TickerOptions = {}): FrameTicker {
  const total = durations.reduce((sum, ms) => sum + ms, 0)
  const now = options.now
  const aligned = now !== undefined && total > 0
  const first = Math.min(1, Math.max(0.05, options.firstDelay ?? 1))
  let timer = 0
  let step = 0
  let running = false
  let disposed = false
  /** 对齐模式：这一刻落在哪一帧、离下一次换帧还有多久 */
  const beat = (t: number): [step: number, wait: number] => {
    let rest = ((t % total) + total) % total
    for (let i = 0; i < durations.length; i++) {
      if (rest < durations[i]) return [i, durations[i] - rest]
      rest -= durations[i]
    }
    return [0, durations[0]]
  }
  const show = (next: number): void => { if (next !== step) { step = next; onStep(step) } }
  const tick = (): void => {
    let wait: number
    if (aligned) {
      // 定时器可能早一点或晚一点醒：帧按现在的时间算，没到节拍就不换，等到节拍再醒
      const [at, left] = beat(now())
      show(at)
      wait = Math.max(1, left)
    } else {
      step = (step + 1) % durations.length
      onStep(step)
      wait = durations[step]
    }
    // 回调里可能当场叫停或收掉：那就别再挂下一个，不然这一个没人清得掉
    if (running) timer = clock.after(tick, wait)
  }
  return {
    setVisible(visible) {
      if (disposed || durations.length < 2 || visible === running) return
      running = visible
      if (!visible) {
        clock.clear(timer)
        show(0)
        return
      }
      if (aligned) {
        const [at, left] = beat(now())
        show(at)
        if (running) timer = clock.after(tick, Math.max(1, left))
        return
      }
      timer = clock.after(tick, durations[0] * first)
    },
    dispose() {
      disposed = true
      running = false
      clock.clear(timer)
    }
  }
}
