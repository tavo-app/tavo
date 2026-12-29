// skill → 能力子域的归类（2026-12-21，技能库「地图」页）。纯函数，本机算、不联网、不调 AI。
//
// 为什么要有：scenarioTaxonomy 的种子数据只写了二十来个 skill 的目录名，用户自己装的绝大多数不在里面，
// 旧地图上根本看不到（实测 58 个里只显示 16 个）。现在每个 skill 都有位置，来源按优先级：
//   用户改过的（skills.json 的 domains） > 种子数据点名的 > 按名字和描述猜 > 兜底 meta.use
// 猜错了用户在地图上右键改，所以宁可给个大概位置，也不能让它消失。
// **只管地图上画在哪**：不影响场景包（会话会按场景包限定 skill 范围，那条路仍只认种子数据）。
import { SUBDOMAINS, TAXONOMY_BY_SLUG } from './scenarioTaxonomy.ts'
import { skillDirName } from './skillExposure.ts'
import { splitScope } from './skillConflict.ts'

export const FALLBACK_SUBDOMAIN = 'meta.use'
const KNOWN = new Set(SUBDOMAINS.map((s) => s.id))
export const isSubdomainId = (v: unknown): v is string => typeof v === 'string' && KNOWN.has(v)

/** [子域, 说法, 权重]。权重高 = 出现这个词就几乎能定位；名字里命中再加倍 */
const CLUES: [id: string, words: string, weight: number][] = [
  ['process.investigate', '调研|取证|investigate|research question|fact[- ]?check|deep research', 3],
  ['process.plan', '规划|方案|计划|brainstorm|planning|implementation plan|spec|roadmap|agent 团队|multi-agent|subagents?|agent team|team', 2],
  ['process.build', '开发|调试|测试驱动|debug|debugging|tdd|refactor|implement|sdk|脚手架|scaffold|插件工坊|plugin\\.json|开发插件|做个插件', 2],
  ['process.release', '发版|发布版本|合并|分支|上架|merge|rebase|release|deploy|changelog|version bump', 3],
  ['process.assure', '质量|分发前|qa|quality gate', 2],
  ['process.review', '代码评审|评审代码|code review|pull request|review the (current )?diff', 4],
  ['design.system', '设计系统|设计令牌|design system|design tokens?|component specs?|shadcn|tailwind|component library', 3],
  ['design.prototype', '原型|幻灯片|演示稿|prototype|wireframe|slides?|deck|presentations?|pptx|figma', 3],
  ['design.style', '风格|配色|气质|美学|调性|aesthetic|visual style|palettes?|art direction|brand (identity|voice)|品牌|brand', 2],
  ['design.graphic', '图标|插画|封面|海报|字体设计|字效|艺术字|图表|banners?|logos?|icons?|posters?|charts?|data visuali[sz]ation|typography|illustrations?', 2.5],
  ['motion.animate', '界面动效|交互效果|背景特效|动效|微交互|cursor|micro-?interactions?|ui animation|hover', 2.5],
  ['motion.engine', 'ffmpeg|remotion|moviepy|hyperframes|渲染引擎|renderer|render contract|composition|video toolkit|cli', 2],
  ['motion.produce', '视频|剪辑|字幕|口播|成片|短片|剪映|vlog|videos?|footage|captions?|subtitles?|shorts|talking[- ]head|b-?roll|launch film|promo', 1.6],
  ['content.academic', '论文|学术|文献|academic|papers?|arxiv|citations?|literature', 4],
  ['content.trend', '趋势|热点|竞品|trends?|trending|competitors?|last \\d+ days', 3],
  ['content.insight', '洞察|用户反馈|insights?|feedback|interviews? analysis', 2.5],
  ['content.topic', '选题|灵感库|内容规划|content (plan|strategy|calendar)|topic ideas', 4],
  ['content.script', '脚本|分镜|写稿|scripts?|storyline|screenplay|narrative', 2.5],
  ['content.copy', '文案|公众号|小红书|copywriting|copy|newsletter|blog post', 2],
  ['content.headline', '标题|headlines?|titles?', 2.2],
  ['generate.image', '生图|生成图片|文生图|text-to-image|image generation|generate (images?|pictures?)|midjourney|lovart|libtv|dall', 3.5],
  ['memory.archive', '存档|记住|沉淀|persist|save context|remember this|archive', 3.5],
  ['memory.search', '检索历史|进度|画像|提问历史|history|resume|previous sessions?|recall', 3],
  ['infra.verify', '真机验证|亲眼验证|打开应用|verify|screenshot|end-to-end|e2e|playwright', 2.5],
  ['infra.workspace', '工作台|画布|密钥|凭证|api keys?|credentials?|workspace|terminal|environment setup|keychain', 2.5],
  ['infra.explore', '代码库|探索代码|codebase|code search|ast|explore (the )?code', 3],
  ['meta.create', '新建 ?skill|创建技能|create (new )?skills?|skill creator|writing skills', 4],
  ['meta.install', '安装 ?skill|install skills?|skill marketplace|find skills?', 4],
  ['meta.use', '意图|路由|intent|routing|which skill|using skills', 3]
]
const COMPILED = CLUES.map(([id, words, weight]) => ({
  id,
  weight,
  re: new RegExp(words.split('|').map((w) => (/[一-鿿]/.test(w) ? w : `(?<![a-z0-9])${w}(?![a-z0-9])`)).join('|'), 'gi')
}))

/** 按名字和描述猜它属于哪个子域；没有线索返回 null */
export function guessSubdomain(name: string, description: string): string | null {
  const title = name.replace(/[-_:]/g, ' ')
  // 说自己「不适用」的那几句是别人的地盘，不能拿来定位
  const body = splitScope(description).mine
  let best: { id: string; v: number } | null = null
  for (const c of COMPILED) {
    const inName = title.match(c.re)?.length ?? 0
    const inBody = new Set((body.match(c.re) ?? []).map((s) => s.toLowerCase())).size
    // 正文里越靠前越重要：第一句通常就是「它是干什么的」
    const lead = body.slice(0, 90).match(c.re) ? 1 : 0
    const v = c.weight * (inName * 2.5 + Math.log2(1 + inBody) + lead)
    if (v > 0 && (!best || v > best.v)) best = { id: c.id, v }
  }
  return best && best.v >= 2 ? best.id : null
}

/** 一个 skill 出现在哪些子域。种子数据里同一个 skill 可以挂在几个子域下，全部保留；猜的只给一个 */
export function placeSkill(skill: { path: string; name: string; description: string }, overrides: Readonly<Record<string, string>> = {}): string[] {
  const own = overrides[skill.path]
  if (isSubdomainId(own)) return [own]
  const slug = skillDirName(skill.path)
  if (TAXONOMY_BY_SLUG.has(slug)) return SUBDOMAINS.filter((s) => s.skillSlugs.includes(slug)).map((s) => s.id)
  return [guessSubdomain(skill.name, skill.description) ?? FALLBACK_SUBDOMAIN]
}
