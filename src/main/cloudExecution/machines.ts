import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CloudError, parseCloudNode, type CloudNode } from '../../shared/cloudExecution.ts'
import { isMacPath, sshTarget } from '../../shared/cloudMachineSetup.ts'
import {
  machineSlug, parseCloudMachine, parseCloudMachineInput,
  type AiSettingsPatch, type CloudMachine, type CloudMachineProbe, type CloudMachineProject, type CloudMachineView,
} from '../../shared/cloudMachines.ts'

const DIR = 'cloud-machines'
const MARKER = '.migrated'
const LEGACY = 'cloud-execution.json'
const ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/

export class CloudMachineStore {
  private readonly dir: string
  constructor(deps: { dataDir: string }) { this.dir = path.join(deps.dataDir, DIR) }

  private fileOf(id: string): string {
    if (!ID_RE.test(id)) throw new CloudError('configuration')
    return path.join(this.dir, id + '.json')
  }
  private ids(): string[] {
    try {
      return fs.readdirSync(this.dir).filter(n => !n.startsWith('.') && n.endsWith('.json')).map(n => n.slice(0, -5))
    } catch { return [] }
  }
  private readFile(id: string): CloudMachine | undefined {
    try {
      const machine = parseCloudMachine(JSON.parse(fs.readFileSync(this.fileOf(id), 'utf8')))
      return machine.id === id ? machine : undefined
    } catch { return undefined }
  }
  private write(machine: CloudMachine): void {
    fs.mkdirSync(this.dir, { recursive: true })
    const file = this.fileOf(machine.id)
    const temp = file + '.' + randomUUID() + '.tmp'
    try { fs.writeFileSync(temp, JSON.stringify(machine), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file) }
    finally { try { fs.unlinkSync(temp) } catch { /* Already renamed. */ } }
  }
  /** 写入前机器必须存在且可读；坏文件一律不动。 */
  private mutate(id: string, change: (m: CloudMachine) => CloudMachine): CloudMachine {
    const current = this.readFile(id)
    if (!current) throw new CloudError('configuration')
    const next = parseCloudMachine(change(current))
    this.write(next)
    return next
  }

  list(): CloudMachineView[] {
    const views = this.ids().map((id): CloudMachineView => {
      const machine = this.readFile(id)
      if (!machine) return { machine: null, id, status: 'unreadable' }
      const status = machine.disabled ? 'disabled' : !machine.probe ? 'unchecked' : machine.probe.ok ? 'online' : 'offline'
      return { machine, id, status }
    })
    return views.sort((a, b) => (a.machine?.name ?? a.id).localeCompare(b.machine?.name ?? b.id) || a.id.localeCompare(b.id))
  }
  get(id: string): CloudMachine | undefined { return this.readFile(id) }

