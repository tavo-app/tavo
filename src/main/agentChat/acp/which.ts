// 沿 PATH 安全地找一个可执行文件（ACP 通用化 P2a 任务 12a，G2）。
//
// 通用启动器要自己找第三方 agent 的程序（声明里的 `exec.bin` 只是个裸命令名）。交给 `spawn` / `execvp` 去按 PATH 找不安全：
// PATH 里可能有空段（POSIX 下等于「当前目录」）、相对段（`.`、`node_modules/.bin`，跟着进程的 cwd 走），也可能有落在**项目目录里**的
// 绝对段（`<项目>/node_modules/.bin`）—— 一个刚被打开的项目只要在这些位置放一个同名脚本，我们就替它执行了。
// 所以这里自己沿 PATH 走一遍，跳过：
//   · 空段、相对段（不管它解析出来有没有东西）；
//   · `realpath` 落在 `realpath(会话目录)` 之内的段。软链指进项目的也算，所以先 realpath 再比；默认用 `fs.realpathSync.native`：
//     在大小写不敏感的卷上它会还原成磁盘上的写法，`/x/PROJECT/bin` 与 `/x/project` 才比得出来（JS 版的 `realpathSync` 不还原）。
//     **判两处，任一在项目之内就跳过这一段**：① 内核对这一段**原样的写法**解析出的目录（`link/../bin` 里 `..` 跟在软链之后）；
//     ② 实际会去执行的那个目录（返回值是 `path.join` 拼的，它把 `..` 按字面折叠，取 dirname）。只判 ① 的话，`<项目>/link/../bin`
//     （`link` 是项目里指向项目外的软链）内核解析到项目外、字面折叠却回到 `<项目>/bin`，检查的目录和执行的目录对不上，
//     项目里的同名程序会被认成合格；两处的结果相同（没有软链的普通情形）时多判一处没有代价。
// 只认「有执行权限的普通文件」：目录、不可执行、悬空软链都跳过，继续找下一段。
//
// 返回的是 **PATH 段拼出来的绝对路径**（`<段>/<bin>`，`..` 已折叠），不是 realpath：volta / asdf 的垫片、busybox 式的多调用程序靠 `argv[0]`
// 的名字分派，换成 realpath 它们就不认了；这也和 `execvp` 会跑的、`which` 会打印的一致。
//
// 边界（有意的）：
//   · 只在「找」的时候判一次，不保证 spawn 那一刻文件没被换掉 —— 防的是 PATH 里混进项目目录这类布局问题，不是竞争条件；
//   · 只按**段**判：段在项目外、程序本体却是指进项目的软链（开发 agent 自己时 `npm link` 出来的）照样认；
//   · 项目目录是 PATH 里某段的祖先（比如把家目录当项目，`~/.local/bin` 就在它里面）时，那些段也算「项目之内」、会被跳过；
//   · `bin` 只许裸命令名（含 `/` `\` 或为空 / `.` / `..` 都不找）；会话目录必须是非空绝对路径 —— 不知道项目在哪就没法判断哪些段在项目里，宁可不找。
//     会话目录自己 realpath 不出来（刚被删 / 没权限）时退回字面路径当围栏，不抛。
//
// Windows：PATH 按 `;` 切、段两头的引号摘掉；可执行与否看扩展名（`.com` `.exe` `.bat` `.cmd`，大小写不分，试的顺序照系统默认 PATHEXT 的前四项）：
// `bin` 自己带了其中一个就照它找，否则依次拼上去试；没有扩展名的文件（npm 为 shell 放的那份）与 `.ps1` 不算。段在项目之内的比较不分大小写
// （`path.win32.relative` 本来就不分）。平台由第 5 个参数给（缺省是当前平台）、路径一律用目标平台的 `path` 实现 —— `probeEnv.ts` 的 `userBinDirs`
// 同一个做法：这样 Windows 分支能在 macOS 上用假文件系统测，不然它永远没人验。调用方（启动器）不需要传这个参数。
//
// 零 electron、不 import `omp/*`；文件系统经 `fsx` 注入（缺省真的 `node:fs`）。
import fs from 'node:fs'
import path from 'node:path'

