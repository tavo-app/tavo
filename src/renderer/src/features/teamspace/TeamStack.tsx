// 团队空间的视觉小件：成员头像（实心彩色圆 + 首字 + 在线呼吸点）、标题栏头像叠按钮、安全码瓦片。
// 颜色只用 --semantic-icon-amber/blue/teal/purple（.ts-c-* 类映射），字色 --on-accent；样式在 teamspace.css。
import type { CSSProperties } from 'react'
import { useT } from '../../i18n.ts'
import { initialOf, memberNameOf, type MemberView, type TeamView } from './teamViewModel.ts'
import { sasGroups, stackOf } from './teamPopoverModel.ts'
import './teamspace.css'

export type AvatarSize = 'sm' | 'md' | 'lg'

/** 一个成员头像。presence=false 时不画在线点（头像叠、头部里用）；fresh = 刚加入，弹一下 */
export function Avatar({ m, size = 'md', presence = true, fresh = false }: { m: Pick<MemberView, 'name' | 'nameKey' | 'color' | 'online'>; size?: AvatarSize; presence?: boolean; fresh?: boolean }): JSX.Element {
  const tr = useT()
  const cls = `ts-avt ts-avt--${size} ts-c-${m.color}${m.online ? '' : ' is-off'}${fresh ? ' is-fresh' : ''}`
  return (
    <span className={cls} aria-hidden="true">
      {initialOf(memberNameOf(m, tr))}
      {presence && m.online && size !== 'sm' && <i className="ts-pres" />}
    </span>
  )
}

/** 待批申请的虚线「？」头像（带橙色脉冲环） */
export function AskAvatar({ size = 'md', label }: { size?: AvatarSize; label?: string }): JSX.Element {
  return <span className={`ts-avt ts-avt--${size} ts-avt--ask`} aria-hidden="true">{label ? initialOf(label) : '?'}</span>
}

/** 头像叠（纯展示）：最多 max 个 + 「+N」，有待批时多一个虚线「？」 */
export function AvatarStack({ view, max = 3, size = 'sm', freshId }: { view: TeamView; max?: number; size?: AvatarSize; freshId?: string | null }): JSX.Element {
  const s = stackOf(view, max)
  return (
    <span className="ts-stack">
      {s.shown.map((m) => <Avatar key={m.id} m={m} size={size} presence={false} fresh={m.id === freshId} />)}
      {s.ask && <AskAvatar size={size} />}
      {s.more > 0 && <span className="ts-more">+{s.more}</span>}
    </span>
  )
}

/** 标题栏里空间名旁的头像叠按钮：点击开 / 关团队面板（open 时高亮，aria-expanded） */
export function TeamStack({ view, onClick, open, btnRef }: { view: TeamView; onClick: () => void; open: boolean; btnRef?: React.Ref<HTMLButtonElement> }): JSX.Element {
  const tr = useT()
  const label = tr('teamspace.stack.aria', { n: view.onlineCount }) + (view.pending ? ` · ${tr('teamspace.stack.ask')}` : '')
  return (
    <button
      ref={btnRef}
      type="button"
      className={`ui-btn ui-btn--ghost ui-btn--md ts-stack-trigger${open ? ' is-selected' : ''}`}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-tip={open ? undefined : label}
      data-team-stack={view.spaceId}
      onClick={onClick}
    >
      <AvatarStack view={view} />
    </button>
  )
}

/** 6 位安全码：3 + 3 两组瓦片，逐个错开淡入（减弱动效时不动） */
export function SasTiles({ sas, label }: { sas: string; label: string }): JSX.Element {
  const [a, b] = sasGroups(sas)
  const tile = (c: string, i: number): JSX.Element => (
    <span key={i} className="ts-sas-tile" style={{ '--i': i } as CSSProperties}>{c}</span>
  )
  return (
    <div className="ts-sas" role="img" aria-label={`${label} ${sas}`} data-team-sas={sas}>
      <span className="ts-sas-grp">{a.map((c, i) => tile(c, i))}</span>
      <span className="ts-sas-grp">{b.map((c, i) => tile(c, i + 3))}</span>
    </div>
  )
}
