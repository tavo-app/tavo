import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { CLOUD_PROTOCOL, CloudError, type CloudMachineReason, type CloudNode, type CloudTurn } from '../../shared/cloudExecution.ts'
import { sshTarget } from '../../shared/cloudMachineSetup.ts'
import type { CloudMachine, CloudMachineProbe } from '../../shared/cloudMachines.ts'
import {
  REMOTE_CLIS, parseRemoteTaskStart, taskShortName,
  type RemoteCli, type RemoteTask, type RemoteTaskError, type RemoteTaskResult, type RemoteTaskState,
} from '../../shared/cloudTasks.ts'
import type { CardSpec } from '../../shared/chatCard.ts'
import { readableCliLines } from '../../shared/cliEventText.ts'
import { tm } from '../../shared/i18n/current.ts'
import type { CloudRpc } from './rpc.ts'
import type { CloudMachineStore } from './machines.ts'
import type { CloudExecutionService } from './service.ts'
import { atomicWrite } from './service.ts'
import { helloReady, helloTaskFields, taskReady } from './ensureProject.ts'

/** 远程 AI 子任务服务（第二期）：账本、派活、查状态、停、丢弃、后台轮询。
 *  派活顺序：解析 → 定机器（必须在本轮冻结里）→ 停用 / 删了 / 没同意隔离命令 → AI 子任务同意（没开就当场问一次）
 *  → 实时 hello（runner 太旧 / CLI 没装 / 没登录）→ 本机账本里这台在跑的 ≥ 2 → 合成基线 → 推基线 → 落账 → task_start。
 *  同一 toolCallId 重放返回同一个任务，绝不二次派活；task_start 回复丢了 = 状态未知，留在 starting 等 poll 核对，不重发。 */

const LEDGER = 'cloud-remote-tasks.json'
const LEDGER_MAX = 500
/** 同一台机器同时最多这么多个在跑（runner 那边也是 2，本机先拦）。 */
export const REMOTE_TASK_MAX_PER_MACHINE = 2
const TAIL_MAX = 20
const LINE_MAX = 400
const ID_RE = /^[\w:.-]{1,180}$/
const TASK_ID_RE = /^[0-9a-f]{32}$/
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const STATES: readonly RemoteTaskState[] = ['starting', 'running', 'completed', 'failed', 'cancelled']
const ERRORS: readonly RemoteTaskError[] = ['cli-missing', 'cli-signed-out', 'cli-failed', 'timeout', 'interrupted', 'capacity', 'branch-exists', 'abandoned']
const CLI_LABEL: Record<RemoteCli, string> = { claude: 'Claude Code', codex: 'Codex' }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const terminal = (s: RemoteTaskState): boolean => s === 'completed' || s === 'failed' || s === 'cancelled'
const live = (t: RemoteTask): boolean => !terminal(t.state) && !t.discarded

type ConsentAnswer = 'agree' | 'decline' | 'unshown'
/** 账本里多存两样，都不对外：参数指纹（同一 toolCallId 换了参数重放 = protocol，不当成同一个任务）；
 *  cancelRequested = 开工请求在途时有人按了停——落盘，开工回复丢了 / 认不出 / 应用重启后，poll 第一次看到它还活着就补发 task_cancel。 */
type LedgerTask = RemoteTask & { fingerprint: string; cancelRequested?: boolean }
/** start 的返回：这次派活顺带在那台机器上建了项目文件夹时，带上远程路径（不进账本，重放不再报）。 */
export type RemoteTaskStarted = RemoteTask & { folderCreated?: string }

export interface RemoteTaskDeps {
  dataDir: string
  store: CloudMachineStore
  /** 第一期的轮次：本轮还算不算数 / 这台撤没撤销；项目节点（没文件夹就建，与隔离命令共用同一次建、按 AI 同意把关）。 */
  turns: Pick<CloudExecutionService, 'turnAllows' | 'ensureTaskProject'>
  rpc: CloudRpc
  /** 生产是 provisionPush：把基线提交推到那台机器上这个项目的裸仓库。 */
  push: (project: string, node: Pick<CloudNode, 'transport'>, commit: string) => Promise<void>
  /** 生产是 createTaskBase。 */
  taskBase: (project: string, includeFiles: readonly string[]) => Promise<{ base: string; head: string }>
  now?: () => number
}

