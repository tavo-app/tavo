// 场景分类法种子数据 + slug 解析。纯数据 + 纯函数，零 electron/React/IO 依赖
// （能被 `node --test` 直接跑，同 category.ts 的house style）。
//
// 这是"技能库 → 按场景浏览"发现层的最底层：种子数据（8 个能力域 / 29 个子域 /
// 20 个场景 / 6 个阶段分组）照抄自 docs/prototypes/2026-11-12-skill-scenario-browse-demo.html
// 里已经验证过一轮交互 demo 的 DOMAINS/SUBDOMAINS/DEFAULT_PACKS_RAW/PHASES——
// 信息架构已经定了，这里不重新设计，只改字段名对齐这个仓库的命名（demo 的
// sub.skills → skillSlugs；demo 的 p.subs → subdomainIds）。
//
// **文案不在这里，在词典里**：这个模块主进程和渲染层共用，拿不到 t()（t() / useT()
// 是渲染层的概念），所以 `label` / `title` / `name` / `desc` 存的是 `dict/scenarioPacks.*.ts`
// 的**词典键**（类型 `I18nKey`，写错键名 typecheck 当场失败），由渲染层 `t(...)` 取词。
// 加场景 / 加子域要同一个提交里同时改种子数据与那对词典文件。
// （历史：2026-11-12 第一版把中文字面量直接写在这里，英文界面上整块显示中文——
// 这个文件当时没进 `i18n/migrated.json`，`check-i18n` 扫不到它。现在进了。）
//
// slug ≠ 路径：种子数据里写的是技能目录名（如 'merge-officer'），不是某台机器上的
// 绝对路径——不同机器装的技能目录位置不同（~/.claude/skills/ vs 项目内 vs 插件缓存）。
// resolveSkillSlugs 把种子数据的 slug 映射到*这台机器*当前真实装着的 SkillInfo.path；
// 没装的 slug 不报错、进 missing——种子数据描述的是"理论上这个场景可能用到哪些技能"，
// 不是"这台机器必须装齐"。

import type { SkillInfo } from './types'
import type { I18nKey } from './i18n/index.ts'
import { skillDirName } from './skillExposure.ts'

export interface CapabilityDomain {
  key: string
  /** 词典键 `scenarioPacks.domain.<key>`，渲染层 `t(label)` 取词 */
  label: I18nKey
  icon: string
}

export interface CapabilitySubdomain {
  id: string
  domain: string
  /** 词典键 `scenarioPacks.subdomain.<id>` */
  title: I18nKey
  skillSlugs: string[]
}

export interface Scenario {
  id: string
  /** 所属阶段的词典键，与 `PHASES` 里那一组的 label 是同一个键 */
  phase: I18nKey
  icon: string
  /** 词典键 `scenarioPacks.scenario.<id>.name` */
  name: I18nKey
  /** 词典键 `scenarioPacks.scenario.<id>.desc` */
  desc: I18nKey
  subdomainIds: string[]
}

export interface ScenarioPack {
  id: string
  source: 'default' | 'custom'
  icon: string
  /** `source: 'default'` → 词典键；`source: 'custom'` → 用户自己输入的原文。
   *  渲染层对两者统一走 `t()`：`translate()` 查不到的键原样返回，所以用户原文照样显示。 */
  name: string
  /** 同 `name`：默认包是词典键，自定义包是用户原文 */
  desc: string
  skillPaths: string[]
}

export const DOMAINS: CapabilityDomain[] = [
  { key: 'process', label: 'scenarioPacks.domain.process', icon: 'dev' },
  { key: 'design', label: 'scenarioPacks.domain.design', icon: 'design' },
  { key: 'motion', label: 'scenarioPacks.domain.motion', icon: 'camera' },
  { key: 'content', label: 'scenarioPacks.domain.content', icon: 'media' },
  { key: 'generate', label: 'scenarioPacks.domain.generate', icon: 'sparkle' },
  { key: 'memory', label: 'scenarioPacks.domain.memory', icon: 'files' },
  { key: 'infra', label: 'scenarioPacks.domain.infra', icon: 'gear' },
  { key: 'meta', label: 'scenarioPacks.domain.meta', icon: 'cube' }
]

