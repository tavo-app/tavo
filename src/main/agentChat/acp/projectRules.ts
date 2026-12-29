// 会话目录该读哪几份项目规矩文件（ACP 通用化 P2d）。
//
// 有的 agent 关掉「项目自带的配置」时会连项目的 AGENTS.md 一起不读（OpenCode 是同一个开关）。项目配置必须关（它能绕开「动手前先问」），
// 规矩文件又不能丢，所以由启动器找出来、用绝对路径点名给它（声明的 `projectRules`）。
// 找法照 OpenCode 自己的（docs/verification/acp-p2d/opencode/program-text-2.4.3.md）：从会话目录往上走到家目录，每一级取 AGENTS.md，没有才取 CLAUDE.md，
// 近的在前。会话目录不在家目录里（外接盘之类）就只看会话目录自己：往上没有一个说得清的终点，不去读别人的文件。
// 只在起进程那一刻找一次：会话开着时新建的要等下次起。`projectRuleFiles` 是纯函数，哪个文件算数由 `ruleFileCheck` 判。
import fs from 'node:fs'
import path from 'node:path'

import type { AcpAgentDecl } from '../../../shared/acpAgentDecl.ts'
import { projectSecretFile } from '../../attachments/credentials.ts'
import { onlyAutoContent } from '../../rulesSync/entries.ts'
import { secretHolder } from './approvalPolicy.ts'

const NAMES = ['AGENTS.md', 'CLAUDE.md']

/** 这个位置上有没有一份能点名的规矩文件。点了名，内容就直接进给 AI 的话里，没有人会再问一声，所以按**软链真正指到的地方**判：
 *  是个 `.md` 文件、不碰密钥才算（规矩文件常链到几个项目共用的一份，那种照用；克隆来的仓库把 AGENTS.md 链到凭证或别的文件上，不算）。
 *  问的时候出错（软链绕圈、没权限）当成没有：少读一份规矩好过整个对话打不开 */
export function ruleFileCheck(homes: readonly string[], platform: NodeJS.Platform): (p: string) => boolean {
  const secret = secretHolder(homes, platform)
  return (p) => {
    try {
      const real = fs.realpathSync.native(p)
      return /\.md$/i.test(real) && !secret(real) && !projectSecretFile(real, platform) && fs.statSync(real).isFile()
    } catch { return false }
  }
}

/** 规矩进首条（声明 `projectRules: { into: 'first-message' }`，P2f）时最多带多少（UTF-8 字节）：多出来的截掉并写明 */
export const PROJECT_RULES_MAX_BYTES = 32 * 1024

/** 按 UTF-8 字节截，不切开一个字 */
function cutBytes(s: string, max: number): string {
  if (Buffer.byteLength(s, 'utf8') <= max) return s
  let out = ''
  let used = 0
  for (const ch of s) {
    const n = Buffer.byteLength(ch, 'utf8')
    if (used + n > max) break
    out += ch
    used += n
  }
  return out
}

/** 有的 agent 在安全模式下连项目规矩文件一起不读、又收不了系统提示（Qwen），规矩只能并进第一条消息（P2f）。
 *  `files` 是 `projectRuleFiles` 找到的（同样的软链与密钥判据），`read` 读一份（读不了回 null，那份跳过）。
 *  每份带上路径做小标题，近的在前；合起来超过 `max` 字节就截掉后面的、末尾写一句截了。一份都没读到 = undefined */
export function projectRulesText(files: readonly string[], read: (p: string) => string | null, max = PROJECT_RULES_MAX_BYTES): string | undefined {
  const parts: string[] = []
  for (const f of files) {
    let body: string | null
    try { body = read(f) } catch { body = null }
    if (body === null || !body.trim()) continue
    parts.push(`### ${f}\n\n${body.trim()}`)
  }
  if (!parts.length) return undefined
  const head = '下面是这个项目的规矩文件原文（近的在前），照它办：' // i18n-allow: 发给 AI 的首条消息说明
  const full = `${head}\n\n${parts.join('\n\n')}`
  if (Buffer.byteLength(full, 'utf8') <= max) return full
  const note = `\n\n（规矩文件超过 ${Math.round(max / 1024)}KB，后面截掉了；需要时自己去读上面列出的文件）` // i18n-allow: 发给 AI 的首条消息说明
  return cutBytes(full, max - Buffer.byteLength(note, 'utf8')) + note
}