const reasonError = (code: ConstructorParameters<typeof CloudError>[0], reason: CloudMachineReason): CloudError => new CloudError(code, reason)

function cleanLines(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((x): x is string => typeof x === 'string').slice(-TAIL_MAX).map(x => x.slice(0, LINE_MAX))
}
function parseResult(raw: unknown): RemoteTaskResult | undefined {
  if (!isObj(raw)) return undefined
  const stat = isObj(raw.diffStat) ? raw.diffStat : {}
  const count = (v: unknown): number => Number.isInteger(v) && Number(v) >= 0 ? Number(v) : 0
  const result: RemoteTaskResult = {
    summary: typeof raw.summary === 'string' ? raw.summary.slice(0, 8000) : '',
    changedFiles: Array.isArray(raw.changedFiles) ? raw.changedFiles.filter((x): x is string => typeof x === 'string').slice(0, 2000).map(x => x.slice(0, 1000)) : [],
    diffStat: { files: count(stat.files), insertions: count(stat.insertions), deletions: count(stat.deletions) },
    exitCode: Number.isInteger(raw.exitCode) ? Number(raw.exitCode) : null,
  }
  if (typeof raw.error === 'string' && (ERRORS as readonly string[]).includes(raw.error)) result.error = raw.error as RemoteTaskError
  return result
}
function parseLedgerTask(raw: unknown): LedgerTask {
  const bad = (): never => { throw new Error('ledger') }
  if (!isObj(raw)) return bad()
  const r = raw
  const str = (k: string): string => typeof r[k] === 'string' ? r[k] as string : bad()
  if (!TASK_ID_RE.test(str('taskId')) || !COMMIT_RE.test(str('base')) || !str('branch').startsWith('tavo/')) return bad()
  for (const k of ['machineId', 'project', 'sessionId', 'conversationId', 'toolCallId', 'title', 'fingerprint']) str(k)
  if (!(REMOTE_CLIS as readonly unknown[]).includes(r.cli) || !(STATES as readonly unknown[]).includes(r.state)) return bad()
  if (typeof r.startedAt !== 'number' || !Array.isArray(r.tail)) return bad()
  const task: LedgerTask = {
    taskId: str('taskId'), machineId: str('machineId'), project: str('project'), sessionId: str('sessionId'), conversationId: str('conversationId'),
    toolCallId: str('toolCallId'), title: str('title'), cli: r.cli as RemoteCli, branch: str('branch'), base: str('base'),
    state: r.state as RemoteTaskState, startedAt: r.startedAt, tail: cleanLines(r.tail), fingerprint: str('fingerprint'),
  }
  if (typeof r.endedAt === 'number') task.endedAt = r.endedAt
  if (r.result !== undefined) task.result = parseResult(r.result) ?? bad()
  if (isObj(r.pulled) && typeof r.pulled.at === 'number') task.pulled = { at: r.pulled.at }
  if (r.discarded === true) task.discarded = true
  if (r.cancelRequested === true) task.cancelRequested = true
  return task
}
const publicTask = (t: LedgerTask): RemoteTask => { const { fingerprint: _f, cancelRequested: _c, ...rest } = structuredClone(t); return rest }

/** 结束通知：正文只带机器名（不带项目、标题、日志——锁屏 / 手机推送都可能看到）；按怎么结束的说「完成了 / 失败了 / 已停止」，
 *  失败和停下的不能说成完成了（整支终审 final-fix 9）。 */
