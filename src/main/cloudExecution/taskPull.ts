import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { CloudError, type CloudNode } from '../../shared/cloudExecution.ts'
import type { RemoteTask, RemoteTaskPullResult } from '../../shared/cloudTasks.ts'
import { sshGitEnv } from './provisionPush.ts'

/** 远程 AI 子任务的取回与拉回（第二期）。
 *  · 取回：只写 `refs/tavo/<机器 id>/<短名>`，不动 refs/heads、HEAD、暂存区、工作区；取回后核对分支确实长在账本记的基线上。
 *  · 拉回：把 基线→分支末端 的改动作为**未提交改动**落进工作区（`git apply`，不带 --index：不提交、不动暂存区）。
 *    涉及的文件里任何一个本机内容 ≠ 基线（含删了、已有 AI 要新建的、经软链目录的）→ dirty；应用不上 → conflict。拒绝时工作区一个字节不动。
 *  远端地址一律由调用方从机器档案取（别名 + 仓库路径）；测试用 opts.remote 换成本地路径，生产不传。 */

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const MACHINE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/
const SHORT = /^[a-z0-9][a-z0-9-]{0,39}$/
const protocol = (): never => { throw new CloudError('protocol') }

interface Run { code: number; stdout: Buffer; stderr: string }
function git(cwd: string, args: string[], opts: { input?: Buffer; timeoutMs?: number; signal?: AbortSignal; transport?: CloudNode['transport'] } = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new CloudError('cancelled'))
    const child = spawn('/usr/bin/git', ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', ...args], {
      cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...sshGitEnv(opts.transport), GIT_OPTIONAL_LOCKS: '0' },
    })
    const out: Buffer[] = [], err: Buffer[] = []
    const kill = (): void => { child.kill('SIGKILL') }
    const timer = setTimeout(kill, opts.timeoutMs ?? 60_000)
    opts.signal?.addEventListener('abort', kill, { once: true })
    child.stdout.on('data', (c: Buffer) => out.push(c))
    child.stderr.on('data', (c: Buffer) => { if (err.length < 64) err.push(c) })
    const done = (): void => { clearTimeout(timer); opts.signal?.removeEventListener('abort', kill) }
    child.on('error', () => { done(); reject(new CloudError('configuration')) })
    child.on('close', code => {
      done()
      if (opts.signal?.aborted) return reject(new CloudError('cancelled'))
      resolve({ code: code ?? 128, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(opts.input)
  })
}
async function gitOk(cwd: string, args: string[], opts?: Parameters<typeof git>[2]): Promise<Buffer> {
  const r = await git(cwd, args, opts)
  if (r.code !== 0) throw new CloudError('snapshot')
  return r.stdout
}

/** 本机存放取回分支的引用：refs/tavo/<机器 id>/<短名>。名字不合格 = protocol（账本坏了或被改过）。 */
export function taskRef(task: Pick<RemoteTask, 'machineId' | 'branch'>): string {
  const short = task.branch.startsWith('tavo/') ? task.branch.slice('tavo/'.length) : ''
  if (!MACHINE_ID.test(task.machineId) || !SHORT.test(short)) return protocol()
  return `refs/tavo/${task.machineId}/${short}`
}

/** 从那台机器上这个项目的裸仓库取回子任务分支，返回末端提交。 */
export async function fetchTaskBranch(project: string, node: Pick<CloudNode, 'transport'>, task: Pick<RemoteTask, 'machineId' | 'branch' | 'base'>,
  opts: { remote?: string; signal?: AbortSignal } = {}): Promise<string> {
  const ref = taskRef(task)
  if (!COMMIT.test(task.base)) return protocol()
  const remote = opts.remote ?? `${node.transport.alias}:${node.transport.repo}`
  // fsckObjects：远端的东西是 AI 写的，拒收带 .git / .. 之类的坏树。--no-write-fetch-head：除了 refs/tavo/* 什么都不写。
  const fetched = await git(project, ['-c', 'transfer.fsckObjects=true', 'fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules',
    '--', remote, `+refs/heads/${task.branch}:${ref}`], { timeoutMs: 120_000, signal: opts.signal, ...(opts.remote ? {} : { transport: node.transport }) })
  if (fetched.code !== 0) throw new CloudError('transport')
  const tip = (await gitOk(project, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])).toString('utf8').trim()
  // 分支必须长在账本记的基线上，不然 diff / 拉回的「改动」就不是 AI 这次做的
  if (!COMMIT.test(tip) || !await descendsFrom(project, task.base, tip)) {
    await deleteTaskRef(project, task).catch(() => {})
    return protocol()
  }
  return tip
}