export const SUBDOMAINS: CapabilitySubdomain[] = [
  {
    id: 'process.investigate',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.investigate',
    skillSlugs: []
  },
  {
    id: 'process.plan',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.plan',
    skillSlugs: ['brainstorming', 'writing-plans']
  },
  {
    id: 'process.build',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.build',
    skillSlugs: ['systematic-debugging', 'test-driven-development', 'finishing-a-development-branch']
  },
  {
    id: 'process.release',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.release',
    skillSlugs: ['merge-officer', 'release', 'pre-release-review']
  },
  {
    id: 'process.assure',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.assure',
    skillSlugs: ['pre-release-review']
  },
  {
    id: 'process.review',
    domain: 'process',
    title: 'scenarioPacks.subdomain.process.review',
    skillSlugs: ['code-review', 'requesting-code-review']
  },
  { id: 'design.system', domain: 'design', title: 'scenarioPacks.subdomain.design.system', skillSlugs: ['design-audit'] },
  { id: 'design.prototype', domain: 'design', title: 'scenarioPacks.subdomain.design.prototype', skillSlugs: [] },
  {
    id: 'design.style',
    domain: 'design',
    title: 'scenarioPacks.subdomain.design.style',
    skillSlugs: ['visual-router', 'frontend-design', 'design-system-picker']
  },
  { id: 'design.graphic', domain: 'design', title: 'scenarioPacks.subdomain.design.graphic', skillSlugs: ['dataviz'] },
  { id: 'motion.animate', domain: 'motion', title: 'scenarioPacks.subdomain.motion.animate', skillSlugs: [] },
  { id: 'motion.engine', domain: 'motion', title: 'scenarioPacks.subdomain.motion.engine', skillSlugs: ['hyperframes'] },
  {
    id: 'motion.produce',
    domain: 'motion',
    title: 'scenarioPacks.subdomain.motion.produce',
    skillSlugs: ['media-pipeline', 'short-video-production']
  },
  { id: 'content.academic', domain: 'content', title: 'scenarioPacks.subdomain.content.academic', skillSlugs: [] },
  { id: 'content.trend', domain: 'content', title: 'scenarioPacks.subdomain.content.trend', skillSlugs: [] },
  { id: 'content.insight', domain: 'content', title: 'scenarioPacks.subdomain.content.insight', skillSlugs: [] },
  { id: 'content.topic', domain: 'content', title: 'scenarioPacks.subdomain.content.topic', skillSlugs: ['media-pipeline'] },
  {
    id: 'content.script',
    domain: 'content',
    title: 'scenarioPacks.subdomain.content.script',
    skillSlugs: ['script-writing', 'short-video-production']
  },
  {
    id: 'content.copy',
    domain: 'content',
    title: 'scenarioPacks.subdomain.content.copy',
    skillSlugs: ['copywriting-skills']
  },
  {
    id: 'content.headline',
    domain: 'content',
    title: 'scenarioPacks.subdomain.content.headline',
    skillSlugs: ['title-writing']
  },
  {
    id: 'generate.image',
    domain: 'generate',
    title: 'scenarioPacks.subdomain.generate.image',
    skillSlugs: ['bizone-canvas', 'lovart-api']
  },
  {
    id: 'memory.archive',
    domain: 'memory',
    title: 'scenarioPacks.subdomain.memory.archive',
    skillSlugs: ['save-context']
  },
  {
    id: 'memory.search',
    domain: 'memory',
    title: 'scenarioPacks.subdomain.memory.search',
    skillSlugs: ['resume-status', 'self-mirror']
  },
  { id: 'infra.verify', domain: 'infra', title: 'scenarioPacks.subdomain.infra.verify', skillSlugs: ['open-app-verify'] },
  { id: 'infra.workspace', domain: 'infra', title: 'scenarioPacks.subdomain.infra.workspace', skillSlugs: [] },
  { id: 'infra.explore', domain: 'infra', title: 'scenarioPacks.subdomain.infra.explore', skillSlugs: ['smart-explore'] },
  { id: 'meta.create', domain: 'meta', title: 'scenarioPacks.subdomain.meta.create', skillSlugs: ['skill-creator'] },
  { id: 'meta.install', domain: 'meta', title: 'scenarioPacks.subdomain.meta.install', skillSlugs: [] },
  { id: 'meta.use', domain: 'meta', title: 'scenarioPacks.subdomain.meta.use', skillSlugs: ['using-superpowers'] }
]

