// 窗口的 pid → 它属于哪个应用（bundle id）。驱动的窗口表只有名字和 pid；Electron / Chrome 类应用的窗口还可能挂在 Helper 进程名下，
// 所以从可执行文件路径认：路径里每一层 .app 都算（外层应用 + 内层 Helper），policy.windowHidden 命中一个就拦。
import { execFile } from 'node:child_process'

const run = (file: string, args: string[]): Promise<string> => new Promise(resolve => {
  // 起不来有时是当场抛（EPERM）：同样当成查不到，规则那边按「认不出」拦
  try { execFile(file, args, { timeout: 3_000, maxBuffer: 1024 * 1024 }, (_e, out) => resolve(String(out ?? ''))) } catch { resolve('') }
})
const ids = new Map<string, string>()

export function appLayers(exe: string): string[] {
  return exe.startsWith('/') ? [...exe.matchAll(/\.app(?=\/)/g)].map(m => exe.slice(0, m.index + 4)) : []
}
/** 查不到的 pid 给空数组：规则那边按「认不出」拦 */
export async function bundlesOf(pids: readonly number[]): Promise<Map<number, string[]>> {
  const want = [...new Set(pids)].filter(p => Number.isInteger(p) && p > 1), out = new Map<number, string[]>()
  if (!want.length) return out
  for (const line of (await run('/bin/ps', ['-p', want.join(','), '-o', 'pid=,comm='])).split('\n')) {
    const m = /^\s*(\d+)\s+(.+)$/.exec(line)
    if (!m) continue
    const list: string[] = []
    for (const app of appLayers(m[2])) {
      if (!ids.has(app)) {
        const id = (await run('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', app + '/Contents/Info.plist'])).trim()
        if (!/^[\w.-]+$/.test(id)) continue
        ids.set(app, id)
      }
      list.push(ids.get(app)!)
    }
    out.set(Number(m[1]), list)
  }
  return out
}
