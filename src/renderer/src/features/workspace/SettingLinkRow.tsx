import type { ReactNode } from 'react'
import { HelpTip } from '../../ui/HelpTip'
import { ChevronRightIcon } from '../../ui/Icons'

// 设置里的「行内跳转」（2026-11-19 设置页整理；契约见 docs/architecture/15d-设置页设计契约.md）。
//
// 这一项不在本页改 —— 它在别的页有唯一入口（同一份状态不留第二个开关，两处都能改迟早对不上）。
// 版式和普通设置行一样：名字（+ 芯片 + 「?」）在左，右边是只读状态（弱字）与一个「前往 X ›」幽灵钮。
// **不许为了指路单开一个分组 + 卡片**（原来「执行权限」「匿名使用统计」各占一整组，只为说一句「搬走了」）：
// 指路永远是某个分组里的一行。没有 onGo 就只显示名字与状态（别处连入口都没有、只能告诉你在哪改的那种）。
export function SettingLinkRow({
  name,
  help,
  badge,
  state,
  action,
  onGo,
  ...rest
}: {
  name: string
  help?: string
  badge?: ReactNode
  /** 右侧的只读状态；读不到就不传 */
  state?: ReactNode
  /** 跳转钮的文字（「前往权限与安全」） */
  action?: string
  onGo?: () => void
} & { [k: `data-${string}`]: string | undefined }): JSX.Element {
  return (
    <div className="cset-row cset-linkrow" {...rest}>
      <span className="cset-rowname">
        {name}
        {badge}
        {help && <HelpTip text={help} label={name} />}
      </span>
      {state !== undefined && state !== null && state !== '' && <span className="cset-rowstate">{state}</span>}
      {onGo && action && (
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost cset-go" onClick={onGo}>
          {action}
          <ChevronRightIcon size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
