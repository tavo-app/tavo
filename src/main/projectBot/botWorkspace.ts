// Bot 对话的落点（方案 docs/reports/2026-12-14-Bot工作树隔离与合并记忆-方案.html，P1，他在卡上选的「全按推荐」）。
//
// 新对话发第一句前，从主线拉一棵这段对话自己的工作树，协调者整段对话都在树里干活，项目主目录一个字不动。
// 落点只定一次、记在 Bot 分区里（workspace-<对话>.json），之后不变：协调者会话的指纹带 cwd，cwd 一换会话就断。
//   · tree       自己的树 `.worktrees/bot-<Bot8位>-<对话8位>`，分支 `eas-bot/<Bot8位>/<对话8位>`
//   · shared     这个改动之前就开始的对话：照旧在项目主目录（中途换树会断掉会话）
//   · unisolated 项目不是 git 仓库（或一次提交都没有）：只能在主目录改，界面常驻提示「没有隔离」
//
// 主线 = origin/HEAD 指的分支，退回 main / master（同 merge_preflight）；本地分支落后于 origin 同名分支时用 origin 那份。
// 不 fetch：运行时不加出站。主目录里没提交的改动不会进树（树从主线提交拉，不从工作区拉）。
// 合并回主线、删树是 P2 的事，这里不碰。
//
// electron-free，node --test 直接跑。
import fs from 'node:fs'
import path from 'node:path'
import { gitExec } from '../git/gitExec.ts'
import { workingCopyReady } from '../git/workingCopyGate.ts'
import { parseWorktreeList, pickDefaultBranch } from '../../shared/mergePreflight.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import type { BotMergeMemory, BotWorkspaceView } from '../../shared/botToolConversation.ts'
import { optional, publishNew, readOwned, replaceOwned } from './ownedFiles.ts'

export type BotWorkspace =
  | { kind: 'tree'; rel: string; branch: string; base: string; sub: string }
  | { kind: 'shared' }
  | { kind: 'unisolated' }
  /** 改动已合回主线、树和分支都删了（botMerge.ts）：这段对话到此为止，接着做开新对话 */
  | { kind: 'merged'; branch: string; merged: string; mainline: string; cleaned: boolean; memory?: BotMergeMemory }

/** 记忆还写着「在整理」却超过这么久：多半是整理途中应用退出了，按没整理成算 */
export const MERGE_MEMORY_STALE_MS = 10 * 60_000

/** 软链进树里的依赖目录：树是新检出的，没有这些就跑不了测试和构建。只链主目录里真有、树里没有的 */
export const LINKED_DEPS = ['node_modules', '.venv'] as const

const short = (id: string): string => id.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8)

export function botTreeNames(botId: string, conversationId: string): { rel: string; branch: string } | null {
  const b = short(botId), c = short(conversationId)
  if (b.length < 4 || c.length < 4) return null
  return { rel: `${WORKTREE_DIR}/bot-${b}-${c}`, branch: `eas-bot/${b}/${c}` }
}

const nameOf = (conversationId: string): string => `workspace-${short(conversationId)}.json`

export function readWorkspace(dir: string, conversationId: string): BotWorkspace | null {
  const buf = optional(() => readOwned(dir, nameOf(conversationId), 4096))
  if (!buf) return null
  const raw = buf.toString('utf8')
  try {
    const r = JSON.parse(raw)
    if (r?.v !== 1) return null
    if (r.kind === 'shared' || r.kind === 'unisolated') return { kind: r.kind }
    if (r.kind === 'merged' && typeof r.branch === 'string' && /^[0-9a-f]{40}$/.test(r.merged) && typeof r.mainline === 'string')
      return { kind: 'merged', branch: r.branch, merged: r.merged, mainline: r.mainline, cleaned: r.cleaned === true, ...memoryOf(r.memory) }
    if (r.kind === 'tree' && typeof r.rel === 'string' && r.rel.startsWith(`${WORKTREE_DIR}/bot-`) && !r.rel.includes('..') &&
      typeof r.branch === 'string' && r.branch.startsWith('eas-bot/') && typeof r.base === 'string' &&
      typeof r.sub === 'string' && !r.sub.split(/[\\/]/).includes('..') && !path.isAbsolute(r.sub))
      return { kind: 'tree', rel: r.rel, branch: r.branch, base: r.base, sub: r.sub }
  } catch { /* 坏文件当没有：下面重新定 */ }
  return null
}

