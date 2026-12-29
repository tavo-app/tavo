import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { looksLikePrivateKey } from '../attachments/credentials.ts'
import { CLOUD_MAX_BYTES, CLOUD_MAX_FILES, CloudError, exportableFile, type CloudSnapshot } from '../../shared/cloudExecution.ts'

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => execFile('/usr/bin/git', ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
    env: { HOME: os.homedir(), PATH: '/usr/bin:/bin', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  }, (error, out) => error ? reject(new CloudError('snapshot')) : resolve(out)))
}
export function digestManifest(files: CloudSnapshot['files']): string {
  return createHash('sha256').update(JSON.stringify(files.map(f => [f.path, f.sha256, f.mode]))).digest('hex')
}
/** Reads only an explicitly authorized Git root; never follows a symlink or exports ignored secrets. */
export async function createCloudSnapshot(project: string, includeFiles: readonly string[]): Promise<CloudSnapshot> {
  return collectCloudSnapshot(project, includeFiles)
}

/** Internal exporter shared with registered test profiles. A scoped request requires every
 * literal name, including its untracked consent; it never broadens a failed selection. */
export async function collectCloudSnapshot(project: string, includeFiles: readonly string[], scope?: readonly string[]): Promise<CloudSnapshot> {
  if (scope && (!scope.length || scope.length > 128 || scope.some(f => !exportableFile(f)))) throw new CloudError('snapshot')
  const spec = scope ? ['--', ...scope] : []
  const root = fs.realpathSync(project)
  if ((await git(root, ['rev-parse', '--show-toplevel'])).trim() !== root) throw new CloudError('snapshot')
  const head = (await git(root, ['rev-parse', 'HEAD'])).trim()
  if (!/^[a-f0-9]{40,64}$/.test(head)) throw new CloudError('snapshot')
  const tracked = (await git(root, ['--literal-pathspecs', 'ls-files', '--cached', '-z', ...spec])).split('\0').filter(Boolean)
  const changed = new Set((await git(root, ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', head, '--', ...(scope ?? [])])).split('\0'))
  const extra = new Set(scope ? scope.filter(f => includeFiles.includes(f)) : includeFiles)
  if (scope && scope.some(f => !tracked.includes(f) && !extra.has(f))) throw new CloudError('snapshot')
  const names = [...new Set(scope ?? [...tracked, ...extra])].filter(exportableFile).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  if (names.length > CLOUD_MAX_FILES) throw new CloudError('snapshot')
  let bytes = 0
  const files: CloudSnapshot['files'] = []
  for (const name of names) {
    const abs = path.join(root, name)
    let stat: fs.Stats
    try { stat = fs.lstatSync(abs) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !scope && !extra.has(name)) continue; throw new CloudError('snapshot') }
    // Also catches a symlink in a parent directory. Submodules are not implicitly exported.
    if (!stat.isFile() || fs.realpathSync(abs) !== abs || (bytes += stat.size) > CLOUD_MAX_BYTES) throw new CloudError('snapshot')
    const fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    let data: Buffer
    try {
      const opened = fs.fstatSync(fd)
      if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) throw new CloudError('snapshot')
      data = fs.readFileSync(fd)
    } finally { fs.closeSync(fd) }
    for (let offset = 0; offset < data.length; offset += 60 * 1024)
      if (looksLikePrivateKey(data.subarray(offset, offset + 64 * 1024))) throw new CloudError('snapshot')
    const after = fs.lstatSync(abs)
    if (data.length !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino || fs.realpathSync(abs) !== abs) throw new CloudError('snapshot')
    files.push({ path: name, sha256: createHash('sha256').update(data).digest('hex'), mode: stat.mode & 0o111 ? 0o755 : 0o644,
      ...(changed.has(name) || extra.has(name) ? { content: data.toString('base64') } : {}) })
  }
  const snapshot = { head, digest: digestManifest(files), files }
  // Runner's total request cap is 50MiB. Refuse before durable submission, not as unknown acceptance.
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 48 * 1024 * 1024) throw new CloudError('snapshot')
  return snapshot
}
