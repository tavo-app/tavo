// 面板读自己插件数据目录的只读静态资源通道（2026-11-13）：`eas-plugin://<会话>/data/<相对路径>`。
// **纯词法层，不碰 fs**；真正的 realpath / 符号链接 / 类型判定在 `pluginHost.ts` 的协议处理里。
//
// 为什么要有（travel-desk 的 HOST-ASKS 第 1 条）：面板 CSP 是 `img-src data: blob:` + `connect-src 'none'`，
// 所以面板**一张图都加载不了**，插件只能把文件读出来转 base64 再一张张 postMessage 过去 ——
// 19 张候选图就是 19 次 RPC 往返、各带 1.33 倍体积的字符串；地图瓦片一屏 4–9 张、缩放平移还要再取，
// 所以那个插件的面板里**至今没有地图**。每个要显示图片的插件还得把这套代理重写一遍。
//
// **和 2026-10-11 导演台那次的决定不一样，不是推翻它**（03b「导演台 3a 播放代理」）：
// 当时拒掉的是「新开 `eas-plugin-media://`、让面板读 **`<项目>/video/.proxy/` 里的用户文件**」——
// 那是项目目录，软链 / 硬链 / 中途换文件的攻击面都在。这里只映射**插件自己的** `userData/plugin-data/<插件>/`，
// 那个目录从头到尾是插件自己写的，面板本来就能经 RPC 把里面的字节一块块要走，只是慢。
// 没有新协议（复用已有的 `eas-plugin://<会话>/`，**同源**），CSP 也只多一个 `'self'`，不放开任何出站。

/** 只认这个前缀；面板文档本身仍然是 `eas-plugin://<会话>/` */
export const PANEL_DATA_PREFIX = '/data/'
/** 路径段数上限（够深了；挡住拿超长路径刷 realpath 的） */
const MAX_SEGMENTS = 24
/** 单段长度上限（和文件系统一致） */
const MAX_SEGMENT_LEN = 255

/**
 * `eas-plugin://<会话>/data/a/b.png` 的 pathname → `['a', 'b.png']`。
 * **不是这条通道的（包括面板文档本身 `/`）返回 null**，调用方照旧返回面板 HTML。
 * 形状可疑的一律 `'bad'`：调用方据此回 400，而不是当成「不是这条通道」。
 */
export function panelDataRelPath(pathname: string): string[] | null | 'bad' {
  if (typeof pathname !== 'string' || !pathname.startsWith(PANEL_DATA_PREFIX)) return null
  const rest = pathname.slice(PANEL_DATA_PREFIX.length)
  if (!rest) return 'bad'
  const raw = rest.split('/')
  if (raw.length > MAX_SEGMENTS) return 'bad'
  const out: string[] = []
  for (const seg of raw) {
    let s: string
    try { s = decodeURIComponent(seg) } catch { return 'bad' } // `%ZZ` 这种坏转义
    if (!s || s === '.' || s === '..') return 'bad'
    if (s.length > MAX_SEGMENT_LEN) return 'bad'
    // 解码**之后**再查分隔符与控制字符：`%2e%2e%2f` 解出来就是 `../`，只查原文是挡不住的
    if (s.includes('/') || s.includes('\\')) return 'bad'
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(s)) return 'bad'
    out.push(s)
  }
  return out
}

/** 按扩展名给 Content-Type。不在表里的回 `application/octet-stream` ——
 *  面板的 CSP 里 `script-src` 只有 `'unsafe-inline'`（**没有 `'self'`**），所以就算这里端出一个 .js，
 *  面板也加载不成脚本；这张表只是让图片 / 视频 / 字体能被正确解码。 */
