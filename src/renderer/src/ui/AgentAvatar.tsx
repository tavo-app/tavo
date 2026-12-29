// 对话行的头像位（P2c-1 任务 3）：头像位永远只有一格，侧栏 / 节点标题 / 菜单 / 抽屉的对话行都用它。
//   · 套了角色：角色头像（RoleFace），右下角叠一个 agent 小角标；
//   · 没套角色：同一格只画 agent 图标（CliBrandIcon，不认识的 id 它自己退成终端图标）；
//   · 角色卡和 cliId 都没有：MessageIcon（历史行的退路）。
// 卡由列表层查好传进来（useRoleCardOf 一张列表用一次），本件不查卡。格子尺寸不随有没有卡变，标题始终对齐。
// 角标与头像之间用遮罩在头像层挖真镂空（圆心 = 角标中心，半径 = 角标半径 + 缝），不垫色环。
import type { CSSProperties } from 'react'
import type { AgentRole } from '../../../shared/types'
import { agentDisplayName } from '../../../shared/agentDisplayName.ts'
import { CliBrandIcon } from './CliBrandIcon'
import { MessageIcon } from './Icons'
import { RoleFace, RoleFaceFrame } from './mascot/RoleFace'
import { roleFaceOf } from './mascot/roleFaceOf.ts'
import { roleText } from '../roleText'
import './agentAvatar.css'

/** 角标比头像格小多少：18 → 10，16 → 9；探出格外 3 / 3；洞比角标半径大 1.5 */
const BADGE_OF = { 18: 10, 16: 9 } as const
const OFF = 3
const GAP = 1.5

export function agentFaceText(card: AgentRole | undefined, cliId: string | undefined, model?: string): { label: string; tip: string } {
  const label = [card ? roleText(card, 'name') : '', cliId ? agentDisplayName(cliId) : ''].filter(Boolean).join(' · ')
  return { label, tip: [label, model].filter(Boolean).join(' · ') }
}

export function AgentAvatar({ cliId, bundled, card, state = 'idle', still = false, size = 18, title, className }: {
  cliId?: string
  bundled?: boolean
  card?: AgentRole
  state?: 'idle' | 'run'
  still?: boolean
  size?: 16 | 18
  title?: string
  className?: string
}): JSX.Element {
  const badge = BADGE_OF[size]
  const hasBadge = !!card && !!cliId
  const cx = size + OFF - badge / 2
  const vars = {
    '--aa-size': `${size}px`, '--aa-badge': `${badge}px`, '--aa-off': `${OFF}px`,
    '--aa-hx': `${cx}px`, '--aa-hy': `${cx}px`, '--aa-hr': `${badge / 2 + GAP}px`, '--aa-edge': '0.5px'
  } as CSSProperties
  const label = title ?? agentFaceText(card, cliId).label
  return (
    <span className={className ? `agent-avatar ${className}` : 'agent-avatar'} style={vars} title={label || undefined}
      {...(hasBadge ? { 'data-badge': '' } : {})}>
      <span className="agent-avatar-face">
        {card
          ? (still ? <RoleFaceFrame {...roleFaceOf(card)} size={size} /> : <RoleFace {...roleFaceOf(card)} state={state} size={size} />)
          : cliId ? <CliBrandIcon cliId={cliId} bundled={bundled} size={size} /> : <MessageIcon size={size} />}
      </span>
      {hasBadge && <span className="agent-avatar-badge"><CliBrandIcon cliId={cliId} bundled={bundled} size={badge} radius={2} /></span>}
    </span>
  )
}
