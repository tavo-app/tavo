
import type { SkillCategoryGroup, SkillInfo } from '../../shared/types'

// **带扩展名**：这个文件要能被 `node --test` 直接跑（值 import 少了 .ts 解析不到，
// 见 tidyOrder.ts 立的规矩）。类型 import 无所谓，值 import 必须带。
export { UNCATEGORIZED } from '../../shared/types.ts'
import { UNCATEGORIZED } from '../../shared/types.ts'

/** 分类名的长度上限（design 文档 §四：「分类名是字符串、非空、有长度上限」）。
 *  读取时也拿它做防御性过滤——正常不会触发，只防配置文件被手改成异常内容。 */
export const CATEGORY_NAME_MAX = 40

export type CategoryAssignment = Record<string, string>

/**
 * 校验 + 过滤一份原始分类配置（读盘拿到的 `unknown`）。
 *
 * **丢弃单条脏数据，不作废整份配置**：处理的是已经落盘之后、磁盘状态可能已经变化的配置（比如 skill 目录后来被删了，
 * 配置里还留着一条指向它的分类。不能因为这一条脏，就让同一份配置里其余几十条分类全部失效）。
 *
 * 丢弃条件：不是字符串值 / 修剪后为空 / 超长 / 引用的 skill 路径当前不存在。
 */
export function sanitizeCategoryAssignment(raw: unknown, validSkillPaths: ReadonlySet<string>): CategoryAssignment {
  const out: CategoryAssignment = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [skillPath, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'string') continue
    const name = value.trim()
    if (!name || name.length > CATEGORY_NAME_MAX) continue
    if (!validSkillPaths.has(skillPath)) continue
    out[skillPath] = name
  }
  return out
}

/**
 * 按分类分组。未分类固定排最后一组——不管它是不是最大的一组，用户更想先看到
 * 「已经被整理过」的部分，未分类那堆本来就是待处理的，排前面反而抢眼。
 * 已命名分类之间按名称排序，保证同一份数据每次分组结果的组顺序都一样（不依赖
 * Map 的插入序，插入序取决于 skills 数组顺序，容易在不同调用间意外变化）。
 */
export function groupByCategory(
  skills: readonly SkillInfo[],
  assignment: CategoryAssignment,
  /** 用户自建的分类名。**空分类也要出现** —— 新建一个分类后它得先显示出来、
   *  能当拖拽的落点，用户才有地方把 skill 拖进去。不传就只按成员分组（老行为）。 */
  extraNames: readonly string[] = []
): SkillCategoryGroup[] {
  const buckets = new Map<string, string[]>()
  for (const n of extraNames) {
    const t = n.trim()
    if (t && t !== UNCATEGORIZED) buckets.set(t, [])
  }
  for (const sk of skills) {
    const cat = assignment[sk.path]?.trim() || UNCATEGORIZED
    const list = buckets.get(cat)
    if (list) list.push(sk.path)
    else buckets.set(cat, [sk.path])
  }
  const names = [...buckets.keys()].filter((n) => n !== UNCATEGORIZED).sort((a, b) => a.localeCompare(b, 'zh'))
  if (buckets.has(UNCATEGORIZED)) names.push(UNCATEGORIZED)
  return names.map((name) => ({ name, skillPaths: buckets.get(name)! }))
}

/** 用户自建的分类名清单（含还没有任何 skill 的空分类）。
 *  没有它的话，「新建分类」建完就消失了 —— groupByCategory 只认有成员的分类。 */
export function sanitizeCategoryNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string') continue
    const n = v.trim()
    if (!n || n.length > CATEGORY_NAME_MAX || n === UNCATEGORIZED) continue
    if (!out.includes(n)) out.push(n)
  }
  return out
}

export type RenameResult =
  | { ok: true; names: string[]; categories: CategoryAssignment; moved: number }
  | { ok: false; error: 'catNameEmpty' | 'catNameTooLong' | 'catReserved' | 'catExists' }

/** 给分类改名：名字原地换（保持顺序），成员一起搬过去。撞上已有的名字就拒绝——合并两个分类不该是改名的副作用 */
export function renameCategory(cfg: { names: readonly string[]; categories: CategoryAssignment }, from: unknown, to: unknown): RenameResult {
  const a = typeof from === 'string' ? from.trim() : ''
  const b = typeof to === 'string' ? to.trim() : ''
  if (!a || !b) return { ok: false, error: 'catNameEmpty' }
  if (b.length > CATEGORY_NAME_MAX) return { ok: false, error: 'catNameTooLong' }
  if (b === UNCATEGORIZED) return { ok: false, error: 'catReserved' }
  if (a === b) return { ok: true, names: [...cfg.names], categories: { ...cfg.categories }, moved: 0 }
  if (cfg.names.includes(b) || Object.values(cfg.categories).includes(b)) return { ok: false, error: 'catExists' }
  let moved = 0
  const categories = Object.fromEntries(Object.entries(cfg.categories).map(([p, c]) => {
    if (c !== a) return [p, c]
    moved++
    return [p, b]
  }))
  const names = cfg.names.includes(a) ? cfg.names.map((n) => (n === a ? b : n)) : [...cfg.names, b]
  return { ok: true, names, categories, moved }
}
