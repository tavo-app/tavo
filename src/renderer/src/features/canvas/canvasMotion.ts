// 画布「移动中」冻结（2026-10-22，LibTV 调研报告 P1）。
//
// 镜头在动（滚轮 / 触控板平移、捏合缩放、拖拽平移、小地图、镜头滑行）的这段时间里，给 body 挂 `canvas-moving`：
// 节点 / 面板里的无限循环动画暂停（呼吸点、转圈、扫光）；JS 驱动的两个（ThinkingOrb 的 rAF、思考强度滑块的
// 微动）读 `canvasMoving()` 跳过这一拍。停下 SETTLE_MS 后摘掉；没按键地挪鼠标立刻摘。
//
// **没有照搬 LibTV 的「移动中节点 pointer-events:none」**：实测在 142 节点 / 6 万元素的画布上，
// body 切这条类一次要整片子树重算样式 180~225ms（pointer-events 是继承属性）；动画暂停只要 2ms。
// 冻结 CSS 只放切一次几乎不花钱的属性，见 canvas.css「画布移动中冻结」。
//
// **解冻要确认真停了**：计时器到点时先核对距最后一次移动是否已满 SETTLE_MS，再等一帧（滚轮 / 触控板事件按帧派发，
// 排在 rAF 之前）还没新的移动才摘。长帧里光靠 setTimeout，会抢在排队的下一下滚轮之前摘掉、马上又挂上，来回抖。
//
// **CSS 只写具体类名的后代选择器**，别写 `*`：
// body 上切类时 Chromium 按选择器最右边的类名找要重算的元素，写 `*` 等于整张画布（十几万元素）切一次重算一次。
// 不改毛玻璃（03b「画布卡顿真凶」：毛玻璃无辜），不碰 will-change（03b「画布世界层不加 will-change」）。
// 应急关闭 / 对照测量：localStorage['eas.canvasFreeze'] = '0'。

const CLASS = 'canvas-moving'
const FLAG = 'eas.canvasFreeze'
export const SETTLE_MS = 200

let moving = false
let holds = 0
let timer: ReturnType<typeof setTimeout> | null = null
let disabled: boolean | null = null
let lastMotion = 0
const now = (): number => Date.now()
const nextFrame = (cb: () => void): void => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(cb)
  else cb()
}

function off(): boolean {
  if (disabled === null) {
    try {
      disabled = typeof localStorage !== 'undefined' && localStorage.getItem(FLAG) === '0'
    } catch {
      disabled = false
    }
  }
  return disabled
}

const listeners = new Set<() => void>()

function setMoving(on: boolean): void {
  if (moving === on) return
  moving = on
  if (typeof document !== 'undefined') document.body?.classList.toggle(CLASS, on)
  for (const cb of listeners) cb()
}

/** 冻结开始 / 结束时通知（面板层用它在解冻时按终值重排，见 workspace/paneLayoutVp.ts） */
export function subscribeCanvasMotion(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function settleLater(wait = SETTLE_MS): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (holds > 0) return
    const left = SETTLE_MS - (now() - lastMotion)
    if (left > 0) return settleLater(left)
    const mark = lastMotion
    nextFrame(() => {
      if (holds > 0 || timer || lastMotion !== mark) return // 这一帧里又动了：新的计时器已经挂上
      setMoving(false)
    })
  }, wait)
}

/** 镜头动了一下（setViewport 每次真改了镜头都调）：挂上冻结，停下 SETTLE_MS 后摘。 */
export function noteCanvasMotion(): void {
  if (off()) return
  lastMotion = now()
  setMoving(true)
  if (holds === 0 && !timer) settleLater()
}

/** 一段持续的移动（镜头滑行）：持有期间不摘；返回的函数放手（重复调用无副作用）。 */
export function holdCanvasMotion(): () => void {
  if (off()) return () => undefined
  holds++
  setMoving(true)
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  let released = false
  return () => {
    if (released) return
    released = true
    holds = Math.max(0, holds - 1)
    if (holds === 0) settleLater()
  }
}

/** 此刻是否在冻结中（JS 驱动的装饰动画用它跳过这一拍）。 */
export function canvasMoving(): boolean {
  return moving
}

/** 用户的手离开了镜头：没按键地挪鼠标 = 要去点东西了，立刻解冻（滑行持有中除外）。 */
function releaseNow(): void {
  if (!moving || holds > 0) return
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  setMoving(false)
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(
    'pointermove',
    (e) => {
      if (moving && e.buttons === 0) releaseNow()
    },
    { capture: true, passive: true }
  )
}

/** 仅测试用：复位模块状态。 */
export function __resetCanvasMotion(): void {
  if (timer) clearTimeout(timer)
  timer = null
  holds = 0
  disabled = null
  lastMotion = 0
  setMoving(false)
}