const count = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1000 ? (v as number) : 0)
function memoryOf(m: unknown): { memory?: BotMergeMemory } {
  const r = m as Record<string, unknown> | null
  if (!r || typeof r !== 'object') return {}
  if (r.state === 'running' && typeof r.at === 'number') return { memory: { state: 'running', at: r.at } }
  if (r.state === 'done') {
    // 能写成测试、还没写的规矩（mergeMemory.ts）：只留字符串、截短、最多 3 条
    const tests = Array.isArray(r.tests) ? r.tests.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 3).map((x) => x.slice(0, 120)) : []
    return { memory: { state: 'done', saved: count(r.saved), pending: count(r.pending), skipped: count(r.skipped), ...(tests.length ? { tests } : {}) } }
  }
  if (r.state === 'failed') return { memory: { state: 'failed', code: typeof r.code === 'string' ? r.code.slice(0, 40) : 'other' } }
  if (r.state === 'off') return { memory: { state: 'off' } }
  return {}
}

function writeWorkspace(dir: string, conversationId: string, w: BotWorkspace): void {
  const name = nameOf(conversationId), raw = JSON.stringify({ v: 1, ...w })
  if (optional(() => readOwned(dir, name, 4096))) replaceOwned(dir, name, raw)
  else publishNew(dir, name, raw)
}

/** 协调者的 cwd。不 realpath、不查存在：context() 每秒都要算，树被手动删了也得给出同一个值（指纹不能跳） */
export function workspaceCwd(root: string, w: BotWorkspace | null): string {
  return w?.kind === 'tree' ? path.join(root, w.rel, w.sub) : root
}

export function workspaceView(w: BotWorkspace | null, now = Date.now()): BotWorkspaceView | undefined {
  if (w?.kind === 'tree') return { kind: 'tree', branch: w.branch }
  if (w?.kind === 'unisolated') return { kind: 'unisolated' }
  if (w?.kind === 'merged') {
    const memory = w.memory?.state === 'running' && now - w.memory.at > MERGE_MEMORY_STALE_MS ? { state: 'failed' as const, code: 'timeout' } : w.memory
    return { kind: 'merged', branch: w.branch, merged: w.merged.slice(0, 9), mainline: w.mainline, cleaned: w.cleaned, ...(memory ? { memory } : {}) }
  }
  return undefined
}

/** 合回主线之后记下：之后 context() 的 cwd 回到主目录、place 拒发 */
export function markMerged(dir: string, conversationId: string, w: Extract<BotWorkspace, { kind: 'merged' }>): void {
  writeWorkspace(dir, conversationId, w)
}

const refOk = async (cwd: string, ref: string) => (await gitExec(cwd, ['rev-parse', '-q', '--verify', `${ref}^{commit}`])).ok

/** 主线的提交引用。本地落后于 origin 同名分支（只 fetch 没合）时用 origin 那份 */
export async function mainlineRef(top: string): Promise<string | null> {
  const sym = await gitExec(top, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  const [hasMain, hasMaster] = await Promise.all([refOk(top, 'refs/heads/main'), refOk(top, 'refs/heads/master')])
  let name = pickDefaultBranch(sym.ok ? sym.out : null, hasMain, hasMaster)
  const local = name ? `refs/heads/${name}` : null, remote = name ? `refs/remotes/origin/${name}` : null
  const hasLocal = !!local && await refOk(top, local), hasRemote = !!remote && await refOk(top, remote)
  if (hasLocal && hasRemote) {
    const behind = (await gitExec(top, ['merge-base', '--is-ancestor', local!, remote!])).ok
    return behind ? remote : local
  }
  if (hasLocal) return local
  if (hasRemote) return remote
  name = pickDefaultBranch(null, hasMain, hasMaster)
  return name ? `refs/heads/${name}` : null
}

/** 依赖目录软链进树；链出来的是符号链接，`node_modules/` 这种带斜杠的忽略规则认不出它，补进仓库共用的 info/exclude */
async function linkDeps(top: string, treeTop: string, sub: string): Promise<void> {
  const excludes: string[] = []
  for (const at of new Set(['', sub])) {
    for (const name of LINKED_DEPS) {
      const src = path.join(top, at, name), dst = path.join(treeTop, at, name)
      try {
        if (!fs.statSync(src).isDirectory() || fs.lstatSync(dst, { throwIfNoEntry: false })) continue
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        fs.symlinkSync(src, dst, 'dir')
      } catch { continue }
      const rel = path.posix.join(at.split(path.sep).join('/'), name)
      if (!(await gitExec(treeTop, ['check-ignore', '-q', rel])).ok) excludes.push('/' + rel)
    }
  }
  if (!excludes.length) return
  const common = await gitExec(treeTop, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common.ok) return
  const file = path.join(common.out, 'info', 'exclude')
  let have = ''
  try { have = fs.readFileSync(file, 'utf8') } catch { /* 没有就新建 */ }
  const lines = new Set(have.split(/\r?\n/))
  const add = excludes.filter((l) => !lines.has(l))
  if (!add.length) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, (have && !have.endsWith('\n') ? '\n' : '') + `# TAVO: Bot 工作树里软链的依赖目录\n${add.join('\n')}\n`)
}

