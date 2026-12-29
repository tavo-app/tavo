// 热点（自媒体助手 P2）。存在 assistant-hot.json。插件本身不联网：热点由 AI 用它自己的搜索 / 浏览工具找到后，经 desk_hot 带着来源链接存进来。
//
// 分层由代码按规则算，不由 AI 说了算（AI 说「这条很重要」不作数）：
//   必看 = ≥2 个独立来源站点 + 命中关注域，最多 3 条（溢出的进浏览）
//   浏览 = 命中关注域但来源单一，或必看溢出，最多 8 条（溢出的进其他）
//   其他 = 其余，展示 12 条，其余只报个数
// 关注域只有用户能改（panel/grant），14 天没更新的不再出现，库里最多 300 条。
import { randomBytes } from 'node:crypto'
import { createJsonStore } from './jsonstore.mjs'

const TTL = 14 * 86400_000
const MAX_ITEMS = 300
const MAX_SOURCES = 6
const LIMITS = { must: 3, browse: 8, other: 12 }
const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }

export const DEFAULT_DOMAINS = [
  { name: 'Agent 与工作流', nameEn: 'Agents & workflows', keywords: ['agent', '智能体', '工作流', 'workflow', 'mcp'] },
  { name: '安全与政策边界', nameEn: 'Safety & policy', keywords: ['安全', '政策', '监管', '合规', '隐私', 'safety', 'policy', 'regulation'] },
  { name: '创作工具', nameEn: 'Creative tools', keywords: ['创作', '设计', '剪辑', '视频', '画布', 'creative', 'design', 'video'] },
  { name: '模型能力变化', nameEn: 'Model capabilities', keywords: ['模型', '发布', 'benchmark', '上下文', '推理', 'model', 'gpt', 'claude', 'gemini'] },
  { name: '知识工作', nameEn: 'Knowledge work', keywords: ['知识库', '笔记', '写作', '研究', 'knowledge', 'notes', 'research'] }
]

const store = createJsonStore({
  name: 'assistant-hot',
  empty: () => ({ schema: 1, version: 0, items: [] }),
  validate: (db) => { if (db.schema !== 1 || !Array.isArray(db.items) || (db.domains !== undefined && !Array.isArray(db.domains))) fail('自媒体助手热点数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
})
/** 关注域来源优先级：面板里保存的 > 知识库 assistant.config.json 的 hotDomains > 内置默认 */
function domainsOf(db, cfg = {}) {
  if (db.domains && db.domains.length) return { domains: db.domains, source: 'panel' }
  if (cfg.domains && cfg.domains.length) return { domains: cfg.domains, source: 'config' }
  return { domains: DEFAULT_DOMAINS, source: 'default' }
}

// ── 清洗 ──
function clean(v, label, max, multiline = false) {
  if (typeof v !== 'string') fail(`${label}需为文本`)
  const s = v.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, multiline ? '' : ' ').trim()
  if (s.length > max) fail(`${label}过长（最多 ${max} 个字符）`)
  return s
}
function cleanSources(v) {
  if (!Array.isArray(v) || !v.length) fail('热点必须带来源：sources 至少 1 个 { url, note? }（http(s) 链接）')
  if (v.length > MAX_SOURCES) fail(`来源链接最多 ${MAX_SOURCES} 个`)
  const out = [], seen = new Set()
  for (const r of v) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail('来源格式无效：需为 { url, note? }')
    const url = typeof r.url === 'string' ? r.url.trim() : ''
    let u
    try { u = new URL(url) } catch { fail('来源链接无效：需为 http(s) 网址') }
    if (url.length > 500 || !/^https?:$/.test(u.protocol) || u.username || u.password) fail('来源链接无效：需为不带账号密码的 http(s) 网址（最长 500 字符）')
    const key = norm(url)
    if (seen.has(key)) continue
    seen.add(key)
    const note = r.note === undefined ? '' : clean(r.note, '来源备注', 100)
    out.push(note ? { url, note } : { url })
  }
  return out
}
/** 链接归一：忽略 #片段、host 大小写（URL 已处理）、路径末尾斜杠 */
function norm(url) {
  const u = new URL(url)
  u.hash = ''
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '')
  return u.href
}
const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, '') } catch { return '' } }
const sameTitle = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const newId = (db) => { for (;;) { const id = 'h_' + randomBytes(4).toString('hex'); if (!db.items.some((x) => x.id === id)) return id } }
const view = (x) => JSON.parse(JSON.stringify(x))

