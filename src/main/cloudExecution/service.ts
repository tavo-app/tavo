import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  CLOUD_PROTOCOL, CloudError, parseCloudCommand, parseCloudNode, parseCloudResult,
  type CloudBinding, type CloudMachineReason, type CloudNode, type CloudNodeView, type CloudResult, type CloudRunResult, type CloudTurn, type CloudSnapshot, type CloudCancelOutcome
} from '../../shared/cloudExecution.ts'
import { sshTarget } from '../../shared/cloudMachineSetup.ts'
import type { CloudMachine } from '../../shared/cloudMachines.ts'
import type { CloudRpc } from './rpc.ts'
import { CloudMachineStore, migrateLegacyNodes } from './machines.ts'
import { ensureProject, helloReady, helloTaskFields } from './ensureProject.ts'

const JOBS = 'cloud-execution-jobs.json'
/** 手动测试开关：{ [派生节点 id]: 那时的 revision }。节点 revision 一变就失效。 */
const MANUAL = 'cloud-execution-manual.json'
export interface CloudJob {
  evidenceOwner?:string
  binding: CloudBinding
  node: CloudNode
  /** Persist before transport. A lost reply is unknown, never a reason to create another job. */
  state: 'submitting' | 'pending' | 'received' | 'offered'
  fingerprint: string
  result?: CloudResult
  cancelled?: boolean
}
type Push = (project: string, node: Pick<CloudNode, 'transport'>, commit: string) => Promise<void>
interface Dependencies {
  evidenceChanged?:()=>void
  dataDir: string
  /** 机器库；不给就用 dataDir 下的 cloud-machines/。 */
  store?: CloudMachineStore
  /** 把快照指向的那个提交推到机器上这个项目的裸仓库（生产是 provisionPush）。每轮每台机器每个提交推一次，在第一次 submit 之前
   *  ——不论文件夹是刚建的还是早就有（终审 I1：runner 按 SHA `git archive`，远端没有这个提交快照就失败）。不给 = 一律推送失败。 */
  push?: Push
  project: (input: string) => string
  rpc: CloudRpc
  snapshot: (project: string, extra: readonly string[]) => Promise<CloudSnapshot>
  sleep?: (ms: number) => Promise<void>
  /** How long `run()` keeps polling synchronously before handing a still-non-terminal result back to the
   *  model instead of continuing to wait. The worker on the node is already running fully detached from
   *  this call (see runner.py `launch_worker`); this only bounds how long the *model's turn* is blocked.
   *  Tests override it to avoid real delay. Production default is `CLOUD_QUICK_POLL_MS`. */
  quickPollMs?: number
}
/** `machine` = 这一轮的默认机器（关原生 shell）；`mentioned` = 用户 @ 的机器（只让 AI 能用，不关 shell）。 */
export interface CloudSessionPolicy { id: string; cli: string; cwd: string; conversationId?: string; machine: string | null; mentioned: string[]; shell: boolean; writable: boolean; allowed: boolean }
/** 能经原生 MCP tool result 回同一轮、且能真正关掉自己原生 shell 的 adapter 才能开（03b「云执行」护栏）。
 *  加一家要先核实这两条，不是在这里添个字符串就算支持了。 */
export const CLOUD_SUPPORTED_CLIS = new Set(['codex', 'claude', 'omp'])
const terminal = (r?: CloudResult): boolean => !!r && ['completed', 'failed', 'cancelled'].includes(r.state)
/** Most commands finish well inside this window and the model never notices the wait. A longer one comes
 *  back as 'running' here instead of blocking the tool call further; the model is expected to read that
 *  as "still going" and check back later with `execution_status`, not as an error. */
export const CLOUD_QUICK_POLL_MS = 3_000
/** begin() 时每台机器冻结的那一份：项目还没文件夹时没有派生节点，只记连接与就绪。 */
interface FrozenMachine { revision: number; ready: boolean; target: string; runnerPath: string; workRoot: string }
const machineIdOf = (node: CloudNode): string | undefined => /^(.+)--[0-9a-f]{12}$/.exec(node.id)?.[1]
const usable = (m: CloudMachine | undefined): m is CloudMachine => !!m && !m.disabled && m.consent.isolatedCommands

