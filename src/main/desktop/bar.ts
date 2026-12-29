// 操作电脑的小条（2026-12-21）：有对话在操作电脑时，屏幕顶上那一条；要点头时展开成卡。
// 单独一扇很轻的窗口，不改灵动岛。它只显示主进程给的状态，只会发「停止 / 同意 / 不同意 / 回主窗口 / 报尺寸」。
// 不抢焦点、盖得住全屏应用，做法同 island/island.ts 的 createIsland（为什么要 panel、focusable:false、skipTransformProcessType 见那边）。
import { app, BrowserWindow, screen } from 'electron'
import path from 'node:path'
import type { DesktopState } from '../../shared/desktop.ts'
import { langArg } from '../i18n.ts'
import { guardedOn } from '../ipcGuard.ts'
import { devRendererUrl } from '../web/navigationGuard.ts'
import { islandBottom, notchOf, setDeskbarWindow } from '../island/island.ts'
import { islandHiddenState } from '../verifyBoot/verifyQuiet.ts'
import { barHit, barPlace, type BarSize } from './barPlace.ts'

/** 收起时等气泡的高度过渡走完再缩窗口（useBubbleMotion 240ms + 余量） */
const SHRINK_MS = 280
/** 多久看一次鼠标在不在岛或气泡上 */
const HIT_MS = 100
const START: BarSize = { w: 516, h: 106 }

export interface DeskbarDeps { stop(): void; back(): void; answer(id: string, yes: boolean): void; state(): DesktopState | null }

export function registerDeskbar(deps: DeskbarDeps): { update(s: DesktopState): void; level(level: number, bands: number[]): void } {
  let win: BrowserWindow | null = null
  let size = START
  let top: BarSize = { w: START.w, h: 0 }
  let hit: ReturnType<typeof setInterval> | null = null
  let through = false
  let shrink: ReturnType<typeof setTimeout> | null = null
  let follow: ReturnType<typeof setInterval> | null = null
  let last = ''

  const place = (): ReturnType<typeof barPlace> => {
    const d = screen.getPrimaryDisplay()
    return barPlace({ bounds: d.bounds, workArea: d.workArea, notch: notchOf(d), below: islandBottom() }, size)
  }
  function push(): void {
    if (!win || win.isDestroyed()) return
    const p = place(), key = JSON.stringify(p.rect)
    if (key !== last) { last = key; win.setBounds(p.rect, false) }
    win.webContents.send('deskbar:state', { state: deps.state(), notchW: p.notchW })
  }
  function open(): void {
    if (win && !win.isDestroyed()) return
    last = ''; size = START; top = { w: START.w, h: 0 }; through = false
    const w = win = new BrowserWindow({
      ...place().rect, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, focusable: false, ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}), alwaysOnTop: true, hasShadow: false,
      enableLargerThanScreen: true, roundedCorners: false, backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, '../preload/deskbar.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        additionalArguments: [langArg()],
        backgroundThrottling: false
      }
    })
    setDeskbarWindow(w)
    w.setAlwaysOnTop(true, 'screen-saver')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', e => e.preventDefault())
    w.webContents.on('did-finish-load', () => {
      if (w.isDestroyed()) return
      // 静默验收：全透明 + 不接鼠标，同灵动岛
      if (islandHiddenState()) { w.setOpacity(0); w.setIgnoreMouseEvents(true) }
      w.showInactive(); push()
    })
    // 小条没了就看不见也停不下：宁可把操作停掉
    w.webContents.on('render-process-gone', () => deps.stop())
    w.on('closed', () => { if (win === w) { win = null; setDeskbarWindow(null) } })
    const dev = devRendererUrl(process.env, app.isPackaged)
    void (dev ? w.loadURL(`${dev}/deskbar.html`) : w.loadFile(path.join(__dirname, '../renderer/deskbar.html'))).catch(() => deps.stop())
    // 灵动岛会变大变小，小条跟着让位
    follow = setInterval(push, 1_000)
    // 自己量鼠标在哪，不靠页面报：页面点穿之后就收不到移动了，那样「停止」会点不到
    if (!islandHiddenState()) hit = setInterval(() => {
      if (w.isDestroyed()) return
      const next = !barHit(w.getBounds(), top, screen.getCursorScreenPoint())
      if (next !== through) { through = next; w.setIgnoreMouseEvents(next) }
    }, HIT_MS)
  }
  function close(): void {
    if (hit) { clearInterval(hit); hit = null }
    if (follow) { clearInterval(follow); follow = null }
    if (shrink) { clearTimeout(shrink); shrink = null }
    const w = win; win = null
    if (w) setDeskbarWindow(null)
    if (w && !w.isDestroyed()) w.destroy()
  }

  const mine = (e: Electron.IpcMainEvent): boolean => !!win && !win.isDestroyed() && e.sender === win.webContents
  guardedOn('deskbar:ready', e => { if (mine(e)) push() })
  guardedOn('deskbar:stop', e => { if (mine(e)) deps.stop() })
  guardedOn('deskbar:back', e => { if (mine(e)) deps.back() })
  guardedOn('deskbar:answer', (e, id: unknown, yes: unknown) => { if (mine(e) && typeof id === 'string') deps.answer(id, yes === true) })
  guardedOn('deskbar:size', (e, w: unknown, h: unknown, topW: unknown, topH: unknown) => {
    if (!mine(e) || typeof w !== 'number' || typeof h !== 'number' || !(w > 0 && w <= 700 && h > 0 && h <= 500)) return
    if (typeof topW === 'number' && typeof topH === 'number' && topW > 0 && topH >= 0) top = { w: topW, h: topH }
    const next = { w: Math.ceil(w), h: Math.ceil(h) }
    if (shrink) { clearTimeout(shrink); shrink = null }
    if (next.w >= size.w && next.h >= size.h) { size = next; push(); return }
    size = { w: Math.max(size.w, next.w), h: Math.max(size.h, next.h) }; push()
    shrink = setTimeout(() => { shrink = null; size = next; push() }, SHRINK_MS)
  })
  screen.on('display-metrics-changed', push)
  return { update: s => { if (s.active || s.waiting) { open(); push() } else close() },
    level: (level, bands) => { if (win && !win.isDestroyed()) win.webContents.send('deskbar:level', { level, bands }) } }
}
