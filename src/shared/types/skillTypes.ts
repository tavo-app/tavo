// ── Skill 管理面板 ────────────────────────────────────────────────
// 完整背景见 docs/superpowers/specs/2026-08-14-skill管理面板-design.md。
// 第一半（读与显示）：列目录、解析 SKILL.md、按分类分组。
// 第二半（写与联动）：复制/粘贴 skill、临时禁用、文件树拖到画布编辑、手动分类——第二半只往下面追加字段/类型，没改第一半已有的形状。
/** 一个 skill：对应 `<dir>/<name>/SKILL.md` 所在的子目录。
 *  `path` 是这个 skill 的唯一 id——分类（第二半）引用 skill 就靠它，
 *  不用另起一个 id 字段：目录路径本身已经是稳定、唯一的。 */
export interface SkillInfo {
  path: string
  name: string
  description: string
  /** SKILL.md 存在但 frontmatter 解析不出 name 时的降级标记——
   *  这时 name 回落成目录名、description 可能是空串，面板要能分辨「读到了」和「猜的」 */
  fallback?: boolean
}

/** 一个分类（扁平一层，不嵌套）：一个可折叠的头 + 属于它的 skill 列表。
 *  没有分类数据时，所有 skill 落进 name === '未分类' 的这一组。 */
export interface SkillCategoryGroup {
  name: string
  skillPaths: string[]
}

/** 列出某个目录下所有 skill 的结果。ok:false 时 skills/categories 恒为空数组，
 *  error 给出人能看懂的原因（目录不存在/无权限/不是文件夹）——
 *  面板据此渲染空态，不能让一个读不出来的目录把整个面板打崩。 */
export interface SkillListResult {
  dirPath: string
  ok: boolean
  error?: string
  /** 目录根本不存在（ENOENT）。内置目录常常没有（没装 Codex、目录被搬走），调用方应当当作「0 个技能」，不是错误 */
  missing?: boolean
  skills: SkillInfo[]
  categories: SkillCategoryGroup[]
  /** 这个目录里被临时禁用的 skill（绝对路径）。**禁用只写这份清单，不动硬盘上的文件**
   *  （design 文档 §六 第 1 条）——所以它跟 skills 是两份独立数据：被禁用的 skill 照样
   *  出现在 skills 里（面板置灰显示，隐藏了就没法恢复），这里只是标出哪些被划掉了。 */
  disabled: string[]
}

/** CLI 按钮里可选的一个 skill 目录。内置几个默认（这台机器实测过的真实分布），
 *  用户可以再加自定义目录——「用户把 skill 搬出默认路径做渐进式披露」是刻意的
 *  组织方式，不是异常状态，面板必须照顾到。 */
export interface SkillDirEntry {
  id: string
  label: string
  path: string
  builtin: boolean
}

/** 添加自定义目录的结果。失败时（路径不存在/不是文件夹/已经在列表里）dirs 给回
 *  当前列表不变，面板可以直接拿它刷新，不用再单独查一次 listDirs。 */
export interface SkillDirAddResult {
  ok: boolean
  error?: string
  dirs: SkillDirEntry[]
}

/** 复制一个 skill 到另一个 skill 目录的结果。
 *  `duplicate` 单独标出来是因为**重名要拒绝并明确告诉用户**（design 文档 §六 第 4 条）：
 *  面板要能把这一种失败讲成「那边已经有一个同名的了」，而不是笼统的「复制失败」。 */
export interface SkillCopyResult {
  ok: boolean
  error?: string
  duplicate?: boolean
  /** 成功时给出落点绝对路径，面板据此提示「复制到哪儿了」 */
  dest?: string
}

/** skill「自动发现」开关的状态（`<userData>/skills.json` 的两个字段）。
 *  关掉的 skill 模型看不到 name/description，只能在输入框 `/` 菜单里点名使用。
 *  只作用于 Eas-Term 起的 AI 对话会话，见 main/skillLibrary/exposure.ts。 */
export interface SkillExposureState {
  /** 全局：缺省 true = 全部暴露（现状） */
  exposeByDefault: boolean
  /** skill 目录绝对路径 → 单独设置；没有条目 = 跟随全局 */
  exposure: Record<string, 'on' | 'off'>
}

/** 禁用/恢复一个 skill 的结果。disabled 是**改完之后**的整份清单，
 *  面板直接拿它刷新，不用再查一次。 */
export interface SkillDisableResult {
  ok: boolean
  error?: string
  disabled: string[]
}

/** 全景：所有已登记目录 + 项目 skill 目录里的全部 skill。用量、场景、冲突都要看全量。 */
export interface SkillLibrarySnapshot {
  dirs: { id: string; label: string; path: string; builtin: boolean; ok: boolean; error?: string; /** 目录根本不存在：按「0 个 skill」画，不是错误 */ missing?: boolean }[]
  /** 用户建的分类（含空的），按建的先后 */
  categoryNames: string[]
  skills: {
    /** 绝对路径 = 唯一 id，分类/禁用清单引用 skill 都用它 */
    path: string
    name: string
    description: string
    /** 它所在的那个 skill 目录（绝对路径） */
    dir: string
    /** 当前分类；没分过类时是 null（不是「未分类」那个显示用的名字） */
    category: string | null
    disabled: boolean
  }[]
}

/** 没有被归类的 skill 落在这个桶里。**它不是用户建的分类**：删不得、也不能拿它
 *  当自建分类的名字。主进程和渲染层都要判断它（一个用来分组、一个用来决定
 *  「拖到这里 = 清掉分类」），所以放在 shared，不许两边各写一份字面量。 */
export const UNCATEGORIZED = '未分类'

/** 改分类（新建 / 改名 / 删除 / 放入）的结果 */
export interface SkillCategorizeResult {
  ok: boolean
  error?: string
  /** 成功时：受影响的 skill 条数 */
  applied?: number
}

export type { SkillUse, SkillWhoData, UsageData, UsageEntry, UsageTable } from '../skillUsage'
