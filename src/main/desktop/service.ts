// 操作电脑：把驱动、授权、规则接到应用上（2026-12-21）。规则都在 policy / tools 里，这里只有状态与接线。
//
// - 授权只从主窗口的按钮来（IPC desktop:start），AI 没有任何工具能给自己开。
// - 点头只从小条窗口或主窗口的按钮来（answer），同样没有工具。
// - 每 3 秒核一次：对话还在不在、辅助功能还开不开；不对就停。锁屏、退出立刻停。
import { app, BrowserWindow, net, powerMonitor, shell, systemPreferences } from 'electron'
import path from 'node:path'
import crypto from 'node:crypto'
import type { DesktopAskView, DesktopPhase, DesktopStartResult, DesktopState } from '../../shared/desktop.ts'
import { startManagedSession } from '../runtime/sessionStartup.ts'
import { canControlDesktop } from '../../shared/agentIds.ts'
import { tm } from '../../shared/i18n/current.ts'
import { getPrefs } from '../prefs.ts'
import { guardedHandle, guardedOn } from '../ipcGuard.ts'
import { mainWindow } from '../island/island.ts'
import { createAway } from './away.ts'
import { registerDeskbar } from './bar.ts'
import { bundlesOf } from './apps.ts'
import { createDriverHost, DriverError, DRIVER_COST } from './driverHost.ts'
import { createDriverPack, DRIVER_PINS, type DriverPin } from './driverPack.ts'
import { VIEWER_DEPS_ORIGIN } from '../../shared/viewerDeps.ts'
import { createGrants } from './grants.ts'
import { ASK_TIMEOUT_MS, createDesktopTools, type ToolReply } from './tools.ts'

const productionSource = (pin: DriverPin | undefined) => pin ? { url: VIEWER_DEPS_ORIGIN + pin.gz.file, size: pin.gz.bytes, sha256: pin.gz.sha256 } : null

export interface DesktopSessionView { cli: string; owner?: string; role?: string; origin?: string }
interface Deps {
  /** 按租约里的对话编号查会话；没有就是 null */
  session(id: string): DesktopSessionView | null
}

const fixtureUrl = (): string | null => !app.isPackaged ? process.env.EAS_DESKTOP_DRIVER_URL ?? null : null
/** 验收实例不碰真的系统授权：EAS_DESKTOP_PERMS=accessibility,screen 表示这两项「已开」 */
const fakePerms = (): string[] | null => !app.isPackaged && process.env.EAS_DESKTOP_PERMS !== undefined ? process.env.EAS_DESKTOP_PERMS.split(',') : null

