import path from 'node:path'
import { CLOUD_PROTOCOL, CloudError, type CloudNode } from '../../shared/cloudExecution.ts'
import { projectFolderName, type CloudMachine, type CloudMachineProbe } from '../../shared/cloudMachines.ts'
import { REMOTE_CLIS, type RemoteCli } from '../../shared/cloudTasks.ts'
import type { CloudMachineStore } from './machines.ts'
import type { CloudRpc } from './rpc.ts'

/** 同旧 probe 的判据：协议 1、ready、真的有隔离（Linux 是 bubblewrap，Mac 是系统自带的 Seatbelt）、120 秒上限。 */
export function helloReady(response: unknown): boolean {
  const r = response as Record<string, unknown> | null
  return !!r && r.protocol === CLOUD_PROTOCOL && r.ready === true && (r.isolation === 'bubblewrap' || r.isolation === 'seatbelt') && r.maxSeconds === 120
}
/** 远程 AI 子任务能用：同协议、hello 带 `tasks: 1`（runner 旁边放了 runner_tasks.py）。和 helloReady 无关——隔离沙箱不就绪也能派 AI。 */
export function taskReady(response: unknown): boolean {
  const r = response as Record<string, unknown> | null
  return !!r && r.protocol === CLOUD_PROTOCOL && r.tasks === 1
}
/** hello 回复里远程 AI 的那两项（tasks / clis），清洗后写进档案的探测。旧 runner 没有这两项 → 空对象（档案里就清掉旧值）。
 *  派活（remoteTasks.recordProbe）与两处「检查连接」（service.probeMachine、machinesIpc）都用这一份，
 *  否则检查一次连接就把 clis 抹掉，每轮机器说明会把新 runner 误报成「需要更新」。 */
export function helloTaskFields(response: unknown): Pick<CloudMachineProbe, 'tasks' | 'clis'> {
  const r = response && typeof response === 'object' && !Array.isArray(response) ? response as Record<string, unknown> : {}
  const out: Pick<CloudMachineProbe, 'tasks' | 'clis'> = {}
  if (Number.isInteger(r.tasks) && Number(r.tasks) >= 0 && Number(r.tasks) <= 1000) out.tasks = Number(r.tasks)
  if (Array.isArray(r.clis)) {
    const seen = new Set<string>()
    out.clis = r.clis.flatMap(c => {
      if (!c || typeof c !== 'object') return []
      const { id, installed, signedIn } = c as Record<string, unknown>
      if (!(REMOTE_CLIS as readonly unknown[]).includes(id) || seen.has(String(id)) || typeof installed !== 'boolean' || typeof signedIn !== 'boolean') return []
      seen.add(String(id))
      return [{ id: id as RemoteCli, installed, signedIn }]
    })
  }
  return out
}

/**
 * 项目第一次在这台机器上用：在 workRoot 下建一个空裸仓库 → 记对应 → hello 核对。已有对应：远端什么也不做。
 * **推代码不在这里**：service.run() 每轮在第一次 submit 前把快照指向的那个提交推上去（终审 I1），新建与已有对应走同一条路。
 * 远端报「已存在」（created:false）的同名仓库一律不认领——那不是我们给这个项目建的，换下一个名字，再撞就放弃。
 * `consent` 选哪个同意把关：默认隔离命令（第一期行为不变）；远程 AI 子任务传 'aiSubtasks'，只看那个开关、不看隔离命令，
 * 新建后的 hello 也改核 taskReady（AI 子任务不需要隔离沙箱就绪）。
 */
export async function ensureProject(store: CloudMachineStore, machineId: string, root: string, io: { rpc: CloudRpc; guard?: () => void; consent?: 'isolatedCommands' | 'aiSubtasks' }): Promise<{ node: CloudNode; created: boolean }> {
  const consent = io.consent ?? 'isolatedCommands'
  const allowed = (m: CloudMachine | undefined): m is CloudMachine => !!m && !m.disabled && m.consent[consent]
  // 默认就是 store.nodeFor（停用 / 没同意隔离命令 → undefined）；AI 子任务把关换成它自己的同意
  const nodeOf = (): CloudNode | undefined => { const m = store.get(machineId); return allowed(m) ? store.machineNode(m, root) : undefined }
  const machine = store.get(machineId)
  if (!machine) throw new CloudError('not-ready')
  if (!allowed(machine)) throw new CloudError('policy')
  // 每次往远端写（建仓库 / 记对应 / hello）之前都重查一遍：中途被停用、撤销授权、撤掉这一轮，就一个字节也不再发。
  const check = (): void => {
    io.guard?.()
    const live = store.get(machineId)
    if (!allowed(live)) throw new CloudError('policy')
  }
  const existing = nodeOf()
  if (existing) { check(); return { node: existing, created: false } }

  const base = machine.workRoot.replace(/\/+$/, '')
  const taken = new Set(Object.values(machine.projects).map(p => path.posix.basename(p.path)))
  const target = (repo: string): CloudNode => ({ // 只用来带 alias / runner 发 ensure_repo，从不落盘
    id: machine.id + '--ensure', revision: machine.revision, project: root, provider: 'self-hosted',
    transport: { ...machine.transport, runnerPath: machine.runnerPath, repo }, includeFiles: [], consent: true,
  })
  let repo: string | undefined
  for (let attempt = 0; attempt < 2 && !repo; attempt++) {
    const name = projectFolderName(root, taken)
    if (taken.has(name)) break // 回退名（带哈希）也已被占：放弃
    const candidate = base + '/' + name
    check()
    const reply = await io.rpc(target(candidate), { protocol: CLOUD_PROTOCOL, action: 'ensure_repo', repo: candidate }) as Record<string, unknown> | null
    // 被拒：这台机器的 config 没授权这个工作根（迁移来的机器只有旧的 repos 清单），或旧 runner 根本不认 ensure_repo——
    // 两种在旧 runner 上回的是同一句 rejected，修法也一样：重新生成并运行安装脚本（终审 I3）。
    if (reply?.protocol === CLOUD_PROTOCOL && reply.error === 'rejected') throw new CloudError('configuration', 'runner-setup')
    if (reply?.protocol !== CLOUD_PROTOCOL || reply.ok !== true || typeof reply.created !== 'boolean') throw new CloudError('protocol')
    if (reply.created) repo = candidate
    else taken.add(name)
  }
  if (!repo) throw new CloudError('configuration')
  check()
  store.setProject(machineId, root, { path: repo, createdBy: 'auto' })
  const node = nodeOf()
  if (!node || node.transport.repo !== repo) throw new CloudError('configuration')
  check()
  const hello = await io.rpc(node, { protocol: CLOUD_PROTOCOL, action: 'hello' })
  if (consent === 'aiSubtasks' ? !taskReady(hello) : !helloReady(hello)) throw consent === 'aiSubtasks' ? new CloudError('configuration', 'runner-outdated') : new CloudError('not-ready')
  return { node, created: true }
}
