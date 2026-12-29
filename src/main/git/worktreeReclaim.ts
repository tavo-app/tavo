import fs from 'node:fs'
import path from 'node:path'
import { gitExec, gitExecCode } from './gitExec.ts'
import { parseWorktreeList } from '../../shared/mergePreflight.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import { isOwnBranch, type KeepWhy, type TreeInfo, type TreeVerdict } from '../../shared/worktreeReclaim.ts'
import { mainlineRef } from '../projectBot/botWorkspace.ts'

export const IDLE_MS = 2 * 864e5
/** 大目录（几十万个依赖文件）删起来以分钟计；被掐在半路由 repairTree 补回 */
const REMOVE_TIMEOUT_MS = 10 * 60_000
const READ_TIMEOUT_MS = 60_000

export interface ReclaimRecord {
  root: string
  rel: string
  branch: string
  head: string
  at: number
  /** 树里原来的依赖软链（node_modules → 主目录那份），恢复时照样链回去 */
  links: { rel: string; target: string }[]
  /** removing = 记下了、还没删完（应用可能死在半路） */
  state: 'removing' | 'removed'
}
export type Occupancy = 'free' | 'used' | 'unknown'
export interface JudgeOpts {
  now: number
  idleMs?: number
  /** 有没有会话 / 终端 / 进程在这棵树里 */
  inUse(dir: string): Promise<Occupancy>
  /** 画布上开着这棵树里的文件或网页 */
  isOpen?(dir: string): boolean
  /** 这棵树的对话最后一次动的时间 */
  chatAt?(info: TreeInfo): number
}

// 能重新生成的忽略内容。**宁可少写**：漏一个只是多占地方，多写一个可能删掉用户的东西
const REBUILDABLE = new Set(['node_modules', '.venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'dist', 'out', 'build', '.next', '.nuxt', '.turbo', '.vite', '.parcel-cache', '.cache', '.gradle', 'coverage', '.DS_Store', '.eslintcache'])
export const privateIgnored = (entries: readonly string[]): string[] =>
  entries.filter((e) => !e.split('/').some((s) => REBUILDABLE.has(s)) && !e.endsWith('.tsbuildinfo'))

const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }
const keyOf = (p: string): string => (process.platform === 'win32' ? path.win32.normalize(p).toLowerCase() : p)
const lstat = (p: string): fs.Stats | undefined => { try { return fs.lstatSync(p, { throwIfNoEntry: false }) } catch { return undefined } }

type Listed = { path: string; head: string; branch: string; locked: boolean }
/** 这个项目 .worktrees/ 下直接的一层、有分支的树。游离的不列（没有分支可回） */
async function listTrees(root: string): Promise<Listed[]> {
  const r = await gitExec(root, ['worktree', 'list', '--porcelain'])
  if (!r.ok) return []
  const base = keyOf(path.join(real(root), WORKTREE_DIR))
  const out: Listed[] = []
  for (const block of r.out.replace(/\r/g, '').split(/\n\s*\n/)) {
    const [w] = parseWorktreeList(block)
    if (!w?.branch || keyOf(path.dirname(w.path)) !== base) continue
    out.push({ path: path.normalize(w.path), head: w.head, branch: w.branch, locked: /^locked( |$)/m.test(block) })
  }
  return out
}

const BUSY_MARKS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'index.lock']

/** 目录里的 .git 丢了的话，git 会往上找到主仓库、对着主仓库说「干净」。认准站的就是这棵树 */
export async function isTree(dir: string): Promise<boolean> {
  const top = await gitExec(dir, ['rev-parse', '--show-toplevel'])
  return top.ok && keyOf(real(top.out)) === keyOf(real(dir))
}