function build(deps: Deps) {
  const fixture = fixtureUrl()
  const pin = process.platform === 'darwin' ? DRIVER_PINS[process.arch] : undefined
  const source = fixture && /^http:\/\/127\.0\.0\.1:\d+\//.test(fixture) ? { url: fixture, size: pin?.gz.bytes ?? 0 } : productionSource(pin)
  const pack = createDriverPack({
    root: path.join(app.getPath('userData'), 'desktop-driver'), source, pin,
    fetch: (url, init) => net.fetch(url, init), onState: () => push()
  })
  let seq = 0
  const host = createDriverHost({
    binary: () => pack.verified(), home: path.join(app.getPath('userData'), 'desktop-driver-home'), clientVersion: app.getVersion(),
    admit: start => startManagedSession({ id: `desktop-driver:${++seq}`, windowId: null, projectId: null, immediate: true, name: tm('errCore.rt.desktopDriver'), cost: DRIVER_COST, start })
  })
  let ended: DesktopState['ended'] = null
  let ask: { view: DesktopAskView; done: (yes: boolean) => void } | null = null
  const QUIET = { phase: 'idle' as DesktopPhase, mic: false, title: '', heard: '', said: '', reply: '' }
  let voice = QUIET
  /** 开始页点了、还没有对话：小条先出来，授权等第一条消息发出去再给 */
  let waiting = false
  const away = createAway(mainWindow)
  let working = 0
  let screenAtStart: boolean | null = null
  const bar = registerDeskbar({ stop: () => stop('stopped'), back: () => away.back(), answer: (id, yes) => answer(id, yes), state: () => state() })
  const answer = (id: string, yes: boolean): void => { if (ask?.view.id === id) ask.done(yes) }
  let watch: ReturnType<typeof setInterval> | null = null

  const grants = createGrants((sessionId, why) => {
    ended = why
    if (watch) { clearInterval(watch); watch = null }
    if (sessionId) { waiting = false; watch = setInterval(check, 3_000) }
    else { voice = QUIET; ask?.done(false); tools.forget(); host.stop() }
    push()
    if (!sessionId) away.back()
  })
  /** 停：授权和「等第一条消息」一起收，主窗口回来 */
  function stop(why: NonNullable<DesktopState['ended']>): void {
    const had = waiting
    waiting = false
    if (!grants.end(why) && had) { ended = why; voice = QUIET; push(); away.back() }
  }
  function check(): void {
    const id = grants.current()
    if (!id) return
    if (!deps.session(id)) grants.end('closed')
    else if (!enabled()) grants.end('ended')
    else if (missing().length) grants.end('failed')
  }
  const enabled = (): boolean => pack.available && getPrefs().experimentalDesktopControl !== false
  function missing(): DesktopState['missing'] {
    if (process.platform !== 'darwin') return []
    const fake = fakePerms()
    const ax = fake ? fake.includes('accessibility') : systemPreferences.isTrustedAccessibilityClient(false)
    const screen = fake ? fake.includes('screen') : systemPreferences.getMediaAccessStatus('screen') === 'granted'
    screenAtStart ??= screen
    return [...(ax ? [] : ['accessibility' as const]), ...(screen ? [] : ['screen' as const])]
  }
  const state = (): DesktopState => {
    const gap = enabled() ? missing() : []
    return {
      enabled: enabled(), component: pack.state(), missing: gap,
      // 录屏权限对已经在跑的进程不生效：启动时没有、现在有了，就得重开
      restart: !gap.includes('screen') && screenAtStart === false,
      active: grants.current(), waiting, phase: ask ? 'asking' : working ? 'acting' : voice.phase, mic: voice.mic, title: voice.title, heard: voice.heard, said: voice.said, reply: voice.reply, ask: ask?.view ?? null, ended
    }
  }
  function push(): void {
    const s = state()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('desktop:state', s)
    bar.update(s)
  }

  const eligible = (id: string | null | undefined): DesktopSessionView | null => {
    const s = id ? deps.session(id) : null
    return s && canControlDesktop(s.cli) && !s.owner && s.role !== 'merger' ? s : null
  }
  const tools = createDesktopTools({
    host, grants, bundlesOf,
    refusal: id => {
      if (!enabled()) return '「操作电脑」没有打开。请告诉用户在设置 → AI 对话里打开。' // i18n-allow: 回给 AI 的工具结果
      const s = eligible(id)
      if (!s) return '这类对话不能操作电脑，只有用户自己的普通对话可以。' // i18n-allow: 回给 AI 的工具结果
      return s.origin === 'desk' ? null : '只有用户在电脑前亲手发起的这一轮能操作电脑。请等用户在电脑上再说一句。' // i18n-allow: 回给 AI 的工具结果
    },
    selfPids: () => app.getAppMetrics().map(m => m.pid),
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    ask: (req, signal) => new Promise(resolve => {
      const done = (yes: boolean): void => { if (ask?.done !== done) return; ask = null; resolve(yes); push() }
      ask = { view: { ...req, id: crypto.randomUUID(), until: Date.now() + ASK_TIMEOUT_MS }, done }
      signal.addEventListener('abort', () => done(false), { once: true })
      push()
    })
  })

  return {
    state, push, pack, grants, eligible, enabled, stop, away,
    async start(id: string): Promise<DesktopStartResult> {
      if (!enabled()) return 'off'
      if (id && !eligible(id)) return 'session'
      if (!pack.installed()) return 'component'
      const s = state()
      if (s.missing.length) return 'permission'
      if (s.restart) return 'restart'
      const holder = grants.current()
      if (holder && holder !== id) return 'busy'
      // 还没有对话（开始页）：条件都齐了，等第一条消息发出去再给
      if (!id) { waiting = true; ended = null; push(); return 'ready' }
      if (!grants.start(id)) return 'busy'
      // 开始前让组件自己再确认一次：系统说「给了」，不等于组件真拿得到
      if (fakePerms()) return 'ok'
      try {
        const p = (await host.call('check_permissions', {})).data
        if (p.accessibility === true && p.screen_recording === true) return 'ok'
      } catch (e) { if (e instanceof DriverError && e.code === 'stopped') return 'ok' }
      grants.end('failed', id)
      return 'blocked'
    },
    voice(id: string, next: typeof QUIET): void {
      if (id ? grants.current() !== id : !waiting) return
      if (JSON.stringify(voice) === JSON.stringify(next)) return
      voice = next; push()
    },
    /** 说话的响度：来得密，只转给小条，不进状态 */
    level(id: string, level: number, bands: number[]): void {
      if (id ? grants.current() === id : waiting) bar.level(level, bands)
    },
    async call(name: string, args: Record<string, unknown>, id: string | undefined): Promise<ToolReply> {
      working++; if (grants.current() === id) push()
      try { return await tools.call(name, args, id) } finally { working--; if (grants.current() === id) push() }
    }
  }
}

