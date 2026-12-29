// 改进计划同意页的第二层与末行（2026-12-23）：首启最后一步与老用户那张卡共用。版式按用户确认的原型（独立站 docs/2026-12-23-设备编号同意流程.html），文案后来改成共建者邀请。
// 展开项是正常字号，不缩小、不变灰 —— 红线见 docs/architecture/03b「共建者计划」。
import { useId, useState } from 'react'
import { useT } from '../../i18n.ts'
import { CheckIcon, ChevronRightIcon, CloseIcon, RefreshIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { openPrivacyPage } from './improveApi'
import './improve.css'

const ROWS = {
  join: [[CheckIcon, 'settings.improve.join.sent'], [CloseIcon, 'settings.improve.join.never'], [RefreshIcon, 'settings.improve.join.off']],
  ask: [[CheckIcon, 'settings.improve.ask.what'], [RefreshIcon, 'settings.improve.ask.off']]
} as const

export function ImproveDetails({ kind }: { kind: 'join' | 'ask' }): JSX.Element {
  const tr = useT()
  const id = useId()
  const [open, setOpen] = useState(false)
  return (
    <div className="improve-more">
      <button type="button" className="improve-more-tg" data-improve="more" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <span>{tr(`settings.improve.${kind}.more`)}</span>
        <ChevronRightIcon size={12} aria-hidden="true" />
      </button>
      <MotionDisclosure open={open} id={id}>
        <ul className="improve-list ui-card ui-card--sub">
          {ROWS[kind].map(([Icon, key]) => <li key={key}><Icon size={14} aria-hidden="true" /><span>{tr(key)}</span></li>)}
        </ul>
      </MotionDisclosure>
      <p className="improve-fine">
        {tr(`settings.improve.${kind}.fine`)}{' '}
        <button type="button" className="improve-link" data-improve="privacy" onClick={openPrivacyPage}>{tr('settings.improve.privacy')}</button>
      </p>
    </div>
  )
}