/** 原子写、0600（本模块的账本与 remoteTasks.ts 的子任务账本共用）。 */
export function atomicWrite(dir: string, name: string, value: unknown): void {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  const temp = file + '.' + randomUUID() + '.tmp'
  try { fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file) }
  finally { try { fs.unlinkSync(temp) } catch { /* Already renamed. */ } }
}
function readGrants(dir: string): Record<string, number> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, MANUAL), 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => Number.isInteger(e[1])))
  } catch { return {} } // 读不了 = 一个都没开（只会少授权）
}

/** 启动时一次：旧的按项目节点并进机器库（machines.ts），旧手动测试开关只对「revision 正好等于新机器 revision」的节点带过来。 */
export function migrateLegacyCloud(dataDir: string, store: CloudMachineStore): void {
  let legacy: unknown
  try { legacy = JSON.parse(fs.readFileSync(path.join(dataDir, 'cloud-execution.json'), 'utf8')) } catch { legacy = undefined }
  const { preferenceMap } = migrateLegacyNodes(dataDir, store)
  if (!Array.isArray(legacy) || Object.keys(preferenceMap).length === 0) return
  const grants = readGrants(dataDir)
  let changed = false
  for (const entry of legacy as Array<{ node?: unknown; manualRevision?: unknown }>) {
    let node: CloudNode
    try { node = parseCloudNode(entry?.node) } catch { continue }
    const machine = preferenceMap[node.id] ? store.get(preferenceMap[node.id]) : undefined
    const derived = machine ? store.machineNode(machine, node.project) : undefined
    if (!derived || entry.manualRevision !== node.revision || node.revision !== derived.revision) continue
    grants[derived.id] = derived.revision; changed = true
  }
  if (changed) atomicWrite(dataDir, MANUAL, grants)
}