/** 文件层面的几条。返回 null = 干净 */
async function contentWhy(dir: string): Promise<{ why: KeepWhy; files?: string[] } | null> {
  if (!(await isTree(dir))) return { why: 'unknown' }
  const st = await gitExecCode(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'], { timeoutMs: READ_TIMEOUT_MS })
  if (st.code !== 0) return { why: 'unknown' }
  const rows = st.stdout.split('\0').filter(Boolean)
  const changed = rows.filter((l) => !l.startsWith('!! ')).map((l) => l.slice(3))
  if (changed.length) return { why: 'dirty', files: changed.slice(0, 5) }
  const flags = await gitExecCode(dir, ['ls-files', '-v', '-z'], { timeoutMs: READ_TIMEOUT_MS })
  if (flags.code !== 0) return { why: 'unknown' }
  const hidden = flags.stdout.split('\0').filter((l) => /^[a-zS] /.test(l)).map((l) => l.slice(2))
  if (hidden.length) return { why: 'dirty', files: hidden.slice(0, 5) }
  const mine = privateIgnored(rows.map((l) => l.slice(3)))
  return mine.length ? { why: 'private', files: mine.slice(0, 5) } : null
}

async function judge(root: string, t: Listed, mainline: string | null, o: JudgeOpts): Promise<TreeVerdict> {
  const info: TreeInfo = { path: t.path, rel: `${WORKTREE_DIR}/${path.basename(t.path)}`, branch: t.branch, head: t.head, own: isOwnBranch(t.branch), lastActiveAt: 0 }
  const keep = (why: KeepWhy, files?: string[]): TreeVerdict => ({ ...info, why, ...(files ? { files } : {}) })
  if (t.locked) return keep('locked')
  if (!mainline) return keep('unknown')
  if (mainline.replace(/^refs\/(heads|remotes\/origin)\//, '') === t.branch) return keep('inUse')
  const gd = await gitExec(t.path, ['rev-parse', '--absolute-git-dir'])
  if (!gd.ok) return keep('unknown')
  for (const f of ['logs/HEAD', 'HEAD']) info.lastActiveAt = Math.max(info.lastActiveAt, lstat(path.join(gd.out, f))?.mtimeMs ?? 0)
  if (!info.lastActiveAt) return keep('unknown')
  info.lastActiveAt = Math.max(info.lastActiveAt, o.chatAt?.(info) ?? 0)
  const merged = await gitExecCode(root, ['merge-base', '--is-ancestor', t.head, mainline])
  if (merged.code !== 0) return keep(merged.code === 1 ? 'unmerged' : 'unknown')
  if (BUSY_MARKS.some((f) => lstat(path.join(gd.out, f)))) return keep('inUse')
  if (o.now - info.lastActiveAt < (o.idleMs ?? IDLE_MS)) return keep('recent') // 便宜的先判：下面几条要扫整棵树
  const c = await contentWhy(t.path)
  if (c) return keep(c.why, c.files)
  if (o.isOpen?.(t.path)) return keep('open')
  const use = await o.inUse(t.path)
  if (use !== 'free') return keep(use === 'used' ? 'inUse' : 'unknown')
  return { ...info, why: null }
}

/** 一棵一棵看，不并行：后台活，别和用户抢磁盘。目录已经没了的不列 */
export async function surveyTrees(root: string, o: JudgeOpts & { stop?(): boolean }): Promise<TreeVerdict[]> {
  const trees = (await listTrees(root)).filter((t) => fs.existsSync(t.path))
  if (!trees.length) return []
  const mainline = await mainlineRef(root), out: TreeVerdict[] = []
  for (const t of trees) {
    if (o.stop?.()) break
    out.push(await judge(root, t, mainline, o))
  }
  return out
}

/** 树里被忽略的软链（依赖） */
async function linksOf(dir: string): Promise<ReclaimRecord['links']> {
  const st = await gitExecCode(dir, ['status', '--porcelain', '-z', '--ignored=matching'], { timeoutMs: READ_TIMEOUT_MS })
  return st.stdout.split('\0').filter((l) => l.startsWith('!! ')).map((l) => l.slice(3)).filter((rel) => lstat(path.join(dir, rel))?.isSymbolicLink())
    .map((rel) => ({ rel, target: fs.readlinkSync(path.join(dir, rel)) }))
}

export type RemoveResult = { ok: true } | { ok: false; why: KeepWhy; error?: string }

/** 动手前整套重判一遍（清单可能是几小时前的）→ 先写记录 → 删。`before` 抛了就不删 */
export async function removeTree(root: string, v: TreeInfo, o: JudgeOpts & { before(rec: ReclaimRecord): void }): Promise<RemoveResult> {
  const t = (await listTrees(root)).find((x) => keyOf(x.path) === keyOf(v.path) && x.branch === v.branch)
  if (!t) return { ok: false, why: 'unknown' }
  const links = await linksOf(t.path).catch(() => null)
  if (!links) return { ok: false, why: 'unknown' }
  const again = await judge(root, t, await mainlineRef(root), o)
  if (again.why) return { ok: false, why: again.why }
  const rec: ReclaimRecord = { root, rel: again.rel, branch: t.branch, head: t.head, at: o.now, links, state: 'removing' }
  try { o.before(rec) } catch (e) { return { ok: false, why: 'unknown', error: String(e) } }
  const r = await gitExec(root, ['worktree', 'remove', t.path], { timeoutMs: REMOVE_TIMEOUT_MS })
  if (r.ok && !lstat(t.path)) return { ok: true }
  // 删了一半（Windows 上文件被占、超时）：把缺的补回来，让它还是一份能用的副本
  await repairTree(rec)
  return { ok: false, why: 'unknown', error: r.out.slice(0, 300) }
}

/** 删到一半的树补完整。**只在缺文件、没有任何别的改动时动手** —— 有别的改动说明有人进去过。true = 现在是完整的 */
export async function repairTree(rec: ReclaimRecord): Promise<boolean> {
  const dir = path.join(rec.root, rec.rel)
  if (!lstat(dir)?.isDirectory()) return false
  if (!lstat(path.join(dir, '.git'))) await gitExec(rec.root, ['worktree', 'repair', dir])
  if (!(await isTree(dir))) return false
  const st = await gitExecCode(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], { timeoutMs: READ_TIMEOUT_MS })
  if (st.code !== 0) return false
  const rows = st.stdout.split('\0').filter(Boolean)
  if (rows.some((l) => !l.startsWith(' D '))) return false
  if (rows.length && !(await gitExec(dir, ['checkout', '--', '.'], { timeoutMs: READ_TIMEOUT_MS * 2 })).ok) return false
  relink(dir, rec.links)
  return true
}

function relink(dir: string, links: ReclaimRecord['links']): void {
  for (const l of links) {
    const at = path.join(dir, l.rel)
    try { if (!lstat(at) && fs.existsSync(path.resolve(path.dirname(at), l.target))) fs.symlinkSync(l.target, at, 'dir') } catch { /* 依赖链不上不挡对话，装一次就有 */ }
  }
}

/** 放回原位置（对话记录按目录存，换个地方就接不上了）。原位置有东西就不动 */
export async function restoreTree(rec: ReclaimRecord): Promise<{ ok: true } | { ok: false; error: string }> {
  const dir = path.join(rec.root, rec.rel)
  if (lstat(dir)) {
    // 上次没删完：能补就补。补不了但仍是一棵完整登记的树（有人改过），也让它照常用
    if (rec.state === 'removing' && (await repairTree(rec) || await isTree(dir))) return { ok: true }
    return { ok: false, error: `${rec.rel} already exists` }
  }
  const has = (await gitExec(rec.root, ['rev-parse', '-q', '--verify', `refs/heads/${rec.branch}`])).ok
  // 登记还在、目录没了（上次死在半路）：git 要 -f 才肯在原处重建。-f 也会放过「分支在别处开着」，所以只在登记的就是这一处时给
  const stale = (await listTrees(rec.root)).some((t) => keyOf(t.path) === keyOf(path.join(real(rec.root), rec.rel)))
  const r = await gitExec(rec.root, ['worktree', 'add', ...(stale ? ['-f'] : []), ...(has ? [dir, rec.branch] : ['-b', rec.branch, dir, rec.head])], { timeoutMs: 120_000 })
  if (!r.ok) return { ok: false, error: r.out.slice(0, 300) }
  relink(dir, rec.links)
  return { ok: true }
}
