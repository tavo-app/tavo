#!/usr/bin/env node
// picker.mjs — 从设计选型台的精简索引里，按「平台 × 产品类型 × 明暗」挑 2–3 个差异大的气质候选。
// 零依赖、只读、不联网。索引 references/picker-index.json 由 scripts/gen-design-picker-index.mjs 从选型台数据生成。
//
//   node picker.mjs [--platform web|desktop|ios|android] [--product 后台|工具|内容|营销|创作|其他]
//                   [--theme light|dark|both] [--n 3] [--exclude slug,slug] [--allow-neutral] | --describe <slug>
//
// 输出（stdout）：JSON 数组，每项 { slug, name, accent, neutral, shape, tone, types, services, reason }，可直接当 anchors.json 的起点。
// 退出码：0 正常（可能少于 n 个，甚至为空，调用方要退回 references/moods.md）· 2 参数有误 · 3 找不到索引。
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { hexToOklch } from './derive.mjs'

const DESCRIPTIONS_URL = new URL('../references/selection-descriptions.json', import.meta.url)
/** Explicit lookup only; no unreviewed family inference or recommendation side effects. */
export function describe(slug) {
  const data = JSON.parse(fs.readFileSync(DESCRIPTIONS_URL, 'utf8'))
  const profile = data.profiles.find(p => p.slugs.includes(slug))
  return profile ? { ...profile, selectedSlug: slug, assessmentNote: data.assessmentNote } : null
}

const INDEX_URL = new URL('../references/picker-index.json', import.meta.url)

export const PRODUCTS = {
  后台: { key: 'saas', services: ['Saas产品', '生产力工具', '开发者'], neutralOk: false },
  工具: { key: 'tool', services: ['生产力工具', '设计/工具', '开发者'], neutralOk: false },
  内容: { key: 'content', services: ['学习工具', '媒体/娱乐', '教育/学习', '个人/品牌站点'], neutralOk: true },
  营销: { key: 'marketing', services: ['个人/品牌站点', '汇报展示', '网页设计'], neutralOk: false },
  创作: { key: 'creative', services: ['AI/多媒体', '设计/工具', '媒体/娱乐', 'AI/对话'], neutralOk: false },
  其他: { key: 'other', services: [], neutralOk: false },
}
const PRODUCT_ALIAS = { saas: '后台', tool: '工具', content: '内容', marketing: '营销', creative: '创作', other: '其他' }
const INK = '#343a40' // 中性套件没有可用的强调色时，给一个石墨色（与 moods.md 的 ink 一致）

export function loadIndex() {
  return JSON.parse(fs.readFileSync(INDEX_URL, 'utf8'))
}

/** Q1 里 product 的选项文字（「后台 / SaaS」「工具 / 编辑器」…）或英文键，归一成上面的键 */
export function normalizeProduct(p) {
  const s = String(p ?? '其他').trim()
  if (PRODUCTS[s]) return s
  if (PRODUCT_ALIAS[s.toLowerCase()]) return PRODUCT_ALIAS[s.toLowerCase()]
  const hit = Object.keys(PRODUCTS).find((k) => s.startsWith(k))
  return hit ?? '其他'
}

function typePref(platform, product) {
  if (platform === 'ios' || platform === 'android') return { first: ['mobile'], second: [] }
  if (product === '营销') return { first: ['website'], second: ['webapp'] }
  return { first: ['webapp'], second: ['website'] }
}

const shapeOf = (radius) => (!radius ? 'balanced' : radius[1] <= 6 ? 'sharp' : radius[1] <= 14 ? 'balanced' : 'soft')
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }
const nameOf = (title) => String(title).split(/\s[·—–-]\s/)[0].trim()
/** ant-design 与 ant-design-dark 是同一家的亮暗两套，只留一个 */
const sameFamily = (a, b) => a === b || a.startsWith(b + '-') || b.startsWith(a + '-')

