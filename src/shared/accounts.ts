// Claude / Codex 多账号（2026-11-02，方案页 docs/reports/2026-11-02-multi-account-proposal.html，决策 D1A–D7A）。
//
// 一个账号 = 一个独立的 CLI 配置目录（CLAUDE_CONFIG_DIR / CODEX_HOME）。登录由 CLI 自己存在那个目录里（或系统钥匙串里按目录分开的条目），
// 应用**只存登记表**：谁、哪个 CLI、目录在哪。**绝不读取、复制、保存任何凭证 / 令牌。**
// 默认账号 = 现有的 ~/.claude 与 ~/.codex，永远存在、不进登记表、不迁移、不动。
//
// 风控红线（方案页「风控评估」，改这里之前先读）：
//   R1 每个 CLI 最多 MAX_ACCOUNTS_PER_CLI 个账号（含默认）；
//   R2 添加账号时一次性声明「只由本人使用」（界面做）；
//   R3 不做自动切换 / 额度用完换号提示 / 合并额度池；
//   R4 不导出 / 导入 / 同步凭证；
//   R5 只启动官方原样 CLI，比现在只多一个环境变量；
//   R6 非默认账号不走额度直连（读令牌）。
//
// 本文件零 electron、零 fs：纯类型与纯函数，`node --test` 裸跑，主进程与渲染层共用。

export type AccountCli = 'claude' | 'codex'
export const ACCOUNT_CLIS: readonly AccountCli[] = ['claude', 'codex']
/** 这家 CLI 有没有多账号（按上面的声明判，别在调用处拿名字分支） */
export function isAccountCli(id: string): id is AccountCli {
  return (ACCOUNT_CLIS as readonly string[]).includes(id)
}

/** R1：每个 CLI 最多这么多个账号，**含**默认账号（所以最多再添加 MAX - 1 个） */
export const MAX_ACCOUNTS_PER_CLI = 3
/** 默认账号的 id。它不在登记表里，env 为空（= CLI 自己的默认目录，行为与现在逐字相同） */
export const DEFAULT_ACCOUNT_ID = 'default'
/** 默认账号的主人 = 空串（界面显示「我」/「Me」，或用户给它起的名字） */
export const DEFAULT_OWNER_KEY = ''
export const OWNER_NAME_MAX = 24

export interface AiAccount {
  id: string
  cli: AccountCli
  /** 主人名（用户起的名字，比如「小明」）。同一个 CLI 下不能重名；不能为空 */
  owner: string
  addedAt: number
}

export interface AccountsState {
  /** 只含添加出来的账号，不含默认账号 */
  accounts: AiAccount[]
  /** 默认账号主人的名字；空串 = 界面用「我」 */
  defaultOwner: string
  /** 当前使用者（D7A）：新对话默认用这个人的账号。DEFAULT_OWNER_KEY = 默认账号的主人 */
  currentOwner: string
}

export function emptyAccountsState(): AccountsState {
  return { accounts: [], defaultOwner: '', currentOwner: DEFAULT_OWNER_KEY }
}

/** 名字归一：去首尾空白、折叠内部空白、按码点截断到 OWNER_NAME_MAX */
export function normalizeOwnerName(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return [...raw.replace(/\s+/g, ' ').trim()].slice(0, OWNER_NAME_MAX).join('')
}

export type AccountError = 'empty-name' | 'limit' | 'duplicate' | 'unknown-account' | 'is-default' | 'bad-cli'

