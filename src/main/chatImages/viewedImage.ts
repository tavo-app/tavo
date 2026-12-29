import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { imageFromBlock, CHAT_IMAGE_EXT, MAX_IMAGE_BYTES, type ChatImage } from '../../shared/chatImages.ts'
import { imageDimensions, TOO_MANY_PIXELS } from './chatImageDimensions.ts'
import type { ChatEvent, ChatResource } from '../../shared/agentChat.ts'

/** `outside` = 字面上就不在三处之内（没碰文件系统）；`escapes` = 写法在三处之内，解开符号链接后在外面 */
export type ViewedRefusal = 'relative' | 'outside' | 'escapes' | 'missing' | 'not-file' | 'empty' | 'too-large' | 'too-many-pixels' | 'not-image' | 'unreadable'
export type ViewedRead = { ok: true; image: ChatImage } | { ok: false; reason: ViewedRefusal }
/** 允许读的目录。`real` = 解开符号链接后的真实路径（最终按它判）；`spelled` = 这些目录可能被写成的样子（真实路径 + 传进来的字面写法），只用来做碰文件系统之前的预筛 */
export interface ViewedRoots { real: readonly string[]; spelled: readonly string[] }
type ReadFs = Pick<typeof fs, 'realpathSync' | 'statSync' | 'openSync' | 'fstatSync' | 'readSync' | 'closeSync' | 'constants'>

/** `file` 在 `root` 里面（不含 root 自己） */
function inside(root: string, file: string): boolean {
  const rel = path.relative(root, file)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

/** 根下面第一层里，属于系统自己的那些目录（项目不会直接放在这一层，放了也等于把整台机器都算进来） */
const SYSTEM_TOP_POSIX = new Set(['Users', 'home', 'private', 'var', 'Volumes', 'System', 'Library', 'Applications', 'usr', 'etc', 'opt', 'mnt', 'media'])
const SYSTEM_TOP_POSIX_FOLDED = new Set([...SYSTEM_TOP_POSIX].map((s) => s.toLowerCase()))
const SYSTEM_TOP_WIN = new Set(['users', 'windows', 'program files', 'program files (x86)', 'programdata'])

/**
 * 这个工作目录宽到「等于不限目录」：磁盘根（Windows 上是任何一个盘符的根）、根下面第一层里系统自己的目录
 *（/Users、/private、/Volumes、C:\Users……）、macOS 上一个卷的顶层（/Volumes/<卷>，以及它的另一个入口 /System/Volumes/<卷>——
 * Data 就是放用户文件的那个卷）、用户主目录本身、主目录的任何一层上级。
 * 这样的对话里工作目录这一处不算——不然「主目录里的照片不读」就成了空话。
 * **根下面第一层不是一律算太宽**：容器里的 /workspace、别的盘上的 D:\proj 就是正常的项目目录。
 * macOS / Windows 的文件系统默认不分大小写，这两个系统上名字不分大小写比（/users 就是 /Users）；Linux 上照字面。
 * 这里只按字面判，判不出「同一个目录的另一种写法」——那一半在 viewedImageRoots 里按目录的身份补（见 homeLine）。`platform` 只给测试换。
 */
export function tooBroadWorkdir(dir: string, home: string | null, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix
  const insensitive = platform === 'darwin' || platform === 'win32'
  const fold = (s: string): string => (insensitive ? s.toLowerCase() : s)
  const segs = p.relative(p.parse(dir).root, dir).split(p.sep).filter(Boolean).map(fold)
  if (segs.length === 0) return true
  const systemTop = platform === 'win32' ? SYSTEM_TOP_WIN : insensitive ? SYSTEM_TOP_POSIX_FOLDED : SYSTEM_TOP_POSIX
  if (segs.length === 1 && systemTop.has(segs[0])) return true
  if (platform === 'darwin' && segs.length === 2 && segs[0] === 'volumes') return true
  if (platform === 'darwin' && segs.length <= 3 && segs[0] === 'system' && segs[1] === 'volumes') return true
  if (!home) return false
  const rel = p.relative(fold(dir), fold(home)) // 主目录相对工作目录：空 = 就是主目录；不往上走 = 工作目录是主目录的上级
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + p.sep) && !p.isAbsolute(rel))
}

