// 杀「进程 + 它的子进程」。插件进程的子进程（ffmpeg）在插件被 SIGKILL 时会变孤儿继续写盘（3a-0 评审）。
// 这是 mcpClient.close() 在「2 秒内没自己退出」那一步用的兜底：
//  · macOS / Linux：先 `pkill -KILL -P <pid>` 杀它的直接子进程，再 SIGKILL 它自己（插件只起一层子进程，不需要递归）；
//  · Windows：`taskkill /pid <pid> /T /F` 连进程树一起杀（Windows 上 SIGTERM 就是 TerminateProcess，插件里的信号处理器根本不会跑）。
// 非法 pid（≤1 / 非整数）一律不执行：`pkill -P 1` 会杀光 init 的所有子进程。**所有插件共用，改它要回归每个插件的启停。**
import { execFileSync } from 'node:child_process'

export interface TreeKillDeps {
  platform: NodeJS.Platform
  execFileSync: (file: string, args: string[]) => unknown
  kill: (pid: number, signal: NodeJS.Signals) => void
}

const real: TreeKillDeps = {
  platform: process.platform,
  execFileSync: (file, args) => execFileSync(file, args, { stdio: 'ignore', timeout: 3000, windowsHide: true }),
  kill: (pid, signal) => { process.kill(pid, signal) }
}

/** mcpClient.close() 的 2 秒兜底该不该动手：进程已经退出就不能再按旧 PID 杀——PID 可能已被系统复用，
 *  `taskkill /T`、`pkill -P` 会连带杀掉不相干的进程树（Windows 上 SIGTERM 就是 TerminateProcess，几乎每次关闭走到兜底时它都已经没了）。0.4.132 发版前审查抓到。 */
export function shouldTreeKill(p: { pid?: number; exitCode: number | null; signalCode: NodeJS.Signals | null }): boolean {
  return Number.isInteger(p.pid) && (p.pid as number) > 1 && p.exitCode === null && p.signalCode === null
}

export function killProcessTree(pid: number, deps: TreeKillDeps = real): void {
  if (!Number.isInteger(pid) || pid <= 1) return
  if (deps.platform === 'win32') {
    try { deps.execFileSync('taskkill', ['/pid', String(pid), '/T', '/F']); return } catch { /* 退回普通 kill */ }
  } else {
    try { deps.execFileSync('pkill', ['-KILL', '-P', String(pid)]) } catch { /* 没有子进程时 pkill 返回非零，正常 */ }
  }
  try { deps.kill(pid, 'SIGKILL') } catch { /* 已经没了 */ }
}
