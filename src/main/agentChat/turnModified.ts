import fs from 'node:fs'
import path from 'node:path'
import type { ExecKind } from '../../shared/agentChat.ts'
import { commandOf, commandWrites } from '../../shared/execAction.ts'
import { CREATED_CAP, makeOutput, isForReading, READING_EXTS, OUTPUT_CAP, type TurnOutput } from '../../shared/turnOutputOps.ts'

const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', 'build', 'target', 'coverage', 'vendor', 'Pods', 'DerivedData', 'venv', '__pycache__', 'release'])
const MAX_ENTRIES = 20_000
const WALK_MS = 3000
const STAT_BATCH = 64
const MAX_TEXT = 400_000
const MAX_LATE = 200
/** 没点名的新文件一次超过这么多 = 装依赖 / 检出分支，不是产出 */
const BULK = 200
/** 工具时段前后的余量：文件系统时间戳与事件到达有先后 */
const SLACK_MS = 1500
/** 回复没报结束也不能永远占着：过了这么久才当它死了。正常的结束、打断、关对话都会登记，用不到这条 */
const STALE_MS = 12 * 60 * 60_000
/** 记着谁写过哪个文件，最多这么多条 */
const MAX_WROTE = 5000

interface Stat { m: number; s: number; b: number }
const toStat = (st: fs.Stats): Stat | null => (st.isFile() ? { m: st.mtimeMs, s: st.size, b: st.birthtimeMs } : null)
const statAsync = (p: string): Promise<Stat | null> => fs.promises.lstat(p).then(toStat, () => null)
const extOf = (p: string): string => path.extname(p).slice(1).toLowerCase()
const inside = (root: string, p: string): boolean => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }

/** 目录里的软链换成真路径（/tmp → /private/tmp），不同会话写同一个文件才对得上；文件本身可以还不存在 */
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { try { return path.join(fs.realpathSync(path.dirname(p)), path.basename(p)) } catch { return p } } }

async function statAll(paths: Iterable<string>): Promise<Map<string, Stat>> {
  const list = [...paths], out = new Map<string, Stat>()
  for (let i = 0; i < list.length; i += STAT_BATCH)
    await Promise.all(list.slice(i, i + STAT_BATCH).map(async (p) => { const st = await statAsync(p); if (st) out.set(p, st) }))
  return out
}

/** 广度优先列出目录下的文件。有上限，超过就只管看到的那部分 */
async function walk(root: string): Promise<string[]> {
  const found: string[] = [], queue = [root], deadline = Date.now() + WALK_MS
  let seen = 0
  for (let i = 0; i < queue.length && seen < MAX_ENTRIES && Date.now() < deadline; i++) {
    let entries: fs.Dirent[]
    try { entries = await fs.promises.readdir(queue[i], { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      seen++
      if (e.name.startsWith('.')) continue
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) queue.push(path.join(queue[i], e.name)) }
      else if (e.isFile()) found.push(path.join(queue[i], e.name))
    }
  }
  return found
}

/** 工具入参（JSON 或原文）里的所有字符串拼成一段文字 */
function textOf(detail: string): string {
  if (detail[0] !== '{') return detail
  const out: string[] = []
  const visit = (v: unknown): void => {
    if (typeof v === 'string') out.push(v)
    else if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x)
  }
  try { visit(JSON.parse(detail)) } catch { return detail }
  return out.join('\n')
}

