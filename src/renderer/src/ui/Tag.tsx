// 标签 Tag（设计系统 15a「标签 Tag」，2026-11-03 团队任务 UI b1，demo 1t 候选 A）：叠在 .ui-chip 上的中性胶囊 + 左侧线条 glyph。
// 颜色只在 glyph（data-tone → --_c），重量由 data-tier 决定；组件不带文案，label 由调用方翻译好传入。
// 有 onClick 渲染 <button>（例：窗口卡「待验收 n」），否则 <span>；iconOnly 时文字只进 aria-label + data-tip（全局 tooltip），span 可聚焦。
import type { HTMLAttributes, MouseEvent } from 'react'
import type { TagGlyph, TagTier, TagTone } from './tagModel.ts'

export type TagSize = 'sm' | 'md'

const PATHS: Readonly<Record<TagGlyph, JSX.Element>> = {
  ring0: <circle cx="8" cy="8" r="5.5" />,
  ring50: <><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor" stroke="none" /></>,
  ring75: <><circle cx="8" cy="8" r="5.5" /><path d="M8 8V2.5a5.5 5.5 0 1 1-5.5 5.5Z" fill="currentColor" stroke="none" /></>,
  check: <><circle cx="8" cy="8" r="5.5" /><path d="M5.4 8.2 7.2 10l3.4-3.8" /></>,
  back: <path d="M6.5 3.5 3 7l3.5 3.5M3 7h6.5a3.5 3.5 0 0 1 0 7H8" />,
  slash: <><circle cx="8" cy="8" r="5.5" /><path d="M4.3 11.7 11.7 4.3" /></>,
  x: <><circle cx="8" cy="8" r="5.5" /><path d="M6 6l4 4M10 6l-4 4" /></>,
  stop: <><circle cx="8" cy="8" r="5.5" /><path d="M6.2 6.2h3.6v3.6H6.2Z" /></>,
  arrow: <path d="M3 8h9.5M9 4.5 12.5 8 9 11.5" />,
  reply: <path d="M6.5 4 2.5 8l4 4M2.5 8H10a3.5 3.5 0 0 1 3.5 3.5V13" />,
  loop: <path d="M12.4 6.4A4.8 4.8 0 0 0 3.7 5.3M3.6 9.6a4.8 4.8 0 0 0 8.7 1.1M3.4 2.8v2.7h2.7M12.6 13.2v-2.7H9.9" />,
  clock: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5.2V8l2 1.3" /></>,
  hourglass: <path d="M4.5 2.5h7M4.5 13.5h7M5 2.5 11 13.5M11 2.5 5 13.5" />,
  clockAlert: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.5M8 11h.01" /></>,
  boxCheck: <><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" /><path d="M5.2 8.2 7.2 10.2l3.6-4" /></>,
  crown: <path d="M2.5 11.5 3.4 5l3 2.8L8 4l1.6 3.8 3-2.8.9 6.5Z" />,
  send: <path d="M2.5 7.6 13.5 3 9.6 13.5 7.6 8.6Z" />,
  user: <><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.8-2.6 2.8-4 5-4s4.2 1.4 5 4" /></>
}

const svg = (glyph: TagGlyph): JSX.Element => (
  <svg className="ui-tag-g" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[glyph]}</svg>
)

/** 单独的 glyph（不带胶囊）：给了 tone 就包一层 .ui-tag-solo 让语气色生效 */
export function TagGlyphIcon({ glyph, tone }: { glyph: TagGlyph; tone?: TagTone }): JSX.Element {
  return tone ? <span className="ui-tag-solo" data-tone={tone} aria-hidden="true">{svg(glyph)}</span> : svg(glyph)
}

export function Tag({ tier, tone, glyph, label, size = 'sm', iconOnly, onClick, className, ...rest }: Omit<HTMLAttributes<HTMLElement>, 'children' | 'onClick'> & {
  tier: TagTier; tone: TagTone; glyph: TagGlyph; label: string; size?: TagSize; iconOnly?: boolean
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
}): JSX.Element {
  const cls = `ui-chip ui-tag${size === 'md' ? ' ui-chip--status' : ''}${className ? ` ${className}` : ''}`
  const inner = <>{svg(glyph)}{!iconOnly && <span className="ui-tag-t">{label}</span>}</>
  if (onClick) {
    return <button type="button" {...rest} className={cls} data-tier={tier} data-tone={tone} {...(iconOnly ? { 'aria-label': label, 'data-tip': label } : {})} onClick={onClick}>{inner}</button>
  }
  return <span {...rest} className={cls} data-tier={tier} data-tone={tone} {...(iconOnly ? { role: 'img', tabIndex: 0, 'aria-label': label, 'data-tip': label } : {})}>{inner}</span>
}
