// 终端命令的「事后对比」：Claude 的 Bash、Codex 的 command_execution、omp 的 bash 里用 sed / python /
// 重定向改文件，三家都会这么干，而它们是 terminal 卡片，没有结构化的前后文本，界面画不出红绿 diff。
// 这里在命令前后各取一次 git 工作区快照，对比出「这条命令改了哪些文件」。
//
// 做法（别改成「每条命令前拍全仓库快照」—— 大仓库扛不住）：
//   · 基线 = 上一次快照时**已经有改动的文件**（git status 列出的）的内容；干净文件不存内容，要用时取 HEAD。
//   · 基线在这些时刻刷新：一轮开始、任何可能写文件的工具结束（Edit / 终端 / 其它）。所以命令开始那一刻的
//     基线总是「它之前最后一次动静之后」的状态，不用在命令开始时抢着拍（那样会和快命令赛跑）。
//   · 终端命令结束：再取一次状态，候选文件 = 基线脏文件 ∪ 现在脏文件；前 = 基线里的内容（没有就 HEAD），
//     后 = 磁盘现状；不同才算这条命令改的。命令开始前就脏、命令没碰的文件前后相同，自然被排除。
//
// 诚实的边界（都是「不出 diff」，**不会出错的 diff**）：
//   · 不在 git 仓库里 / 被 .gitignore 忽略的文件：看不到。
//   · 同一时刻有多个工具在跑（并行调用）：归属说不清，这一批都不出，等全部结束后重置基线。
//   · 二进制、单文件超 256KB、脏文件超 200 个、一次 git status 超过 2 秒：跳过（超时会关掉本会话的这个功能）。
//   · 命令执行期间用户自己在编辑器里改了同一批文件：会算进这条命令（概率极低，没法区分）。
//   · **同一个仓库里别的对话在这段时间写过文件**（2026-12-15，资产归属 C 方案第一步）：基线只在本对话自己动手时刷新，
//     从上次刷新到这条命令结束之间，别的对话改的文件都会混进来。所以同仓库的对话共用一张「写入动静」表（writers），
//     这段时间里别的对话有写类工具在跑或刚跑完，这条命令就不出 diff，只刷新基线。宁缺毋滥：代码页宁可少一条，也不能把别人的改动算到这里。

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { changeFromTexts, type FileChange } from '../../shared/fileDiff.ts'
import type { ExecKind } from '../../shared/agentChat.ts'
import { GIT_SAFE } from '../git/gitSafe.ts'
import { findGitEntry } from '../git/gitSafe.ts'

const MAX_FILE_BYTES = 256 * 1024
const MAX_DIRTY = 200
const MAX_SHOWN_FILES = 20
const GIT_TIMEOUT_MS = 4000
/** 一次 git status 超过这个就当这个仓库对我们太大：本会话不再做事后对比 */
const SLOW_STATUS_MS = 2000

const SKIP = Symbol('skip')
type Content = string | null | typeof SKIP // null = 那一侧不存在
type Snapshot = Map<string, Content>

function git(args: string[], cwd: string, maxBuffer = MAX_FILE_BYTES * 4): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', [...GIT_SAFE, ...args], { cwd, timeout: GIT_TIMEOUT_MS, maxBuffer, encoding: 'utf8', windowsHide: true }, (err, stdout) => resolve(err ? null : stdout))
  })
}

const asText = (buf: Buffer): Content => (buf.length > MAX_FILE_BYTES || buf.includes(0) ? SKIP : buf.toString('utf8'))

async function readDisk(abs: string): Promise<Content> {
  try {
    const st = await fs.promises.lstat(abs)
    if (st.isSymbolicLink()) return SKIP // 软链不跟：它可能指到仓库外的凭证文件，读出来会进界面和对话记录
    if (!st.isFile()) return SKIP // 目录（子模块等）
    if (st.size > MAX_FILE_BYTES) return SKIP
    return asText(await fs.promises.readFile(abs))
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : SKIP
  }
}

/** `git status --porcelain=v1 -z --no-renames -uall` → 脏文件的相对路径（相对仓库根）。重命名按「删 + 增」算，不用配对。 */
export function parseStatusZ(out: string): string[] {
  const paths: string[] = []
  for (const rec of out.split('\0')) if (rec.length > 3) paths.push(rec.slice(3))
  return paths
}

/** 同一仓库里各对话的写入动静。root = 仓库顶层（不同工作树的顶层不同，互不干扰）；busy = 正在跑的写类工具数；last = 最近一次写类工具开始或结束的时刻 */
export interface WriteActivity { root: string | null; busy: number; last: number }
const writers = new Set<WriteActivity>()

/** since 之后，同仓库里有没有别的对话在写（纯函数，测试直接喂表） */
export function othersWrote(all: Iterable<WriteActivity>, me: WriteActivity, since: number): boolean {
  if (!me.root) return false
  for (const w of all) if (w !== me && w.root === me.root && (w.busy > 0 || w.last >= since)) return true
  return false
}

const writes = (kind: ExecKind | undefined): boolean => kind !== 'read' && kind !== 'search'

export interface ShellDiffTracker {
  turnStart(): void
  execStart(id: string, kind: ExecKind | undefined): void
  /** 终端命令结束且能归属时，返回给界面用的 detail（`{fileChanges:[...]}` JSON）；否则 undefined */
  execDone(id: string): Promise<string | undefined>
  dispose(): void
}

