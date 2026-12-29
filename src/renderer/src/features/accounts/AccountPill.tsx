// 对话里的账号缺失提示（多账号，2026-11-02）。选使用者的入口在 AccountAvatarMenu.tsx（2026-11-05 起取代了原来的选号胶囊 AccountPill）。
// 只有登记表里有添加出来的账号时才渲染——只有默认账号的人看到的界面与以前逐字一致。
import { useT } from '../../i18n.ts'
import type { AccountCli, ConversationAccount } from '../../../../shared/accounts.ts'

const CLI_NAME: Record<AccountCli, string> = { claude: 'Claude Code', codex: 'Codex' }
const nameOf = (owner: string, me: string): string => owner || me

/** 账号缺失提示：当前使用者没有这个 CLI 的账号（空态），或绑定的账号已被删（对话态） */
export function AccountNotice(props: { cli: AccountCli; acct: ConversationAccount; onAdd: () => void; onUseDefault?: () => void }): React.JSX.Element | null {
  const t = useT()
  if (!props.acct.missing) return null
  const removed = props.acct.why === 'account-removed'
  return (
    <div className="macct-notice" role="alert">
      <span>{removed ? t('accounts.missingRemoved') : t('accounts.missingNone', { name: nameOf(props.acct.owner, t('accounts.me')), cli: CLI_NAME[props.cli] })}</span>
      <span className="macct-notice-act">
        <button type="button" className="ui-btn ui-btn--sm" onClick={props.onAdd}>{t('accounts.goAdd')}</button>
        {!removed && props.onUseDefault && <button type="button" className="ui-btn ui-btn--sm" onClick={props.onUseDefault}>{t('accounts.useDefault')}</button>}
      </span>
    </div>
  )
}
