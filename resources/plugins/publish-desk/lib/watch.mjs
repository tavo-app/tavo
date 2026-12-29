// 数据文件变了就通知面板。
//
// 面板原来只在「经宿主调用 desk_* 工具」后收到 tool-result 才刷新。但数据文件谁都能写：
// 没接好自媒体助手的会话里，AI 会自己起一个 server.mjs 把卡片写进来（2026-10-02 实际发生），
// 别的进程、手改文件也一样 —— 这些都绕过了宿主，已经开着的面板一直是空的，要关掉重开才看得到。
// 所以由宿主托管的那个 server 盯住数据目录：数据文件一变就发 notifications/resources/updated，
// 宿主把插件主动发的通知原样转给这个插件的所有面板（pluginHost.ts onNotification）。
//
// 盯的文件：publish-desk.json（批次 + 词库）、P2 起的 assistant-*.json（选题 / 热点 / 洞察 / 配置，见 jsonstore.mjs）、0.4.0 起的 assets.json（素材清单）。
import fs from 'node:fs'

/** 数据文件名：锁（.lock）与临时文件（.xxx.tmp）不算 */
const DATA = /^(publish-desk|assets|assistant-[a-z]+)\.json$/

/** 监听 dir 下的数据文件；变化（按所有数据文件的大小 + 修改时间合并判断）时去抖后回调一次。返回停止函数 */
export function watchData(dir, onChange, debounceMs = 120) {
  fs.mkdirSync(dir, { recursive: true })
  const sig = () => {
    let names
    try { names = fs.readdirSync(dir).filter((n) => DATA.test(n)).sort() } catch { return '' }
    return names.map((n) => { const st = fs.statSync(`${dir}/${n}`, { throwIfNoEntry: false }); return st ? `${n}:${st.size}:${st.mtimeMs}:${st.ino}` : '' }).join('|')
  }
  let last = sig(), timer = null
  const queueScan = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const now = sig()
      if (now === last) return
      last = now
      try { onChange() } catch {}
    }, debounceMs)
  }
  // 监听目录而不是文件：store 是写临时文件再 rename 覆盖，文件句柄每次都换，盯文件会在第一次写入后失效
  const watcher = fs.watch(dir, (_event, name) => {
    if (name && !DATA.test(name)) return // 锁文件、临时文件、别的文件不算
    queueScan()
  })
  watcher.on('error', () => {}) // 目录被删之类：不让插件进程因此崩掉，面板仍可手动刷新
  // macOS 原生订阅异步生效，返回后紧接的首次写入可能没事件；只补一次启动核对，不轮询。
  // 与真实事件共用去抖及签名，静止/锁/临时文件不通知，迟到事件也不会重复通知。
  queueScan()
  return () => { clearTimeout(timer); watcher.close() }
}
