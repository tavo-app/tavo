// 工作副本自动回收的调度与记录（2026-12-28）。electron-free；判定与删除在 worktreeReclaim.ts，接线在 worktreeReclaimIpc.ts。
//
// 一次只跑一轮、一棵一棵来。记录先落盘再删；**记录文件读不懂就整轮不删** —— 没有记录就放不回来。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeFileAtomic } from '../atomicFile.ts'
import { gitExec, gitExecCode } from './gitExec.ts'
import { isTree, privateIgnored, removeTree, repairTree, restoreTree, surveyTrees, IDLE_MS, type JudgeOpts, type Occupancy, type ReclaimRecord } from './worktreeReclaim.ts'
import { WORKTREE_DIR } from '../../shared/teamWorktree.ts'
import type { ReclaimRow, ReclaimState, TreeInfo } from '../../shared/worktreeReclaim.ts'
import type { WorkingCopyHost } from './workingCopyGate.ts'

export interface ReclaimerDeps {
  file: string
  projects(): { id: string; name: string; path: string }[]
  now(): number
  idleMs?: number
  /** 主进程手上每段会话的目录 —— 停着的也算：它随时可能接着说 */
  sessionCwds(): string[]
  /** 系统里所有进程的当前目录。null = 查不出来（不删） */
  processCwds(): Promise<string[] | null>
  /** 画布存档原文；'' = 还没有画布；null = 读不出来（不删） */
  canvasText(): string | null
  chatAt(info: TreeInfo): number
  /** 内存紧张之类，这一轮先不跑 */
  busy(): boolean
  log(line: string): void
  /** 放不回来时给用户看的一句 */
  failText(error: string): string
  onRemoving?(dir: string): void
}
interface Saved { v: 1; enabled: boolean; lastRunAt: number | null; removedTotal: number; approved: string[]; records: ReclaimRecord[]; /** 上次检查留下的，重启后设置页还看得到 */ kept?: ReclaimRow[] }

const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }
const norm = (p: string): string => (process.platform === 'win32' ? path.win32.normalize(p).toLowerCase() : p)
const inside = (p: string, dir: string): boolean => { const a = norm(p), b = norm(dir); return a === b || a.startsWith(b + path.sep) }