/** 解开符号链接，并且给出规范的大小写。用系统自带的 realpath（`.native`）：JS 版的那个不改大小写，/users 进去还是 /users */
function canonical(dir: string): string | null { try { return fs.realpathSync.native(dir) } catch { return null } }
function identityOf(dir: string): string | null { try { const st = fs.statSync(dir, { bigint: true }); return `${st.dev}:${st.ino}` } catch { return null } }

/**
 * 主目录和它每一层上级的身份（设备号 + inode）。工作目录的身份落在这里面 = 它就是主目录或主目录的上级，不管路径怎么写——
 * macOS 上 /System/Volumes/Data/Users/<我> 和 /Users/<我> 是同一个目录，realpath 不会把前一种改成后一种，字面上比不出来。
 * 往上走是让系统自己走（…/..），不按字面取上级。
 */
function homeLine(home: string | null): Set<string> {
  const line = new Set<string>()
  for (let dir = home, depth = 0; dir && depth < 64; dir += path.sep + '..', depth++) {
    const id = identityOf(dir)
    if (!id || line.has(id)) break // 到顶了：根的上一级还是根
    line.add(id)
  }
  return line
}

/**
 * 允许读的目录；不存在的丢掉、重复的只留一个。
 * `cwd` = 这段对话的工作目录（太宽的不算，见 tooBroadWorkdir；这类对话仍然能读附件和临时目录里的图）。
 * `attachments` = 这段对话自己的附件子目录（不是整个附件库：别的对话里贴的图不该出现在这里）。
 * `temp` 不给时取系统临时目录（macOS / Linux 再加 /tmp）；给空数组 = 不许读临时目录。
 */
export function viewedImageRoots(input: { cwd?: string; attachments?: string | null; temp?: readonly string[]; home?: string }): ViewedRoots {
  const real: string[] = [], spelled: string[] = []
  const add = (dir: string | undefined | null, refuse?: (realDir: string) => boolean): void => {
    if (!dir || !path.isAbsolute(dir)) return
    const literal = path.resolve(dir)
    const r = canonical(literal)
    if (!r || refuse?.(r)) return
    if (!real.includes(r)) real.push(r)
    for (const s of [r, literal]) if (!spelled.includes(s)) spelled.push(s)
  }
  const home = canonical(input.home ?? os.homedir())
  let line: Set<string> | undefined
  // 太宽：字面上看得出来的（tooBroadWorkdir），或者它的身份就是主目录 / 主目录的某一层上级（同一个目录的另一种写法）
  add(input.cwd, (r) => tooBroadWorkdir(r, home) || (line ??= homeLine(home)).has(identityOf(r) ?? ''))
  add(input.attachments)
  for (const dir of input.temp ?? [os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])]) add(dir)
  return { real, spelled }
}

/** 按文件开头的标记认格式。认不出返回 null */
function sniff(b: Buffer): keyof typeof CHAT_IMAGE_EXT | null {
  if (b.length >= 8 && b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6))) return 'image/gif'
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

