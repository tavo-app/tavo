// 主窗口（带 preload 的那个）只允许应用内导航：开发服务器同源，或 renderer 目录下的 file 页面。
// 其余 URL（拖进来的链接、window.open）一律不在主窗口里打开——否则远程页面拿到 window.api。零 electron。
import path from 'node:path'

/** 开发服务器地址：**只在没打包时**认 `ELECTRON_RENDERER_URL`，打包后恒为空。
 *  这个变量决定主窗口 / 灵动岛加载哪个页面，下面的 isAppNavigation 也把它的来源当成应用自己的页面；
 *  正式包的进程环境里哪怕真带着它也不认（和验收开关必须判没打包是同一个道理）。
 *  主进程里读这个变量的**唯一入口**：别处直接读 process.env 会被 navigationGuard.test.ts 的扫描拦住。
 *  调用方传 `app.isPackaged`；这里不引 electron，好单测。 */
export function devRendererUrl(env: { ELECTRON_RENDERER_URL?: string }, packaged: boolean): string | undefined {
  if (packaged) return undefined
  return env.ELECTRON_RENDERER_URL || undefined
}

export function isAppNavigation(url: string, env: { devUrl?: string; rendererDir: string }): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (env.devUrl) {
    try { const dev = new URL(env.devUrl); if (u.origin === dev.origin && u.protocol === dev.protocol) return true } catch { /* 无效 dev 地址就不认 */ }
  }
  if (u.protocol !== 'file:') return false
  const file = path.resolve(decodeURIComponent(u.pathname))
  const dir = path.resolve(env.rendererDir)
  return file === path.join(dir, 'index.html') || file.startsWith(dir + path.sep)
}
