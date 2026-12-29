import type { HTMLAttributes, ReactNode } from 'react'
import type { AgentRole } from '../../../shared/types'
import type { ChatRowTimeParts } from '../../../shared/chatRowTime.ts'
import { localeOf, type Lang, type T } from '../../../shared/i18n/index.ts'
import { AgentAvatar, agentFaceText } from './AgentAvatar'
import { TagGlyphIcon } from './Tag'
import type { TagGlyph, TagTier, TagTone } from './tagModel.ts'
import { SmoothWidth } from './motion/SmoothWidth'
import { SwapIcon } from './motion/SwapIcon.tsx'
import { SwapText } from './motion/SwapText.tsx'
import './conversationRow.css'

/** 状态格：档位 / 语气 / 图形照 Tag（侧栏从 statusTagOf 取），label 是读屏名与悬停提示 */
export interface ConversationRowStatus { tier: TagTier; tone: TagTone; glyph: TagGlyph; label: string }

/** 状态格换图标的依据：档、图形、语气任一变了都算换（「在跑」→「轮到你」档变了也要过渡）；没状态 = 空 */
export function statusIconId(s: Pick<ConversationRowStatus, 'tier' | 'glyph' | 'tone'> | null): string {
  return s ? `${s.tier}.${s.glyph}.${s.tone}` : ''
}

/** 状态格里那颗胶囊：和 Tag iconOnly 同档同样子（同一组 ui-chip ui-tag 类、data-tier / data-tone），本身不带 role、不可聚焦——
 *  读屏名与悬停提示由外面那格挂。画布对话节点头的状态格也用它（P2c-1 任务 7 复核：与侧栏同判据、同样子） */
export function ConvStatusChip({ status }: { status: Pick<ConversationRowStatus, 'tier' | 'glyph' | 'tone'> }): JSX.Element {
  return <span className="ui-chip ui-tag conv-row-tag" data-tier={status.tier} data-tone={status.tone} aria-hidden="true"><TagGlyphIcon glyph={status.glyph} /></span>
}

/** 根节点属性：role、data-*、aria-*、事件……（类名走 className） */
export type ConversationRowRootProps = Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> & {
  [k: `data-${string}`]: string | number | boolean | undefined
}

export interface ConversationRowProps {
  /** null 也占住这一格（标题始终对齐） */
  status: ConversationRowStatus | null
  cliId?: string
  bundled?: boolean
  card?: AgentRole
  faceState?: 'idle' | 'run'
  still?: boolean
  /** 给了就不画 AgentAvatar（项目 Bot 的行） */
  lead?: ReactNode
  title?: string
  /** 给了就替换标题元素（改名输入框、TabTitle） */
  titleNode?: ReactNode
  /** 标题尾巴（BotActivityTag、搜索命中的项目名） */
  titleExtra?: ReactNode
  model?: string
  /** 已格式化好的字；行不算时间 */
  time?: string
  /** drawer 不画时间（抽屉窄） */
  density?: 'sidebar' | 'drawer'
  /** 历史行淡一档 */
  muted?: boolean
  /** 悬停才出的动作（×）：只盖住时间格（没有时间也留空格子），最多一颗小图标按钮宽；as="button" 时别给（按钮里不能套按钮） */
  trailing?: ReactNode
  /** 项目 Bot 行：只画给了的格子、按内容排，trailing 留在行尾由宿主管显隐；不配 model / time（给了也不画，见文件头） */
  fit?: boolean
  as?: 'div' | 'button'
  className?: string
  rootProps?: ConversationRowRootProps
}

/** 头像格边长：AgentAvatar 的 18 档（侧栏会话行原来的角色头像就是 18） */
const FACE = 18

export function ConversationRow({
  status, cliId, bundled, card, faceState, still, lead, title, titleNode, titleExtra,
  model, time, density = 'sidebar', muted, trailing, fit = false, as = 'div', className, rootProps
}: ConversationRowProps): JSX.Element {
  const Root = as
  // 模型格、时间格常驻（fit 除外；抽屉不画时间），没有就挂空串：从无到有 / 从有到无也走换字 + 宽度过渡（文件头「常驻」）
  const timeCell = density !== 'drawer' && !fit
  const { tip: faceTip, label: faceLabel } = lead ? { tip: '', label: '' } : agentFaceText(card, cliId, model)
  // fit：只画给了的格子（见文件头）
  const statusCell = status || !fit
  const faceCell = lead != null || !fit
  return (
    <Root {...rootProps} className={className} {...(as === 'button' ? { type: 'button' as const } : {})}>
      <span className="conv-row" data-density={density} {...(muted ? { 'data-muted': '' } : {})} {...(fit ? { 'data-fit': '' } : {})}>
        {statusCell && <span className="conv-row-status" {...(status ? { role: 'img', 'aria-label': status.label, 'data-tip': status.label } : { 'aria-hidden': true })}>
          <SwapIcon id={statusIconId(status)}>{status && <ConvStatusChip status={status} />}</SwapIcon>
        </span>}
        {faceCell && <span className="conv-row-face" {...(faceTip ? { 'data-tip': faceTip } : {})} {...(faceLabel ? { role: 'img', 'aria-label': faceLabel } : {})}>
          {lead ?? <AgentAvatar cliId={cliId} bundled={bundled} card={card} state={faceState} still={still} size={FACE} title="" />}
        </span>}
        <span className="conv-row-title">
          {titleNode ?? <span className="conv-row-title-text">{title}</span>}
          {titleExtra}
        </span>
        {!fit ? <span className="conv-row-model" {...(model ? {} : { 'data-empty': '' })}><SmoothWidth truncate><SwapText text={model ?? ''} /></SmoothWidth></span> : null}
        {timeCell
          ? <span className="conv-row-time" {...(time ? {} : { 'aria-hidden': true, ...(trailing ? {} : { 'data-empty': '' }) })}><SmoothWidth><SwapText text={time ?? ''} /></SmoothWidth></span>
          : trailing && !fit ? <span className="conv-row-time" aria-hidden="true" /> : null}
        {trailing ? <span className="conv-row-trail">{trailing}</span> : null}
      </span>
    </Root>
  )
}

const pad2 = (n: number): string => String(n).padStart(2, '0')
const monthDay = new Map<string, Intl.DateTimeFormat>()

/** 对话行的时间写法：中「刚刚 / 5 分钟 / 1 小时 / 昨天 / 11-27」，英「now / 5m / 1h / 1d / Nov 27」（英文「昨天」写 1d：侧栏只有 242 宽，Yesterday 太占地方），跨年一律 YYYY-MM-DD；
 *  null（chatRowTime 说时间不知道）→ 空串，行里的时间格就是空的（常驻、0 宽，见文件头） */
export function fmtChatRowTime(parts: ChatRowTimeParts | null, t: T, lang: Lang): string {
  if (!parts) return ''
  switch (parts.k) {
    case 'now': return t('chat.row.time.now')
    case 'min': return t('chat.row.time.min', { n: parts.n })
    case 'hour': return t('chat.row.time.hour', { n: parts.n })
    case 'yesterday': return t('chat.row.time.yesterday')
    case 'date': {
      const d = new Date(parts.at)
      if (!parts.sameYear) return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
      if (lang === 'zh') return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
      // 月份名交给 Intl（不手写月份表）
      let f = monthDay.get(lang)
      if (!f) monthDay.set(lang, (f = new Intl.DateTimeFormat(localeOf(lang), { month: 'short', day: 'numeric' })))
      return f.format(d)
    }
  }
}