/** 照 CLI 给的路径读一张图。`roots` 用 viewedImageRoots 算。`io` 只给测试换（数一数碰了几次文件系统） */
export function readViewedImage(file: unknown, roots: ViewedRoots, io: ReadFs = fs): ViewedRead {
  const no = (reason: ViewedRefusal): ViewedRead => ({ ok: false, reason })
  if (typeof file !== 'string' || !path.isAbsolute(file)) return no('relative')
  // 字面预筛：到这里为止没有任何文件系统调用。写法上就不在三处之内的，直接不读
  const spelledFile = path.resolve(file)
  if (!roots.spelled.some((root) => inside(root, spelledFile))) return no('outside')
  let target: string
  // 和 viewedImageRoots 用同一个 realpath（系统自带的，给规范大小写）：两边一个改大小写一个不改，同一个文件就会被判到外面去
  try { target = io.realpathSync.native(spelledFile) } catch { return no('missing') }
  if (!roots.real.some((root) => inside(root, target))) return no('escapes')
  // 先看是不是普通文件再开：没有写端的管道，阻塞式打开会把主进程一直挂住
  try { if (!io.statSync(target).isFile()) return no('not-file') } catch { return no('missing') }
  let fd: number
  // O_NOFOLLOW：target 已经是解开之后的路径，最后一段此刻再变成符号链接就是被人换了；O_NONBLOCK：万一刚才那一眼之后它被换成了管道，也不等
  try { fd = io.openSync(target, io.constants.O_RDONLY | (io.constants.O_NOFOLLOW ?? 0) | (io.constants.O_NONBLOCK ?? 0)) } catch { return no('unreadable') }
  try {
    const st = io.fstatSync(fd)
    if (!st.isFile()) return no('not-file')
    if (st.size === 0) return no('empty')
    if (st.size > MAX_IMAGE_BYTES) return no('too-large')
    // 按文件实际大小要内存，多要 1 字节用来发现「读的这一会儿文件又长大了」；只用读到的那一段，没读到的部分不往外带
    const buffer = Buffer.allocUnsafe(st.size + 1)
    let size = 0, n = 0
    while (size < buffer.length && (n = io.readSync(fd, buffer, size, buffer.length - size, null)) > 0) size += n
    if (size > st.size) return no(size > MAX_IMAGE_BYTES ? 'too-large' : 'unreadable') // 还在被写的文件，别把半截东西存进图片库
    const bytes = buffer.subarray(0, size)
    const mimeType = sniff(bytes)
    if (!mimeType) return no('not-image')
    // 只有文件头的半截文件、尺寸是 0 的都在这里拦下；像素超过上限（和别家的图同一条：1600 万）的单独算一种
    try { imageDimensions(bytes, mimeType) } catch (e) { return no((e as { code?: unknown } | null)?.code === TOO_MANY_PIXELS ? 'too-many-pixels' : 'not-image') }
    const image = imageFromBlock({ mimeType, data: bytes.toString('base64') })
    return image ? { ok: true, image } : no('not-image')
  } catch { return no('unreadable') } finally { try { io.closeSync(fd) } catch { /* 已经关了 */ } }
}

const IMAGE_NAME = /\.(png|jpe?g|gif|webp)$/i
const NAME_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** 三处之外的图给界面留一个本地链接（用户点了才交给系统打开）。名字不是图片的不给 */
function localLink(file: string): ChatResource | null {
  if (!path.isAbsolute(file)) return null
  const name = path.basename(file)
  const ext = IMAGE_NAME.exec(name)?.[1].toLowerCase()
  return ext ? { uri: pathToFileURL(file).href, name, mimeType: NAME_MIME[ext] } : null
}

/**
 * 会话出口用：`exec.done` 上带着 `viewedImage`（CLI 看过的图的路径）时——
 * 读得到 → 接进 `images`（之后和别家的图一样入库、显示）；
 * 字面上就在三处之外（`outside`）→ `resources` 里放一个本地链接，用户点了才交给系统的看图程序；
 * 三处之内读不成的（不是图片、太大、不存在、符号链接指到外面……）→ 什么都不给。**别给它们也加链接**：
 * 三处正是沙箱里的模型自己写得到的地方，它能造一个名字是图片的文件再去「看」它，留了链接就成了「借用户一次点击把它交给沙箱外的程序」。
 * CLI 自己说这一步失败了 → 什么都不做。
 * **无论哪种，`viewedImage` 这个字段都在这里去掉**——它是「请宿主去读这个文件」的指令，不出主进程
 *（路径本身不是秘密：这一步的明细里本来就写着，链接里也有）。
 * `roots` 传函数：绝大多数事件用不上，用到才去解析那几个目录。
 * `onLink`：留了链接就报一声「这个链接，是在这几处之外」（接 createLinkLedger 的 note）。「在三处之外」这里只按字面判过——
 * 同一个文件换个大小写、换个写法、经外面的符号链接绕进来，字面上都在外面；点开之前要拿这几处按目录身份再判一次。
 */