let service: ReturnType<typeof build> | null = null

/** 开关开着、且是能用的对话才列给 AI；没授权时列着但调不动（授权在对话中途才给，工具表是一开始就定的） */
export const desktopToolsListed = (id: string | undefined): boolean => !!service && service.enabled() && !!service.eligible(id)
export function callDesktopTool(name: string, args: unknown, id: string | undefined): Promise<ToolReply> {
  if (!service) return Promise.resolve({ content: [{ type: 'text', text: '操作电脑还没准备好。' }], isError: true }) // i18n-allow: 回给 AI 的工具结果
  return service.call(name, args && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}, id)
}
/** 开关变了：关掉就立刻收回授权 */
export function desktopPrefChanged(): void { if (service && !service.enabled()) service.stop('ended'); service?.push() }

export function registerDesktop(deps: Deps): void {
  if (service) return
  const s = service = build(deps)
  if (s.enabled()) s.state() // 记下启动时录屏权限在不在
  const str = (v: unknown): string => typeof v === 'string' ? v : ''
  guardedHandle('desktop:get', () => s.state())
  guardedHandle('desktop:start', (_e, id: unknown) => s.start(str(id)))
  guardedHandle('desktop:end', (_e, id: unknown) => { if (s.state().waiting) s.stop('ended'); else s.grants.end('ended', str(id) || undefined) })
  // 只有正在操作（或等第一条消息）时才让主窗口退开
  guardedHandle('desktop:away', () => { const now = s.state(); if (now.active || now.waiting) s.away.go() })
  guardedHandle('desktop:back', () => { s.away.back() })
  guardedHandle('desktop:voice', (_e, id: unknown, phase: unknown, heard: unknown, said: unknown, reply: unknown, mic: unknown, title: unknown) => {
    if (phase === 'idle' || phase === 'listening' || phase === 'thinking') s.voice(str(id), { phase, mic: mic === true, title: str(title).slice(0, 80), heard: str(heard).slice(-80), said: str(said).slice(0, 200), reply: str(reply).slice(0, 700) })
  })
  guardedOn('desktop:level', (_e, id: unknown, level: unknown, bands: unknown) => {
    const unit = (v: unknown): number => typeof v === 'number' && v > 0 ? Math.min(1, v) : 0
    s.level(str(id), unit(level), Array.isArray(bands) ? bands.slice(0, 16).map(unit) : [])
  })
  guardedHandle('desktop:download', async () => { await s.pack.start(); return s.state() })
  guardedHandle('desktop:downloadCancel', async () => { await s.pack.cancel(); return s.state() })
  // 用户点了「去打开」才走到这里：先让系统把 TAVO 列进名单，再打开那一页
  guardedHandle('desktop:openPermission', async (_e, which: unknown) => {
    if (process.platform !== 'darwin' || fakePerms()) return
    if (which === 'accessibility') { systemPreferences.isTrustedAccessibilityClient(true); await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility') }
    else if (which === 'screen') {
      const { desktopCapturer } = await import('electron')
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => [])
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    }
  })
  powerMonitor.on('lock-screen', () => { s.stop('locked') })
  app.on('will-quit', () => { s.away.clear(); s.grants.end('closed') })
}
