import { execFile } from 'node:child_process'
import os from 'node:os'
import { CloudError, type CloudNode } from '../../shared/cloudExecution.ts'
import { directArgs, shQuote } from './sshDirect.ts'

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Pure: the `git push` argv/env that puts one exact commit (the one the snapshot names) into the machine's
 *  bare repo for this project, over the same already-trusted SSH alias the Runner RPC channel uses
 *  (transport.ts). Unlike that channel, a push genuinely needs the remote to run git-receive-pack, so
 *  RemoteCommand=none (used there) would break it — this is deliberately a separate, slightly less
 *  locked-down option set, not a relaxation of transport.ts itself.
 *
 *  Target ref is `refs/eas-cloud/<commit>` — outside refs/heads, so never a branch the user might use, and
 *  named after the commit, so creating it is never a non-fast-forward: a local rebase / branch switch /
 *  amend still pushes fine and nothing is ever forced (终审 I1). The Runner only ever reads it back by that
 *  exact SHA (runner.py `git archive <head>`), never by name. Refs accumulate one per pushed commit; they
 *  are tiny and keep every in-flight job's commit reachable (no gc race). */
export function provisionPushArgs(node: Pick<CloudNode, 'transport'>, commit: string): { args: string[]; env: Record<string, string> } {
  if (!COMMIT.test(commit)) throw new CloudError('configuration')
  return {
    args: ['push', '--quiet', `${node.transport.alias}:${node.transport.repo}`, `${commit}:refs/eas-cloud/${commit}`],
    env: sshGitEnv(node.transport)
  }
}
/** git 走 SSH 时的环境：推基线（provisionPush）与取回子任务分支（taskPull.ts）共用这一份，别各写一份。
 *  给了直连的 transport（填 IP 添加的机器）就带上应用自己的钥匙与 known_hosts；不给 / 别名机器照旧走用户的 SSH 配置。 */
export function sshGitEnv(transport?: Pick<CloudNode['transport'], 'alias' | 'direct'>): Record<string, string> {
  return {
    HOME: os.homedir(), PATH: '/usr/bin:/bin', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    // git passes this to `sh -c`: the static part is safe to join as is; the direct-connection options carry file paths and are shell-quoted one by one.
    GIT_SSH_COMMAND: '/usr/bin/ssh' + (transport?.direct ? directArgs(transport.alias, transport.direct).map(a => ' ' + shQuote(a)).join('') : '') + ' -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8 -o ConnectionAttempts=1'
  }
}
/** Runs the push above from the project's own working tree. Never fetches, never force-pushes, never
 *  touches a local ref. Not unit-tested against a real network — same limitation transport.ts already has
 *  for its own spawn (see rpc.test.ts: only sshArguments(), the pure argv builder, is tested there too). */
export function provisionPush(project: string, node: Pick<CloudNode, 'transport'>, commit: string, signal?: AbortSignal): Promise<void> {
  let built: ReturnType<typeof provisionPushArgs>
  try { built = provisionPushArgs(node, commit) } catch (error) { return Promise.reject(error) }
  const { args, env } = built
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CloudError('cancelled'))
    const child = execFile('/usr/bin/git', args, { cwd: project, env, timeout: 30_000 }, error => { error ? reject(new CloudError('transport')) : resolve() })
    const abort = (): void => { child.kill('SIGTERM') }
    signal?.addEventListener('abort', abort, { once: true })
    child.on('close', () => signal?.removeEventListener('abort', abort))
  })
}
