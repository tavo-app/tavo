// 专注模式的运行时（macOS）：窗口失焦 → 等一小会儿（让前台应用落定）→ 问系统现在谁在前台 → 交给 focusGuard 判定 → 该抢回就激活自己。
// 判定规则与「为什么只抢回不是你干的」见 focusGuard.ts。这里全是副作用。
import { app, BrowserWindow, Notification, powerMonitor, screen } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { classifyKey, decideFocusRestore, RESTORE_LIMIT, RESTORE_WINDOW_MS } from './focusGuard.ts'
import { getPrefs } from './prefs'
import { activateAllWindows, isIslandWindow } from './island/island'
import { tm } from '../shared/i18n/current.ts'
import { PRODUCT_NAME } from '../shared/brand.ts'
import { focusMarkerFile } from './focusGuardMarker'

const SETTLE_MS = 180 // 失焦后等前台应用落定再问；用户点击别处时这段时间里 idle 还是 0
let typedAt: number | null = null
let modifierAt: number | null = null
let restoredAt: number[] = []
let timer: NodeJS.Timeout | null = null
let pausedNoticeAt = 0
let lastNoticeAt = 0
let wired = false

export function applyFocusGuardMarker(): void {
  try {
    if (getPrefs().focusGuard) fs.writeFileSync(focusMarkerFile(), '1')
    else fs.rmSync(focusMarkerFile(), { force: true })
  } catch {
    /* 标记写不了只是少了 open -g 这一层，抢回照样工作 */
  }
}

function frontApp(): Promise<{ pid: number; bundle: string | null } | null> {
  return new Promise((resolve) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', "ObjC.import('AppKit');var a=$.NSWorkspace.sharedWorkspace.frontmostApplication;JSON.stringify({pid:a.processIdentifier,bundle:ObjC.unwrap(a.bundleIdentifier)})"],
      { timeout: 1500 },
      (err, out) => {
        if (err) return resolve(null)
        try {
          const j = JSON.parse(String(out).trim()) as { pid: number; bundle: string | null }
          resolve(typeof j.pid === 'number' ? j : null)
        } catch {
          resolve(null)
        }
      }
    )
  })
}

function notice(body: string): void {
  try {
    if (Notification.isSupported()) new Notification({ title: PRODUCT_NAME, body, silent: true }).show()
  } catch {
    /* 提示失败不影响抢回 */
  }
}

/** 验收钩子：只在验收实例（EAS_VERIFY=1 且未打包）里能用 EAS_FOCUS_IDLE 把「系统空闲秒数」钉死，
 *  这样测试不依赖真人此刻有没有碰键盘；正式包永远读真实的 powerMonitor。 */
function idleSeconds(): number {
  const fake = process.env.EAS_VERIFY === '1' && !app.isPackaged ? Number(process.env.EAS_FOCUS_IDLE) : NaN
  return Number.isFinite(fake) ? fake : powerMonitor.getSystemIdleTime()
}

/** 指针此刻在不在我们的某扇（非灵动岛）窗口范围内 */
function cursorInsideOwnWindow(): boolean {
  const p = screen.getCursorScreenPoint()
  return BrowserWindow.getAllWindows().some((w) => {
    if (w.isDestroyed() || !w.isVisible() || isIslandWindow(w)) return false
    const b = w.getBounds()
    return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
  })
}

async function check(): Promise<void> {
  if (!getPrefs().focusGuard) return
  // 失焦是因为我们自己的另一扇窗口（灵动岛、弹窗、系统对话框）拿了焦点：前台仍是我们，不算被抢
  if (BrowserWindow.getFocusedWindow()) return
  const front = await frontApp()
  if (!front || !getPrefs().focusGuard) return
  const now = Date.now()
  restoredAt = restoredAt.filter((t) => now - t < RESTORE_WINDOW_MS)
  const verdict = decideFocusRestore({
    ownPid: process.pid, frontPid: front.pid, frontBundleId: front.bundle, idleSec: idleSeconds(), cursorInsideOwn: cursorInsideOwnWindow(),
    typedMsAgo: typedAt === null ? null : now - typedAt, modifierMsAgo: modifierAt === null ? null : now - modifierAt,
    restoredAt, now
  })
  if (verdict.act) {
    restoredAt.push(now)
    activateAllWindows()
    // 同一波被抢的提示 10 秒内只发一条
    if (now - lastNoticeAt > 10_000) { lastNoticeAt = now; notice(tm('focusGuard.restored')) }
  } else if (verdict.reason === 'rate-limited' && now - pausedNoticeAt > RESTORE_WINDOW_MS) {
    pausedNoticeAt = now
    notice(tm('focusGuard.paused', { n: RESTORE_LIMIT }))
  }
}

/** 启动时调一次（app ready 之后）。开关变化走 applyFocusGuardMarker；失焦监听常驻，关着时 check 第一行就返回 */
export function initFocusGuard(): void {
  if (process.platform !== 'darwin' || wired) return
  wired = true
  applyFocusGuardMarker()
  app.on('browser-window-created', (_e, win) => {
    if (isIslandWindow(win)) return
    win.webContents.on('before-input-event', (_ev, input) => {
      const k = classifyKey(input)
      if (k === 'typing') typedAt = Date.now()
      else if (k === 'modifier') modifierAt = Date.now()
    })
  })
  app.on('browser-window-blur', (_e, win) => {
    if (isIslandWindow(win) || !getPrefs().focusGuard) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; void check() }, SETTLE_MS)
  })
}
