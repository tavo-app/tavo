import { accountIdForOwner, listOwners, ownerPendingAccountId, DEFAULT_ACCOUNT_ID, type AccountCli, type AccountsState } from '../../../../shared/accounts.ts'

/** ok 已登录 / no 未登录 / none 这位使用者在这个 CLI 下没有账号 / unknown 读不到；undefined = 还在检测 */
export type LoginSum = 'ok' | 'no' | 'none' | 'unknown'

export interface OwnerRow {
  /** 登记表里的使用者名（默认主人是 ''） */
  key: string
  name: string
  isDefault: boolean
  /** 这位使用者在当前 CLI 下的账号 id；没有 = null（点它不是切换，而是去添加） */
  accountId: string | null
  /** 是不是当前这个对话正在用的 */
  current: boolean
}

export function ownerRows(state: AccountsState, cli: AccountCli, currentAccountId: string): OwnerRow[] {
  return listOwners(state).map((o) => {
    const accountId = accountIdForOwner(state, cli, o.key)
    return { key: o.key, name: o.name, isDefault: o.isDefault, accountId, current: accountId !== null && accountId === currentAccountId }
  })
}

/** 点一行：有这个 CLI 的账号 = 切到它；没有 = 也切过去（哨兵 id）——绝不悄悄退回默认账号，那等于用错了人的号。
 *  对话面板会据此显示「这位还没有账号」的提醒，要不要去配置由用户在那条提醒上自己点 */
export function pickOutcome(row: OwnerRow): { kind: 'switch'; accountId: string } {
  return { kind: 'switch', accountId: row.accountId ?? ownerPendingAccountId(row.key) }
}

/** 控件出不出现：至少有一个后加的账号才出现；对话已开始（已绑定）不出现——绑定了就不能换 */
export function showOwnerMenu(state: AccountsState, bound: boolean): boolean {
  return !bound && state.accounts.length > 0
}

/** 这个对话当前账号对应的使用者名（给头像用）；默认账号 = 默认主人名 */
export function currentOwnerName(state: AccountsState, accountId: string): string {
  if (!accountId || accountId === DEFAULT_ACCOUNT_ID) return state.defaultOwner
  return state.accounts.find((a) => a.id === accountId)?.owner ?? ''
}
