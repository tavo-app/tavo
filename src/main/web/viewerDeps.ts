// 查看器包按需下载的 electron 胶水（文件预览适配器 Task 3）：单例 + 三个 IPC。下载逻辑全在 viewerDepsCore.ts（零 electron，有单测）。
//
// - 单例 viewerDeps()：dir = userData/deps，base = depsBase(process.env, app.isPackaged)（正式包恒为 eas.biily.top/deps/，
//   验收实例才可能指向 127.0.0.1，三道条件见 viewerDepsCore.ts 头注释），fetch = net.fetch（走 Chromium 网络栈与系统代理）。
// - viewer:status(id) → { installed }（只读，进了 recoveryAdmission 的 reads）；viewer:download(id) → ViewerDownloadResult，
//   进度只推给发起的那个窗口（viewer:downloadProgress，≤ 10 次/秒，done / error 不节流）；viewer:cancel(id)。
//   **取消是全局的**：同一个包主进程里只有一个任务，任何窗口点取消，所有加入者都拿到 cancelled（viewerDepsCore.ts 头注释）。
// - IPC 收到的 id 先过 assertViewerBundleId：不是 'model' / 'pdf' 直接抛，不碰文件、不发请求。
// - 只回错误码，不回句子（句子在渲染层词典 viewer.preview.dl.<code>）。
// - 第一次 viewer:status 时顺手懒清理 userData/deps/ 下我们自己的旧文件（cleanupLegacy：旧 3D 查看器那份脚本与版本不对的包，
//   只认精确名字；计划层取法 12，Task 7 接上）。只跑一次，删不掉的下次启动再试；不等它，查询照常回。
import { app, net } from 'electron'
import path from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { assertViewerBundleId, createViewerDepsCore, depsBase, throttleProgress, type ViewerDepsCore } from './viewerDepsCore.ts'
import { VIEWER_BUNDLES } from '../../shared/viewerDeps.ts'

let core: ViewerDepsCore | null = null
let legacyCleaned = false

export function viewerDeps(): ViewerDepsCore {
  core ??= createViewerDepsCore({
    dir: path.join(app.getPath('userData'), 'deps'),
    bundles: VIEWER_BUNDLES,
    base: depsBase(process.env, app.isPackaged),
    fetch: (url, init) => net.fetch(url, init)
  })
  return core
}

export function registerViewerDepsHandlers(): void {
  guardedHandle('viewer:status', async (_e, id: unknown) => {
    const bundle = assertViewerBundleId(id)
    if (!legacyCleaned) {
      legacyCleaned = true
      void viewerDeps().cleanupLegacy().catch(() => {})
    }
    return { installed: await viewerDeps().installed(bundle) }
  })
  guardedHandle('viewer:download', (e, id: unknown) => {
    const bundle = assertViewerBundleId(id)
    const wc = e.sender
    return viewerDeps().download(bundle, throttleProgress((p) => { if (!wc.isDestroyed()) wc.send('viewer:downloadProgress', p) }))
  })
  guardedHandle('viewer:cancel', (_e, id: unknown) => { viewerDeps().cancel(assertViewerBundleId(id)) })
}
