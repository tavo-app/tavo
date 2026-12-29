// easview 协议的路径闸门（文件预览适配器 Task 4；spec 4.4）——零 electron，`node --test` 直接跑（viewerPaths.test.ts）。
// 处理器 viewerHandler.ts 与 IPC viewer:probe（viewerProtocol.ts）都只经这里判，别在调用处再写一份。
//
// checkMainFile(p, want?)：主文件过「绝对路径（不收 UNC）+ 名字不是 Windows 保留设备名 + 重查看器扩展名（previewOf 判）+ 与 want 同一种查看器」→
//   realpath → **realpath 之后扩展名与设备名再判一次**（`a.glb → /etc/hosts` 拒成 unsupported；也不许软链换了查看器）→ 普通文件 → 大小 ≤ 上限。
//   只 realpath + stat，**不读内容**（openTicket、page 路由与 probe 都不碰文件字节，没读权限的文件照样能判，见单测）；顺带回 dev + ino。
// resolveCompanion(mainReal, rel)：路径归一只用 shared/filePreview.ts 的 normalizeCompanionRel（裁定 P6，唯一一份）→
//   拼到主文件的**真实目录**下 → realpath → 必须仍在那个目录或其子目录里（软链文件 / 软链子目录指出去的一律 outside）→
//   真实文件的扩展名也得在白名单里 → 普通文件 → 单个 ≤ companionFile。会话总量由 handler 记账（同一真实路径只计一次）。
// mimeOf(name)：封闭表；不在表里 → null，调用方回 404。**不许加 octet-stream 兜底**（13 所有权矩阵 easview 段）。
//
// 去掉这里任何一条，easview 就成了任意文件读取通道：查看器页的 CSP 准 `script-src easview:`，而这个协议能读用户磁盘。
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  COMPANION_EXTS,
  PREVIEW_LIMITS,
  isHeavyPreview,
  isWindowsDeviceName,
  normalizeCompanionRel,
  previewOf,
  type ViewerProbe
} from '../../shared/filePreview.ts'

export { COMPANION_EXTS }

export type PreviewLimits = { readonly [K in keyof typeof PREVIEW_LIMITS]: number }
/** 判定时 stat 到的文件身份（bigint，不丢精度）。handler 打开后 fstat 再比一次：对不上 = 中间被换掉了 → 404。 */
export type FileId = { dev: bigint; ino: bigint }
/** 主文件闸门过了：真实路径、身份（dev + ino）、大小，再加 mtimeNs——handler 开会话时把 dev / ino / size / mtime 一起钉住（评审裁定 T6-1）。 */
export type MainCheck = ({ ok: true; real: string; id: FileId; mtimeNs: bigint } & Extract<ViewerProbe, { ok: true }>) | Extract<ViewerProbe, { ok: false }>
export type CompanionCheck = { ok: true; real: string; size: number; id: FileId } | { ok: false; reason: 'outside' | 'ext' | 'missing' | 'too-large' }

const UNSUPPORTED = { ok: false, reason: 'unsupported' } as const
const MISSING = { ok: false, reason: 'missing' } as const

/** 主文件闸门。limits 只给 handler 的测试替身用（默认 PREVIEW_LIMITS）。 */
export async function checkMainFile(p: string, want?: 'model' | 'pdf', limits: PreviewLimits = PREVIEW_LIMITS): Promise<MainCheck> {
  // UNC（`\\server\share` / `//server/share`）一律不收：Windows 上 realpath 一个 UNC 路径就会去连那台机器（带着当前用户的凭据）
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\u0000') || /^[\\/]{2}/.test(p)) return UNSUPPORTED
  if (isWindowsDeviceName(path.basename(p))) return UNSUPPORTED
  const before = previewOf(p)
  if (!isHeavyPreview(before) || (want && before.viewer !== want)) return UNSUPPORTED
  let real: string
  try {
    real = await fsp.realpath(p)
  } catch {
    return MISSING
  }
  const after = previewOf(real)
  if (!isHeavyPreview(after) || after.viewer !== before.viewer || isWindowsDeviceName(path.basename(real))) return UNSUPPORTED
  let size: number, id: FileId, mtimeNs: bigint
  try {
    const st = await fsp.stat(real, { bigint: true })
    if (!st.isFile()) return MISSING
    size = Number(st.size)
    id = { dev: st.dev, ino: st.ino }
    mtimeNs = st.mtimeNs
  } catch {
    return MISSING
  }
  const limit = limits[after.viewer]
  if (size > limit) return { ok: false, reason: 'too-large', size, limit }
  return { ok: true, real, viewer: after.viewer, format: after.format, size, id, mtimeNs }
}

