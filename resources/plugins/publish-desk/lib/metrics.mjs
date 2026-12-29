// 账号数据（自媒体助手 P3）。存在 assistant-metrics.json：一周一份「快照」（同一周同一平台只有一份，再导入 = 整份替换）。
// 插件不联网、不碰登录态：AI 把平台创作者中心的**官方导出文件**整理成下面的通用周快照，经 desk_metrics import 存进来。
//   { week, platform?, headline:{label,value,prev?}, stages:[{key,label?,value,target?,unit?}], guardrails:[同 stages],
//     posts:[{title,url?,platform?,metrics:{views,saves,follows,…},verdict?}], diagnosis?, nextActions? }
// 质量门禁（任何一条不过就整份拒绝，原来的快照原样保留）：周格式合法；数字必须有限且非负，缺失是 null 不是 0；漏斗 key 不重复；
// 数量 / 长度 / 体积有上限；文字脱敏（@昵称、头像图片）；作品链接不能是作者主页。
// 「帖子 ↔ 选题」的关联（回填）：用户确认的存在帖子上（topicId），AI 的工具面里没有 link / unlink / delete，只有面板 panel/grant。
import { createJsonStore } from './jsonstore.mjs'
import { PLATFORM_IDS } from './platforms.mjs'
import { redactionCheck, isProfileUrl } from './insight.mjs'
import { snapshotTopics } from './topics.mjs'
import { linkIndex, resolveLink } from './links.mjs'

const MAX_WEEKS = 26
const MAX_STAGES = 8, MAX_GUARDRAILS = 8, MAX_POSTS = 50, MAX_METRIC_KEYS = 12, MAX_ACTIONS = 10
const MAX_TEXT = 2000, MAX_BYTES = 1024 * 1024
const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }

const store = createJsonStore({
  name: 'assistant-metrics',
  empty: () => ({ schema: 1, version: 0, weeks: [] }),
  validate: (db) => { if (db.schema !== 1 || !Array.isArray(db.weeks)) fail('自媒体助手账号数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
})
const view = (x) => JSON.parse(JSON.stringify(x))
const norm = (url) => { try { const u = new URL(url); u.hash = ''; if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, ''); return u.href } catch { return url } }
const sameKey = (a, b) => a.week === b.week && (a.platform ?? '') === (b.platform ?? '')
const WEEK = /^\d{4}-W\d{2}$/

// ── 质量门禁：收集所有问题，一次说出来 ──
function validateSnapshot(args, { allowed }) {
  const errs = []
  const e = (m) => { if (errs.length < 8) errs.push(m) }
  for (const k of Object.keys(args)) if (!allowed.includes(k)) e(`未授权字段：${k}`)
  if (typeof args.week !== 'string' || !WEEK.test(args.week)) e('周需为 2026-W31 这样的格式')
  const platform = args.platform === undefined || args.platform === '' ? '' : args.platform
  if (platform !== '' && !PLATFORM_IDS.includes(platform)) e('平台不是已知的平台 id（不填 = 全部平台合计）')
  const text = (v, label, max, multiline = false) => {
    if (typeof v !== 'string') { e(`${label}需为文本`); return '' }
    const s = v.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, multiline ? '' : ' ').trim()
    if (s.length > max) { e(`${label}过长（最多 ${max} 个字符）`); return '' }
    return s
  }
  const num = (v, label) => {
    if (v === undefined || v === null) return null
    if (typeof v !== 'number') { e(`${label}需为数字（缺失写 null，不要写 0 或文字）`); return null }
    if (!Number.isFinite(v) || v < 0) { e(`${label}必须是有限且非负的数字`); return null }
    return v
  }
  const headline = (() => {
    const h = args.headline
    if (h === undefined) return undefined
    if (!h || typeof h !== 'object' || Array.isArray(h)) { e('headline 需为 { label, value, prev? }'); return undefined }
    return { ...(h.label !== undefined ? { label: text(h.label, 'headline.label', 40) } : {}), value: num(h.value, 'headline.value'), prev: num(h.prev, 'headline.prev') }
  })()
  const series = (list, name, max) => {
    if (list === undefined) return []
    if (!Array.isArray(list)) { e(`${name} 需为数组`); return [] }
    if (list.length > max) e(`${name} 最多 ${max} 个`)
    const keys = new Set()
    return list.slice(0, max).map((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) { e(`${name}[${i}] 需为对象`); return null }
      const key = typeof x.key === 'string' && /^[A-Za-z][\w-]{0,23}$/.test(x.key) ? x.key : (e(`${name}[${i}].key 需为字母开头的 1–24 位字母 / 数字 / 下划线 / 连字符`), '')
      if (key && keys.has(key)) e(`${name} 里 key 重复：${key}`)
      keys.add(key)
      return { key, ...(x.label !== undefined ? { label: text(x.label, `${name}[${i}].label`, 40) } : {}), value: num(x.value, `${name}[${i}].value`), ...(x.target !== undefined ? { target: num(x.target, `${name}[${i}].target`) } : {}), ...(x.unit !== undefined ? { unit: text(x.unit, `${name}[${i}].unit`, 8) } : {}) }
    }).filter(Boolean)
  }
  const stages = series(args.stages, 'stages', MAX_STAGES)
  const guardrails = series(args.guardrails, 'guardrails', MAX_GUARDRAILS)
  const urls = [], texts = []
  const posts = (() => {
    if (args.posts === undefined) return []
    if (!Array.isArray(args.posts)) { e('posts 需为数组'); return [] }
    if (args.posts.length > MAX_POSTS) e(`posts 最多 ${MAX_POSTS} 条`)
    return args.posts.slice(0, MAX_POSTS).map((p, i) => {
      if (!p || typeof p !== 'object' || Array.isArray(p)) { e(`posts[${i}] 需为对象`); return null }
      for (const k of Object.keys(p)) if (!['title', 'url', 'platform', 'metrics', 'verdict', 'suggestTopicId'].includes(k)) e(`posts[${i}] 未授权字段：${k}`)
      const title = typeof p.title === 'string' ? text(p.title, `posts[${i}].title`, 120) : ''
      if (!title) e(`posts[${i}] 缺标题（1–120 个字符）`)
      texts.push(title)
      let url
      if (p.url !== undefined && p.url !== '') {
        const raw = typeof p.url === 'string' ? p.url.trim() : ''
        let u
        try { u = new URL(raw) } catch { u = null }
        if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || raw.length > 500) e(`posts[${i}].url 链接无效：需为不带账号密码的 http(s) 网址`)
        else if (isProfileUrl(raw)) e(`posts[${i}].url 是作者个人主页链接：只放帖子本身的链接`)
        else { url = raw; urls.push(raw) }
      }
      const pPlatform = p.platform === undefined || p.platform === '' ? '' : p.platform
      if (pPlatform !== '' && !PLATFORM_IDS.includes(pPlatform)) e(`posts[${i}].platform 不是已知的平台 id`)
      const metrics = {}
      if (p.metrics !== undefined) {
        if (!p.metrics || typeof p.metrics !== 'object' || Array.isArray(p.metrics)) e(`posts[${i}].metrics 需为对象`)
        else {
          const ks = Object.keys(p.metrics)
          if (ks.length > MAX_METRIC_KEYS) e(`posts[${i}].metrics 最多 ${MAX_METRIC_KEYS} 个指标`)
          for (const k of ks.slice(0, MAX_METRIC_KEYS)) { if (!/^[a-z][a-zA-Z0-9_]{0,23}$/.test(k)) e(`posts[${i}] 指标名无效：${k.slice(0, 20)}（小写字母开头的 1–24 位字母 / 数字 / 下划线）`); else metrics[k] = num(p.metrics[k], `posts[${i}].metrics.${k}`) }
        }
      }
      const verdict = p.verdict === undefined ? '' : text(p.verdict, `posts[${i}].verdict`, 16)
      texts.push(verdict)
      const suggest = typeof p.suggestTopicId === 'string' && /^t_[0-9a-f]{8}$/.test(p.suggestTopicId) ? p.suggestTopicId : undefined
      return { title, ...(url ? { url } : {}), ...(pPlatform ? { platform: pPlatform } : {}), metrics, ...(verdict ? { verdict } : {}), ...(suggest ? { suggestTopicId: suggest } : {}) }
    }).filter(Boolean)
  })()
  let diagnosis
  if (args.diagnosis !== undefined) { diagnosis = text(args.diagnosis, 'diagnosis', MAX_TEXT, true); texts.push(diagnosis) }
  let nextActions
  if (args.nextActions !== undefined) {
    if (!Array.isArray(args.nextActions)) e('nextActions 需为文本数组')
    else {
      if (args.nextActions.length > MAX_ACTIONS) e(`nextActions 最多 ${MAX_ACTIONS} 条`)
      nextActions = args.nextActions.slice(0, MAX_ACTIONS).map((a, i) => text(a, `nextActions[${i}]`, 200, true)).filter(Boolean)
      texts.push(...nextActions)
    }
  }
  try { redactionCheck(texts.join('\n'), urls) } catch (x) { e(x.message) }
  if (errs.length) fail('账号数据没通过质量门禁，整份未导入：' + errs.join('；'))
  const snapshot = { week: args.week, platform, ...(headline ? { headline } : {}), stages, guardrails, posts, ...(diagnosis ? { diagnosis } : {}), ...(nextActions?.length ? { nextActions } : {}) }
  if (Buffer.byteLength(JSON.stringify(snapshot)) > MAX_BYTES) fail('账号数据没通过质量门禁，整份未导入：体积超过 1MB')
  return snapshot
}

