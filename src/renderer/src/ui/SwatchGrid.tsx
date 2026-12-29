// 色板格：从一组「一眼就认得的小样子」（色块、头像）里选一个。单选组，样式 .ui-swatch（ui-controls.css）。
// 和选项瓷片的分工见 docs/architecture/15e-选项瓷片契约.md 第一节：瓷片管 2–6 个、每个要名字和说明的选择；
// 这里管数量多（十几二十个）、格子本身就是全部信息的选择 —— 名字不印在格子上，在悬停提示和读屏里。
// 键盘走法复用瓷片那份纯逻辑（optionTilesModel.ts）：方向键移动即选中、上下找正上正下那一格、整组只占一个 Tab 位。文案全由调用方给。
import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { pickKeyPlan, pickMove, pickTabStop } from './optionTilesModel.ts'

export interface SwatchOption {
  value: string
  /** 这一格叫什么：悬停提示和读屏念它 */
  label: string
  /** 格子里画什么（色块、头像……），对读屏隐藏 */
  swatch: ReactNode
}

export interface SwatchGridProps {
  options: readonly SwatchOption[]
  /** 当前值。不在选项里（比如自定义的颜色）就谁也不选中，Tab 停在第一格 */
  value: string | null
  onChange: (value: string) => void
  /** 一行排几格（方向键上下靠它找正上 / 正下那一格）。不给 = 一行排开、放不下自动折行，这时上下和左右一样按顺序走 */
  cols?: number
  /** md（默认，28 见方，放色块）/ lg（34 见方，放头像） */
  size?: 'md' | 'lg'
  ariaLabel?: string
  ariaLabelledBy?: string
  className?: string
  /** 落在单选组上的 data-* 钩子（验收脚本认它，不认样式类名） */
  hook?: Record<string, string>
}

export function SwatchGrid({ options, value, onChange, cols, size = 'md', ariaLabel, ariaLabelledBy, className, hook }: SwatchGridProps): JSX.Element {
  const cells = useRef(new Map<string, HTMLButtonElement>())
  const tab = pickTabStop(options, value, null, 'follow')

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, current: string): void => {
    const plan = pickKeyPlan(e, 'follow', false)
    if (plan === 'none') return
    // 接住按键：方向键不让面板跟着滚，空格 / 回车不再合成一次点击
    e.preventDefault()
    e.stopPropagation()
    if (plan === 'moveSelect') {
      const next = pickMove(options, current, e.key, cols ?? 0)
      if (!next) return
      cells.current.get(next)?.focus()
      onChange(next)
    } else if (plan === 'select') onChange(current)
  }

  return (
    <div
      className={className ? `ui-swatch-group ${className}` : 'ui-swatch-group'}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-size={size}
      data-cols={cols}
      style={cols ? ({ '--_cols': cols } as CSSProperties) : undefined}
      {...hook}
    >
      {options.map((o) => (
        <button
          key={o.value}
          ref={(el) => {
            if (el) cells.current.set(o.value, el)
            else cells.current.delete(o.value)
          }}
          type="button"
          role="radio"
          className="ui-swatch"
          aria-checked={o.value === value}
          aria-label={o.label}
          data-tip={o.label}
          data-swatch={o.value}
          tabIndex={o.value === tab ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKey(e, o.value)}
          // 空格在松开时还会合成一次点击：按下时已经选过了
          onKeyUp={(e) => { if (e.key === ' ') e.preventDefault() }}
        >
          <span className="ui-swatch-in" aria-hidden="true">{o.swatch}</span>
        </button>
      ))}
    </div>
  )
}
