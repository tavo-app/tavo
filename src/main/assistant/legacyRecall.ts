// 老版本留在项目里的召回库 `<项目>/.eas/assistant-memory.sqlite`（含提问摘要）怎么处理。现在的库在 `<userData>/assistant-recall/`（recallPath.ts）。
//
// 铁律：**没迁移过去的绝不删；进了用户项目 git 的一个字节不动，只提醒；有任何疑问 → skipped（原样留着）。**
// 规则按序（全程 fs.promises，任何一步抛错 → skipped）：
//   .eas 必须是真目录（软链 → skipped）→ 库不存在 → none
//   → 不是普通文件 / 硬链接数 > 1 / 头 16 字节不是 `SQLite format 3\0`（-wal / -shm 也得是普通文件、硬链接数 1）→ skipped
//   → 三件里任一件 tracked=yes → tracked（不动）；unknown → skipped
//   → dest 为 null（没用过助理）→ 删三件，removed
//   → dest（及其 -wal / -shm）都不存在 → 三件一起挪过去（先全部放到位再删源；跨盘则复制后删），moved
//   → dest 已存在 → 旧的改名为 `<dest 去掉 .sqlite>.legacy-<毫秒>.sqlite` 并排留着，kept-beside，绝不删
//     · 和已经并排留着的某一份三件逐字节相同 → 不再多留，项目里那份删掉（同样内容另有一份），duplicate
//     · 并排已经留了 LEGACY_BESIDE_MAX 份 → 不再多留，项目里那份原样不动（不删不挪），skipped
//     （2026-11-30 数据兼容「下一版 4」：每退回 0.4.149 一次，旧版就在项目里重新写一个旧库，升回来又并排多一份，越攒越多。
//      上限只挡「再多留」，**已经留着的一份都不删**——每一份都可能是用户唯一的那段记录）
// 零 electron，可单测；生产接线在 service.ts（ragMemoryFor 开库前 + 窗口起来 15 秒后的后台那趟）。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { GIT_SAFE, findGitEntry } from '../git/gitSafe.ts'
import { resolveGit } from './gitRepo.ts'

export const LEGACY_DB = '.eas/assistant-memory.sqlite'
/** 每个新库旁边最多并排留几份 `.legacy-<毫秒>.sqlite`（下一版 4）。到数就不再多留，项目里的旧库原样留在原处 */
export const LEGACY_BESIDE_MAX = 3
export type LegacyOutcome = 'none' | 'moved' | 'kept-beside' | 'duplicate' | 'removed' | 'tracked' | 'skipped'
export type Tracked = 'yes' | 'no' | 'unknown'

const SUFFIXES = ['', '-wal', '-shm'] as const
const HEADER = Buffer.from('SQLite format 3\0', 'latin1')
const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code
/** 不存在：ENOENT / ENOTDIR（上层是文件）都算 */
const missing = (e: unknown): boolean => code(e) === 'ENOENT' || code(e) === 'ENOTDIR'

async function lstatOrNull(p: string): Promise<fs.Stats | null> {
  try { return await fs.promises.lstat(p) } catch (e) { if (missing(e)) return null; throw e }
}

/** 读头 16 字节；O_NOFOLLOW + 打开后再比一次 inode，防止检查与打开之间被换成软链 */
async function hasSqliteHeader(p: string, st: fs.Stats): Promise<boolean> {
  const flags = fs.constants.O_RDONLY | (process.platform === 'win32' ? 0 : fs.constants.O_NOFOLLOW)
  const fh = await fs.promises.open(p, flags)
  try {
    const now = await fh.stat()
    if (now.ino !== st.ino || now.dev !== st.dev) return false
    const buf = Buffer.alloc(HEADER.length)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return bytesRead === HEADER.length && buf.equals(HEADER)
  } finally { await fh.close() }
}

export interface LegacyIo {
  /** 只给测试换（模拟跨盘 / 中途失败）；默认 fs.promises.link */
  link?: (from: string, to: string) => Promise<void>
  /** 同上（模拟删不掉）；默认 fs.promises.unlink。只用于删项目里的旧库源文件 */
  unlink?: (p: string) => Promise<void>
}

