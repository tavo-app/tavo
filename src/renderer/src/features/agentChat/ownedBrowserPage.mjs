// 只给 *.browser.test.mjs 用：把一小段挂载代码连同真组件、真样式打包，放进自己起的无头 Chrome 里看。
// 只用自己起的浏览器（临时用户目录、域名解析全指空、不联网），不碰用户的浏览器 / 应用 / 凭证。没装 Chrome 的机器 chrome 是 undefined，调用方跳过。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { ownedBrowserPort, stopOwnedBrowserChild } from './ownedBrowserChild.mjs'

export const chrome = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')
].find((p) => p && fs.existsSync(p))

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const EMPTY = ['.ttf', '.otf', '.woff', '.woff2', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.wav']

/**
 * contents：挂载代码（tsx，路径从仓库根写起），要在 window 上留一个 `show`；install(lang)：页面里最先跑的替身（window.api 等），不许引外面的变量；
 * store：`../../store` 换成的替身源码（整个 store 不进包）。用完一定要 close()。
 */
export async function ownedBrowserPage({ contents, install, store, plugins = [] }) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-owned-page-'))
  let child, ws
  const close = async () => {
    ws?.close()
    await stopOwnedBrowserChild(child)
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
  }
  try {
    const result = await build({
      stdin: { contents, resolveDir: root, sourcefile: 'harness.tsx', loader: 'tsx' },
      bundle: true, write: false, outdir: path.join(temp, 'out'), platform: 'browser', format: 'iife', jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"production"' },
      loader: { '.png': 'dataurl', '.svg': 'dataurl', ...Object.fromEntries(EMPTY.map((ext) => [ext, 'empty'])) },
      plugins: [{
        name: 'stub-store', setup(b) {
          b.onResolve({ filter: /(^|\/)store(\.ts|\/index(\.ts)?)?$/ }, () => ({ path: 'store', namespace: 'stub-store' }))
          b.onLoad({ filter: /^store$/, namespace: 'stub-store' }, () => ({ contents: store, loader: 'ts' }))
        }
      }, ...plugins],
      logLevel: 'silent'
    })
    const [js, css] = ['.js', '.css'].map((ext) => result.outputFiles.find((f) => f.path.endsWith(ext))?.text ?? '')
    fs.writeFileSync(path.join(temp, 'page.js'), js)
    for (const lang of ['zh', 'en']) {
      fs.writeFileSync(path.join(temp, `${lang}.html`), `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="app"></div><script>(${install.toString()})(${JSON.stringify(lang)})</script><script src="page.js"></script></body></html>`)
    }

    const env = { HOME: temp, USERPROFILE: temp }
    for (const key of ['PATH', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'WINDIR', 'LANG', 'LC_ALL']) if (process.env[key] !== undefined) env[key] = process.env[key]
    child = spawn(chrome, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-component-update', '--disable-sync', '--disable-extensions', '--no-first-run',
      '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      // Chrome 159 起沙箱 iframe 默认进独立进程，无头模式下 CDP 合成的鼠标事件在插件面板的真实版式里进不去（落到外层页面的 <iframe> 元素上，
      // 面板里的按钮收不到，pluginUnsupported.browser.test.mjs 8 条卡在「等宿主回执」）。关掉这一项，沙箱 iframe 和 158 及以前一样留在页面进程里。
      // 只影响测试自己起的这个浏览器；产品跑在 Electron 自带的内核里，不走这里。2026-12-14 实测：158 不加也绿，159 不加红 8 条、加了 15 条全绿。
      '--disable-features=IsolateSandboxedIframes',
      '--remote-debugging-port=0', '--user-data-dir=' + path.join(temp, 'profile'), 'about:blank'], { env, stdio: ['ignore', 'ignore', 'ignore'] })
    const port = await ownedBrowserPort(child, path.join(temp, 'profile'))
    const tab = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((x) => x.type === 'page')
    ws = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
    let id = 0
    const pending = new Map()
    ws.onmessage = (e) => { const d = JSON.parse(e.data); pending.get(d.id)?.(d); pending.delete(d.id) }
    const send = async (method, params = {}) => {
      const r = await new Promise((resolve, reject) => {
        const key = ++id
        const timer = setTimeout(() => { pending.delete(key); reject(Error('CDP timeout: ' + method)) }, 15000)
        pending.set(key, (d) => { clearTimeout(timer); resolve(d) })
        ws.send(JSON.stringify({ id: key, method, params }))
      })
      if (r.error) throw Error(JSON.stringify(r.error))
      return r.result
    }
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result?.value
    }
    const until = async (expression, what) => {
      for (let i = 0; i < 200; i++) { if (await run(expression).catch(() => false)) return; await pause(25) }
      throw Error(`${what}: ${await run(`document.body.innerText`).catch(String)}`)
    }
    const open = async (lang, theme = 'dark') => {
      await send('Page.navigate', { url: pathToFileURL(path.join(temp, `${lang}.html`)).href })
      await until(`location.href.endsWith('/${lang}.html') && typeof window.show === 'function'`, 'the bundle loaded')
      await run(`document.documentElement.dataset.theme = '${theme}'`)
    }
    /** 有限的动画 / 过渡都走完（转圈不管） */
    const settled = () => run(`(async () => { for (let i = 0; i < 3; i++) { await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await Promise.all(document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => {}))) } })()`)
    const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false })
    const picture = async () => (await send('Page.captureScreenshot', { format: 'png' })).data
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await size(1200, 860)
    return { open, run, send, until, settled, size, picture, close }
  } catch (e) {
    await close()
    throw e
  }
}
