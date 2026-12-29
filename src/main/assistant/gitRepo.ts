// 助理目录的本地 git：每次改动一条提交，历史就是撤销机制；「彻底忘记」时把文件从全部历史里抹掉。
//
// 隔离：提交身份固定为助理自己（不借用用户的 git 配置）、不跑任何钩子（core.hooksPath 指空）、不签名。
// purge 用 filter-branch 重写历史，不可恢复：只由用户在记忆页显式点「彻底忘记」触发，且先二次确认（见设计 Q4）。

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { GIT_SAFE } from '../git/gitSafe.ts'
import { PRODUCT_NAME } from '../../shared/brand.ts'

// gc.auto=0 / maintenance.auto=false：提交后别在后台偷偷起 gc 进程 —— 它会占着 .git 里的锁，紧接着的下一次提交就可能撞上（真机验收里见过一次偶发的提交失败，没能复现根因，先关掉这条嫌疑路径）
// GIT_SAFE：仓库自带的 core.fsmonitor 会在 add / commit 读索引时执行任意命令（gitSafe.ts）
const BASE = [...GIT_SAFE, '-c', `user.name=${PRODUCT_NAME} 助理`, '-c', 'user.email=assistant@eas-term.local', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']
/** 同步等待 ms 毫秒（提交是同步接口；只在碰到锁重试时用，最多等几百毫秒） */
const sleepSync = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
const isLockError = (e: unknown): boolean => /index\.lock|Unable to create|another git process/i.test(e instanceof Error ? e.message : String(e))
const SAFE_REL = /^[A-Za-z0-9][A-Za-z0-9/._-]*$/

/** 找一个能用的 git 可执行文件（绝对路径）；找不到返回 null，记忆库照常工作、只是没有版本历史。
 *  纯函数（env / 平台 / 文件存在判断都注入，单测在 gitRepo.test.ts）。
 *  **macOS 上不能盲调 /usr/bin/git**：没装命令行开发者工具时它是个垫片，一跑就弹「安装开发者工具」的系统对话框 ——
 *  记忆库不能因为想记一条记忆就把这个框弹给用户。所以 /usr/bin/git 只在确认 CLT / Xcode 在位时才算数。 */
export function resolveGit(opts: { PATH?: string; platform: NodeJS.Platform; exists: (p: string) => boolean }): string | null {
  const sep = opts.platform === 'win32' ? ';' : ':'
  const exe = opts.platform === 'win32' ? 'git.exe' : 'git'
  const dirs = [...(opts.PATH ?? '').split(sep).filter(Boolean), ...(opts.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])]
  const hasMacDevTools = opts.platform === 'darwin' && (opts.exists('/Library/Developer/CommandLineTools/usr/bin/git') || opts.exists('/Applications/Xcode.app/Contents/Developer/usr/bin/git'))
  for (const d of dirs) {
    const f = path.join(d, exe)
    if (opts.platform === 'darwin' && f === '/usr/bin/git' && !hasMacDevTools) continue
    if (opts.exists(f)) return f
  }
  if (opts.platform === 'darwin' && hasMacDevTools && opts.exists('/usr/bin/git')) return '/usr/bin/git'
  return null
}

/** 没有 git 时的替身：提交 / 抹历史都不做（没有历史，也就没有要抹的东西）。 */
export const NO_GIT_REPO = { commit(): void {}, purge(): void {}, untrack(): void {}, available: false } as const

/** untrack 收的路径：可以以点开头（`.eas/…`），其余同 SAFE_REL */
const SAFE_UNTRACK = /^[A-Za-z0-9._][A-Za-z0-9/._-]*$/

