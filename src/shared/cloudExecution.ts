import { parseSshDirect, type SshDirect } from './cloudMachineSetup.ts'

/** 宿主自己的云执行工具（Claude 的工具全名 `mcp__eas-term__execution_run`/`execution_status`）。
 *  **必须精确到宿主那个 server**——不能让别的 MCP 服务器起一个叫 execution_run 的工具就蹭到免审
 *  （同 shared/chatCard.ts 的 isOwnCardToolName 一个道理）。 */
export const isOwnCloudExecutionToolName = (name: unknown): boolean => typeof name === 'string' && /^mcp__eas-term__execution_(run|status)$/.test(name)

/** Private execution v1. No credentials, Electron, filesystem or network here. */
export const CLOUD_PROTOCOL = 1 as const
export const CLOUD_MAX_SECONDS = 120
export const CLOUD_MAX_BYTES = 32 * 1024 * 1024
export const CLOUD_MAX_FILES = 8000

/** Deployment host is not a provider. Only self-hosted SSH is provisioned in v1. */
export interface CloudSshTransport {
  kind: 'ssh'
  /** ~/.ssh/config 里的别名；有 direct 时就是那台机器的 IPv4 */
  alias: string
  /** 填 IP 添加的机器（2026-12-21）：不经 ~/.ssh/config，用应用自己的钥匙直连（main/cloudExecution/sshDirect.ts） */
  direct?: SshDirect
  runnerPath: string
  repo: string
}
export interface CloudNodeInput {
  project: string
  provider: 'self-hosted'
  transport: CloudSshTransport
  /** Only these untracked files can leave the laptop. No glob expansion. */
  includeFiles: string[]
  consent: boolean
}
export interface CloudNode extends CloudNodeInput {
  id: string
  revision: number
}
export interface CloudNodeView {
  node: CloudNode | null
  ready: boolean
  disabled?: boolean
  error?: CloudErrorCode
}
export type CloudErrorCode = 'configuration' | 'not-ready' | 'unsupported' | 'policy' | 'snapshot' | 'transport' | 'unknown' | 'cancelled' | 'protocol' | 'pending' | 'expired'
/** 机器专用的人话原因（错误码之外的一层，只在机器语境下给）：界面词条 `cloud.machineError.<原因>`，中英同批。
 *  只能取这几个固定值——拿它拼词条键，绝不带 SSH / git 原文。 */
export const CLOUD_MACHINE_REASONS = ['machine-deleted', 'machine-disabled', 'machine-offline', 'machine-unchecked', 'machine-no-consent', 'cli-unsupported', 'runner-setup', 'push-failed', 'machine-no-ai-consent', 'runner-outdated', 'remote-cli-missing', 'remote-cli-signed-out', 'task-capacity'] as const
export type CloudMachineReason = typeof CLOUD_MACHINE_REASONS[number]
export class CloudError extends Error {
  readonly code: CloudErrorCode
  readonly reason?: CloudMachineReason
  constructor(code: CloudErrorCode, reason?: CloudMachineReason) { super(code); this.name = 'CloudError'; this.code = code; if (reason) this.reason = reason }
}
/** 错误上带的机器专用原因；不是 CloudError / 不在固定清单里 → undefined。 */
export function cloudMachineReason(error: unknown): CloudMachineReason | undefined {
  const reason = error instanceof CloudError ? error.reason : undefined
  return reason && (CLOUD_MACHINE_REASONS as readonly string[]).includes(reason) ? reason : undefined
}
export interface CloudSnapshotFile { path: string; sha256: string; mode: number; content?: string }
export interface CloudSnapshot { head: string; digest: string; files: CloudSnapshotFile[] }
export interface CloudBinding {
  sessionId: string
  /** Native thread identity, learned from the trusted adapter, never from tool arguments. */
  conversationId: string
  generation: string
  turnId: string
  toolCallId: string
  jobId: string
  nodeId: string
  policyRevision: number
  snapshotDigest: string
}
export type CloudJobState = 'accepted' | 'running' | 'completed' | 'failed' | 'cancelled'
export type CloudCancelOutcome = 'confirmed' | 'unconfirmed'
export interface CloudResult {
  protocol: 1
  binding: CloudBinding
  state: CloudJobState
  seq: number
  exitCode?: number
  stdout: string
  stderr: string
  truncated: boolean
}
export interface CloudTurn {
  sessionId: string
  generation: string
  turnId: string
  project: string
  writable: boolean
  /** machineId → 本轮冻结的派生节点。项目在那台机器上还没有文件夹时，首次 run 建好后才补进来。 */
  nodes: Record<string, CloudNode>
  /** null = 本机默认（这一轮只 @ 了机器）。 */
  defaultMachine: string | null
  /** 这条消息 @ 到的机器（不含默认机器，去重；不论有没有开隔离命令）。远程 AI 子任务按「默认 + @」认机器，
   *  不看隔离命令同意——两条通道各自同意（第二期）；隔离命令照旧只认冻结的那几台。旧调用方不给 = 没有。 */
  mentioned?: string[]
  /** 只有选了默认机器才关原生 shell；@ 只是让 AI 能用那台。 */
  shellOff: boolean
}
/** run() 在 parseCloudResult 之后附加、不进任务账本的本地字段。 */
export type CloudRunResult = CloudResult & { machine: string; folderCreated?: string }
const MACHINE_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/

