// 老用户升级后问一次：统计要不要带随机设备编号（2026-12-23）。右下角通知卡，和 CLI 更新卡同一个角落、同一套样式。
// 什么时候问由主进程判（真正用满几分钟、匿名统计开着、没问过）；卡一露面就记「问过了」，没回答就退出也不再弹。
// 没有 ✕、没有「稍后」：两颗按钮一样大，点哪颗都是一次说清。首启引导、崩溃卡、用户自己点出来的卡在场时让开。
import { useState } from 'react'
import { useT } from '../../i18n.ts'
import { usePrefsLive } from '../../prefsLive'
import { useStore } from '../../store'
import { UsersIcon } from '../../ui/Icons'
import { RootMark } from '../../ui/RootMark'
import { useInterval, useRequest } from '../../ui/effects'
import { SwapText } from '../../ui/motion/SwapText'
import { usePresence } from '../../ui/usePresence'
import { shouldShowFirstRunChoice } from '../../../../shared/firstRunChoice'
import { ImproveDetails } from './ImproveDetails'
import { setImprove } from './improveApi'

const POLL_MS = 15_000
const DONE_MS = 4_000

export function ImproveAsk(): JSX.Element | null {
  const tr = useT()
  const prefs = usePrefsLive()
  const onboarding = useStore((s) => s.firstRunOpen !== null) || !prefs || shouldShowFirstRunChoice(prefs)
  const [step, setStep] = useState<'wait' | 'ask' | 'busy' | 'failed' | 'done' | 'gone'>('wait')
  const waiting = step === 'wait' && !!prefs && !prefs.improvementAsked && !onboarding
  const [joined, setJoined] = useState(false)
  const poll = useRequest(waiting ? 'due' : null, () => window.api.telemetry.improve('state'))
  useInterval(() => poll.reload(), waiting ? POLL_MS : null)
  if (waiting && poll.data?.due) setStep('ask')
  useInterval(() => setStep('gone'), step === 'done' ? DONE_MS : null)

  const open = step !== 'wait' && step !== 'gone' && !onboarding
  const { mounted, dataState, onAnimationEnd } = usePresence(open)
  if (!mounted) return null
  const answer = (on: boolean): void => {
    setStep('busy'); setJoined(on)
    setImprove(on).then(() => setStep('done'), () => setStep('failed'))
  }
  const done = step === 'done' || step === 'gone'
  return (
    <div className="cliupd-notice" role="region" aria-label={tr('settings.improve.ask.title')} data-pop data-side="top" data-state={dataState} onAnimationEnd={onAnimationEnd} data-improve-ask={step}>
      <RootMark name="improve-ask" />
      {step === 'ask' && <ShownOnce />}
      <div className="cliupd-head">
        <span className="cliupd-ic" data-kind="available"><UsersIcon size={16} aria-hidden="true" /></span>
        <div className="cliupd-txt" role="status">
          <div className="cliupd-title"><SwapText text={tr(done ? (joined ? 'settings.improve.welcome' : 'settings.improve.done') : 'settings.improve.ask.title')} /></div>
          {done && <div className="cliupd-sub">{tr('settings.improve.ask.done')}</div>}
          {step === 'failed' && <div className="cliupd-sub" role="alert">{tr('settings.improve.failed')}</div>}
        </div>
      </div>
      {!done && <>
        <p className="improve-lead">{tr('settings.improve.ask.lead')}</p>
        <p className="improve-lead">{tr('settings.improve.ask.same')}</p>
        <ImproveDetails kind="ask" />
        <div className="improve-pair">
          <button type="button" className="ui-btn ui-btn--lg" data-improve="no" disabled={step === 'busy'} onClick={() => answer(false)}>{tr('settings.improve.ask.no')}</button>
          <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" data-improve="yes" disabled={step === 'busy'} onClick={() => answer(true)}>{tr('settings.improve.ask.yes')}</button>
        </div>
      </>}
    </div>
  )
}

/** 卡挂上的那一刻记下「问过了」 */
function ShownOnce(): null {
  useRequest('shown', () => window.api.telemetry.improve('shown'))
  return null
}
