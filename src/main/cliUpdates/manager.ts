// 应用专用 CLI 版本：下载只写 pending，只有下一次 boot 能改变 active。
// 固定 userData 子目录；IPC 不接受路径、包名、URL 或命令。
import { tm } from '../../shared/i18n/current.ts'
import fs from 'node:fs'
import path from 'node:path'
import { newer, validVersion, type CliUpdateRow, type UpdatableCli } from '../../shared/cliUpdates.ts'

export { newer, validVersion }
export const CLI_IDS: UpdatableCli[] = ['codex', 'claude']
/** 下载进度往界面推的最小间隔：每个数据块都推一次会把渲染层淹掉 */
export const PROGRESS_PUSH_MS = 200
export type StageProgress = (received: number, total?: number) => void
type Saved = Pick<CliUpdateRow, 'enabled' | 'pending' | 'previous' | 'dismissed' | 'closed'> & { active?: string }
interface Dependencies {
  latest(id: UpdatableCli, signal: AbortSignal): Promise<string>
  stage(id: UpdatableCli, version: string, signal: AbortSignal, onProgress?: StageProgress): Promise<void>
  verify(id: UpdatableCli, version: string): string // 仅返回固定版本目录中的已验证可执行文件
  systemVersion(id: UpdatableCli): Promise<string | undefined>
  changed(): void
  now?(): number
}
/** 一次检查怎么跑。download：查到新版要不要接着下；loud：出错要不要显示成「失败」（后台顺手查一下版本号的不显示）；manual：用户自己点的 */
interface RunMode { download: boolean; loud: boolean; manual: boolean }
export class CliUpdateManager {
  private saved: Record<UpdatableCli, Saved> = { codex: { enabled: false }, claude: { enabled: false } }
  private rows: Record<UpdatableCli, CliUpdateRow> = {
    codex: { id: 'codex', enabled: false, phase: 'idle' },
    claude: { id: 'claude', enabled: false, phase: 'idle' }
  }
  private jobs = new Map<UpdatableCli, AbortController>()
  private file: string
  private deps: Dependencies
  constructor(root: string, deps: Dependencies) {
    this.file = path.join(root, 'state.json')
    this.deps = deps
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      for (const id of CLI_IDS) {
        const v = raw?.[id]
        this.saved[id] = { enabled: v?.enabled === true }
        for (const k of ['active', 'pending', 'previous', 'dismissed', 'closed'] as const) {
          if (validVersion(v?.[k])) this.saved[id][k] = v[k]
        }
      }
    } catch { /* 首启/坏文件始终默认关闭 */ }
  }
  private persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved, null, 2), { mode: 0o600 })
    fs.renameSync(`${this.file}.tmp`, this.file)
  }
  snapshot(): CliUpdateRow[] { return CLI_IDS.map(id => ({ ...this.rows[id] })) }
  // 同一软件进程只调用一次；之后 setEnabled/check/rollback 均不会替换运行入口。
  boot(): string[] {
    const bins: string[] = []
    for (const id of CLI_IDS) {
      const s = this.saved[id]
      let error: string | undefined
      if (s.pending) {
        try {
          this.deps.verify(id, s.pending)
          s.previous = s.active
          s.active = s.pending
        } catch { error = tm('errCore.cliUpd.startCheckFailed') }
        delete s.pending
      }
      let activeBin: string | undefined
      if (s.active) {
        try { activeBin = this.deps.verify(id, s.active) }
        catch {
          error = tm('errCore.cliUpd.managedUnavailable')
          s.active = s.previous
          delete s.previous
          try { if (s.active) activeBin = this.deps.verify(id, s.active) } catch { delete s.active }
        }
      }
      if (activeBin) bins.push(path.dirname(activeBin))
      this.rows[id] = { id, enabled: s.enabled, current: s.active, previous: s.previous, dismissed: s.dismissed, closed: s.closed, phase: error ? 'failed' : 'idle', error }
    }
    this.persist()
    return bins
  }
  async refreshVersions(): Promise<void> {
    await Promise.all(CLI_IDS.map(async id => {
      if (!this.rows[id].current) this.rows[id].current = await this.deps.systemVersion(id)
    }))
    this.deps.changed()
  }
  setEnabled(id: UpdatableCli, enabled: boolean): void {
    const old = this.saved[id].enabled
    this.saved[id].enabled = enabled
    try { this.persist() } catch (e) { this.saved[id].enabled = old; throw e }
    this.rows[id].enabled = enabled
    // 关掉自动更新只停后台自己起的那次；用户亲手点的「立即更新」不跟着停
    if (!enabled && !this.rows[id].manual) {
      this.jobs.get(id)?.abort()
      this.jobs.delete(id)
      this.rows[id].phase = this.saved[id].pending ? 'ready' : 'idle'
      delete this.rows[id].error
      delete this.rows[id].progress
    }
    this.deps.changed()
  }
  /** 定期检查 / 用户点「检查更新」。自动更新开着：查到新版接着下载；关着：只查版本号（给通知卡和设置页的「可更新」），不下载。
   *  byUser = 用户点的：出错要说出来；后台顺手查的出错不打扰。 */
  check(id: UpdatableCli, byUser = false): Promise<void> {
    const enabled = this.saved[id].enabled
    return this.run(id, { download: enabled, loud: enabled || byUser, manual: false })
  }
  /** 用户点「立即更新 / 重试」：不看自动更新开关，查到新版就下载。仍然只写 pending，重启后才换。 */
  update(id: UpdatableCli): Promise<void> { return this.run(id, { download: true, loud: true, manual: true }) }
  /** 用户点「取消」：停掉进行中的检查 / 下载（临时目录由下载那边自己清），已知的新版本号留着 */
  cancel(id: UpdatableCli): void {
    const job = this.jobs.get(id)
    if (!job) return
    job.abort(); this.jobs.delete(id)
    const row = this.rows[id]
    row.phase = this.saved[id].pending ? 'ready' : 'idle'
    delete row.error; delete row.progress; delete row.manual
    this.deps.changed()
  }
  /** 用户点「稍后」：这个版本的通知卡不再弹，收进状态列表；forGood = 点了 ✕，状态列表里也不留。都记到盘上，重启也算数 */
  dismiss(id: UpdatableCli, forGood = false): void {
    const version = this.saved[id].pending ?? this.rows[id].latest
    if (!validVersion(version)) return
    const key = forGood ? 'closed' : 'dismissed'
    const old = this.saved[id][key]
    this.saved[id][key] = version
    try { this.persist() } catch (e) { this.saved[id][key] = old; throw e }
    this.rows[id][key] = version
    this.deps.changed()
  }
  private async run(id: UpdatableCli, mode: RunMode): Promise<void> {
    if (this.saved[id].pending || this.jobs.has(id)) return
    const now = this.deps.now ?? Date.now
    const job = new AbortController()
    this.jobs.set(id, job)
    const alive = (): boolean => this.jobs.get(id) === job && !job.signal.aborted
    const row = this.rows[id]
    row.phase = 'checking'; delete row.error; delete row.progress
    if (mode.manual) row.manual = true; else delete row.manual
    this.deps.changed()
    try {
      const current = row.current ?? await this.deps.systemVersion(id)
      if (!alive()) return
      row.current = current
      // 更新不替代首次安装引导。
      if (!current) throw new Error(tm('errCore.cliUpd.notInstalled'))
      const version = await this.deps.latest(id, job.signal)
      if (!alive()) return
      if (!newer(version, current)) { delete row.latest; delete row.manual; row.checkedAt = now(); row.phase = 'idle'; return }
      row.latest = version
      if (!mode.download) { row.phase = 'idle'; return }
      row.phase = 'downloading'; row.progress = { received: 0 }; this.deps.changed()
      let pushed = 0
      await this.deps.stage(id, version, job.signal, (received, total) => {
        if (!alive()) return
        row.progress = total ? { received, total } : { received }
        const t = now()
        if (t - pushed < PROGRESS_PUSH_MS && received !== total) return
        pushed = t; this.deps.changed()
      })
      if (!alive()) return
      this.saved[id].pending = version
      try { this.persist() } catch (e) { delete this.saved[id].pending; throw e }
      row.pending = version; row.phase = 'ready'
      delete row.latest; delete row.progress
    } catch (e) {
      if (!alive()) return
      delete row.progress
      if (!mode.loud) { row.phase = 'idle'; return }
      row.phase = 'failed'
      row.error = e instanceof Error && /abort|timeout/i.test(e.name + e.message)
        ? tm('errCore.cliUpd.timeout')
        : e instanceof Error ? e.message : tm('errCore.cliUpd.failed')
    } finally {
      if (alive()) { this.jobs.delete(id); this.deps.changed() }
    }
  }
  rollback(id: UpdatableCli): void {
    const s = this.saved[id]
    if (!s.previous) return
    this.deps.verify(id, s.previous)
    const old = { ...s }
    s.pending = s.previous; s.enabled = false
    try { this.persist() } catch (e) { this.saved[id] = old; throw e }
    this.jobs.get(id)?.abort(); this.jobs.delete(id)
    Object.assign(this.rows[id], { enabled: false, pending: s.pending, phase: 'ready', error: undefined, progress: undefined, manual: undefined })
    this.deps.changed()
  }
  stop(): void { for (const job of this.jobs.values()) job.abort(); this.jobs.clear() }
}
