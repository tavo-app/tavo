// 文件写操作的路径边界。
//
// 为什么需要它：渲染进程能被网页内容影响（画布里的 <webview> 开任意网址、file:// 预览、
// MCP 桥接外部 agent），而 fs:rename / fs:trash 原来对路径零校验 —— 一句
// `window.api.fs.trash('/Users/xxx')` 就能把整个 home 扔进废纸篓。加「新建/移动/复制」
// 只会把这个面扩大，所以先立边界再加能力。
//
// 边界取「用户已经明确声明过的工作区」：项目列表里的每个项目根 + 「可改」的知识库根。
// 这两处都是用户自己在界面上选的目录，写它们里面的东西属于本来的意图；
// 其它任何位置一律拒绝 —— 包括用户 home、系统目录、以及别的项目的兄弟目录。
// 只读库（Obsidian 默认只读、或被用户切成只读的本地库）**不进**这里：fs:* IPC、执行计划插件、
// 审批钩子安装、快照、辞典、收件箱 move 都把 guardDir/guardPath 当写边界，放进来就等于只读库任何地方都能写。
// 只读库唯一能写的 `.eas-index/` 走 kbPolicy.decide('index')，不经这里；读只读库走敏感路径闸，同样不经这里。
import { tm } from '../../shared/i18n/current.ts'
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { writableBaseRoots } from '../wiki/paths'

interface StoredProject {
  path?: string
  /** 起步项目（首启 C 期任务 8）：登记时的 realpath 身份，见 builtinRootOk */
  builtin?: string
  dev?: string
  ino?: string
}

/** builtin 根（起步项目）的身份判据。**与 builtinRoot.ts 的同名函数逐字相同**（本文件不许新加 import，
 *  它的测试去掉全部 import 按固定形参注入；builtinRoot.test.ts 比对两份函数体并拿同一张表跑两边）。
 *  非 builtin → true；builtin：real(path) === path 且 dev / ino 与记录一致，任何一步抛错 → false */
export function builtinRootOk(
  p: { path?: string; builtin?: string; dev?: string; ino?: string },
  io: { real(p: string): string; stat(p: string): { dev: bigint; ino: bigint } }
): boolean {
  if (p.builtin === undefined || p.builtin === null) return true
  if (typeof p.path !== 'string' || !p.path || typeof p.dev !== 'string' || typeof p.ino !== 'string') return false
  try {
    if (io.real(p.path) !== p.path) return false
    const st = io.stat(p.path)
    return st.dev.toString() === p.dev && st.ino.toString() === p.ino
  } catch {
    return false
  }
}

/** 只留还存在的根。只会**收窄**边界：文件夹不见了的项目不再算工作区 ——
 *  否则别人在原位置新建一个同名目录（或磁盘换了内容再挂上来），写操作会照旧放行。
 *  文件夹回来了下一次调用自然恢复（每次现算，不缓存）。 */
export function existingRoots(paths: string[], exists: (p: string) => boolean): string[] {
  return paths.filter((p) => exists(p))
}

/** 直接读 projects.json 而不是从 projects.ts 导入：
 *  守卫必须在任何时候都能独立算出边界，不依赖别处的模块初始化顺序。 */
function projectRoots(): string[] {
  try {
    const raw = fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')
    const list = JSON.parse(raw) as StoredProject[]
    if (!Array.isArray(list)) return []
    // builtin 条目（起步项目）再收窄一层：realpath 严格相等且 dev / ino 一致才算根，否则当「文件夹不见了」。
    // 只用注入的 fs.statSync 与本文件的 realResolve（不新加 import）；普通项目不 stat
    const io = { real: (p: string): string => realResolve(p), stat: (p: string) => fs.statSync(p, { bigint: true }) }
    const paths = list
      .filter((p) => !!p && typeof p === 'object' && builtinRootOk(p, io))
      .map((p) => p.path)
      .filter((p): p is string => typeof p === 'string' && !!p)
    return existingRoots(paths, (p) => fs.existsSync(p))
  } catch {
    return []
  }
}

/** symlink 会让「字符串前缀比对」形同虚设（项目里放一个指向 / 的软链就绕过了），
 *  所以必须解析到真实路径再比。目标可能还不存在（新建文件/目录的场景），
 *  这时退到「最深的那个真实存在的祖先」做 realpath，再把剩下的段落拼回去。 */
export function realResolve(target: string): string {
  const abs = path.resolve(target) // 顺手把 . 和 .. 规范掉
  let cur = abs
  const tail: string[] = []
  for (;;) {
    try {
      // Windows 的 JS realpath 保留 8.3 短名，Git 却返回长名；native 才将两者
      // 归一为同一真实路径（仍解析 junction/symlink，不放宽任何授权范围）。
      const real = process.platform === 'win32' ? fs.realpathSync.native(cur) : fs.realpathSync(cur)
      return tail.length ? path.join(real, ...tail) : real
    } catch {
      const parent = path.dirname(cur)
      if (parent === cur) return abs // 一路到根都不存在，原样返回（随后会被拒）
      tail.unshift(path.basename(cur))
      cur = parent
    }
  }
}

