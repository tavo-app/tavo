import { createHash } from 'node:crypto'
import { CloudError, absoluteLocal, absolutePosix, exportableFile, type CloudErrorCode } from './cloudExecution.ts'
import { parseSshDirect, type SshDirect } from './cloudMachineSetup.ts'
import { REMOTE_CLIS, type AiPermission, type RemoteCli } from './cloudTasks.ts'

export interface CloudMachineProject { path: string; createdBy: 'auto' | 'manual' | 'migrated' }
export interface CloudMachineProbe { at: number; ok: boolean; os?: string; error?: CloudErrorCode
  /** runner 报的远程 AI 子任务能力版本（hello 的 tasks 字段；现在只有 1）。不是任务数：没有这个字段 = runner 旧、或这份探测早于第二期 */
  tasks?: number
  /** 远程 CLI 装没装、登没登（只看凭证文件在不在） */
  clis?: { id: RemoteCli; installed: boolean; signedIn: boolean }[] }
export interface CloudMachine {
  schema: 1; id: string; name: string; revision: number
  /** direct 有值 = 填 IP 添加的机器：alias 就是 IPv4，用应用自己的钥匙直连；没有 = 走 ~/.ssh/config 里的别名 */
  transport: { kind: 'ssh'; alias: string; direct?: SshDirect }
  runnerPath: string; workRoot: string
  /** 本机项目根(realpath) → 远程裸仓库 */
  projects: Record<string, CloudMachineProject>
  consent: { isolatedCommands: boolean; aiSubtasks: boolean }
  includeFiles: string[]; probe?: CloudMachineProbe; disabled: boolean
  /** 远程 AI 权限：默认只在工作树里 */
  aiPermission: AiPermission
  /** 单个子任务时长上限（分钟），5–240，默认 60 */
  aiTaskMinutes: number
}
export type CloudMachineInput = Pick<CloudMachine, 'name' | 'transport' | 'runnerPath' | 'workRoot' | 'includeFiles' | 'consent' | 'aiPermission' | 'aiTaskMinutes'>
export interface CloudMachineView { machine: CloudMachine | null; id: string; status: 'online' | 'offline' | 'unchecked' | 'disabled' | 'unreadable' }
/** window.api.cloudMachines 的统一返回：失败只给固定错误码，不带 SSH / 供应方原文。 */
export type CloudMachineResult = { ok: true; view: CloudMachineView } | { ok: false; error: CloudErrorCode }
/** 删机器：这台上还有在跑的远程 AI 子任务（且没有没结束的隔离命令）→ pending + aiTasks，界面再问一次要不要放弃它们；
 *  带 { abandonAiTasks: true } 再删 = 先把它们在本机记成 failed / abandoned 再删。 */
export type CloudMachineRemoveResult = { ok: true } | { ok: false; error: CloudErrorCode; aiTasks?: true }
export interface CloudMachineRemoveOptions { abandonAiTasks?: boolean }

const ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/
const ALIAS_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/
const ERROR_CODES: readonly string[] = ['configuration', 'not-ready', 'unsupported', 'policy', 'snapshot', 'transport', 'unknown', 'cancelled', 'protocol', 'pending', 'expired']
const clampMinutes = (n: number): number => Math.min(240, Math.max(5, Math.round(n)))
const fail = (): never => { throw new CloudError('configuration') }
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function parseCloudMachineInput(raw: unknown): CloudMachineInput {
  if (!isObj(raw)) return fail()
  const { name, transport, runnerPath, workRoot, includeFiles, consent } = raw
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || /[\x00-\x1f]/.test(name)) return fail()
  if (!isObj(transport) || transport.kind !== 'ssh' || typeof transport.alias !== 'string' || !ALIAS_RE.test(transport.alias)) return fail()
  const direct = parseSshDirect(transport.alias, transport.direct)
  if (direct === null) return fail()
  if (!absolutePosix(runnerPath) || !absolutePosix(workRoot)) return fail()
  if (!Array.isArray(includeFiles) || includeFiles.length > 100 || !includeFiles.every(x => typeof x === 'string' && exportableFile(x))) return fail()
  if (!isObj(consent) || typeof consent.isolatedCommands !== 'boolean' || typeof consent.aiSubtasks !== 'boolean') return fail()
  const aiPermission = raw.aiPermission ?? 'worktree'
  if (aiPermission !== 'worktree' && aiPermission !== 'open') return fail()
  const minutes = raw.aiTaskMinutes ?? 60
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return fail()
  return {
    name: name.trim(), transport: { kind: 'ssh', alias: transport.alias, ...(direct ? { direct } : {}) }, runnerPath, workRoot,
    includeFiles: [...new Set(includeFiles as string[])].sort(),
    consent: { isolatedCommands: consent.isolatedCommands, aiSubtasks: consent.aiSubtasks },
    aiPermission, aiTaskMinutes: clampMinutes(minutes),
  }
}

