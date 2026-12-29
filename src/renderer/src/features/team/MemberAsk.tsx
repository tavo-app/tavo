// 团队成员摆出的征询卡，在协作看板与「协作」页上直接答（协作面板 P2 T23，D5「成员的卡浮到你面前」）。
//
// 用的就是对话里那个 CardView —— 同一张卡、同样的交互；回应经主进程 team:answerCard 送进成员会话，
// 成员自己的对话同时标「已回应」（卡片、详情、成员对话三处一致）。
// 卡片内容来自会话快照（SessionBrief.pendingCard）：面板不是这条对话的界面，没有它的事件流。

import { useState } from 'react'
import type { ChatCard, CardAnswer } from '../../../../shared/chatCard'
import { CardView } from '../agentChat/CardView'
import { cardHumanText } from '../agentChat/cardHuman'
import { useT } from '../../i18n.ts'

export function MemberAsk({ sessionId, card }: { sessionId: string; card: ChatCard }): JSX.Element {
  const tr = useT()
  const [sending, setSending] = useState(false)
  // 没送到的原因：卡已过期 / 答过了（expired）与其他（会话不在了等）分开说，别把「它正忙」说成「过期」
  const [failed, setFailed] = useState<null | 'expired' | 'other'>(null)
  const respond = (c: ChatCard, status: 'answered' | 'cancelled', answer?: CardAnswer): void => {
    if (sending) return
    setSending(true)
    void window.api.agentChat
      .teamAnswerCard(sessionId, c.id, status, answer, cardHumanText(c, status, answer, tr))
      .then((r) => setFailed(r.ok ? null : r.error === 'expired' ? 'expired' : 'other'))
      .catch(() => setFailed('other'))
      .finally(() => setSending(false))
  }
  return (
    <div className="tm-ask" data-testid="tm-ask" onClick={(e) => e.stopPropagation()}>
      <CardView card={card} onRespond={sending ? undefined : respond} />
      {failed && <span className="tm-hint" role="status">{tr(failed === 'expired' ? 'teamUi.detail.answerFailed' : 'teamUi.detail.answerFailedOther')}</span>}
    </div>
  )
}
