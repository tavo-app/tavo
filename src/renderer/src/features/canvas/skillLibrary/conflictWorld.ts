// 技能库「冲突」页此刻看到的世界（2026-12-21）：skill 描述 + 处理记录 + 发现设置 → 还剩哪些冲突。纯函数。
// 处理记录是唯一的状态：撤销 = 少一条记录，重算一遍就对了，这里不另存「处理到哪了」。
import { buildConflictModel, findConflicts, pairKey, type ConflictModel, type SkillPair } from '../../../../../shared/skillConflict.ts'
import type { ConflictRecord } from '../../../../../shared/skillConflictTypes.ts'

export interface ConflictWorld {
  model: ConflictModel
  off: ReadonlySet<string>
  /** 能在这里处理的，重的在前 */
  open: SkillPair[]
  high: number
  /** 两边都是插件自带的严重冲突：改不了 */
  stuck: number
  /** 一开始有几处严重（进度条的分母） */
  start: number
  hits: ReadonlyMap<string, number>
}
interface Input {
  skills: readonly { path: string; name: string; description: string }[]
  records: readonly ConflictRecord[]
  exposed: (path: string) => boolean
  /** 插件自带的 */
  isPlugin: (path: string) => boolean
}
const isHigh = (p: SkillPair): boolean => p.level === 'high'

export function conflictWorld(o: Input): ConflictWorld {
  const model = buildConflictModel(o.skills.map((s) => ({ id: s.path, name: s.name, description: s.description })))
  const off = new Set(o.skills.filter((s) => !o.exposed(s.path)).map((s) => s.path))
  const done = new Set<string>()
  const split = new Set<string>()
  for (const r of o.records) {
    if (r.t === 'skip') done.add(pairKey(r.a, r.b))
    else if (r.t === 'ai') for (const s of r.splits) { done.add(pairKey(s.a, s.b)); split.add(pairKey(s.a, s.b)) }
  }
  const fixable = (p: SkillPair): boolean => !o.isPlugin(p.a) || !o.isPlugin(p.b)
  const all = findConflicts(model, off)
  const left = all.filter((p) => !done.has(pairKey(p.a, p.b)))
  const open = left.filter(fixable)
  const high = open.filter(isHigh)
  const hits = new Map<string, number>()
  for (const p of high) for (const id of [p.a, p.b]) hits.set(id, (hits.get(id) ?? 0) + 1)
  let start = high.length
  if (o.records.length) {
    const off0 = new Set(off)
    for (const r of o.records) if (r.t === 'pick' && r.prev !== 'off') off0.delete(r.lose)
    // 改过描述的那几对现在分数已经降了，按「当时处理过一处」算进来
    const was = new Set([...findConflicts(model, off0).filter((p) => isHigh(p) && fixable(p)).map((p) => pairKey(p.a, p.b)), ...split])
    start = Math.max(start, was.size)
  }
  return { model, off, open, high: high.length, stuck: left.filter((p) => isHigh(p) && !fixable(p)).length, start, hits }
}

/** 让 lose 以后要点名才用，除了 lose–win 这一对，还会有几处严重冲突一起消失 */
export function alsoGone(world: ConflictWorld, win: string, lose: string): number {
  return world.open.filter((p) => isHigh(p) && (p.a === lose || p.b === lose) && p.a !== win && p.b !== win).length
}

/** 「试一句话」的结论：多半是第一个 / 可能选错 / 很容易选错 */
export function verdictOf(guess: readonly { p: number }[]): { level: 'none' | 'ok' | 'mid' | 'high'; rivals: number } {
  if (!guess.length) return { level: 'none', rivals: 0 }
  const top = guess[0].p
  const rivals = guess.filter((x) => x.p >= top * 0.5).length
  return { level: rivals === 1 && top >= 0.55 ? 'ok' : rivals >= 3 || top < 0.35 ? 'high' : 'mid', rivals }
}
