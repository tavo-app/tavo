// 起步项目（首启 C 期任务 8；设计稿 4.3 B3；护栏 03b「起步项目」）。零 electron：fs、家目录、判定都由 projects.ts 注入，单测走真文件系统。
//
// 路径**只在主进程定**：渲染层只能调 projects:ensureStarter(spaceId)，给不了路径。顺序即规范：
//   ① 两个家目录（app.getPath('home') 与 os.userInfo().homedir）各自 realpath，不相等 → home-redirected（有验收覆盖目录 base 时跳过）
//   ② 逐级 mkdirSync(0700)；EEXIST → lstat：不是目录、是软链、（POSIX）属主不是自己 → name-taken（绝不跟着软链往下建）
//   ③ 最终 realpath 必须等于「realpath 过的家目录 ＋ STARTER_TAIL」（base 时为「realpath(base) ＋ starter-project」），否则 name-taken
//   ④ 拦目录（任务 7 的 folderVerdict）不过 → name-taken
//   ⑤ wx 写探针再删（写不进 = 没权限 / 磁盘满）
//   ⑥ 家目录本身是 git 仓库 → 在 projects 那一级 wx 写 .gitignore（`*`；已有的不动、软链不跟）
//   ⑦ lstatSync(bigint) 取 dev / ino，必须是真目录、realpath 仍等于预期（③ 之后被换成软链的兜底；⑤ ⑥ 写之前也先 lstat 那一级）
// 错误码：EACCES / EPERM / EROFS 在家目录这一级（建 ~/Eas-Term）→ home-readonly，更深 → no-permission；ENOSPC → disk-full；其余 → no-permission。
// 不放示例文件、不 git init。
import path from 'node:path'
import crypto from 'node:crypto'
import type fsType from 'node:fs'
import type { Project, StarterFail } from '../../shared/types'
import { withPastPath } from './projectHealth.ts'

export const STARTER_TAIL = ['Eas-Term', 'projects', 'starter-project'] as const

/** 起步项目在家目录下的三级路径；第一级只许是两个产品文件夹名之一（2026-11-30 改名：老用户 Eas-Term、新用户 TAVO），别的值一律退回旧名 */
export function starterTail(homeDirName?: string): readonly [string, string, string] {
  const first = homeDirName === 'TAVO' || homeDirName === 'Eas-Term' ? homeDirName : STARTER_TAIL[0]
  return [first, STARTER_TAIL[1], STARTER_TAIL[2]]
}

export interface StarterDeps {
  /** 两个家目录原值（函数里各自 realpath 再比） */
  appHome: string
  osHome: string
  /** 家目录下产品文件夹的名字（productHome.productHomeDirName：老用户 Eas-Term、新用户 TAVO）；缺省 = STARTER_TAIL[0] */
  homeDirName?: string
  /** 验收覆盖目录（verifyEnv.projectsBase）；非空时在它下面建 starter-project，并放宽家目录校验 */
  base: string | null
  platform: NodeJS.Platform
  /** win32 传 null：不查属主 */
  uid: number | null
  fs: Pick<typeof fsType, 'mkdirSync' | 'lstatSync' | 'statSync' | 'realpathSync' | 'writeFileSync' | 'unlinkSync' | 'existsSync'>
  /** 任务 7 的 folderVerdict(…).ok；拿到的是 realpath 过的最终路径 */
  verdict: (realPath: string) => boolean
}

export type StarterDir = { ok: true; path: string; dev: string; ino: string; created: boolean } | { ok: false; reason: StarterFail }

const codeOf = (e: unknown): string => (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : '')

function reasonOf(e: unknown, atHome: boolean): StarterFail {
  const c = codeOf(e)
  if (c === 'ENOSPC' || c === 'EDQUOT') return 'disk-full'
  if (c === 'EACCES' || c === 'EPERM' || c === 'EROFS') return atHome ? 'home-readonly' : 'no-permission'
  return 'no-permission'
}

