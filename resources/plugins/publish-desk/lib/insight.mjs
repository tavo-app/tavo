// 洞察存档（自媒体助手 P2）。存在 assistant-insights.json。
// 插件不做抓取，也不分析：AI 用自己的工具做完「风向 / 选题」两类洞察报告后，经 desk_insight 存进来，面板里翻看。
// 插件只把两道关：① 章节齐不齐（缺哪节直接告诉 AI）；② 脱敏（@昵称、个人主页链接、头像 / 图片一律拒）。
// 正文是 AI 带回来的外部内容，视为不可信：面板只当纯文本显示，不渲染 HTML / Markdown 图片。
import { randomBytes } from 'node:crypto'
import { createJsonStore } from './jsonstore.mjs'

const MAX_REPORTS = 60
const MAX_BODY = 200 * 1024
const MAX_SOURCES = 10
const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }

export const SECTIONS = {
  trend: ['扫描范围', '风向簇', '来源覆盖', '重点证据', '证据边界与已排除内容'],
  topic: ['样本概览', '一页结论', '评论区需求地图', '跨平台差异', '脱敏证据摘录', '证据边界与已排除内容']
}

const store = createJsonStore({
  name: 'assistant-insights',
  maxBytes: 16 * 1024 * 1024,
  empty: () => ({ schema: 1, version: 0, reports: [] }),
  validate: (db) => { if (db.schema !== 1 || !Array.isArray(db.reports)) fail('自媒体助手洞察数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
})

function clean(v, label, max) {
  if (typeof v !== 'string') fail(`${label}需为文本`)
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (s.length > max) fail(`${label}过长（最多 ${max} 个字符）`)
  return s
}

// ── 脱敏 ──
const RESERVED_X = new Set(['i', 'hashtag', 'search', 'home', 'explore', 'intent', 'share', 'messages', 'settings', 'notifications', 'login'])
export function isProfileUrl(raw) {
  let u
  try { u = new URL(raw) } catch { return false }
  const host = u.hostname.toLowerCase().replace(/^www\./, ''), p = u.pathname
  const segs = p.split('/').filter(Boolean)
  const on = (d) => host === d || host.endsWith('.' + d)
  if (on('douyin.com') || on('xiaohongshu.com')) return p.startsWith('/user/')
  if (on('weibo.com') || on('weibo.cn')) return /^\/(u|n)\//.test(p)
  if (host === 'space.bilibili.com') return true
  if (on('youtube.com')) return /^\/(@|channel\/|c\/|user\/)/.test(p)
  if (on('tiktok.com')) return p.startsWith('/@')
  if (on('kuaishou.com')) return p.startsWith('/profile/')
  if (on('zhihu.com')) return p.startsWith('/people/')
  if (on('twitter.com') || host === 'x.com') return segs.length === 1 && !RESERVED_X.has(segs[0].toLowerCase())
  if (on('instagram.com')) return segs.length === 1 && !['p', 'reel', 'reels', 'explore', 'accounts'].includes(segs[0].toLowerCase())
  return false
}
export function redactionCheck(text, urls) {
  if (/(^|[^\w@.])@[\w一-鿿][\w一-鿿.-]*/m.test(text)) fail('正文含 @昵称：洞察报告必须脱敏，请改成「某用户」「某评论者」这类说法后再存')
  if (/!\[[^\]]*\]\(|<img\b/i.test(text)) fail('正文含图片（Markdown 图片或 <img>）：洞察报告只存文字，不存图片，头像更不行')
  const all = [...urls, ...(text.match(/https?:\/\/[^\s)\]>"']+/g) ?? [])]
  for (const u of all) {
    if (/avatar|headimg|head_img|profile_image|touxiang/i.test(u)) fail('含头像图片链接：洞察报告不存头像：' + u.slice(0, 80))
    if (isProfileUrl(u)) fail('含个人主页链接：洞察报告只引用内容本身的链接，不放作者主页：' + u.slice(0, 80))
  }
}
// 英文别名（与 SECTIONS 同序）：英文用户也能存报告。比较时大小写、尾部标点、多余空格不敏感
export const SECTIONS_EN = {
  trend: ['Scan scope', 'Trend clusters', 'Source coverage', 'Key evidence', 'Evidence boundaries and exclusions'],
  topic: ['Sample overview', 'One-page conclusion', 'Comment demand map', 'Cross-platform differences', 'Redacted evidence excerpts', 'Evidence boundaries and exclusions']
}
const normHeading = (h) => String(h).toLowerCase().replace(/[\s]+/g, ' ').replace(/[\s.:：。]+$/u, '').trim()
const headingsOf = (text) => [...text.matchAll(/^##(?!#)[ \t]+(.+?)[ \t]*$/gm)].map((m) => m[1])

// ── 报告类型：内置 trend / topic（固定章节）+ note（自由整理，不要求章节）+ 用户在 assistant.config.json 里声明的自定义模板 ──
const sec = (kind) => SECTIONS[kind].map((name, i) => ({ name, nameEn: SECTIONS_EN[kind][i] }))
const BUILTIN_KINDS = {
  trend: { id: 'trend', label: '风向', labelEn: 'Trend', sections: sec('trend'), key: 1, last: true, builtin: true },
  topic: { id: 'topic', label: '主题深挖', labelEn: 'Topic deep-dive', sections: sec('topic'), key: 1, last: true, builtin: true },
  note: { id: 'note', label: '整理', labelEn: 'Notes', sections: [], builtin: true, free: true }
}
/** 内置 + 自定义模板（模板由 lib/kb.mjs 解析并校验过）→ { id: 类型定义 } */
export function kindsOf(templates = []) {
  const out = { ...BUILTIN_KINDS }
  for (const t of templates) {
    const key = t.key ? Math.max(0, t.sections.findIndex((s) => s.name === t.key || s.nameEn === t.key)) : 0
    out[t.id] = { id: t.id, label: t.label, ...(t.labelEn ? { labelEn: t.labelEn } : {}), sections: t.sections, key, builtin: false }
  }
  return out
}
/** 给 AI（kinds 动作）和面板（panel/state）看的类型清单 */
export function describeKinds(templates = []) {
  return Object.values(kindsOf(templates)).map((k) => ({ id: k.id, label: k.label, ...(k.labelEn ? { labelEn: k.labelEn } : {}), builtin: !!k.builtin, free: !!k.free, sections: k.sections.map((s) => ({ name: s.name, ...(s.nameEn ? { nameEn: s.nameEn } : {}) })) }))
}
/** 第 i 个必备章节在正文里实际用的标题文字（中文名或英文名），没有返回 undefined */
function actualHeading(kd, i, headings) {
  const names = new Set([kd.sections[i].name, kd.sections[i].nameEn].filter(Boolean).map(normHeading))
  return headings.find((h) => names.has(normHeading(h)))
}
function missingSections(kd, text) {
  const hs = headingsOf(text)
  return kd.sections.map((s, i) => (actualHeading(kd, i, hs) ? null : (s.nameEn ? `${s.name}（${s.nameEn}）` : s.name))).filter(Boolean)
}
/** 报告里实际用的「关键一节」和「最后一节」标题文字；没有对应类型 / 自由整理类型 → 空对象 */
function sectionRoles(r, kd) {
  if (!kd || !kd.sections.length) return {}
  const hs = headingsOf(r.body)
  const keySection = kd.key != null ? actualHeading(kd, kd.key, hs) : undefined
  const lastSection = kd.last ? actualHeading(kd, kd.sections.length - 1, hs) : undefined
  return { ...(keySection ? { keySection } : {}), ...(lastSection ? { lastSection } : {}) }
}
function cleanSources(v) {
  if (!Array.isArray(v)) fail('sources 需为数组')
  if (v.length > MAX_SOURCES) fail(`来源链接最多 ${MAX_SOURCES} 个`)
  return v.map((r) => {
    const url = r && typeof r.url === 'string' ? r.url.trim() : ''
    let u
    try { u = new URL(url) } catch { fail('来源链接无效：需为 http(s) 网址') }
    if (url.length > 500 || !/^https?:$/.test(u.protocol) || u.username || u.password) fail('来源链接无效：需为不带账号密码的 http(s) 网址（最长 500 字符）')
    const note = r.note === undefined ? '' : clean(r.note, '来源备注', 100)
    return note ? { url, note } : { url }
  })
}

const newId = (db) => { for (;;) { const id = 'i_' + randomBytes(4).toString('hex'); if (!db.reports.some((x) => x.id === id)) return id } }
const view = (x) => JSON.parse(JSON.stringify(x))
/** 列表里的一句话：有关键一节就取它的第一行有字的内容，否则取正文第一行有字的内容；去掉列表符号，最多 90 字 */
function gistOf(r, kd) {
  const lines = r.body.split('\n')
  const key = sectionRoles(r, kd).keySection
  const at = key ? lines.findIndex((l) => l.replace(/\s+$/, '') === '## ' + key) : -1
  for (const l of lines.slice(at + 1)) {
    if (at >= 0 && /^##(?!#)\s/.test(l)) break
    if (at < 0 && /^#/.test(l)) continue
    const s = l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()
    if (s) return [...s].slice(0, 90).join('')
  }
  return ''
}
const meta = (r, kinds) => { const g = gistOf(r, kinds[r.kind]); return { id: r.id, kind: r.kind, title: r.title, ...(r.subject ? { subject: r.subject } : {}), ...(g ? { gist: g } : {}), bytes: Buffer.byteLength(r.body), createdAt: r.createdAt, updatedAt: r.updatedAt } }

/** save 与备份导入共用的校验：类型、标题、正文大小、必备章节、来源、脱敏。返回清洗后的 { kind, title, subject, sources } */
function validateReport(args, kinds) {
  const kd = kinds[args.kind]
  if (!kd) fail(`kind 无效：${String(args.kind).slice(0, 40)}；可用：${Object.keys(kinds).join(' / ')}（用 kinds 动作看各类型的必备章节）`)
  const title = typeof args.title === 'string' ? clean(args.title, '标题', 120) : ''
  if (!title) fail('标题需为 1–120 个字符')
  const subject = args.subject === undefined ? '' : clean(args.subject, '主题', 60)
  if (typeof args.body !== 'string' || !args.body.trim()) fail('正文不能为空')
  if (Buffer.byteLength(args.body) > MAX_BODY) fail(`正文过长（最多 ${MAX_BODY / 1024}KB），请精简后再存`)
  const missing = missingSections(kd, args.body)
  if (missing.length) fail(`缺少必备章节（用 ## 二级标题，中文名或英文名都行）：${missing.join('、')}`)
  const sources = args.sources === undefined ? [] : cleanSources(args.sources)
  redactionCheck(args.body, sources.map((s) => s.url))
  return { kind: args.kind, title, subject, sources }
}

// ── AI 工具 desk_insight ──（templates：用户在知识库 assistant.config.json 里声明的自定义报告模板，没有就是 []）
export async function insightTool(args, templates = []) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('参数需为对象')
  const kinds = kindsOf(templates)
  switch (args.action) {
    case 'kinds': return { kinds: describeKinds(templates) }
    case 'list': {
      if (args.kind !== undefined && typeof args.kind !== 'string') fail('kind 需为文本')
      const db = await store.read()
      const reports = db.reports.map((r, i) => ({ r, i })).filter(({ r }) => !args.kind || r.kind === args.kind)
        .sort((a, b) => (a.r.updatedAt < b.r.updatedAt ? 1 : a.r.updatedAt > b.r.updatedAt ? -1 : b.i - a.i)).map(({ r }) => meta(r, kinds))
      return { reports }
    }
    case 'get': {
      const db = await store.read()
      const r = db.reports.find((x) => x.id === args.id)
      if (!r) fail('没有这份报告：' + String(args.id))
      return { report: { ...view(r), ...sectionRoles(r, kinds[r.kind]) } }
    }
    case 'save': {
      for (const k of Object.keys(args)) if (!['action', 'id', 'kind', 'title', 'subject', 'body', 'sources'].includes(k)) fail(`未授权字段：${k}`)
      const { kind, title, subject, sources } = validateReport(args, kinds)
      const t = new Date().toISOString()
      return store.mutate((db) => {
        if (args.id !== undefined) {
          const r = db.reports.find((x) => x.id === args.id)
          if (!r) fail('没有这份报告：' + String(args.id))
          if (r.kind !== kind) fail('不能改报告类型（kind）；请另存一份')
          Object.assign(r, { title, body: args.body, sources, updatedAt: t })
          if (subject) r.subject = subject; else delete r.subject
          return { report: meta(r, kinds) }
        }
        if (db.reports.length >= MAX_REPORTS) fail(`洞察报告最多 ${MAX_REPORTS} 份，请先在面板里删掉旧的`)
        const r = { id: newId(db), kind, title, ...(subject ? { subject } : {}), body: args.body, sources, createdAt: t, updatedAt: t }
        db.reports.push(r)
        return { report: meta(r, kinds) }
      })
    }
    default: fail('未知 action：' + String(args.action) + '（可用：kinds / list / get / save）')
  }
}

// ── 面板专属：删除 ──
export async function insightGrant(params) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  if (params.action !== 'delete') fail('未知操作：' + String(params.action))
  return store.mutate((db) => {
    const i = db.reports.findIndex((x) => x.id === params.id)
    if (i < 0) fail('没有这份报告：' + String(params.id))
    db.reports.splice(i, 1)
    return { ok: true }
  })
}

// ── 备份：导出快照 / 合并导入（lib/backup.mjs 用；导入逐条走 validateReport，被改过的导出文件绕不过脱敏与章节检查）──
export async function snapshotInsights() { return view((await store.read()).reports) }
export async function importInsights(list, templates = []) {
  if (!Array.isArray(list)) throw new Error('洞察数据不是数组')
  const kinds = kindsOf(templates)
  return store.mutate((db) => {
    let added = 0, skipped = 0
    const iso = (v) => { const d = typeof v === 'string' ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString() }
    for (const x of list) {
      try {
        if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x.id !== 'string' || !/^i_[0-9a-f]{8}$/.test(x.id)) throw new Error('id 无效')
        if (db.reports.some((y) => y.id === x.id)) throw new Error('已有')
        const { kind, title, subject, sources } = validateReport({ kind: x.kind, title: x.title, subject: x.subject, body: x.body, sources: x.sources }, kinds)
        if (db.reports.length >= MAX_REPORTS) throw new Error('已满')
        db.reports.push({ id: x.id, kind, title, ...(subject ? { subject } : {}), body: x.body, sources, createdAt: iso(x.createdAt), updatedAt: iso(x.updatedAt) })
        added++
      } catch { skipped++ }
    }
    return { added, skipped }
  })
}