/** real 是不是 root 本身或它底下的路径（两边都得是 realpath 过的绝对路径）。用 path.relative 判（终审 M-5）：root 是文件系统根
 *  （`/`、`C:\`）时已以分隔符结尾，`startsWith(root + sep)` 拼出 `//` / `C:\\`，伴随资源会一律被判越界；Windows 上大小写不敏感、换盘符
 *  relative 回绝对路径，也一并算对。p 只给单测换 posix / win32 用。 */
export function insideDir(root: string, real: string, p: path.PlatformPath = path): boolean {
  const rel = p.relative(root, real)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + p.sep) && !p.isAbsolute(rel))
}

/** 伴随资源闸门。mainReal 必须已是 realpath（handler 传会话里存的那份）。 */
export async function resolveCompanion(mainReal: string, rel: string, limits: PreviewLimits = PREVIEW_LIMITS): Promise<CompanionCheck> {
  const n = normalizeCompanionRel(rel)
  if (!n.ok) return n
  const root = path.dirname(mainReal)
  let real: string
  try {
    real = await fsp.realpath(path.join(root, ...n.segs))
  } catch {
    return { ok: false, reason: 'missing' }
  }
  if (!insideDir(root, real)) return { ok: false, reason: 'outside' }
  // 目录里面的软链落到了别的扩展名（`fake.png → notes.json`）：照真实文件判
  if (!COMPANION_EXTS.has(path.extname(real).slice(1).toLowerCase())) return { ok: false, reason: 'ext' }
  try {
    const st = await fsp.stat(real, { bigint: true })
    if (!st.isFile()) return { ok: false, reason: 'missing' }
    const size = Number(st.size)
    if (size > limits.companionFile) return { ok: false, reason: 'too-large' }
    return { ok: true, real, size, id: { dev: st.dev, ino: st.ino } }
  } catch {
    return { ok: false, reason: 'missing' }
  }
}

// 封闭表：f 路由只会用到主文件（六种）与伴随资源（七种）；lib 路由用到两个包里页面要取的几类。
// 两个包里没扩展名的 LICENSE* 不在表里（页面不取它们，lib 回 404）；licenses/*.txt 在。
// Map 而不是对象字面量：`a.constructor` / `a.__proto__` 这类扩展名不能从原型链上查出东西来。
const MIME: ReadonlyMap<string, string> = new Map([
  ['glb', 'model/gltf-binary'],
  ['gltf', 'model/gltf+json'],
  ['fbx', 'application/octet-stream'],
  ['obj', 'model/obj'],
  ['stl', 'model/stl'],
  ['pdf', 'application/pdf'],
  ['bin', 'application/octet-stream'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['tga', 'image/x-tga'],
  ['mtl', 'model/mtl'],
  ['js', 'text/javascript; charset=utf-8'],
  ['mjs', 'text/javascript; charset=utf-8'],
  ['wasm', 'application/wasm'],
  ['bcmap', 'application/octet-stream'],
  ['pfb', 'application/octet-stream'],
  ['ttf', 'font/ttf'],
  ['icc', 'application/vnd.iccprofile'],
  ['txt', 'text/plain; charset=utf-8']
])

export function mimeOf(name: string): string | null {
  const last = String(name).split(/[\\/]/).pop() ?? ''
  const dot = last.lastIndexOf('.')
  return dot < 0 ? null : MIME.get(last.slice(dot + 1).toLowerCase()) ?? null
}