export function safeRelativeFile(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\x00-\x1f\\:]/.test(v) &&
    !v.startsWith('/') && v.split('/').every(p => !!p && p !== '.' && p !== '..')
}
/** Conservative export boundary. Environment files and key stores never leave. */
export function exportableFile(name: string): boolean {
  if (!safeRelativeFile(name)) return false
  return name.split('/').every(p => !/^\.(git|env(?:\..*)?|ssh|aws|gnupg|kube|password-store|codex|claude|eas|openclaw|npmrc|pypirc|netrc|git-credentials|yarnrc(?:\.yml)?)$/i.test(p) &&
    !/^(node_modules|\.worktrees|keys-vault)$/i.test(p) && !/\.(pem|key|p12|pfx|keystore)$/i.test(p) &&
    !/^(id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\..*)?|secrets?(?:\..*)?|auth\.json)$/i.test(p))
}
export function absolutePosix(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith('/') && v.length <= 1024 && !/[\x00-\x1f]/.test(v) &&
    !v.split('/').some(p => p === '..') && v !== '/'
}
/** 本机项目根：POSIX 绝对路径，或 Windows 的盘符路径（C:\x、C:/x）/ UNC（\\host\share）。远端路径不用它，仍走 absolutePosix。 */
export function absoluteLocal(v: unknown): v is string {
  if (absolutePosix(v)) return true
  if (typeof v !== 'string' || v.length > 1024 || /[\x00-\x1f]/.test(v)) return false
  const parts = v.split(/[\\/]/)
  if (parts.some(p => p === '..')) return false
  if (/^[A-Za-z]:[\\/]/.test(v)) return true
  return /^\\\\[^\\/]+[\\/][^\\/]+/.test(v)
}
export function parseCloudNodeInput(raw: unknown): CloudNodeInput {
  if (!raw || typeof raw !== 'object') throw new CloudError('configuration')
  const p = raw as Record<string, unknown>
  // A legacy config has neither discriminator. Never downgrade an unknown/new provider to SSH.
  const legacy = !('provider' in p) && !('transport' in p)
  if (!legacy && (p.provider !== 'self-hosted' || !p.transport || typeof p.transport !== 'object' ||
      ['sshAlias', 'runnerPath', 'remoteRepo'].some(k => k in p))) throw new CloudError('configuration')
  const transport = legacy ? { kind: 'ssh', alias: p.sshAlias, runnerPath: p.runnerPath, repo: p.remoteRepo }
    : p.transport as Record<string, unknown>
  const direct = parseSshDirect(transport.alias, transport.direct)
  if (direct === null) throw new CloudError('configuration')
  if (typeof p.project !== 'string' || !p.project || p.project.length > 1024 || /[\x00-\x1f]/.test(p.project) ||
      transport.kind !== 'ssh' || typeof transport.alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(transport.alias) ||
      !absolutePosix(transport.runnerPath) || !absolutePosix(transport.repo) || p.consent !== true ||
      !Array.isArray(p.includeFiles) || p.includeFiles.length > 100 || !p.includeFiles.every(x => typeof x === 'string' && exportableFile(x)))
    throw new CloudError('configuration')
  return { project: p.project, provider: 'self-hosted',
    transport: { kind: 'ssh', alias: transport.alias, ...(direct ? { direct } : {}), runnerPath: transport.runnerPath, repo: transport.repo },
    includeFiles: [...new Set(p.includeFiles as string[])].sort(), consent: true }
}
export function parseCloudNode(raw: unknown): CloudNode {
  const input = parseCloudNodeInput(raw)
  const p = raw as Record<string, unknown>
  if (typeof p.id !== 'string' || !/^[\w-]{1,100}$/.test(p.id) || !Number.isInteger(p.revision) || Number(p.revision) < 1)
    throw new CloudError('configuration')
  return { ...input, id: p.id, revision: Number(p.revision) }
}
export function parseCloudCommand(raw: unknown): { command: string; seconds: number; machine?: string } {
  const p = raw as Record<string, unknown> | null
  if (!p || typeof p.command !== 'string' || !p.command.trim() || p.command.length > 16_384 || p.command.includes('\0'))
    throw new CloudError('protocol')
  const seconds = p.seconds ?? 60
  if (!Number.isInteger(seconds) || Number(seconds) < 1 || Number(seconds) > CLOUD_MAX_SECONDS) throw new CloudError('protocol')
  const machine = p.machine ?? undefined
  if (machine !== undefined && (typeof machine !== 'string' || !MACHINE_ID_RE.test(machine))) throw new CloudError('protocol')
  // 省略 machine 时不留这个键：旧任务的调用指纹（JSON 序列化）保持不变。
  return { command: p.command, seconds: Number(seconds), ...(machine !== undefined ? { machine } : {}) }
}
export function sameBinding(a: CloudBinding, b: CloudBinding): boolean {
  return ['sessionId', 'conversationId', 'generation', 'turnId', 'toolCallId', 'jobId', 'nodeId', 'policyRevision', 'snapshotDigest']
    .every(key => a?.[key as keyof CloudBinding] === b?.[key as keyof CloudBinding])
}
export function parseCloudResult(raw: unknown, expected: CloudBinding): CloudResult {
  const p = raw as CloudResult | null
  if (!p || p.protocol !== CLOUD_PROTOCOL || !sameBinding(p.binding, expected) ||
      !['accepted', 'running', 'completed', 'failed', 'cancelled'].includes(p.state) ||
      !Number.isInteger(p.seq) || p.seq < 0 || typeof p.stdout !== 'string' || typeof p.stderr !== 'string' ||
      p.stdout.length > 131072 || p.stderr.length > 131072 || typeof p.truncated !== 'boolean' ||
      (p.exitCode !== undefined && !Number.isInteger(p.exitCode))) throw new CloudError('protocol')
  return p
}
