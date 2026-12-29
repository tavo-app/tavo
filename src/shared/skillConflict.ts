// skill 描述冲突的本地估算（2026-12-21，技能库「冲突」页）。纯函数、零依赖，渲染层与单测共用。
//
// 做什么：AI 靠 name + description 决定用哪个 skill；两个 skill 的描述说着同一件事，AI 就容易选错。
// 这里把描述拆成「用途词」和「触发说法」（引号里的话），算两两重合，估出冲突程度；再给一句话估算会命中谁。
// **这是估算，不是 AI 真选**：用以前的真实对话试过，第一名猜中约四成、前三名含正确答案约六成。界面必须把这句话写出来。
//
// 三条容易改坏的规则（各有测试钉着）：
//   · 「不适用 / Not for」后面写的是别的 skill 的地盘，不能算成自己的用途（splitScope）
//   · 同一套插件里的牌子名人人都有，不算撞（pair 的 kin）
//   · 描述里点名让给对方的用途要从重合里去掉——「让 AI 改」写进去的正是这种句子，去不掉的话改完仍然报冲突

/** 用途词表：键 → 中英说法。只收「能区分用途」的词，像「工具」「帮助」这种谁都有的词放进来会满屏冲突 */
const LEXICON = {
  video: '视频|video|videos|影片|成片|mp4|footage',
  edit: '剪辑|精剪|粗剪|剪视频|editing|edit|cut|trim|recut|jump',
  caption: '字幕|subtitle|subtitles|caption|captions',
  talking: '口播|talking-head|talking head|访谈|采访|interview|podcast|播客',
  short: '短视频|竖屏|shorts|short-form|shortform|vertical',
  motion: '动效|动画|animation|animations|animate|motion|kinetic|transition|transitions|过渡',
  design: '设计|design|visual|视觉',
  designsys: '设计系统|design system|design systems|design token|design tokens|tokens',
  ui: '界面|ui|页面|网页|前端|frontend|interface|interfaces|website|web|落地页|landing',
  style: '风格|配色|色板|style|styles|palette|palettes|字体|typography',
  banner: 'banner|banners|封面|海报|poster|横幅',
  image: '图片|生图|配图|插图|image|images|画面',
  slides: '幻灯片|演示|slides|slide|deck|presentation|presentations',
  xhs: '小红书|xiaohongshu|red-tuned|抖音|公众号',
  script: '脚本|写脚本|script|scripts|storyline|narrative|narratives',
  title: '标题|title|titles|headline|headlines',
  copy: '文案|copywriting|copy|brand voice',
  plugin: '插件|plugin|plugins',
  plan: '计划|plan|plans|planning',
  debug: 'bug|debugging|排查|报错|test failure',
  merge: '合并|merge|rebase|cherry-pick|合进主线',
  review: '审查|评审|review|audit|审计',
  skill: '写 skill|做 skill|创建技能|新建 skill|create new skills|creating new skills|editing existing skills|skill performance|skill-creator|writing skills|skill creator',
  team: '多 agent|multi-agent|subagent|subagents|parallel|team|swarm',
  figma: 'figma|figjam',
  stripe: 'stripe',
  payment: '支付|付款|payments|payment|billing',
  memory: '记住|存档|memory|persist',
  progress: '进度|咋样了|做到哪',
  music: '配乐|音乐|music|voiceover|配音|audio',
  launch: 'launch|promo|宣传片|发布片',
  transcribe: 'transcript|transcribe|transcription|转写',
  chart: '图表|chart|charts|data-viz',
  brand: '品牌|brand|logo',
  release: '发版|release|上架',
  topic: '选题|内容规划|topic',
  verify: '验证|verify|verification|打开看看|打开app',
  commit: 'commit|pull request|pr'
} as const

export type SkillTerm = keyof typeof LEXICON
export const SKILL_TERMS = Object.keys(LEXICON) as SkillTerm[]
export type ConflictLevel = 'high' | 'mid' | 'low'

