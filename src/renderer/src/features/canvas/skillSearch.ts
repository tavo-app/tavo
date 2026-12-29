
export interface SearchableSkill {
  name: string
  description: string
}

/** 命中档位。数字越小越靠前；-1 = 没命中。 */
function tierOf(s: SearchableSkill, terms: readonly string[]): number {
  const d = s.description.toLowerCase()
  const n = s.name.toLowerCase()
  if (terms.every((t) => d.includes(t))) return 0
  if (terms.every((t) => n.includes(t))) return 1
  if (terms.every((t) => d.includes(t) || n.includes(t))) return 2
  return -1
}

/** 把查询串拆成词。空串 / 全空白 → 空数组（= 不过滤）。 */
export function termsOf(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

/**
 * 筛选 + 排序。查询为空时原样返回（拷贝），不做任何过滤。
 * 稳定排序：先按档位，同档按原下标。
 */
export function rankSkills<T extends SearchableSkill>(skills: readonly T[], query: string): T[] {
  const terms = termsOf(query)
  if (terms.length === 0) return [...skills]
  return skills
    .map((s, i) => ({ s, i, t: tierOf(s, terms) }))
    .filter((x) => x.t >= 0)
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.s)
}
