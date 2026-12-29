// 拖进灵动岛的文件：收不收、叫什么、长什么样（2026-12-21）。不引 electron，缩略图由接线层给。
//
// 判定分两次：
//   · 还在手上（landed=false）：只看路径、名字和大小，**不打开文件** —— 打开桌面 / 下载里的东西，系统可能当场弹授权框；
//   · 松手之后：再看文件头里有没有私钥。真正的把关仍是附件暂存那一层（attachments/stage.ts，同拖进对话输入框），这里是为了早点说清楚。
// 比拖进输入框严一档：像密钥的名字（.env、id_rsa、*.pem…）在输入框里是黄色提醒、让人确认，岛上没有放提醒的地方，直接不收。
import fs from 'node:fs'
import path from 'node:path'
import { ATTACH_LIMITS } from '../../shared/attachments.ts'
import type { StageErrorCode } from '../../shared/attachmentsIpc.ts'
import type { DropFileView, DropRefusal } from '../../shared/islandDrop.ts'
import { refuseReason, sensitiveNameHint } from '../attachments/credentials.ts'
import { UNCLEAN_PATH } from '../attachments/stage.ts'
import type { FolderVerdict } from '../fileAccess/projectFolderGuard.ts'
import type { Platform } from '../fileAccess/fsReadGuard.ts'

export interface DropFilesCtx {
  homes: readonly string[]
  platform: Platform
  denyRoots?: readonly string[]
  /** 这个文件夹为什么不能给（null = 能给）。和登记项目用同一个判据 */
  folder: (real: string) => DropRefusal | null
}

const IMAGE = /\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif)$/i
/** 岛上最多画几张缩略图（图多了一帧太大，也看不过来） */
export const THUMBS_MAX = 3

const headOf = async (file: string): Promise<Uint8Array | null> => {
  const fh = await fs.promises.open(file, 'r').catch(() => null)
  if (!fh) return null
  try {
    const buf = Buffer.alloc(64 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } catch { return null } finally { await fh.close().catch(() => {}) }
}

/** `.key` 既是私钥的扩展名、也是 Keynote 文稿的：文稿是压缩包（PK 开头），没打开看过时不拦 */
function looksSecret(name: string, head: Uint8Array | null): boolean {
  if (!sensitiveNameHint(name)) return false
  return !/\.key$/i.test(name) || (head !== null && !(head[0] === 0x50 && head[1] === 0x4b))
}

/** 代码与配置：拖进来是要模型去改的，给原位置；给副本它改的就是副本。文档、数据（md / csv / json / html…）不在里面，那是资料 */
const CODE = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'py', 'ipynb', 'go', 'rs', 'rb', 'php', 'java', 'kt', 'kts', 'swift', 'c', 'cc', 'cpp', 'h', 'hpp', 'm', 'mm', 'cs', 'dart', 'lua', 'css', 'scss', 'less', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'sql', 'gradle', 'toml', 'yaml', 'yml', 'ini', 'conf'])
const CODE_NAME = /^(?:dockerfile|makefile|rakefile|gemfile|podfile|jenkinsfile|cmakelists\.txt)$/i

export function routeOf(f: { name: string; dir: boolean; size: number }, room: number): 'copy' | 'place' {
  if (f.dir || f.size > ATTACH_LIMITS.maxFileBytes || f.size > room) return 'place'
  return CODE.has(path.extname(f.name).slice(1).toLowerCase()) || CODE_NAME.test(f.name) ? 'place' : 'copy'
}

/** 访达的替身是一个小文件，里面只有指路的数据（开头 book…mark）。原生宿主松手时已经换成原件；还能走到这里的是原件找不到、或别的平台 */
const isAlias = (name: string, head: Uint8Array | null): boolean =>
  /\.lnk$/i.test(name) || (!!head && Buffer.from(head.subarray(0, 12)).toString('latin1') === 'book\0\0\0\0mark')

export interface DropItem { path: string; name: string; size: number; dir: boolean; how: 'copy' | 'place' }

