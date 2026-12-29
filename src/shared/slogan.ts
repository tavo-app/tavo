// AI 对话空态的开场白：每开一个新对话随机换一句（纯逻辑，渲染层只负责给 hour / rand）。
//
// 为什么不是固定一句：这个位置用户一天要看十几次，固定文案看三天就变成背景板。随机 + 面向「超级个体」的口吻，
// 让它每次都像有人跟你说了句话，而不是一张标语。文案由用户本人 2026-11-11 选定，**改动要先问他**。
//
// 深夜句（凌晨 0–4 点）单独一组：那几句只有在那个点看到才成立，白天出现会很蠢。深夜时段里普通句照样能出，
// 否则凌晨只在两句之间来回跳。
export const DAY_SLOGANS = ['create', 'timeline', 'creator', 'soloTeam', 'imHere', 'justMove'] as const
export const NIGHT_SLOGANS = ['night3am', 'nightAwake'] as const

export type SloganId = (typeof DAY_SLOGANS)[number] | (typeof NIGHT_SLOGANS)[number]

/** 词条键：`chat.view.slogan.<id>`（中英两套都要有，slogan.test.ts 钉着） */
export function sloganKey(id: SloganId): string {
  return `chat.view.slogan.${id}`
}

/** 凌晨 0–4 点算深夜（5 点起算白天）。认不出的 hour 一律按白天——宁可不出深夜句，也不要大白天说「这个点还醒着」 */
export function isLateNight(hour: number): boolean {
  return Number.isInteger(hour) && hour >= 0 && hour < 5
}

export function sloganPool(hour: number): readonly SloganId[] {
  return isLateNight(hour) ? [...DAY_SLOGANS, ...NIGHT_SLOGANS] : DAY_SLOGANS
}

/**
 * 抽一句。`rand` 取 [0,1) 的随机数（调用方传 `Math.random()`，这里才能保持纯函数可测）。
 * `previous` = 上一次抽到的那句：抽中同一句就顺延到下一条，免得连开两个对话看到一模一样的开场白。
 */
export function pickSlogan(
  hour: number,
  rand: number,
  previous: SloganId | null,
  pool: readonly SloganId[] = sloganPool(hour)
): SloganId {
  if (pool.length === 0) return DAY_SLOGANS[0]
  // rand 脏了（NaN / 越界）就当 0：绝不让下标跑出池子
  const r = Number.isFinite(rand) ? Math.min(0.999999999, Math.max(0, rand)) : 0
  const i = Math.floor(r * pool.length)
  const picked = pool[i] ?? pool[0]
  if (pool.length > 1 && picked === previous) return pool[(i + 1) % pool.length]
  return picked
}
