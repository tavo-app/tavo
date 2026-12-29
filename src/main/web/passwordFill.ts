// 网页节点密码填充的主进程接线（阶段 D）。规则与脚本在 credentialSource.ts（零 electron），1Password 来源在 onePasswordSource.ts。
//
// 网页节点的 webview 在主进程里被剥掉 preload（S2 守卫，webviewGuard.test.ts），所以识别和填写都用主进程临时执行的
// 隔离环境脚本（executeJavaScriptInIsolatedWorld），不在网页里挂常驻脚本。IPC 只认发起窗口自己的、persist:browser 里的 webview。
// 渲染层拿到的只有标题和一次性令牌；条目 id、origin 留在主进程。填之前和取到密码之后各核一次页面 origin（等批准时页面可能跳走）。
// 密码只在 fill 这一个函数的局部变量里停留，写进网页就丢；不写盘、不进日志、不回给渲染层。
import { app, session, shell, webContents as allContents, type IpcMainInvokeEvent, type WebContents } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { BROWSER_PARTITION } from '../../shared/localPageUrl.ts'
import { guardedHandle } from '../ipcGuard.ts'
import { readJsonFile, writeFileAtomic } from '../atomicFile.ts'
import { PW_WORLD_ID, createRefStore, fillScript, originOf, probeScript, type AccountEntry, type CredentialSource, type SourceStatus } from './credentialSource.ts'
import { OP_LIB_PATHS, createOnePasswordSource, type OpSdk } from './onePasswordSource.ts'

/** 「去下载」开的网址写死在这里，渲染层不传网址 */
export const OP_DOWNLOAD_URL = 'https://1password.com/downloads/mac'
const OP_APP = '/Applications/1Password.app'

export type FillResult = { ok: true } | { ok: false; reason: 'stale' | 'no-field' | 'denied' }
export interface ListResult { status: SourceStatus; accounts: { ref: string; label: string; source: '1Password' }[] }

type Ref = { entry: AccountEntry; origin: string }
const refs = createRefStore<Ref>()
const watched = new Set<number>()

function browserGuestOf(event: IpcMainInvokeEvent, guestId: unknown): WebContents | null {
  if (typeof guestId !== 'number' || !Number.isInteger(guestId) || guestId < 0) return null
  const guest = allContents.fromId(guestId)
  if (!guest || guest.isDestroyed()) return null
  if (guest.getType() !== 'webview') return null
  if (guest.hostWebContents !== event.sender) return null
  if (guest.session !== session.fromPartition(BROWSER_PARTITION)) return null
  return guest
}

/** 主框架当前的 https origin；不是 https / 已销毁 = null */
const pageOrigin = (guest: WebContents): string | null => (guest.isDestroyed() ? null : originOf(guest.mainFrame.url))

/** 整页换页、guest 销毁：这个 guest 发出去的令牌全部作废 */
function watch(guest: WebContents): void {
  const id = guest.id
  if (watched.has(id)) return
  watched.add(id)
  guest.on('did-navigate', () => refs.forgetGuest(id))
  guest.once('destroyed', () => { refs.forgetGuest(id); watched.delete(id) })
}

const accountFile = (): string => path.join(app.getPath('userData'), 'password-fill.json')
const isAccountFile = (v: unknown): v is { onePasswordAccount?: string } => !!v && typeof v === 'object'

function defaultSource(): CredentialSource & { setAccount(name: string): boolean } {
  return createOnePasswordSource({
    platform: process.platform,
    libExists: () => OP_LIB_PATHS.some((p) => fs.existsSync(p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p)),
    readAccount: () => {
      const r = readJsonFile(accountFile(), isAccountFile, { tries: 1 })
      const n = r.state === 'ok' ? r.value.onePasswordAccount : undefined
      return typeof n === 'string' && n ? n : null
    },
    writeAccount: (name) => writeFileAtomic(accountFile(), JSON.stringify({ onePasswordAccount: name }, null, 2) + '\n'),
    loadSdk: async () => {
      const m = (await import('@1password/sdk')) as unknown as OpSdk & { default?: OpSdk }
      return typeof m.createClient === 'function' ? m : (m.default as OpSdk)
    },
    appVersion: app.getVersion(),
  })
}

