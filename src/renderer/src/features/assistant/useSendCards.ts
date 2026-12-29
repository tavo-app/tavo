// 代发确认卡的订阅：挂载拉一次整份，主进程推「变了」就重拉；卡挂着时「此刻」是实时的，慢刷一档。
import { useEffect, useState } from 'react'
import type { SendCardView } from '../../../../shared/assistantSend.ts'

const NONE: SendCardView[] = []

/** loaded=false：还没拉到第一份（卡片先别画）；拉到了而卡片不在里面 = 应用重启过，旧卡画成「已作废」（审查 M7） */
export function useSendCardState(enabled = true): { cards: SendCardView[]; loaded: boolean } {
  const [state, setState] = useState<{ cards: SendCardView[]; loaded: boolean }>({ cards: NONE, loaded: false })
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const pull = (): void => { void window.api.assistant.sendCards().then((v) => { if (alive) setState({ cards: v, loaded: true }) }).catch(() => undefined) }
    pull()
    const off = window.api.assistant.onSendCards(pull)
    const timer = setInterval(pull, 15_000)
    return () => { alive = false; off(); clearInterval(timer) }
  }, [enabled])
  return enabled ? state : { cards: NONE, loaded: false }
}

export function useSendCards(enabled = true): SendCardView[] { return useSendCardState(enabled).cards }