/** 把 src 放到 tgt（tgt 不许已存在）：先硬链接（同盘、原子、不覆盖），不行就 COPYFILE_EXCL 复制并核对大小。不删 src */
async function place(src: string, tgt: string, link: (a: string, b: string) => Promise<void>): Promise<void> {
  try {
    await link(src, tgt)
    return
  } catch (e) {
    if (code(e) === 'EEXIST') throw e
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK', 'ENOSYS'].includes(code(e) ?? '')) throw e
  }
  await fs.promises.copyFile(src, tgt, fs.constants.COPYFILE_EXCL)
  const [a, b] = await Promise.all([fs.promises.stat(src), fs.promises.stat(tgt)])
  if (a.size !== b.size) { await fs.promises.unlink(tgt).catch(() => {}); throw new Error('copy size mismatch') }
}

export async function handleLegacyRecall(root: string, o: { dest: string | null; tracked(root: string, rel: string): Promise<Tracked>; now?: () => number; io?: LegacyIo }): Promise<LegacyOutcome> {
  try {
    const eas = await lstatOrNull(path.join(root, '.eas'))
    if (!eas) return 'none'
    // 已知残留（TOCTOU）：这里查过 .eas 是真目录之后、真正 link / unlink 之前，它若被换成软链，后面的操作会跟着软链走。
    // 要做到就得有人在用户项目里抢这几毫秒且本来就能写这个目录；主文件读头用 O_NOFOLLOW + inode 比对，挡的是库文件本身被换
    if (eas.isSymbolicLink()) return 'skipped'
    if (!eas.isDirectory()) return 'none'
    const mainPath = path.join(root, LEGACY_DB)
    const main = await lstatOrNull(mainPath)
    if (!main) return 'none'
    if (!main.isFile() || main.nlink > 1) return 'skipped'
    if (!(await hasSqliteHeader(mainPath, main))) return 'skipped'
    // 三件里在的那几件（主文件一定在）
    const present: string[] = []
    for (const s of SUFFIXES) {
      const st = s ? await lstatOrNull(mainPath + s) : main
      if (!st) continue
      if (!st.isFile() || st.nlink > 1) return 'skipped'
      present.push(s)
    }
    let anyUnknown = false
    for (const s of present) {
      const t = await o.tracked(root, LEGACY_DB + s)
      if (t === 'yes') return 'tracked'
      if (t !== 'no') anyUnknown = true
    }
    if (anyUnknown) return 'skipped'

    // 删的顺序：先 -wal / -shm，最后主文件 —— 中途失败时主文件还在，下次启动会重试（主文件不在就当 none 了）
    const unlink = o.io?.unlink ?? ((p: string) => fs.promises.unlink(p))
    const deleteOrder = [...present.filter((s) => s !== ''), '']
    if (o.dest === null) {
      for (const s of deleteOrder) await unlink(mainPath + s)
      return 'removed'
    }

    // 目标：dest 三件都不在 → 挪成 dest；否则并排留成 .legacy-<毫秒>
    const free = async (base: string): Promise<boolean> => {
      for (const s of SUFFIXES) if (await lstatOrNull(base + s)) return false
      return true
    }
    let target = o.dest
    let outcome: LegacyOutcome = 'moved'
    if (!(await free(target))) {
      const beside = await besideCopies(o.dest)
      if (await someSame(mainPath, present, beside)) {
        // 同样的三件已经并排留着一份：项目里这份不是唯一的，删掉（顺序同上），不再多留
        for (const s of deleteOrder) {
          try { await unlink(mainPath + s) } catch { return 'skipped' }
        }
        return 'duplicate'
      }
      if (beside.length >= LEGACY_BESIDE_MAX) return 'skipped'
      target = `${o.dest.replace(/\.sqlite$/, '')}.legacy-${(o.now ?? Date.now)()}.sqlite`
      outcome = 'kept-beside'
      if (!(await free(target))) return 'skipped'
    }
    const dir = path.dirname(target)
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
    await fs.promises.chmod(dir, 0o700).catch(() => {})
    // 先把三件都放到位（源一件不删）；任何一件失败 → 收回已放的（那是我们刚放的副本 / 链接），源原样
    const link = o.io?.link ?? ((a: string, b: string) => fs.promises.link(a, b))
    const placed: string[] = []
    try {
      for (const s of present) { await place(mainPath + s, target + s, link); placed.push(target + s) }
    } catch {
      for (const p of placed) await fs.promises.unlink(p).catch(() => {})
      return 'skipped'
    }
    // 全部到位后才删源（先 -wal / -shm，最后主文件）；有一件删不掉就停，主文件留着（两边各一份，不丢东西）
    for (const p of placed) await fs.promises.chmod(p, 0o600).catch(() => {})
    for (const s of deleteOrder) {
      try { await unlink(mainPath + s) } catch { return 'skipped' }
    }
    return outcome
  } catch {
    return 'skipped'
  }
}

