import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { CloudError } from '../../shared/cloudExecution.ts'
import { collectCloudSnapshot } from './snapshot.ts'

const FIXED_DATE = '2000-01-01T00:00:00Z'

function run(cwd: string, env: Record<string, string>, args: string[], input?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/git', ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd, stdio: ['pipe', 'pipe', 'ignore'],
      env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...env }
    })
    const chunks: Buffer[] = []
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.on('error', () => { clearTimeout(timer); reject(new CloudError('snapshot')) })
    child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new CloudError('snapshot')) })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

/** Builds a synthetic commit (parent = HEAD) whose tree is exactly the isolated-command snapshot
 * (uncommitted edits and approved untracked files included, ignored/unexported files absent).
 * Uses a throwaway index and fixed identity; the user's index, HEAD, branches and worktree are never touched. */
export async function createTaskBase(project: string, includeFiles: readonly string[]): Promise<{ base: string; head: string }> {
  const snapshot = await collectCloudSnapshot(project, includeFiles)
  const root = fs.realpathSync(project)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tavo-task-base-'))
  try {
    const env = {
      GIT_INDEX_FILE: path.join(tmp, 'index'),
      GIT_AUTHOR_NAME: 'TAVO', GIT_AUTHOR_EMAIL: 'tavo@localhost', GIT_AUTHOR_DATE: FIXED_DATE,
      GIT_COMMITTER_NAME: 'TAVO', GIT_COMMITTER_EMAIL: 'tavo@localhost', GIT_COMMITTER_DATE: FIXED_DATE
    }
    const entries: Buffer[] = []
    for (const f of snapshot.files) {
      const data = f.content !== undefined ? Buffer.from(f.content, 'base64') : fs.readFileSync(path.join(root, f.path))
      // The worktree may have moved since the snapshot; the base must match what the snapshot bound.
      if (createHash('sha256').update(data).digest('hex') !== f.sha256) throw new CloudError('snapshot')
      const blob = (await run(root, env, ['hash-object', '-w', '--stdin'], data)).trim()
      entries.push(Buffer.from(`${f.mode & 0o111 ? '100755' : '100644'} ${blob}\t${f.path}\0`))
    }
    await run(root, env, ['update-index', '--add', '-z', '--index-info'], Buffer.concat(entries))
    const tree = (await run(root, env, ['write-tree'])).trim()
    const parent = snapshot.head
    const base = (await run(root, env, ['commit-tree', tree, '-p', parent, '-m', 'tavo: base'])).trim()
    if (!/^[a-f0-9]{40,64}$/.test(base)) throw new CloudError('snapshot')
    return { base, head: parent }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