export const SCENARIOS: Scenario[] = [
  {
    id: 'deep-research',
    phase: 'scenarioPacks.phase.0',
    icon: 'search',
    name: 'scenarioPacks.scenario.deep-research.name',
    desc: 'scenarioPacks.scenario.deep-research.desc',
    subdomainIds: ['process.investigate', 'content.academic', 'content.trend', 'content.insight']
  },
  {
    id: 'track-trends',
    phase: 'scenarioPacks.phase.0',
    icon: 'gauge',
    name: 'scenarioPacks.scenario.track-trends.name',
    desc: 'scenarioPacks.scenario.track-trends.desc',
    subdomainIds: ['content.academic', 'content.trend']
  },
  {
    id: 'competitive-analysis',
    phase: 'scenarioPacks.phase.0',
    icon: 'globe',
    name: 'scenarioPacks.scenario.competitive-analysis.name',
    desc: 'scenarioPacks.scenario.competitive-analysis.desc',
    subdomainIds: ['process.investigate', 'content.trend']
  },
  {
    id: 'user-pain',
    phase: 'scenarioPacks.phase.0',
    icon: 'message',
    name: 'scenarioPacks.scenario.user-pain.name',
    desc: 'scenarioPacks.scenario.user-pain.desc',
    subdomainIds: ['content.trend', 'content.insight']
  },
  {
    id: 'product-ui',
    phase: 'scenarioPacks.phase.1',
    icon: 'design',
    name: 'scenarioPacks.scenario.product-ui.name',
    desc: 'scenarioPacks.scenario.product-ui.desc',
    subdomainIds: ['design.system', 'design.prototype']
  },
  {
    id: 'visual-style',
    phase: 'scenarioPacks.phase.1',
    icon: 'palette',
    name: 'scenarioPacks.scenario.visual-style.name',
    desc: 'scenarioPacks.scenario.visual-style.desc',
    subdomainIds: ['design.style']
  },
  {
    id: 'graphic-assets',
    phase: 'scenarioPacks.phase.1',
    icon: 'pen',
    name: 'scenarioPacks.scenario.graphic-assets.name',
    desc: 'scenarioPacks.scenario.graphic-assets.desc',
    subdomainIds: ['design.graphic']
  },
  {
    id: 'new-feature',
    phase: 'scenarioPacks.phase.2',
    icon: 'plan',
    name: 'scenarioPacks.scenario.new-feature.name',
    desc: 'scenarioPacks.scenario.new-feature.desc',
    subdomainIds: ['process.plan', 'process.build']
  },
  {
    id: 'ui-animation',
    phase: 'scenarioPacks.phase.2',
    icon: 'sparkle',
    name: 'scenarioPacks.scenario.ui-animation.name',
    desc: 'scenarioPacks.scenario.ui-animation.desc',
    subdomainIds: ['motion.animate']
  },
  {
    id: 'demo-video',
    phase: 'scenarioPacks.phase.2',
    icon: 'camera',
    name: 'scenarioPacks.scenario.demo-video.name',
    desc: 'scenarioPacks.scenario.demo-video.desc',
    subdomainIds: ['motion.engine', 'motion.produce']
  },
  {
    id: 'verify-app',
    phase: 'scenarioPacks.phase.3',
    icon: 'check',
    name: 'scenarioPacks.scenario.verify-app.name',
    desc: 'scenarioPacks.scenario.verify-app.desc',
    subdomainIds: ['infra.verify', 'process.build']
  },
  {
    id: 'release',
    phase: 'scenarioPacks.phase.3',
    icon: 'gitbranch',
    name: 'scenarioPacks.scenario.release.name',
    desc: 'scenarioPacks.scenario.release.desc',
    subdomainIds: ['process.release', 'process.assure']
  },
  {
    id: 'code-review',
    phase: 'scenarioPacks.phase.3',
    icon: 'dev',
    name: 'scenarioPacks.scenario.code-review.name',
    desc: 'scenarioPacks.scenario.code-review.desc',
    subdomainIds: ['process.review']
  },
  {
    id: 'content-topic',
    phase: 'scenarioPacks.phase.4',
    icon: 'board',
    name: 'scenarioPacks.scenario.content-topic.name',
    desc: 'scenarioPacks.scenario.content-topic.desc',
    subdomainIds: ['content.topic', 'content.trend', 'process.investigate']
  },
  {
    id: 'write-post',
    phase: 'scenarioPacks.phase.4',
    icon: 'pencil',
    name: 'scenarioPacks.scenario.write-post.name',
    desc: 'scenarioPacks.scenario.write-post.desc',
    subdomainIds: ['content.script', 'content.copy', 'content.headline']
  },
  {
    id: 'cover-banner',
    phase: 'scenarioPacks.phase.4',
    icon: 'image',
    name: 'scenarioPacks.scenario.cover-banner.name',
    desc: 'scenarioPacks.scenario.cover-banner.desc',
    subdomainIds: ['design.graphic', 'generate.image']
  },
  {
    id: 'save-learning',
    phase: 'scenarioPacks.phase.5',
    icon: 'files',
    name: 'scenarioPacks.scenario.save-learning.name',
    desc: 'scenarioPacks.scenario.save-learning.desc',
    subdomainIds: ['memory.archive', 'meta.create']
  },
  {
    id: 'resume-work',
    phase: 'scenarioPacks.phase.5',
    icon: 'clock',
    name: 'scenarioPacks.scenario.resume-work.name',
    desc: 'scenarioPacks.scenario.resume-work.desc',
    subdomainIds: ['memory.search']
  },
  {
    id: 'install-skill',
    phase: 'scenarioPacks.phase.5',
    icon: 'cube',
    name: 'scenarioPacks.scenario.install-skill.name',
    desc: 'scenarioPacks.scenario.install-skill.desc',
    subdomainIds: ['meta.install', 'meta.use']
  },
  {
    id: 'workspace',
    phase: 'scenarioPacks.phase.5',
    icon: 'folderOpen',
    name: 'scenarioPacks.scenario.workspace.name',
    desc: 'scenarioPacks.scenario.workspace.desc',
    subdomainIds: ['infra.workspace', 'infra.explore']
  }
]

