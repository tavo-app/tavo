import { spawn } from 'node:child_process'
import os from 'node:os'
import { CloudError, type CloudNode } from '../../shared/cloudExecution.ts'
import { directArgs, shQuote } from './sshDirect.ts'

/** The private SSH Runner needs a pre-provisioned repo. Keep that mapping out of the service. */
export function sshRequest(node: CloudNode, body: Record<string, unknown>): Record<string, unknown> {
  const testOperation = body.protocol === 2 && ['test_probe', 'test_submit', 'test_status', 'test_cancel'].includes(String(body.action))
  // 机器级检查：hello 显式 repo:null = 不带 repo 发出（不套节点的仓库）；其余一律照旧覆盖。
  if (body.action === 'hello' && body.repo === null) { const { repo: _none, ...rest } = body; return rest }
  // 远程 AI 子任务：开工与丢弃都由 runner 按仓库授权，仓库一律取节点自己的，不信调用方传的。
  const taskOperation = body.action === 'task_start' || body.action === 'task_discard'
  return body.action === 'hello' || body.action === 'submit' || testOperation || taskOperation ? { ...body, repo: node.transport.repo } : body
}
export function sshArguments(node: CloudNode): string[] {
  return [...(node.transport.direct ? directArgs(node.transport.alias, node.transport.direct) : []), '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ClearAllForwardings=yes',
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'RemoteCommand=none', '-o', 'AddKeysToAgent=no',
    '-o', 'SendEnv=-*',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'PermitLocalCommand=no', '-o', 'ConnectTimeout=8',
    '-o', 'ConnectionAttempts=1', '--', node.transport.alias, `/usr/bin/python3 ${shQuote(node.transport.runnerPath)} rpc`]
}
/** SSH uses the user's already trusted alias/agent, or — for a machine added by IP — this app's own key and known_hosts
 *  (sshDirect.ts). No key discovery, upload, forwarding or retries. */
export function sshCloudRpc(node: CloudNode, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> { return new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new CloudError('cancelled'))
  const proc = spawn('/usr/bin/ssh', sshArguments(node), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    env: { HOME: os.homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C',
      ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}) } })
  const chunks: Buffer[] = []
  let bytes = 0
  let settled = false
  let failure: Error | undefined
  let killTimer: ReturnType<typeof setTimeout> | undefined
  const stop = (error: Error): void => {
    failure ??= error
    proc.kill('SIGTERM')
    killTimer ??= setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL') }, 1000)
    killTimer.unref()
  }
  const abort = (): void => stop(new CloudError('cancelled'))
  const finish = (error?: Error, data?: unknown): void => {
    if (settled) return
    settled = true; clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', abort)
    if (error) reject(error); else resolve(data)
  }
  const timer = setTimeout(() => stop(new CloudError('transport')), 20_000)
  signal?.addEventListener('abort', abort, { once: true })
  proc.stdout.on('data', (chunk: Buffer) => {
    bytes += chunk.length
    // Two 64KiB outputs can expand sixfold when JSON escapes control bytes.
    if (bytes > 1024 * 1024) stop(new CloudError('protocol'))
    else chunks.push(chunk)
  })
  proc.stderr.resume() // Never copy SSH/provider output (possibly paths/credentials) into UI or logs.
  proc.on('error', () => { failure ??= new CloudError('transport'); if (!proc.pid) finish(failure) })
  proc.stdin.on('error', () => { /* close/error below decides; a failed submit is acceptance-unknown. */ })
  proc.on('close', code => {
    if (failure) return finish(failure)
    if (code !== 0) return finish(new CloudError('transport'))
    try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
    catch { finish(new CloudError('protocol')) }
  })
  proc.stdin.end(JSON.stringify(sshRequest(node, body)))
}) }