/** 读一份规矩文件给 `projectRulesText`：按软链真正指到的地方读，最多读 `max` + 1 字节（大文件不整份读进内存；多读的那一点让截断能被看出来） */
export function readRuleFile(p: string, max = PROJECT_RULES_MAX_BYTES): string | null {
  let fd: number | undefined
  try {
    fd = fs.openSync(fs.realpathSync.native(p), 'r')
    const buf = Buffer.alloc(max + 1)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch {
    return null
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 关不上不影响读到的 */ }
  }
}

/** 这份规矩文件里只有插件 / TAVO 自动写的内容（2026-12-22）。读不了当成「不是」：照旧用它 */
export function autoOnlyRuleFile(p: string): boolean {
  const text = readRuleFile(p, 512 * 1024)
  return text !== null && onlyAutoContent(text)
}

/** 同级有 CLAUDE.md 时，只有自动内容的 AGENTS.md 不算数（`autoOnly`）：不然记忆插件写进去的一段会把用户真正的规矩挡住 */
export function projectRuleFiles(cwd: string, home: string, isFile: (p: string) => boolean, autoOnly: (p: string) => boolean = () => false): string[] {
  const rel = path.relative(home, cwd)
  const inHome = rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  const out: string[] = []
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const have = NAMES.map((n) => path.join(dir, n)).filter(isFile)
    const found = have.length > 1 && autoOnly(have[0]) ? have[1] : have[0]
    if (found) out.push(found)
    if (!inHome || path.relative(home, dir) === '' || path.dirname(dir) === dir) return out
  }
}

/** 自己会读 AGENTS.md / CLAUDE.md 的 agent（TAVO harness）漏掉的那几份：同级的 AGENTS.md 只有自动内容，它照样只读 AGENTS.md。由启动器补给它 */
export function shadowedRuleFiles(cwd: string, home: string, isFile: (p: string) => boolean, autoOnly: (p: string) => boolean): string[] {
  const plain = new Set(projectRuleFiles(cwd, home, isFile))
  return projectRuleFiles(cwd, home, isFile, autoOnly).filter((p) => !plain.has(p))
}

/** 它自己会读进给模型的话里的文件（声明的 `autoReadFiles`，本计划裁定 12b）：起进程前逐级查，有一份不算数就回它的路径，都没事回 null。
 *  逐级：会话目录往上到家目录（和 `projectRuleFiles` 同一个终点）；会话目录不在家目录里就一直到根——它自己往上找到仓库根，宁可多看。
 *  不算数 = 软链真正指到的地方不在软链所在的那一级目录里（克隆来的仓库把 AGENTS.md 链到 ~/.aws/credentials 之类），
 *  或者 `ok`（`ruleFileCheck`：真文件、`.md`、不碰密钥）说不行。只看 lstat / realpath / stat，**不读内容**。不存在的跳过。
 *  每起一次进程查一次（新开、接着上次、MCP 变了重开都算）；会话进行中才新加的软链要到下次起进程才查到 */
export function autoReadBlocked(cwd: string, home: string, names: readonly string[], ok: (p: string) => boolean): string | null {
  const rel = path.relative(home, cwd)
  const inHome = rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    for (const name of names) {
      const p = path.join(dir, name)
      let link: fs.Stats | undefined
      try { link = fs.lstatSync(p, { throwIfNoEntry: false }) } catch { return p }
      if (!link) continue
      // 文件本身是软链、或路上的一段（`.kimi-code`）是软链，都按真正落到的地方比
      let real: string
      let base: string
      try { real = fs.realpathSync.native(p); base = fs.realpathSync.native(dir) } catch { return p }
      const inside = path.relative(base, real)
      if (inside === '' || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return p
      if (!ok(p)) return p
    }
    if ((inHome && path.relative(home, dir) === '') || path.dirname(dir) === dir) return null
  }
}

/** 一份「它会擅自加载」的项目文件挡住了启动；message 就是说给人听的那句（登录终端那边 `spawnLoginPty` 原样显示） */
export class ProjectPathRefusedError extends Error {
  constructor(message: string) { super(message); this.name = 'ProjectPathRefusedError' }
}