export function remoteTaskNotice(store: Pick<CloudMachineStore, 'get'>, task: Pick<RemoteTask, 'machineId' | 'state'>): { title: string; body: string } {
  let machine = task.machineId
  try { machine = store.get(task.machineId)?.name ?? task.machineId } catch { /* 读不了档案就用 id */ }
  const key = task.state === 'failed' ? 'cloud.task.failedBody' : task.state === 'cancelled' ? 'cloud.task.cancelledBody' : 'cloud.task.doneBody'
  return { title: tm('cloud.task.doneTitle'), body: tm(key, { machine }) }
}

export class RemoteTaskService {
  private tasks: LedgerTask[] = []
  private corrupt = false
  private readonly deps: RemoteTaskDeps
  private readonly now: () => number
  private readonly listeners = new Set<(tasks: RemoteTask[]) => void>()
  /** 同一 toolCallId 并发的调用共用一次派活。 */
  private readonly inFlight = new Map<string, { fingerprint: string; promise: Promise<RemoteTaskStarted> }>()
  /** 同一台机器并发的首次派活共用一张同意卡。 */
  private readonly asking = new Map<string, Promise<ConsentAnswer>>()
  /** 已过容量检查、还没落账的派活（落账前要 await 基线与推送），按机器计数，防两路同时抢最后一个名额。 */
  private readonly reserved = new Map<string, number>()
  /** task_start 还在途的任务：poll 不查、cancel 在账本里记下 cancelRequested，等开工回复或 poll 补停。 */
  private readonly startInFlight = new Set<string>()

