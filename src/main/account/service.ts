// 账号状态机：登录、跨重启保持登录、退出、两档删除。纯模块（依赖全部注入），node --test 直接跑。
//
// ⚠️ 03 护栏：启动路径与状态查询**绝不碰 safeStorage**（它是同步的钥匙串访问，弹窗会卡死主线程）。
// 所以 status() 只读落盘文件里的明文部分（邮箱、登录时间）；只有真要用令牌的动作才 cipher() 解密。
import type { AccountDevice, AccountDevices, AccountError, AccountResult, AccountStatus } from '../../shared/account.ts'
import type { AuthApi, Session } from './authApi.ts'
import { open, seal, type Cipher } from './sealed.ts'

/** 落盘的那一份（0600）。刷新令牌封装加密，其余明文 —— 状态页要能不解密就显示「已登录 xxx」 */
/** 凭票最长有效期 10 分钟 + 1 分钟时钟误差（见 verifyPairTicket） */
const PAIR_TICKET_MAX_MS = 11 * 60_000

export interface Stored {
  v: 1
  userId: string
  email: string
  since: number
  sealed: string
  /** 同意记录还没写进服务端（登录时网络抖了一下）→ 下次拿到令牌时补写 */
  pendingConsent?: string
  /** 通用资料（spb.profiles；没有就回落笔纵档案的两列）的本地副本：状态页不联网、不解密就能显示头像和名字 */
  profile?: StoredProfile
}

export interface StoredProfile {
  name: string | null
  avatarUrl: string | null
  /** 这份资料来自 spb.profiles（true）还是笔纵档案的回落（false） */
  fromSpb: boolean
  /** 本地头像缓存的版本：0 = 没有头像；变了界面就重取 */
  avatarRev: number
  checkedAt: number
}

export interface AccountDeps {
  api: AuthApi | null                 // null = 没配账号服务地址
  store: { read(): Stored | null; write(s: Stored): void; remove(): void }
  cipher: () => Cipher                // **懒取**：调用它才会碰钥匙串
  now: () => number
  privacyVersion: string
  /** 本机在设备目录里的样子。**懒取**；没开过手机功能（磁盘上没有手机身份）= null，不登记 */
  device?: () => ThisDevice | null
  /** 头像图的本地缓存（userData 里一个文件） */
  avatar?: { write(b: Uint8Array): void; remove(): void; has(): boolean }
}

/** 资料多久重新拉一次：打开头像菜单时顺手刷新，但不每次都打网络 */
const PROFILE_TTL = 5 * 60_000
const AVATAR_MAX = 2 * 1024 * 1024
const AVATAR_MIME: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** 看文件头确认真是声明的那种图（不只信 mime 字符串） */
function looksLike(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8
  if (mime === 'image/webp') return b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  return false
}

