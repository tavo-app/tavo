// SPB 认证（账号）的主/渲染契约。令牌永远不出主进程 —— 渲染层只拿到「是否登录 + 邮箱」。
// 设计：docs/账号-A1-桌面登录设计.html；定稿见 docs/账号体系-方案评审.html。

/** 当前隐私政策版本。改 site/privacy.html（与 site/en）里的账号章节时同步改它；同意记录按它写 */
export const EAS_PRIVACY_VERSION = '2026-10-19'

export interface AccountStatus {
  /** 构建 / 环境里配了账号服务地址。没配（开发版）时账号页显示「未配置」 */
  configured: boolean
  signedIn: boolean
  email: string | null
  /** 本机登录于何时（毫秒） */
  since: number | null
  /** 通用资料里的昵称（spb.profiles；过渡期回落笔纵档案）。没有 = 界面用邮箱前缀 */
  name: string | null
  /** 本地有没有缓存的头像图；rev 变了界面就重新取一次（account:avatar） */
  avatarRev: number
}

/** 失败原因。界面按它出一句人话，不显示接口原话 */
export type AccountError =
  | 'not-configured'
  | 'offline'
  | 'rate-limited'
  | 'invalid-email'
  | 'bad-code'
  | 'consent-required'
  | 'session-expired'
  | 'storage'
  | 'server'
  | 'too-large'
  | 'bad-image'
  | 'bad-name'

export type AccountResult = { ok: true } | { ok: false; error: AccountError }

/** 「我的电脑」里的一台。指纹与门牌号不给渲染层 —— 列表只用来看和移除 */
export interface AccountDevice { deviceId: string; name: string; platform: string; lastSeen: number }
export type AccountDevices = { ok: true; devices: AccountDevice[]; thisDevice: string | null } | { ok: false; error: AccountError }
