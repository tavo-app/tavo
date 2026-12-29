// 选项瓷片的纯逻辑；React / DOM 接线在 OptionTiles.tsx。契约 docs/architecture/15e-选项瓷片契约.md。
// 零 DOM、零 React：排几列、方向键去哪、Tab 停哪、按键算什么，全在这里，node --test 直接跑。
import { rlMove } from './radioListModel.ts'
import { isImeComposing, type EnterKeyLike } from './imeEnter.ts'

/** follow：方向键移动即选中（安静的选择，如主题）。manual：方向键只挪焦点，空格才选（一选就有动静的，如提示音会响） */
export type PickActivation = 'follow' | 'manual'

export interface PickOption {
  value: string
  disabled?: boolean
  /** 透明底图片地址；没有就是 null / 不给 */
  figure?: string | null
}

/** 网格最多放几张；再多就退回成行（一眼扫不完，瓷片的好处没了） */
export const PICK_GRID_MAX = 6

/** 容器宽里放得下几张（含间距）。宽度还没量到（0 / NaN）时返回 0 */
export function pickFits(width: number, minTile: number, gap: number): number {
  if (!(width > 0) || !(minTile > 0)) return 0
  return Math.max(0, Math.floor((width + gap) / (minTile + gap)))
}

/** 排几列；0 = 排不出像样的网格，退回成行。
 *  规则：取放得下的最大列数，但不让最后一行只剩一张（4 张放不下 4 列时排 2 × 2，不排 3 + 1）。 */
export function pickColumns(count: number, fits: number): number {
  if (count < 2 || count > PICK_GRID_MAX) return 0
  for (let c = Math.min(count, fits); c >= 2; c--) if (c >= count || count % c !== 1) return c
  return 0
}

/** figure（默认）：每张一个探出上沿的形象。preview（v1.3）：每张一块「这一项自己的样子」（外观页的主题 / 对话字号 / 卡片大小 / 额度显示）。
 *  stage（v1.12）：形象站在瓷片上半部的一块舞台里，舞台背景可画这一项的氛围（权限档） */
export type PickVariant = 'figure' | 'preview' | 'stage'

/** 网格还是成行。
 *  figure / stage：整组只要缺一张图就成行：不出现有的有图、有的秃着（舞台形态成行时也不画舞台）。
 *  preview：永远是网格——预览就是这一项的内容，成行就没有了；放不下两列（或会剩下孤零零一张）时叠成一列。 */
export function pickLayout(opts: readonly PickOption[], fits: number, variant: PickVariant = 'figure'): { layout: 'grid' | 'rows'; cols: number } {
  if (variant === 'preview') return { layout: 'grid', cols: pickColumns(opts.length, fits) || 1 }
  const cols = opts.length > 0 && opts.every((o) => !!o.figure) ? pickColumns(opts.length, fits) : 0
  return cols ? { layout: 'grid', cols } : { layout: 'rows', cols: 1 }
}

/** 方向键 / Home / End 把焦点挪到哪一张；不该动时返回 null。
 *  排成一排或成行：照单选组的一维走法（复用 RadioList 的 rlMove：四向、回绕、跳过禁用）。
 *  折成多行：左右仍按顺序走；上下落到正上 / 正下那一张，那张禁用就继续同方向找，出界就不动。 */
export function pickMove(opts: readonly PickOption[], cur: string | null, key: string, cols: number): string | null {
  const flat = opts.map((o) => ({ value: o.value, text: '', disabled: o.disabled }))
  const multiRow = cols >= 2 && cols < opts.length
  const i = opts.findIndex((o) => o.value === cur)
  if (!multiRow || i < 0 || (key !== 'ArrowDown' && key !== 'ArrowUp')) return rlMove(flat, cur, key)
  const step = key === 'ArrowDown' ? cols : -cols
  for (let j = i + step; j >= 0 && j < opts.length; j += step) if (!opts[j].disabled) return opts[j].value
  return null
}

/** Tab 停在哪一张。follow 跟选中值；manual 跟焦点（方向键挪过去的那张），焦点失效退到选中值，再退到第一张可用的 */
export function pickTabStop(opts: readonly PickOption[], value: string | null, focus: string | null, activation: PickActivation): string | null {
  const usable = (v: string | null): v is string => v !== null && opts.some((o) => o.value === v && !o.disabled)
  if (activation === 'manual' && usable(focus)) return focus
  if (usable(value)) return value
  return opts.find((o) => !o.disabled)?.value ?? null
}

export type PickKeyPlan = 'none' | 'move' | 'moveSelect' | 'select' | 'action'

/** 这次按键算什么。空格选中；回车在有附属动作（如试听）时触发它，否则当选中；输入法正在处理的按键一律不算 */
export function pickKeyPlan(e: EnterKeyLike, activation: PickActivation, hasAction: boolean): PickKeyPlan {
  if (isImeComposing(e)) return 'none'
  if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return activation === 'follow' ? 'moveSelect' : 'move'
  if (e.key === ' ') return 'select'
  if (e.key === 'Enter') return hasAction ? 'action' : 'select' // ime-allow: 先经 isImeComposing 两道闸，输入法上屏不是触发
  return 'none'
}
