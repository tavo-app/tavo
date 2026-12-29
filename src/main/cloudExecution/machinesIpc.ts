import path from 'node:path'
import { CLOUD_PROTOCOL, CloudError, absolutePosix, type CloudErrorCode, type CloudNode } from '../../shared/cloudExecution.ts'
import { parseAiSettingsPatch, type CloudMachine, type CloudMachineRemoveResult, type CloudMachineResult, type CloudMachineView } from '../../shared/cloudMachines.ts'
import type { CloudMachineStore } from './machines.ts'
import { helloReady, helloTaskFields } from './ensureProject.ts'
import type { ProvisionInput } from './provisionScript.ts'

/** 「生成部署命令」的入参 -> provisionScript 入参：账号、runner 路径、工作根（项目文件夹以后由应用在工作根下按需建）。
 *  编辑已有机器时带 machineId：这台机器已有对应里不在工作根直接下一层的文件夹（迁移来的旧仓库）照样写进 repos，
 *  重跑脚本不丢授权（复审 Important 1）。repos 只从主进程存的机器里取，渲染层传来的一概不认；runner 路径换了（另一份安装）不带。 */
export function provisionInputFrom(raw: unknown, runnerSource: string, machineOf?: (id: string) => CloudMachine | undefined): ProvisionInput {
  const p = raw as Record<string, unknown> | null
  if (typeof p?.account !== 'string' || typeof p?.runnerPath !== 'string' || typeof p?.workRoot !== 'string') throw new CloudError('configuration')
  if (p.machineId !== undefined && typeof p.machineId !== 'string') throw new CloudError('configuration')
  const machine = typeof p.machineId === 'string' ? machineOf?.(p.machineId) : undefined
  const workRoot = p.workRoot
  const repos = machine && machine.runnerPath === p.runnerPath
    ? [...new Set(Object.values(machine.projects).map(x => x.path))].filter(r => path.posix.dirname(r) !== workRoot).sort()
    : []
  return { account: p.account, runnerPath: p.runnerPath, workRoot, repos, runnerSource }
}

/** 机器库 IPC 的处理体（纯函数，不依赖 Electron）：index.ts 只负责把它们挂到 guardedHandle 上。
 *  每个函数都校验参数类型、永不抛给渲染层；失败只回固定错误码，不带 SSH / 供应方原文。 */
export interface MachineIpcDeps {
  store: CloudMachineStore
  /** 停用一律走服务：会撤销冻结了这台机器的本轮。 */
  disableMachine(id: string): void
  /** 这台机器上还有没结束的任务（派生节点 id 属于它）。 */
  hasPending(id: string): boolean
  /** 这台机器上还有在跑（含开工中）的远程 AI 子任务（RemoteTaskService.hasRunningOnMachine）。删了机器它们就永远卡在运行中、停不了。 */
  hasRunningTasks?(id: string): boolean
  /** 用户确认放弃后：把这台上在跑的远程 AI 子任务在本机记成 failed / abandoned（RemoteTaskService.abandonOnMachine）。 */
  abandonTasks?(id: string): number
  /** 本机项目根校验（guardDir）；不是已知项目目录就抛。返回规范化后的根。 */
  project(root: string): string
  rpc(node: CloudNode, body: Record<string, unknown>): Promise<unknown>
  changed(): void
  now?(): number
}
type Fail = { ok: false; error: CloudErrorCode }
type Plain = { ok: true } | Fail
const code = (e: unknown, fallback: CloudErrorCode): CloudErrorCode => e instanceof CloudError ? e.code : fallback
const fail = (error: CloudErrorCode): Fail => ({ ok: false, error })
const viewOf = (store: CloudMachineStore, id: string): CloudMachineView => store.list().find(v => v.id === id) ?? { machine: null, id, status: 'unreadable' }