export class CloudExecutionService {
  private jobs: CloudJob[] = []
  private turns = new Map<string, CloudTurn>()
  private frozen = new WeakMap<CloudTurn, Map<string, FrozenMachine>>()
  /** `${generation}\0${machineId}`：本轮里被撤销的机器。重新启用不复活。 */
  private revoked = new Set<string>()
  private sessionOwners = new Map<string, string>()
  private inFlight = new Map<string, Promise<CloudResult>>()
  private cancelling = new Map<string, Promise<CloudCancelOutcome>>()
  private ensuring = new Map<string, { promise: Promise<{ node: CloudNode; created: boolean }>; reported: boolean }>()
  /** 本轮已推（或正在推）的 `${机器id}\0${提交}` → 那次推送。 */
  private pushed = new WeakMap<CloudTurn, Map<string, Promise<void>>>()
  private corrupt = false
  private sleep: (ms: number) => Promise<void>
  private readonly quickPollMs: number
  private readonly deps: Dependencies
  /** 机器库本身（会话层算 @ 名字、给 AI 列机器、校验默认机器时读它；只有这一份，别另建）。 */
  readonly store: CloudMachineStore
  private readonly push: Push
  constructor(deps: Dependencies) {
    this.deps = deps
    this.store = deps.store ?? new CloudMachineStore({ dataDir: deps.dataDir })
    this.push = deps.push ?? (async () => { throw new CloudError('configuration') })
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.quickPollMs = deps.quickPollMs ?? CLOUD_QUICK_POLL_MS
    try {
      const jobs = this.read(JOBS)
      if (jobs !== undefined) {
        if (!Array.isArray(jobs) || jobs.length > 1000) throw new Error()
        this.jobs = jobs.map((job: CloudJob) => {
          if (!job.binding || !/^[a-f0-9]{64}$/.test(job.binding.jobId) || typeof job.binding.conversationId !== 'string' ||
              !['submitting', 'pending', 'received', 'offered'].includes(job.state) || typeof job.fingerprint !== 'string') throw new Error()
          const node = parseCloudNode(job.node)
          if (job.result) parseCloudResult(job.result, job.binding)
          return { ...job, node }
        })
      }
    } catch { this.corrupt = true; this.jobs = [] }
  }
  private read(name: string): unknown {
    try { return JSON.parse(fs.readFileSync(path.join(this.deps.dataDir, name), 'utf8')) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error }
  }
  private write(name: string, value: unknown): void {
    if (this.corrupt) throw new CloudError('configuration')
    atomicWrite(this.deps.dataDir, name, value)
  }
  /** 不指定机器时：这个项目有对应的第一台未停用机器；都停用了就拿第一台停用的（只为显示「已停用」）。 */
  private pickMachine(root: string): CloudMachine | undefined {
    return this.store.machinesFor(root)[0] ?? this.store.list().map(v => v.machine).filter((m): m is CloudMachine => !!m?.projects[root])
      .sort((a, b) => a.id.localeCompare(b.id))[0]
  }
  /** 旧开关（cloudPreferred）的过渡口径：这个项目的第一台机器；Task 5 换成按对话选机器。 */
  firstMachineFor(project: string): string | null { return this.store.machinesFor(this.deps.project(project))[0]?.id ?? null }
  view(project: string, machineId?: string): CloudNodeView {
    if (this.corrupt) return { node: null, ready: false, error: 'configuration' }
    const root = this.deps.project(project)
    const machine = machineId !== undefined ? this.store.get(machineId) : this.pickMachine(root)
    const node = machine ? this.store.machineNode(machine, root) : undefined
    if (!machine || !node) return { node: null, ready: false }
    return { node, ready: usable(machine) && machine.probe?.ok === true, ...(machine.disabled ? { disabled: true } : {}) }
  }
  /** 节点（id + revision）仍是那台机器此刻派生出来的那个，且就绪。 */
  private current_(node: CloudNode): { machine: CloudMachine; ready: boolean } | undefined {
    const id = machineIdOf(node)
    const machine = id ? this.store.get(id) : undefined
    const derived = machine ? this.store.machineNode(machine, node.project) : undefined
    if (!machine || !derived || derived.id !== node.id || derived.revision !== node.revision) return undefined
    return { machine, ready: usable(machine) && machine.probe?.ok === true }
  }
  manualEnabled(node: CloudNode): boolean {
    if (this.corrupt || readGrants(this.deps.dataDir)[node.id] !== node.revision) return false
    return this.current_(node)?.ready === true
  }
  setManualEnabled(node: CloudNode, on: boolean): void {
    const current = this.current_(node)
    if (!current || on && !current.ready) throw new CloudError('policy')
    const grants = readGrants(this.deps.dataDir)
    if (on) grants[node.id] = node.revision; else delete grants[node.id]
    this.write(MANUAL, grants)
  }
  async probeMachine(id: string, root: string): Promise<CloudNodeView> {
    const machine = this.store.get(id)
    if (!machine) throw new CloudError('not-ready')
    if (machine.disabled) throw new CloudError('policy')
    const node = this.store.machineNode(machine, root)
    if (!node) throw new CloudError('not-ready')
    const unchanged = (): boolean => { const now = this.store.get(id); return !!now && !now.disabled && now.revision === machine.revision }
    let response: Record<string, unknown> | null
    try { response = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello' }) as Record<string, unknown> | null }
    catch (error) {
      if (unchanged()) this.store.setProbe(id, { at: Date.now(), ok: false, error: error instanceof CloudError ? error.code : 'transport' })
      throw error
    }
    // 探测途中停用 / 改了配置：这次结果不算数，也不能替新配置作证。
    if (!unchanged()) throw new CloudError('configuration')
    const ok = helloReady(response)
    const os = typeof response?.os === 'string' && response.os ? response.os.slice(0, 200) : undefined
    this.store.setProbe(id, { at: Date.now(), ok, ...(os ? { os } : {}), ...(ok ? {} : { error: 'unsupported' as const }), ...helloTaskFields(response) })
    return { ...this.view(root, id), ...(!ok ? { error: 'unsupported' as const } : {}) }
  }
  /** 这台机器上有没结束的任务（派生节点 id = `${机器id}--<12 位哈希>`）。删除机器前用。 */
  hasPendingOnMachine(id: string): boolean { return this.jobs.some(j => !terminal(j.result) && machineIdOf(j.node) === id) }
  /** 停用一台机器：所有冻结了它的轮次里这台立即撤销（重新启用也不复活）；已受理的任务照旧可查可取消。 */
  disableMachine(id: string): void {
    // 冻结了它的轮次，以及把它当默认 / @ 了它的轮次（远程 AI 子任务按后者认机器）
    for (const turn of this.turns.values()) if (this.frozen.get(turn)?.has(id) || turn.defaultMachine === id || turn.mentioned?.includes(id)) this.revoked.add(turn.generation + '\0' + id)
    this.store.setDisabled(id, true)
  }
  /** Called only at actual CLI dispatch, not at the earlier renderer click/queue time. */
  begin(policy: CloudSessionPolicy): CloudTurn | undefined {
    const previous = this.turns.get(policy.id)
    if (previous) for (const key of this.revoked) if (key.startsWith(previous.generation + '\0')) this.revoked.delete(key)
    this.turns.delete(policy.id)
    if (policy.conversationId) this.sessionOwners.set(policy.id, policy.conversationId)
    else this.sessionOwners.delete(policy.id)
    const mentioned = [...new Set(Array.isArray(policy.mentioned) ? policy.mentioned : [])].filter(id => typeof id === 'string' && id !== policy.machine)
    // 没有默认机器 = 原生 shell 开着：未决的旧任务挡住这一轮，同本机轮（不能在本机并行重跑）。
    // ac-N ids can be reused after app restart. Only native thread identity authorizes recovery.
    if (policy.machine === null && policy.conversationId && this.jobs.some(j => !terminal(j.result) &&
      j.binding.conversationId === policy.conversationId)) throw new CloudError('pending')
    if (policy.machine === null && mentioned.length === 0) return undefined
    if (!CLOUD_SUPPORTED_CLIS.has(policy.cli) || !policy.allowed) throw new CloudError('unsupported')
    if (!policy.shell) throw new CloudError('policy')
    if (this.corrupt) throw new CloudError('not-ready')
    const root = this.deps.project(policy.cwd)
    if (policy.machine !== null) {
      const machine = this.store.get(policy.machine)
      if (!machine) throw new CloudError('not-ready')
      // 两条通道各自同意：只开了 AI 子任务的默认机器也开这一轮（远程 AI 子任务用），但不进隔离命令的冻结，execution_run 照旧拒。
      if (machine.disabled || (!machine.consent.isolatedCommands && !machine.consent.aiSubtasks)) throw new CloudError('policy')
      if (machine.probe?.ok !== true) throw new CloudError('not-ready')
    }
    const frozen = new Map<string, FrozenMachine>()
    const nodes: Record<string, CloudNode> = {}
    for (const id of [policy.machine, ...mentioned]) {
      const machine = id === null ? undefined : this.store.get(id)
      if (!usable(machine)) continue // @ 了停用 / 不存在 / 没同意的机器：不冻结，run 指向它就是 policy
      frozen.set(machine.id, { revision: machine.revision, ready: machine.probe?.ok === true, target: sshTarget(machine.transport), runnerPath: machine.runnerPath, workRoot: machine.workRoot })
      const node = this.store.nodeFor(machine.id, root)
      if (node) nodes[machine.id] = structuredClone(node)
    }
    // 一台都没冻结，但点了（默认或 @）一台存在且没停用的机器：照样开这一轮（冻结为空），远程 AI 子任务能在那台上问同意 / 派活
    const selected = (id: string | null): boolean => { const m = id === null ? undefined : this.store.get(id); return !!m && !m.disabled }
    if (frozen.size === 0 && !selected(policy.machine) && !mentioned.some(selected)) return undefined
    const turn: CloudTurn = { sessionId: policy.id, generation: randomUUID(), turnId: randomUUID(), project: root, writable: policy.writable,
      nodes, defaultMachine: policy.machine, mentioned, shellOff: policy.machine !== null }
    this.frozen.set(turn, frozen)
    this.turns.set(policy.id, turn)
    return turn
  }
  enabled(sessionId?: string): boolean { return !!sessionId && this.turns.has(sessionId) }
  /** 远程 AI 子任务派活用的本轮（第二期）：同 run() 的会话 / 原生对话归属校验，不对就 policy。 */
  currentTurn(sessionId: string, conversationId: string): CloudTurn { return this.current(sessionId, conversationId) }
  private current(sessionId: string, conversationId: string): CloudTurn {
    const turn = this.turns.get(sessionId)
    if (!turn || !conversationId || !/^[\w:.-]{1,180}$/.test(conversationId)) throw new CloudError('policy')
    const owner = this.sessionOwners.get(sessionId)
    if (owner && owner !== conversationId) throw new CloudError('policy')
    this.sessionOwners.set(sessionId, conversationId)
    return turn
  }
  /** 本轮撤销了这台、或它此刻已删 / 停用 / 撤回同意 → 不再外发。 */
  private authorize(turn: CloudTurn, machineId: string): void {
    if (this.revoked.has(turn.generation + '\0' + machineId) || !usable(this.store.get(machineId))) throw new CloudError('policy')
  }
  private persist(): void { this.write(JOBS, this.jobs) }
  private update(job: CloudJob, raw: unknown): CloudResult {
    const result = parseCloudResult(raw, job.binding)
    if (job.result && result.seq < job.result.seq) throw new CloudError('protocol')
    if (terminal(job.result) && JSON.stringify(job.result) !== JSON.stringify(result)) throw new CloudError('protocol')
    if (job.result && JSON.stringify(job.result) === JSON.stringify(result)) return job.result
    job.result = result; job.state = terminal(result) ? 'received' : 'pending'; this.persist(); if(job.evidenceOwner)this.deps.evidenceChanged?.()
    return result
  }
  hasCommandEvidence():boolean{return !this.corrupt&&this.jobs.some(j=>!!j.evidenceOwner)}
  commandEvidence(project:string, owner?:string):import('../../shared/manualCloudTests.ts').CloudCommandEvidence[] {
    if(!owner||this.corrupt)return []
    return this.jobs.filter(j=>j.node.project===project&&j.evidenceOwner===owner).map(j=>({
      id:j.binding.jobId,state:j.result?.state??'unknown',exitCode:j.result?.exitCode
    }))
  }
  /** 项目在这台机器上还没文件夹：建一次（同机器同项目并发共用一次），建好的节点冻结进本轮。 */
  /** 冻结之后换了连接 / 停用 / 撤销：本轮不按新配置建文件夹、也不往新地址外发。建文件夹、推代码之前都调。 */
  private frozenGuard(turn: CloudTurn, machineId: string, frozen: FrozenMachine): () => void {
    return () => {
      this.authorize(turn, machineId)
      const live = this.store.get(machineId)
      if (!live || sshTarget(live.transport) !== frozen.target || live.runnerPath !== frozen.runnerPath || live.workRoot !== frozen.workRoot) throw new CloudError('policy')
    }
  }
  /** 每轮、每台机器、每个提交推一次（同一轮并发的调用共用这一次；失败的不留，下一次调用再推）。
   *  只走原来那条已信任别名的 git push，推到 TAVO 专用的 `refs/eas-cloud/<提交>`，不 force、不碰用户分支（provisionPush.ts）。
   *  推往**本轮冻结的那个节点**（和 submit 同一个目标），所以只查撤销 / 停用 / 撤回同意，不像建文件夹那样拦「连接改了」——
   *  档案中途改了，本轮照旧用冻结的那份（同 submit）。 */
  private pushFor(turn: CloudTurn, machineId: string, node: CloudNode, commit: string): Promise<void> {
    let pushes = this.pushed.get(turn)
    if (!pushes) this.pushed.set(turn, pushes = new Map())
    const key = machineId + '\0' + commit
    const existing = pushes.get(key)
    if (existing) return existing
    const pushing = (async () => {
      this.authorize(turn, machineId)
      try { await this.push(turn.project, node, commit) }
      catch (error) { throw error instanceof CloudError && error.code === 'cancelled' ? error : new CloudError('transport', 'push-failed') }
    })()
    pushes.set(key, pushing)
    pushing.catch(() => { if (pushes.get(key) === pushing) pushes.delete(key) })
    return pushing
  }
  private notFrozenReason(id: string): CloudMachineReason | undefined {
    let m: CloudMachine | undefined
    try { m = this.store.get(id) } catch { return undefined }
    return !m ? 'machine-deleted' : m.disabled ? 'machine-disabled' : !m.consent.isolatedCommands ? 'machine-no-consent' : undefined
  }
  /** 远程 AI 子任务（remoteTasks.ts）用：本轮仍是这个会话的当前轮（否则 cancelled），这台没在本轮被撤销（停用过就不复活，否则 policy）。
   *  不看隔离命令同意、也不要求冻结——AI 子任务按「默认 + @」认机器、看自己的同意（两条通道各自同意）。 */
  turnAllows(turn: CloudTurn, machineId: string): void {
    if (this.turns.get(turn.sessionId) !== turn) throw new CloudError('cancelled')
    if (this.revoked.has(turn.generation + '\0' + machineId)) throw new CloudError('policy')
  }
  /** 同机器同项目并发的建文件夹共用一次（隔离命令与 AI 子任务两条路都走这里）。 */
  private ensureShared(turn: CloudTurn, machineId: string, start: () => Promise<{ node: CloudNode; created: boolean }>): { entry: { promise: Promise<{ node: CloudNode; created: boolean }>; reported: boolean }; mine: boolean } {
    const key = machineId + '\0' + turn.project
    const existing = this.ensuring.get(key)
    if (existing) return { entry: existing, mine: false }
    const created = { promise: start(), reported: false }
    this.ensuring.set(key, created)
    created.promise.finally(() => { if (this.ensuring.get(key) === created) this.ensuring.delete(key) }).catch(() => {})
    return { entry: created, mine: true }
  }
  /** 远程 AI 子任务用：这台机器上这个项目的节点，没文件夹就建（ensureProject 按 AI 子任务同意把关，不看隔离命令同意）。
   *  不写进本轮冻结的 nodes、不占「本轮已报告」：同时在建的 run() 照旧报告；这次自己建的，folderCreated 由子任务结果带回（修复轮 1 第 3 条）。 */
  async ensureTaskProject(turn: CloudTurn, machineId: string, guard: () => void): Promise<{ node: CloudNode; folderCreated?: string }> {
    guard()
    const { entry, mine } = this.ensureShared(turn, machineId, () => ensureProject(this.store, machineId, turn.project, { rpc: this.deps.rpc, guard, consent: 'aiSubtasks' }))
    const result = await entry.promise
    return { node: result.node, ...(result.created && (mine || !entry.reported) ? { folderCreated: result.node.transport.repo } : {}) }
  }
  private async ensureFor(turn: CloudTurn, machineId: string, frozen: FrozenMachine): Promise<{ node: CloudNode; folderCreated?: string }> {
    const guard = this.frozenGuard(turn, machineId, frozen) // ensureProject 在每次往远端写之前都再调一次
    guard()
    const { entry } = this.ensureShared(turn, machineId, () => ensureProject(this.store, machineId, turn.project, { rpc: this.deps.rpc, guard }))
    const result = await entry.promise
    let folderCreated: string | undefined
    if (result.created && !entry.reported) { entry.reported = true; folderCreated = result.node.transport.repo }
    return { node: result.node, ...(folderCreated ? { folderCreated } : {}) }
  }
  /** 机器 id 与（只本轮首次自动建时）远程路径只附在返回值上，不写进任务账本。 */
  private async offer(waiting: Promise<CloudResult>, machine: string, folderCreated?: string): Promise<CloudRunResult> {
    const result = await waiting
    return { ...result, machine, ...(folderCreated ? { folderCreated } : {}) }
  }
  async run(sessionId: string, conversationId: string, toolCallId: string, raw: unknown, evidenceOwner?:string): Promise<CloudRunResult> {
    const turn = this.current(sessionId, conversationId)
    if (!/^[\w:.-]{1,180}$/.test(toolCallId)) throw new CloudError('protocol')
    const command = parseCloudCommand(raw)
    const frozen = this.frozen.get(turn) ?? new Map<string, FrozenMachine>()
    // 不写 machine：默认机器；只 @ 了一台时就是那台；只 @ 了几台而没默认 → 模型必须说清楚。
    const target = command.machine ?? turn.defaultMachine ?? (frozen.size === 1 ? [...frozen.keys()][0] : undefined)
    if (!target) throw new CloudError('protocol')
    const machine = frozen.get(target)
    // 没冻结 = 本轮开轮时它就不能跑隔离命令（删了 / 停用 / 没同意）：带机器专用原因，同以前在开轮时被拒那句
    if (!machine) throw new CloudError('policy', this.notFrozenReason(target))
    const fingerprint = 'call-v2:' + createHash('sha256').update(JSON.stringify(command)).digest('hex')
    const original = (): CloudJob | undefined => {
      const job = this.jobs.find(j => j.binding.conversationId === conversationId && j.binding.generation === turn.generation &&
        j.binding.turnId === turn.turnId && j.binding.toolCallId === toolCallId)
      if (job && job.fingerprint !== fingerprint) throw new CloudError('protocol')
      return job
    }
    const replay = original()
    if (replay) return this.offer(this.wait(replay, turn), target)
    this.authorize(turn, target)
    if (!machine.ready) throw new CloudError('not-ready')
    // Unknown prior accepts block *all* new submissions in this native conversation.
    const existing = this.jobs.find(j => j.binding.conversationId === conversationId && !terminal(j.result))
    if (existing) throw new CloudError('pending')
    let folderCreated: string | undefined
    if (!turn.nodes[target]) {
      const ensured = await this.ensureFor(turn, target, machine)
      if (this.turns.get(sessionId) !== turn) throw new CloudError('cancelled')
      this.authorize(turn, target)
      turn.nodes[target] ??= structuredClone(ensured.node)
      folderCreated = ensured.folderCreated
    }
    const node = turn.nodes[target]
    const snapshot = await this.deps.snapshot(turn.project, node.includeFiles)
    if (this.turns.get(sessionId) !== turn) throw new CloudError('cancelled')
    // 快照指向的那个提交先推上去（终审 I1）：已有对应的项目也要——本机之后的提交 / rebase / 换分支远端都没有，runner 按 SHA 取不到。
    // 必须排在下面「再看一次重放 / 未决」那段同步检查之前：那段到 jobs.push 之间不能再有 await。
    await this.pushFor(turn, target, node, snapshot.head)
    if (this.turns.get(sessionId) !== turn) throw new CloudError('cancelled')
    this.authorize(turn, target)
    // Another tools/call may have completed snapshotting while this one awaited Git.
    const concurrentReplay = original()
    if (concurrentReplay) return this.offer(this.wait(concurrentReplay, turn), target, folderCreated)
    if (this.jobs.some(j => j.binding.conversationId === conversationId && !terminal(j.result))) throw new CloudError('pending')
    if (this.jobs.length >= 1000) throw new CloudError('pending') // Never evict an unresolved acceptance.
    const binding: CloudBinding = { sessionId, conversationId, generation: turn.generation, turnId: turn.turnId, toolCallId,
      jobId: createHash('sha256').update(randomUUID()).digest('hex'), nodeId: node.id, policyRevision: node.revision, snapshotDigest: snapshot.digest }
    const job: CloudJob = { binding, node, state: 'submitting', fingerprint, evidenceOwner }
    this.jobs.push(job); this.persist(); if(evidenceOwner)this.deps.evidenceChanged?.() // Durable id exists before the first byte leaves this machine.
    try {
      this.update(job, await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'submit', binding, snapshot,
        command: command.command, seconds: command.seconds, writable: turn.writable }))
    } catch {
      // Do NOT retry submit, fall back locally or invent another job id.
      job.state = 'pending'; this.persist()
    }
    if (job.cancelled) {
      // Stop may have reached the node before submit was committed; cancel the same id again.
      try { this.update(job, await this.deps.rpc(job.node, { protocol: CLOUD_PROTOCOL, action: 'cancel', jobId: job.binding.jobId })) }
      catch { /* Unknown termination is retained, never converted into success. */ }
    }
    return this.offer(this.wait(job, turn), target, folderCreated)
  }
  private wait(job: CloudJob, turn: CloudTurn): Promise<CloudResult> {
    const key = job.binding.jobId
    const existing = this.inFlight.get(key)
    if (existing) return existing
    const waiting = this.poll(job, turn).finally(() => { this.inFlight.delete(key) })
    this.inFlight.set(key, waiting)
    return waiting
  }
  private async poll(job: CloudJob, turn: CloudTurn): Promise<CloudResult> {
    // Only the *model's wait* is bounded here (quickPollMs). The worker itself already runs detached on
    // the node regardless of whether anyone is still polling; a still-running job is a normal return, not
    // a timeout. `execution_status` (service.status) reads the same job later with no deadline of its own.
    // Always checks at least once per call — cheap, catches an already-finished fast command, and means a
    // replay of the same tool call never hands back a result staler than what the node reports right now.
    const end = Date.now() + this.quickPollMs
    for (;;) {
      if (this.turns.get(turn.sessionId) !== turn || job.cancelled) throw new CloudError('cancelled')
      if (terminal(job.result)) {
        if (job.state !== 'offered') { job.state = 'offered'; this.persist() }
        return job.result!
      }
      try { this.update(job, await this.deps.rpc(job.node, { protocol: CLOUD_PROTOCOL, action: 'status', jobId: job.binding.jobId })) }
      catch { throw new CloudError('unknown') }
      if (terminal(job.result)) continue // Loop head returns it with job.state set to 'offered'.
      if (Date.now() >= end) return job.result! // update() just set it unconditionally above.
      await this.sleep(1000)
    }
  }
  async status(sessionId: string, conversationId: string): Promise<CloudResult[]> {
    const turn = this.current(sessionId, conversationId)
    const jobs = this.jobs.filter(j => j.binding.conversationId === conversationId && j.node.project === turn.project)
    const results: CloudResult[] = []
    for (const job of jobs.slice(-20)) {
      if (!terminal(job.result)) {
        try { this.update(job, await this.deps.rpc(job.node, { protocol: CLOUD_PROTOCOL, action: 'status', jobId: job.binding.jobId })) }
        catch { throw new CloudError('unknown') }
      }
      if (job.result) results.push(job.result)
    }
    return results
  }
  /** Background sweep across every configured project/node, for a desktop "it's done" notification — not
   *  scoped to one model's wait like `poll`. Best-effort per job: one unreachable
   *  node never stops checking the others. Returns only the jobs that turned terminal during *this* call. */
  async pollPendingJobs(): Promise<CloudJob[]> {
    const finished: CloudJob[] = []
    for (const job of this.jobs.filter(j => !terminal(j.result))) {
      try { this.update(job, await this.deps.rpc(job.node, { protocol: CLOUD_PROTOCOL, action: 'status', jobId: job.binding.jobId })) }
      catch { continue }
      if (terminal(job.result)) finished.push(job)
    }
    return finished
  }
  private async cancelAndConfirm(job: CloudJob): Promise<boolean> {
    const controller = new AbortController()
    let onAbort!: () => void
    const interrupted = new Promise<never>((_resolve, reject) => { onAbort = () => reject(new CloudError('cancelled')); controller.signal.addEventListener('abort', onAbort, { once: true }) })
    const timer = setTimeout(() => controller.abort(), 6000)
    try {
      let action = 'cancel'
      for (let i = 0; i < 8; i++) {
        if (terminal(job.result)) return true
        const raw = await Promise.race([this.deps.rpc(job.node, { protocol: CLOUD_PROTOCOL, action, jobId: job.binding.jobId }, controller.signal), interrupted])
        if (!(raw as { absent?: boolean })?.absent) {
          this.update(job, raw)
          if (terminal(job.result)) return true
          action = 'status'
        } else action = 'cancel' // An in-flight submit may not have committed yet. Never repeat submit.
        await this.sleep(150)
      }
      return false
    } catch { return terminal(job.result) }
    finally { clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort) }
  }
  cancel(sessionId: string): Promise<CloudCancelOutcome> | undefined {
    const owner = this.sessionOwners.get(sessionId)
    const pending = owner ? this.jobs.filter(j => j.binding.conversationId === owner && !terminal(j.result)) : []
    this.turns.delete(sessionId)
    const existing = owner ? this.cancelling.get(owner) : undefined
    if (existing) return existing
    if (!owner || pending.length === 0) return undefined
    for (const job of pending) {
      job.cancelled = true
    }
    this.persist()
    const confirmation = Promise.all(pending.map(job => this.cancelAndConfirm(job)))
      .then(results => results.every(Boolean) ? 'confirmed' as const : 'unconfirmed' as const)
      .finally(() => { this.cancelling.delete(owner) })
    this.cancelling.set(owner, confirmation)
    return confirmation
  }
}