export function panelDataContentType(name: string): string {
  const ext = (name.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase()
  switch (ext) {
    case '.png': return 'image/png'
    case '.jpg': case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.avif': return 'image/avif'
    case '.bmp': return 'image/bmp'
    case '.ico': return 'image/x-icon'
    case '.svg': return 'image/svg+xml'
    case '.mp4': case '.m4v': return 'video/mp4'
    case '.webm': return 'video/webm'
    case '.mov': return 'video/quicktime'
    case '.mp3': return 'audio/mpeg'
    case '.m4a': return 'audio/mp4'
    case '.wav': return 'audio/wav'
    case '.ogg': return 'audio/ogg'
    case '.woff2': return 'font/woff2'
    case '.woff': return 'font/woff'
    case '.ttf': return 'font/ttf'
    case '.otf': return 'font/otf'
    default: return 'application/octet-stream'
  }
}

/** 单个文件上限：再大就不该走面板（内存里整份读出来交给渲染进程）。超了回 413 让插件自己想办法。 */
export const PANEL_DATA_MAX_BYTES = 64 * 1024 * 1024

// ── 手机表面的同一条通道（2026-11-13，P2）────────────────────────────────────
// 电脑上会话号在 **origin** 里（`eas-plugin://<会话>/data/…`），所以 `/data/…` 这个绝对路径天然只指向本会话。
// 手机上所有面板共用一个 HTTP 源，绝对路径里**必须自带会话号**，否则服务端根本不知道这张图是谁要的
// （`<img>` 带不了 Authorization 头；沙箱 iframe 的 origin 是 null，`SameSite=Strict/Lax` 的 cookie 也发不出去，
//  而 `SameSite=None` 等于让任何网站都能拿你的图去加载 —— 所以这里走「票进路径」）。
//
// 会话号本身就是凭证：`crypto.randomBytes(12)`，96 位随机，面板关掉即失效（pluginHost 的 panels 表）。
// iOS 走自定义 scheme，请求照样会带上 Bearer，服务端两样都核（server.ts 的 handlePanelData）。
/** `/panel/data/<会话>/<相对路径>` */
export const PHONE_PANEL_DATA_PREFIX = '/panel/data/'

/** 这个会话在手机上的资源前缀。握手 `experimental.eas.dataUrl.base` 发的就是它 —— 面板运行时拼 URL 一律用握手里的 base，
 *  **别自己拼 `/data/`**（静态 HTML 里的 `/data/` 由宿主改写，见 panelDataRewrite.ts；运行时拼的宿主看不见）。 */
export function phonePanelDataBase(session: string): string {
  return PHONE_PANEL_DATA_PREFIX + session + '/'
}

/** 会话号的形状闸（词法层，拦掉明显不是会话号的东西，省得拿它去查表）。
 *  比 `randomBytes(12).toString('hex')` 宽，是为了将来换生成方式不至于悄悄断掉。 */
const PHONE_PANEL_SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/

/** 版本记号的形状（`?v=…`）。只是个不透明记号，宿主不解释它的含义 */
const PANEL_DATA_VERSION_RE = /^[A-Za-z0-9._-]{1,64}$/

/**
 * 这一份该不该当「不可变」缓存（P2，2026-11-13）。
 *
 * 判据只有一个：**URL 上带了 `?v=<记号>`**。带了就是插件在说「这个地址的字节不会变」，
 * 宿主给一年的 `immutable`（连验证请求都不发）；要改内容就换一个 `v`。
 * 地图瓦片是典型：`tiles/16/54321/23456.png` 按坐标取，字节天然不变，
 * 每次重画都发一轮条件请求纯属白跑（异地走隧道时一屏 4–9 个往返）。
 *
 * **默认仍是可变档**（ETag + must-revalidate）：插件随时会改写自己的数据目录，
 * 给错了 immutable 会让面板看到旧图还刷不掉 —— 这是这条路上最贵的错误，所以必须插件显式说。
 */
export function panelDataImmutable(v: string | null | undefined): boolean {
  return typeof v === 'string' && PANEL_DATA_VERSION_RE.test(v)
}

/**
 * `/panel/data/<会话>/a/b.png` → `{ session, rel: ['a','b.png'] }`。
 * **不是这条通道的返回 null**（调用方继续往下分流）；形状可疑的一律 `'bad'`（调用方回 400）。
 * 相对路径那一半**原样复用 `panelDataRelPath`** —— 两个表面必须是同一套词法检查，不许各写一份。
 */
export function phonePanelDataPath(pathname: string): { session: string; rel: string[] } | null | 'bad' {
  if (typeof pathname !== 'string' || !pathname.startsWith(PHONE_PANEL_DATA_PREFIX)) return null
  const rest = pathname.slice(PHONE_PANEL_DATA_PREFIX.length)
  const cut = rest.indexOf('/')
  if (cut <= 0) return 'bad'                       // 没有会话号，或只有会话号没有文件
  const session = rest.slice(0, cut)
  if (!PHONE_PANEL_SESSION_RE.test(session)) return 'bad'
  const rel = panelDataRelPath(PANEL_DATA_PREFIX + rest.slice(cut + 1))
  if (rel === null || rel === 'bad') return 'bad'  // 拼出来的一定带前缀，null 只可能是空路径
  return { session, rel }
}
