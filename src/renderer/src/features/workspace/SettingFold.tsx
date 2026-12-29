import { useId, useState, type ReactNode } from 'react'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { ChevronRightIcon } from '../../ui/Icons'
import { HelpTip } from '../../ui/HelpTip'

// 设置项的展开区（2026-11-19 设置页整理；契约见 docs/architecture/15d-设置页设计契约.md）。
//
// 渐进披露的落点：**父项常驻一行，子选项默认收起**。一级只露「现在是什么 + 唯一主控件」，
// 细节（每一项单独怎么调、数值上限、试听、实时预览…）收在这里，点「调整细节」才展开。
//   · 开关钮是一行安静的文字钮：chevron + 标签（缺省「调整细节」），后面跟「?」与收起时的当前取值摘要（不展开也看得见现在是什么）；
//   · 展开的内容放进一块内缩的子卡（.ui-card--sub：很浅的底、无边无影），子行比父行小一档字号 —— 父子关系靠「缩进 + 浅底 + 小一档」三样一起表达；
//   · 行内展开走 MotionDisclosure（grid-template-rows，15a「行内展开 / 折叠」），收起后内容卸载。
// **多级勾选**：父开关关着时把 `disabled` 传进来 —— 展开钮置灰并收起，子项不会在父项关着时还亮着。
// 受控（open + onToggle）给「有改动时要自动展开」的场合；不传 open 就是组件自己记，不持久化（每次打开设置都从收起开始）。
export function SettingFold({
  label,
  summary,
  badge,
  help,
  open,
  defaultOpen = false,
  onToggle,
  disabled = false,
  hook,
  bare = false,
  children
}: {
  label: string
  /** 收起时跟在标签后面的当前取值摘要（弱字）；展开后不显示 —— 里面的控件自己会说。
   *  取值存在组件外（localStorage、子组件自己的 state）时传函数：收起那一下现读，不会停在旧值上 */
  summary?: ReactNode | (() => ReactNode)
  /** 状态标记（权限页的「自定义」芯片）：**展开收起都在**。它说的是「现在是什么状态」，不是取值摘要 ——
   *  放进 summary 的话一展开就没了，而自定义时展开区恰恰默认是开着的，整页就找不到「自定义」三个字 */
  badge?: ReactNode
  /** 这块细节是什么的说明，进标签旁的「?」 */
  help?: string
  open?: boolean
  defaultOpen?: boolean
  onToggle?: (open: boolean) => void
  disabled?: boolean
  /** 验收脚本取元素用：渲染成 data-fold="<hook>" */
  hook?: string
  /** 展开内容自己就是一张卡（实时预览）时不再垫子卡的浅底，免得卡里套卡 */
  bare?: boolean
  children: ReactNode | (() => ReactNode)
}): JSX.Element {
  const id = useId()
  const [inner, setInner] = useState(defaultOpen)
  const isOpen = !disabled && (open ?? inner)
  const toggle = (): void => {
    if (disabled) return
    const next = !isOpen
    if (open === undefined) setInner(next)
    onToggle?.(next)
  }
  const sum = isOpen ? null : typeof summary === 'function' ? summary() : summary
  const hasBadge = badge !== undefined && badge !== null && badge !== false && badge !== ''
  return (
    <div className="cset-fold" data-fold={hook ?? ''} data-open={isOpen ? 'true' : 'false'}>
      <div className="cset-fold-head">
        {/* aria-controls 只在展开时给：收起后内容区整个卸载，指向一个不存在的 id 是无效引用。
            状态标记是按钮的读屏描述（aria-describedby）：焦点落到展开钮上会念「调整细节，已展开，自定义」 */}
        <button type="button" className="cset-fold-tg" aria-expanded={isOpen} aria-controls={isOpen ? id : undefined} aria-describedby={hasBadge ? `${id}-badge` : undefined} disabled={disabled} onClick={toggle}>
          <ChevronRightIcon size={12} aria-hidden="true" />
          <span className="cset-fold-label">{label}</span>
        </button>
        {help && <HelpTip text={help} label={label} />}
        {hasBadge && <span className="cset-fold-badge" id={`${id}-badge`}>{badge}</span>}
        {/* 摘要在按钮外面（按钮里只放它的名字，读屏不会把一串取值念成按钮名）；鼠标点摘要同样展开，键盘走按钮 */}
        {sum !== undefined && sum !== null && sum !== '' && (
          <span className="cset-fold-sum" aria-hidden={disabled ? 'true' : undefined} onClick={toggle}>{sum}</span>
        )}
      </div>
      <MotionDisclosure open={isOpen} id={id} className="cset-fold-body">
        {() => <div className={bare ? 'cset-fold-in cset-fold-in--bare' : 'cset-fold-in ui-card ui-card--sub'}>{typeof children === 'function' ? children() : children}</div>}
      </MotionDisclosure>
    </div>
  )
}
