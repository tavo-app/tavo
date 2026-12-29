import { useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import { CanvasContextMenu, type CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { PlusIcon } from '../../ui/Icons'
import type { AccountCli, AccountsState, ConversationAccount } from '../../../../shared/accounts.ts'
import { currentOwnerName, ownerRows, pickOutcome, type LoginSum } from './ownerMenu.ts'
import { OWNER_CLIS, OWNER_CLI_NAME, useOwnerLoginSums } from './useOwnerLoginSums.ts'

const initialOf = (name: string): string => [...name.trim()][0]?.toLocaleUpperCase() ?? '?'

export function AccountAvatarMenu(props: {
  cli: AccountCli
  state: AccountsState
  acct: ConversationAccount
  disabled?: boolean
  /** 当前账号在这个 CLI 下没登录：头像右上角亮一个提示点 */
  needsLogin?: boolean
  onPick: (accountId: string) => void
  onAdd: () => void
}): JSX.Element {
  const t = useT()
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const sums = useOwnerLoginSums(!!at, props.state)
  const me = t('accounts.me')
  const nameOf = (n: string): string => n || me
  const curName = props.acct.missing ? '' : nameOf(currentOwnerName(props.state, props.acct.accountId))

  const sumText = (s: LoginSum | undefined): string =>
    s === 'ok' ? t('accounts.loggedIn') : s === 'no' ? t('accounts.notLoggedIn') : s === 'none' ? t('accounts.noAccount') : s === 'unknown' ? t('accounts.unreadableState') : t('accounts.checking')

  const open = (): void => {
    const r = btn.current?.getBoundingClientRect()
    if (r) setAt({ x: r.left, y: r.top })
  }

  const rows = ownerRows(props.state, props.cli, props.acct.accountId)
  const items: CanvasMenuItem[] = [
    ...rows.map((row): CanvasMenuItem => {
      // 当前 CLI 的状态排最前，另一家跟在后面
      const order = [props.cli, ...OWNER_CLIS.filter((c) => c !== props.cli)]
      const desc = order.map((c) => `${OWNER_CLI_NAME[c]} ${sumText(sums[`${row.key}\0${c}`])}`).join(' · ')
      return {
        label: nameOf(row.name),
        desc,
        leadingIcon: <span className="macct-av macct-av-sm" aria-hidden="true">{initialOf(nameOf(row.name))}</span>,
        hint: row.current ? t('accounts.menuCurrent') : row.accountId === null ? t('accounts.menuGoAdd') : undefined,
        // 没账号也先切过去（pickOutcome 给的是哨兵 id）：这一步只是「换成这位使用者」，
        // 不直接跳设置窗口——没账号的提醒交给对话面板里的 AccountNotice，用户在那条上自己点才算要去配置
        onClick: () => { if (!row.current) props.onPick(pickOutcome(row).accountId) }
      }
    }),
    { label: '', sep: true, onClick: () => undefined },
    { label: t('accounts.menuAdd'), leadingIcon: <PlusIcon size={14} />, onClick: props.onAdd }
  ]

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`ac-ctxbar-item as-btn macct-av-trigger${props.needsLogin ? ' needs-login' : ''}`}
        disabled={props.disabled}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={props.acct.missing ? t('accounts.notPicked') : t('accounts.pickLabel', { name: curName })}
        data-tip={props.needsLogin ? `${t('accounts.pickLabel', { name: curName })} · ${t('accounts.needLogin', { cli: OWNER_CLI_NAME[props.cli] })}` : props.acct.missing ? t('accounts.notPicked') : t('accounts.pickLabel', { name: curName })}
        onClick={open}
      >
        <span className="macct-av" aria-hidden="true">{props.acct.missing ? '?' : initialOf(curName)}</span>
        {props.needsLogin && <span className="macct-av-dot" aria-hidden="true" />}
      </button>
      {at && <CanvasContextMenu x={at.x} y={at.y} upward items={items} onClose={() => setAt(null)} />}
    </>
  )
}