/** 编辑工具的目标文件。认不出（没有路径字段）→ null */
function editTargets(detail: string): string[] | null {
  try {
    const d = JSON.parse(detail) as Record<string, unknown>
    const own = [d.file_path, d.path, d.filePath, d.notebook_path]
    const many = [d.changes, d.fileChanges].flatMap((l) => (Array.isArray(l) ? l.map((c: { path?: unknown } | null) => c?.path) : []))
    const out = [...own, ...many].filter((p): p is string => typeof p === 'string' && !!p)
    return out.length ? out : null
  } catch { return null }
}
const matcher = (ext: string): { quoted: RegExp; bare: RegExp; line: RegExp } => ({
  quoted: new RegExp(`["'\`]([^"'\`\\n]+?\\.(?:${ext}))["'\`]`, 'gi'),
  bare: new RegExp(`(?:^|[\\s=:(>])([^\\s"'\`<>|;&()=]+\\.(?:${ext}))(?![\\w.])`, 'gim'),
  line: new RegExp(`^/.*\\.(?:${ext})$`, 'i')
})
const MEDIA = matcher([...READING_EXTS].join('|'))
const ANY = matcher('[a-z0-9_]{1,10}')
const CD = /\bcd\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|]+))/g

/** 文字里写明的文件路径；相对路径按 cwd 与命令里 `cd` 到的目录各试一次。整行就是一个路径（file_path 入参，可带空格）也认 */
export function pathsIn(text: string, cwd: string, any = false): string[] {
  const raw = new Set<string>(), m3 = any ? ANY : MEDIA
  for (const re of [m3.quoted, m3.bare]) for (const m of text.matchAll(re)) raw.add(m[1])
  for (const line of text.split('\n')) if (m3.line.test(line)) raw.add(line)
  const bases = [cwd]
  for (const m of text.matchAll(CD)) { const d = m[1] ?? m[2] ?? m[3]; if (d && !d.includes('$')) bases.push(path.resolve(cwd, d)) }
  const out = new Set<string>()
  for (const r of raw) if (!r.includes('$') && !r.includes('*')) for (const b of bases) out.add(path.resolve(b, r))
  return [...out]
}

export interface TurnModifiedTracker {
  /** 这条对话放进过画板的文件 */
  known(p: string): void
  turnStart(): void
  execStart(id: string, kind: ExecKind | undefined, detail: string | undefined): void
  execDone(id: string, output: string | undefined): void
  /** files = 改过的已有文件（给人看的那些类型）；created = 这次新生成的文件（不限类型） */
  turnEnd(): Promise<{ execId: string; files: TurnOutput[]; created: TurnOutput[] } | null>
  /** 这个跟踪器不再用了（会话换目录、被关掉）：在「正在回复」表里记成已结束，不然要等 STALE_MS 才过期，期间会让同目录别的会话误判成「有别人在跑」；
   *  已经和它重叠过的那几次回复照样知道它来过 */
  dispose(): void
}

/** 正在回复中的会话 → 目录与最近动静 */
/** done = 那一次回复结束的时刻（没有 = 还在回复）。结束了也留到 STALE_MS，别的会话据此判断「我回复期间它来过没有」 */
/** roots = 它在写的目录：自己的工作目录，加上命令里 cd 过去的 */
const running = new Map<object, { roots: Set<string>; at: number; done?: number }>()
/** 文件 → 谁写过、什么时候、证据多硬（2 = 编辑工具，1 = 命令写明）。不限目录：从别的工作树用完整路径写进来的也在 */
const wrote = new Map<string, Map<object, { at: number; by: 1 | 2 }>>()

