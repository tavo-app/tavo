// 账号来源：用户自己的 1Password（阶段 D，计划 D1–D6）。零 electron（依赖全部注入，接线在 passwordFill.ts）。
//
// 走 1Password 的「桌面 App 集成」：@1password/sdk 的 DesktopAuth 会把内核换成 SharedLibCore，经 1Password App 自带的
// libop_sdk_ipc_client.dylib 和本机 App 通信，TAVO 不连 1Password 的服务器。**SDK 只许这样用**：
// - 只用 DesktopAuth，不用服务账号令牌（那条路走 sdk-core 的 WASM，里面有 fetch 直连云端）；
// - 不调 SDK 里「密钥引用」那组静态方法（校验引用、生成密码等）：它们走同步调用，绕过换核、直接进 WASM（结构测试钉着）；
// - SDK 只在用户第一次点钥匙按钮时懒加载（D4，sdk-core 带约 15 MB 的 WASM）。
// 授权由 1Password 自己弹（Touch ID / 主密码），覆盖整个账户，10 分钟不用或用户锁定 1Password 就失效（D2）。
import { websiteMatches, type AccountEntry, type CredentialSource, type SourceStatus } from './credentialSource.ts'

/** SDK 找 dylib 的两个 macOS 位置（照抄 @1password/sdk 0.6.0 shared_lib_core.js 的 find1PasswordLibPath）。
 *  第二个前缀 ~ 由调用方展开 */
export const OP_LIB_PATHS = [
  '/Applications/1Password.app/Contents/Frameworks/libop_sdk_ipc_client.dylib',
  '~/Applications/1Password.app/Contents/Frameworks/libop_sdk_ipc_client.dylib',
] as const

/** 用到的那一小块 SDK 形状（测试注入假的） */
interface OpWebsite { url: string; autofillBehavior: string }
interface OpItemOverview { id: string; title: string; category: string; vaultId: string; websites: OpWebsite[] }
interface OpField { id: string; fieldType: string; value: string }
interface OpClient {
  vaults: { list(): Promise<{ id: string; title: string }[]> }
  items: { list(vaultId: string): Promise<OpItemOverview[]>; get(vaultId: string, itemId: string): Promise<{ fields: OpField[] }> }
}
export interface OpSdk {
  DesktopAuth: new (accountName: string) => unknown
  createClient(cfg: { auth: unknown; integrationName: string; integrationVersion: string }): Promise<OpClient>
}

export interface OpDeps {
  platform: NodeJS.Platform
  /** OP_LIB_PATHS 里任一存在（D5：只看文件，不启动 1Password、不发 IPC） */
  libExists(): boolean
  readAccount(): string | null
  writeAccount(name: string): void
  loadSdk(): Promise<OpSdk>
  appVersion: string
}

const FILLABLE = new Set(['Login', 'Password'])

export function createOnePasswordSource(d: OpDeps): CredentialSource & { setAccount(name: string): boolean } {
  let client: Promise<OpClient> | null = null
  let clientFor: string | null = null

  const getClient = (account: string): Promise<OpClient> => {
    if (client && clientFor === account) return client
    clientFor = account
    const p = (async () => {
      const sdk = await d.loadSdk()
      return sdk.createClient({ auth: new sdk.DesktopAuth(account), integrationName: 'TAVO', integrationVersion: d.appVersion })
    })()
    client = p
    // 失败不缓存：用户去 1Password 里打开集成开关后点「重试」要重新建
    p.catch(() => { if (client === p) client = null })
    return p
  }

  const preflight = (): SourceStatus | string => {
    if (d.platform !== 'darwin') return 'unsupported'
    if (!d.libExists()) return 'not-installed'
    const account = d.readAccount()
    return account ? account : 'need-account'
  }
  const isStatus = (v: string): v is SourceStatus => ['unsupported', 'not-installed', 'need-account'].includes(v)

  const connected = async (): Promise<OpClient> => {
    const a = preflight()
    if (isStatus(a)) throw new Error(a)
    return getClient(a)
  }
  // 连上之后 1Password 关了集成 / 退出：SDK 只在会话过期时自己重连，别的错一直报同一个；
  // 出错就丢掉缓存的客户端，用户点「重试」时 status() 重新建、重新分类（审查 I2）
  const withClient = async <T>(fn: (c: OpClient) => Promise<T>): Promise<T> => {
    const p = connected()
    try {
      return await fn(await p)
    } catch (e) {
      client = null
      throw e
    }
  }

  return {
    id: 'onepassword',
    async status() {
      const a = preflight()
      if (isStatus(a)) return a
      try {
        await getClient(a)
        return 'ready'
      } catch (e) {
        // 报错原文只用来分类，不往界面和日志里带（可能含账户信息）
        const msg = e instanceof Error ? e.message : String(e)
        if (/desktop application not found/i.test(msg)) return 'not-installed'
        if (/account/i.test(msg)) return 'need-account'
        return 'not-enabled'
      }
    },
    list: (origin) => withClient(async (c) => {
      const out: AccountEntry[] = []
      for (const v of await c.vaults.list()) {
        for (const it of await c.items.list(v.id)) {
          if (!FILLABLE.has(it.category)) continue
          if (!it.websites?.some((w) => websiteMatches(origin, w.url, w.autofillBehavior))) continue
          out.push({ sourceId: 'onepassword', itemRef: { vaultId: v.id, itemId: it.id }, label: it.title })
        }
      }
      return out
    }),
    reveal: (ref) => withClient(async (c) => {
      const item = await c.items.get(ref.vaultId, ref.itemId)
      const username = item.fields.find((f) => f.id === 'username')?.value ?? ''
      const password = item.fields.find((f) => f.id === 'password')?.value
      if (!password) throw new Error('这个条目没有密码字段')
      return { username, password }
    }),
    setAccount(name) {
      const n = name.trim()
      if (!n || n.length > 200) return false
      d.writeAccount(n)
      client = null
      return true
    },
  }
}