export function resolveViewedImage(e: ChatEvent, roots: () => ViewedRoots, onLink?: (uri: string, dirs: readonly string[]) => void): ChatEvent {
  if (e.k !== 'exec.done' || !('viewedImage' in e)) return e
  const { viewedImage, ...rest } = e
  if (typeof viewedImage !== 'string' || !viewedImage || !rest.ok) return rest
  const allowed = roots()
  const read = readViewedImage(viewedImage, allowed)
  if (read.ok) return { ...rest, images: [...(rest.images ?? []), read.image] }
  const link = read.reason === 'outside' ? localLink(viewedImage) : null
  if (!link) return rest
  onLink?.(link.uri, allowed.real)
  return { ...rest, resources: [...(rest.resources ?? []), link] }
}

/** 界面传回来的本地链接 → 路径。只认 `file:`、指向本机的；别的一律 null */
export function viewedPathOf(uri: unknown): string | null {
  if (typeof uri !== 'string' || !uri) return null
  try {
    const url = new URL(uri)
    if (url.protocol !== 'file:' || (url.hostname && url.hostname !== 'localhost')) return null
    return fileURLToPath(url)
  } catch { return null }
}

/**
 * 用户点了那个本地链接：这个文件能不能交给系统打开。
 * 只看名字和 lstat，**不读内容**（这类文件在允许读的三处之外）：名字必须是图片扩展名；必须是普通文件——
 * 名字是图片、其实是指向别处的符号链接，系统会去开它指向的东西。异步：路径可能在已经断开的网络盘上，不能让它卡住主进程。
 */
export async function openableViewedImage(file: unknown): Promise<{ ok: true; path: string } | { ok: false; reason: 'relative' | 'not-image-name' | 'missing' | 'not-file' }> {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return { ok: false, reason: 'relative' }
  if (!IMAGE_NAME.test(path.basename(file))) return { ok: false, reason: 'not-image-name' }
  let st: fs.Stats
  try { st = await fs.promises.lstat(file) } catch { return { ok: false, reason: 'missing' } }
  return st.isFile() ? { ok: true, path: file } : { ok: false, reason: 'not-file' }
}

export interface LinkLedger {
  /** 留了一个本地链接：记下留它的时候，那段对话允许读的是哪几处（真实路径） */
  note(uri: string, dirs: readonly string[]): void
  /** 点开这个链接之前拿来比的目录：记过的那几处，加上系统临时目录。没记过的（应用重启之前留的）就只有临时目录 */
  dirsFor(uri: unknown): string[]
}

/**
 * 留过的本地链接各记一笔，给点开之前那一次「按目录身份再判」用（outsideByIdentity）。
 * **按链接各记各的，别改成「所有对话的工作目录凑一起」**：那样对话乙看了甲项目里的图、留了链接，点的时候会因为
 * 「在甲的工作目录里」被错拦——同时开着几个项目的对话、互相看对方的截图是常事。
 * 只在内存里：应用重启之后旧对话里的链接查不到记录，那时只按系统临时目录判（兜底的仍然是 viewerCommand 的点名「预览」）。
 * 只留最近的 `max` 条，免得一直开着的应用无限记下去。**上限别调小**：模型连着「看」N 个别处的路径（不用存在，字面上在外面
 * 就留链接、就记一笔）就能把早先那条挤出去，挤掉了那条链接就退回只按临时目录判。默认 2 万条，最坏占二十来兆。`temp` 只给测试换。
 */