export const PHASES: Array<[label: I18nKey, scenarioIds: string[]]> = [
  ['scenarioPacks.phase.0', ['deep-research', 'track-trends', 'competitive-analysis', 'user-pain']],
  ['scenarioPacks.phase.1', ['product-ui', 'visual-style', 'graphic-assets']],
  ['scenarioPacks.phase.2', ['new-feature', 'ui-animation', 'demo-video']],
  ['scenarioPacks.phase.3', ['verify-app', 'release', 'code-review']],
  ['scenarioPacks.phase.4', ['content-topic', 'write-post', 'cover-banner']],
  ['scenarioPacks.phase.5', ['save-learning', 'resume-work', 'install-skill', 'workspace']]
]

/** 一个技能在分类法里的位置：所属能力域 + 第一个引用它的子域 */
export interface SkillTaxonomy {
  domain: CapabilityDomain
  subdomain: CapabilitySubdomain
}

/**
 * slug（技能目录名）→ 它在分类法里的位置。模块加载时建一次，渲染层直接查表
 * （新建场景包时每条技能都要显示所属能力域，现算是 29 × 技能数 次 includes）。
 *
 * 一个 slug 被多个子域引用时取**第一个**——种子数据里 `pre-release-review` 就同时挂在
 * `process.release` 和 `process.assure` 下。界面上只需要一个标签，取谁都不算错，
 * 固定取第一个至少保证稳定。本机装的技能不一定被任何子域引用过，查不到就不显示标签。
 */
