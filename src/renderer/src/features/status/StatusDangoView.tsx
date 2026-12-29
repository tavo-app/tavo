import type { CSSProperties,ReactNode } from 'react'
import { Dango } from '../../ui/mascot/Dango'
import { statusDangoLook, statusDangoMetrics, type DangoStatus } from './statusDangoModel.ts'
import './status.css'

// 「状态团子」：一个对话 / 终端的状态用一只裸团子（无底框）+ 右下角标来画，状态栏的行用它。
// 脸 / 颜色 / 角标怎么对应状态全在 statusDangoModel.ts（纯函数，有测试）；这里只管把它们摆出来。
// 三态的角标各有各的字形：在跑 = 三个点轮番上跳的省略号，完成 = 对勾，等你 = 感叹号。
// 和 StatusIcon 并存：胶囊上的三个数字、抽屉项目行仍用 StatusIcon（那里是 14px 的点状图标，放不下一只团子）。
// 样式在 status.css 的「状态团子」一节；颜色全走 --sem-* 令牌，没有写死色值。

export interface Props {
  state: DangoStatus
  /** Optional identity artwork; state glyph, colors and accessible label remain owned here. */
  portrait?:ReactNode
  /** 在跑但已经叫了你（响铃 / MCP notify）：团子仍是在跑的样子，角标里的省略号变成绿色 */
  attention?: boolean
  /** 状态方块边长，状态栏行里是 28。团子本体宽与角标直径随它走（见 statusDangoMetrics） */
  size?: number
  /** false = 不画右下角标（专注模式底栏那一摞迷你团子叠得很密，角标会乱，只留颜色和表情） */
  badge?: boolean
  /** 用户自己挂的待办：右上角多一枚书签（中性色），和系统判的状态是两层信息 */
  pinned?: boolean
}

/** 与 StatusDango 画的是同一只团子，区别只是读屏名由调用方传（灵动岛是独立 bundle，用不了主窗口的词典） */
export function StatusDangoView({ state, attention = false, size = 28, badge: showBadge = true, pinned = false, portrait, label }: Props & { label: string }): JSX.Element {
  const look = statusDangoLook(state, attention)
  const badge = showBadge ? look.badge : null
  const m = statusDangoMetrics(size, badge?.glyph)
  return (
    <span
      className="st-dg"
      data-tone={look.tone}
      data-badged={badge ? '' : undefined}
      data-pinned={pinned ? '' : undefined}
      role="img"
      aria-label={label}
      style={{ '--dg-s': `${size}px`, '--dg-b': `${m.badge}px`, '--dg-dot': `${m.dot}px` } as CSSProperties}
    >
      <span className="st-dg-box">
        {portrait?<span className="st-dg-art">{portrait}</span>:<Dango state={look.dango} size={m.art} className="st-dg-art" />}
        {badge && (
          <i className="st-dg-b" data-tone={badge.tone} data-glyph={badge.glyph}>
            {m.glyph && badge.glyph === 'check' && (
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
            )}
            {m.glyph && badge.glyph === 'alert' && (
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M8 3.5v5.5" /><path d="M8 12.4v.1" /></svg>
            )}
            {m.glyph && badge.glyph === 'dots' && (
              <span className="st-dg-dots"><i /><i /><i /></span>
            )}
          </i>
        )}
      </span>
      {pinned && <svg className="st-dg-pin" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h8v11L8 10.5l-4 3z" /></svg>}
    </span>
  )
}