/** whenReady 里注册。source 只给验收脚本经 inspector 换成假来源用（setPasswordFillSource） */
let source: (CredentialSource & { setAccount(name: string): boolean }) | null = null
export function setPasswordFillSource(s: CredentialSource & { setAccount(name: string): boolean }): void { source = s }
const src = (): CredentialSource & { setAccount(name: string): boolean } => (source ??= defaultSource())

export function registerPasswordFillHandlers(): void {
  // 验收钩子：只在验收实例（EAS_VERIFY=1 且未打包）里，让 scripts/verify-password-fill.mjs 经主进程 inspector 换成假来源。
  // 打包版永远不挂（和 crashReportsHost / focusGuardRuntime 的验收钩子同一道闸）
  if (process.env.EAS_VERIFY === '1' && !app.isPackaged) (globalThis as { __easPwFillVerify?: unknown }).__easPwFillVerify = { setSource: setPasswordFillSource }
  // 这一页能不能填：https 顶层页、主文档里有看得见的密码框。只看结构，不读值
  guardedHandle('pwfill:probe', async (event, guestId: unknown) => {
    const guest = browserGuestOf(event, guestId)
    if (!guest || process.platform !== 'darwin' || !pageOrigin(guest)) return { fillable: false }
    try {
      return { fillable: (await guest.executeJavaScriptInIsolatedWorld(PW_WORLD_ID, [{ code: probeScript() }])) === true }
    } catch {
      return { fillable: false }
    }
  })

  guardedHandle('pwfill:list', async (event, guestId: unknown): Promise<ListResult> => {
    const guest = browserGuestOf(event, guestId)
    const origin = guest ? pageOrigin(guest) : null
    if (!guest || !origin) return { status: 'error', accounts: [] }
    const s = src()
    const status = await s.status()
    if (status !== 'ready') return { status, accounts: [] }
    try {
      watch(guest)
      const entries = await s.list(origin)
      return { status, accounts: entries.map((entry) => ({ ref: refs.issue(guest.id, { entry, origin }), label: entry.label, source: '1Password' as const })) }
    } catch {
      console.error('[pwfill] 列出账号失败')
      return { status: 'error', accounts: [] }
    }
  })

  guardedHandle('pwfill:fill', async (event, guestId: unknown, ref: unknown): Promise<FillResult> => {
    const guest = browserGuestOf(event, guestId)
    const r = guest ? refs.take(guest.id, ref) : null
    if (!guest || !r || pageOrigin(guest) !== r.origin) return { ok: false, reason: 'stale' }
    let got: { username: string; password: string } | null = null
    try {
      got = await src().reveal(r.entry.itemRef)
    } catch {
      return { ok: false, reason: 'denied' }
    }
    try {
      // 等 1Password 批准的这段时间里页面可能已经换了
      if (pageOrigin(guest) !== r.origin) return { ok: false, reason: 'stale' }
      const out = await guest.executeJavaScriptInIsolatedWorld(PW_WORLD_ID, [{ code: fillScript(got.username, got.password, r.origin) }])
      if (out === 'no-field' || out === 'stale') return { ok: false, reason: out }
      return { ok: true }
    } catch {
      return { ok: false, reason: 'stale' }
    } finally {
      got = null
    }
  })

  guardedHandle('pwfill:setAccount', (_event, name: unknown) => ({ ok: typeof name === 'string' && src().setAccount(name) }))

  guardedHandle('pwfill:openDownload', () => {
    void shell.openExternal(OP_DOWNLOAD_URL).catch(() => console.error('[pwfill] 系统浏览器打不开下载页'))
    return { ok: true }
  })

  guardedHandle('pwfill:open1Password', async () => {
    if (!fs.existsSync(OP_APP)) return { ok: false }
    return { ok: (await shell.openPath(OP_APP)) === '' }
  })
}
