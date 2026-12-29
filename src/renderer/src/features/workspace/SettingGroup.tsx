import type { ReactNode } from 'react'
import { HelpTip } from '../../ui/HelpTip'

// 拆出独立文件（2026-11-08）：原来定义在 SettingsPanel.tsx 里，只有它自己用；
// 云执行改走独立设置页、内部拆成多个分类模块后，CloudExecutionSettings.tsx 也要用，
// 放回 SettingsPanel.tsx 会和它互相 import 成环。
export function SettingGroup({title, help, extra, icon, children}: {title:string; help?:string; extra?:ReactNode; icon?:ReactNode; children:ReactNode}): JSX.Element {
  // icon：分组标题前的 16px 身份图标（2026-11-02，只给有身份的组；来自 ui/Icons，装饰性 aria-hidden）
  return <section className="cset-group"><h3>{icon && <span className="cset-gicon" aria-hidden="true">{icon}</span>}{title}{help && <HelpTip text={help} label={title} />}{extra}</h3><div className="cset-card ui-card">{children}</div></section>
}
