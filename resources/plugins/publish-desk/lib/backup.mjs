// 导出 / 导入备份。数据默认只存在应用数据目录里（用户看不见、换电脑会丢）；用户可以可选地授权一个「可读写」的导出文件夹
// （plugin.json 的 config.fields 里的 export），把选题 / 热点 / 洞察导成：
//   <导出文件夹>/自媒体助手-导出-<YYYYMMDD-HHMMSS>/{assistant-export.json, topics.md, hot.md, metrics.md, insights/<id>-<标题>.md}
// JSON 是可再导入的完整数据，Markdown 是给人读的。导入只合并：不覆盖、不删除已有数据，每条走与 AI 写入同一套校验。
//
// 守卡：只在授权文件夹里新建「导出子文件夹」（不覆盖已有、不跟软链）；授权目录被换成别的目录就拒；导入只认导出列表里的文件夹名。
import fs from 'node:fs'
import path from 'node:path'
import { snapshotTopics, importTopics } from './topics.mjs'
import { snapshotHot, importHot } from './hot.mjs'
import { snapshotInsights, importInsights } from './insight.mjs'
import { snapshotMetrics, importMetrics } from './metrics.mjs'
import { openWriteRoot, NOT_CONFIGURED } from './writeroot.mjs'

const PREFIX = '自媒体助手-导出-'
const NAME_RE = /^自媒体助手-导出-\d{8}-\d{6}(-\d+)?$/
const FILE = 'assistant-export.json'
const MAX_IMPORT = 16 * 1024 * 1024
const fail = (msg) => { throw new Error(msg) }

