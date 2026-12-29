import { invalidateSendGlobals } from '../agentChat/roomSendGlobals.ts'
// 多账号登记表与账号目录（2026-11-02，方案页 docs/reports/2026-11-02-multi-account-proposal.html）。
//
// 只管三件事：登记表（谁 / 哪个 CLI / 目录在哪）、账号目录的创建与删除、「某个账号起 CLI 要带哪个环境变量」。
// **凭证一个字节都不碰**：登录由 CLI 自己写进账号目录（或系统钥匙串里按目录分开的条目），这里不读、不复制、不迁移。
// 默认账号 = 现有的默认目录，不在登记表里，env 为空，行为与没有这个模块时逐字相同。
//
// 纯 Node（fs / path），不碰 electron：路径与默认目录都从参数进，`node --test` 用临时目录裸跑，**测试永远不指向真实的 ~/.claude / ~/.codex**。
import fs from 'node:fs'
import path from 'node:path'
import {
  ACCOUNT_ID_RE, DEFAULT_ACCOUNT_ID, DEFAULT_OWNER_KEY, canAddAccount, listOwners, newAccountId,
  normalizeOwnerName, sanitizeAccountsState, type AccountCli, type AccountError, type AccountsState, type AiAccount
} from '../../shared/accounts.ts'

/** 起 CLI 时用来换目录的环境变量（CLI 官方文档化的，不是我们发明的） */
export const ACCOUNT_ENV_VAR: Record<AccountCli, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' }

/**
 * 新账号目录从默认目录**继承**什么（D2A）：用符号链接指过去，改一处两边同步。
 * **只有「配置」，没有任何「身份」**：不含登录凭证（.credentials.json / auth.json）、不含 .claude.json（里面有各项目的信任记录与账号信息）、
 * 不含对话历史（projects/ sessions/）。加一项之前问自己：它里面会不会有令牌或别人的对话？有就不能进这张表。
 */
export const INHERIT_NAMES: Record<AccountCli, readonly string[]> = {
  claude: ['CLAUDE.md', 'settings.json', 'skills', 'commands', 'agents'],
  codex: ['AGENTS.md', 'config.toml', 'skills']
}

export interface StoreOptions {
  /** 登记表文件，如 ~/.eas/accounts.json */
  file: string
  /** 账号目录的根，如 ~/.eas/accounts；每个账号在 <root>/<cli>/<id> */
  root: string
  /** 默认账号的配置目录（继承链接的来源） */
  defaultDir: (cli: AccountCli) => string
  fs?: typeof fs
  now?: () => number
  rand?: () => string
}

export type ResolveEnv = { ok: true; env: Record<string, string> } | { ok: false; error: 'unknown-account' }

export type StoreError = AccountError | 'not-isolated' | 'logout-failed' | 'io'

/** 目标路径在 root 里面（含 root 自己不算）；用 path.relative 判，防 `..` 与前缀相同的兄弟目录 */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** 往账号目录里放继承链接。已有同名的不覆盖；来源不存在的跳过；任何一个失败（Windows 没权限等）只跳过它，不让整个添加失败。返回实际链上的名字 */
export function linkInherited(cli: AccountCli, srcDir: string, dstDir: string, f: typeof fs = fs): string[] {
  const done: string[] = []
  for (const name of INHERIT_NAMES[cli]) {
    const src = path.join(srcDir, name)
    const dst = path.join(dstDir, name)
    try {
      if (!f.existsSync(src)) continue
      try {
        f.lstatSync(dst)
        continue // 已经有了（含已有的链接）
      } catch {
        /* 没有 → 往下建 */
      }
      f.symlinkSync(src, dst, process.platform === 'win32' && f.statSync(src).isDirectory() ? 'junction' : undefined)
      done.push(name)
    } catch {
      /* 跳过这一项 */
    }
  }
  return done
}

/** 删账号目录之前先把里面的符号链接摘掉（只 unlink，不进到链接指向的默认目录里） */
function unlinkInherited(dir: string, f: typeof fs): void {
  let names: string[] = []
  try {
    names = f.readdirSync(dir)
  } catch {
    return
  }
  for (const n of names) {
    const p = path.join(dir, n)
    try {
      if (f.lstatSync(p).isSymbolicLink()) f.unlinkSync(p)
    } catch {
      /* 摘不掉就留着，rm 递归本身也不跟随链接 */
    }
  }
}

