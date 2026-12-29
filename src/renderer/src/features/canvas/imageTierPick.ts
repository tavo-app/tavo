// 缩略图档位的纯计算（imageTier.ts 用；不依赖 store，单测裸跑）

/** 与主进程 THUMB_TIERS 一致 */
export const IMAGE_TIERS = [256, 512, 1024, 2048] as const

/** 取不小于 want 的最小一档；超过最大档 = null（要原图） */
export function pickImageTier(want: number): number | null {
  if (!Number.isFinite(want) || want <= 0) return IMAGE_TIERS[0]
  for (const t of IMAGE_TIERS) if (t >= want) return t
  return null
}

