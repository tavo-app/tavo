import type { QuotaSnapshot } from '../../../../shared/quota.ts'
import type { AiAccount } from '../../../../shared/accounts.ts'

export const MAIN_ACCOUNT = 'default'

export interface QuotaAccountView {
  /** 可循环的账号 id：主账号永远排第一，后面是「登记表里还在、并且有额度数据」的账号 */
  ids: string[]
  /** 实际在看的账号（选中的不在 ids 里 = 回到主账号） */
  effectiveId: string
  /** 喂给 quotaSegments 的快照：主账号 = 原快照；其他账号 = 只带它自己那几家，label 标上账号名 */
  snapshot: QuotaSnapshot
}

export function quotaAccountView(q: QuotaSnapshot, accounts: readonly AiAccount[], selectedId: string, mainName: string): QuotaAccountView {
  const others = Object.keys(q.byAccount ?? {}).filter((id) => accounts.some((a) => a.id === id))
  const ids = [MAIN_ACCOUNT, ...others]
  const effectiveId = ids.includes(selectedId) ? selectedId : MAIN_ACCOUNT
  if (effectiveId === MAIN_ACCOUNT) return { ids, effectiveId, snapshot: q }
  const mine = q.byAccount?.[effectiveId]
  const name = accounts.find((a) => a.id === effectiveId)?.owner || mainName
  return {
    ids,
    effectiveId,
    snapshot: {
      ...q,
      claude: mine?.claude ? { ...mine.claude, label: `Claude · ${name}` } : undefined,
      codex: mine?.codex ? { ...mine.codex, label: `Codex · ${name}` } : undefined
    }
  }
}

/** 点切换图标：循环到下一个账号 */
export function nextQuotaAccount(ids: readonly string[], currentId: string): string {
  const i = ids.indexOf(currentId)
  return ids[(i + 1) % ids.length] ?? MAIN_ACCOUNT
}