/** 逐个判：收不收、副本还是原位置。看一眼（inspect）和真的收下（hold）都走它，两边不会说法不一 */
export async function planDrop(paths: readonly string[], landed: boolean, ctx: DropFilesCtx): Promise<{ items: (DropItem | null)[]; refused?: DropRefusal }> {
  let refused: DropRefusal | undefined = paths.length > ATTACH_LIMITS.maxFiles ? 'many' : undefined
  let room: number = ATTACH_LIMITS.maxTotalBytes
  const items: (DropItem | null)[] = []
  for (const p of paths.slice(0, ATTACH_LIMITS.maxFiles)) {
    const no = (why: DropRefusal): void => { refused = why === 'key' ? why : (refused ?? why); items.push(null) } // 密钥盖过别的原因：一堆里夹着一个，最该说的是这个
    const name = path.basename(p)
    const real = await fs.promises.realpath(p).catch(() => null)
    const st = real ? await fs.promises.stat(real).catch(() => null) : null
    if (!real || !st) { no('gone'); continue }
    const dir = st.isDirectory()
    if (!dir && !st.isFile()) { no('gone'); continue }
    const head = landed && !dir ? await headOf(real) : null
    if (dir) {
      const v = ctx.folder(real)
      if (v) { no(v); continue }
    }
    if (refuseReason(real, head, ctx) || (!dir && (looksSecret(name, head) || looksSecret(path.basename(real), head)))) { no('key'); continue }
    if (isAlias(name, head)) { no('alias'); continue }
    const size = dir ? 0 : st.size
    const how = routeOf({ name, dir, size }, room)
    // 原路径要原样写进给模型的话里：带引号、换行、控制字符的不行（副本会换个干净的名字，不受影响）
    if (how === 'place' && UNCLEAN_PATH.test(real)) { no('name'); continue }
    if (how === 'copy') room -= size
    items.push({ path: real, name, size, dir, how })
  }
  return { items, ...(refused ? { refused } : {}) }
}

export async function inspectDrop(paths: readonly string[], landed: boolean, ctx: DropFilesCtx, thumb: (file: string, image: boolean) => Promise<string | undefined>): Promise<{ files: DropFileView[]; count: number; refused?: DropRefusal }> {
  const { items, refused } = await planDrop(paths, landed, ctx)
  const files: DropFileView[] = []
  for (const [i, it] of items.entries()) {
    const name = path.basename(paths[i])
    const image = !it?.dir && IMAGE.test(name)
    const view: DropFileView = { name: name.slice(0, 200), kind: it?.dir ? 'folder' : image ? 'image' : 'file', ...(it?.how === 'place' ? { inPlace: true } : {}) }
    files.push(view)
    if (it && !it.dir && landed && !refused && i < THUMBS_MAX) {
      const t = await thumb(it.path, image).catch(() => undefined)
      if (t) view.thumb = t
    }
  }
  return { files, count: paths.length, ...(refused ? { refused } : {}) }
}

/** 登记项目前拦目录的结论 → 岛上说得出口的原因 */
export const folderRefusal = (v: FolderVerdict): DropRefusal | null => (v.ok ? null : v.reason === 'wide' ? 'wide' : 'place')

/** 发送那一刻：副本的原件要是就在目标对话的项目里，给原位置（同拖进对话输入框的规矩）。原件不在了 / 名字不干净就还用副本 */
export async function insideProject(src: string | undefined, cwd: string): Promise<string | null> {
  const [real, root] = await Promise.all([src ? fs.promises.realpath(src).catch(() => null) : null, fs.promises.realpath(cwd).catch(() => null)])
  return real && root && real.startsWith(root + path.sep) && !UNCLEAN_PATH.test(real) ? real : null
}

/** 附件暂存的失败码 → 岛上说得出口的原因 */
export function refusalOf(code: StageErrorCode): DropRefusal {
  switch (code) {
    case 'credential-dir': case 'credential-file': case 'private-key': case 'app-data': return 'key'
    case 'too-big': case 'no-space': return 'big'
    default: return 'gone'
  }
}

/** 宿主替系统「现写出来」的文件（截图浮窗、照片）放在临时目录下的 eas-island-drop-*：收进暂存之后删掉那个目录。
 *  只认系统临时目录的直接下级、名字对得上的 —— 别的路径一概不碰（那是用户自己的文件） */
export function promiseDirOf(file: string, tmpRoot: string): string | null {
  const dir = path.dirname(file)
  return path.basename(dir).startsWith('eas-island-drop-') && path.dirname(dir) === tmpRoot ? dir : null
}
