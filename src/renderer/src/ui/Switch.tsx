import type { InputHTMLAttributes } from 'react'

// 拨杆（2026-11-19 设置页整理）：全仓「开 / 关」唯一长相，样式 .ui-switch（ui-controls.css）。
// 就是一个 role="switch" 的原生勾选框：键盘（空格切换）、读屏（念「开关，已开 / 已关」）、放进 <label> 点文字也能切，都不用自己管。
// **不在旁边再写「已开启 / 启用」**——拨杆本身就是状态；忙的时候用 disabled，别换文案。
// 「我已知晓 / 我同意」这类确认勾不是开关，用 <input type="checkbox" className="ui-check">。
export function Switch({
  size,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'size' | 'role'> & { size?: 'sm' }): JSX.Element {
  const cls = ['ui-switch', size === 'sm' ? 'ui-switch--sm' : '', className ?? ''].filter(Boolean).join(' ')
  return <input type="checkbox" role="switch" className={cls} {...rest} />
}