/** 删掉本机的取回引用（丢弃时用）。没有就算了。 */
export async function deleteTaskRef(project: string, task: Pick<RemoteTask, 'machineId' | 'branch'>): Promise<void> {
  const ref = taskRef(task)
  const r = await git(project, ['update-ref', '-d', ref])
  if (r.code !== 0 && (await git(project, ['rev-parse', '--verify', '-q', ref])).code === 0) throw new CloudError('snapshot')
}

/** tip 是不是长在 base 上（base 本身也算）。 */
async function descendsFrom(project: string, base: string, tip: string): Promise<boolean> {
  return COMMIT.test(base) && COMMIT.test(tip) && (await git(project, ['merge-base', '--is-ancestor', base, tip])).code === 0
}

/** 本机已取回、且长在这个任务基线上的末端；没取回过或那份 ref 不是这个任务的（丢弃时没删掉 / 短名被重用后的旧 ref）= undefined，调用方要重取。 */
export async function localTaskTip(project: string, task: Pick<RemoteTask, 'machineId' | 'branch' | 'base'>): Promise<string | undefined> {
  const r = await git(project, ['rev-parse', '--verify', '-q', '--end-of-options', `${taskRef(task)}^{commit}`])
  const tip = r.stdout.toString('utf8').trim()
  return r.code === 0 && await descendsFrom(project, task.base, tip) ? tip : undefined
}

/** 基线→末端 涉及的文件（改名拆成删 + 增，两边都列）。 */
export async function changedTaskFiles(project: string, base: string, tip: string): Promise<string[]> {
  if (!COMMIT.test(base) || !COMMIT.test(tip)) return protocol()
  const out = await gitOk(project, ['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', base, tip, '--'])
  return out.toString('utf8').split('\0').filter(Boolean)
}

type Entry = { mode: string; oid: string }
/** 本机工作区里这个路径此刻的 blob（按原始字节算，同基线的算法——基线由快照的原始字节建）。
 *  null = 不存在（含父目录是个文件）；'blocked' = 不能当成普通文件比（目录、软链目录下、特殊文件）。 */
function localEntry(root: string, rel: string, algo: 'sha1' | 'sha256'): Entry | null | 'blocked' {
  const parts = rel.split('/')
  let dir = root
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part)
    let st: fs.Stats
    try { st = fs.lstatSync(dir) } catch { return null }
    if (st.isSymbolicLink()) return 'blocked'
    if (!st.isDirectory()) return null
  }
  const file = path.join(root, rel)
  let st: fs.Stats
  try { st = fs.lstatSync(file) } catch { return null }
  let mode: string, data: Buffer
  if (st.isSymbolicLink()) { mode = '120000'; data = Buffer.from(fs.readlinkSync(file, { encoding: 'buffer' })) }
  else if (st.isFile()) { mode = st.mode & 0o111 ? '100755' : '100644'; data = fs.readFileSync(file) }
  else return 'blocked'
  const oid = createHash(algo).update(`blob ${data.length}\0`).update(data).digest('hex')
  return { mode, oid }
}

/** 基线里这些路径的 mode 与 blob（不在基线里的不出现）。 */
async function baseEntries(project: string, base: string, files: string[]): Promise<Map<string, Entry>> {
  const tree = new Map<string, Entry>()
  const out = await gitOk(project, ['ls-tree', '-r', '-z', '--full-tree', base, '--', ...files])
  for (const line of out.toString('utf8').split('\0')) {
    const m = /^(\d{6}) \w+ ([0-9a-f]+)\t(.+)$/s.exec(line)
    if (m) tree.set(m[3], { mode: m[1], oid: m[2] })
  }
  return tree
}
async function dirtyFiles(project: string, base: string, files: string[]): Promise<string[]> {
  const tree = await baseEntries(project, base, files)
  const algo = base.length === 64 ? 'sha256' : 'sha1'
  return files.filter(f => {
    const want = tree.get(f), have = localEntry(project, f, algo)
    if (have === 'blocked') return true
    if (!want || !have) return !!want !== !!have
    return want.mode !== have.mode || want.oid !== have.oid
  })
}

