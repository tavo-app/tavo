// 账号服务的地址与公开 anon key 从哪来 —— 纯函数，不碰 electron / 环境变量全局，方便单测。
//
// 优先级：运行时环境变量 > 构建时注入的默认值。**运行时环境变量只在未打包时认**（正式包只用构建注入的值，见 resolveAccountConfig）。
//   · 构建时注入：打正式包时 `eas-secret run --vars EAS_BUILD_ACCOUNT_URL,EAS_BUILD_ACCOUNT_ANON_KEY -- npm run dist`，
//     electron.vite.config.ts 把它们 define 进 main 产物（变量名特意与运行时的 EAS_ACCOUNT_* 不同：
//     验收时为了指向假服务器设的 EAS_ACCOUNT_URL 不会被误打进正式包）。
//   · 验收实例（EAS_VERIFY=1）**忽略构建默认值**：隔离实例只认环境变量里显式给的地址，
//     没给就是「未配置」—— 这样拿正式包的构建产物跑验收，永远不会默认去连生产库。
//   · 地址必须是 https；回环地址（127.0.0.1 / localhost / ::1）允许 http，给本机假服务器用。
//     anon key 是公开密钥（客户端本来就带着），但仍不打印、不写日志。
//
// 不满足条件一律返回 null = 账号页显示「暂未开放」，其余功能照旧；绝不抛错、不在启动路径上阻塞。

export interface AccountConfig {
  url: string
  anonKey: string
}

export interface AccountConfigEnv {
  EAS_ACCOUNT_URL?: string
  EAS_ACCOUNT_ANON_KEY?: string
  EAS_VERIFY?: string
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** 合法的服务地址：https，或回环地址上的 http。返回去掉末尾斜杠的规范形式，不合法返回 null */
export function normalizeAccountUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  let u: URL
  try { u = new URL(s) } catch { return null }
  if (u.username || u.password) return null
  if (u.protocol === 'https:') return s.replace(/\/+$/, '')
  if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) return s.replace(/\/+$/, '')
  return null
}

/** `packaged`（调用方传 `app.isPackaged`）：**正式包不认运行时的 EAS_ACCOUNT_URL / EAS_ACCOUNT_ANON_KEY**（2026-11-27 发版前修复 T1）——
 *  和更新地址不同，账号服务没有签名兜底，换了地址登录码与令牌就发去别处。正式包只用构建注入的值；EAS_VERIFY 只会让它变空（收紧，照旧）。 */
export function resolveAccountConfig(env: AccountConfigEnv, built: AccountConfig, packaged: boolean): AccountConfig | null {
  const verify = env.EAS_VERIFY === '1'
  const envUrl = packaged ? '' : env.EAS_ACCOUNT_URL
  const envKey = packaged ? '' : env.EAS_ACCOUNT_ANON_KEY
  const url = normalizeAccountUrl(envUrl || (verify ? '' : built.url))
  const anonKey = (envKey || (verify ? '' : built.anonKey)).trim()
  return url && anonKey ? { url, anonKey } : null
}