export function createTurnModified(cwd: string, now: () => number = Date.now): TurnModifiedTracker {
  const self = {}
  let root = path.resolve(cwd)
  try { root = fs.realpathSync(cwd) } catch { /* 目录没了就按原样，扫出来是空的 */ }
  const knownPaths = new Set<string>()
  let t0 = 0
  type Start = { seen: Set<string>; stats: Map<string, Stat> }
  const nothing = (): Start => ({ seen: new Set(), stats: new Map() })
  let start: Promise<Start> = Promise.resolve(nothing())
  let late = new Map<string, Stat>()
  /** 工具写明、而且工具开始时就在的文件 / 写明但那时还不在的 */
  let existed = new Set<string>()
  let absent = new Set<string>()
  let open = new Map<string, { at: number; writes: boolean; names: string[]; by: 1 | 2 }>()
  /** 这次回复里写明要写的文件 → 证据 */
  let named = new Map<string, 1 | 2>()
  let windows: [number, number][] = []
  let text = ''
  let lastExec = ''

  const addText = (s: string): void => { if (text.length < MAX_TEXT) text += '\n' + s.slice(0, MAX_TEXT - text.length) }
  const reset = (): void => { late = new Map(); existed = new Set(); absent = new Set(); open = new Map(); windows = []; named = new Map(); text = ''; lastExec = '' }
  /** 结束了的会话要留到「没有哪次还在跑的回复开始得比它早」为止，不能按时长删：我的回复可能比它结束后的十分钟更长 */
  const prune = (): void => {
    const live = [...running.values()].filter((v) => v.done === undefined && now() - v.at <= STALE_MS)
    const oldest = Math.min(now(), ...live.map((v) => v.at))
    for (const [k, v] of running) if (v.done !== undefined ? v.done < oldest : now() - v.at > STALE_MS) running.delete(k)
    if (wrote.size > MAX_WROTE) for (const [p, m] of wrote) { for (const [k, w] of m) if (w.at < oldest) m.delete(k); if (!m.size) wrote.delete(p) }
    for (const p of wrote.keys()) { if (wrote.size <= MAX_WROTE) break; wrote.delete(p) }
  }
  /** since 之后，同目录里有没有别的会话在回复（正在回复，或那之后才结束） */
  const othersIn = (p: string, since: number): boolean => {
    for (const [k, v] of running) if (k !== self && (v.done === undefined || v.done >= since) && [...v.roots].some((r) => inside(r, p))) return true
    return false
  }
  /** since 之后别的会话写过它，证据比我的硬 */
  const theirs = (p: string, since: number, mine: number): boolean => {
    for (const [k, w] of wrote.get(p) ?? []) if (k !== self && w.at >= since && w.by > mine) return true
    return false
  }
  const claim = (paths: readonly string[], by: 1 | 2): void => {
    for (const p of paths) { let m = wrote.get(p); if (!m) wrote.set(p, m = new Map()); m.set(self, { at: now(), by: Math.max(by, m.get(self)?.by ?? 0) as 1 | 2 }) }
  }
  const leave = (): void => { const v = running.get(self); if (v) v.done = now() }

  return {
    known(p) { if (path.isAbsolute(p) && knownPaths.size < MAX_LATE) knownPaths.add(p) },
    turnStart() {
      reset()
      t0 = now()
      running.set(self, { roots: new Set([root]), at: t0 })
      prune()
      start = walk(root).then(async (list) => ({ seen: new Set(list), stats: await statAll([...list.filter((p) => READING_EXTS.has(extOf(p))), ...knownPaths]) })).catch(nothing)
    },
    execStart(id, kind, detail) {
      if (!t0) return
      lastExec = id
      const edits = kind === 'edit' && detail ? editTargets(detail) : null
      const cmd = kind === 'terminal' && detail ? commandWrites(commandOf(detail.slice(0, MAX_TEXT))) : null
      const writes = kind !== 'read' && kind !== 'search' && (!cmd || cmd.writes)
      const row = { at: now(), writes, names: [] as string[], by: (edits ? 2 : 1) as 1 | 2 }
      open.set(id, row)
      if (!writes || !detail) return
      const s = edits ? edits.join('\n') : cmd ? cmd.text : textOf(detail.slice(0, MAX_TEXT))
      addText(s)
      if (cmd) for (const m of s.matchAll(CD)) { const to = m[1] ?? m[2] ?? m[3]; if (to && !to.includes('$')) running.get(self)?.roots.add(real(path.resolve(root, to))) }
      if (edits || cmd || kind === 'edit') {
        row.names = (edits ? edits.map((p) => path.resolve(root, p)) : pathsIn(s, root, true)).slice(0, MAX_LATE).map((p) => (inside(root, p) ? p : real(p)))
        for (const p of row.names) named.set(p, Math.max(row.by, named.get(p) ?? 0) as 1 | 2)
        claim(row.names, row.by)
      }
      for (const p of pathsIn(s, root)) {
        if (late.size >= MAX_LATE) break
        if (late.has(p) || !inside(root, p)) continue
        try { const st = toStat(fs.lstatSync(p)); if (st && st.b < t0) late.set(p, st) } catch { /* 还不存在 = 新建，不归这里管 */ }
      }
      for (const p of pathsIn(s, root, true)) {
        if (existed.size + absent.size >= MAX_LATE * 2) break
        if (existed.has(p) || absent.has(p) || !inside(root, p) || /[\\/](?:\.git|node_modules)[\\/]/.test(p)) continue
        try { if (fs.lstatSync(p).birthtimeMs < t0) existed.add(p); else absent.add(p) } catch { absent.add(p) }
      }
    },
    execDone(id, output) {
      const o = open.get(id)
      if (!o) return
      open.delete(id)
      if (!o.writes) return
      claim(o.names, o.by)
      windows.push([o.at - SLACK_MS, now() + SLACK_MS])
      if (output) addText(output.slice(0, 20_000))
    },
    async turnEnd() {
      const execId = lastExec, began = t0, lateNow = late, said = text.toLowerCase(), startNow = start, was = existed, wanted = absent, mine = named
      const wins: [number, number][] = [...windows, ...[...open.values()].filter((o) => o.writes).map((o): [number, number] => [o.at - SLACK_MS, now() + SLACK_MS])]
      t0 = 0
      reset()
      try {
        if (!began || !execId) return null
        const first = await startNow
        const before = new Map([...lateNow, ...first.stats])
        const after = await statAll(before.keys())
        // 先把变了的都找出来，再判归属：同一个文件夹里有「我的工具没在跑时也在变」的文件，说明有外人在写，那里没点名的都说不准
        type Seen = { p: string; m: number; fresh: boolean; by: number; mentioned: boolean; during: boolean }
        const seen: Seen[] = []
        const look = (p: string, m: number, fresh: boolean): void => {
          seen.push({ p, m, fresh, by: mine.get(p) ?? 0, mentioned: said.includes(path.basename(p).toLowerCase()), during: wins.some(([s, e]) => m >= s && m <= e) })
        }
        for (const [p, b] of before) { const a = after.get(p); if (a && (a.m !== b.m || a.s !== b.s)) look(p, a.m, false) }
        if (wins.length) {
          const fresh = (await walk(root)).filter((p) => !first.seen.has(p))
          for (const [p, st] of await statAll(new Set([...fresh, ...wanted]))) if (st.b >= began && !was.has(p) && !first.stats.has(p)) look(p, st.b, true)
        }
        const strangers = new Set(seen.filter((x) => !x.by && !x.mentioned && !x.during).map((x) => path.dirname(x.p)))
        const ours = seen.filter((x) => !theirs(x.p, began, x.by) && (x.by > 0 || (!othersIn(x.p, began) && (x.mentioned || (x.during && !strangers.has(path.dirname(x.p)))))))
        const hits = ours.filter((x) => !x.fresh && isForReading(x.p))
        const born = ours.filter((x) => x.fresh).map((x) => ({ p: x.p, m: x.m, named: x.by > 0 || x.mentioned }))
        const kept = born.filter((x) => !x.named).length > BULK ? born.filter((x) => x.named) : born
        if (!hits.length && !kept.length) return null
        const list = (xs: { p: string; m: number }[], cap: number): TurnOutput[] => xs.sort((x, y) => x.m - y.m).slice(-cap).map(({ p, m }) => makeOutput(p, {}, Math.round(m)))
        return { execId, files: list(hits, OUTPUT_CAP), created: list(kept, CREATED_CAP) }
      } finally {
        if (!t0) leave()
      }
    },
    dispose() { leave(); t0 = 0 }
  }
}