// ── 分层（纯函数，便于测试） ──
/** 命中的第一个关注域的名字；没命中返回 undefined */
// 纯 ASCII 关键词要求词首（前面不是字母数字）：ai 命中 AI / AIGC / 用AI，不命中 maintain / said；中文关键词仍按子串
const ASCII = /^[\x20-\x7e]+$/
function hasKeyword(text, k) {
  const key = String(k).toLowerCase().trim()
  if (!key) return false
  if (!ASCII.test(key)) return text.includes(key)
  return new RegExp('(^|[^a-z0-9])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(text)
}
function hitDomainOf(item, domains) {
  const text = `${item.title} ${item.summary ?? ''}`.toLowerCase()
  return domains.find((d) => item.domain === d.name || d.keywords.some((k) => hasKeyword(text, k)))?.name
}
const withDomain = (r) => { const v = view(r.x); if (r.hitDomain) v.hitDomain = r.hitDomain; return v }
export function layerHot(items, domains, now = Date.now()) {
  const live = items.filter((x) => now - x.updatedAt <= TTL)
  const rows = live.map((x, i) => ({ x, i, sites: new Set(x.sources.map((s) => hostOf(s.url)).filter(Boolean)).size, hitDomain: hitDomainOf(x, domains) }))
  rows.forEach((r) => { r.hit = !!r.hitDomain })
  const byRecent = (a, b) => b.x.updatedAt - a.x.updatedAt || b.i - a.i
  const candidates = rows.filter((r) => r.hit && r.sites >= 2).sort((a, b) => b.sites - a.sites || byRecent(a, b))
  const must = candidates.slice(0, LIMITS.must)
  const taken = new Set(must.map((r) => r.x.id))
  const browseAll = rows.filter((r) => r.hit && !taken.has(r.x.id)).sort(byRecent)
  const browse = browseAll.slice(0, LIMITS.browse)
  browse.forEach((r) => taken.add(r.x.id))
  const otherAll = rows.filter((r) => !taken.has(r.x.id)).sort(byRecent)
  const other = otherAll.slice(0, LIMITS.other)
  return {
    must: must.map(withDomain), browse: browse.map(withDomain), other: other.map(withDomain),
    otherHidden: otherAll.length - other.length, expired: items.length - live.length
  }
}

// ── AI 工具 desk_hot ──
export async function hotTool(args, clock = Date.now, cfg = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('参数需为对象')
  switch (args.action) {
    case 'list': {
      const db = await store.read()
      const { domains, source } = domainsOf(db, cfg)
      const layers = layerHot(db.items, domains, clock())
      return { domains: view(domains), domainsSource: source, total: layers.must.length + layers.browse.length + layers.other.length + layers.otherHidden, layers }
    }
    case 'add': {
      for (const k of Object.keys(args)) if (!['action', 'title', 'summary', 'sources', 'domain'].includes(k)) fail(`未授权字段：${k}（分层由代码按来源与关注域计算，不能指定）`)
      const title = typeof args.title === 'string' ? clean(args.title, '标题', 120) : ''
      if (!title) fail('标题需为 1–120 个字符')
      const summary = args.summary === undefined ? '' : clean(args.summary, '摘要', 300, true)
      const domain = args.domain === undefined ? '' : clean(args.domain, '关注域名称', 24)
      const sources = cleanSources(args.sources)
      const t = clock()
      return store.mutate((db) => {
        db.items = db.items.filter((x) => t - x.updatedAt <= TTL) // 滚动清理：14 天没更新的丢掉
        const keys = new Set(sources.map((s) => norm(s.url)))
        const hit = db.items.find((x) => x.sources.some((s) => keys.has(norm(s.url))) || sameTitle(x.title, title))
        if (hit) {
          const have = new Set(hit.sources.map((s) => norm(s.url)))
          const merged = [...hit.sources, ...sources.filter((s) => !have.has(norm(s.url)))]
          if (merged.length > MAX_SOURCES) fail(`来源链接最多 ${MAX_SOURCES} 个（这条已有 ${hit.sources.length} 个）`)
          hit.sources = merged
          if (summary && !hit.summary) hit.summary = summary
          if (domain && !hit.domain) hit.domain = domain
          hit.updatedAt = t
          return { item: view(hit), merged: true }
        }
        const item = { id: newId(db), title, ...(summary ? { summary } : {}), ...(domain ? { domain } : {}), sources, addedAt: t, updatedAt: t }
        db.items.push(item)
        while (db.items.length > MAX_ITEMS) { // 满了丢最旧的
          let oldest = 0
          db.items.forEach((x, i) => { if (x.updatedAt < db.items[oldest].updatedAt) oldest = i })
          db.items.splice(oldest, 1)
        }
        return { item: view(item), merged: false }
      })
    }
    default: fail('未知 action：' + String(args.action) + '（可用：list / add）')
  }
}

// ── 面板专属：关注域 / 清理 / 与选题挂钩 ──
function cleanDomains(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > 8) fail('关注域需为 1–8 个')
  const names = new Set()
  return v.map((d) => {
    if (!d || typeof d !== 'object') fail('关注域格式无效：需为 { name, keywords? }')
    const name = typeof d.name === 'string' ? clean(d.name, '关注域名称', 24) : ''
    if (!name) fail('关注域名称需为 1–24 个字符')
    if (names.has(name.toLowerCase())) fail('关注域名称重复：' + name)
    names.add(name.toLowerCase())
    const kws = d.keywords === undefined ? [] : d.keywords
    if (!Array.isArray(kws)) fail('keywords 需为数组')
    if (kws.length > 12) fail('每个关注域的关键词最多 12 个')
    const nameEn = typeof d.nameEn === 'string' && d.nameEn.trim() ? clean(d.nameEn, '英文名', 40) : ''
    return { name, ...(nameEn ? { nameEn } : {}), keywords: kws.map((k) => clean(String(k), '关键词', 30)).filter(Boolean) }
  })
}