export function ensureStarterDir(d: StarterDeps): StarterDir {
  const api = d.platform === 'win32' ? path.win32 : path.posix
  // 与 fsGuard.realResolve 同口径：Windows 走 native（8.3 短名归一），其余走 JS 版 —— 登记的路径要和 fsGuard 解析出来的严格相等
  const real = (p: string): string => {
    const native = (d.fs.realpathSync as { native?: (p: string) => string }).native
    return d.platform === 'win32' && typeof native === 'function' ? native(p) : String(d.fs.realpathSync(p))
  }
  const fail = (reason: StarterFail): StarterDir => ({ ok: false, reason })

  let root: string
  let levels: readonly string[]
  let homeBased: boolean
  if (d.base) {
    try {
      d.fs.mkdirSync(d.base, { recursive: true, mode: 0o700 })
      root = real(d.base)
    } catch (e) {
      return fail(reasonOf(e, false))
    }
    levels = ['starter-project']
    homeBased = false
  } else {
    // ① 家目录两边 realpath 比对：任何一边解析不了（空串、不存在）也按被重定向处理，不猜
    let a: string, b: string
    try {
      if (!d.appHome || !d.osHome) return fail('home-redirected')
      a = real(d.appHome)
      b = real(d.osHome)
    } catch {
      return fail('home-redirected')
    }
    if (a !== b) return fail('home-redirected')
    root = a
    levels = starterTail(d.homeDirName)
    homeBased = true
  }

  // ② 逐级建，已存在的逐级查
  let cur = root
  let created = false
  for (let i = 0; i < levels.length; i++) {
    cur = api.join(cur, levels[i])
    try {
      d.fs.mkdirSync(cur, { mode: 0o700 })
      if (i === levels.length - 1) created = true
      continue
    } catch (e) {
      if (codeOf(e) !== 'EEXIST') return fail(reasonOf(e, homeBased && i === 0))
    }
    let st: fsType.Stats
    try {
      st = d.fs.lstatSync(cur)
    } catch (e) {
      return fail(reasonOf(e, homeBased && i === 0))
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return fail('name-taken')
    if (d.platform !== 'win32' && d.uid !== null && st.uid !== d.uid) return fail('name-taken')
  }

  // ③ 最终 realpath 必须正好是「根 ＋ 固定尾段」
  const expected = api.join(root, ...levels)
  let final: string
  try {
    final = real(cur)
  } catch {
    return fail('name-taken')
  }
  if (final !== expected) return fail('name-taken')

  // ④ 拦目录
  if (!d.verdict(final)) return fail('name-taken')

  // ③ 到 ⑤ / ⑥ / ⑦ 之间目录可能被换成软链（修订 1）：每次往里写之前先 lstat 那一级，是真目录才写
  const plainDir = (p: string): boolean => {
    try {
      const st = d.fs.lstatSync(p)
      return st.isDirectory() && !st.isSymbolicLink()
    } catch {
      return false
    }
  }

  // ⑤ 探针：wx（O_EXCL，不跟软链）写一个随机名再删
  if (!plainDir(final)) return fail('name-taken')
  const probe = api.join(final, `.eas-write-probe-${crypto.randomBytes(6).toString('hex')}`)
  try {
    d.fs.writeFileSync(probe, '', { flag: 'wx', mode: 0o600 })
  } catch (e) {
    return fail(reasonOf(e, false))
  }
  try {
    d.fs.unlinkSync(probe)
  } catch {
    /* 删不掉只是多一个空的隐藏文件，不影响用 */
  }

  // ⑥ 家目录是 git 仓库：别让 ~/Eas-Term/projects 出现在它的 git status 里（有 base 时不在家目录里，不写）
  //    中间两级（Eas-Term、projects）先各 lstat 一次：被换成软链就不写（不顺着软链写到别处），⑦ 再兜底
  const tail = starterTail(d.homeDirName)
  const appDir = api.join(root, tail[0])
  const projDir = api.join(appDir, tail[1])
  if (homeBased && d.fs.existsSync(api.join(root, '.git')) && plainDir(appDir) && plainDir(projDir)) {
    try {
      d.fs.writeFileSync(api.join(projDir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
    } catch {
      /* EEXIST（已有的不动，软链也是 EEXIST、不跟）或写不进：不影响起步项目本身 */
    }
  }

  // ⑦ 身份：lstat（不跟软链）取 dev / ino，必须是真目录；再核一次 realpath（中间级被换成软链时 lstat 会跟过去）
  try {
    const st = d.fs.lstatSync(final, { bigint: true })
    if (!st.isDirectory() || st.isSymbolicLink()) return fail('name-taken')
    if (real(final) !== expected) return fail('name-taken')
    return { ok: true, path: final, dev: st.dev.toString(), ino: st.ino.toString(), created }
  } catch (e) {
    const c = codeOf(e)
    return fail(c === 'ENOENT' || c === 'ENOTDIR' ? 'name-taken' : reasonOf(e, false))
  }
}

const sameIdentity = (p: Project, dir: { path: string; dev: string; ino: string }): boolean =>
  p.builtin === 'starter' && p.path === dir.path && p.dev === dir.dev && p.ino === dir.ino

/** 登记（纯函数，不改原列表）。先按原路径精确匹配，找不到再按 realpath 去重（只 realpath 候选条目）：已登记的（含经软链登记的同一目录）沿用那一条——显示名不改、
 *  补上 builtin / dev / ino、路径换成 realpath（旧路径进 pastPaths；fsGuard 要求 builtin 的路径严格等于 realpath）；
 *  身份对不上（目录被重建过、ensureStarterDir 已重新验过）→ 沿用并更新身份。没有就新加一条，显示名 = name（确认那一刻的语言，只写这一次）。
 *  changed = 列表要不要落盘。real 缺省原样（调用方传 fsGuard.realResolve） */
export function registerStarter(
  list: Project[],
  dir: { path: string; dev: string; ino: string },
  name: string,
  spaceId?: string,
  real: (p: string) => string = (p) => p
): { list: Project[]; project: Project; changed: boolean } {
  const realOf = (p: string): string => {
    try {
      return real(p)
    } catch {
      return p
    }
  }
  // 先按原路径精确匹配（修订 1：软链那条排在前面时不许把它改成同路径、和后面那条撞车）；
  // 找不到才按 realpath——而且只对候选做（builtin 条目、或末段同名的条目）：同步 realpath 全表会被掉线的网盘卡住主进程
  let idx = list.findIndex((p) => p.path === dir.path)
  if (idx < 0) {
    const tailName = path.basename(dir.path)
    const candidate = (p: Project): boolean =>
      typeof p.path === 'string' && !!p.path && (p.builtin !== undefined || path.basename(p.path) === tailName || path.win32.basename(p.path) === tailName)
    idx = list.findIndex((p) => candidate(p) && realOf(p.path) === dir.path)
  }
  if (idx >= 0) {
    const old = list[idx]
    if (sameIdentity(old, dir)) return { list, project: old, changed: false }
    const moved = old.path !== dir.path ? withPastPath(old, old.path) : { ...old }
    const project: Project = { ...moved, path: dir.path, builtin: 'starter', dev: dir.dev, ino: dir.ino }
    const next = list.slice()
    next[idx] = project
    return { list: next, project, changed: true }
  }
  const project: Project = {
    id: crypto.randomUUID(),
    name,
    path: dir.path,
    addedAt: Date.now(),
    ...(typeof spaceId === 'string' && spaceId ? { spaceId } : {}),
    builtin: 'starter',
    dev: dir.dev,
    ino: dir.ino
  }
  return { list: [...list, project], project, changed: true }
}
