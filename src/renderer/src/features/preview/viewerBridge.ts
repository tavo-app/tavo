// 重查看器宿主一侧的通信（文件预览适配器 Task 7；查看器页那一侧是 src/viewers/shared/bridge.mjs）。纯函数、零 DOM，单测直接跑。
//
// 通道只有两条（计划层取法 6；webview 加固删了 preload，guest 里没有往宿主发消息的接口，宿主与 guest 之间也没有窗口消息通道）：
//   查看器 → 宿主：查看器 console.info('__fp:' + JSON)（整行 ≤ 2048 字符），宿主在 webview 的 console-message 里拿到字符串，
//     parseGuestMessage 逐字段校验、只拷已知字段——查看器页可能被恶意文件打穿，它报上来的每个字都当不可信输入。
//   宿主 → 查看器：wv.executeJavaScript(commandScript(cmd))。命令先在这里按白名单校验（取值与 bridge.mjs 的 parseCommand 同一套，
//     单测逐条往返），再 JSON.stringify 一个只含已知字段的新对象——拼进脚本的只有校验过的 JSON，不会有一段字符串被当成代码。
// viewerSrc：查看器页地址 = viewerPageUrl(一次性票据) + '#bg=<6 位小写十六进制>'（片段不发给主进程，查看器页自己读它当底色）。
// 恢复位置（终审 B1）：3D 页节流报 { t:'view', position, target }、PDF 页照旧报 page；宿主用 rememberView 记在组件内存里（不写盘），
//   静默重开（离屏回收后回来 / 换票重开 / 重试）就绪后按 restoreCommands 补发 view / goto。
import type { PreviewErrorCode } from '../../../../shared/filePreview.ts'
import { viewerPageUrl } from '../../../../shared/filePreview.ts'

export const GUEST_PREFIX = '__fp:'
export const GUEST_MAX = 2048

/** 三维坐标（模型自己的单位，所以只夹一个很宽的范围：|分量| ≤ VEC_MAX）。 */
export type ViewVec = [number, number, number]

export type GuestEvent =
  | { t: 'state'; state: 'loading' | 'ready' }
  | { t: 'error'; code: PreviewErrorCode }
  | { t: 'page'; current: number; total: number }
  | { t: 'zoom'; scale: number }
  | { t: 'textures'; missing: number }
  /** 3D 视角（用户转 / 拉 / 平移后节流上报），宿主只记下来供重开后还原 */
  | { t: 'view'; position: ViewVec; target: ViewVec }

export type ViewerCommand =
  | { type: 'reset' }
  | { type: 'zoom'; dir: 'in' | 'out' }
  | { type: 'fitWidth' }
  | { type: 'zoomBy'; factor: number }
  | { type: 'active'; value: boolean }
  | { type: 'theme'; bg: string }
  /** 宿主窗口挪到另一块屏、像素比变了（3D 页只在启动时取过一次像素比） */
  | { type: 'dpr'; value: number }
  /** PDF：滚到第 page 页（重开后还原阅读位置；超过总页数由查看器夹住） */
  | { type: 'goto'; page: number }
  /** 3D：把相机摆到 position、看向 target（重开后还原视角） */
  | { type: 'view'; position: ViewVec; target: ViewVec }

/** 查看器能报的错误码（crashed 只由宿主自己判，不收）。用 Set 而不是对象：'constructor' 这类名字查不出东西。 */
const GUEST_CODES: ReadonlySet<string> = new Set<PreviewErrorCode>(['missing', 'too-large', 'unsupported', 'parse', 'unsupported-version', 'webgl', 'encrypted', 'changed', 'companion-missing', 'context-lost', 'unknown'])
/** 页数、缺图数的合理上限：超了当坏消息丢掉（PDF 页数没有硬上限，百万页足够宽）。 */
const COUNT_MAX = 1_000_000
const SCALE_MAX = 64
/** 视角坐标分量的上限（与 bridge.mjs 同值）：CAD 模型按毫米也够宽，再大当坏消息。 */
const VEC_MAX = 1e7

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const isCount = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= COUNT_MAX
const isVec = (x: unknown): x is ViewVec =>
  Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= VEC_MAX)
/** 两个合法向量且不是同一点（相机与看向点重合时方向算不出来）→ 拷成新数组；否则 null。 */
function cleanView(position: unknown, target: unknown): { position: ViewVec; target: ViewVec } | null {
  if (!isVec(position) || !isVec(target)) return null
  if (position.every((n, i) => n === target[i])) return null
  return { position: [position[0], position[1], position[2]], target: [target[0], target[1], target[2]] }
}