export interface ConflictSkill {
  /** 唯一 id（面板里用 skill 目录路径） */
  id: string
  name: string
  description: string
}
export interface SkillPair {
  a: string
  b: string
  /** 0–1，越大越容易选错 */
  score: number
  level: ConflictLevel
  /** 两边都提到的用途，重合多的在前 */
  shared: SkillTerm[]
  /** 两边都写了的原话 */
  said: string[]
  /** 描述几乎一样：多半只需要留一个 */
  twin: boolean
}
type Weights = Partial<Record<SkillTerm, number>>
interface Entry extends ConflictSkill {
  family: string
  f: Weights
  w: Weights
  norm: number
  gives: { text: string; terms: SkillTerm[] }[]
  quotes: string[]
}
export interface ConflictModel {
  entries: Entry[]
  idf: (term: SkillTerm) => number
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PATTERNS = SKILL_TERMS.map((term) => {
  const words = LEXICON[term].split('|').sort((a, b) => b.length - a.length)
  const src = words.map((w) => (/^[\x00-\x7f]+$/.test(w) ? `(?<![a-z0-9-])${escapeRe(w)}(?![a-z0-9])` : escapeRe(w))).join('|')
  return [term, new RegExp(src, 'gi')] as const
})

const SENTENCE = /(?<=[。；;!！]|\.\s)/
const NOT_MINE = /^\s*(\**\s*)?(不适用|不用本|不要用|只是.*不用|not for|skip|do not|don't use|never|【?本机限制)/i

/** 描述拆成两半：说自己管什么的 / 说自己不管什么的 */
export function splitScope(description: string): { mine: string; notMine: string[] } {
  const mine: string[] = []
  const notMine: string[] = []
  for (const s of description.split(SENTENCE)) {
    if (NOT_MINE.test(s) || /不用本 ?skill/.test(s)) notMine.push(s)
    else mine.push(s)
  }
  return { mine: mine.join(''), notMine: notMine.filter((s) => s.trim()) }
}

function termsIn(text: string): Weights {
  const out: Weights = {}
  for (const [term, re] of PATTERNS) {
    const n = text.match(re)?.length ?? 0
    if (n) out[term] = 1 + Math.log(n)
  }
  return out
}
const keysOf = (w: Weights): SkillTerm[] => Object.keys(w) as SkillTerm[]
const quotesIn = (text: string): string[] => [
  ...new Set([...text.matchAll(/[「“"']([^「」“”"']{2,24})[」”"']/g)].map((m) => m[1].trim().toLowerCase()).filter((q) => !/^[\d\W]+$/.test(q) || /[一-鿿]/.test(q)))
]
const names = (text: string, name: string): boolean => new RegExp(`(?<![\\w:-])${escapeRe(name)}(?![\\w:-])`).test(text)

export function buildConflictModel(skills: readonly ConflictSkill[]): ConflictModel {
  const entries: Entry[] = skills.map((s) => {
    const { mine, notMine } = splitScope(s.description)
    const nameText = s.name.replace(/[-_:]/g, ' ')
    const f = termsIn(`${nameText} ${mine}`)
    for (const k of keysOf(termsIn(nameText))) f[k] = (f[k] ?? 0) + 1
    return {
      ...s,
      family: s.name.includes(':') ? s.name.split(':')[0] : '',
      f,
      w: {},
      norm: 1,
      gives: notMine.map((text) => ({ text, terms: keysOf(termsIn(text)) })),
      quotes: quotesIn(mine)
    }
  })
  const df: Weights = {}
  for (const e of entries) for (const k of keysOf(e.f)) df[k] = (df[k] ?? 0) + 1
  const idf = (k: SkillTerm): number => Math.log(1 + entries.length / (df[k] || 1))
  for (const e of entries) {
    let sum = 0
    for (const k of keysOf(e.f)) {
      const v = e.f[k]! * idf(k)
      e.w[k] = v
      sum += v * v
    }
    e.norm = Math.sqrt(sum) || 1
  }
  return { entries, idf }
}

export const conflictLevel = (score: number): ConflictLevel => (score >= 0.68 ? 'high' : score >= 0.52 ? 'mid' : 'low')

const sameSaying = (a: string, b: string): boolean => {
  const short = Math.min(a.length, b.length)
  return a === b || (short >= 2 && (a.includes(b) || b.includes(a)) && short / Math.max(a.length, b.length) >= 0.5)
}
const covered = (e: Entry, shared: readonly SkillTerm[]): number => shared.reduce((v, k) => v + (e.w[k] ?? 0) ** 2, 0) / e.norm ** 2

function pair(a: Entry, b: Entry): SkillPair {
  const kin = !!a.family && a.family === b.family
  const gave = new Set<SkillTerm>()
  for (const [x, y] of [[a, b], [b, a]] as const) for (const g of x.gives) if (names(g.text, y.name)) g.terms.forEach((k) => gave.add(k))
  const shared = keysOf(a.w)
    .filter((k) => b.w[k] && !(kin && k === a.family) && !gave.has(k))
    .map((k) => ({ k, v: (a.w[k]! * b.w[k]!) / (a.norm * b.norm) }))
    .sort((x, y) => y.v - x.v)
  const cos = shared.reduce((s, x) => s + x.v, 0)
  const said: string[] = []
  for (const x of a.quotes) {
    const y = b.quotes.find((q) => sameSaying(x, q))
    if (y !== undefined && !keysOf(termsIn(x)).some((k) => gave.has(k))) said.push(x.length <= y.length ? x : y)
  }
  // 只撞一个词不算重：撞的用途少于三个时打折
  const breadth = Math.min(1, shared.length / 3)
  const score = (kin ? 0.8 : 1) * Math.min(1, cos * (0.55 + 0.45 * breadth) + Math.min(0.3, said.length * 0.12))
  const terms = shared.map((x) => x.k)
  return {
    a: a.id,
    b: b.id,
    score,
    level: conflictLevel(score),
    shared: terms,
    said: [...new Set(said)],
    twin: score >= 0.85 && terms.length >= 3 && covered(a, terms) >= 0.9 && covered(b, terms) >= 0.9
  }
}

/** 全部值得提醒的冲突，重的在前。`off` = AI 自己不会选的（要点名才用的），它们不参与。
 *  同名的不成对：那是同一个 skill 的两份（全局 + 项目），由 CLI 自己决定用哪份，改描述解决不了 */
export function findConflicts(model: ConflictModel, off: ReadonlySet<string> = new Set()): SkillPair[] {
  const list = model.entries.filter((e) => !off.has(e.id))
  const out: SkillPair[] = []
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (list[i].name === list[j].name) continue
      const p = pair(list[i], list[j])
      if (p.score >= 0.38 && (p.shared.length > 1 || p.said.length)) out.push(p)
    }
  }
  return out.sort((x, y) => y.score - x.score)
}