/** 新库旁边已经并排留着的旧库主文件：`<dest 去掉 .sqlite>.legacy-<纯数字>.sqlite`（别的库的、名字不对的不算）。读不了目录按没有算 */
async function besideCopies(dest: string): Promise<string[]> {
  const dir = path.dirname(dest)
  const stem = path.basename(dest).replace(/\.sqlite$/, '')
  let names: string[] = []
  try { names = await fs.promises.readdir(dir) } catch { return [] }
  return names.filter((n) => n.startsWith(`${stem}.legacy-`) && /^\d+\.sqlite$/.test(n.slice(stem.length + '.legacy-'.length))).map((n) => path.join(dir, n))
}

/** 项目里的旧库（在的那几件 present）和并排的某一份是不是同一份：同样几件都在、别的都不在、逐字节相同。读不出来按不同算（宁可多留） */
async function someSame(mainPath: string, present: string[], copies: string[]): Promise<boolean> {
  const same = async (a: string, b: string): Promise<boolean> => {
    const [sa, sb] = await Promise.all([fs.promises.lstat(a), fs.promises.lstat(b)])
    if (!sa.isFile() || !sb.isFile() || sa.size !== sb.size) return false
    const [ba, bb] = await Promise.all([fs.promises.readFile(a), fs.promises.readFile(b)])
    return ba.equals(bb)
  }
  for (const copy of copies) {
    try {
      let ok = true
      for (const s of SUFFIXES) {
        const mine = present.includes(s)
        const theirs = !!(await lstatOrNull(copy + s))
        if (mine !== theirs || (mine && !(await same(mainPath + s, copy + s)))) { ok = false; break }
      }
      if (ok) return true
    } catch { /* 这一份读不出来：当不同 */ }
  }
  return false
}

export interface GitTrackedDeps {
  /** git 可执行文件；undefined = 按 PATH 找（同助理目录的 resolveGit，不盲调 macOS 的 /usr/bin/git 垫片）；null = 没有 */
  git?: string | null
  /** 起 git，返回退出码（null = 没跑起来 / 超时） */
  run?: (git: string, args: string[], cwd: string) => Promise<number | null>
  realpath?: (p: string) => Promise<string>
  stat?: (p: string) => Promise<fs.Stats>
}

/** 会改变「仓库在哪 / 读哪个索引」的环境变量：问的是项目自己的仓库，继承下来的这些一律剥掉（只按名字删，不读值） */
export const GIT_LOCATION_VARS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CEILING_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_DISCOVERY_ACROSS_FILESYSTEM', 'GIT_PREFIX', 'GIT_IMPLICIT_WORK_TREE'] as const

/** gitTracked 子进程的环境：继承的环境去掉仓库定位变量，加 GIT_OPTIONAL_LOCKS=0（ls-files 不顺手刷新索引） */
export function gitTrackedEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const k of GIT_LOCATION_VARS) delete env[k]
  env.GIT_OPTIONAL_LOCKS = '0'
  return env
}

const defaultRun = (git: string, args: string[], cwd: string): Promise<number | null> =>
  new Promise((resolve) => {
    execFile(git, args, { cwd, timeout: 10_000, windowsHide: true, env: gitTrackedEnv(process.env) }, (err) => {
      if (!err) return resolve(0)
      const c = (err as { code?: unknown }).code
      resolve(typeof c === 'number' ? c : null)
    })
  })