/** 往上找 `.git`（文件或目录都算，不调 git 命令）；找到回那一级目录，一路到根都没有回 null */
export function findGitRoot(dir: string): string | null {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { if (fs.lstatSync(path.join(d, '.git'), { throwIfNoEntry: false })) return d } catch { return d }
    if (path.dirname(d) === d) return null
  }
}

const REFUSE_JSON_MAX = 256 * 1024

/** `{ path, jsonKey }` 一项：文件在、而且（不是普通文件 / 超 256KB / 读不了 / 解析不了 / 带这个点号键）就算命中。软链不跟随（直接算命中）；只解析、不记内容 */
function jsonKeyHit(file: string, key: string): boolean {
  let st: fs.Stats | undefined
  try { st = fs.lstatSync(file, { throwIfNoEntry: false }) } catch (err) { return !notThere(err) }
  if (!st) return false
  if (!st.isFile() || st.size > REFUSE_JSON_MAX) return true
  let fd: number | undefined
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    const buf = Buffer.alloc(REFUSE_JSON_MAX + 1)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    if (n > REFUSE_JSON_MAX) return true
    let cur: unknown = JSON.parse(buf.subarray(0, n).toString('utf8'))
    for (const seg of key.split('.')) {
      if (typeof cur !== 'object' || cur === null || Array.isArray(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) return false
      cur = (cur as Record<string, unknown>)[seg]
    }
    return true
  } catch { return true } finally {
    if (fd !== undefined) try { fs.closeSync(fd) } catch { /* 关不上不影响判断 */ }
  }
}

const notThere = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT' || (e as NodeJS.ErrnoException)?.code === 'ENOTDIR'

/** 项目里有没有它会擅自加载的东西（声明的 `refuseProjectPaths`，P2g）：回第一个命中的绝对路径，没有回 null。
 *  查哪几级：会话目录往上到 git 根（含）；不在 git 仓库、或 git 根不在会话目录往上的路上，只查会话目录；**家目录本身一律跳过**。
 *  会话目录是软链时，agent 进程拿到的是真实路径、会沿真实路径找仓库根，所以字面路径与真实路径各走一遍（真实路径解析不了 = 查不了，命中）。
 *  字符串项用 lstat（文件 / 目录 / 软链 / 断了的软链都算存在）；「不存在」与「中间一级是普通文件（ENOTDIR）」算没有，别的错一律算命中。纯只读 */
export function refusedProjectPath(cwd: string, home: string, entries: AcpAgentDecl['refuseProjectPaths'], gitRoot: (dir: string) => string | null): string | null {
  if (!entries?.length) return null
  const literal = path.resolve(cwd)
  let real: string
  try { real = fs.realpathSync.native(literal) } catch { return literal }
  let homeReal = path.resolve(home)
  try { homeReal = fs.realpathSync.native(homeReal) } catch { /* 家目录解析不了就只比字面的 */ }
  const homes = new Set([path.resolve(home), homeReal])
  for (const start of new Set([literal, real])) {
    const hit = walkRefused(start, homes, entries, gitRoot)
    if (hit !== null) return hit
  }
  return null
}

function walkRefused(start: string, homes: ReadonlySet<string>, entries: NonNullable<AcpAgentDecl['refuseProjectPaths']>, gitRoot: (dir: string) => string | null): string | null {
  const root = gitRoot(start)
  const rootAbs = root === null ? null : path.resolve(root)
  const rel = rootAbs === null ? null : path.relative(rootAbs, start)
  const lastDir = rootAbs !== null && rel !== null && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rootAbs : start
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (!homes.has(dir)) {
      for (const e of entries) {
        if (typeof e === 'string') {
          const p = path.join(dir, e)
          try { if (fs.lstatSync(p, { throwIfNoEntry: false })) return p } catch (err) { if (!notThere(err)) return p }
        } else {
          const p = path.join(dir, e.path)
          if (jsonKeyHit(p, e.jsonKey)) return p
        }
      }
    }
    if (dir === lastDir || path.dirname(dir) === dir) return null
  }
}