export async function hotGrant(params, cfg = {}) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  const { action } = params
  if (!['set_domains', 'reset_domains', 'dismiss', 'link_topic'].includes(action)) fail('未知操作：' + String(action))
  if (action === 'set_domains') {
    const domains = cleanDomains(params.domains)
    await store.mutate((db) => { db.domains = domains })
    return { domains }
  }
  if (action === 'reset_domains') {
    await store.mutate((db) => { delete db.domains })
    return { domains: view(domainsOf({}, cfg).domains) }
  }
  if (typeof params.id !== 'string' || !params.id) fail('缺少热点 id')
  if (action === 'link_topic' && (typeof params.topicId !== 'string' || !/^t_[0-9a-f]{8}$/.test(params.topicId))) fail('选题 id 无效')
  return store.mutate((db) => {
    const i = db.items.findIndex((x) => x.id === params.id)
    if (i < 0) fail('没有这条热点：' + params.id)
    if (action === 'dismiss') { db.items.splice(i, 1); return { ok: true } }
    db.items[i].topicId = params.topicId
    return { item: view(db.items[i]) }
  })
}

// ── 备份：导出快照 / 合并导入（lib/backup.mjs 用）──
export async function snapshotHot() { const db = await store.read(); return { ...(db.domains ? { domains: view(db.domains) } : {}), items: view(db.items) } }
export async function importHot({ items, domains } = {}, clock = Date.now) {
  if (!Array.isArray(items)) throw new Error('热点数据不是数组')
  return store.mutate((db) => {
    const t = clock()
    let added = 0, skipped = 0, setDomains = false
    for (const x of items) {
      try {
        if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x.id !== 'string' || !/^h_[0-9a-f]{8}$/.test(x.id)) throw new Error('id 无效')
        const title = typeof x.title === 'string' ? clean(x.title, '标题', 120) : ''
        if (!title) throw new Error('标题无效')
        const sources = cleanSources(x.sources)
        const updatedAt = Number.isFinite(x.updatedAt) ? x.updatedAt : t, addedAt = Number.isFinite(x.addedAt) ? x.addedAt : updatedAt
        if (t - updatedAt > TTL) throw new Error('已过期')
        const keys = new Set(sources.map((s) => norm(s.url)))
        if (db.items.some((y) => y.id === x.id || sameTitle(y.title, title) || y.sources.some((s) => keys.has(norm(s.url))))) throw new Error('已有')
        const item = { id: x.id, title, ...(typeof x.summary === 'string' && x.summary.trim() ? { summary: clean(x.summary, '摘要', 300, true) } : {}), ...(typeof x.domain === 'string' && x.domain.trim() ? { domain: clean(x.domain, '关注域名称', 24) } : {}), sources, addedAt, updatedAt, ...(typeof x.topicId === 'string' && /^t_[0-9a-f]{8}$/.test(x.topicId) ? { topicId: x.topicId } : {}) }
        db.items.push(item); added++
      } catch { skipped++ }
    }
    while (db.items.length > MAX_ITEMS) { let o = 0; db.items.forEach((y, i) => { if (y.updatedAt < db.items[o].updatedAt) o = i }); db.items.splice(o, 1) }
    // 关注域只在本机还没自定义过时带回；本机改过的不覆盖
    if (!db.domains && Array.isArray(domains) && domains.length) { try { db.domains = cleanDomains(domains); setDomains = true } catch {} }
    return { added, skipped, domains: setDomains }
  })
}