/** 这一对的稳定键：和先后顺序无关 */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}\n${b}` : `${b}\n${a}`)

/** 这个 skill 有、而这一对没撞上的用途（「只留这个」时要告诉用户会失去什么） */
export function ownTerms(model: ConflictModel, id: string, shared: readonly SkillTerm[]): SkillTerm[] {
  const e = model.entries.find((x) => x.id === id)
  if (!e) return []
  return keysOf(e.w).filter((k) => !shared.includes(k)).sort((p, q) => e.w[q]! - e.w[p]!).slice(0, 4)
}

export interface SkillGuess {
  id: string
  name: string
  /** 估算比例，全部候选加起来是 1 */
  p: number
  terms: SkillTerm[]
  said: string[]
  /** 这句话直接点了它的名 */
  named: boolean
}

/** 一句话大概会用哪个 skill */
export function guessSkill(model: ConflictModel, text: string, off: ReadonlySet<string> = new Set()): SkillGuess[] {
  const f = termsIn(text)
  const want = keysOf(f)
  const lower = text.toLowerCase()
  const hits = model.entries
    .filter((e) => !off.has(e.id) || names(lower, e.name.toLowerCase()))
    .map((e) => {
      const terms = want.filter((k) => e.w[k])
      let v = terms.reduce((s, k) => s + (f[k]! * model.idf(k) * e.w[k]!) / e.norm, 0)
      v *= 0.4 + 0.6 * (want.length ? terms.length / want.length : 0)
      const said = e.quotes.filter((q) => lower.includes(q))
      for (const q of said) v += 1.5 + q.length * 0.25
      const named = names(lower, e.name.toLowerCase())
      return { id: e.id, name: e.name, v: named ? v + 8 : v, terms, said, named }
    })
    .filter((x) => x.v > 0.6)
    .sort((a, b) => b.v - a.v)
  if (!hits.length) return []
  const temp = 0.75
  const total = hits.reduce((s, x) => s + Math.exp((x.v - hits[0].v) / temp), 0)
  return hits.map(({ v, ...x }) => ({ ...x, p: Math.exp((v - hits[0].v) / temp) / total }))
}
