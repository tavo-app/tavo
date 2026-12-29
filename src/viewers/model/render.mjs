// 按需渲染（spec 第六节 4、计划层取法 8）：没有常驻循环，不自动旋转。只有这几种时候请求一帧——
//   'input'（OrbitControls 的 change：拖、滚、捏）· 'load'（模型读完）· 'resize'（ResizeObserver）· 'theme' / 'command'（宿主命令）
//   · 'restore'（WebGL 上下文恢复后重画）。
// 同一帧里的多次请求合并成一次 rAF、一次 draw。不活跃（宿主 cmd {type:'active', value:false}）时只丢 'input'：
// 尺寸变了照画（不然画布被清空会露底），宿主的命令照画。
//
// 另有两样 3D 页的小判定，纯函数、零 DOM，render.test.mjs 钉着：
//   nothingToDraw —— 读完却没有任何顶点（读取器在垃圾 .obj / ASCII .stl 上不抛错、读出空场景，终审 A2）→ 'parse'；
//   watchContextLoss —— 上下文丢了先等 webglcontextrestored，到点没回来才报（终审 B3）。

const NON_INPUT = new Set(['load', 'resize', 'theme', 'command', 'restore'])

/** raf：requestAnimationFrame（测试换假的）；draw：画一帧（调用方在里面 frames++）。
 *  onError（可选）：draw 抛错交给它而不是从 rAF 回调里漏出去（那里 main().catch 接不到，终审 T5-m5）。 */
export function createRenderScheduler({ raf, draw, onError }) {
  let queued = false
  let active = true
  const run = () => {
    queued = false // 先清掉：draw 抛了也不会卡死后面的请求
    if (!onError) return draw()
    try {
      draw()
    } catch (e) {
      onError(e)
    }
  }
  return {
    request(reason = 'input') {
      if (!active && !NON_INPUT.has(reason)) return false
      if (!queued) {
        queued = true
        raf(run)
      }
      return true
    },
    setActive(v) {
      active = v === true
    },
    get active() {
      return active
    }
  }
}

const finite3 = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)

/** box = { min:[3], max:[3] }（Box3 的 toArray）。空盒（min=+∞、max=−∞）、含 NaN / ∞、形状不对 → 'parse'；单个点也算有东西。 */
export function nothingToDraw(box) {
  const min = box?.min, max = box?.max
  return finite3(min) && finite3(max) && min.every((v, i) => v <= max[i]) ? null : 'parse'
}

/** 上下文丢了等多久恢复（浏览器回收 GPU、切显卡时通常一两秒内就回来）。 */
export const CONTEXT_RESTORE_MS = 5000

/** lost()：起计时（重复调用不叠）；restored()：清计时并回调 onRestored（调用方重建环境贴图、重画一帧）；到点没恢复 → onTimeout 一次。 */
export function watchContextLoss({ onTimeout, onRestored = () => {}, timeoutMs = CONTEXT_RESTORE_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let isLost = false
  let timer = null
  return {
    lost() {
      if (isLost) return
      isLost = true
      timer = setTimer(() => {
        timer = null
        onTimeout()
      }, timeoutMs)
    },
    restored() {
      if (!isLost) return
      isLost = false
      if (timer !== null) {
        clearTimer(timer)
        timer = null
      }
      onRestored()
    }
  }
}