export function createLinkLedger(opts: { max?: number; temp?: readonly string[] } = {}): LinkLedger {
  const max = opts.max ?? 20000
  const temp = opts.temp ?? [os.tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])]
  const noted = new Map<string, Set<string>>()
  return {
    note(uri, dirs) {
      const merged = new Set([...(noted.get(uri) ?? []), ...dirs])
      noted.delete(uri) // 重新放到最后：Map 按放入的先后排，最前面的就是最久没动过的
      noted.set(uri, merged)
      while (noted.size > max) noted.delete(noted.keys().next().value as string)
    },
    dirsFor(uri) {
      return [...new Set([...((typeof uri === 'string' && noted.get(uri)) || []), ...temp])]
    },
  }
}

/**
 * 点开链接之前再判一次：这个文件是不是**确实**不在 `dirs` 里任何一个目录下面。从它所在的目录起一层层往上，按目录的身份
 *（设备号 + inode）比，不看路径怎么写；一路走到顶都没碰上才算「在外面」。
 * 留链接时只按字面判过「在三处之外」，而同一个文件有别的写法：不分大小写的文件系统上换个大小写、macOS 的
 * /System/Volumes/Data/… 写法、经三处之外的一个符号链接绕进来、macOS 按编号找文件的 /.vol/<卷号>/<目录编号>/名字——
 * 字面上都在外面，实际就在模型写得到的工作目录里。
 * 两条别改：
 *  · **往上走是让系统自己走（目录后面接 /..），不按字面取上级。** /.vol/… 这种路径里根本看不出上级是谁，realpath 也解不开它
 *   （实测报 ENOENT），按字面往上只会走到 /.vol 然后得出「在外面」。realpath 能解开的先解开，只是为了路径短、
 *    Windows 上的目录联接也一并解开（那边的 \.. 是按字面算的）。
 *  · **走不通就不算在外面。** 中途哪一层看不了（不存在、路径太长、层数离谱），一律返回 false——不然把路径弄得走不到顶，
 *    就成了绕过这道判断的办法。
 * 异步：只在用户点了链接之后跑，路径可能在网络盘上，不能卡主进程。
 */
export async function outsideByIdentity(file: string, dirs: readonly string[]): Promise<boolean> {
  const ids = new Set<string>()
  for (const dir of dirs) {
    try { const st = await fs.promises.stat(dir, { bigint: true }); if (st.isDirectory()) ids.add(`${st.dev}:${st.ino}`) } catch { /* 已经不在的目录：没什么可「在里面」的 */ }
  }
  if (!ids.size) return true
  let dir = path.dirname(file)
  try { dir = await fs.promises.realpath(dir) } catch { /* 解不开的照原样往上走 */ }
  let previous = ''
  for (let depth = 0; depth < 256; depth++) {
    let id: string
    try { const st = await fs.promises.stat(dir, { bigint: true }); id = `${st.dev}:${st.ino}` } catch { return false }
    if (ids.has(id)) return false
    if (id === previous) return true // 上一级还是自己：到顶了
    previous = id
    dir += path.sep + '..'
  }
  return false
}

/**
 * 放行之后交给谁打开。macOS 上**点名用系统的「预览」**，不走默认的「按这个文件挑程序」：单个文件可以带「打开方式」的覆盖
 *（存在文件的扩展属性里），替身文件也会被解析到它指向的东西——默认打开一个「名字是图片」的文件，不保证开它的是看图程序。
 * **这一条才是真正兜底的**：不管文件是什么、从哪来，开它的只会是「预览」。上面「只给三处之外的留链接」「点开前按目录身份再判」
 * 是减少暴露，别因为有它们就把这里改回默认打开。
 * 命令就是手册上的 `open -a Preview <文件>`，不加别的参数（放行检查保证了路径是绝对的，不会被当成选项）。
 * 返回 null = 这个系统上没有按单个文件覆盖的机制，按扩展名交给默认程序（Electron 的 shell.openPath）。
 */
export function viewerCommand(platform: NodeJS.Platform, file: string): { command: string; args: string[] } | null {
  return platform === 'darwin' ? { command: '/usr/bin/open', args: ['-a', 'Preview', file] } : null
}
