// ffmpeg 运行器：异步 spawn（不再 spawnSync 阻塞整个插件进程）、全局并发名额、子进程登记、超时与可 kill。
// 登记表是「孤儿 ffmpeg 收尾」的基础：插件进程收到 stdin EOF（宿主停用 / 替换 / 退出）时 killAllChildren()，再配合 pid 文件在下次启动时清残留。
// 插件进程里这是唯一起 ffmpeg 的地方；peek / 3a 代理 / 3b 导出都走它，所以名额与登记是全局一份。
import { spawn } from 'node:child_process'
import os from 'node:os'

let maxConcurrent = 1
let active = 0
const waiting = []
const children = new Set()   // { child, kill }
let onSpawn = null           // pid 文件登记钩子（server.mjs 设置）
let onExit = null

export function setMaxConcurrent(n) { maxConcurrent = Math.max(1, n | 0) }
export function setChildHooks(hooks) { onSpawn = hooks?.onSpawn ?? null; onExit = hooks?.onExit ?? null }
export const liveChildren = () => [...children]

export function killAllChildren() { for (const c of [...children]) c.kill() }

function realSpawn(exe, args, { cwd, timeoutMs, onStderr, captureStdout }) {
  const child = spawn(exe, args, { cwd: cwd ?? os.tmpdir(), stdio: ['ignore', captureStdout ? 'pipe' : 'ignore', 'pipe'], windowsHide: true })
  let stderr = '', stdout = '', killed = false, timedOut = false
  if (captureStdout) child.stdout.on('data', (b) => { if (stdout.length < 200_000) stdout += b })
  child.stderr.on('data', (b) => { stderr = (stderr + b).slice(-4000); try { onStderr?.(String(b)) } catch { /* 回调出错不能影响 ffmpeg */ } })
  const entry = { child, kill: () => { killed = true; try { child.kill('SIGKILL') } catch { /* 已退出 */ } } }
  children.add(entry)
  onSpawn?.(child.pid)
  const timer = setTimeout(() => { timedOut = true; entry.kill() }, timeoutMs)
  const promise = new Promise((resolve) => {
    const done = (status) => { clearTimeout(timer); children.delete(entry); onExit?.(child.pid); resolve({ status, stderr, ...(captureStdout ? { stdout } : {}), killed: killed && !timedOut, timedOut, pid: child.pid }) }
    child.on('error', (e) => { stderr += String(e?.message ?? e); done(-1) })
    child.on('close', (c) => done(c ?? -1))
  })
  return { promise, kill: entry.kill }
}

const next = () => { while (active < maxConcurrent && waiting.length) { const w = waiting.shift(); active++; w() } }

/** 排队跑一次 ffmpeg，返回 { status, stderr, killed, timedOut }。spawnImpl 仅测试注入。 */
export async function runFfmpeg(exe, args, { cwd, timeoutMs = 60000, spawnImpl = realSpawn, onStart, onStderr, captureStdout } = {}) {
  await new Promise((resolve) => { waiting.push(resolve); next() })
  try { const h = spawnImpl(exe, args, { cwd, timeoutMs, onStderr, captureStdout }); onStart?.(h.kill); return await h.promise }
  finally { active--; next() }
}
