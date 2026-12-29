// 项目引用的 git 只读信息：remote / branch / commit。给团队卡片用，只读三条固定命令。
// 安全：execFile（无 shell）、固定参数数组白名单、cwd 是已校验的目录、3 秒超时、输出上限 64KB。
// 带凭证的 https 地址整条丢弃（不把 token 发给同伴）；项目的磁盘路径不进返回值。
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { cleanLine, validBranch, validCommit, validRemote } from '../../shared/roomCards.ts'
import { GIT_SAFE } from '../git/gitSafe.ts'

export type Runner = (args: string[], cwd: string) => Promise<string>
export interface ProjectRef { remote?: string; branch?: string; commit?: string }

export const GIT_REMOTE: readonly string[] = ['remote', 'get-url', 'origin']
export const GIT_BRANCH: readonly string[] = ['rev-parse', '--abbrev-ref', 'HEAD']
export const GIT_COMMIT: readonly string[] = ['rev-parse', '--short=12', 'HEAD']
export const GIT_ALLOWED: readonly (readonly string[])[] = [GIT_REMOTE, GIT_BRANCH, GIT_COMMIT]

// GIT_SAFE 只在这里前置：GIT_ALLOWED 白名单管的是调用方能传进来的参数，安全参数不进白名单（fetch 会读索引，触发 fsmonitor）
export const defaultRunner: Runner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('git', [...GIT_SAFE, ...args], { cwd, timeout: 3000, maxBuffer: 64 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })

const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }
const CRED = /^https:\/\/[^/]*@/i

export async function readProjectRef(dir: string, run: Runner = defaultRunner): Promise<ProjectRef> {
  if (typeof dir !== 'string' || !dir || !isDir(dir)) return {}
  const one = async (args: readonly string[]): Promise<string> => {
    try { return cleanLine(await run([...args], dir)) ?? '' } catch { return '' }
  }
  const [remote, branch, commit] = await Promise.all([one(GIT_REMOTE), one(GIT_BRANCH), one(GIT_COMMIT)])
  const out: ProjectRef = {}
  if (remote && !CRED.test(remote) && validRemote(remote)) out.remote = remote
  if (branch && branch !== 'HEAD' && validBranch(branch)) out.branch = branch
  if (commit && validCommit(commit)) out.commit = commit
  return out
}

export type FetchResult = { ok: true } | { ok: false; error: 'bad-input' | 'no-match' | 'fetch-failed' }

/** 队友点一张项目引用卡片上的「拉取到本地」：在本机项目里找 origin 等于这张卡片 remote 的那一个，
 *  只对它跑 `git fetch origin <branch>`（不 checkout、不碰工作区）。按顺序找到第一个就停，不继续探测其余候选。
 *  remote / branch 复用发卡片时的同一套格式校验——跨 IPC 边界的值不二次信任。 */
export async function fetchProjectRef(remote: string, branch: string, projectPaths: readonly string[], run: Runner = defaultRunner): Promise<FetchResult> {
  if (!validRemote(remote) || !validBranch(branch)) return { ok: false, error: 'bad-input' }
  let target: string | null = null
  for (const dir of projectPaths) {
    if (!isDir(dir)) continue
    let actual = ''
    try { actual = cleanLine(await run([...GIT_REMOTE], dir)) ?? '' } catch { continue }
    if (actual === remote) { target = dir; break }
  }
  if (target === null) return { ok: false, error: 'no-match' }
  // `--` 不能省：它把后面那个词钉成「位置参数」，就算哪天 validBranch 放宽了也不会被 git 当成选项
  try { await run(['fetch', 'origin', '--', branch], target); return { ok: true } }
  catch { return { ok: false, error: 'fetch-failed' } }
}