const summary = (w) => ({ week: w.week, platform: w.platform ?? '', ...(w.headline ? { headline: w.headline } : {}), posts: w.posts.length, hasReview: !!(w.diagnosis || w.nextActions?.length) })

// ── AI 工具 desk_metrics ──
export async function metricsTool(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('参数需为对象')
  switch (args.action) {
    case 'list': {
      const db = await store.read()
      return { weeks: [...db.weeks].sort((a, b) => (a.week < b.week ? 1 : a.week > b.week ? -1 : 0)).map(summary) }
    }
    case 'get': {
      if (typeof args.week !== 'string' || !WEEK.test(args.week)) fail('周需为 2026-W31 这样的格式')
      const db = await store.read()
      const w = db.weeks.find((x) => sameKey(x, { week: args.week, platform: args.platform ?? '' }))
      if (!w) fail('没有这一周的账号数据：' + args.week)
      const idx = await linkIndex()
      return { snapshot: { ...view(w), posts: w.posts.map((p) => ({ ...view(p), link: resolveLink(p, idx) })) } }
    }
    case 'import': {
      const snap = validateSnapshot(args, { allowed: ['action', 'week', 'platform', 'headline', 'stages', 'guardrails', 'posts', 'diagnosis', 'nextActions'] })
      const t = new Date().toISOString()
      return store.mutate((db) => {
        const i = db.weeks.findIndex((x) => sameKey(x, snap))
        const old = i >= 0 ? db.weeks[i] : null
        // 同一周再导入：用户确认过的关联（topicId）和「别自动关联」标记按链接或标题带回来
        if (old) snap.posts.forEach((p) => {
          const o = old.posts.find((x) => (p.url && x.url && norm(x.url) === norm(p.url))) ?? old.posts.find((x) => x.title.trim().toLowerCase() === p.title.trim().toLowerCase())
          if (o?.topicId) p.topicId = o.topicId
          if (o?.autoOff) p.autoOff = true
        })
        const next = { ...snap, importedAt: old?.importedAt ?? t, updatedAt: t }
        if (i >= 0) db.weeks[i] = next; else db.weeks.push(next)
        db.weeks.sort((a, b) => (a.week < b.week ? 1 : a.week > b.week ? -1 : 0))
        const dropped = Math.max(0, db.weeks.length - MAX_WEEKS)
        if (dropped) db.weeks.length = MAX_WEEKS
        return { week: snap.week, platform: snap.platform, posts: snap.posts.length, stages: snap.stages.length, replaced: !!old, dropped }
      })
    }
    case 'note': {
      if (typeof args.week !== 'string' || !WEEK.test(args.week)) fail('周需为 2026-W31 这样的格式')
      if (args.diagnosis === undefined && args.nextActions === undefined) fail('note 需要 diagnosis 或 nextActions（至少一个）')
      const probe = validateSnapshot({ week: args.week, platform: args.platform, diagnosis: args.diagnosis, nextActions: args.nextActions }, { allowed: ['week', 'platform', 'diagnosis', 'nextActions'] })
      return store.mutate((db) => {
        const w = db.weeks.find((x) => sameKey(x, { week: args.week, platform: args.platform ?? '' }))
        if (!w) fail('没有这一周的账号数据：' + args.week + '（先 import）')
        if (args.diagnosis !== undefined) { if (probe.diagnosis) w.diagnosis = probe.diagnosis; else delete w.diagnosis }
        if (args.nextActions !== undefined) { if (probe.nextActions) w.nextActions = probe.nextActions; else delete w.nextActions }
        w.updatedAt = new Date().toISOString()
        return { week: w.week, platform: w.platform ?? '' }
      })
    }
    default: fail('未知 action：' + String(args.action) + '（可用：import / list / get / note）')
  }
}