/** 登记进 eas.devices 的全部字段 —— 都是本来就公开的东西（门牌号随二维码流出，指纹在 TLS 握手里明文） */
export interface ThisDevice { deviceId: string; name: string; platform: 'mac' | 'win' | 'linux'; fingerprint: string; tunnelId: string; appVersion: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const err = (error: AccountError): AccountResult => ({ ok: false, error })

export function createAccountService(d: AccountDeps) {
  /** 内存里的访问令牌。只在主进程，不出 IPC */
  let mem: Session | null = null

  function persist(s: Session, extra: Partial<Stored> = {}): void {
    const prev = d.store.read()
    d.store.write({ v: 1, userId: s.userId, email: s.email, since: prev?.userId === s.userId ? prev.since : d.now(),
                    sealed: seal(d.cipher(), s.refreshToken), ...extra })
    mem = s
  }

  function forget(): void { d.store.remove(); d.avatar?.remove(); mem = null }

  // ── 通用资料 ─────────────────────────────────────────────
  /** 读资料：spb.profiles → 没有这一行就只读笔纵档案的昵称与头像两列（过渡期，笔纵改成读 spb 后可删）→ 都没有就空。
   *  网络失败保留本地旧副本，不清空 */
  async function loadProfile(s: Session): Promise<void> {
    const api = d.api!
    const uid = encodeURIComponent(s.userId)
    const a = await api.rest(s.accessToken, 'GET', 'profiles', `select=display_name,avatar_url&user_id=eq.${uid}`, undefined, undefined, 'spb')
    // 连不上 / 登录失效：保留本地旧副本，别拿空资料覆盖它。
    // 其他失败（典型是生产库还没建 spb、或还没把 spb 加进 Exposed schemas → PGRST106）当「没有 spb 行」，照常回落笔纵档案 ——
    // 上线顺序里「先发客户端、后跑 SQL」时，这一步决定用户看到的是笔纵的头像昵称还是光秃秃的首字母
    if (!a.ok && (a.error === 'offline' || a.error === 'session-expired')) return
    const row = a.ok && Array.isArray(a.value) ? (a.value[0] as Record<string, unknown> | undefined) : undefined
    if (row) return applyProfile(str(row.display_name), str(row.avatar_url), true)
    const b = await api.rest(s.accessToken, 'GET', 'profiles', `select=username,avatar_url&id=eq.${uid}`, undefined, undefined, 'public')
    const legacy = b.ok && Array.isArray(b.value) ? (b.value[0] as Record<string, unknown> | undefined) : undefined
    await applyProfile(str(legacy?.username), str(legacy?.avatar_url), false)
  }

  /** 写本地副本；头像地址变了就重下（或用刚上传的那份字节），没头像就删缓存 */
  async function applyProfile(name: string | null, url: string | null, fromSpb: boolean, bytes?: Uint8Array): Promise<void> {
    const prev = d.store.read()?.profile
    let rev = prev?.avatarRev ?? 0
    if (!url) { d.avatar?.remove(); rev = 0 }
    else if (bytes) { d.avatar?.write(bytes); rev = rev + 1 }
    else if (url !== prev?.avatarUrl || !d.avatar?.has()) {
      const got = url.startsWith(d.api!.avatarPrefix()) ? await d.api!.downloadAvatar(url) : null
      if (got?.ok) { d.avatar?.write(got.value); rev = rev + 1 } else if (url !== prev?.avatarUrl) { d.avatar?.remove(); rev = 0 }
    }
    const st = d.store.read()
    if (st) d.store.write({ ...st, profile: { name, avatarUrl: url, fromSpb, avatarRev: rev, checkedAt: d.now() } })
  }

  /** 写 spb.profiles（upsert）。第一次写时把正在显示的（可能来自笔纵档案的）另一项一起带上 —— 只改昵称不该把头像弄丢 */
  async function saveProfile(s: Session, name: string | null, url: string | null): Promise<AccountResult> {
    const safeUrl = url && url.startsWith(d.api!.avatarPrefix()) ? url : null
    const r = await d.api!.rest(s.accessToken, 'POST', 'profiles', 'on_conflict=user_id',
      { user_id: s.userId, display_name: name, avatar_url: safeUrl, updated_at: new Date(d.now()).toISOString() },
      'resolution=merge-duplicates,return=minimal', 'spb')
    return r.ok ? { ok: true } : err(r.error)
  }

  /** 拿一个有效的访问令牌：内存里没过期（留 60 秒余量）就用；否则解密刷新令牌换新的（换完存新的——刷新令牌一次性） */
  async function access(): Promise<{ ok: true; s: Session } | { ok: false; error: AccountError }> {
    if (!d.api) return { ok: false, error: 'not-configured' }
    if (mem && mem.expiresAt - 60_000 > d.now()) return { ok: true, s: mem }
    const st = d.store.read()
    if (!st) return { ok: false, error: 'session-expired' }
    const o = open(d.cipher(), st.sealed)
    if (!o.ok) { forget(); return { ok: false, error: 'storage' } }   // 坏了 / 换了机器：别带着错的令牌乱试
    const r = await d.api.refresh(o.value)
    if (!r.ok) { if (r.error === 'session-expired') forget(); return { ok: false, error: r.error } }
    persist(r.value, st.pendingConsent ? { pendingConsent: st.pendingConsent } : {})
    if (st.pendingConsent) await recordConsent(r.value, st.pendingConsent)
    return { ok: true, s: r.value }
  }

  /** 同意记录写进 eas.consents；失败就挂在本地，下次补（同意是登录的前提，记录不能丢） */
  async function recordConsent(s: Session, version: string): Promise<void> {
    if (!d.api) return
    const r = await d.api.rest(s.accessToken, 'POST', 'consents', '', { user_id: s.userId, version, method: 'desktop-email-otp' }, 'return=minimal')
    const st = d.store.read()
    if (!st) return
    if (r.ok) { if (st.pendingConsent) { const { pendingConsent: _drop, ...rest } = st; d.store.write(rest) } }
    else if (st.pendingConsent !== version) d.store.write({ ...st, pendingConsent: version })
  }

  /** 登记 / 刷新本机。失败不影响调用它的动作（登录、开手机），下次再登 */
  async function registerDevice(s: Session): Promise<void> {
    const dev = d.device?.()
    if (!dev || !d.api) return
    await d.api.rest(s.accessToken, 'POST', 'devices', 'on_conflict=user_id,device_id', {
      user_id: s.userId, device_id: dev.deviceId, name: dev.name, platform: dev.platform, fingerprint: dev.fingerprint,
      tunnel_id: dev.tunnelId, app_version: dev.appVersion, last_seen: new Date(d.now()).toISOString()
    }, 'resolution=merge-duplicates,return=minimal')
  }

  /** 从目录里删掉本机这一行（退出登录时）。尽力而为 */
  async function unregisterDevice(s: Session): Promise<void> {
    const dev = d.device?.()
    if (!dev || !d.api) return
    await d.api.rest(s.accessToken, 'DELETE', 'devices', `user_id=eq.${encodeURIComponent(s.userId)}&device_id=eq.${encodeURIComponent(dev.deviceId)}`, undefined, 'return=minimal')
  }

  return {
    status(): AccountStatus {
      const st = d.store.read()
      return { configured: !!d.api, signedIn: !!st, email: st?.email ?? null, since: st?.since ?? null,
               name: st?.profile?.name ?? null, avatarRev: st?.profile?.avatarRev ?? 0 }
    },

    /** 刷新资料（打开头像菜单 / 账号页时调）。force=false 时 5 分钟内不重复联网 */
    async refreshProfile(force = false): Promise<AccountResult> {
      const st = d.store.read()
      if (!d.api || !st) return { ok: true }
      if (!force && st.profile && d.now() - st.profile.checkedAt < PROFILE_TTL) return { ok: true }
      const a = await access()
      if (!a.ok) return err(a.error)
      await loadProfile(a.s)
      return { ok: true }
    },

    /** 改昵称（通用：笔纵画板和以后的产品都读这里） */
    async updateName(name: string): Promise<AccountResult> {
      const n = name.trim()
      if (n.length < 1 || [...n].length > 40) return err('bad-name')
      const a = await access()
      if (!a.ok) return err(a.error)
      if (!d.store.read()?.profile) await loadProfile(a.s)
      const cur = d.store.read()?.profile
      const r = await saveProfile(a.s, n, cur?.avatarUrl ?? null)
      if (!r.ok) return r
      await applyProfile(n, cur?.avatarUrl ?? null, true)
      return { ok: true }
    },

    /** 换头像：界面裁成方形、缩到 256 后传字节进来。放进头像桶的本人文件夹，地址写进 spb.profiles */
    async setAvatar(bytes: Uint8Array, mime: string): Promise<AccountResult> {
      const ext = AVATAR_MIME[mime]
      if (!ext || !looksLike(mime, bytes)) return err('bad-image')
      if (bytes.byteLength > AVATAR_MAX) return err('too-large')
      const a = await access()
      if (!a.ok) return err(a.error)
      if (!d.store.read()?.profile) await loadProfile(a.s)
      const cur = d.store.read()?.profile
      const path = `${a.s.userId}/eas-${d.now()}.${ext}`
      const up = await d.api!.uploadAvatar(a.s.accessToken, path, bytes, mime)
      if (!up.ok) return err(up.error)
      const r = await saveProfile(a.s, cur?.name ?? null, up.value)
      if (!r.ok) { await d.api!.removeAvatar(a.s.accessToken, path); return r }
      // 删掉 Eas-Term 自己上一次传的那张（只删 eas- 开头的：笔纵自己传的头像可能还被笔纵档案引用着）
      const own = `${d.api!.avatarPrefix()}${a.s.userId}/eas-`
      if (cur?.fromSpb && cur.avatarUrl?.startsWith(own)) await d.api!.removeAvatar(a.s.accessToken, cur.avatarUrl.slice(d.api!.avatarPrefix().length))
      await applyProfile(cur?.name ?? null, up.value, true, bytes)
      return { ok: true }
    },

    async requestCode(email: string): Promise<AccountResult> {
      if (!d.api) return err('not-configured')
      const e = email.trim()
      if (!EMAIL.test(e)) return err('invalid-email')
      const r = await d.api.requestCode(e)
      return r.ok ? { ok: true } : err(r.error)
    },

    /** consent：用户勾了「我已阅读并同意《隐私政策》」—— 没勾不让登录 */
    async verify(email: string, code: string, consent: boolean): Promise<AccountResult> {
      if (!d.api) return err('not-configured')
      if (!consent) return err('consent-required')
      if (!/^\d{6,8}$/.test(code.trim())) return err('bad-code')
      const r = await d.api.verify(email.trim(), code.trim())
      if (!r.ok) return err(r.error)
      persist(r.value, { pendingConsent: d.privacyVersion })
      // 使用记录（eas.users）：失败不影响登录，下次再记
      await d.api.rest(r.value.accessToken, 'POST', 'users', 'on_conflict=user_id', { user_id: r.value.userId, last_seen: new Date(d.now()).toISOString() },
                       'resolution=merge-duplicates,return=minimal')
      await recordConsent(r.value, d.privacyVersion)
      await registerDevice(r.value)
      try { await loadProfile(r.value) } catch { /* 资料拉不到不影响登录，打开菜单时再拉 */ }
      return { ok: true }
    },

    /** 手机功能刚打开 / 身份重置了：已登录就把本机登记（或刷新）进目录。没登录什么都不做 —— 不碰钥匙串 */
    async syncDevice(replaces?: string): Promise<AccountResult> {
      if (!d.api || !d.store.read() || !d.device?.()) return { ok: true }
      const a = await access()
      if (!a.ok) return err(a.error)
      if (replaces && replaces !== d.device?.()?.deviceId && /^[0-9a-f]{16}$/.test(replaces)) {
        await d.api.rest(a.s.accessToken, 'DELETE', 'devices', `user_id=eq.${encodeURIComponent(a.s.userId)}&device_id=eq.${replaces}`, undefined, 'return=minimal')
      }
      await registerDevice(a.s)
      return { ok: true }
    },

    /** 「我的电脑」：顺手刷新本机那一行，再列出同账号登记过的全部电脑 */
    async devices(): Promise<AccountDevices> {
      const a = await access()
      if (!a.ok) return { ok: false, error: a.error }
      await registerDevice(a.s)
      const r = await d.api!.rest(a.s.accessToken, 'GET', 'devices',
        `select=device_id,name,platform,last_seen&user_id=eq.${encodeURIComponent(a.s.userId)}&order=last_seen.desc`)
      if (!r.ok) return { ok: false, error: r.error }
      const rows = Array.isArray(r.value) ? r.value as Record<string, unknown>[] : []
      const list: AccountDevice[] = rows.filter((x) => typeof x.device_id === 'string').map((x) => ({
        deviceId: String(x.device_id), name: String(x.name ?? ''), platform: String(x.platform ?? ''),
        lastSeen: Date.parse(String(x.last_seen ?? '')) || 0
      }))
      return { ok: true, devices: list, thisDevice: d.device?.()?.deviceId ?? null }
    },

    /** 在外面绑定（A3）：手机经隧道带来的凭票，用**这台电脑自己的登录**去 eas.pair_tickets 查 ——
     *  行级权限只许本人读，所以查得到 = 同一个账号。必须是给本机的、没过期；查到即删（一次性，删成功才算数，防两路同时用一张票）。
     *  不打扰：任何一步不满足都只回原因，不抛异常、不弹东西 */
    async verifyPairTicket(ticketHash: string): Promise<{ ok: true; phoneName: string } | { ok: false; reason: string }> {
      if (!/^[0-9a-f]{64}$/.test(ticketHash)) return { ok: false, reason: 'format' }
      const dev = d.device?.()
      if (!d.api || !d.store.read() || !dev) return { ok: false, reason: 'not-signed-in' }
      const a = await access()
      if (!a.ok) return { ok: false, reason: a.error }
      const q = `select=id,phone_name,expires_at&ticket_hash=eq.${ticketHash}&device_id=eq.${dev.deviceId}`
      const r = await d.api.rest(a.s.accessToken, 'GET', 'pair_tickets', q)
      const row = r.ok && Array.isArray(r.value) ? (r.value[0] as Record<string, unknown> | undefined) : undefined
      if (!row || typeof row.id !== 'number') return { ok: false, reason: r.ok ? 'not-found' : r.error }
      const del = await d.api.rest(a.s.accessToken, 'DELETE', 'pair_tickets', `id=eq.${row.id}`, undefined, 'return=representation')
      if (!del.ok || !Array.isArray(del.value) || del.value.length !== 1) return { ok: false, reason: 'used' }
      const exp = Date.parse(String(row.expires_at))
      if (!(exp > d.now())) return { ok: false, reason: 'expired' }
      // 票最长活 10 分钟（隐私政策里写的）。库里的 check 以票自带的 created_at 为基准，而那一列在迁移 eas-005 之前
      // 本人可以自己填 —— 能造出"远期才过期"的票。验票的是这台电脑，不指望服务端：离现在超过 10 分钟 + 1 分钟时钟误差就不认
      if (exp - d.now() > PAIR_TICKET_MAX_MS) return { ok: false, reason: 'too-long' }
      return { ok: true, phoneName: typeof row.phone_name === 'string' ? row.phone_name : '' }
    },

    /** 从目录里移除一台（旧电脑、卖掉的电脑）。只是不再出现在手机的「我的电脑」里，不影响那台电脑本身 */
    async removeDevice(deviceId: string): Promise<AccountResult> {
      if (!/^[0-9a-f]{16}$/.test(deviceId)) return err('server')
      const a = await access()
      if (!a.ok) return err(a.error)
      const r = await d.api!.rest(a.s.accessToken, 'DELETE', 'devices',
        `user_id=eq.${encodeURIComponent(a.s.userId)}&device_id=eq.${deviceId}`, undefined, 'return=minimal')
      return r.ok ? { ok: true } : err(r.error)
    },

    /** 只退本机。服务端吊销这份刷新令牌是尽力而为 —— 连不上也照样把本机的删掉 */
    async signOut(): Promise<AccountResult> {
      try {
        // 走 access()：内存里的令牌可能早过期了（直接拿它去吊销会白跑，挂着的同意记录也补不上）
        const a = d.store.read() && d.api ? await access() : null
        if (a?.ok && d.api) {
          // 先从目录里摘掉本机：退出了的电脑不该还出现在手机的「我的电脑」里
          try { await unregisterDevice(a.s) } catch { /* 尽力 */ }
          await d.api.signOut(a.s.accessToken)
        }
      } catch { /* 吊销失败也照样退出本机 */ }
      forget()
      return { ok: true }
    },

    /** 第一档：删除我在 Eas-Term 的数据（eas schema 里本人的行），然后退出。SPB 认证账号与笔纵保留 */
    async deleteEasData(): Promise<AccountResult> {
      const a = await access()
      if (!a.ok) return err(a.error)
      const api = d.api!
      for (const table of ['onboarding', 'pair_tickets', 'devices', 'consents', 'users']) {
        // eas.onboarding 是后加的表（eas-004），生产库可能还没执行：这张表不存在就是没有行可删，
        // 不能因此让用户删不掉自己的其它数据。其余表缺了或出错一律中止，别装作删完了
        const r = await api.rest(a.s.accessToken, 'DELETE', table, `user_id=eq.${encodeURIComponent(a.s.userId)}`, undefined, 'return=minimal', 'eas',
          table === 'onboarding' ? { missingTableOk: true } : undefined)
        if (!r.ok) return err(r.error)
      }
      await api.signOut(a.s.accessToken)
      forget()
      return { ok: true }
    },

    /** 第二档：删除整个 SPB 认证账号（同时删除笔纵账号与剩余额度）。
     *  要求**刚收到的验证码**再确认一次 —— 不能凭一份放了几个月的登录就把人家两个产品的账号删光 */
    async deleteAccount(code: string): Promise<AccountResult> {
      if (!d.api) return err('not-configured')
      const st = d.store.read()
      if (!st) return err('session-expired')
      if (!/^\d{6,8}$/.test(code.trim())) return err('bad-code')
      const fresh = await d.api.verify(st.email, code.trim())
      if (!fresh.ok) return err(fresh.error)
      if (fresh.value.userId !== st.userId) return err('session-expired')   // 验证码对应的不是本机登录的这个人
      // 头像图在存储桶里，不随账号级联删除（笔纵的 delete-account 也不删）—— 先清掉本人文件夹
      try { await d.api.removeAvatarFolder(fresh.value.accessToken, fresh.value.userId) } catch { /* 尽力 */ }
      const r = await d.api.deleteAccount(fresh.value.accessToken)
      if (!r.ok) return err(r.error)
      forget()
      return { ok: true }
    }
  }
}

export type AccountService = ReturnType<typeof createAccountService>
