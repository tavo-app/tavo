import { optionPlacement } from './optionPlacement.ts'

export function cardPlacement<C, T extends { role: string; compact?: unknown; failure?: unknown; cards?: readonly C[] }>(turns: readonly T[]): (C[] | undefined)[] {
  const out: (C[] | undefined)[] = turns.map(() => undefined)
  for (const group of optionPlacement(turns)) {
    if (!group.length) continue
    // 失败卡片不是 MessageTurn，不会渲染卡：挂到这次回答里最后一个能渲染的轮次上
    const carrier = [...group].reverse().find((i) => !turns[i].failure)
    if (carrier === undefined) continue
    const cards = group.flatMap((i) => [...(turns[i].cards ?? [])])
    if (cards.length) out[carrier] = cards
  }
  return out
}