  constructor(deps: RemoteTaskDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(deps.dataDir, LEDGER), 'utf8'))
      if (!Array.isArray(raw) || raw.length > LEDGER_MAX) throw new Error('ledger')
      this.tasks = raw.map(parseLedgerTask)
    } catch (error) {
      // 没有账本 = 空；读坏了 = 不覆盖原文件、拒绝新派活（同第一期任务账本）。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { this.corrupt = true; this.tasks = [] }
    }
  }

  private persist(): void {
    if (this.corrupt) throw new CloudError('configuration')
    atomicWrite(this.deps.dataDir, LEDGER, this.tasks)
  }
  private emit(): void {
    const list = this.tasks.map(publicTask)
    for (const fn of this.listeners) { try { fn(list) } catch { /* 一个监听者出错不影响别的 */ } }
  }
  onChange(fn: (tasks: RemoteTask[]) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  /** 有没在跑（含 starting）的任务：后台轮询按它决定 5 秒还是 20 秒一次。 */
  hasRunning(): boolean { return this.tasks.some(live) }
  /** 全部任务（界面用，不经 AI）。 */
  list(): RemoteTask[] { return this.tasks.map(publicTask) }
  /** 账本读坏了：界面要能说出来（此时不接新派活、不覆盖原文件）。 */
  isCorrupt(): boolean { return this.corrupt }
  get(taskId: string): RemoteTask | undefined {
    const task = this.tasks.find(t => t.taskId === taskId)
    return task ? publicTask(task) : undefined
  }
  /** 改动已拉回本机：记一笔（账本满时它才可被裁掉）。 */
  markPulled(taskId: string): void {
    const task = this.tasks.find(t => t.taskId === taskId)
    if (!task) throw new CloudError('policy')
    task.pulled = { at: this.now() }
    this.persist(); this.emit()
  }
  /** 界面用：从 offset 起读远端这个任务的日志一段（只进子任务卡，不进账本、不推送）。 */
  async log(taskId: string, offset: number): Promise<{ text: string; next: number; done: boolean }> {
    if (!TASK_ID_RE.test(taskId) || !Number.isSafeInteger(offset) || offset < 0) throw new CloudError('protocol')
    const task = this.tasks.find(t => t.taskId === taskId)
    if (!task) throw new CloudError('policy')
    // 开工请求还在途：runner 还没这个任务
    if (this.startInFlight.has(taskId)) return { text: '', next: offset, done: false }
    const node = this.nodeOf(task)
    if (!node) throw reasonError('policy', 'machine-deleted')
    const reply = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_log', taskId, offset })
    if (!isObj(reply)) throw new CloudError('protocol')
    if (reply.absent === true) return { text: '', next: offset, done: true }
    const { text, next, done } = reply
    if (typeof text !== 'string' || !Number.isSafeInteger(next) || (next as number) < offset || typeof done !== 'boolean') throw new CloudError('protocol')
    return { text, next: next as number, done }
  }

  /** 按原生对话（conversationId = 会话的 resumeId，cloudToolLive 已把它和活会话绑定）认归属：会话号 ac-N 每次启动重数，
   *  按会话号认的话重启后 AI 看不到、停不了自己派的任务，还可能撞上别人的。sessionId 只用来认同一 toolCallId 的重放。 */
  status(conversationId: string, taskId?: string): RemoteTask[] {
    return this.tasks.filter(t => t.conversationId === conversationId && (taskId === undefined || t.taskId === taskId)).map(publicTask)
  }
  /** 这台机器上有没在跑（含 starting）的远程 AI 子任务：删机器前要拦（不然那些任务永远卡在运行中、停不了）。 */
  hasRunningOnMachine(machineId: string): boolean { return this.tasks.some(t => t.machineId === machineId && live(t)) }
  /** 删机器前用户确认了放弃：这台上没结束的任务在本机记成 failed / abandoned（不发任何 RPC——那台可能再也连不上），返回条数。
   *  远端可能还在跑，直到各自的时长上限；本机不再跟踪。 */
  abandonOnMachine(machineId: string): number {
    const doomed = this.tasks.filter(t => t.machineId === machineId && live(t))
    if (doomed.length === 0) return 0
    const at = this.now()
    for (const task of doomed) {
      task.state = 'failed'; task.endedAt = at
      task.result = { ...(task.result ?? { summary: '', changedFiles: [], diffStat: { files: 0, insertions: 0, deletions: 0 }, exitCode: null }), error: 'abandoned' }
      delete task.cancelRequested
      this.startInFlight.delete(task.taskId)
    }
    this.persist(); this.emit()
    return doomed.length
  }

  start(turn: CloudTurn, ctx: { sessionId: string; conversationId: string; toolCallId: string }, raw: unknown, ask: (spec: CardSpec) => Promise<ConsentAnswer>): Promise<RemoteTaskStarted> {
    try {
      if (turn.sessionId !== ctx.sessionId || !ID_RE.test(ctx.conversationId)) throw new CloudError('policy')
      if (!ID_RE.test(ctx.toolCallId)) throw new CloudError('protocol')
      const input = parseRemoteTaskStart(raw)
      const fingerprint = 'task-v1:' + createHash('sha256').update(JSON.stringify([input.machine ?? null, input.cli, input.prompt, input.title])).digest('hex')
      const key = [ctx.sessionId, ctx.conversationId, ctx.toolCallId].join('\0')
      const replay = this.tasks.find(t => t.sessionId === ctx.sessionId && t.conversationId === ctx.conversationId && t.toolCallId === ctx.toolCallId)
      if (replay) {
        if (replay.fingerprint !== fingerprint) throw new CloudError('protocol')
        return Promise.resolve(publicTask(replay))
      }
      const running = this.inFlight.get(key)
      if (running) {
        if (running.fingerprint !== fingerprint) throw new CloudError('protocol')
        return running.promise
      }
      const promise = this.dispatch(turn, ctx, input, fingerprint, ask)
      this.inFlight.set(key, { fingerprint, promise })
      promise.finally(() => { this.inFlight.delete(key) }).catch(() => {})
      return promise
    } catch (error) { return Promise.reject(error) }
  }

  /** 档案此刻的样子：删了 / 停用给机器专用原因。不看隔离命令同意（AI 子任务有自己的同意）。 */
  private usableMachine(id: string): CloudMachine {
    const machine = this.deps.store.get(id)
    if (!machine) throw reasonError('policy', 'machine-deleted')
    if (machine.disabled) throw reasonError('policy', 'machine-disabled')
    return machine
  }
  private consentCard(machine: CloudMachine, cli: RemoteCli, project: string): CardSpec {
    const folder = path.basename(project) || project
    return {
      kind: 'confirm', tone: 'warn',
      title: tm('cloud.task.consentTitle', { machine: machine.name }),
      // 写明这台的权限档：「放开」时 AI 拿到的是那个账号在那台机器上的全部权限，不能读成「只改一个分支」（final-fix 9）
      summary: tm(machine.aiPermission === 'open' ? 'cloud.task.consentBodyOpen' : 'cloud.task.consentBody', { machine: machine.name, cli: CLI_LABEL[cli], project: folder }),
      body: {
        facts: [
          { label: tm('cloud.task.consentMachine'), value: machine.name },
          { label: tm('cloud.task.consentPermission'), value: tm(machine.aiPermission === 'open' ? 'cloud.machines.ai.permission.open' : 'cloud.machines.ai.permission.worktree') },
          { label: tm('cloud.task.consentCli'), value: CLI_LABEL[cli] },
          { label: tm('cloud.task.consentProject'), value: folder },
        ],
        confirmLabel: tm('cloud.task.consentAgree'), cancelLabel: tm('cloud.task.consentDecline'), risk: 'normal',
      },
    }
  }
  private askConsent(machine: CloudMachine, cli: RemoteCli, project: string, ask: (spec: CardSpec) => Promise<ConsentAnswer>): Promise<ConsentAnswer> {
    const existing = this.asking.get(machine.id)
    if (existing) return existing
    // 卡片出不来 / 出错一律当没同意：不能静默开。
    const asking = (async (): Promise<ConsentAnswer> => { try { return await ask(this.consentCard(machine, cli, project)) } catch { return 'unshown' } })()
    this.asking.set(machine.id, asking)
    asking.finally(() => { if (this.asking.get(machine.id) === asking) this.asking.delete(machine.id) }).catch(() => {})
    return asking
  }
  /** 把实时 hello 里的 tasks / clis 写回档案（设置页显示用）；旧 runner 没有这两项就清掉旧值。写不进去不影响派活判断。 */
  private recordProbe(id: string, hello: unknown): { id: RemoteCli; installed: boolean; signedIn: boolean }[] {
    const fields = helloTaskFields(hello)
    try {
      const machine = this.deps.store.get(id)
      if (machine) {
        const { tasks: _t, clis: _c, ...rest } = machine.probe ?? { at: this.now(), ok: helloReady(hello) }
        const probe: CloudMachineProbe = { ...rest, ...fields }
        this.deps.store.setProbe(id, probe)
      }
    } catch { /* 档案写不进去：只影响设置页显示 */ }
    return fields.clis ?? []
  }
  /** 本机账本里这台在跑的 + 已占位的 ≥ 上限 → 拒绝；否则占一个位，返回释放函数（落账后或失败时释放）。 */
  private reserve(machineId: string): () => void {
    const used = this.tasks.filter(t => t.machineId === machineId && live(t)).length + (this.reserved.get(machineId) ?? 0)
    if (used >= REMOTE_TASK_MAX_PER_MACHINE) throw reasonError('pending', 'task-capacity')
    this.reserved.set(machineId, (this.reserved.get(machineId) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const n = (this.reserved.get(machineId) ?? 1) - 1
      if (n > 0) this.reserved.set(machineId, n); else this.reserved.delete(machineId)
    }
  }
  /** 落账（task_start 第一个字节出去之前）；满了只裁已结束且已拉回 / 丢弃的最旧项，裁不出来就拒绝。 */
  private add(task: LedgerTask): void {
    if (this.corrupt) throw new CloudError('configuration')
    while (this.tasks.length >= LEDGER_MAX) {
      const i = this.tasks.findIndex(t => terminal(t.state) && (t.pulled || t.discarded))
      if (i < 0) throw new CloudError('pending')
      this.tasks.splice(i, 1)
    }
    this.tasks.push(task)
    try { this.persist() } catch (error) { this.tasks = this.tasks.filter(t => t !== task); throw error }
  }
  private drop(task: LedgerTask): void {
    this.tasks = this.tasks.filter(t => t !== task)
    this.persist()
  }

  private async dispatch(turn: CloudTurn, ctx: { sessionId: string; conversationId: string; toolCallId: string },
    input: ReturnType<typeof parseRemoteTaskStart>, fingerprint: string, ask: (spec: CardSpec) => Promise<ConsentAnswer>): Promise<RemoteTaskStarted> {
    if (this.corrupt) throw new CloudError('configuration')
    // 认的机器 = 本轮默认 + 这条消息 @ 到的，不看隔离命令同意（两条通道各自同意）；冻结只管隔离命令那条。
    const admitted = [...new Set([turn.defaultMachine, ...(turn.mentioned ?? [])].filter((id): id is string => typeof id === 'string'))]
    // 不写 machine：本轮默认机器；没默认而只 @ 了一台就是那台；几台都没说清 → 模型要写明。
    const target = input.machine ?? turn.defaultMachine ?? (admitted.length === 1 ? admitted[0] : undefined)
    if (!target) throw new CloudError('protocol')
    if (!admitted.includes(target)) throw new CloudError('policy')
    // 先给删了 / 停用的专用原因，再看本轮撤销（停用时本轮也已撤销）
    let machine = this.usableMachine(target)
    this.deps.turns.turnAllows(turn, target)
    if (!machine.consent.aiSubtasks) {
      const answer = await this.askConsent(machine, input.cli, turn.project, ask)
      if (answer !== 'agree') throw reasonError('policy', 'machine-no-ai-consent')
      machine = this.usableMachine(target)
      this.deps.turns.turnAllows(turn, target)
      if (!machine.consent.aiSubtasks) machine = this.deps.store.setAiConsent(target, true)
    }
    // 之后每次往远端写之前都核：本轮还是当前轮、没被撤销、没停用 / 删除、AI 同意还开着、连接没换
    const connection = (m: CloudMachine): string => [sshTarget(m.transport), m.runnerPath, m.workRoot].join('\0')
    const conn = connection(machine)
    const guard = (): void => {
      const live = this.usableMachine(target)
      this.deps.turns.turnAllows(turn, target)
      if (!live.consent.aiSubtasks) throw reasonError('policy', 'machine-no-ai-consent')
      if (connection(live) !== conn) throw new CloudError('policy')
    }
    const { node, folderCreated } = await this.deps.turns.ensureTaskProject(turn, target, guard)
    guard()
    // 判 runner 新旧与 CLI 一律看这一次实时 hello，不信档案里存的旧探测。
    const hello = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello' })
    const clis = this.recordProbe(target, hello)
    if (!taskReady(hello)) throw reasonError('configuration', 'runner-outdated')
    const cli = clis.find(c => c.id === input.cli)
    if (!cli?.installed) throw reasonError('not-ready', 'remote-cli-missing')
    if (!cli.signedIn) throw reasonError('not-ready', 'remote-cli-signed-out')
    const started = (task: LedgerTask): RemoteTaskStarted => ({ ...publicTask(task), ...(folderCreated ? { folderCreated } : {}) })
    const release = this.reserve(target)
    try {
      const { base } = await this.deps.taskBase(turn.project, node.includeFiles)
      if (!COMMIT_RE.test(base)) throw new CloudError('snapshot')
      guard()
      try { await this.deps.push(turn.project, node, base) }
      catch (error) { throw error instanceof CloudError && error.code === 'cancelled' ? error : reasonError('transport', 'push-failed') }
      guard()
      machine = this.usableMachine(target)
      // 下面到 add() 之间不能有 await：短名与名额在同一拍里算定、落账。
      const taken = new Set(this.tasks.filter(t => t.project === turn.project).map(t => t.branch.slice('tavo/'.length)))
      const title = input.title.replace(/[\x00-\x1f\x7f]/g, ' ')
      const task: LedgerTask = {
        taskId: randomBytes(16).toString('hex'), machineId: target, project: turn.project,
        sessionId: ctx.sessionId, conversationId: ctx.conversationId, toolCallId: ctx.toolCallId,
        title, cli: input.cli, branch: 'tavo/' + taskShortName(title, taken), base, state: 'starting',
        startedAt: this.now(), tail: [], fingerprint,
      }
      this.add(task)
      release() // 已在账本里，按账本计数
      // task_start 在途：runner 要先核 CLI / 分支 / 基线才插那一行，这期间 task_status 回 absent 不代表丢了——poll 跳过它（修复轮 1 第 1 条）
      this.startInFlight.add(task.taskId)
      this.emit()
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          let reply: unknown
          try {
            reply = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_start', taskId: task.taskId, base, branch: task.branch,
              cli: input.cli, prompt: input.prompt, permission: machine.aiPermission, minutes: machine.aiTaskMinutes, title })
          } catch { return started(task) } // 回复丢了：状态未知，留在 starting 等 poll 用同一 taskId 核对，绝不重发
          const r = isObj(reply) ? reply : {}
          if (r.ok === true) {
            // 终态绝不被开工回复改回去
            if (!terminal(task.state)) task.state = typeof r.state === 'string' && r.state !== 'starting' && (STATES as readonly string[]).includes(r.state) ? r.state as RemoteTaskState : 'running'
            this.persist()
            this.startInFlight.delete(task.taskId)
            // 在途时有人按了停：那时 runner 还没这个任务，现在补发一次停（没发成就留着标记，poll 再补）
            if (task.cancelRequested) await this.cancelOnRunner(task, node).catch(() => {})
            this.emit()
            return started(task)
          }
          if (r.error === 'branch-exists') { // 远端已有同名分支（不是本账本建的）：换下一个短名，绝不覆盖
            taken.add(task.branch.slice('tavo/'.length))
            task.branch = 'tavo/' + taskShortName(title, taken)
            this.persist()
            continue
          }
          const refused = r.error === 'cli-missing' ? reasonError('not-ready', 'remote-cli-missing')
            : r.error === 'cli-signed-out' ? reasonError('not-ready', 'remote-cli-signed-out')
            : r.error === 'capacity' ? reasonError('pending', 'task-capacity')
            : r.error === 'rejected' ? reasonError('configuration', 'runner-setup')
            : undefined
          if (!refused) return started(task) // 认不出的回复：同回复丢了，交给 poll
          this.drop(task); this.emit() // 明确被拒：远端什么也没建
          throw refused
        }
        this.drop(task); this.emit()
        throw new CloudError('configuration')
      } finally { this.startInFlight.delete(task.taskId) } // 账本里的 cancelRequested 不在这里清：回复丢了 / 认不出时交给 poll 补停
    } finally { release() }
  }
  /** 补发的停：runner 回了就清掉账本里的「要停」标记；发不出去（抛错）标记留着，下次 poll 再补。 */
  private async cancelOnRunner(task: LedgerTask, node: CloudNode): Promise<void> {
    const changed = this.apply(task, await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_cancel', taskId: task.taskId }))
    if (task.cancelRequested) { delete task.cancelRequested; this.persist() } else if (changed) this.persist()
  }

  /** 节点：机器还在就照档案派生（停用了也照旧可查可停，同第一期）；删了 = undefined。 */
  private nodeOf(task: RemoteTask): CloudNode | undefined {
    const machine = this.deps.store.get(task.machineId)
    return machine ? this.deps.store.machineNode(machine, task.project) : undefined
  }
  /** 把 runner 的 task_status / task_cancel 回复写进任务。返回变没变。 */
  private apply(task: LedgerTask, raw: unknown): boolean {
    if (!isObj(raw)) throw new CloudError('protocol')
    const before = JSON.stringify(task)
    if (raw.absent === true) {
      // runner 不认这个任务（从没受理过 / 被丢弃）：不能一直「运行中」。
      if (!terminal(task.state)) {
        task.state = 'failed'; task.endedAt = this.now()
        task.result = { summary: '', changedFiles: [], diffStat: { files: 0, insertions: 0, deletions: 0 }, exitCode: null, error: 'interrupted' }
      }
    } else {
      if (typeof raw.state !== 'string' || raw.state === 'starting' || !(STATES as readonly string[]).includes(raw.state)) throw new CloudError('protocol')
      if (terminal(task.state) && raw.state !== task.state) throw new CloudError('protocol') // 终态不回退、不改判
      task.state = raw.state as RemoteTaskState
      // runner 给的是 CLI 原始输出（每行一个 JSON 事件，整行不截）：先翻成给人看的行，再按条数、行长收口进账本
      task.tail = cleanLines(Array.isArray(raw.tail) ? readableCliLines(raw.tail.filter((x): x is string => typeof x === 'string')) : [])
      const result = parseResult(raw.result)
      if (result) task.result = result
      if (terminal(task.state)) task.endedAt ??= typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt) ? raw.endedAt : this.now()
    }
    return JSON.stringify(task) !== before
  }

  /** 对每个在跑任务查一次；返回这一次刚变成终态的。一台连不上不影响查别的。 */
  async poll(): Promise<RemoteTask[]> {
    const finished: RemoteTask[] = []
    let changed = false
    for (const task of this.tasks.filter(t => live(t) && !this.startInFlight.has(t.taskId))) {
      const node = this.nodeOf(task)
      if (!node) continue
      let moved: boolean
      try { moved = this.apply(task, await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_status', taskId: task.taskId })) } catch { continue }
      // 开工在途时按过停、那时没停成（开工回复丢了 / 认不出 / 中途重启）：第一次看到它还活着就补停；已经结束就把标记清掉
      if (task.cancelRequested) {
        if (!terminal(task.state)) {
          const before = JSON.stringify(task)
          try { await this.cancelOnRunner(task, node) } catch { /* 下次 poll 再补 */ }
          moved = moved || JSON.stringify(task) !== before
        }
        if (task.cancelRequested && terminal(task.state)) { delete task.cancelRequested; moved = true }
      }
      if (!moved) continue
      changed = true
      if (terminal(task.state)) finished.push(publicTask(task))
    }
    if (changed) { this.persist(); this.emit() }
    return finished
  }

  /** 停：只认派它的那条原生对话（同 status）。 */
  async cancel(conversationId: string, taskId: string): Promise<RemoteTask> {
    const task = this.tasks.find(t => t.taskId === taskId && t.conversationId === conversationId)
    if (!task) throw new CloudError('policy')
    if (terminal(task.state)) return publicTask(task)
    // 开工请求还在途：runner 还没这个任务，记进账本，开工回复到了再停；回复丢了 / 重启了由 poll 补停（不然停了个空，任务照跑）
    if (this.startInFlight.has(taskId)) { task.cancelRequested = true; this.persist(); return publicTask(task) }
    const node = this.nodeOf(task)
    if (!node) throw reasonError('policy', 'machine-deleted')
    if (this.apply(task, await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_cancel', taskId }))) { this.persist(); this.emit() }
    return publicTask(task)
  }

  /** 界面用（不经 AI）：远端删工作树与本任务建的分支，本机标记已丢弃。机器删了只在本机标记。 */
  async discard(taskId: string): Promise<void> {
    if (!TASK_ID_RE.test(taskId)) throw new CloudError('protocol')
    const task = this.tasks.find(t => t.taskId === taskId)
    if (!task) throw new CloudError('policy')
    if (task.discarded) return
    // 开工请求还在途：这时丢弃删不掉稍后才建的工作树，先拒，等开工有了结论再丢
    if (this.startInFlight.has(taskId)) throw new CloudError('pending')
    const node = this.nodeOf(task)
    if (node) {
      const reply = await this.deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'task_discard', taskId })
      if (!isObj(reply) || reply.ok !== true) throw isObj(reply) && reply.error === 'rejected' ? reasonError('configuration', 'runner-setup') : new CloudError('protocol')
    }
    task.discarded = true
    if (!terminal(task.state)) { task.state = 'cancelled'; task.endedAt = this.now() }
    this.persist(); this.emit()
  }
}
