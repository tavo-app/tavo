// 技能库「列表」页怎么分组（2026-12-21）。纯函数。
// 用户自己的分类在最前；没分类的自动分：这个项目的 → 最近用过 → 其他 → 需点名。
// 分类只管「怎么看」，不影响 AI 用哪个 skill，也不动硬盘。
import type { SkillLibrarySnapshot } from '../../../../../shared/types'
import { rankSkills } from '../skillSearch.ts'

export type LibSkill = SkillLibrarySnapshot['skills'][number]
export type AutoGroup = 'project' | 'recent' | 'rest' | 'named'
export interface SkillGroup {
  /** 折叠状态与拖放落点的键：自己的分类是 `own:<名字>`，自动分组是 `auto:<种类>` */
  key: string
  /** 自己建的分类名；自动分组是 null，名字由界面按 auto 取词 */
  own: string | null
  auto: AutoGroup | null
  skills: LibSkill[]
}

export function planSkillGroups(o: {
  skills: readonly LibSkill[]
  categoryNames: readonly string[]
  /** 当前项目的 skill 目录；没有项目传 null */
  projectDir: string | null
  exposed: (path: string) => boolean
  /** 用过几次（按名字） */
  uses: (name: string) => number
  query?: string
}): SkillGroup[] {
  const q = o.query?.trim() ?? ''
  const byUse = (a: LibSkill, b: LibSkill): number => o.uses(b.name) - o.uses(a.name) || a.name.localeCompare(b.name)
  // 搜索时按匹配程度排（说明命中优先，见 skillSearch.ts），平时按用得多不多排
  const order = (l: LibSkill[]): LibSkill[] => (q ? rankSkills(l, q) : l.sort(byUse))
  const pick = (f: (s: LibSkill) => boolean): LibSkill[] => order(o.skills.filter(f))
  // 新建的排最前：刚建好就在眼前，能直接往里拖
  const own = [...o.categoryNames].reverse().map((name): SkillGroup => ({ key: `own:${name}`, own: name, auto: null, skills: pick((s) => s.category === name) }))
  const kind = (s: LibSkill): AutoGroup => (s.dir === o.projectDir ? 'project' : !o.exposed(s.path) ? 'named' : o.uses(s.name) > 0 ? 'recent' : 'rest')
  const auto = (['project', 'recent', 'rest', 'named'] as const).map((k): SkillGroup => ({ key: `auto:${k}`, own: null, auto: k, skills: pick((s) => !s.category && kind(s) === k) }))
  return [...own.filter((g) => !q || g.skills.length > 0), ...auto.filter((g) => g.skills.length > 0)]
}
