import type { Kit } from './kit.ts'

export type Lang = 'zh' | 'en'
type Text = Record<Lang, string>
export type LabState = Record<string, string | number>
/** ok：true 达标 / false 要当心；没有 = 只是取舍，不评对错 */
interface Verdict { say: Text; ok?: boolean; tag?: Text }
export interface LabOption extends Verdict, Text { v: string; quote: Text; /** 选它时一起改掉的别的旋钮 */ set?: LabState }
export interface LabRange {
  min: number; max: number; step: number
  /** 数字后面跟什么，如 % */
  unit: string
  /** 滑杆上标出来的常见范围 */
  good?: [number, number]
  /** 从高到低排，取第一个「显示值 ≥ min」的 */
  bands: (Verdict & { min: number })[]
  /** {n} 换成显示值 */
  quote: Text
}
export interface LabControl extends Text {
  id: string
  /** 依据是 steps 里的第几条 */
  step: number
  init: string | number
  options?: LabOption[]
  range?: LabRange
}
export interface UnitLab { controls: LabControl[] }

/** 一个单元的画法。画面分两步：svg 只在 look 变了才重建，每一帧只由 frame 改位置，拖滑杆不掉帧 */
export interface Lab {
  /** 滑杆的值要先换算再显示的（底图明暗 → 对比度） */
  measure?: Record<string, (v: number) => number>
  /** 影响画面长相的那几项拼成一串；svg 只拿得到它，少拼一项当场就画错，不会悄悄用旧值 */
  look: (s: LabState) => string
  svg: (k: Kit, look: string) => string
  /** 几何目标值；换选项时界面让它缓过去，不硬切 */
  target: (s: LabState) => number[]
  frame: (node: (id: string) => SVGElement | null, geo: number[], s: LabState, t: number) => void
}

export const initial = (lab: UnitLab): LabState => Object.fromEntries(lab.controls.map((c) => [c.id, c.init]))
export const change = (c: LabControl, v: string | number, s: LabState): LabState => ({ ...s, ...c.options?.find((o) => o.v === v)?.set, [c.id]: v })

/** 往下取一位小数：4.46 不能显示成 4.5 又说不达标 */
const down = (n: number): number => Math.floor(n * 10 + 1e-6) / 10
export const shownValue = (c: LabControl, s: LabState, m?: Lab['measure']): number => {
  const v = Number(s[c.id])
  return down(m?.[c.id]?.(v) ?? v)
}
/** 滑杆一格一格是整数的就不带小数：26 px，不是 26.0 px */
export const shownText = (c: LabControl, s: LabState, m?: Lab['measure']): string => shownValue(c, s, m).toFixed(Number.isInteger(c.range?.step) ? 0 : 1)
export const verdict = (c: LabControl, s: LabState, m?: Lab['measure']): { title: Text; at: Verdict } => {
  const o = c.options?.find((x) => x.v === s[c.id])
  if (o) return { title: o, at: o }
  const r = c.range!, n = shownValue(c, s, m), v = `${shownText(c, s, m)}${r.unit}`
  return { title: { zh: `${c.zh} ${v}`, en: `${c.en} ${v}` }, at: r.bands.find((b) => n >= b.min) ?? r.bands[r.bands.length - 1] }
}
/** 引用时发给 AI 的几行：调好的这一套 */
export const quoteLines = (lab: UnitLab, s: LabState, lang: Lang, m?: Lab['measure']): string[] =>
  lab.controls.map((c) => c.options?.find((o) => o.v === s[c.id])?.quote[lang] ?? c.range?.quote[lang].replace('{n}', shownText(c, s, m)) ?? '')
