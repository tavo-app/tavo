// 灵动岛窗口的渲染入口。
// 刻意不复用主窗口的 main.tsx：那里要装主题、注册 MCP、挂全局 store。
// 这个窗口只做一件事——把主进程推来的快照画出来。
import ReactDOM from 'react-dom/client'
import { Island } from './Island'
import { IslandErrorBoundary } from './IslandErrorBoundary'
import { t } from './i18n'
import './island.css'

// 窗口标题跟着界面语言（0.7.1，发版前审查界面第 12 条：island.html 以前写死「TAVO 状态」，英文界面下读屏念中文）。
// i18n.ts 的语言 store 先订阅（import 时），这里后订阅，回调里读到的已是新语言
const syncTitle = (): void => { document.title = t('island.windowTitle') }
syncTitle()
window.island.onLangChange(syncTitle)

window.addEventListener('error', (e) => console.error('[island:error]', e.error ?? e.message))
// 主窗口的 main.tsx 两个都接了，这里只接了 error 一个——不是有意为之，是漏了。
// 灵动岛这边没有异步操作看似用不上，但 window.island.action 之类的 IPC 调用、
// 以后任何人加一个 await，都可能产生一个没人 catch 的 rejection，静默丢失。
window.addEventListener('unhandledrejection', (e) =>
  console.error('[island:unhandledrejection]', e.reason)
)

document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((link) => {
  fetch(link.href)
    .then((res) => {
      if (!res.ok) console.error('[island] stylesheet-load-failed', link.href, res.status)
    })
    .catch((err) => console.error('[island] stylesheet-load-failed', link.href, String(err)))
})

// 根级错误边界：main 窗口有（main.tsx 的 ErrorBoundary），灵动岛之前没有——
// <Island/> 渲染期间任何一次未捕获异常，React 18 的默认行为是把整棵树卸载成空，
// 表现就是"窗口还在、但里面什么都没有"。见 IslandErrorBoundary.tsx 顶部注释，
// 为什么不能直接复用主窗口那份。
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <IslandErrorBoundary>
    <Island />
  </IslandErrorBoundary>
)