/** 能不能给这个 CLI 再加一个主人叫 owner 的账号。默认账号占一个名额；主人名不能和默认账号主人 / 已有账号重名 */
export function canAddAccount(state: AccountsState, cli: unknown, ownerRaw: unknown): { ok: true; owner: string } | { ok: false; error: AccountError } {
  if (cli !== 'claude' && cli !== 'codex') return { ok: false, error: 'bad-cli' }
  const owner = normalizeOwnerName(ownerRaw)
  if (!owner) return { ok: false, error: 'empty-name' }
  const mine = state.accounts.filter((a) => a.cli === cli)
  if (1 + mine.length >= MAX_ACCOUNTS_PER_CLI) return { ok: false, error: 'limit' }
  const same = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase()
  if (state.defaultOwner && same(state.defaultOwner, owner)) return { ok: false, error: 'duplicate' }
  if (mine.some((a) => same(a.owner, owner))) return { ok: false, error: 'duplicate' }
  return { ok: true, owner }
}

/** 所有「使用者」（D7A 的切换菜单用）：默认账号的主人 + 各账号主人，去重，默认在最前 */
export function listOwners(state: AccountsState): { key: string; name: string; isDefault: boolean }[] {
  const out = [{ key: DEFAULT_OWNER_KEY, name: state.defaultOwner, isDefault: true }]
  const seen = new Set<string>()
  for (const a of state.accounts) {
    const k = a.owner.toLocaleLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push({ key: a.owner, name: a.owner, isDefault: false })
  }
  return out
}

/**
 * 这个使用者在这个 CLI 下用哪个账号：
 *   · 默认主人 → 默认账号；
 *   · 别的主人 → 他自己的账号；**他没有这个 CLI 的账号就返回 null，绝不回退到别人的账号**（回退 = 悄悄用了别人的号）。
 */
export function accountIdForOwner(state: AccountsState, cli: AccountCli, ownerKey: string): string | null {
  if (ownerKey === DEFAULT_OWNER_KEY) return DEFAULT_ACCOUNT_ID
  const hit = state.accounts.find((a) => a.cli === cli && a.owner.toLocaleLowerCase() === ownerKey.toLocaleLowerCase())
  return hit ? hit.id : null
}

/** 账号 id → 主人名（默认账号 → 默认主人名；找不到 → null） */
export function ownerOfAccount(state: AccountsState, accountId: string | undefined): string | null {
  if (!accountId || accountId === DEFAULT_ACCOUNT_ID) return state.defaultOwner
  return state.accounts.find((a) => a.id === accountId)?.owner ?? null
}

/** 登记表里的账号 id 形如 acc-xxxxxxxx，只含小写字母 / 数字 / 连字符：既用作目录名又防路径穿越 */
export const ACCOUNT_ID_RE = /^acc-[a-z0-9]{8}$/

/** 「切到了这位使用者，但他在这个 CLI 下还没有账号」的 pane.accountId 哨兵值。
 *  不对应任何真实账号目录——`resolveConversationAccount` 认出它就直接判 missing，
 *  永远不会被当成目录名传下去（见该函数与 `acctId = acct.missing ? undefined : …` 这道闸）。 */
const OWNER_PENDING_PREFIX = 'owner-pending:'
export function ownerPendingAccountId(ownerKey: string): string {
  return OWNER_PENDING_PREFIX + ownerKey
}
export function newAccountId(rand: () => string = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0')): string {
  return 'acc-' + rand().replace(/[^a-z0-9]/g, '0').slice(0, 8).padEnd(8, '0')
}

/** 把磁盘上读回来的任意 JSON 收成合法的状态：丢掉坏条目、超限的、重名的，**不抛错**（坏文件不能让应用起不来） */
export function sanitizeAccountsState(raw: unknown): AccountsState {
  const out = emptyAccountsState()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  out.defaultOwner = normalizeOwnerName(r.defaultOwner)
  const accounts = Array.isArray(r.accounts) ? r.accounts : []
  for (const a of accounts) {
    if (!a || typeof a !== 'object') continue
    const x = a as Record<string, unknown>
    if (typeof x.id !== 'string' || !ACCOUNT_ID_RE.test(x.id)) continue
    if (out.accounts.some((y) => y.id === x.id)) continue
    const check = canAddAccount(out, x.cli, x.owner)
    if (!check.ok) continue
    out.accounts.push({ id: x.id, cli: x.cli as AccountCli, owner: check.owner, addedAt: typeof x.addedAt === 'number' ? x.addedAt : 0 })
  }
  const cur = typeof r.currentOwner === 'string' ? r.currentOwner : DEFAULT_OWNER_KEY
  out.currentOwner = listOwners(out).some((o) => o.key === cur) ? cur : DEFAULT_OWNER_KEY
  return out
}