const STATUS_LABEL = { proposed: '待你拍板', adopted: '已采纳', refs: '找参考', breakdown: '拆解中', writing: '写作中', published: '已发', dropped: '放弃' }
const pad = (n) => String(n).padStart(2, '0')
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
const slug = (s) => String(s).replace(/[^\w一-鿿-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'report'

export function topicsMd(topics) {
  const out = ['# 选题', '']
  for (const [st, label] of Object.entries(STATUS_LABEL)) {
    const L = topics.filter((x) => x.status === st)
    if (!L.length) continue
    out.push(`## ${label}（${L.length}）`, '')
    for (const x of L) {
      out.push(`### ${x.title}`)
      if (x.line) out.push(`- 分类：${x.line}`)
      if (x.estMinutes) out.push(`- 预估：${x.estMinutes} 分钟`)
      if (x.hook) out.push(`- 钩子：${x.hook}`)
      if (x.angle) out.push(`- 角度：${x.angle}`)
      if (x.diff) out.push(`- 差异点：${x.diff}`)
      for (const r of x.refs ?? []) out.push(`- 对标：${r.url}${r.note ? '（' + r.note + '）' : ''}`)
      if (x.note) out.push('', x.note)
      out.push('')
    }
  }
  return out.join('\n')
}
export function metricsMd(weeks) {
  const out = ['# 账号数据', '']
  for (const w of weeks) {
    out.push(`## ${w.week}${w.platform ? ' · ' + w.platform : ''}`)
    if (w.headline) out.push(`- ${w.headline.label ?? '北极星'}：${w.headline.value ?? '—'}（上周 ${w.headline.prev ?? '—'}）`)
    for (const s of w.stages) out.push(`- ${s.key}${s.label ? ' ' + s.label : ''}：${s.value ?? '—'}${s.unit ?? ''}${s.target !== undefined && s.target !== null ? `（目标 ${s.target}${s.unit ?? ''}）` : ''}`)
    for (const p of w.posts) out.push(`- 作品「${p.title}」：${Object.entries(p.metrics).map(([k, v]) => `${k} ${v ?? '—'}`).join(' · ')}${p.verdict ? ' · ' + p.verdict : ''}`)
    if (w.diagnosis) out.push('', w.diagnosis)
    for (const a of w.nextActions ?? []) out.push(`- 下周：${a}`)
    out.push('')
  }
  return out.join('\n')
}
function hotMd(hot) {
  const out = ['# 热点', '']
  if (hot.domains?.length) out.push('关注域：' + hot.domains.map((d) => d.name).join('、'), '')
  for (const x of hot.items) {
    out.push(`## ${x.title}`)
    if (x.summary) out.push(x.summary)
    for (const s of x.sources) out.push(`- ${s.url}${s.note ? '（' + s.note + '）' : ''}`)
    out.push('')
  }
  return out.join('\n')
}

/** opts.templates：() => 用户自定义洞察报告模板（导入时按它校验自定义类型的报告） */
export function createBackup(config, clock = () => new Date(), opts = {}) {
  const wr = openWriteRoot(config)
  const configured = wr.configured
  const put = (file, text) => fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 })

  async function exportAll() {
    const root = wr.guard()
    const [topics, hot, insights, metrics] = await Promise.all([snapshotTopics(), snapshotHot(), snapshotInsights(), snapshotMetrics()])
    const now = clock(), base = PREFIX + stamp(now)
    let name = base, dir
    for (let i = 1; i <= 99; i++) {
      name = i === 1 ? base : `${base}-${i}`
      dir = path.join(root, name)
      try { fs.mkdirSync(dir, { mode: 0o700 }); break } catch (e) { if (e.code !== 'EEXIST' || i === 99) throw e }
    }
    const files = []
    const write = (rel, text) => { put(path.join(dir, rel), text); files.push(rel) }
    write(FILE, JSON.stringify({ schema: 1, app: 'eas-term-social-assistant', exportedAt: now.toISOString(), topics, hot, insights, metrics }, null, 2))
    write('topics.md', topicsMd(topics)); write('hot.md', hotMd(hot)); write('metrics.md', metricsMd(metrics))
    if (insights.length) {
      fs.mkdirSync(path.join(dir, 'insights'), { mode: 0o700 })
      for (const r of insights) write(`insights/${r.id}-${slug(r.title)}.md`, `# ${r.title}\n\n> ${r.kind === 'trend' ? '风向' : '主题深挖'} · ${String(r.updatedAt).slice(0, 10)}\n\n${r.body}\n`)
    }
    return { folder: name, files, counts: { topics: topics.length, hot: hot.items.length, insights: insights.length, metrics: metrics.length } }
  }

  async function list() {
    const root = wr.guard()
    const names = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.isSymbolicLink() && NAME_RE.test(e.name))
      .filter((e) => { try { const st = fs.lstatSync(path.join(root, e.name, FILE)); return st.isFile() && !st.isSymbolicLink() } catch { return false } })
      .map((e) => e.name).sort().reverse().slice(0, 10)
    return { exports: names.map((name) => ({ name })) }
  }

  async function importFrom(name) {
    const root = wr.guard()
    const known = (await list()).exports.map((x) => x.name)
    if (typeof name !== 'string' || !known.includes(name)) fail('没有这个导出：' + String(name).slice(0, 80))
    const file = path.join(root, name, FILE)
    const st = fs.lstatSync(file)
    if (st.size > MAX_IMPORT || st.nlink !== 1) fail('导出文件过大或是多硬链接文件，未导入')
    let j
    try { j = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { fail('导出文件损坏（不是有效的 JSON），未导入') }
    if (!j || typeof j !== 'object' || j.schema !== 1) fail('导出文件版本不支持（schema 不是 1），未导入')
    const arr = (v) => (Array.isArray(v) ? v : [])
    return {
      topics: await importTopics(arr(j.topics)),
      hot: await importHot({ items: arr(j.hot?.items), domains: j.hot?.domains }),
      insights: await importInsights(arr(j.insights), opts.templates ? opts.templates() : []),
      metrics: await importMetrics(arr(j.metrics))
    }
  }

  return { configured, exportAll, list, importFrom }
}