// ── 面板专属：删除某周、确认 / 解除「帖子 ↔ 选题」的关联 ──
export async function metricsGrant(params) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  if (!['delete', 'link', 'unlink'].includes(params.action)) fail('未知操作：' + String(params.action))
  if (typeof params.week !== 'string' || !WEEK.test(params.week)) fail('周需为 2026-W31 这样的格式')
  const key = { week: params.week, platform: params.platform ?? '' }
  if (params.action === 'link') {
    if (typeof params.topicId !== 'string' || !(await snapshotTopics()).some((t) => t.id === params.topicId)) fail('没有这个选题：' + String(params.topicId))
  }
  return store.mutate((db) => {
    const i = db.weeks.findIndex((x) => sameKey(x, key))
    if (i < 0) fail('没有这一周的账号数据：' + params.week)
    if (params.action === 'delete') { db.weeks.splice(i, 1); return { ok: true } }
    const post = db.weeks[i].posts[params.index]
    if (!Number.isInteger(params.index) || !post) fail('没有这条作品：' + String(params.index))
    if (params.action === 'link') { post.topicId = params.topicId; delete post.autoOff }
    else { delete post.topicId; post.autoOff = true }
    db.weeks[i].updatedAt = new Date().toISOString()
    return { ok: true }
  })
}

// ── 备份：导出快照 / 合并导入（lib/backup.mjs 用；逐份走同一道质量门禁）──
export async function snapshotMetrics() { return view((await store.read()).weeks) }
export async function importMetrics(list) {
  if (!Array.isArray(list)) throw new Error('账号数据不是数组')
  return store.mutate((db) => {
    let added = 0, skipped = 0
    for (const x of list) {
      try {
        if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('不是对象')
        const snap = validateSnapshot({ week: x.week, platform: x.platform, headline: x.headline, stages: x.stages, guardrails: x.guardrails, posts: (x.posts || []).map((p) => (p && typeof p === 'object' ? { title: p.title, url: p.url, platform: p.platform, metrics: p.metrics, verdict: p.verdict, suggestTopicId: p.suggestTopicId } : p)), diagnosis: x.diagnosis, nextActions: x.nextActions }, { allowed: ['week', 'platform', 'headline', 'stages', 'guardrails', 'posts', 'diagnosis', 'nextActions'] })
        if (db.weeks.some((y) => sameKey(y, snap))) throw new Error('已有')
        // 用户确认的关联带回来（选题 id 在本机不存在时，面板上就只是个没有对应选题的帖子，不报错）
        ;(x.posts || []).forEach((p, i) => { if (snap.posts[i] && p && typeof p.topicId === 'string' && /^t_[0-9a-f]{8}$/.test(p.topicId)) snap.posts[i].topicId = p.topicId; if (snap.posts[i] && p?.autoOff === true) snap.posts[i].autoOff = true })
        const t = new Date().toISOString()
        db.weeks.push({ ...snap, importedAt: typeof x.importedAt === 'string' ? x.importedAt : t, updatedAt: t })
        added++
      } catch { skipped++ }
    }
    db.weeks.sort((a, b) => (a.week < b.week ? 1 : a.week > b.week ? -1 : 0))
    if (db.weeks.length > MAX_WEEKS) db.weeks.length = MAX_WEEKS
    return { added, skipped }
  })
}