export interface ConversationAccount {
  /** 要传给主进程 / 登录检查的账号 id；'default' = 默认账号 */
  accountId: string
  /** 这个账号的主人名（默认账号 = 默认主人名，可能是空串，界面显示「我」） */
  owner: string
  /** true = 这个对话用不了：当前使用者在这个 CLI 下没有账号（空态），或它绑定的账号已经被删了 */
  missing: boolean
  /** 为什么 missing（界面据此说不同的话） */
  why?: 'owner-has-none' | 'account-removed'
}

/**
 * 一个对话该用哪个账号（空态选号 / 对话头显示 / 起会话传参 / 登录检查，都只认这一个函数）。
 *   · bound（已经起过会话 / 有续聊 id）：**只用它启动时的账号**——会话文件在账号目录里，换号续聊找不到（D3A）。账号被删了 → missing，绝不退回默认；
 *   · 空态：pane 上显式选了、且确实是这个 CLI 的账号 → 用它；否则按「当前使用者」在这个 CLI 下的账号；他没有 → missing（**不回退到别人的号**）。
 */
export function resolveConversationAccount(state: AccountsState, cli: AccountCli, paneAccountId: string | undefined, bound: boolean): ConversationAccount {
  const defaultOwner = state.defaultOwner
  if (bound) {
    if (!paneAccountId || paneAccountId === DEFAULT_ACCOUNT_ID) return { accountId: DEFAULT_ACCOUNT_ID, owner: defaultOwner, missing: false }
    const a = state.accounts.find((x) => x.id === paneAccountId && x.cli === cli)
    return a ? { accountId: a.id, owner: a.owner, missing: false } : { accountId: paneAccountId, owner: '', missing: true, why: 'account-removed' }
  }
  if (paneAccountId?.startsWith(OWNER_PENDING_PREFIX)) {
    return { accountId: paneAccountId, owner: paneAccountId.slice(OWNER_PENDING_PREFIX.length), missing: true, why: 'owner-has-none' }
  }
  if (paneAccountId && paneAccountId !== DEFAULT_ACCOUNT_ID) {
    const a = state.accounts.find((x) => x.id === paneAccountId && x.cli === cli)
    if (a) return { accountId: a.id, owner: a.owner, missing: false }
  } else if (paneAccountId === DEFAULT_ACCOUNT_ID) {
    return { accountId: DEFAULT_ACCOUNT_ID, owner: defaultOwner, missing: false }
  }
  // 空白对话永远以主账号开始；选其他账号是本对话的显式操作，不能由全局
  // 「当前使用者」悄悄改变。这样也不会让别的对话/额度条跟着换人。
  return { accountId: DEFAULT_ACCOUNT_ID, owner: defaultOwner, missing: false }
}

/** 这个 CLI 下有几个账号可选（含默认）。只有默认一个 = 界面不出现任何账号相关元素，与现在完全一致 */
export function accountCountFor(state: AccountsState, cli: AccountCli): number {
  return 1 + state.accounts.filter((a) => a.cli === cli).length
}

/** 这个 CLI 下可选的账号列表（默认在最前），给空态选号菜单用 */
export function accountChoices(state: AccountsState, cli: AccountCli): { id: string; owner: string; isDefault: boolean }[] {
  return [
    { id: DEFAULT_ACCOUNT_ID, owner: state.defaultOwner, isDefault: true },
    ...state.accounts.filter((a) => a.cli === cli).map((a) => ({ id: a.id, owner: a.owner, isDefault: false }))
  ]
}