export function parseGuestMessage(message: unknown): GuestEvent | null {
  if (typeof message !== 'string' || message.length > GUEST_MAX || !message.startsWith(GUEST_PREFIX)) return null
  let v: unknown
  try {
    v = JSON.parse(message.slice(GUEST_PREFIX.length))
  } catch {
    return null
  }
  if (!isObj(v)) return null
  switch (v.t) {
    case 'state':
      return v.state === 'loading' || v.state === 'ready' ? { t: 'state', state: v.state } : null
    case 'error':
      return typeof v.code === 'string' && GUEST_CODES.has(v.code) ? { t: 'error', code: v.code as PreviewErrorCode } : null
    case 'page':
      return isCount(v.total, 1) && isCount(v.current, 1) && v.current <= v.total ? { t: 'page', current: v.current, total: v.total } : null
    case 'zoom':
      return typeof v.scale === 'number' && Number.isFinite(v.scale) && v.scale > 0 && v.scale <= SCALE_MAX ? { t: 'zoom', scale: v.scale } : null
    case 'textures':
      return isCount(v.missing, 1) ? { t: 'textures', missing: v.missing } : null
    case 'view': {
      const view = cleanView(v.position, v.target)
      return view ? { t: 'view', ...view } : null
    }
    default:
      return null
  }
}

const HEX6 = /^[0-9a-f]{6}$/

/** 校验过的命令 → 只含已知字段的新对象；取值与 bridge.mjs 的 parseCommand 同一套（单测逐条往返）。不合法 → 抛。 */
function clean(cmd: ViewerCommand): ViewerCommand {
  const c = cmd as Record<string, unknown>
  switch (c.type) {
    case 'reset':
    case 'fitWidth':
      return { type: c.type }
    case 'zoom':
      if (c.dir === 'in' || c.dir === 'out') return { type: 'zoom', dir: c.dir }
      break
    case 'zoomBy':
      if (typeof c.factor === 'number' && Number.isFinite(c.factor) && c.factor >= 0.25 && c.factor <= 4) return { type: 'zoomBy', factor: c.factor }
      break
    case 'active':
      if (typeof c.value === 'boolean') return { type: 'active', value: c.value }
      break
    case 'theme':
      if (typeof c.bg === 'string' && HEX6.test(c.bg)) return { type: 'theme', bg: c.bg }
      break
    case 'dpr':
      if (typeof c.value === 'number' && Number.isFinite(c.value) && c.value >= 0.5 && c.value <= 8) return { type: 'dpr', value: c.value }
      break
    case 'goto':
      if (isCount(c.page, 1)) return { type: 'goto', page: c.page }
      break
    case 'view': {
      const view = cleanView(c.position, c.target)
      if (view) return { type: 'view', ...view }
      break
    }
  }
  throw new Error('bad viewer command')
}

/** 给 wv.executeJavaScript 的一行：查看器的 __fp 还没装好（页面刚开始加载）时什么都不做。 */
export function commandScript(cmd: ViewerCommand): string {
  return `window.__fp&&window.__fp.cmd(${JSON.stringify(clean(cmd))})`
}

/** 宿主记下的最后位置（组件内存，不写盘）：PDF 页码、用户自己摆的 3D 视角。framedAt = 查看器刚自动取过景的时刻 */
export type ViewMemory = { page?: number; view?: { position: ViewVec; target: ViewVec }; framedAt?: number }

/** 刚自动取过景，镜头又正好在取景的朝向上 → 是查看器自己报的（约 250 毫秒后报）。只看时间不行：上报是节流的，
 *  就绪后马上转，取景和转动会合并成一次；只看朝向也不行：用户只拉近、没转时朝向不变。朝向同 viewers/model/frame.mjs（测试钉着） */
const FRAMED_MS = 1000
const FRAMED_DIR = [1, 0.6, 1].map((v) => v / Math.hypot(1, 0.6, 1))
function isFraming(position: ViewVec, target: ViewVec, framedAt: number | undefined, now: number): boolean {
  if (framedAt === undefined || now - framedAt >= FRAMED_MS) return false
  const away = position.map((v, i) => v - target[i]), far = Math.hypot(...away)
  return away.every((v, i) => Math.abs(v / far - FRAMED_DIR[i]) < 1e-3)
}