/** `whichSafe` 用到的三个文件系统调用：缺省是真的 `node:fs`（`realpathSync` 用 `.native`），测试注入假的 */
export interface WhichFs {
  statSync(path: string): { isFile(): boolean }
  realpathSync(path: string): string
  accessSync(path: string, mode?: number): void
}

const REAL_FS: WhichFs = {
  statSync: (p) => fs.statSync(p),
  realpathSync: (p) => fs.realpathSync.native(p),
  accessSync: (p, mode) => fs.accessSync(p, mode)
}

/** Windows 上认作可执行的扩展名，试的顺序照系统默认 PATHEXT 的前四项（.COM;.EXE;.BAT;.CMD） */
const WIN_EXEC_EXTS = ['.com', '.exe', '.bat', '.cmd'] as const

/** 裸命令名：非空、不是 `.` / `..`、不含路径分隔符与 NUL；Windows 上再排除盘符冒号 / 备用数据流与文件名里不许有的字符 */
function isBareName(bin: unknown, win: boolean): bin is string {
  if (typeof bin !== 'string' || bin === '' || bin === '.' || bin === '..') return false
  if (/[\\/\0]/.test(bin)) return false
  return !(win && /[<>:"|?*]/.test(bin))
}

/** `child` 在不在 `parent` 之内（同一个目录也算）。两个都要是绝对路径 */
function isInside(P: path.PlatformPath, child: string, parent: string): boolean {
  const rel = P.relative(parent, child)
  return rel === '' || !(rel === '..' || rel.startsWith(`..${P.sep}`) || P.isAbsolute(rel))
}

/** 是不是「有执行权限的普通文件」：stat 跟着软链走，目录 / 悬空软链 / 不可执行 / 任何文件系统错误都算否 */
function isExecutableFile(fsx: WhichFs, file: string): boolean {
  try {
    if (!fsx.statSync(file).isFile()) return false
    fsx.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 沿 `pathStr` 找 `bin`，返回第一个合格的 `<PATH 段>/<bin>`；找不到、`bin` 不合格、会话目录不合格都返回 null。不抛。
 * `sessionCwd` 是会话的项目目录：落在它里面的 PATH 段一律不认。`fsx` / `platform` 只给测试注入。
 */
export function whichSafe(bin: string, pathStr: string, sessionCwd: string, fsx: WhichFs = REAL_FS, platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32'
  const P = win ? path.win32 : path.posix
  if (!isBareName(bin, win)) return null
  if (typeof pathStr !== 'string' || pathStr === '') return null
  if (typeof sessionCwd !== 'string' || !P.isAbsolute(sessionCwd)) return null
  let fence: string
  try {
    fence = fsx.realpathSync(sessionCwd)
  } catch {
    // 会话目录不存在 = 没有可被劫持的东西；realpath 不出来的别的原因（比如没权限）就退回字面路径当围栏，不抛
    fence = P.normalize(sessionCwd)
  }
  /** 这个目录 realpath 之后在不在围栏之内；realpath 不出来（不存在 / 没权限）也当「不能用」 */
  const unusable = (d: string): boolean => {
    try {
      return isInside(P, fsx.realpathSync(d), fence)
    } catch {
      return true
    }
  }
  const lower = bin.toLowerCase()
  const names = win && !WIN_EXEC_EXTS.some((ext) => lower.endsWith(ext)) ? WIN_EXEC_EXTS.map((ext) => bin + ext) : [bin]
  for (const raw of pathStr.split(P.delimiter)) {
    const dir = win ? raw.replace(/^"(.*)"$/, '$1') : raw
    if (dir === '' || !P.isAbsolute(dir)) continue
    // 围栏判两处（理由见文件头）：内核对 `dir` 原样的写法解析出的目录，和 `path.join` 折叠 `..` 之后实际会去执行的那个目录。两处写法相同时只查一次
    const execDir = P.dirname(P.join(dir, names[0]))
    if (unusable(dir) || (execDir !== dir && unusable(execDir))) continue
    for (const name of names) {
      const file = P.join(dir, name)
      if (isExecutableFile(fsx, file)) return file
    }
  }
  return null
}