/** 名称校验：这些字符/形态会让 path.join 跑到意料之外的地方，或者产生打不开的文件。
 *  `..` 是重点 —— 原来的 /[/\\:]/ 挡不住它，一个 `..` 就能让重命名把文件搬到父目录。 */
export function invalidNameReason(name: string): string | null {
  if (!name || !name.trim()) return tm('errCore.name.empty')
  if (name !== name.trim()) return tm('errCore.name.trimSpaces')
  if (name === '.' || name === '..') return tm('errCore.name.dots')
  if (/[/\\]/.test(name)) return tm('errCore.name.slash')
  if (/[:*?"<>|]/.test(name)) return tm('errCore.name.badChars')
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(name)) return tm('errCore.name.invisible')
  if (name.length > 255) return tm('errCore.name.tooLong')
  return null
}

export interface GuardOk {
  ok: true
  /** 解析后的真实绝对路径 —— 后续操作一律用这个，不要再用调用方传进来的原始字符串 */
  path: string
}
export interface GuardFail {
  ok: false
  error: string
}

/** 校验一个路径是否落在允许写的范围内。返回解析后的真实路径。 */
export function guardPath(target: unknown): GuardOk | GuardFail {
  if (typeof target !== 'string' || !target) return { ok: false, error: tm('errCore.fsGuard.emptyPath') }
  if (!path.isAbsolute(target)) return { ok: false, error: tm('errCore.fsGuard.absOnly') }
  const roots = [...projectRoots(), ...writableBaseRoots()].filter((r): r is string => !!r).map(realResolve)
  if (!roots.length) {
    return { ok: false, error: tm('errCore.fsGuard.noRoots') }
  }
  const real = realResolve(target)
  for (const root of roots) {
    // 根目录本身也不许动（改名/删除一个项目根应该走项目管理，不是文件树）
    if (real === root) return { ok: false, error: tm('errCore.fsGuard.isRoot') }
    if (real.startsWith(root + path.sep)) return { ok: true, path: real }
  }
  return { ok: false, error: tm('errCore.fsGuard.outsideRoots') }
}

/** 目录版：和 guardPath 一样，但允许命中根目录本身
 *  （在项目根里新建文件是正常操作，只是不许改动根自己）。 */
export function guardDir(target: unknown): GuardOk | GuardFail {
  if (typeof target !== 'string' || !target) return { ok: false, error: tm('errCore.fsGuard.emptyPath') }
  if (!path.isAbsolute(target)) return { ok: false, error: tm('errCore.fsGuard.absOnly') }
  const roots = [...projectRoots(), ...writableBaseRoots()].filter((r): r is string => !!r).map(realResolve)
  if (!roots.length) {
    return { ok: false, error: tm('errCore.fsGuard.noRoots') }
  }
  const real = realResolve(target)
  for (const root of roots) {
    if (real === root || real.startsWith(root + path.sep)) return { ok: true, path: real }
  }
  return { ok: false, error: tm('errCore.fsGuard.outsideRoots') }
}

/** Fixed app-owned runtime state only. This is NOT added to guardPath's file-IPC
 * roots: renderer/agent file operations still cannot write arbitrary userData.
 * No caller-supplied filename, no symlink target. */
export function guardRuntimeStateFile(): GuardOk | GuardFail {
  const root = realResolve(app.getPath('userData'))
  const target = path.join(root, 'runtime-state.json')
  try {
    if (fs.lstatSync(target).isSymbolicLink()) return { ok: false, error: tm('errCore.fsGuard.stateSymlink') }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, error: tm('errCore.fsGuard.stateInaccessible') }
  }
  return { ok: true, path: target }
}

/** Exactly one application-owned asset-box index; never add userData to guardPath roots. */
export function guardConversationBoxesFile(): GuardOk | GuardFail {
  const file = path.join(realResolve(app.getPath('userData')), 'conversation-asset-boxes.v1.json')
  try {
    if (!fs.lstatSync(file).isFile()) return { ok: false, error: tm('errCore.fsGuard.stateSymlink') }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, error: tm('errCore.fsGuard.stateInaccessible') }
  }
  return { ok: true, path: file }
}

/** Fixed private image vault, not a new arbitrary userData write permission.
 * Names come from a digest, never a renderer/model path. Reject symlink ancestors. */
export function guardChatImageFile(name: string): GuardOk | GuardFail {
  if (!/^[a-f0-9]{64}\.(png|jpg|gif|webp)(\.[a-f0-9-]{36}\.tmp)?$/.test(name)) return {ok:false,error:tm('errCore.fsGuard.imageRefInvalid')}
  const root=realResolve(app.getPath('userData'))
  const dir=path.join(root,'chat-images')
  try {
    if(fs.lstatSync(dir).isSymbolicLink() || !fs.statSync(dir).isDirectory()) return {ok:false,error:tm('errCore.fsGuard.imageDirInvalid')}
  } catch(e) { if((e as NodeJS.ErrnoException).code!=='ENOENT')return {ok:false,error:tm('errCore.fsGuard.imageDirInaccessible')} }
  const target=path.join(dir,name)
  if(realResolve(dir)!==dir || realResolve(target)!==target)return {ok:false,error:tm('errCore.fsGuard.imagePathEscape')}
  return {ok:true,path:target}
}
