// 多账号的 IPC（2026-11-02）。凭证永远不经过这里：渲染层拿到的只有登记表（谁 / 哪个 CLI / 账号 id）。
//
// 红线在这里**结构性**落实（方案页 R1–R6），不是只靠界面：
//   · R1 上限由 store.add 的 canAddAccount 判，界面绕不过；
//   · R2 添加必须带 `ack: true`（界面上那次「这个账号只由它的本人使用」的确认），没带直接拒绝；
//   · R4 没有任何导出 / 导入 / 同步账号的接口；删除前一定先让 CLI 退出登录；
//   · R5 起 CLI 只多一个环境变量（session.ts / cliAuth 里按账号 id 现查登记表，不接受渲染层直接传目录）。
import { BrowserWindow } from 'electron'
import { guardedHandle } from '../ipcGuard'
import { tm } from '../../shared/i18n/current.ts'
import { alog } from '../cliAuth/log.ts'
import { checkAuthInEnv, logoutAccount } from '../cliAuth/index.ts'
import { accountsStore } from './service.ts'
import { pruneModelCatalog } from '../agentChat/modelCatalogFile.ts'
import { ACCOUNT_ENV_VAR, type StoreError } from './store.ts'
import { MAX_ACCOUNTS_PER_CLI, type AccountCli, type AccountsState } from '../../shared/accounts.ts'

export type AccountsResult = { ok: true; state: AccountsState; accountId?: string } | { ok: false; error: string; message: string }

const CLI_NAME: Record<AccountCli, string> = { claude: 'Claude Code', codex: 'Codex' }

function fail(error: StoreError | 'no-ack' | 'unreadable', cli?: AccountCli): AccountsResult {
  const name = cli ? CLI_NAME[cli] : 'CLI'
  const message =
    error === 'limit' ? tm('errCore.accounts.limit', { max: MAX_ACCOUNTS_PER_CLI })
    : error === 'duplicate' ? tm('errCore.accounts.duplicate')
    : error === 'empty-name' ? tm('errCore.accounts.emptyName')
    : error === 'unreadable' ? tm('errCore.accounts.unreadable', { cli: name })
    : error === 'not-isolated' ? tm('errCore.accounts.notIsolated', { cli: name })
    : error === 'logout-failed' ? tm('errCore.accounts.logoutFailed', { cli: name })
    : error === 'io' ? tm('errCore.accounts.io')
    : tm('errCore.accounts.unknown')
  return { ok: false, error, message }
}

function broadcast(): void {
  const state = accountsStore().get()
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('accounts:changed', state)
}

export function registerAccountsHandlers(): void {
  guardedHandle('accounts:get', (): AccountsState => accountsStore().get())
  guardedHandle('accounts:configDirs', () => accountsStore().configDirs())

  guardedHandle('accounts:add', async (_e, cli: unknown, owner: unknown, ack: unknown): Promise<AccountsResult> => {
    if (ack !== true) return fail('no-ack')
    if (cli !== 'claude' && cli !== 'codex') return fail('unknown-account')
    // 验证隔离：新建的空目录里查一次状态，**读到「已登录」就说明这个 CLI 版本换目录后仍读默认账号的登录**，不能用多账号
    const why = { v: 'not-isolated' as 'not-isolated' | 'unreadable' } // 用对象装：闭包里赋值，TS 的流分析追不到
    const r = await accountsStore().add(cli, owner, async (dir) => {
      // 只传账号目录这一个变量：probeAuth 会把它叠在 PROBE_ENV（补全了 PATH）上。
      // 别展开 process.env——桌面应用从 Finder / Dock 启动时 PATH 只有 /usr/bin:/bin 一类，会盖掉 PROBE_ENV 的 PATH，
      // 探测报「命令不存在」（0.4.145 正式包里添加 Codex 账号必败；开发 / 验收环境 PATH 本来就全，抓不到）
      const st = await checkAuthInEnv(cli, { [ACCOUNT_ENV_VAR[cli]]: dir })
      if (!st.installed || st.status === null) { why.v = 'unreadable'; return false }
      return st.status.loggedIn === false
    })
    if (!r.ok) {
      alog(`添加账号失败：${cli} ${r.error}`)
      return fail(r.error === 'not-isolated' && why.v === 'unreadable' ? 'unreadable' : r.error, cli)
    }
    alog(`添加账号：${cli} ${r.account.id}`)
    broadcast()
    return { ok: true, state: accountsStore().get(), accountId: r.account.id }
  })

  guardedHandle('accounts:remove', async (_e, id: unknown): Promise<AccountsResult> => {
    if (typeof id !== 'string') return fail('unknown-account')
    const acc = accountsStore().get().accounts.find((a) => a.id === id)
    const r = await accountsStore().remove(id, (a) => logoutAccount(a.cli, a.id))
    if (!r.ok) {
      alog(`删除账号失败：${id} ${r.error}`)
      return fail(r.error, acc?.cli)
    }
    alog(`删除账号：${id}`)
    // 这个账号的模型清单缓存（落盘 `<cli>:<id>` 键 + 内存探测缓存）一起清掉，不堆残留
    pruneModelCatalog(accountsStore().get().accounts.map((a) => a.id))
    broadcast()
    return { ok: true, state: accountsStore().get() }
  })

  guardedHandle('accounts:renameOwner', (_e, oldOwner: unknown, name: unknown): AccountsResult => {
    const r = accountsStore().renameOwner(oldOwner, name)
    if (!r.ok) return fail(r.error)
    broadcast()
    return { ok: true, state: accountsStore().get() }
  })

  guardedHandle('accounts:setDefaultOwner', (_e, name: unknown): AccountsResult => {
    const r = accountsStore().setDefaultOwner(name)
    if (!r.ok) return fail(r.error)
    broadcast()
    return { ok: true, state: accountsStore().get() }
  })

  guardedHandle('accounts:setCurrentOwner', (_e, key: unknown): AccountsResult => {
    const r = accountsStore().setCurrentOwner(key)
    if (!r.ok) return fail(r.error)
    broadcast()
    return { ok: true, state: accountsStore().get() }
  })
}
