// 每位使用者在 Claude / Codex 下的登录摘要（对话下方「使用者」头像菜单用，2026-11-05）。
// 状态来自 cliAuth:check（主进程自带 10 秒缓存），**只在菜单展开时才查**；只读登录状态，不碰凭证。
import { useEffect, useState } from 'react'
import { accountIdForOwner, listOwners, type AccountCli, type AccountsState } from '../../../../shared/accounts.ts'
import type { LoginSum } from './ownerMenu.ts'

export const OWNER_CLIS: readonly AccountCli[] = ['claude', 'codex']
export const OWNER_CLI_NAME: Record<AccountCli, string> = { claude: 'Claude Code', codex: 'Codex' }

/** key = `${使用者名}\0${cli}`；还没查到的没有这个 key（= 检测中） */
export function useOwnerLoginSums(active: boolean, state: AccountsState): Record<string, LoginSum> {
  const [sums, setSums] = useState<Record<string, LoginSum>>({})
  useEffect(() => {
    if (!active) return
    let alive = true
    for (const o of listOwners(state)) for (const cli of OWNER_CLIS) {
      const k = `${o.key}\0${cli}`
      const id = accountIdForOwner(state, cli, o.key)
      if (id === null) { setSums((s) => ({ ...s, [k]: 'none' })); continue }
      void window.api.cliAuth.check(cli, false, id)
        .then((r) => { if (alive) setSums((s) => ({ ...s, [k]: !r.installed || !r.status ? 'unknown' : r.status.loggedIn ? 'ok' : 'no' })) })
        .catch(() => { if (alive) setSums((s) => ({ ...s, [k]: 'unknown' })) })
    }
    return () => { alive = false }
  }, [active, state.accounts, state.defaultOwner]) // eslint-disable-line react-hooks/exhaustive-deps
  return sums
}
