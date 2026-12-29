// 一段对话的状态与头像怎么画（喂给 ui/ConversationRow）。看板卡片、对话窗标题、时间线的行共用。
import { useT } from '../../i18n.ts'
import { AgentAvatar } from '../../ui/AgentAvatar'
import { TerminalIcon } from '../../ui/Icons'
import type { ConversationRowProps } from '../../ui/ConversationRow'
import { chatRowMetaOf } from '../agentChat/chatRowMeta.ts'
import { useChatLive } from '../agentChat/chatLive.ts'
import { BotIdentityMark } from '../projectBot/BotPortrait'
import { statusTagOf } from '../status/statusTag.ts'
import { useTeamBriefs } from '../team/useTeamBriefs'
import { useRoleCardOf } from '../team/useRoleCardOf'
import type { BoardChat } from './boardTree.ts'

type Look = Pick<ConversationRowProps, 'status' | 'lead'>
export function useChatLook(): (c: BoardChat) => Look {
  const tr = useT(), live = useChatLive(), briefs = useTeamBriefs(), cardOf = useRoleCardOf(true)
  return (c) => {
    const st = c.state && statusTagOf(c.state.top, c.state.attn)
    const status = st ? { tier: st.tier, tone: st.tone, glyph: st.glyph, label: tr(st.labelKey) } : null
    if (c.kind === 'terminal') return { status, lead: <TerminalIcon size={14} /> }
    if (c.kind === 'bot' && c.botId) return { status, lead: <BotIdentityMark projectId={c.projectId} botId={c.botId} showBadge={false} /> }
    const cli = chatRowMetaOf({ leafId: c.leafId ?? '', sessionId: c.sessionId, paneCli: c.paneCli, resumeCli: c.resumeCli, live, briefs }).cli
    return { status, lead: <AgentAvatar cliId={cli} card={cardOf(c.roleId)} state={c.state?.top === 'running' ? 'run' : 'idle'} size={18} /> }
  }
}
