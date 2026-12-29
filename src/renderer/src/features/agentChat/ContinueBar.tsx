// 持续执行 P1：模型在结尾说「下一步我将继续……」却把这一轮收了尾——对话底部出一条「继续 / 不用了」。
// 纯宿主侧：判定在 shared/continueHint.ts；点「继续」才发一条普通用户消息（走输入框同一条 enqueueFollowup），不点什么都不发、不花额度。
// 三家 CLI 同一套，只看最后一轮助手文字。
import { useState } from 'react'
import { useT } from '../../i18n.ts'
import { usePrefsLive } from '../../prefsLive'
import { continueHintModel } from '../../../../shared/continueHint'
import type { Turn } from '../../../../shared/chatReduce'

export function ContinueBar({ turns, busy, owner, plan, auto, onContinue, onAuto }: {
  turns: Turn[]
  busy: boolean
  owner: 'team' | 'schedule' | 'assistant' | undefined
  plan: { done: number; total: number } | null
  /** 持续执行 P2：本对话自动继续的状态（主进程推，没收到过 = undefined = 关） */
  auto: { on: boolean; rounds: number; max: number; reason?: string } | undefined
  onContinue: (text: string) => void
  onAuto: (on: boolean) => void
}): JSX.Element | null {
  const tr = useT()
  const enabled = usePrefsLive()?.continueHint !== false
  const [dismissed, setDismissed] = useState<string | null>(null)
  const last = turns[turns.length - 1]
  const { show, key } = continueHintModel({
    enabled,
    busy,
    role: last?.role,
    text: last?.text ?? '',
    failed: !!last?.failure,
    hasPendingCard: !!last?.cards?.some((c) => c.status === 'pending' || c.status === 'shown'),
    pausedForCard: false, // 摆卡暂停的那一轮卡片还没回应，已由 hasPendingCard 覆盖
    owner,
    plan,
    dismissedKey: dismissed,
    turnKey: `${turns.length}:${last?.seq ?? ''}`
  })
  // 自动继续开着：一条常驻的小状态（含「关闭」）；被上限 / 停止暂停了：说原因 + 「重新开启」。两种都不依赖 P1 的总开关——用户自己点开的
  if (owner === undefined && auto?.on) {
    return (
      <div className="ac-continue-bar" role="status" data-testid="continue-auto-on">
        <span>{tr('chat.continue.autoOn', { n: String(auto.rounds), max: String(auto.max) })}</span>
        <span className="ac-continue-actions">
          <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => onAuto(false)}>{tr('chat.continue.autoOff')}</button>
        </span>
      </div>
    )
  }
  if (owner === undefined && auto && !auto.on && auto.reason && !busy) {
    return (
      <div className="ac-continue-bar" role="status" data-testid="continue-auto-paused">
        <span>{tr(`chat.continue.reason.${auto.reason}` as 'chat.continue.reason.rounds')}</span>
        <span className="ac-continue-actions">
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => onAuto(true)}>{tr('chat.continue.autoReopen')}</button>
        </span>
      </div>
    )
  }
  if (!show) return null
  return (
    <div className="ac-continue-bar" role="status" data-testid="continue-bar">
      <span>{tr('chat.continue.text')}</span>
      <span className="ac-continue-actions">
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" onClick={() => setDismissed(key)}>{tr('chat.continue.dismiss')}</button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-testid="continue-auto" onClick={() => { setDismissed(key); onAuto(true); onContinue(tr('chat.continue.send')) }}>{tr('chat.continue.auto')}</button>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => { setDismissed(key); onContinue(tr('chat.continue.send')) }}>{tr('chat.continue.go')}</button>
      </span>
    </div>
  )
}