export function createShellDiffTracker(cwd: string, now: () => number = Date.now): ShellDiffTracker {
  let root: string | null | undefined // undefined = 还没问过；null = 不是 git 仓库
  const me: WriteActivity = { root: null, busy: 0, last: 0 }
  writers.add(me)
  /** 当前基线是什么时候开始拍的：比这更早的别人动静已经在基线里了 */
  let baselineAt = 0
  let disabled = false
  let disposed = false
  let baseline: Snapshot | 'overflow' | null = null
  const inflight = new Set<string>()
  const kinds = new Map<string, ExecKind | undefined>()
  let contaminated = false
  let chain: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn)
    chain = next.catch(() => undefined)
    return next
  }

  async function repoRoot(): Promise<string | null> {
    if (root !== undefined) return root
    // 上面没有 .git（或读不出来）= 不是仓库：连 git 都不起，本会话也不再试
    if (!(await findGitEntry(cwd))) { root = null; disabled = true; return null }
    const out = await git(['rev-parse', '--show-toplevel'], cwd)
    root = out ? path.resolve(out.trim()) : null
    if (!root) disabled = true
    else { try { me.root = fs.realpathSync(root) } catch { me.root = root } }
    return root
  }

  /** 当前脏文件 → 内容。超限返回 'overflow'；不可用返回 null。 */
  async function capture(): Promise<Snapshot | 'overflow' | null> {
    if (disabled || disposed) return null
    const r = await repoRoot()
    if (!r) return null
    const t0 = Date.now()
    const out = await git(['status', '--porcelain=v1', '-z', '--no-renames', '-uall'], r)
    if (out === null || Date.now() - t0 > SLOW_STATUS_MS) { disabled = true; return null }
    const paths = parseStatusZ(out)
    if (paths.length > MAX_DIRTY) return 'overflow'
    const snap: Snapshot = new Map()
    for (const p of paths) snap.set(p, await readDisk(path.join(r, p)))
    return snap
  }

  /** 界面与记录里的路径一律相对**对话目录**，和编辑工具同一个起点（2026-12-10；原来相对仓库根，项目是仓库子目录时代码变更页会指错文件） */
  let here: string | undefined
  const shown = (r: string, rel: string): string => {
    if (here === undefined) { try { here = fs.realpathSync(cwd) } catch { here = r } }
    return path.relative(here, path.join(r, rel)).split(path.sep).join('/')
  }

  async function headText(r: string, rel: string): Promise<Content> {
    const out = await git(['show', `HEAD:${rel}`], r)
    if (out === null) {
      // show 失败有两种：HEAD 里确实没有（新文件 / 还没有提交），或者读不出来（超过缓冲 / 超时）——后者不能当新文件，否则会把大文件显示成整份新增
      const exists = await git(['cat-file', '-e', `HEAD:${rel}`], r)
      return exists === null ? null : SKIP
    }
    return asText(Buffer.from(out, 'utf8'))
  }

  async function diffNow(): Promise<{ detail?: string; after: Snapshot | 'overflow' | null }> {
    const before = baseline
    const after = await capture()
    if (!after || after === 'overflow' || !before || before === 'overflow' || !root) return { after }
    const r = root
    const rels = [...new Set([...before.keys(), ...after.keys()])].sort()
    const changes: FileChange[] = []
    for (const rel of rels) {
      const b = before.has(rel) ? before.get(rel)! : await headText(r, rel)
      const a = after.has(rel) ? after.get(rel)! : await readDisk(path.join(r, rel))
      if (b === SKIP || a === SKIP || b === a) continue
      changes.push(changeFromTexts(shown(r, rel), b, a))
      if (changes.length >= MAX_SHOWN_FILES) break
    }
    return { after, detail: changes.length ? JSON.stringify({ fileChanges: changes }) : undefined }
  }

  const refresh = (): Promise<void> => enqueue(async () => { baselineAt = now(); baseline = await capture() })

  return {
    // 上一轮被打断时没收到 execDone 的写类工具也一并清掉，免得 busy 卡住、把同仓库别的对话的 diff 永远挡住
    turnStart() { inflight.clear(); kinds.clear(); me.busy = 0; contaminated = false; void refresh() },
    execStart(id, kind) {
      if (inflight.size > 0) contaminated = true
      inflight.add(id)
      kinds.set(id, kind)
      if (writes(kind)) { me.busy++; me.last = now() }
    },
    async execDone(id) {
      const kind = kinds.get(id)
      if (kinds.has(id) && writes(kind)) { me.busy = Math.max(0, me.busy - 1); me.last = now() }
      kinds.delete(id)
      inflight.delete(id)
      if (disposed || disabled) return undefined
      if (inflight.size > 0) return undefined // 还有别的在跑：等全部结束
      const lost = contaminated
      contaminated = false
      if (kind === 'read' || kind === 'search') return undefined // 不写文件，基线不用动
      if (kind !== 'terminal' || lost) { await refresh(); return undefined }
      return enqueue(async () => {
        // 基线拍下之后，同仓库别的对话写过：这段时间的变化说不清是谁的，不出 diff，只刷新基线
        if (othersWrote(writers, me, baselineAt)) { baselineAt = now(); baseline = await capture(); return undefined }
        const { detail, after } = await diffNow()
        baselineAt = now()
        baseline = after
        return detail
      })
    },
    dispose() { disposed = true; baseline = null; writers.delete(me) }
  }
}
