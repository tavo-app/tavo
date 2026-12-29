// SPB 认证的网络层：直接调 Supabase 的认证接口（GoTrue）与数据接口（PostgREST），不引入 supabase-js ——
// 只用到发码 / 校验 / 刷新 / 退出 / eas schema 读写 / 删除账号这几个，少一个依赖、少一份要跟进的版本。
// 调用方式与笔纵一致（taptv pad: adapters/supabase.js —— signInWithOtp shouldCreateUser + verifyOtp type email）。
// 纯模块：fetch 由调用方传入（生产是 Electron net.fetch，跟随系统代理；测试是假的）。
//
// ⚠️ 只碰 eas schema 与笔纵现成的 delete-account 函数；笔纵 public schema 里的表一张不读不写（定稿，见设计页）。
import type { AccountError } from '../../shared/account.ts'

export interface AuthConfig { url: string; anonKey: string }
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => Promise<{ status: number; text(): Promise<string>; bytes?(): Promise<Uint8Array> }>

export interface Session { accessToken: string; refreshToken: string; expiresAt: number; userId: string; email: string }
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: AccountError }

const fail = <T>(error: AccountError): ApiResult<T> => ({ ok: false, error })

export function createAuthApi(cfg: AuthConfig, fetch: Fetch, now: () => number = Date.now) {
  const base = cfg.url.replace(/\/+$/, '')
  const headers = (token?: string, extra: Record<string, string> = {}): Record<string, string> => ({
    apikey: cfg.anonKey, Authorization: `Bearer ${token ?? cfg.anonKey}`, 'Content-Type': 'application/json', ...extra
  })

  async function call(method: string, path: string, body: unknown, h: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> | null } | null> {
    try {
      const r = await fetch(base + path, { method, headers: h, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      const t = await r.text()
      let json: Record<string, unknown> | null = null
      try { json = t ? (JSON.parse(t) as Record<string, unknown>) : null } catch { json = null }
      return { status: r.status, json }
    } catch {
      return null   // 连不上：断网、代理卡住、DNS
    }
  }

  function toSession(j: Record<string, unknown> | null): Session | null {
    const user = (j?.user ?? null) as Record<string, unknown> | null
    if (!j || typeof j.access_token !== 'string' || typeof j.refresh_token !== 'string' || !user || typeof user.id !== 'string') return null
    const expiresIn = typeof j.expires_in === 'number' ? j.expires_in : 3600
    return { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt: now() + expiresIn * 1000,
             userId: user.id, email: typeof user.email === 'string' ? user.email : '' }
  }

  /** 服务端回的错误 → 一个原因。认证接口错误码不稳定，按状态码为主、error_code 为辅 */
  function reason(status: number, j: Record<string, unknown> | null, otherwise: AccountError): AccountError {
    const code = String(j?.error_code ?? j?.code ?? '')
    if (status === 429 || /rate_limit/.test(code)) return 'rate-limited'
    if (/email_address_invalid|validation_failed/.test(code)) return 'invalid-email'
    if (status >= 500) return 'server'
    return otherwise
  }

  return {
    /** 发验证码。新邮箱直接建号（笔纵同样 shouldCreateUser:true；Eas-Term 不要邀请码，定稿） */
    async requestCode(email: string): Promise<ApiResult<null>> {
      const r = await call('POST', '/auth/v1/otp', { email, create_user: true }, headers())
      if (!r) return fail('offline')
      return r.status >= 200 && r.status < 300 ? { ok: true, value: null } : fail(reason(r.status, r.json, 'server'))
    },

    async verify(email: string, code: string): Promise<ApiResult<Session>> {
      const r = await call('POST', '/auth/v1/verify', { type: 'email', email, token: code }, headers())
      if (!r) return fail('offline')
      if (r.status >= 200 && r.status < 300) { const s = toSession(r.json); return s ? { ok: true, value: s } : fail('server') }
      // 错码与过期服务端回同一句（"Token has expired or is invalid"），不硬分
      return fail(reason(r.status, r.json, r.status < 500 ? 'bad-code' : 'server'))
    },

    /** 刷新令牌是一次性的（轮换）：成功后必须把新的存下来 */
    async refresh(refreshToken: string): Promise<ApiResult<Session>> {
      const r = await call('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: refreshToken }, headers())
      if (!r) return fail('offline')
      if (r.status >= 200 && r.status < 300) { const s = toSession(r.json); return s ? { ok: true, value: s } : fail('server') }
      return fail(r.status >= 500 ? 'server' : 'session-expired')
    },

    /** 只退本机（scope=local）：笔纵和别的设备的登录不受影响 */
    async signOut(accessToken: string): Promise<void> {
      await call('POST', '/auth/v1/logout?scope=local', undefined, headers(accessToken))
    },

    /** 数据接口。schema 由 Accept-Profile / Content-Profile 指定（需在后台把它加进对外开放的 schema）。
     *  默认 eas；spb 是身份层的通用资料；public 只用来**只读**笔纵档案的昵称与头像两列（过渡期回落，见 service.ts） */
    async rest(accessToken: string, method: 'GET' | 'POST' | 'DELETE', table: string, query = '', body?: unknown, prefer?: string,
               schema: 'eas' | 'spb' | 'public' = 'eas', opts: { missingTableOk?: boolean } = {}): Promise<ApiResult<unknown>> {
      if (schema === 'public' && method !== 'GET') return fail('server')   // 笔纵的业务表：只读，写不了就是写不了
      const profile: Record<string, string> = method === 'GET' ? { 'Accept-Profile': schema } : { 'Content-Profile': schema }
      const r = await call(method, `/rest/v1/${table}${query ? '?' + query : ''}`, body, headers(accessToken, { ...profile, ...(prefer ? { Prefer: prefer } : {}) }))
      if (!r) return fail('offline')
      if (r.status === 401) return fail('session-expired')
      // 这张表在服务端还没建（PostgREST 对不存在的表回 404）：调用方明确说"没有也算"时当作没有行可删。
      // 只给"删除我的数据"里那张还没上生产的表用（eas.onboarding），别的失败照旧往外报
      if (r.status === 404 && opts.missingTableOk) return { ok: true, value: null }
      return r.status >= 200 && r.status < 300 ? { ok: true, value: r.json } : fail('server')
    },

    // ── 头像（笔纵已有的 avatars 存储桶，「本人文件夹」规则：路径第一段必须是自己的 user id）──
    /** 本项目头像桶的公开地址前缀。只认这个前缀的图 —— 不替任意外链发请求 */
    avatarPrefix(): string { return `${base}/storage/v1/object/public/avatars/` },

    async uploadAvatar(accessToken: string, path: string, bytes: Uint8Array, mime: string): Promise<ApiResult<string>> {
      try {
        const r = await fetch(`${base}/storage/v1/object/avatars/${path}`, { method: 'POST', headers: { ...headers(accessToken), 'Content-Type': mime, 'x-upsert': 'true' }, body: bytes })
        if (r.status === 401) return fail('session-expired')
        if (r.status === 413) return fail('too-large')
        return r.status >= 200 && r.status < 300 ? { ok: true, value: `${base}/storage/v1/object/public/avatars/${path}` } : fail('server')
      } catch { return fail('offline') }
    },

    async removeAvatar(accessToken: string, path: string): Promise<void> {
      await call('DELETE', '/storage/v1/object/avatars', { prefixes: [path] }, headers(accessToken))
    },

    /** 清空本人头像文件夹（删除整个账号前调：笔纵的 delete-account 不删存储桶里的文件）。尽力而为 */
    async removeAvatarFolder(accessToken: string, userId: string): Promise<void> {
      const ls = await call('POST', '/storage/v1/object/list/avatars', { prefix: `${userId}/`, limit: 100 }, headers(accessToken))
      const names = Array.isArray(ls?.json) ? (ls!.json as unknown as { name?: unknown }[]).map((o) => o.name).filter((n): n is string => typeof n === 'string') : []
      if (names.length) await call('DELETE', '/storage/v1/object/avatars', { prefixes: names.map((n) => `${userId}/${n}`) }, headers(accessToken))
    },

    /** 下载头像到本地缓存。只下本项目头像桶里的、2MB 以内的图片 */
    async downloadAvatar(url: string): Promise<ApiResult<Uint8Array>> {
      if (!url.startsWith(`${base}/storage/v1/object/public/avatars/`)) return fail('server')
      try {
        const r = await fetch(url, { method: 'GET', headers: {} })
        if (r.status < 200 || r.status >= 300 || !r.bytes) return fail('server')
        const b = await r.bytes()
        return b.byteLength > 0 && b.byteLength <= 2 * 1024 * 1024 ? { ok: true, value: b } : fail('server')
      } catch { return fail('offline') }
    },

    /** 删除整个 SPB 认证账号：调笔纵现成的 delete-account 函数（硬删身份，级联删笔纵档案与额度） ——
     *  不另写一套，两个产品的删除行为保持一致 */
    async deleteAccount(accessToken: string): Promise<ApiResult<null>> {
      const r = await call('POST', '/functions/v1/delete-account', {}, headers(accessToken))
      if (!r) return fail('offline')
      if (r.status === 401) return fail('session-expired')
      return r.status >= 200 && r.status < 300 ? { ok: true, value: null } : fail('server')
    }
  }
}

export type AuthApi = ReturnType<typeof createAuthApi>
