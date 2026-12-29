// 行式单选的纯逻辑；React / DOM 接线在 RadioList.tsx。
import { fuzzyPick } from './fuzzy.ts'
import { isImeComposing, type EnterKeyLike } from './imeEnter.ts'

export interface RlOption { value: string; text: string; disabled?: boolean; group?: string }

/** 移动即选中。只在可用项里循环；当前项失效时向下到首、向上到末。 */
export function rlMove(opts: readonly RlOption[], cur: string | null, key: string): string | null {
  const usable = opts.filter((o) => !o.disabled)
  if (!usable.length) return null
  const i = usable.findIndex((o) => o.value === cur)
  if (key === 'Home') return usable[0].value
  if (key === 'End') return usable[usable.length - 1].value
  if (key === 'ArrowDown' || key === 'ArrowRight') return usable[(i + 1) % usable.length].value
  if (key === 'ArrowUp' || key === 'ArrowLeft') return usable[i <= 0 ? usable.length - 1 : i - 1].value
  return null
}

export function rlFilter<T extends RlOption>(opts: readonly T[], q: string): T[] {
  return fuzzyPick([...opts], q, (o) => o.text)
}

export function rlTabStop(opts: readonly RlOption[], value: string | null): string | null {
  return opts.find((o) => o.value === value && !o.disabled)?.value ?? opts.find((o) => !o.disabled)?.value ?? null
}

export function rlKeyPlan(e: EnterKeyLike, where: 'row' | 'search'): 'none' | 'move' | 'select' | 'commit' | 'enterList' | 'pickFirst' {
  if (isImeComposing(e)) return 'none'
  if (where === 'search') {
    if (e.key === 'ArrowDown') return 'enterList'
    if (e.key === 'Enter') return 'pickFirst' // ime-allow: 先经 isImeComposing 两道闸，输入法上屏不是提交
    return 'none'
  }
  if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return 'move'
  if (e.key === ' ') return 'select'
  if (e.key === 'Enter') return 'commit' // ime-allow: 先经 isImeComposing 两道闸，输入法上屏不是提交
  return 'none'
}