export const TAXONOMY_BY_SLUG: ReadonlyMap<string, SkillTaxonomy> = (() => {
  const domainByKey = new Map(DOMAINS.map((d) => [d.key, d]))
  const out = new Map<string, SkillTaxonomy>()
  for (const subdomain of SUBDOMAINS) {
    const domain = domainByKey.get(subdomain.domain)
    if (!domain) continue
    for (const slug of subdomain.skillSlugs) {
      if (!out.has(slug)) out.set(slug, { domain, subdomain })
    }
  }
  return out
})()

/**
 * 把种子数据里出现过的每个 slug（技能目录名）映射到*这台机器*当前真实装着的
 * `SkillInfo.path`。匹配规则：`skillDirName(path) === slug`，大小写敏感、
 * 与目录名严格一致——不做模糊匹配，宁可漏判进 missing，也不要把名字相近的
 * 两个技能认错。
 *
 * **目录名一律用 `skillExposure.ts` 的 `skillDirName()` 取，不要 `split('/').pop()`**：
 * Windows 上 `SkillInfo.path` 是反斜杠（`C:\Users\…\merge-officer`），按 `/` 切永远
 * 切不出目录名，结果是全部 slug 落进 missing、20 个场景包的 skillPaths 全空
 * （症状不报错，只是「按场景浏览」整个空掉）。`skillDirName` 两种分隔符都认、
 * 还顺手修掉尾部分隔符。
 *
 * 没匹配上的 slug 不抛错，进 `missing`：种子数据描述的是"这个场景理论上可能
 * 用到哪些技能"，不是"这台机器必须装齐"——大多数用户不会装满全部 skill。
 */
export function resolveSkillSlugs(skills: SkillInfo[]): { bySlug: Map<string, string>; missing: Set<string> } {
  const allSlugs = new Set<string>()
  for (const subdomain of SUBDOMAINS) {
    for (const slug of subdomain.skillSlugs) allSlugs.add(slug)
  }

  const pathByDirName = new Map<string, string>()
  for (const s of skills) {
    const dirName = skillDirName(s.path)
    if (dirName) pathByDirName.set(dirName, s.path)
  }

  const bySlug = new Map<string, string>()
  const missing = new Set<string>()
  for (const slug of allSlugs) {
    const path = pathByDirName.get(slug)
    if (path) bySlug.set(slug, path)
    else missing.add(slug)
  }
  return { bySlug, missing }
}

const SUBDOMAIN_BY_ID = new Map(SUBDOMAINS.map((s) => [s.id, s]))

/**
 * 把每个 `Scenario` 展开成一个默认场景包：收集它 `subdomainIds` 指向的全部
 * `skillSlugs`（去重），再用 `resolveSkillSlugs` 的结果转成这台机器上真实的
 * `SkillInfo.path`。
 *
 * `missing` 的 slug 直接跳过、不放进 `skillPaths`——**场景包本身仍然生成**，
 * 哪怕因此 `skillPaths` 是空数组：一个场景"理论上需要的技能本机一个都没装"
 * 不等于"这个场景不该出现在浏览器里"，用户正需要从这里发现自己缺了什么。
 *
 * 返回的 `name` / `desc` 是**词典键**（照抄 `Scenario` 的同名字段），渲染层 `t()` 取词。
 */
export function scenarioDefaultPacks(skills: SkillInfo[]): ScenarioPack[] {
  const { bySlug } = resolveSkillSlugs(skills)
  return SCENARIOS.map((scenario) => {
    const slugs = new Set<string>()
    for (const subdomainId of scenario.subdomainIds) {
      const subdomain = SUBDOMAIN_BY_ID.get(subdomainId)
      if (!subdomain) continue
      for (const slug of subdomain.skillSlugs) slugs.add(slug)
    }
    const skillPaths: string[] = []
    for (const slug of slugs) {
      const path = bySlug.get(slug)
      if (path) skillPaths.push(path)
    }
    return {
      id: scenario.id,
      source: 'default',
      icon: scenario.icon,
      name: scenario.name,
      desc: scenario.desc,
      skillPaths
    }
  })
}
