// 「这个文件能不能预览、用什么打开」——**全应用只问这一个函数**（spec docs/superpowers/specs/2026-12-01-文件预览适配器-design.md 4.2）。
//
// 主进程与渲染层共用，所以只许引 ./mediaExts.ts（零 import 叶子），不碰 electron / fs / DOM。
// 以前同一件事散在七八处（灯箱与画板节点的分流、paneForFile 里的扩展名集合、「3D 能不能看」、放置路径上的媒体判定、
// 工作栏的全屏分流…），每处一份名单，加一种格式只改了一处的表现是「画板能看、灯箱一片二进制」，不报错、不崩。
// 接线测试（features/preview/filePreviewWiring.test.mjs）钉着：调用点只经这里判，不许再出现各自的扩展名集合。
//
// 约定：
// - 扩展名 = 路径最后一段（`/` 与 `\` 都切）里最后一个点之后，大小写不敏感；没有点（Makefile、LICENSE）→ 'text'。
// - **认不出的一律 'text'**：交给 CodeView，它自己判二进制并给提示（沿用灯箱原来那份分流的约定）。
// - 'none' 只给「已知是二进制、本期又预览不了」的（Office、压缩包、本期不做的 3D 格式）。`.key` 不进：
//   Keynote 和 PEM 私钥同名，交给 CodeView 判。
import { IMAGE_EXTS, VIDEO_EXTS, AUDIO_EXTS, MODEL_3D_EXTS } from './mediaExts.ts'

export type PreviewViewer = 'image' | 'video' | 'audio' | 'model' | 'pdf' | 'md' | 'html' | 'text' | 'none'
export type PreviewFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl' | 'pdf'
/** 与渲染层组件 `FilePreview` 同名：两个都要用时写 `import { type FilePreview as PreviewKind }` */
export type FilePreview = { viewer: PreviewViewer; format?: PreviewFormat }
/** 要用「重查看器」（隔离 webview 里的 three.js / pdf.js）打开的那几种 */
export type HeavyPreview = { viewer: 'model' | 'pdf'; format: PreviewFormat }
/** 只读预览：`FilePreview` 组件收的就是这几种；编辑、网页、Markdown 各走各的组件 */
export type ReadOnlyViewer = 'image' | 'video' | 'audio' | 'model' | 'pdf'

const MD_EXTS = new Set(['md', 'markdown', 'mdx'])
const HTML_EXTS = new Set(['html', 'htm'])
const NONE_EXTS = new Set([
  // Office / iWork / WPS
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'wps', 'et', 'dps',
  // 压缩包
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst',
  // 本期不做的 3D 格式
  'dae', '3ds', 'usdz', 'usd', 'usda', 'usdc', 'blend', 'max', 'ma', 'mb', 'c4d', 'ply', '3mf', 'abc', 'x3d', 'skp'
])
const READ_ONLY: ReadonlySet<PreviewViewer> = new Set<PreviewViewer>(['image', 'video', 'audio', 'model', 'pdf'])

function extOf(path: string): string {
  const last = path.split(/[\\/]/).pop() ?? ''
  const dot = last.lastIndexOf('.')
  return dot < 0 ? '' : last.slice(dot + 1).toLowerCase()
}

export function previewOf(path: string): FilePreview {
  const e = extOf(path)
  if (!e) return { viewer: 'text' }
  if (IMAGE_EXTS.has(e)) return { viewer: 'image' }
  if (VIDEO_EXTS.has(e)) return { viewer: 'video' }
  if (AUDIO_EXTS.has(e)) return { viewer: 'audio' }
  // MODEL_3D_EXTS 与 PreviewFormat 的 3D 部分是同一份名单（mediaExts 那边有测试钉着）
  if (MODEL_3D_EXTS.has(e)) return { viewer: 'model', format: e as PreviewFormat }
  if (e === 'pdf') return { viewer: 'pdf', format: 'pdf' }
  if (MD_EXTS.has(e)) return { viewer: 'md' }
  if (HTML_EXTS.has(e)) return { viewer: 'html' }
  if (NONE_EXTS.has(e)) return { viewer: 'none' }
  return { viewer: 'text' }
}

export function isHeavyPreview(p: FilePreview): p is HeavyPreview {
  return (p.viewer === 'model' || p.viewer === 'pdf') && !!p.format
}