/** 视角回到自动取景（没有记忆地就绪 / 点了复位）：之前摆的不算数 */
export const forgetView = (mem: ViewMemory, now = Date.now()): ViewMemory => ({ ...mem, view: undefined, framedAt: now })

/** 查看器报上来的（已过 parseGuestMessage 的）事件 → 新的记忆；与位置无关的事件原样返回同一个对象。
 *  自动取景也会报一次视角，那次不记：记了的话文件改大以后重开还用旧镜头，模型会出框 */
export function rememberView(mem: ViewMemory, ev: GuestEvent, now = Date.now()): ViewMemory {
  if (ev.t === 'page') return mem.page === ev.current ? mem : { ...mem, page: ev.current }
  if (ev.t === 'state' && ev.state === 'ready' && !mem.view) return forgetView(mem, now)
  if (ev.t === 'view' && !isFraming(ev.position, ev.target, mem.framedAt, now)) return { ...mem, view: { position: ev.position, target: ev.target } }
  return mem
}

/** 重开就绪后要补发的命令：PDF 停在第 2 页及以后才跳；3D 有记下的视角才摆。第一次打开（没记忆）什么都不发。 */
export function restoreCommands(mem: ViewMemory, viewer: 'model' | 'pdf'): ViewerCommand[] {
  if (viewer === 'pdf') return mem.page !== undefined && mem.page > 1 ? [{ type: 'goto', page: mem.page }] : []
  return mem.view ? [{ type: 'view', position: mem.view.position, target: mem.view.target }] : []
}

/** 查看器页地址：只带票据（路径不进地址）+ 底色片段。底色不是 6 位小写十六进制 → 抛（调用方先过 toHex6 并给兜底）。 */
export function viewerSrc(ticket: string, bg: string): string {
  if (!HEX6.test(bg)) throw new Error('bad stage colour')
  return viewerPageUrl(ticket) + '#bg=' + bg
}

/** 发给查看器的像素比上下限：下限同 bridge 的校验；上限 4 = 2 倍屏上画布放大 2 倍（再高 PDF 单页也会被 MAX_CANVAS_PIXELS 压回去，3D 自己夹到 2） */
export const VIEWER_DPR_MIN = 0.5
export const VIEWER_DPR_MAX = 4

/**
 * 查看器画布该用的像素比（Task 8）= 宿主像素比 × 累计 CSS zoom × min(1, 叠起来的 transform 缩放)。
 * 真机实测（verify-file-preview --lifecycle 的 max-crisp）：guest 合成出来的画面分辨率 = 它自己的 devicePixelRatio（宿主 × 累计 CSS zoom），
 * 祖先的 transform（画布的 scale()）不算进去——transform 放大时画布像素再多也是先按 guest 的分辨率合成再拉大，多出来的白费；
 * transform 缩小时（画布缩到 0.3）屏幕上只占那么点，按比例少画省显存与重画。所以 transform 只往下乘、不往上乘。
 * 「最大化不糊」靠的是 canvas.css 让最大化的重查看器用 transform 抵消画布缩放（guest 像素比 = 宿主的），不是这里把数放大。
 * 按 0.25 一档向上取（画布连续缩放时也不会每一点变化都叫 PDF 重画），夹到 [VIEWER_DPR_MIN, VIEWER_DPR_MAX]。读不出来的因子（NaN / 0 / 无穷）当 1。
 */
export function viewerDpr(hostDpr: number, cssZoom: number, transformScale: number): number {
  const f = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 1)
  const raw = f(hostDpr) * f(cssZoom) * Math.min(1, f(transformScale))
  const q = Math.ceil(raw * 4 - 1e-6) / 4
  return Math.min(VIEWER_DPR_MAX, Math.max(VIEWER_DPR_MIN, q))
}

/** CSS 颜色（getComputedStyle 的结果：`#rrggbb` / `#rgb` / `rgb(r, g, b)`）→ 6 位小写十六进制；带透明度或认不出 → null。 */
export function toHex6(css: string): string | null {
  const s = String(css).trim().toLowerCase()
  let m = /^#([0-9a-f]{6})$/.exec(s)
  if (m) return m[1]
  m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s)
  if (m) return m[1] + m[1] + m[2] + m[2] + m[3] + m[3]
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s)
  if (!m) return null
  const parts = [m[1], m[2], m[3]].map(Number)
  if (parts.some((n) => n > 255)) return null
  return parts.map((n) => n.toString(16).padStart(2, '0')).join('')
}
