// 启动开场那一层（2026-12-23）。规矩见 03b「启动开场」：
//   · 嵌在主窗口里的一个独立进程的视图（自己的内存分区 = 自己的渲染进程）：主界面恢复画布时再忙，它也不卡；圆角、移动、红绿灯天然跟着主窗口
//   · 播完、跳过、超时、主界面出事，都当场拆掉视图并结束那个进程，不留后台
//   · 它只是一层皮：不拖慢启动，不接管任何功能；出任何岔子都直接让开
import { app, screen, systemPreferences, WebContentsView, type BrowserWindow } from 'electron'
import path from 'node:path'
import { shouldShowFirstRunChoice } from '../../shared/firstRunChoice.ts'
import { readIntroDone, type IntroReady } from '../../shared/startupIntro.ts'
import { getPrefs } from '../prefs.ts'
import { currentPerfTier } from '../runtime/perfTierService.ts'
import { quietState } from '../verifyBoot/verifyQuiet.ts'
import { devRendererUrl } from '../web/navigationGuard.ts'
import { introAllowed } from './introPolicy.ts'

/** 开场页第一帧画出来之前垫的底，和 intro.css 的 #back 一致 */
const GROUND = '#0e0e10'
/** 画板一直没出来：不等了，直接淡出 */
const GIVE_UP_MS = 12_000
/** 让它淡出之后，这么久还没报播完就硬拆 */
const FADE_MS = 700
/** 画板比字标早好时：打字标 + 停一拍 + 变形 + 飞行，正常约 2.2 秒 */
const FLY_LIMIT_MS = 4_000
/** 关掉视图之后，进程这么久还在就强制结束 */
const KILL_AFTER_MS = 500

let opened = false
let leave: (() => void) | null = null

/** 首启引导的某一页弹出来了：正在播就马上让开（老用户的「装 AI」页要查完登录状态才知道弹不弹，建窗口时判不了） */
export function dismissStartupIntro(): void { leave?.() }

export function attachStartupIntro(win: BrowserWindow): void {
  const forced = !app.isPackaged && process.env.EAS_VERIFY_INTRO === '1'
  const prefs = getPrefs()
  const allowed = introAllowed({
    enabled: prefs.startupIntro, guiding: shouldShowFirstRunChoice(prefs) || prefs.firstRunFlow === 'started', opened, quiet: quietState(), forced,
    reducedMotion: systemPreferences.getAnimationSettings().prefersReducedMotion,
    lowTier: currentPerfTier()?.tier === 'low'
  })
  opened = true
  if (!allowed) return
  try { play(win, forced) } catch (e) { console.warn('[intro] 没播成：', e instanceof Error ? e.message : e) }
}

function play(win: BrowserWindow, forced: boolean): void {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, '../preload/intro.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 自己的内存分区：不和主界面共用渲染进程，关掉就能整个结束
      partition: 'startup-intro',
      backgroundThrottling: false
    }
  })
  const wc = view.webContents
  let over = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const fit = (): void => { const [width, height] = win.getContentSize(); view.setBounds({ x: 0, y: 0, width, height }) }
  const limit = (ms: number, then: () => void): void => { if (timer) clearTimeout(timer); timer = setTimeout(then, ms) }

  const end = (): void => {
    if (over) return
    over = true
    leave = null
    if (timer) clearTimeout(timer)
    if (!win.isDestroyed()) {
      win.webContents.ipc.removeListener('intro:boardShown', onBoard)
      win.off('resize', fit); win.off('closed', end); win.off('unresponsive', end)
      win.webContents.off('before-input-event', onKey); win.webContents.off('render-process-gone', end); win.webContents.off('did-fail-load', onLoadFail)
      win.contentView.removeChildView(view)
    }
    if (wc.isDestroyed()) return
    const pid = wc.getOSProcessId()
    wc.close()
    // 正常十几毫秒就没了；还在就强制结束（按 Electron 自己的进程表认，不怕 pid 被别的程序复用）
    setTimeout(() => { if (pid && app.getAppMetrics().some((m) => m.pid === pid && m.type === 'Tab')) { try { process.kill(pid, 'SIGKILL') } catch { /* 刚好没了 */ } } }, KILL_AFTER_MS)
  }
  const skip = (): void => { if (!over && !wc.isDestroyed()) { wc.send('intro:skip'); limit(FADE_MS, end) } }
  leave = skip
  // 焦点一直在主界面上，按键照常归它；开场只是借这一下让开
  const onKey = (_e: Electron.Event, input: Electron.Input): void => { if (input.type === 'keyDown' && !input.meta) skip() }

  // 画布里的网页 / 插件面板加载失败也会走这个事件，只认主页面自己的
  const onLoadFail = (_e: Electron.Event, _code: number, _why: string, _url: string, mainFrame: boolean): void => { if (mainFrame) end() }

  // 画板真的画出来了（渲染层 boardShown.ts）。只在开场这几秒听，只认主页面自己发的
  let ready: IntroReady | null = null, listening = false
  const onBoard = (e: Electron.IpcMainEvent, pointer: unknown): void => {
    if (over || ready || e.senderFrame !== win.webContents.mainFrame) return
    const c = win.getContentBounds(), p = screen.getCursorScreenPoint()
    const mouse = { x: p.x - c.x, y: p.y - c.y }
    const inside = mouse.x >= 0 && mouse.y >= 0 && mouse.x < c.width && mouse.y < c.height
    // 窗口不在前台时鼠标是别的软件的，不追
    ready = { chase: pointer === true && (forced || win.isFocused()), mouse: inside ? mouse : null }
    // 画板可能比开场页还早好：那就等它能听见了再补发
    if (listening) wc.send('intro:ready', ready)
    win.webContents.off('before-input-event', onKey)
    limit(FLY_LIMIT_MS, end)
  }
  win.webContents.ipc.on('intro:boardShown', onBoard)

  view.setBackgroundColor(GROUND)
  fit()
  win.contentView.addChildView(view)
  win.on('resize', fit); win.once('closed', end); win.once('unresponsive', end)
  win.webContents.on('before-input-event', onKey); win.webContents.once('render-process-gone', end); win.webContents.on('did-fail-load', onLoadFail)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.once('render-process-gone', end)
  wc.once('did-fail-load', end)
  // 只认这个视图自己发来的（webContents.ipc 天然按发送方隔开）
  wc.ipc.once('intro:painted', () => { if (over) return; listening = true; view.setBackgroundColor('#00000000'); if (ready) wc.send('intro:ready', ready) })
  wc.ipc.once('intro:done', (_e, raw: unknown) => {
    const r = readIntroDone(raw)
    end()
    if (win.isDestroyed()) return
    // 视图拿走之后系统不会自己重算指针样子，要等下一次移动；补一下，真指针当场出现
    const at = r.click ?? r.at
    if (at) win.webContents.sendInputEvent({ type: 'mouseMove', ...at })
    if (r.click) for (const type of ['mouseDown', 'mouseUp'] as const) win.webContents.sendInputEvent({ type, ...r.click, button: 'left', clickCount: 1 })
  })
  limit(GIVE_UP_MS, skip)
  const dev = devRendererUrl(process.env, app.isPackaged)
  void (dev ? wc.loadURL(`${dev}/intro.html`) : wc.loadFile(path.join(__dirname, '../renderer/intro.html'))).catch(end)
}