export function createGitRepo(root: string, gitPath = 'git'): { commit(message: string): void; purge(relPaths: string[]): void; untrack(relPaths: string[], message: string): void; available: boolean } {
  // 每条 git 命令都有超时：普通命令 20 秒，重写历史（filter-branch / gc）120 秒；助理目录只有几百个小文件，正常远用不到
  const run = (args: string[], env: NodeJS.ProcessEnv = {}, timeout = 20_000): string => {
    try {
      return execFileSync(gitPath, [...BASE, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env }, timeout, maxBuffer: 8 * 1024 * 1024 })
    } catch (e) {
      // 默认的错误信息只有命令行没有 git 自己的话：把 stderr 带上，排查才有东西看
      const err = e as { stderr?: Buffer | string; status?: number }
      const why = String(err.stderr ?? '').trim().split('\n').join(' | ').slice(0, 500)
      throw new Error(`git ${args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? ''} 失败（退出码 ${err.status ?? '?'}）：${why}`)
    }
  }
  const ensureRepo = (): void => {
    fs.mkdirSync(root, { recursive: true })
    if (!fs.existsSync(path.join(root, '.git'))) run(['init', '-q'])
  }
  const commitOnce = (message: string): void => {
    ensureRepo()
    run(['add', '-A'])
    try { run(['diff', '--cached', '--quiet']); return } catch { /* 有改动才继续 */ }
    run(['commit', '-q', '-m', message])
  }
  // 撞到别的 git 进程占着的锁就等一会儿重试（最多 3 次，总共不超过约 0.6 秒）；别的错误原样抛
  const commitAll = (message: string): void => {
    for (let attempt = 0; ; attempt++) {
      try { return commitOnce(message) } catch (e) {
        if (attempt >= 3 || !isLockError(e)) throw e
        sleepSync(150 * (attempt + 1))
      }
    }
  }
  return {
    available: true,
    commit: commitAll,
    /** 只从索引里拿掉这几个路径并提交（工作区文件不动，历史不重写）。老版本用 add -A 把旧召回库收进了助理目录的仓库（legacyRecall.ts）。
     *  这条提交**只含这几个路径的移除**：在一份临时索引（HEAD 的树）上 rm --cached → write-tree → commit-tree → update-ref（带旧值校验），
     *  真索引里别的暂存不会被带进去（`git commit -- <路径>` 不行：它按工作区内容提交，等于把文件又收回去）。
     *  提交落下之后才动真索引；要是这一步失败，HEAD 已经不含它、真索引还留着条目 —— 下次 ls-files 仍报已跟踪，再调一次就补上（树没变不会再提交）。
     *  提交之前任何一步失败，真索引和 HEAD 都没动过。同步执行，只在助理目录确实跟踪了旧库时跑一次。 */
    untrack(relPaths: string[], message: string): void {
      for (const relPath of relPaths) if (!SAFE_UNTRACK.test(relPath) || relPath.split('/').includes('..')) throw new Error(`不安全的路径：${relPath}`)
      if (!relPaths.length || !fs.existsSync(path.join(root, '.git'))) return
      for (let attempt = 0; ; attempt++) {
        try {
          let head = ''
          try { head = run(['rev-parse', '--verify', '-q', 'HEAD']).trim() } catch { /* 还没有提交：只有索引里有 */ }
          if (head) {
            const tmpIndex = path.join(root, '.git', `eas-untrack-${process.pid}.index`)
            try {
              const env = { GIT_INDEX_FILE: tmpIndex }
              run(['read-tree', 'HEAD'], env)
              run(['rm', '--cached', '--ignore-unmatch', '-q', '--', ...relPaths], env)
              const tree = run(['write-tree'], env).trim()
              if (tree !== run(['rev-parse', 'HEAD^{tree}']).trim()) {
                const commit = run(['commit-tree', tree, '-p', head, '-m', message]).trim()
                run(['update-ref', '-m', `commit: ${message}`, 'HEAD', commit, head])
              }
            } finally { fs.rmSync(tmpIndex, { force: true }) }
          }
          // -f：配 --cached 只跳过「暂存内容与 HEAD / 工作区都不同」的检查（HEAD 刚去掉了它），只动索引、不碰工作区
          run(['rm', '--cached', '-f', '--ignore-unmatch', '-q', '--', ...relPaths])
          return
        } catch (e) {
          if (attempt >= 3 || !isLockError(e)) throw e
          sleepSync(150 * (attempt + 1))
        }
      }
    },
    purge(relPaths: string[]): void {
      for (const relPath of relPaths) if (!SAFE_REL.test(relPath) || relPath.includes('..')) throw new Error(`不安全的路径：${relPath}`)
      if (!relPaths.length) return
      ensureRepo()
      // filter-branch 要求工作区干净：先把眼下未提交的改动（调用方刚删掉的文件、重建的索引）提交掉，反正这个路径马上从全部历史里抹掉
      commitAll('memory: 彻底忘记前的整理')
      // 还没有任何提交就没有历史可抹
      try { run(['rev-parse', '--verify', '-q', 'HEAD']) } catch { return }
      run(['filter-branch', '-f', '--prune-empty', '--index-filter', `git rm --cached --ignore-unmatch -q -- ${relPaths.map((r) => `'${r}'`).join(' ')}`, '--', '--all'], { FILTER_BRANCH_SQUELCH_WARNING: '1' }, 120_000)
      fs.rmSync(path.join(root, '.git', 'refs', 'original'), { recursive: true, force: true })
      run(['reflog', 'expire', '--expire=now', '--all'])
      run(['gc', '-q', '--prune=now'], {}, 120_000)
    }
  }
}