/** 这个文件进没进 git。findGitEntry 为 null 时要分清「确实不是仓库」（→ no，不起进程）和「读不出来」（→ unknown）：
 *  往上找时只要有一次 stat 报了 ENOENT / ENOTDIR 以外的错、或 realpath 失败，就记下来 → unknown。
 *  找到仓库就在真实路径下问 `git ls-files --error-unmatch`（带 GIT_SAFE，异步）：0 → yes，1 → no，其余 → unknown。 */
export async function gitTracked(root: string, rel: string, deps: GitTrackedDeps = {}): Promise<Tracked> {
  const realpath = deps.realpath ?? ((p: string) => fs.promises.realpath(p))
  const stat = deps.stat ?? ((p: string) => fs.promises.stat(p))
  let failed = false
  let real: string
  try { real = await realpath(root) } catch { return 'unknown' }
  const entry = await findGitEntry(real, {
    realpath: async (p) => { try { return await realpath(p) } catch (e) { failed = true; throw e } },
    async exists(p) {
      try { const st = await stat(p); return st.isDirectory() || st.isFile() } catch (e) {
        if (missing(e)) return false
        failed = true
        throw e
      }
    }
  })
  if (!entry) return failed ? 'unknown' : 'no'
  const git = deps.git !== undefined ? deps.git : resolveGit({ PATH: process.env.PATH, platform: process.platform, exists: (f) => fs.existsSync(f) })
  if (!git) return 'unknown'
  const c = await (deps.run ?? defaultRun)(git, [...GIT_SAFE, 'ls-files', '--error-unmatch', '--', rel], real)
  return c === 0 ? 'yes' : c === 1 ? 'no' : 'unknown'
}

export type Usage = 'yes' | 'no' | 'unknown'

/** 旧库处理专用的「用没用过助理」（异步三态；Task 9 retain 闸的同步 assistantUsed 不变）：
 *  - `<root>/memory/INDEX.md` lstat 成功 → yes
 *  - 拿到 ENOENT 时，只有两种算 no：助理目录明确不存在（从 memory/ 往上找到的第一个存在的祖先是读得出的目录，不是悬空软链），
 *    或助理目录（及 memory/）读得出、里面就是没有 INDEX.md
 *  - 其余（EACCES / EIO / ELOOP、悬空软链如没挂载的外接盘 / NAS、目录读不了、上层是文件）→ unknown */
export async function assistantUsage(root: string): Promise<Usage> {
  try {
    await fs.promises.lstat(path.join(root, 'memory', 'INDEX.md'))
    return 'yes'
  } catch (e) {
    if (code(e) !== 'ENOENT') return 'unknown'
  }
  // 从 INDEX.md 的上一级（memory/）往上，找第一个 lstat 得到的（memory 本身是悬空软链也要认出来）
  let dir = path.join(root, 'memory')
  for (;;) {
    let st: fs.Stats
    try { st = await fs.promises.lstat(dir) } catch (e) {
      if (code(e) !== 'ENOENT') return 'unknown'
      const up = path.dirname(dir)
      if (up === dir) return 'unknown'
      dir = up
      continue
    }
    // 软链要跟过去看：悬空（stat ENOENT）就是外接盘 / NAS 没挂上，拿不准
    try {
      const real = st.isSymbolicLink() ? await fs.promises.stat(dir) : st
      if (!real.isDirectory()) return 'unknown'
      await fs.promises.readdir(dir)
    } catch { return 'unknown' }
    return 'no'
  }
}

export interface LegacyRecallDeps {
  assistantRoot(): string
  /** 用没用过助理（assistantUsage）；unknown → 这个项目整条不动 */
  assistantUsage(): Promise<Usage>
  /** 这个项目的新库路径（resolveRecallDbPath） */
  destFor(root: string): Promise<string>
  /** 提醒状态：`<userData>/assistant-legacy.json`（不进 assistant-recall/）；只存库路径的哈希，不存项目路径 */
  stateFile: string
  /** 有进了 git 的项目还没提醒过：n = 待提醒的个数 */
  notify(n: number): void
  /** 助理目录自己的仓库：把这几个相对路径从索引里拿掉（git rm --cached）并提交；成功返回 true */
  untrackAssistant(rels: string[]): boolean
  tracked?: (root: string, rel: string) => Promise<Tracked>
  now?: () => number
}

