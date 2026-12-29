// 甘特图右上角「⋯」：不常用的三项（显示异常中断 / 清空这段 / 清空全部）。
// 2026-11-25 从顶栏收进来：加了日程之后顶栏放不下，英文界面的标题早就被挤成 8 行；清空这种不可逆的按钮也不该常驻在外面。
import { useState } from 'react'
import { useT } from '../../i18n.ts'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { CheckIcon, MoreIcon, TrashIcon } from '../../ui/Icons'
import { Menu, useMenuTrigger } from '../../ui/Menu'

export function GanttMoreMenu({ showAborted, onShowAborted, inViewCount, totalCount, onClearRange, onClearAll }: {
  showAborted: boolean
  onShowAborted: (on: boolean) => void
  inViewCount: number
  totalCount: number
  onClearRange: () => void
  onClearAll: () => void
}): JSX.Element {
  const tr = useT()
  const [at, setAt] = useState<MenuPoint | null>(null)
  const trigger = useMenuTrigger(at !== null)
  const items: CanvasMenuItem[] = [
    {
      label: tr('gantt.showAborted'),
      testId: 'gantt-show-aborted',
      checked: showAborted,
      // 没勾时也占着位，三项的文字才对得齐
      leadingIcon: <CheckIcon size={12} style={showAborted ? undefined : { visibility: 'hidden' }} />,
      onClick: () => onShowAborted(!showAborted)
    },
    { label: '', sep: true, onClick: () => undefined },
    {
      label: tr('gantt.clearRange'),
      testId: 'gantt-clear-range',
      leadingIcon: <TrashIcon size={12} />,
      tip: inViewCount ? tr('gantt.clearRangeTip', { n: inViewCount }) : tr('gantt.clearRangeEmpty'),
      disabled: !inViewCount,
      onClick: onClearRange
    },
    {
      label: tr('gantt.clearAll'),
      testId: 'gantt-clear-all',
      danger: true,
      leadingIcon: <TrashIcon size={12} />,
      tip: totalCount ? tr('gantt.clearAllTip', { n: totalCount }) : tr('gantt.clearAllEmpty'),
      disabled: !totalCount,
      onClick: onClearAll
    }
  ]
  return (
    <>
      <button
        ref={trigger.ref}
        {...trigger.props}
        type="button"
        className="ui-btn ui-btn--icon ui-btn--sm"
        data-gantt-more
        aria-label={tr('gantt.moreMenu')}
        data-tip={tr('gantt.moreMenu')}
        onClick={(e) => setAt(trigger.intent(e) === 'close' ? null : trigger.pointOf(e.currentTarget))}
      >
        <MoreIcon size={14} />
      </button>
      {at && <Menu {...at} items={items} ariaLabel={tr('gantt.moreMenu')} returnFocusTo={trigger.ref} onClose={() => setAt(null)} portalAttrs={{ 'data-gantt-more-menu': '' }} />}
    </>
  )
}
