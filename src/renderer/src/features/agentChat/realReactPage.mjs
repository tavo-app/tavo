// 真 React 组件放进真浏览器跑的公用底子：打包一段测试用的入口，起一个只属于这次测试的无界面 Chrome（临时用户目录、不联网）。
// 用法见 ui/effects.browser.test.mjs / effectCleanup.browser.test.mjs。harness 里要挂上 window.show，表示页面准备好了；
// api 是在它之前执行的一段脚本（装假的 window.api）。store 是替身，测试里用 window.setStore({...}) 改它。用完必须 close()。没装 Chrome 时 chrome 是 undefined，测试自己跳过。
import assert from 'node:assert/strict'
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
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = fileURLToPath(new URL('../../../../../', import.meta.url))

export async function realReactPage({ harness, api }) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-react-page-'))
  let child, ws
  const close = async () => {
    ws?.close()
    await stopOwnedBrowserChild(child)
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
  }
  try {
    const empty = Object.fromEntries(['.css', '.ttf', '.otf', '.woff', '.woff2', '.png', '.svg', '.jpg', '.jpeg', '.webp', '.gif', '.mp3', '.mp4', '.webm', '.wav'].map((x) => [x, 'empty']))
    const out = await build({
      stdin: { resolveDir: root, sourcefile: 'harness.tsx', loader: 'tsx', contents: harness },
      bundle: true, write: false, jsx: 'automatic', logLevel: 'silent', platform: 'browser', format: 'iife', outdir: path.join(temp, 'out'),
      define: { 'process.env.NODE_ENV': '"development"' }, loader: empty,
      plugins: [{ name: 'store-stub', setup(b) {
        // 渲染层引到的 shared 文件里有 node 内置模块（用不到的那半），正式打包时 vite 也是换成空壳
        b.onResolve({ filter: /^node:/ }, (x) => ({ path: x.path, namespace: 'node' }))
        b.onLoad({ filter: /.*/, namespace: 'node' }, () => ({ contents: 'module.exports = {}', loader: 'js' }))
        b.onResolve({ filter: /(^|\/)store(\/index\.ts)?$/ }, () => ({ path: 'store', namespace: 'stub' }))
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: `import { useSyncExternalStore } from 'react'; const s = { mcpEnabled: true, projects: [], spaces: [], activeProjectId: null, tabs: [], canvas: { frames: [], freeNodes: [], activeSpaceId: 's' },
          runningPtys: new Set(), attentionPtys: new Set(), ptyApproval: {}, ptyAsking: {}, ptyTiming: {}, ptyArtifacts: {}, roles: [], customRoles: [], chatRoles: [], requestConfirm() {} }
          let n = 0; const subs = new Set(), sub = (cb) => { subs.add(cb); return () => subs.delete(cb) }
          window.setStore = (patch) => { Object.assign(s, patch); n++; for (const cb of [...subs]) cb() }
          export const useStore = Object.assign((pick) => { useSyncExternalStore(sub, () => n); return pick(s) }, { getState: () => s, subscribe: sub, setState: window.setStore })`, resolveDir: root }))
      } }]
    })
    const js = out.outputFiles.find((f) => f.path.endsWith('.js')).text
    fs.writeFileSync(path.join(temp, 'page.html'), `<!doctype html><html data-theme="dark"><head><meta charset="utf-8"></head><body><div id="app"></div><script>${api}</script><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`)
    const env = { HOME: temp, USERPROFILE: temp }
    for (const key of ['PATH', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'WINDIR', 'LANG', 'LC_ALL']) if (process.env[key] !== undefined) env[key] = process.env[key]
    child = spawn(chrome, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-component-update', '--disable-sync', '--disable-extensions', '--no-first-run',
      '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
      '--window-size=900,700', '--remote-debugging-port=0', '--user-data-dir=' + path.join(temp, 'profile'), 'about:blank'], { env, stdio: ['ignore', 'ignore', 'ignore'] })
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
    const until = async (label, expression) => {
      for (let i = 0; i < 160; i++) { if (await run(expression)) return; await pause(25) }
      assert.fail(`${label}: ${await run('document.body.innerText.slice(0, 300) + JSON.stringify([window.__err, window.log])')}`)
    }
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('Page.navigate', { url: pathToFileURL(path.join(temp, 'page.html')).href })
    let ready = false
    for (let i = 0; i < 200 && !ready; i++) { ready = await run(`typeof window.show === 'function'`).catch(() => false); if (!ready) await pause(25) }
    assert.ok(ready, 'real React bundle loaded')
    return { run, until, send, close }
  } catch (e) {
    await close()
    throw e
  }
}