export interface LegacyRecall {
  /** 处理这个项目（一次运行里每个库只处理一次，并发调用共用同一次）。dbPath 已经算过就传进来 */
  ensure(root: string, dbPath?: string): Promise<LegacyOutcome>
  /** 后台那趟：串行处理，已处理过的跳过，单个出错不影响后面 */
  pass(roots: string[]): Promise<void>
  /** 还没出过提示的个数（渲染层挂载时补拉） */
  pending(): Promise<number>
  /** 渲染层真把提示出了：记下前 n 个 */
  shown(n: number): Promise<void>
}

interface LegacyState { shown: string[]; assistantHistoryCopy?: number }

export function createLegacyRecall(deps: LegacyRecallDeps): LegacyRecall {
  const done = new Map<string, Promise<LegacyOutcome>>()
  const queue: string[] = []
  const tracked = deps.tracked ?? gitTracked
  const now = deps.now ?? Date.now
  let state: Promise<LegacyState> | null = null
  const load = (): Promise<LegacyState> => (state ??= fs.promises.readFile(deps.stateFile, 'utf8').then((s) => {
    const j = JSON.parse(s) as Partial<LegacyState>
    return { ...j, shown: Array.isArray(j.shown) ? j.shown.filter((x): x is string => typeof x === 'string') : [] }
  }).catch(() => ({ shown: [] })))
  let writing: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => (writing = writing.then(async () => {
    const s = await load()
    await fs.promises.mkdir(path.dirname(deps.stateFile), { recursive: true })
    const tmp = `${deps.stateFile}.${process.pid}.tmp`
    await fs.promises.writeFile(tmp, JSON.stringify(s), { mode: 0o600 })
    await fs.promises.rename(tmp, deps.stateFile)
  }).catch(() => {}))
  const keyOf = (dbPath: string): string => createHash('sha256').update(dbPath).digest('hex').slice(0, 32)

  async function run(root: string, dbPath: string): Promise<LegacyOutcome> {
    const isAssistant = dbPath === (await deps.destFor(deps.assistantRoot()))
    const ask = isAssistant
      ? async (r: string, rel: string): Promise<Tracked> => {
          // 助理目录是应用自己管的仓库（gitRepo.ts 的 add -A 早年把旧库收进去了）：只从索引拿掉，工作区文件不动，历史不重写
          const t = await tracked(r, rel)
          if (t !== 'yes') return t
          if (!deps.untrackAssistant(SUFFIXES.map((s) => LEGACY_DB + s))) return 'unknown'
          const s = await load()
          s.assistantHistoryCopy = now() // 历史里还留着一份，要不要抹掉由用户以后决定
          await save()
          return tracked(r, rel)
        }
      : tracked
    // 用没用过助理决定「挪」还是「删」：拿不准（助理目录读不了 / 悬空软链 / 别的错）就整条不动，免得把该迁移的当成没用过删掉
    const usage = await deps.assistantUsage().catch((): Usage => 'unknown')
    if (usage === 'unknown') return 'skipped'
    const outcome = await handleLegacyRecall(root, { dest: usage === 'yes' ? dbPath : null, tracked: ask, now })
    if (outcome === 'tracked' && !isAssistant) {
      const key = keyOf(dbPath)
      const s = await load()
      if (!s.shown.includes(key) && !queue.includes(key)) { queue.push(key); deps.notify(queue.length) }
    }
    return outcome
  }

  const ensure = async (root: string, dbPath?: string): Promise<LegacyOutcome> => {
    const db = dbPath ?? (await deps.destFor(root))
    let p = done.get(db)
    if (!p) {
      p = run(root, db).catch((): LegacyOutcome => 'skipped')
      done.set(db, p)
    }
    return p
  }

  return {
    ensure,
    async pass(roots) {
      for (const r of roots) await ensure(r).catch(() => {})
    },
    async pending() { return queue.length },
    async shown(n) {
      const s = await load()
      const took = queue.splice(0, Math.max(0, Math.floor(n)))
      for (const k of took) if (!s.shown.includes(k)) s.shown.push(k)
      if (took.length) await save()
      // 一律广播剩下的个数（0 也发）：别的窗口收到 0 就丢掉手上待出的提示，不会再出一次
      deps.notify(queue.length)
    }
  }
}