  save(input: unknown, id?: string): CloudMachine {
    const parsed = parseCloudMachineInput(input)
    if (id === undefined) {
      const slug = machineSlug(parsed.name, new Set(this.ids()))
      const machine: CloudMachine = { schema: 1, id: slug, revision: 1, ...parsed, projects: {}, disabled: false }
      this.write(parseCloudMachine(machine))
      return machine
    }
    return this.mutate(id, m => {
      // 换了连接（别名 / runner / 工作根）上一次检查就不算数了：就绪要重新检查才回来。
      const moved = sshTarget(m.transport) !== sshTarget(parsed.transport) || m.runnerPath !== parsed.runnerPath || m.workRoot !== parsed.workRoot
      const { probe, ...rest } = m
      // 从 Linux 换成 Mac（或反过来）：那边的项目文件夹都在旧系统的路径上，一个也用不了；清掉，下次用到时照常新建。
      if (isMacPath(m.runnerPath) !== isMacPath(parsed.runnerPath)) rest.projects = {}
      return { ...rest, ...parsed, ...(probe && !moved ? { probe } : {}), revision: m.revision + 1 }
    })
  }
  remove(id: string): void { fs.rmSync(this.fileOf(id), { force: true }) }
  setDisabled(id: string, on: boolean): CloudMachine {
    return this.mutate(id, m => {
      const { probe, ...rest } = m
      // 停用作废上一次检查：重新启用后要再检查一次才算就绪（同旧节点停用时丢掉 verifiedRevision）。
      return { ...rest, ...(probe && !on ? { probe } : {}), disabled: on, revision: m.revision + 1 }
    })
  }
  setProbe(id: string, probe: CloudMachineProbe): CloudMachine { return this.mutate(id, m => ({ ...m, probe })) }
  /** 远程 AI 子任务的同意（首次派活时在卡片上同意，remoteTasks.ts）。不加 revision：revision 是隔离命令通道派生节点的身份
   *  （冻结的轮次、手动测试授权都按它核对），AI 同意不改那条通道的任何东西。 */
  setAiConsent(id: string, on: boolean): CloudMachine { return this.mutate(id, m => ({ ...m, consent: { ...m.consent, aiSubtasks: on } })) }
  /** 设置页改远程 AI 的开关 / 权限档 / 时长（patch 已由 parseAiSettingsPatch 校验）。同 setAiConsent 不加 revision：这几样都不属于隔离命令通道，
   *  加了会让冻结了这台机器的本轮与手动测试授权全部失效。 */
  setAiSettings(id: string, patch: AiSettingsPatch): CloudMachine {
    return this.mutate(id, m => ({
      ...m,
      ...(patch.aiPermission !== undefined ? { aiPermission: patch.aiPermission } : {}),
      ...(patch.aiTaskMinutes !== undefined ? { aiTaskMinutes: patch.aiTaskMinutes } : {}),
      ...(patch.aiSubtasks !== undefined ? { consent: { ...m.consent, aiSubtasks: patch.aiSubtasks } } : {}),
    }))
  }
  /** 只有改 / 删已有的那条对应才加 revision；新增一个项目根不加——revision 是整台机器的，加了会让同机其他项目的派生节点
   *  （冻结的轮次、按 revision 存的手动测试授权）全部失效，而它们的对应一个字没变（终审 I5）。 */
  setProject(id: string, root: string, project: CloudMachineProject | null): CloudMachine {
    return this.mutate(id, m => {
      const before = m.projects[root]
      const projects = { ...m.projects }
      if (project) projects[root] = project; else delete projects[root]
      const changed = before !== undefined && (!project || before.path !== project.path || before.createdBy !== project.createdBy)
      return { ...m, projects, revision: m.revision + (changed ? 1 : 0) }
    })
  }
  /** 派生节点本身，不看停用 / 同意——只给视图显示用；能不能用一律走 nodeFor。 */
  machineNode(m: CloudMachine, root: string): CloudNode | undefined {
    const project = m.projects[root]
    if (!project) return undefined
    return {
      id: m.id + '--' + createHash('sha256').update(root).digest('hex').slice(0, 12), revision: m.revision, project: root,
      provider: 'self-hosted', transport: { ...m.transport, runnerPath: m.runnerPath, repo: project.path },
      includeFiles: m.includeFiles, consent: true,
    }
  }
  nodeFor(id: string, root: string): CloudNode | undefined {
    const m = this.readFile(id)
    if (!m || m.disabled || !m.consent.isolatedCommands) return undefined
    return this.machineNode(m, root)
  }
  /** 按机器 id 排（不按名字）：改名不会改变一个项目「第一台」是哪台。 */
  machinesFor(root: string): CloudMachine[] {
    return this.list().flatMap(v => v.machine && !v.machine.disabled && v.machine.projects[root] ? [v.machine] : [])
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  isMigrated(): boolean { return fs.existsSync(path.join(this.dir, MARKER)) }
}

/** 迁移来的机器的工作根：旧仓库公共父目录下的专用子目录 `tavo-work`，不是公共父目录本身（复审 Important 1，方案 a）。
 *  公共父目录常常不属 runner 账号（如 /srv）：安装脚本不许接管它、runner 也不认不属自己的根。旧仓库照旧靠 repos 精确授权
 *  （编辑向导重跑脚本时由 provisionInputFrom 带上），新项目文件夹建在这个子目录里。 */
function workRootOf(repos: string[]): string {
  const parents = repos.map(r => path.posix.dirname(r))
  let common = parents[0].split('/').filter(Boolean)
  for (const p of parents.slice(1)) {
    const parts = p.split('/').filter(Boolean)
    let i = 0
    while (i < common.length && i < parts.length && common[i] === parts[i]) i++
    common = common.slice(0, i)
  }
  // 仓库在顶层（/repo）或父目录没有公共前缀：退到第一个不是 / 的父目录，再不行用 /srv——不能让整次迁移因此作废。
  const base = common.length ? '/' + common.join('/') : parents.find(p => p !== '/') ?? '/srv'
  return path.posix.join(base, 'tavo-work')
}

function atomicWrite(file: string, text: string): void {
  const temp = file + '.' + randomUUID() + '.tmp'
  try { fs.writeFileSync(temp, text, { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file) }
  finally { try { fs.unlinkSync(temp) } catch { /* Already renamed. */ } }
}

export function migrateLegacyNodes(dataDir: string, store: CloudMachineStore): { migrated: number; preferenceMap: Record<string, string> } {
  const none = { migrated: 0, preferenceMap: {} }
  const legacyFile = path.join(dataDir, LEGACY)
  if (store.isMigrated()) return none
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(legacyFile, 'utf8')) } catch { return none }
  if (!Array.isArray(raw)) return none
  const groups = new Map<string, Array<{ node: CloudNode; disabled: boolean }>>()
  for (const entry of raw) {
    let node: CloudNode
    try { node = parseCloudNode((entry as { node?: unknown })?.node) } catch { continue }
    const key = node.transport.alias + '\0' + node.transport.runnerPath
    const list = groups.get(key) ?? []
    list.push({ node, disabled: (entry as { disabled?: unknown }).disabled === true })
    groups.set(key, list)
  }
  if (!groups.size) return none
  // Ids already on disk that a previous partial run did not create are off limits.
  const taken = new Set<string>()
  for (const v of store.list()) {
    const ps = v.machine ? Object.values(v.machine.projects) : []
    if (!(ps.length > 0 && ps.every(p => p.createdBy === 'migrated'))) taken.add(v.id)
  }
  const preferenceMap: Record<string, string> = {}
  const machines: CloudMachine[] = []
  // 同一别名 + runner 的旧节点并成一台时**只许收紧**（终审 I2）：在用的与停用的分成两台（停用的那台照旧停用，
  // 不会因为同机别的项目在用就被带着重新可用）；同步文件取交集（A 的 .env.local 不能因为合并就也导出给 B）。
  const toMachine = (items: Array<{ node: CloudNode; disabled: boolean }>, disabled: boolean): CloudMachine => {
    const first = items[0].node
    const id = machineSlug(first.transport.alias, taken)
    taken.add(id)
    const projects: Record<string, CloudMachineProject> = {}
    for (const { node } of items) projects[node.project] = { path: node.transport.repo, createdBy: 'migrated' }
    const includeFiles = items.slice(1).reduce((common, i) => common.filter(f => i.node.includeFiles.includes(f)), [...new Set(first.includeFiles)])
    for (const { node } of items) preferenceMap[node.id] = id
    return parseCloudMachine({
      schema: 1, id, name: first.transport.alias, revision: 1,
      transport: { kind: 'ssh', alias: first.transport.alias }, runnerPath: first.transport.runnerPath,
      workRoot: workRootOf(items.map(i => i.node.transport.repo)), projects,
      consent: { isolatedCommands: true, aiSubtasks: false },
      includeFiles: includeFiles.sort(), disabled,
    })
  }
  try {
    for (const items of groups.values()) {
      const on = items.filter(i => !i.disabled), off = items.filter(i => i.disabled)
      if (on.length) machines.push(toMachine(on, false))
      if (off.length) machines.push(toMachine(off, true))
    }
  } catch { return none }
  fs.mkdirSync(path.join(dataDir, DIR), { recursive: true })
  for (const m of machines) atomicWrite(path.join(dataDir, DIR, m.id + '.json'), JSON.stringify(m))
  atomicWrite(path.join(dataDir, DIR, MARKER), JSON.stringify({ at: Date.now(), preferenceMap }))
  fs.renameSync(legacyFile, legacyFile + '.pre-machines')
  return { migrated: machines.length, preferenceMap }
}
