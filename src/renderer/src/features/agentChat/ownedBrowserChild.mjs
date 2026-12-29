// Verification-only lifecycle helper. The caller supplies its own spawned child object;
// no PID discovery, process-name kill, user browser or application dependency.
import fs from 'node:fs'
import path from 'node:path'

export async function stopOwnedBrowserChild(child, { graceMs = 3000, killMs = 3000 } = {}) {
 const stopped = () => !child?.pid || child.exitCode !== null || child.signalCode !== null
 if (stopped()) return
 // Hold the single exit promise BEFORE signaling. Signal exit leaves exitCode=null;
 // signalCode is the second half of the stopped predicate, not permission to await exit twice.
 const exited = new Promise(resolve => child.once('exit', () => resolve(true)))
 const wait = async ms => {
  let timer
  try { return await Promise.race([exited, new Promise(resolve => { timer = setTimeout(() => resolve(false), ms) })]) }
  finally { clearTimeout(timer) }
 }
 child.kill('SIGTERM')
 if (await wait(graceMs) || stopped()) return
 child.kill('SIGKILL')
 if (!await wait(killMs) && !stopped()) throw Error('owned browser child did not exit after SIGKILL')
}

/**
 * 等自己起的无头 Chrome 报出调试端口。别在各个测试里自己写循环：几个 Chrome 同时启动时，macOS 上偶尔整批卡约 25 秒才起来
 * （2026-12-10 实测 6 / 12 个并发，最后都起得来），早先各处写的 4 秒 / 15 秒会把这当成失败。
 * 文件是先建出来、后写内容的，读到空的接着等。
 */
export async function ownedBrowserPort(child, profileDir, { waitMs = 60000, stepMs = 50 } = {}) {
 const until = Date.now() + waitMs
 for (;;) {
  try { const port = fs.readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; if (port) return port } catch {}
  if (child.exitCode !== null || child.signalCode !== null) throw Error('owned browser exited ' + (child.exitCode ?? child.signalCode))
  if (Date.now() >= until) throw Error('owned browser debugger never came up')
  await new Promise((resolve) => setTimeout(resolve, stepMs))
 }
}
