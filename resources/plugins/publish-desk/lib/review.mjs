// 复盘（自媒体助手 P3）：desk_review 只读聚合——按周 / 按选题把账号数据摆清楚，**不下结论**（诊断文字是 AI 用 desk_metrics note 存的，
// 选题怎么定是用户和 AI 的事）。同一个帖子出现在多周的快照里时只取最新一周的数据（同一链接或同一标题算同一个帖子）。
import { snapshotMetrics } from './metrics.mjs'
import { snapshotTopics } from './topics.mjs'
import { linkIndex, resolveLink, norm } from './links.mjs'

const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }
const WEEK = /^\d{4}-W\d{2}$/
const round = (v, d) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d)
const ratio = (a, b) => (a === null || a === undefined || !b ? null : round(a / b * 100, 2))
const sum = (xs) => { const v = xs.filter((x) => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null }
const postKey = (p) => (p.url ? 'u:' + norm(p.url) : 't:' + p.title.trim().toLowerCase())
const byWeekDesc = (a, b) => (a.week < b.week ? 1 : a.week > b.week ? -1 : 0)

/** 每个帖子取最新一周的数据：{ key, week, post } */
function latestPosts(weeks) {
  const seen = new Map()
  for (const w of [...weeks].sort(byWeekDesc)) for (const p of w.posts) { const k = postKey(p); if (!seen.has(k)) seen.set(k, { key: k, week: w.week, post: p }) }
  return [...seen.values()]
}
const row = (p) => ({ title: p.title, ...(p.url ? { url: p.url } : {}), ...(p.verdict ? { verdict: p.verdict } : {}), views: p.metrics.views ?? null, saves: p.metrics.saves ?? null, follows: p.metrics.follows ?? null, saveRate: ratio(p.metrics.saves, p.metrics.views), followRate: ratio(p.metrics.follows, p.metrics.views) })

/** 给面板用：卡片数据（按 批次:平台）和选题数据（按选题 id） */
export async function dataIndex() {
  const [weeks, idx] = await Promise.all([snapshotMetrics(), linkIndex()])
  const cards = {}, topics = {}
  const bucket = {}
  for (const { week, post } of latestPosts(weeks)) {
    const m = post.url ? idx.byUrl.get(norm(post.url)) : null
    if (m) cards[`${m.batchId}:${m.platform}`] = { week, ...row(post) }
    const link = resolveLink(post, idx)
    if (link?.topicId) (bucket[link.topicId] ??= []).push(post)
  }
  for (const [id, ps] of Object.entries(bucket)) topics[id] = { posts: ps.length, views: sum(ps.map((p) => p.metrics.views)), saves: sum(ps.map((p) => p.metrics.saves)), follows: sum(ps.map((p) => p.metrics.follows)) }
  return { cards, topics }
}

const status = (value, target) => (target === null || target === undefined ? 'no-target' : value === null || value === undefined ? 'unknown' : value >= target ? 'met' : 'below')
const seriesRows = (list) => (list ?? []).map((s) => ({ key: s.key, ...(s.label ? { label: s.label } : {}), value: s.value ?? null, ...(s.target !== undefined ? { target: s.target } : {}), ...(s.unit ? { unit: s.unit } : {}), status: status(s.value, s.target) }))

export async function reviewTool(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('参数需为对象')
  if (args.action !== undefined && args.action !== 'review') fail('未知 action：' + String(args.action))
  for (const k of Object.keys(args)) if (!['action', 'by', 'week', 'platform', 'weeks'].includes(k)) fail(`未授权字段：${k}`)
  if (args.by !== 'week' && args.by !== 'topic') fail('by 需为 week（按周）或 topic（按选题）')
  const weeks = await snapshotMetrics()
  if (!weeks.length) fail('还没有账号数据：先让用户把平台官方导出文件交给你，整理成周快照后用 desk_metrics import 导入。')
  const platform = args.platform ?? ''
  if (args.by === 'topic') {
    const [idx, topics] = await Promise.all([linkIndex(), snapshotTopics()])
    const groups = new Map(); let unlinked = 0
    for (const { post } of latestPosts(weeks)) {
      const link = resolveLink(post, idx)
      if (!link?.topicId) { unlinked++; continue }
      if (!groups.has(link.topicId)) groups.set(link.topicId, [])
      groups.get(link.topicId).push(post)
    }
    const rows = [...groups.entries()].map(([topicId, ps]) => {
      const t = topics.find((x) => x.id === topicId)
      const views = sum(ps.map((p) => p.metrics.views)), saves = sum(ps.map((p) => p.metrics.saves)), follows = sum(ps.map((p) => p.metrics.follows))
      return { topicId, title: t?.title ?? topicId, ...(t ? { status: t.status } : {}), posts: ps.length, views, saves, follows, saveRate: ratio(saves, views), followRate: ratio(follows, views) }
    }).sort((a, b) => (b.saveRate ?? -1) - (a.saveRate ?? -1) || (b.views ?? 0) - (a.views ?? 0))
    return { topics: rows, unlinked }
  }
  if (args.week !== undefined && (typeof args.week !== 'string' || !WEEK.test(args.week))) fail('周需为 2026-W31 这样的格式')
  const mine = weeks.filter((w) => (w.platform ?? '') === platform).sort(byWeekDesc)
  const cur = args.week ? mine.find((w) => w.week === args.week) : mine[0]
  if (!cur) fail('没有这一周的账号数据：' + (args.week ?? '（该平台没有任何周）'))
  const n = Number.isInteger(args.weeks) ? Math.min(Math.max(args.weeks, 1), 26) : 8
  const h = cur.headline
  const diff = h && h.value !== null && h.prev !== null && h.prev !== undefined ? round(h.value - h.prev, 4) : null
  return {
    week: cur.week, platform,
    ...(h ? { headline: { ...(h.label ? { label: h.label } : {}), value: h.value ?? null, prev: h.prev ?? null, diff, pct: diff !== null && h.prev ? round(diff / h.prev * 100, 1) : null } } : {}),
    stages: seriesRows(cur.stages), guardrails: seriesRows(cur.guardrails),
    series: mine.slice(0, n).reverse().map((w) => ({ week: w.week, value: w.headline?.value ?? null })),
    posts: [...cur.posts].map(row).sort((a, b) => (b.views ?? -1) - (a.views ?? -1)),
    ...(cur.diagnosis ? { diagnosis: cur.diagnosis } : {}), ...(cur.nextActions?.length ? { nextActions: cur.nextActions } : {})
  }
}