export function pick(index, opts = {}) {
  const platform = ['web', 'desktop', 'ios', 'android'].includes(opts.platform) ? opts.platform : 'web'
  const product = normalizeProduct(opts.product)
  const theme = ['light', 'dark', 'both'].includes(opts.theme) ? opts.theme : 'both'
  const n = Math.max(1, Math.min(6, Number(opts.n) || 3))
  const exclude = new Set(opts.exclude ?? [])
  const prod = PRODUCTS[product]
  const tp = typePref(platform, product)
  const allowNeutral = !!opts.allowNeutral || prod.neutralOk

  const mobile = platform === 'ios' || platform === 'android'
  const strictOk = (e) => e.types.some((t) => tp.first.includes(t)) && (mobile || product === '其他' || e.services.some((s) => prod.services.includes(s)))
  const base = index.entries
    .filter((e) => !exclude.has(e.slug))
    .filter((e) => theme === 'both' || e.tone === theme)
    .filter((e) => e.accent || allowNeutral)
  const toPool = (list, loose) => list
    .map((e) => {
      let score = 0
      if (e.types.some((t) => tp.first.includes(t))) score += 3
      else if (e.types.some((t) => tp.second.includes(t))) score += 1
      else if (e.types.includes('component')) score -= 1
      const svc = e.services.filter((s) => prod.services.includes(s)).length
      score += Math.min(2, svc) * 1
      if (e.radius) score += 0.5
      if (!e.accent) score -= 1.5 // 有强调色的优先，中性套件只在没得选或内容类产品里补位
      const accent = e.accent ?? INK
      const hue = e.accent ? hexToOklch(accent).h : null
      return { e, score, accent, hue, loose }
    })
    .sort((a, b) => b.score - a.score || a.e.slug.localeCompare(b.e.slug))
  const strictPool = toPool(base.filter(strictOk), false)
  const loosePool = toPool(base.filter((e) => !strictOk(e)), true)

  const chosen = []
  // 色相拉开：先要求 ≥ 45°，凑不够再放宽；同家族、同强调色不重复
  const fill = (pool, limit, hues = [45, 25, 0]) => {
    for (const minHue of hues) {
      for (const c of pool) {
        if (chosen.length >= limit) return
        if (chosen.includes(c)) continue
        if (chosen.some((x) => sameFamily(x.e.slug, c.e.slug) || x.accent === c.accent)) continue
        if (c.hue !== null && chosen.some((x) => x.hue !== null && hueDist(x.hue, c.hue) < minHue)) continue
        chosen.push(c)
      }
    }
  }
  // 色相拉开比凑满数量重要：先只允许 ≥ 45° / ≥ 25° 的，凑不够 n 个就少给（调用方用 moods.md 补一个不同色相的）
  fill(strictPool, n, [45, 25])
  if (chosen.length < Math.min(n, 2)) fill(strictPool, Math.min(n, 2), [0]) // 至少 2 个，色相再近也要给
  // 标签贴合的不够 2 个，才用不太贴合的补位（只补到 2 个，reason 里写明）；再不够就少给，让调用方用 moods.md 补
  if (chosen.length < Math.min(n, 2)) fill(loosePool, Math.min(n, 2))
  return chosen.map(({ e, accent, loose }) => ({
    slug: e.slug,
    name: nameOf(e.title),
    accent,
    neutral: e.accent ? 'follow' : 'none',
    shape: shapeOf(e.radius),
    tone: e.tone,
    types: e.types,
    services: e.services,
    reason: [
      e.types.length ? `界面类型 ${e.types.join('/')}` : null,
      e.services.length ? `标签 ${e.services.slice(0, 3).join('、')}` : null,
      e.tone === 'light' ? '亮色系' : '暗色系',
      e.radius ? `圆角 ${e.radius[0]}–${e.radius[1]}px` : null,
      e.accent ? null : '中性套件（单色体系，强调色用石墨色代替）',
      loose ? '标签与产品类型不太贴合，只是补位' : null,
    ].filter(Boolean).join(' · '),
  }))
}

function main(argv) {
  const known = new Set(['--platform', '--product', '--theme', '--n', '--exclude', '--describe'])
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
  const bad = argv.filter((a, i) => a.startsWith('--') && !known.has(a) && a !== '--allow-neutral' && !known.has(argv[i - 1]))
  if (bad.length || argv.includes('--help')) { console.error('用法：node picker.mjs [--platform web|desktop|ios|android] [--product 后台|工具|内容|营销|创作|其他] [--theme light|dark|both] [--n 3] [--exclude slug,slug] [--allow-neutral] | --describe <slug>'); process.exit(bad.length ? 2 : 0) }
  const theme = get('--theme'); const platform = get('--platform')
  if (theme && !['light', 'dark', 'both'].includes(theme)) { console.error('--theme 只能是 light | dark | both'); process.exit(2) }
  if (platform && !['web', 'desktop', 'ios', 'android'].includes(platform)) { console.error('--platform 只能是 web | desktop | ios | android'); process.exit(2) }
  let index
  try { index = loadIndex() } catch (e) { console.error('找不到选型台精简索引（references/picker-index.json）：' + e.message); process.exit(3) }
  if (argv.includes('--describe')) {
    const slug = get('--describe')
    if (!slug || !index.entries.some(e => e.slug === slug)) { console.error('--describe 需要已有选型台条目的精确 slug'); process.exit(2) }
    const description = describe(slug)
    console.log(JSON.stringify({ slug, status: description ? 'reviewed' : 'not-reviewed', description }, null, 2))
    return
  }
  const out = pick(index, { platform, product: get('--product'), theme, n: get('--n'), exclude: (get('--exclude') || '').split(',').filter(Boolean), allowNeutral: argv.includes('--allow-neutral') })
  console.log(JSON.stringify(out, null, 2))
}

const isMain = (() => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) main(process.argv.slice(2))