const patchArgs = (base: string, tip: string): string[] => ['diff', '--binary', '--full-index', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', base, tip, '--']

/** 拉回：见文件头。只在本机项目根（账本里的路径，经调用方核过）里跑。 */
export interface PullOptions {
  /** 只给测试：回滚某个文件时替换「写回」这一步（file 是绝对路径，write 是真正的写回）。 */
  restoreFile?: (file: string, write: () => void) => void
}
export async function pullTask(project: string, task: Pick<RemoteTask, 'base'>, tip: string, opts: PullOptions = {}): Promise<RemoteTaskPullResult> {
  const { base } = task
  // 末端必须长在这个任务的基线上：不然 基线→末端 的「改动」里会带着把别的文件改回旧样子（旧 ref / 短名被重用）
  if (!await descendsFrom(project, base, tip)) return protocol()
  const files = await changedTaskFiles(project, base, tip)
  if (!files.length) return { ok: true, files }
  const dirty = await dirtyFiles(project, base, files)
  if (dirty.length) return { ok: false, reason: 'dirty', files: dirty }
  // apply --check 只核内容，看不出「父目录在本机是个文件」这种写的时候才失败的：先自己拦
  const blocked = files.filter(f => parentIsFile(project, f))
  if (blocked.length) return { ok: false, reason: 'conflict', files: blocked }
  const patch = await gitOk(project, patchArgs(base, tip), { timeoutMs: 120_000 })
  if ((await git(project, ['apply', '--check', '-'], { input: patch })).code !== 0) {
    // 逐个文件再查一次，只列应用不上的；太多就整份列出
    if (files.length > 200) return { ok: false, reason: 'conflict', files }
    const bad: string[] = []
    for (const f of files) {
      const one = await gitOk(project, [...patchArgs(base, tip), f])
      if ((await git(project, ['apply', '--check', '-'], { input: one })).code !== 0) bad.push(f)
    }
    return { ok: false, reason: 'conflict', files: bad.length ? bad : files }
  }
  // 不带 --index：结果是工作区里的未提交改动，不提交、不动暂存区。
  const dirsBefore = new Set(files.flatMap(f => parents(f)).filter(d => fs.existsSync(path.join(project, d))))
  if ((await git(project, ['apply', '-'], { input: patch, timeoutMs: 120_000 })).code !== 0) {
    // 核对过了写的时候还失败（权限、大小写撞名…）：涉及的文件刚才逐个核过 = 基线，照基线写回，工作区回到原样。
    // 写不回去的逐个列出来，换一个原因告诉用户（这时工作区不是原样）
    const unrestored = await restoreBase(project, base, files, dirsBefore, opts.restoreFile)
    return unrestored.length ? { ok: false, reason: 'restore-failed', files: unrestored } : { ok: false, reason: 'conflict', files }
  }
  return { ok: true, files }
}

const parents = (rel: string): string[] => rel.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))
function parentIsFile(root: string, rel: string): boolean {
  for (const d of parents(rel)) {
    try { if (!fs.lstatSync(path.join(root, d)).isDirectory()) return true } catch { return false }
  }
  return false
}
/** 逐个文件照基线写回，一个失败不挡别的；最后逐个核对，返回没回到基线的文件。 */
async function restoreBase(root: string, base: string, files: string[], dirsBefore: Set<string>,
  hook: PullOptions['restoreFile'] = (_file, write) => write()): Promise<string[]> {
  let tree: Map<string, Entry>
  try { tree = await baseEntries(root, base, files) } catch { return files }
  const algo = base.length === 64 ? 'sha256' : 'sha1'
  for (const f of files) {
    const file = path.join(root, f), want = tree.get(f)
    try {
      if (parentIsFile(root, f) || want?.mode === '160000') continue
      const data = want ? await gitOk(root, ['cat-file', 'blob', want.oid]) : undefined
      hook(file, () => {
        fs.rmSync(file, { force: true })
        if (!want || !data) return
        fs.mkdirSync(path.dirname(file), { recursive: true })
        if (want.mode === '120000') fs.symlinkSync(data.toString('utf8'), file)
        else fs.writeFileSync(file, data, { mode: want.mode === '100755' ? 0o755 : 0o644 })
      })
    } catch { /* 下面核对时会算进没写回的 */ }
  }
  // apply 新建的空目录删掉（深的先删）
  const created = [...new Set(files.flatMap(parents))].filter(d => !dirsBefore.has(d)).sort((a, b) => b.length - a.length)
  for (const d of created) { try { fs.rmdirSync(path.join(root, d)) } catch { /* 不空或不存在 */ } }
  return files.filter(f => {
    const want = tree.get(f)
    if (want?.mode === '160000') return false
    let have: Entry | null | 'blocked'
    try { have = localEntry(root, f, algo) } catch { return true }
    if (have === 'blocked') return true
    if (!want || !have) return !!want !== !!have
    return want.mode !== have.mode || want.oid !== have.oid
  })
}