/** 已存在的目录取系统认的真实写法（Windows 会展开 8.3 短名、统一大小写）；不存在就原样 */
const realDir = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }

/** `git worktree list --porcelain` 里有没有这棵树。Windows 上 git 输出正斜杠、我们手里是反斜杠，盘符大小写也可能不同 */
export function treeListed(porcelain: string, abs: string, platform: NodeJS.Platform = process.platform): boolean {
  const key = (p: string): string => (platform === 'win32' ? path.win32.normalize(p).toLowerCase() : p)
  return parseWorktreeList(porcelain).some((w) => key(w.path) === key(abs))
}

export type PlaceResult = { ok: true; workspace: BotWorkspace } | { ok: false; error: string }

/**
 * 定这段对话的落点；已经定过就原样返回（树被手动删了就按记下的分支重建）。
 * `legacy` = 这段对话在本改动之前已经跑过（有对话记录或原生会话存档）：不换树。
 */
export async function placeConversation(o: {
  root: string; dir: string; botId: string; conversationId: string; legacy: boolean
}): Promise<PlaceResult> {
  const known = readWorkspace(o.dir, o.conversationId)
  if (known?.kind === 'merged') return { ok: false, error: 'merged' }
  if (known?.kind === 'shared' || known?.kind === 'unisolated') return { ok: true, workspace: known }
  if (!known && o.legacy) { const w: BotWorkspace = { kind: 'shared' }; writeWorkspace(o.dir, o.conversationId, w); return { ok: true, workspace: w } }
  const topR = await gitExec(o.root, ['rev-parse', '--show-toplevel'])
  if (!topR.ok) {
    if (known) return { ok: false, error: 'not-git' }
    const w: BotWorkspace = { kind: 'unisolated' }; writeWorkspace(o.dir, o.conversationId, w); return { ok: true, workspace: w }
  }
  // 两边都取系统认的真实写法再比：项目路径可能是符号链接或 Windows 8.3 短名，git 给的是展开后的
  const top = realDir(topR.out)
  const sub = path.relative(top, realDir(o.root))
  if (sub.startsWith('..') || path.isAbsolute(sub)) return { ok: false, error: 'outside-repo' }
  const names = known?.kind === 'tree' ? { rel: known.rel, branch: known.branch } : botTreeNames(o.botId, o.conversationId)
  if (!names) return { ok: false, error: 'bad-id' }
  const abs = path.join(o.root, names.rel)
  await workingCopyReady(abs) // 正好撞上自动清理在收它：等它收完、放回来
  const listed = await gitExec(top, ['worktree', 'list', '--porcelain'])
  const registered = listed.ok && treeListed(listed.out, realDir(abs))
  let base = known?.kind === 'tree' ? known.base : ''
  if (!registered) {
    if (fs.existsSync(abs)) return { ok: false, error: `${names.rel} exists` }
    const hasBranch = await refOk(top, `refs/heads/${names.branch}`)
    let r
    if (hasBranch) r = await gitExec(top, ['worktree', 'add', abs, names.branch], { timeoutMs: 60_000 })
    else {
      const ref = await mainlineRef(top)
      // 仓库一次提交都没有：没有主线可拉，同非 git 一样只能在主目录改（下一段对话再看）
      if (!ref) {
        if (known) return { ok: false, error: 'no-mainline' }
        const w: BotWorkspace = { kind: 'unisolated' }; writeWorkspace(o.dir, o.conversationId, w); return { ok: true, workspace: w }
      }
      const sha = await gitExec(top, ['rev-parse', `${ref}^{commit}`])
      if (!sha.ok) return { ok: false, error: 'no-mainline' }
      base = sha.out
      r = await gitExec(top, ['worktree', 'add', '-b', names.branch, abs, base], { timeoutMs: 60_000 })
    }
    if (!r.ok) return { ok: false, error: r.out.slice(0, 200) }
  }
  await linkDeps(top, abs, sub).catch(() => undefined)
  const w: BotWorkspace = { kind: 'tree', rel: names.rel, branch: names.branch, base, sub }
  // 树被删过、按主线重拉了：记下新的起点
  if (!known || known.kind !== 'tree' || known.base !== base) writeWorkspace(o.dir, o.conversationId, w)
  return { ok: true, workspace: w }
}
