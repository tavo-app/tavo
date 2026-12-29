// 多账号的主进程单例（2026-11-02）：把纯模块 store.ts 接到真实路径上，并给 cliAuth / session 提供「这个账号起 CLI 要带什么 env」。
//
// 路径都从 applicationHome() 来（Lab 隔离实例会换掉它，所以验收 / 测试永远不会碰到真实的 ~/.eas、~/.claude、~/.codex）：
//   登记表   <home>/.eas/accounts.json
//   账号目录 <home>/.eas/accounts/<cli>/<id>
// 默认账号目录 = CLI 自己认的那个（CLAUDE_CONFIG_DIR / CODEX_HOME 已设就用它，否则 ~/.claude、~/.codex）。
//
// **这个文件只依赖 store.ts / appHome / agent(codexHome)，不依赖 cliAuth**——cliAuth 要 import 这里，反过来会成环。
// 需要调 CLI 的操作（验证隔离、退出登录）在 ipc.ts 里，那里才 import cliAuth。
import path from 'node:path'
import { applicationHome } from '../appHome.ts'
import { codexHome } from '../externalCli/agent.ts'
import { createAccountsStore, type AccountsStore, type ResolveEnv } from './store.ts'
import type { AccountCli } from '../../shared/accounts.ts'

let store: AccountsStore | null = null

export function defaultConfigDir(cli: AccountCli): string {
  return cli === 'claude' ? process.env.CLAUDE_CONFIG_DIR || path.join(applicationHome(), '.claude') : codexHome()
}

export function accountsStore(): AccountsStore {
  if (!store) {
    const eas = path.join(applicationHome(), '.eas')
    store = createAccountsStore({ file: path.join(eas, 'accounts.json'), root: path.join(eas, 'accounts'), defaultDir: defaultConfigDir })
  }
  return store
}

/** 测试注入 */
export function __setAccountsStoreForTest(s: AccountsStore | null): void {
  store = s
}

/**
 * 这个账号起 `cli` 要带的 env。不是 claude / codex（omp 等）一律空；默认账号 / 没传空；
 * 传了但登记表里没有（被删了）→ 报错，**绝不悄悄退回默认账号**（那等于用错了人的号）。
 */
export function accountEnvFor(cli: string, accountId?: string): ResolveEnv {
  if (cli !== 'claude' && cli !== 'codex') return { ok: true, env: {} }
  return accountsStore().resolveEnv(cli, accountId)
}

/** Main-held registry edit generation; no credential content is read. */
export function accountConfigurationGeneration(): number { return accountsStore().generation() }
