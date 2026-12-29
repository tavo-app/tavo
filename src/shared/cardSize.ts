
export const CARD_SIZES = ['compact', 'standard'] as const
export type CardSize = (typeof CARD_SIZES)[number]
export const DEFAULT_CARD_SIZE: CardSize = 'compact'

export function isCardSize(v: unknown): v is CardSize {
  return typeof v === 'string' && (CARD_SIZES as readonly string[]).includes(v)
}

/** 读到的存档值 → 实际生效的档；没存 / 乱值 = 默认紧凑 */
export function resolveCardSize(saved: unknown): CardSize {
  return isCardSize(saved) ? saved : DEFAULT_CARD_SIZE
}
