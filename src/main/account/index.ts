// SPB 认证接进 Electron：配置、落盘、加密、网络、IPC。逻辑在 service.ts（纯模块、有单测），这里只接线。
//
// · 配置：EAS_ACCOUNT_URL / EAS_ACCOUNT_ANON_KEY 环境变量 > 构建时注入的默认值（解析规则与校验在 config.ts，有单测）。
//   默认值由打包时的 EAS_BUILD_ACCOUNT_URL / EAS_BUILD_ACCOUNT_ANON_KEY 经 electron.vite.config.ts 注入，源码里不放；
//   没注入 = 账号页显示「暂未开放」，其余功能一切照旧。验收实例（EAS_VERIFY=1）不吃构建默认值。
// · 落盘：<userData>/account.json，原子写 + 0600。刷新令牌封装加密（sealed.ts），邮箱与登录时间明文（状态页不解密）。
// · 加密：Electron safeStorage，**懒取 + ready 断言**（03 护栏：ready 前用会静默用错密钥桶；启动与状态路径不碰它）。
// · 设备目录（A2）：本机 = 手机功能的身份（phone-identity.json）。**只在它已存在时读，绝不为此新建** ——
//   没开过手机功能的人磁盘上不该有私钥（phone/identityStore.ts 文件头）；也就没什么可登记的。
// · 网络：Electron net.fetch —— 跟随系统代理（开着 Clash 的机器上 Node 自带请求容易卡住，见 updater.ts）。
import { app, BrowserWindow, net, safeStorage } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { guardedHandle } from '../ipcGuard'
import { EAS_PRIVACY_VERSION, type AccountStatus } from '../../shared/account'
import { createAuthApi, type Fetch } from './authApi'
import { resolveAccountConfig } from './config'
import { createAccountService, type AccountService, type Stored, type StoredProfile, type ThisDevice } from './service'
import { getIdentity, hasIdentity } from '../phone/identityStore'
import { PRODUCT_NAME } from '../../shared/brand.ts'

// 构建时注入（electron.vite.config.ts 的 define）；dev / 测试里没有这两个全局，按「没注入」处理
declare const __EAS_BUILT_ACCOUNT_URL__: string | undefined
declare const __EAS_BUILT_ACCOUNT_ANON_KEY__: string | undefined
const BUILT_ACCOUNT = {
  url: typeof __EAS_BUILT_ACCOUNT_URL__ === 'string' ? __EAS_BUILT_ACCOUNT_URL__ : '',
  anonKey: typeof __EAS_BUILT_ACCOUNT_ANON_KEY__ === 'string' ? __EAS_BUILT_ACCOUNT_ANON_KEY__ : ''
}

const file = (): string => path.join(app.getPath('userData'), 'account.json')

function read(): Stored | null {
  try {
    const o = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<Stored>
    if (o.v !== 1 || typeof o.userId !== 'string' || typeof o.email !== 'string' || typeof o.sealed !== 'string' || typeof o.since !== 'number') return null
    // 逐字段重建（坏数据整个丢）—— 新加字段要在这里也加一行，不然每次重启都被悄悄扔掉
    return { v: 1, userId: o.userId, email: o.email, since: o.since, sealed: o.sealed,
             ...(typeof o.pendingConsent === 'string' ? { pendingConsent: o.pendingConsent } : {}),
             ...(validProfile(o.profile) ? { profile: o.profile } : {}) }
  } catch {
    return null
  }
}

function validProfile(p: unknown): p is StoredProfile {
  const o = p as Partial<StoredProfile> | null
  return !!o && (o.name === null || typeof o.name === 'string') && (o.avatarUrl === null || typeof o.avatarUrl === 'string') &&
    typeof o.fromSpb === 'boolean' && typeof o.avatarRev === 'number' && typeof o.checkedAt === 'number'
}

/** 头像图的本地缓存：和 account.json 放一起，退出 / 删除时一并删 */
const avatarFile = (): string => path.join(app.getPath('userData'), 'account-avatar.img')
const avatarCache = {
  write(b: Uint8Array): void { fs.writeFileSync(avatarFile(), b, { mode: 0o600 }) },
  remove(): void { try { fs.rmSync(avatarFile(), { force: true }) } catch { /* 尽力 */ } },
  has(): boolean { return fs.existsSync(avatarFile()) }
}
/** 给界面的头像：data URL（不让渲染层直接去外网拉图 —— 出站只走主进程这一条） */
function avatarDataUrl(): string | null {
  try {
    const b = fs.readFileSync(avatarFile())
    const mime = b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : 'image/webp'
    return `data:${mime};base64,${b.toString('base64')}`
  } catch { return null }
}

/** 原子写 + 0600（mode 只在新建时生效且会被 umask 削，写完再 chmod 一次 —— 同 secrets.ts 的双保险） */
function write(s: Stored): void {
  const f = file(), tmp = f + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 })
  fs.renameSync(tmp, f)
  try { fs.chmodSync(f, 0o600) } catch { /* 尽力 */ }
}