export function createMachineIpc(deps: MachineIpcDeps) {
  const { store } = deps
  const now = deps.now ?? Date.now
  const ok = (id: string): CloudMachineResult => ({ ok: true, view: viewOf(store, id) })

  /** 机器级节点：只为让传输层拿到别名和 runner 路径；repo 位置给工作根占位，hello 显式 repo:null 时根本不会发出。 */
  const probeNode = (m: CloudMachine): CloudNode => ({
    id: m.id + '--000000000000', revision: m.revision, project: m.workRoot, provider: 'self-hosted',
    transport: { ...m.transport, runnerPath: m.runnerPath, repo: m.workRoot }, includeFiles: [], consent: true,
  })

  return {
    list(): CloudMachineView[] { try { return store.list() } catch { return [] } },

    save(input: unknown, id?: unknown): CloudMachineResult {
      try {
        if (id !== undefined && typeof id !== 'string') throw new CloudError('policy')
        const machine = store.save(input, id)
        deps.changed()
        return ok(machine.id)
      } catch (e) { return fail(code(e, 'configuration')) }
    },

    async probe(id: unknown): Promise<CloudMachineResult> {
      try {
        if (typeof id !== 'string') throw new CloudError('policy')
        const machine = store.get(id)
        if (!machine) throw new CloudError('not-ready')
        if (machine.disabled) throw new CloudError('policy')
        const unchanged = (): boolean => { const n = store.get(id); return !!n && !n.disabled && n.revision === machine.revision }
        let response: unknown
        const failed = (e: unknown): Fail => {
          const error = code(e, 'transport')
          if (unchanged()) { store.setProbe(id, { at: now(), ok: false, error }); deps.changed() }
          return fail(error)
        }
        try { response = await deps.rpc(probeNode(machine), { protocol: CLOUD_PROTOCOL, action: 'hello', repo: null }) }
        catch (e) { return failed(e) }
        // 旧版 runner 不认不带 repo 的 hello（回 {error:'rejected'}、没有 ready）：这不代表机器不行。
        // 有项目就改用第一个项目（按根路径排序）的节点再 hello 一次，两次都不行才记 ok:false。
        const o = response as Record<string, unknown> | null
        const firstRoot = Object.keys(machine.projects).sort()[0]
        if (!helloReady(response) && (!o || o.error === 'rejected' || !('ready' in o)) && firstRoot !== undefined) {
          const node = store.machineNode(machine, firstRoot)
          if (node) { try { response = await deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello' }) } catch (e) { return failed(e) } }
        }
        // 探测途中停用 / 改了配置：这次结果不算数。
        if (!unchanged()) throw new CloudError('configuration')
        const good = helloReady(response)
        const raw = (response as { os?: unknown } | null)?.os
        const os = typeof raw === 'string' && raw ? raw.slice(0, 200) : undefined
        store.setProbe(id, { at: now(), ok: good, ...(os ? { os } : {}), ...(good ? {} : { error: 'unsupported' as const }), ...helloTaskFields(response) })
        deps.changed()
        return ok(id)
      } catch (e) { return fail(code(e, 'configuration')) }
    },

    setDisabled(id: unknown, on: unknown): CloudMachineResult {
      try {
        if (typeof id !== 'string' || typeof on !== 'boolean') throw new CloudError('policy')
        if (!store.get(id)) throw new CloudError('not-ready')
        if (on) deps.disableMachine(id); else store.setDisabled(id, false)
        deps.changed()
        return ok(id)
      } catch (e) { return fail(code(e, 'configuration')) }
    },

    /** 设置页单改远程 AI 开关 / 权限档 / 时长：不走 save（save 加 revision，会作废冻结了这台机器的本轮）。 */
    setAi(id: unknown, patch: unknown): CloudMachineResult {
      try {
        if (typeof id !== 'string') throw new CloudError('policy')
        const parsed = parseAiSettingsPatch(patch)
        if (!store.get(id)) throw new CloudError('not-ready')
        store.setAiSettings(id, parsed)
        deps.changed()
        return ok(id)
      } catch (e) { return fail(code(e, 'configuration')) }
    },

    /** 删机器。隔离命令没结束 → pending（第一期，不能放弃）。只有远程 AI 子任务在跑 → pending + aiTasks：
     *  设置页再问一次，用户确认放弃才带 { abandonAiTasks: true } 再来，这时先在本机把它们记成 abandoned 再删
     *  （那台可能永远连不上，停 / 丢弃都发不出去，不给这条路机器就删不掉）。 */
    remove(id: unknown, opts?: unknown): CloudMachineRemoveResult {
      try {
        if (typeof id !== 'string') throw new CloudError('policy')
        if (deps.hasPending(id)) throw new CloudError('pending')
        if (deps.hasRunningTasks?.(id)) {
          const abandon = !!opts && typeof opts === 'object' && (opts as { abandonAiTasks?: unknown }).abandonAiTasks === true
          if (!abandon || !deps.abandonTasks) return { ok: false, error: 'pending', aiTasks: true }
          deps.abandonTasks(id)
          if (deps.hasRunningTasks(id)) throw new CloudError('pending')
        }
        store.remove(id)
        deps.changed()
        return { ok: true }
      } catch (e) { return fail(code(e, 'configuration')) }
    },

    /** 改指现成文件夹：先用这个 repo 跑一次 hello（runner 判它在工作根下或已授权），过了才存。 */
    async setProject(id: unknown, root: unknown, repo: unknown): Promise<CloudMachineResult> {
      try {
        if (typeof id !== 'string' || typeof root !== 'string' || (repo !== null && typeof repo !== 'string')) throw new CloudError('policy')
        const machine = store.get(id)
        if (!machine) throw new CloudError('not-ready')
        if (machine.disabled) throw new CloudError('policy')
        const known = deps.project(root)
        if (repo === null) { store.setProject(id, known, null); deps.changed(); return ok(id) }
        if (!absolutePosix(repo)) throw new CloudError('policy')
        // 同一台机器上别的项目已经指着这个文件夹：不许再指（会让两个项目的快照 / 推送串到一起）。
        const norm = (p: string): string => p.replace(/\/+$/, '')
        for (const [other, proj] of Object.entries(machine.projects)) if (other !== known && norm(proj.path) === norm(repo)) throw new CloudError('policy')
        const node = store.machineNode({ ...machine, projects: { [known]: { path: repo, createdBy: 'manual' } } }, known)
        if (!node) throw new CloudError('not-ready')
        const response = await deps.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello' })
        if (!helloReady(response)) throw new CloudError('not-ready')
        const now_ = store.get(id)
        if (!now_ || now_.disabled || now_.revision !== machine.revision) throw new CloudError('configuration')
        store.setProject(id, known, { path: repo, createdBy: 'manual' })
        deps.changed()
        return ok(id)
      } catch (e) { return fail(code(e, 'configuration')) }
    },
  }
}