export function createAccountsStore(opts: StoreOptions) {
  const f = opts.fs ?? fs
  const now = opts.now ?? Date.now
  let state: AccountsState | null = null
  let generation = 0

  const load = (): AccountsState => {
    if (state) return state
    try {
      state = sanitizeAccountsState(JSON.parse(f.readFileSync(opts.file, 'utf8')))
    } catch {
      state = sanitizeAccountsState(null)
    }
    return state
  }

  /** 原子写：临时文件 + rename，权限 0600。写失败不改内存状态（调用方拿到 io 错误） */
  const persist = (next: AccountsState): boolean => {
    try {
      f.mkdirSync(path.dirname(opts.file), { recursive: true })
      const tmp = `${opts.file}.${process.pid}.tmp`
      f.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
      f.renameSync(tmp, opts.file)
      ++generation; invalidateSendGlobals()
      state = next
      return true
    } catch {
      return false
    }
  }

  const dirOf = (cli: AccountCli, id: string): string | null => {
    if (!ACCOUNT_ID_RE.test(id)) return null
    const dir = path.join(opts.root, cli, id)
    return isInside(opts.root, dir) ? dir : null
  }

  return {
    get: (): AccountsState => load(),
    /** Main-only authorization fence, not persisted or restored. */
    generation: (): number => generation,

    /** 设置页展示用：每个账号的配置目录（登记表里的账号 + 两个 CLI 的默认账号）。只给路径，**不读目录里的任何文件**（凭证在里面） */
    configDirs(): { default: Record<AccountCli, string>; accounts: Record<string, string> } {
      const accounts: Record<string, string> = {}
      for (const a of load().accounts) { const d = dirOf(a.cli, a.id); if (d) accounts[a.id] = d }
      return { default: { claude: opts.defaultDir('claude'), codex: opts.defaultDir('codex') }, accounts }
    },

    /** 起 CLI 要带的 env。默认账号 / 没传 = 空（逐字不变）；传了但登记表里没有（比如被删了）= 报错，**绝不悄悄退回默认账号** */
    resolveEnv(cli: AccountCli, accountId?: string): ResolveEnv {
      if (!accountId || accountId === DEFAULT_ACCOUNT_ID) return { ok: true, env: {} }
      const a = load().accounts.find((x) => x.id === accountId && x.cli === cli)
      const dir = a ? dirOf(a.cli, a.id) : null
      if (!a || !dir) return { ok: false, error: 'unknown-account' }
      return { ok: true, env: { [ACCOUNT_ENV_VAR[cli]]: dir } }
    },

    /**
     * 添加账号：建目录（0700）→ 放继承链接 → **验证隔离**（verify 回调；回 false = 这个 CLI 版本换目录后仍读到默认账号的登录，不隔离）→ 写登记表。
     * 任何一步失败都把刚建的目录清掉，不留半截账号。
     */
    async add(cli: AccountCli, ownerRaw: unknown, verify?: (dir: string) => Promise<boolean>): Promise<{ ok: true; account: AiAccount } | { ok: false; error: StoreError }> {
      const cur = load()
      const check = canAddAccount(cur, cli, ownerRaw)
      if (!check.ok) return check
      const id = newAccountId(opts.rand)
      const dir = dirOf(cli, id)
      if (!dir || cur.accounts.some((a) => a.id === id)) return { ok: false, error: 'io' }
      try {
        f.mkdirSync(dir, { recursive: true, mode: 0o700 })
        f.chmodSync(dir, 0o700)
      } catch {
        return { ok: false, error: 'io' }
      }
      const cleanup = (): void => {
        unlinkInherited(dir, f)
        try {
          f.rmSync(dir, { recursive: true, force: true })
        } catch {
          /* 留着也无妨，下次启动不会被引用 */
        }
      }
      linkInherited(cli, opts.defaultDir(cli), dir, f)
      if (verify) {
        let ok = false
        try {
          ok = await verify(dir)
        } catch {
          ok = false
        }
        if (!ok) {
          cleanup()
          return { ok: false, error: 'not-isolated' }
        }
      }
      const account: AiAccount = { id, cli, owner: check.owner, addedAt: now() }
      if (!persist({ ...cur, accounts: [...cur.accounts, account] })) {
        cleanup()
        return { ok: false, error: 'io' }
      }
      return { ok: true, account }
    },

    /**
     * 给一个「人」改名（他在各个 CLI 下的账号一起改，否则同一个人会被拆成两个使用者）。默认账号主人的名字走 setDefaultOwner。
     * 新名字不能为空、不能和默认账号主人 / 其他人重名。
     */
    renameOwner(oldOwner: unknown, newRaw: unknown): { ok: true } | { ok: false; error: StoreError } {
      const cur = load()
      const old = typeof oldOwner === 'string' ? oldOwner : ''
      const same = (x: string, y: string): boolean => x.toLocaleLowerCase() === y.toLocaleLowerCase()
      if (!old || !cur.accounts.some((a) => same(a.owner, old))) return { ok: false, error: 'unknown-account' }
      const owner = normalizeOwnerName(newRaw)
      if (!owner) return { ok: false, error: 'empty-name' }
      const clash = (cur.defaultOwner && same(cur.defaultOwner, owner)) || cur.accounts.some((a) => !same(a.owner, old) && same(a.owner, owner))
      if (clash) return { ok: false, error: 'duplicate' }
      const accounts = cur.accounts.map((a) => (same(a.owner, old) ? { ...a, owner } : a))
      const next: AccountsState = { ...cur, accounts, currentOwner: same(cur.currentOwner, old) ? owner : cur.currentOwner }
      return persist(next) ? { ok: true } : { ok: false, error: 'io' }
    },

    /**
     * 删账号：**先让 CLI 在该目录里退出登录**（logout 回调；清掉它在钥匙串里的条目），成功了才删目录与登记。
     * 退出失败就整个不动，让用户知道（目录和钥匙串条目都还在，之后可以重试）。
     */
    async remove(id: string, logout: (account: AiAccount, dir: string) => Promise<boolean>): Promise<{ ok: true } | { ok: false; error: StoreError }> {
      const cur = load()
      if (id === DEFAULT_ACCOUNT_ID) return { ok: false, error: 'is-default' }
      const a = cur.accounts.find((x) => x.id === id)
      const dir = a ? dirOf(a.cli, a.id) : null
      if (!a || !dir) return { ok: false, error: 'unknown-account' }
      ++generation; invalidateSendGlobals() // Revoke pending sends BEFORE credential logout, not only after persisted removal.
      let out = false
      try {
        out = await logout(a, dir)
      } catch {
        out = false
      }
      if (!out) return { ok: false, error: 'logout-failed' }
      unlinkInherited(dir, f)
      try {
        f.rmSync(dir, { recursive: true, force: true })
      } catch {
        return { ok: false, error: 'io' }
      }
      const accounts = cur.accounts.filter((x) => x.id !== id)
      const next: AccountsState = { ...cur, accounts }
      if (!listOwners(next).some((o) => o.key.toLocaleLowerCase() === cur.currentOwner.toLocaleLowerCase())) next.currentOwner = DEFAULT_OWNER_KEY
      return persist(next) ? { ok: true } : { ok: false, error: 'io' }
    },

    setDefaultOwner(nameRaw: unknown): { ok: true } | { ok: false; error: StoreError } {
      const cur = load()
      const name = normalizeOwnerName(nameRaw)
      if (name && cur.accounts.some((a) => a.owner.toLocaleLowerCase() === name.toLocaleLowerCase())) return { ok: false, error: 'duplicate' }
      return persist({ ...cur, defaultOwner: name }) ? { ok: true } : { ok: false, error: 'io' }
    },

    /** 切换当前使用者（D7A）。只认存在的主人；不存在 → 不动 */
    setCurrentOwner(key: unknown): { ok: true } | { ok: false; error: StoreError } {
      const cur = load()
      const k = typeof key === 'string' ? key : ''
      const hit = listOwners(cur).find((o) => o.key.toLocaleLowerCase() === k.toLocaleLowerCase())
      if (!hit) return { ok: false, error: 'unknown-account' }
      return persist({ ...cur, currentOwner: hit.key }) ? { ok: true } : { ok: false, error: 'io' }
    },

    dirOf: (id: string): string | null => {
      const a = load().accounts.find((x) => x.id === id)
      return a ? dirOf(a.cli, a.id) : null
    }
  }
}

export type AccountsStore = ReturnType<typeof createAccountsStore>