export function canvasRefers(text: string, dir: string): boolean {
  const forms = new Set([dir, dir.replace(/\\/g, '/'), encodeURI(dir.replace(/\\/g, '/'))].map((d) => JSON.stringify(d).slice(1, -1)))
  for (const f of forms) for (let i = text.indexOf(f); i >= 0; i = text.indexOf(f, i + 1)) if (/["/\\]/.test(text[i + f.length] ?? '"')) return true
  return false
}
/** `lsof -d cwd -Fpn`。没列出自己 = 这次没查成 */
export function parseLsofCwds(out: string, self: number): string[] | null {
  const lines = out.split('\n')
  return lines.includes(`p${self}`) ? lines.filter((l) => l.startsWith('n/')).map((l) => l.slice(1)) : null
}
const isSaved = (v: unknown): v is Saved => {
  const s = v as Saved | null
  return !!s && s.v === 1 && typeof s.enabled === 'boolean' && Array.isArray(s.approved) && Array.isArray(s.records) &&
    s.records.every((r) => [r?.root, r?.rel, r?.branch, r?.head].every((x) => typeof x === 'string') && Array.isArray(r.links))
}

export function createReclaimer(d: ReclaimerDeps) {
  const read = readJsonFile(d.file, isSaved)
  const readable = read.state !== 'bad'
  if (!readable) d.log(`record file unreadable (${read.why}); reclaim is off this run`)
  const data: Saved = read.state === 'ok' ? read.value : { v: 1, enabled: true, lastRunAt: null, removedTotal: 0, approved: [], records: [] }
  let kept: ReclaimRow[] = Array.isArray(data.kept) ? data.kept : [], running: Promise<void> | null = null, stopped = false
  /** 正在删 / 正在放回的：目录 → 做完 */
  const working = new Map<string, Promise<unknown>>()
  const save = (): void => { if (!readable) throw Error('record file unreadable'); writeFileAtomic(d.file, JSON.stringify(data)) }
  const dirOf = (r: ReclaimRecord): string => path.join(r.root, r.rel)
  const recordFor = (cwd: string): ReclaimRecord | undefined => data.records.find((r) => inside(cwd, dirOf(r)))
  const put = (rec: ReclaimRecord): void => { data.records = [...data.records.filter((r) => norm(dirOf(r)) !== norm(dirOf(rec))), rec]; save() }

  const inUse = async (dir: string): Promise<Occupancy> => {
    const here = (list: string[]): boolean => list.some((c) => inside(c, dir) || inside(real(c), dir))
    if (here(d.sessionCwds())) return 'used'
    const procs = await d.processCwds()
    if (!procs) return 'unknown'
    return here(procs) || here(d.sessionCwds()) ? 'used' : 'free'
  }
  const opts = (): JudgeOpts & { stop(): boolean } => ({
    now: d.now(), idleMs: d.idleMs ?? IDLE_MS, inUse, chatAt: d.chatAt, stop: () => stopped,
    isOpen: (dir) => { const t = d.canvasText(); return t === null || canvasRefers(t, dir) || d.projects().some((p) => inside(real(p.path), dir)) }
  })
  /** 项目表里同一个目录可能登记两次 */
  const roots = (): { id: string; name: string; root: string }[] => {
    const seen = new Set<string>()
    return d.projects().map((p) => ({ id: p.id, name: p.name, root: real(p.path) })).filter((p) => fs.existsSync(path.join(p.root, WORKTREE_DIR)) && !seen.has(norm(p.root)) && !!seen.add(norm(p.root)))
  }
  const hold = async <T>(dir: string, job: () => Promise<T>): Promise<T> => {
    const key = norm(dir), p = Promise.resolve().then(job) // 先挂上号再动手：这一刻来起会话的要能看见
    working.set(key, p)
    try { return await p } finally { if (working.get(key) === p) working.delete(key) }
  }

  const pass = async (): Promise<void> => {
    const rows: ReclaimRow[] = []
    // 上次删到一半应用就没了：补完整，让它先还是一份能用的副本
    for (const rec of data.records.filter((r) => r.state === 'removing')) {
      if (!fs.existsSync(dirOf(rec))) rec.state = 'removed'
      else if (await hold(dirOf(rec), () => repairTree(rec))) data.records = data.records.filter((r) => r !== rec)
    }
    for (const p of roots()) {
      if (stopped) return
      for (const v of await surveyTrees(p.root, opts())) {
        if (stopped) return
        const row: ReclaimRow = { ...v, projectId: p.id, projectName: p.name }
        if (v.why) { rows.push(row); continue }
        if (!v.own && !data.approved.includes(p.root)) { rows.push({ ...row, why: 'ask' }); continue }
        if (!data.enabled || !readable) { rows.push(row); continue }
        const r = await hold(v.path, async () => {
          d.onRemoving?.(v.path)
          const got = await removeTree(p.root, v, { ...opts(), before: put })
          if (got.ok) { const rec = recordFor(v.path); if (rec) rec.state = 'removed'; data.removedTotal++; save() }
          return got
        })
        if (r.ok) d.log(`removed ${v.rel} (${v.branch} ${v.head.slice(0, 9)})`)
        else { d.log(`kept ${v.rel}: ${r.why}${r.error ? ' ' + r.error : ''}`); rows.push({ ...row, why: r.why }) }
      }
    }
    data.kept = kept = rows
    data.lastRunAt = Date.now()
    if (readable) save()
  }
  const run = (): Promise<void> => {
    if (stopped || d.busy()) return Promise.resolve()
    return (running ??= pass().catch((e) => d.log(`run failed: ${String(e)}`)).finally(() => { running = null }))
  }

  const missing: WorkingCopyHost['missing'] = (cwd) => {
    for (const k of working.keys()) if (inside(cwd, k)) return true
    const r = recordFor(cwd)
    return !!r && (r.state === 'removing' || !fs.existsSync(dirOf(r)))
  }
  const ensure: WorkingCopyHost['ensure'] = async (cwd) => {
    for (const [k, p] of working) if (inside(cwd, k)) await p.catch(() => undefined)
    // 等的那会儿别人可能已经放回来了，重新看一眼
    for (const [k, p] of working) if (inside(cwd, k)) await p.catch(() => undefined)
    const rec = recordFor(cwd)
    if (!rec) return { ok: true }
    const forget = (): void => { data.records = data.records.filter((r) => r !== rec); try { save() } catch { /* 下次还会认出目录在 */ } }
    if (rec.state === 'removed' && fs.existsSync(dirOf(rec))) { forget(); return { ok: true } }
    const r = await hold(dirOf(rec), () => restoreTree(rec))
    if (!r.ok) { d.log(`restore failed ${rec.rel}: ${r.error}`); return { ok: false, error: d.failText(r.error) } }
    d.log(`restored ${rec.rel}`)
    forget()
    return { ok: true }
  }

  /** 亲手删之前要告诉用户的：会丢哪些文件。提交过的不算（分支留着）。不是能删的树 = null */
  const loss = async (dir: string): Promise<{ files: string[]; token: string } | null> => {
    if (!roots().some((p) => norm(path.dirname(dir)) === norm(path.join(p.root, WORKTREE_DIR)))) return null
    if (!(await isTree(dir))) return null
    const [st, head, br] = await Promise.all([
      gitExecCode(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching'], { timeoutMs: 60_000 }),
      gitExec(dir, ['rev-parse', 'HEAD']), gitExec(dir, ['symbolic-ref', '-q', '--short', 'HEAD'])])
    if (st.code !== 0 || !head.ok || !br.ok) return null
    const rows = st.stdout.split('\0').filter(Boolean)
    const files = [...rows.filter((l) => !l.startsWith('!! ')).map((l) => l.slice(3)), ...privateIgnored(rows.filter((l) => l.startsWith('!! ')).map((l) => l.slice(3)))]
    const stamp = files.map((f) => { try { const s = fs.lstatSync(path.join(dir, f)); return `${f}:${s.size}:${s.mtimeMs}` } catch { return f } })
    return { files, token: crypto.createHash('sha256').update([head.out, br.out, ...stamp].join('\0')).digest('hex') }
  }
  const discard = async (dir: string, token: string): Promise<'ok' | 'changed' | 'inUse' | 'failed'> => {
    const root = path.dirname(path.dirname(dir))
    if (working.has(norm(dir))) return 'inUse'
    return hold(dir, async () => {
      const now = await loss(dir)
      if (!now || now.token !== token) return 'changed'
      const use = await inUse(dir)
      if (use === 'used') return 'inUse'
      const r = await gitExec(root, ['worktree', 'remove', '--force', dir], { timeoutMs: 10 * 60_000 })
      if (!r.ok) { d.log(`discard failed: ${r.out.slice(0, 200)}`); return 'failed' }
      data.kept = kept = kept.filter((k) => norm(k.path) !== norm(dir))
      if (readable) save()
      return 'ok'
    })
  }
  return {
    run, missing, ensure, loss, discard,
    state: (): ReclaimState => ({ enabled: data.enabled && readable, lastRunAt: data.lastRunAt, removedTotal: data.removedTotal, running: !!running, kept }),
    setEnabled(on: boolean): void { data.enabled = on; save() },
    /** 这个项目里 AI 自己建的也收：记住，马上跑一轮 */
    async approve(projectId: string): Promise<void> {
      const p = roots().find((x) => x.id === projectId)
      if (!p) return
      if (!data.approved.includes(p.root)) { data.approved.push(p.root); save() }
      if (running) await running
      await run()
    },
    stop(): void { stopped = true }
  }
}
export type Reclaimer = ReturnType<typeof createReclaimer>