/** 设置页单改远程 AI 那几样（window.api.cloudMachines.setAi）：至少给一样、不认别的键；时长夹在 5–240。 */
export interface AiSettingsPatch { aiSubtasks?: boolean; aiPermission?: AiPermission; aiTaskMinutes?: number }
export function parseAiSettingsPatch(raw: unknown): AiSettingsPatch {
  if (!isObj(raw)) return fail()
  const keys = Object.keys(raw)
  if (!keys.length || keys.some(k => k !== 'aiSubtasks' && k !== 'aiPermission' && k !== 'aiTaskMinutes')) return fail()
  const out: AiSettingsPatch = {}
  if (raw.aiSubtasks !== undefined) { if (typeof raw.aiSubtasks !== 'boolean') return fail(); out.aiSubtasks = raw.aiSubtasks }
  if (raw.aiPermission !== undefined) { if (raw.aiPermission !== 'worktree' && raw.aiPermission !== 'open') return fail(); out.aiPermission = raw.aiPermission }
  if (raw.aiTaskMinutes !== undefined) {
    if (typeof raw.aiTaskMinutes !== 'number' || !Number.isFinite(raw.aiTaskMinutes)) return fail()
    out.aiTaskMinutes = clampMinutes(raw.aiTaskMinutes)
  }
  return out
}

export function parseCloudMachine(raw: unknown): CloudMachine {
  const input = parseCloudMachineInput(raw)
  const p = raw as Record<string, unknown>
  if (p.schema !== 1 || typeof p.id !== 'string' || !ID_RE.test(p.id) || !Number.isInteger(p.revision) || Number(p.revision) < 1 ||
      typeof p.disabled !== 'boolean' || !isObj(p.projects)) return fail()
  const projects: Record<string, CloudMachineProject> = {}
  for (const [root, v] of Object.entries(p.projects)) {
    if (!absoluteLocal(root) || !isObj(v) || !absolutePosix(v.path)) return fail() // 键是本机项目根（Windows 上是 C:\…），值是远端文件夹（只认 POSIX）
    if (v.createdBy !== 'auto' && v.createdBy !== 'manual' && v.createdBy !== 'migrated') return fail()
    if (v.createdBy === 'auto' && !v.path.startsWith(input.workRoot.replace(/\/+$/, '') + '/')) return fail()
    projects[root] = { path: v.path, createdBy: v.createdBy }
  }
  const out: CloudMachine = { schema: 1, id: p.id, revision: Number(p.revision), ...input, projects, disabled: p.disabled }
  if (p.probe !== undefined) {
    const b = p.probe
    if (!isObj(b) || typeof b.at !== 'number' || !Number.isFinite(b.at) || typeof b.ok !== 'boolean') return fail()
    const probe: CloudMachineProbe = { at: b.at, ok: b.ok }
    if (b.os !== undefined) { if (typeof b.os !== 'string' || b.os.length > 200) return fail(); probe.os = b.os }
    if (b.error !== undefined) { if (typeof b.error !== 'string' || !ERROR_CODES.includes(b.error)) return fail(); probe.error = b.error as CloudErrorCode }
    if (b.tasks !== undefined) { if (!Number.isInteger(b.tasks) || Number(b.tasks) < 0 || Number(b.tasks) > 1000) return fail(); probe.tasks = Number(b.tasks) }
    if (b.clis !== undefined) {
      if (!Array.isArray(b.clis) || b.clis.length > REMOTE_CLIS.length) return fail()
      probe.clis = b.clis.map(c => {
        if (!isObj(c) || !(REMOTE_CLIS as readonly unknown[]).includes(c.id) || typeof c.installed !== 'boolean' || typeof c.signedIn !== 'boolean') return fail()
        return { id: c.id as RemoteCli, installed: c.installed, signedIn: c.signedIn }
      })
    }
    out.probe = probe
  }
  return out
}

function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = base.slice(0, 63 - suffix.length).replace(/-+$/, '') + suffix
    if (!taken.has(candidate)) return candidate
  }
}
export function machineSlug(name: string, taken: ReadonlySet<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '') || 'machine'
  return uniqueSlug(base, taken)
}

export function projectFolderName(projectRoot: string, taken: ReadonlySet<string>): string {
  const last = projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? '' // 本机项目根在 Windows 上用反斜杠
  const base = last.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-._]+|-+$/g, '').slice(0, 60) || 'project' // 开头的 _ 也去掉：runner REPO_NAME 要求首字符是字母或数字
  const plain = `${base}.git`
  if (!taken.has(plain)) return plain
  return `${base}-${createHash('sha256').update(projectRoot).digest('hex').slice(0, 4)}.git`
}

/** 判据挪到了不依赖 node:crypto 的 machineMentions.ts（渲染层要用同一份，不能连 createHash 一起打进浏览器包）；这里原样再导出，老调用方不用改。 */
export { machineMentions } from './machineMentions.ts'
