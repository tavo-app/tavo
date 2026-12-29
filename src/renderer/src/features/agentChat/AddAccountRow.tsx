import { useContext } from 'react'

import type { CliInfo } from '../../../../shared/agentChat'
import { useT } from '../../i18n.ts'
import { KeyIcon } from '../../ui/Icons'
import { ComposerPopoverContext } from './ComposerPopoverContext'

/** 这家给不给这一行。没装的不给：点开也只有安装说明，那一条顶部提醒已经在说 */
export const canAddAccount = (cli: Pick<CliInfo, 'available' | 'acp'>): boolean => cli.available && cli.acp?.signInOptional === true

export function AddAccountRow({ cli, disabled, onAdd }: { cli: Pick<CliInfo, 'id' | 'displayName' | 'available' | 'acp'>; disabled?: boolean; onAdd: () => void }): JSX.Element | null {
  const t = useT()
  const popover = useContext(ComposerPopoverContext)
  if (!canAddAccount(cli)) return null
  // 先收弹层：登录面板是模态的，底下还开着一层的话，关掉面板又露出登录前的清单
  return <button type="button" className="ac-add-account" data-add-account={cli.id} disabled={disabled} onClick={() => { popover?.close(); onAdd() }}>
    <KeyIcon size={14} aria-hidden="true" /><span>{t('chat.startupModel.addAccount', { agent: cli.displayName })}</span>
  </button>
}
