// src/main/skillLibrary/residue.ts
// 删除一个 skill 之后，skills.json 里围绕它的残留（禁用 / 分类 / 自动发现例外 / 地图位置）要一起清，
// 否则同路径装回来的另一个 skill 会莫名继承旧状态。纯函数，不改入参。
import type { Exposure } from './exposure.ts'

export function dropSkillResidue(
  cfg: { disabled?: string[]; categories?: Record<string, string>; exposure?: Record<string, Exposure>; domains?: Record<string, string> },
  skillPath: string
): { disabled: string[]; categories: Record<string, string>; exposure: Record<string, Exposure>; domains: Record<string, string> } {
  const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== skillPath) : [])
  const rec = <T,>(v: unknown): Record<string, T> =>
    v && typeof v === 'object' && !Array.isArray(v) ? (Object.fromEntries(Object.entries(v as Record<string, T>).filter(([k]) => k !== skillPath)) as Record<string, T>) : {}
  return { disabled: arr(cfg.disabled), categories: rec<string>(cfg.categories), exposure: rec<Exposure>(cfg.exposure), domains: rec<string>(cfg.domains) }
}
