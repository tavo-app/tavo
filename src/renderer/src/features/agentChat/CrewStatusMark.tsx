// 成员此刻怎样。协作页签的成员行与协作关系图的节点共用（样式 .cs-status，conversationShelf.css）。
// 平时只画图标，字在悬停里（data-tip）、读屏念 aria-label；只有要用户动手的两种（在等你 / 失败）带字带色。
// 在做的那位报过进度就画成圆环：走到第几步。
// `bare` = 只要图标（对话里那棵协作树：字写在名字后面），在做的画成转圈。
import type { CrewStatus } from '../../../../shared/shelfCrew'
import { useT } from '../../i18n'
import { CheckIcon, ClockIcon, CloseIcon, MessageIcon, PlayIcon, WarnIcon } from '../../ui/Icons'
import { SmoothWidth } from '../../ui/motion/SmoothWidth.tsx'
import { SwapIcon } from '../../ui/motion/SwapIcon.tsx'

const MARK: Partial<Record<CrewStatus, typeof ClockIcon>> = {
  asking: MessageIcon,
  delivered: CheckIcon,
  accepted: CheckIcon,
  failed: WarnIcon,
  cancelled: CloseIcon,
  unstarted: CloseIcon,
  running: PlayIcon
}

export function CrewStatusMark({ status, progress, bare }: { status: CrewStatus; progress?: { step: number; total: number }; bare?: boolean }): JSX.Element {
  const tr = useT(),
    Mark = MARK[status] ?? ClockIcon,
    loud = !bare && (status === 'asking' || status === 'failed'),
    text = tr(`chat.workbar.${status}`)
  const ring = status === 'running' && progress && progress.total > 0 ? Math.min(1, Math.max(0, progress.step / progress.total)) : null
  const tip = ring === null ? text : `${text} · ${tr('chat.workbar.progress', { n: progress!.step, total: progress!.total })}`
  return (
    <span className="cs-status" data-tone={status} {...(loud ? {} : { role: 'img', 'aria-label': tip, 'data-tip': tip })}>
      <SwapIcon id={ring === null ? status : 'ring'}>
        {ring === null ? (
          bare && status === 'running' ? <i className="tm-spin" /> : <Mark size={14} />
        ) : (
          <svg className="cs-ring" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" />
            <circle cx="8" cy="8" r="6.5" pathLength={1} style={{ strokeDashoffset: 1 - ring }} />
          </svg>
        )}
      </SwapIcon>
      {!bare && <SmoothWidth>{loud ? text : ''}</SmoothWidth>}
    </span>
  )
}
