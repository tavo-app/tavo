// 看板 / 时间线右侧开着的对话窗（最多两段，leafId）。纯函数，boardWins.test.ts 钉住。
export const WINS_MAX = 2
export type WinSpot = { at: number } | { replace: string }

/** 没说放哪 = 换掉第一扇（点另一张卡就是换过去）；at = 并排插到第几扇；replace = 换掉指定那扇 */
export function winsAfterOpen(wins: readonly string[], leafId: string, spot?: WinSpot): string[] {
  if (!spot && wins.includes(leafId)) return [...wins]
  const rest = wins.filter((x) => x !== leafId)
  if (spot && 'replace' in spot) {
    const i = rest.indexOf(spot.replace)
    if (i < 0) return [...rest, leafId].slice(-WINS_MAX)
    return rest.map((x, j) => (j === i ? leafId : x))
  }
  if (!spot) return [leafId, ...rest.slice(1)]
  rest.splice(spot.at, 0, leafId)
  // 超了丢离新窗最远的那扇
  while (rest.length > WINS_MAX) rest.splice(rest[0] === leafId ? rest.length - 1 : 0, 1)
  return rest
}
