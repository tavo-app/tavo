// 孤儿 ffmpeg 的兜底：插件被 SIGKILL（或 Windows 的 TerminateProcess）时任何退出钩子都跑不了，ffmpeg 子进程会继续写盘。
// 办法：起子进程时把它的 pid 记进 `<tmp>/eas-video-studio-ffmpeg-<插件自己的 pid>.json`；插件下次启动时扫这些文件，
// 对「插件进程已经死了」的文件，杀掉里面仍存活且进程名确实是 ffmpeg 的子进程（防 pid 被别的程序复用而误杀），再删文件。
// 插件还活着的文件（另一个宿主实例）一律不碰。非法 pid（非整数、≤1）一律不杀。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const PREFIX = 'eas-video-studio-ffmpeg-'
export const pidFilePath = (pluginPid, dir = os.tmpdir()) => path.join(dir, `${PREFIX}${pluginPid}.json`)
const okPid = (n) => Number.isInteger(n) && n > 1

function read(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && Array.isArray(j.children) ? j : null } catch { return null } }
function write(file, plugin, children) {
  if (!children.length) { try { fs.rmSync(file, { force: true }) } catch { /* 已经没了 */ } return }
  try { fs.writeFileSync(file, JSON.stringify({ plugin, children })) } catch { /* tmp 写不了就算了：只是兜底 */ }
}

export function registerChild(pid, { dir = os.tmpdir(), pluginPid = process.pid } = {}) {
  if (!okPid(pid)) return
  const f = pidFilePath(pluginPid, dir), cur = read(f)?.children ?? []
  if (!cur.includes(pid)) write(f, pluginPid, [...cur, pid])
}
export function unregisterChild(pid, { dir = os.tmpdir(), pluginPid = process.pid } = {}) {
  const f = pidFilePath(pluginPid, dir), cur = read(f)?.children
  if (cur) write(f, pluginPid, cur.filter((p) => p !== pid))
}
export function clearAll({ dir = os.tmpdir(), pluginPid = process.pid } = {}) { try { fs.rmSync(pidFilePath(pluginPid, dir), { force: true }) } catch { /* 已经没了 */ } }

const defaults = {
  isAlive: (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } },
  pluginAlive: (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } },
  // 只在 posix 上核对进程名；Windows 上没有可靠的零依赖办法，宁可不杀（由宿主 taskkill /T 兜底）
  procName: (pid) => { if (process.platform === 'win32') return ''; const r = spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : '' },
  kill: (pid) => { try { process.kill(pid, 'SIGKILL') } catch { /* 已经没了 */ } }
}

/** 启动时调用一次。返回 { killed }。依赖都可注入（测试用）。 */
export function reapStale(deps = {}) {
  const d = { ...defaults, dir: os.tmpdir(), ...deps }
  let killed = 0, names
  try { names = fs.readdirSync(d.dir).filter((n) => n.startsWith(PREFIX) && n.endsWith('.json')) } catch { return { killed } }
  for (const n of names) {
    const file = path.join(d.dir, n), j = read(file)
    if (!j) { try { fs.rmSync(file, { force: true }) } catch { /* 清不掉就算了 */ } continue }
    if (okPid(j.plugin) && d.pluginAlive(j.plugin)) continue     // 另一个活着的插件实例的文件，不碰
    for (const pid of j.children) {
      if (!okPid(pid) || !d.isAlive(pid)) continue
      if (!/ffmpeg/i.test(d.procName(pid))) continue              // pid 被复用成别的程序了
      d.kill(pid); killed++
    }
    try { fs.rmSync(file, { force: true }) } catch { /* 清不掉就算了 */ }
  }
  return { killed }
}
