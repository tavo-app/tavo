// 插件进程退出时收掉自己起的 ffmpeg 子进程。宿主 close() 是 stdin.end() 后立刻 SIGTERM（mcpClient.ts），
// 没有处理器的 node 进程会被直接杀掉、子进程成孤儿——所以 stdin 结束、SIGTERM / SIGINT / SIGHUP、exit 都要接。
// Windows 的 TerminateProcess 与任何平台的 SIGKILL 拦不住，那种情况靠 orphans.mjs 的 pid 文件在下次启动时清。
import { killAllChildren } from './ffmpegRun.mjs'
import { clearAll } from './orphans.mjs'

export function installShutdownHooks({ proc = process, dir } = {}) {
  let done = false
  const shutdown = () => {
    if (done) return
    done = true
    try { killAllChildren() } catch { /* 尽力而为 */ }
    try { clearAll(dir ? { dir } : undefined) } catch { /* 尽力而为 */ }
  }
  const exit = () => { shutdown(); proc.exit(0) }
  proc.stdin?.on('end', exit)
  proc.stdin?.on('close', exit)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) proc.on(sig, exit)
  proc.on('exit', shutdown)
  return shutdown
}