export function isReadOnlyViewer(v: PreviewViewer): v is ReadOnlyViewer {
  return READ_ONLY.has(v)
}

/** 往画板放时落哪种 pane：只读查看器 → 'image'（媒体与重查看器都住 image pane，不改 pane.kind 的取值）；
 *  html → 'web'；md / text / none → 'code'（none 放上去照旧是代码节点显示「二进制」，spec 第六节 10）。 */
export function previewPaneKind(p: FilePreview): 'image' | 'web' | 'code' {
  if (isReadOnlyViewer(p.viewer)) return 'image'
  return p.viewer === 'html' ? 'web' : 'code'
}

/** 绝对路径 → URL 安全的令牌：base64url(UTF-8)，与 easfileUrl 同一种编码 */
export function encodePathToken(p: string): string {
  return btoa(unescape(encodeURIComponent(p))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// ── 重查看器的上限与协议契约（Task 4：主进程 easview 协议 src/main/web/viewerHandler.ts、viewer:probe；Task 7 的外壳读同一份） ──

export const MB = 1024 * 1024
/** spec 4.4 / 计划层取法 5 的初值：主文件 3D ≤ 200MB、PDF ≤ 300MB；伴随资源单个 ≤ 200MB（gltf 的 .bin 可以和 glb 一样大）、
 *  一个查看器会话合计 ≤ 200MB。实测要调就改这里并写进 10d「文件预览适配器」。 */
export const PREVIEW_LIMITS = { model: 200 * MB, pdf: 300 * MB, companionFile: 200 * MB, companionTotal: 200 * MB } as const
/** 查看器报给宿主的错误码（句子在渲染层词典，Task 7 映射）。`changed`（评审裁定 T6-1）：文档已经打开、之后文件被改写或替换——
 *  easview 会话开页时钉住了主文件身份（dev / ino / size / mtime），对不上的块一律 404，PDF 查看器把「开好之后的 404」与
 *  「Content-Range 总长和开的时候不一样」报成它；宿主应提示「文件已更改」并重新领票打开。
 *  `companion-missing`（Task 7，Task 5 评审 Minor 4）：gltf 引的外部 .bin 取不到（没拷过来 / 在目录外 → f 路由 404），模型画不出来——
 *  以前归 parse「可能已损坏」，会误导用户去怀疑文件本身。`crashed` 只由宿主自己判（渲染进程没了 / 加载失败），查看器报不出来。 */
export type PreviewErrorCode = 'missing' | 'too-large' | 'unsupported' | 'parse' | 'unsupported-version' | 'webgl' | 'encrypted' | 'changed' | 'companion-missing' | 'context-lost' | 'crashed' | 'unknown'
/** `window.api.viewer.probe(path)` 的回答：打开重查看器之前先问一次文件过不过闸（主进程只 stat，不读内容）。 */
export type ViewerProbe = { ok: true; viewer: 'model' | 'pdf'; format: PreviewFormat; size: number }
  | { ok: false; reason: 'missing' | 'unsupported' | 'too-large'; size?: number; limit?: number }
/** easview page 路由写进 `<meta name="fp">` 的配置（查看器页 src/viewers/shared/bridge.mjs 的 readConfig 读它）。
 *  Task 0 定了 TRANSPORT=fetch：查看器从 fileUrl（及其相对地址）按需 fetch，没有内联数据那一支。 */
export type ViewerPageConfig = { v: 1; viewer: 'model' | 'pdf'; format: PreviewFormat; fileUrl: string; libBase: string; size: number }
  | { v: 1; error: 'missing' | 'unsupported' | 'too-large' | 'unknown' }
/** `window.api.viewer.openTicket(path, viewer)` 的回答：过闸就给一张**一次性**票据（绑定真实路径 + 查看器类型，60 秒内不用就作废），
 *  查看器 webview 加载 `viewerPageUrl(ticket)`；真实路径不回渲染层。重载 / 重试要重新申请（用过的票据 404）。 */
export type ViewerTicket = { ok: true; ticket: string; viewer: 'model' | 'pdf'; format: PreviewFormat; size: number } | Extract<ViewerProbe, { ok: false }>
/** 查看器页地址：只带票据，不带路径（被打穿的查看器页也拿不到「换个路径再开一页」的口子）。 */
export const viewerPageUrl = (ticket: string): string => 'easview://v/page/' + ticket
/** 查看器 webview 必须设的分区（`<webview partition="viewer-sandbox">`）：内存里的独立会话（不是 `persist:`），主进程给它封死代理、
 *  拒一切权限与下载、只认 easview / data / blob 请求，easview 协议**只**装在这个会话上——默认 session（主窗口等）根本够不着 easview。
 *  为什么要单独的会话：CSP 管不到 WebRTC，guest 的 WebRTC 策略又只关得住 UDP，TURN over TCP 只有死代理关得住（评审裁定 T4-5）。 */
export const VIEWER_PARTITION = 'viewer-sandbox'

/** 伴随资源（gltf 的 .bin 与贴图、obj 的 .mtl 与贴图、fbx 引的外部贴图）只许这七种扩展名（spec 4.4）。 */
export const COMPANION_EXTS: ReadonlySet<string> = new Set(['bin', 'png', 'jpg', 'jpeg', 'webp', 'tga', 'mtl'])
/** 只有这三种格式会引别的文件；glb 自包含、STL 单文件、PDF 没有伴随资源——它们的会话要伴随资源一律 404（评审裁定 T4-1）。 */
export const COMPANION_FORMATS: ReadonlySet<PreviewFormat> = new Set<PreviewFormat>(['gltf', 'obj', 'fbx'])

/** Windows 保留设备名（CON / PRN / AUX / NUL / COM1–9 / LPT1–9，含上标 ¹²³，带不带扩展名、大小写都算；名字第一个点之前、去掉尾随空格那段）。
 *  在 Windows 上这些名字指向设备而不是文件：伴随资源的任一段、主文件的名字遇到一律拒。各平台同一条规则（单测在 macOS 上就能跑）。 */
export function isWindowsDeviceName(name: string): boolean {
  const stem = String(name).split('.')[0].replace(/[ ]+$/, '')
  // CONIN$ / CONOUT$：控制台输入 / 输出（T4-m5），同样指向设备
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)$/i.test(stem)
}

/**
 * 伴随资源的相对路径 → 主文件目录下的路径段。**全应用只有这一份归一**（裁定 P6）：主进程 `resolveCompanion`（f 路由）用它，
 * 以后查看器页要自己改写读取器的地址（URLModifier）也只许用它——两份规则必然漂移，漂移的那一侧就是越界口子。
 *   1. 反斜杠一律当分隔符（Windows 导出的 `textures\wood.png`）；
 *   2. 绝对路径（`/…`、`C:/…`、`\\server\…`，导出机上的路径）退回主文件同目录的同名文件；
 *   3. 有空段 / `.` / `..` / NUL / 冒号（Windows 盘符相对路径与备用数据流）/ Windows 保留设备名（`CON.png`、`aux/x.png`）→ 'outside'；
 *   4. 最后一段的扩展名（小写）不在 COMPANION_EXTS → 'ext'。
 * 只是字符串层面的判定：真实路径（软链）还在不在主文件目录里，要由调用方 realpath 之后再判（主进程 viewerPaths.ts）。
 */
export function normalizeCompanionRel(rel: string): { ok: true; segs: string[] } | { ok: false; reason: 'outside' | 'ext' } {
  let r = String(rel).replace(/\\/g, '/')
  if (/^([A-Za-z]:)?\//.test(r)) r = r.slice(r.lastIndexOf('/') + 1)
  const segs = r.split('/')
  if (segs.some((s) => s === '' || s === '.' || s === '..' || s.includes('\u0000') || s.includes(':') || isWindowsDeviceName(s))) return { ok: false, reason: 'outside' }
  if (!COMPANION_EXTS.has(extOf(segs[segs.length - 1]))) return { ok: false, reason: 'ext' }
  return { ok: true, segs }
}

/** 令牌 → 路径。空、不是 base64url、解不出 UTF-8、含 NUL、再编码一次对不上（非规范写法）→ null */
export function decodePathToken(t: string): string | null {
  if (!t || !/^[A-Za-z0-9_-]+$/.test(t)) return null
  let p: string
  try {
    p = decodeURIComponent(escape(atob(t.replace(/-/g, '+').replace(/_/g, '/'))))
  } catch {
    return null
  }
  if (!p || p.includes('\u0000') || encodePathToken(p) !== t) return null
  return p
}
