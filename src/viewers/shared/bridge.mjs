// 查看器页侧的通信桥（文件预览适配器 Task 2）。3D 与 PDF 两个查看器包都把它打进各自的 viewer.js。
//
// 查看器 → 宿主：console.info('__fp:' + JSON)，整行 ≤ 2048 字符；宿主（features/preview/viewerBridge.ts 的
//   parseGuestMessage，Task 7）在 webview 的 console-message 里逐字段校验，别的 console 输出它不认。
// 宿主 → 查看器：宿主 executeJavaScript(`window.__fp&&window.__fp.cmd(<JSON>)`)。命令在这里按白名单校验后分发——
//   分发只在这一处（裁定 P4），3D / PDF 页只用 onCommand 收校验过的命令。
// 改这个文件 = 两个包的 viewer.js 都变：两个包一起重建、src/shared/viewerDeps.ts 两组钉值一起升（13 跨文件同步清单）。
// 本目录的非测试源码不许出现网络地址（viewerIsolation.test.mjs 钉着）：查看器页只读 easview 上的东西。

export const PREFIX = '__fp:'
export const EVENT_MAX = 2048

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)

/** 事件编码成一行；不是对象或超长 → 抛（宿主会丢掉超长行，与其静默丢不如在这里炸出来）。 */
export function encodeEvent(evt) {
  if (!isObject(evt)) throw new Error('fp event must be an object')
  const line = PREFIX + JSON.stringify(evt)
  if (line.length > EVENT_MAX) throw new Error(`fp event too long: ${line.length} > ${EVENT_MAX}`)
  return line
}

/**
 * 读页面 config：主进程 page 路由写的 `<meta name="fp" content="<JSON>">`（形状见 Task 4 的 ViewerPageConfig）。
 * 没有 meta、不是 JSON、不是 v1 → `{ v: 1, error: 'unknown' }`，查看器照它报错。
 */
export function readConfig(doc = globalThis.document) {
  const meta = doc && typeof doc.querySelector === 'function' ? doc.querySelector('meta[name="fp"]') : null
  if (meta && typeof meta.content === 'string') {
    try {
      const cfg = JSON.parse(meta.content)
      if (isObject(cfg) && cfg.v === 1) return cfg
    } catch {
      // 落到下面
    }
  }
  return { v: 1, error: 'unknown' }
}

const HEX6 = /^[0-9a-f]{6}$/

/** 宿主命令白名单（与宿主 commandScript 的校验同一套取值）：认得 → 只带已知字段的新对象；认不得 → null。 */
export function parseCommand(c) {
  if (!isObject(c)) return null
  switch (c.type) {
    case 'reset':
    case 'fitWidth':
      return { type: c.type }
    case 'zoom':
      return c.dir === 'in' || c.dir === 'out' ? { type: 'zoom', dir: c.dir } : null
    case 'zoomBy':
      return typeof c.factor === 'number' && Number.isFinite(c.factor) && c.factor >= 0.25 && c.factor <= 4 ? { type: 'zoomBy', factor: c.factor } : null
    case 'active':
      return typeof c.value === 'boolean' ? { type: 'active', value: c.value } : null
    case 'theme':
      return typeof c.bg === 'string' && HEX6.test(c.bg) ? { type: 'theme', bg: c.bg } : null
    // Task 7：宿主窗口挪到另一块屏、像素比变了（3D 页只在启动时取过一次像素比；PDF 页要按新像素比重画已有的页）
    case 'dpr':
      return typeof c.value === 'number' && Number.isFinite(c.value) && c.value >= 0.5 && c.value <= 8 ? { type: 'dpr', value: c.value } : null
    // 终审 B1：静默重开后宿主补发的位置——PDF 滚到第 page 页（1..PAGE_MAX 的整数）；3D 相机摆到 position、看向 target
    // （两个三维向量，分量有限且 |v| ≤ VEC_MAX，不许重合；拷成新数组，不留调用方的引用）。查看器 → 宿主的 view 事件由宿主同一套取值校验
    case 'goto':
      return Number.isInteger(c.page) && c.page >= 1 && c.page <= 1_000_000 ? { type: 'goto', page: c.page } : null
    case 'view': {
      const VEC_MAX = 1e7
      const vec = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= VEC_MAX)
      if (!vec(c.position) || !vec(c.target) || c.position.every((n, i) => n === c.target[i])) return null
      return { type: 'view', position: [c.position[0], c.position[1], c.position[2]], target: [c.target[0], c.target[1], c.target[2]] }
    }
    default:
      return null
  }
}

const brief = (x) => {
  try {
    return String(JSON.stringify(x)).slice(0, 120)
  } catch {
    return typeof x
  }
}

/**
 * 装 window.__fp = { state: 'loading', frames: 0, cmd(c) }，回 { report, onCommand }。
 * report：发一行事件；`state` / `error` 事件顺手更新 __fp.state / __fp.code（验收脚本直接读它们）。
 * 查看器自己的其他探针（camera() / page() / stats()…）由各页挂到 window.__fp 上；frames 由各页每画一帧 +1。
 * log：给开发者看的日志（被拒的命令、处理器抛错），不带前缀、宿主不当事件。
 */
export function createBridge(opts = {}) {
  const log = opts.log ?? ((s) => console.warn('[fp] ' + s))
  const handlers = []
  const fp = {
    state: 'loading',
    frames: 0,
    cmd(c) {
      const cmd = parseCommand(c)
      if (!cmd) {
        log('ignored command ' + brief(c))
        return false
      }
      for (const h of handlers) {
        try {
          h(cmd)
        } catch (e) {
          log(`command ${cmd.type} failed: ${e instanceof Error ? e.message : brief(e)}`)
        }
      }
      return true
    },
  }
  globalThis.__fp = fp
  return {
    report(evt) {
      const line = encodeEvent(evt)
      if (evt.t === 'state' && (evt.state === 'loading' || evt.state === 'ready')) {
        fp.state = evt.state
        delete fp.code
      } else if (evt.t === 'error') {
        fp.state = 'error'
        fp.code = evt.code
      }
      console.info(line)
    },
    onCommand(fn) {
      handlers.push(fn)
    },
  }
}