function remove(): void {
  try { fs.rmSync(file(), { force: true }) } catch { /* 尽力 */ }
}

const netFetch: Fetch = async (url, init) => {
  const body = typeof init.body === 'string' || init.body === undefined ? init.body : (Buffer.from(init.body) as unknown as BodyInit)
  const r = await net.fetch(url, { method: init.method, headers: init.headers, body })
  return { status: r.status, text: () => r.text(), bytes: async () => new Uint8Array(await r.arrayBuffer()) }
}

/** 电脑名：主机名去掉 .local。不为它起子进程（scutil 能拿到「共享」里的名字，但每个启动点都要过 launchCoverage 评审，
 *  为一个显示名不值得）；用户在手机上可以认出来，认不出也能按「最近在线」分辨 */
function computerName(): string {
  const n = os.hostname().replace(/\.local$/, '')
  return [...(n || PRODUCT_NAME)].slice(0, 64).join('')
}

function thisDevice(): ThisDevice | null {
  if (!hasIdentity()) return null
  const id = getIdentity()
  return {
    deviceId: id.deviceId, name: computerName(), fingerprint: id.identity.pin, tunnelId: id.tunnelId, appVersion: app.getVersion(),
    platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux'
  }
}

let service: AccountService | null = null

/** 这台电脑登录了没有（只读落盘文件，不解密）—— phone 模块判断「在外面绑定」可不可用 */
export function accountSignedIn(): boolean {
  return !!service?.status().signedIn
}

/** 在外面绑定（A3）：核对手机带来的凭票。没登录 / 没配账号服务 → 不通过 */
export function verifyPairTicket(ticketHash: string): Promise<{ ok: true; phoneName: string } | { ok: false; reason: string }> {
  return service ? service.verifyPairTicket(ticketHash) : Promise.resolve({ ok: false, reason: 'not-configured' })
}

/** 手机功能打开 / 身份重置后由 phone 模块调：已登录就把本机登记进目录。没登录不碰钥匙串，失败不打扰 */
export function syncAccountDevice(replaces?: string): void {
  void service?.syncDevice(replaces).catch(() => { /* 下次打开账号页再登 */ })
}

function broadcast(s: AccountStatus): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('account:changed', s)
}

export function registerAccountHandlers(): void {
  // 正式包不认运行时的账号地址 / key（没有签名兜底，见 config.ts）；EAS_VERIFY 原样转交，它只会让配置变空
  const cfg = resolveAccountConfig({
    EAS_ACCOUNT_URL: app.isPackaged ? undefined : process.env.EAS_ACCOUNT_URL,
    EAS_ACCOUNT_ANON_KEY: app.isPackaged ? undefined : process.env.EAS_ACCOUNT_ANON_KEY,
    EAS_VERIFY: process.env.EAS_VERIFY
  }, BUILT_ACCOUNT, app.isPackaged)
  const svc = createAccountService({
    api: cfg ? createAuthApi(cfg, netFetch) : null,
    store: { read, write, remove },
    cipher: () => {
      if (!app.isReady()) throw new Error('account token store used before app ready (safeStorage would use the wrong keychain bucket)')
      return { encrypt: (p: string) => safeStorage.encryptString(p), decrypt: (c: Buffer) => safeStorage.decryptString(c) }
    },
    now: Date.now,
    privacyVersion: EAS_PRIVACY_VERSION,
    device: thisDevice,
    avatar: avatarCache
  })
  service = svc
  /** 每个改状态的动作做完都推一次，界面不用自己猜 */
  const after = async <T>(p: Promise<T>): Promise<T> => { const r = await p; broadcast(svc.status()); return r }

  guardedHandle('account:status', () => svc.status())
  guardedHandle('account:requestCode', (_e, email: unknown) => svc.requestCode(String(email ?? '')))
  guardedHandle('account:verify', (_e, email: unknown, code: unknown, consent: unknown) => after(svc.verify(String(email ?? ''), String(code ?? ''), consent === true)))
  guardedHandle('account:signOut', () => after(svc.signOut()))
  guardedHandle('account:deleteEasData', () => after(svc.deleteEasData()))
  guardedHandle('account:devices', () => svc.devices())
  guardedHandle('account:removeDevice', (_e, id: unknown) => svc.removeDevice(String(id ?? '')))
  guardedHandle('account:avatar', () => avatarDataUrl())
  guardedHandle('account:refreshProfile', (_e, force: unknown) => after(svc.refreshProfile(force === true)))
  guardedHandle('account:updateName', (_e, name: unknown) => after(svc.updateName(String(name ?? ''))))
  guardedHandle('account:setAvatar', (_e, bytes: unknown, mime: unknown) =>
    bytes instanceof Uint8Array ? after(svc.setAvatar(bytes, String(mime ?? ''))) : Promise.resolve({ ok: false as const, error: 'bad-image' as const }))
  guardedHandle('account:deleteAccount', (_e, code: unknown) => after(svc.deleteAccount(String(code ?? ''))))
}
