// 归档为文件（W2）：在用户授权的导出文件夹里**只新建**文件，永远不覆盖、不修改用户已有的文件。
//   <导出文件夹>/自媒体助手/洞察/<日期>-<标题>.md          某份洞察报告
//   <导出文件夹>/自媒体助手/已发作品/<日期>-<平台>-<标题>.md  某张已发布的卡片（有账号数据时附上）
//   <导出文件夹>/自媒体助手/选题/<时间>-选题.md             当前全部选题（按状态分组）
//   <导出文件夹>/自媒体助手/账号数据/<周编号>.md            某一周的账号数据（含 AI 写的复盘）
// 重名自动加序号（-2、-3…）；「自媒体助手」和各类别子文件夹如果是软链接就拒；文件名清洗后写不出这个文件夹。
// 全部由用户在面板里点击触发（panel/grant）；导出文件夹放在知识库的子文件夹里，desk_kb 就能搜到这些文件。
import fs from 'node:fs'
import path from 'node:path'
import { openWriteRoot } from './writeroot.mjs'
import { topicsMd, metricsMd } from './backup.mjs'
import { snapshotTopics } from './topics.mjs'
import { insightTool } from './insight.mjs'
import { metricsTool } from './metrics.mjs'
import { dataIndex } from './review.mjs'
import { list } from './store.mjs'

const FOLDER = '自媒体助手'
const fail = (msg) => { throw new Error(msg) }
const pad = (n) => String(n).padStart(2, '0')
const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
const slug = (s) => String(s).replace(/[^\w一-鿿-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'untitled'

/** opts.templates：() => 用户自定义洞察报告模板（读报告时用） */
export function createArchive(config, clock = () => new Date(), opts = {}) {
  const wr = openWriteRoot(config)

  /** 逐级确认是普通文件夹（不是软链接）；不存在就新建 */
  function ensureDir(p) {
    let st
    try { st = fs.lstatSync(p) } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (st) { if (st.isSymbolicLink() || !st.isDirectory()) fail(`${path.basename(p)} 不是普通文件夹（可能是软链接），为安全起见不写入`); return }
    fs.mkdirSync(p, { mode: 0o700 })
  }
  /** 写一个新文件：重名加序号，flag 'wx' 保证绝不覆盖 */
  function writeNew(category, base, text) {
    const root = wr.guard()
    const top = path.join(root, FOLDER), dir = path.join(top, category)
    ensureDir(top); ensureDir(dir)
    for (let i = 1; i <= 99; i++) {
      const name = i === 1 ? `${base}.md` : `${base}-${i}.md`
      try { fs.writeFileSync(path.join(dir, name), text, { flag: 'wx', mode: 0o600 }); return { file: `${FOLDER}/${category}/${name}` } } catch (e) { if (e.code !== 'EEXIST') throw e }
    }
    fail('同名文件太多（超过 99 个），请先整理导出文件夹')
  }

  async function archiveInsight(id) {
    wr.guard()
    const r = (await insightTool({ action: 'get', id }, opts.templates ? opts.templates() : [])).report
    const src = (r.sources ?? []).map((s) => `- ${s.url}${s.note ? '（' + s.note + '）' : ''}`)
    const text = `# ${r.title}\n\n> ${r.kind}${r.subject ? ' · ' + r.subject : ''} · ${String(r.updatedAt).slice(0, 10)}\n\n${src.length ? '来源：\n' + src.join('\n') + '\n\n' : ''}${r.body}\n`
    return writeNew('洞察', `${String(r.updatedAt).slice(0, 10)}-${slug(r.title)}`, text)
  }

  async function archivePost({ batchId, platform }) {
    wr.guard()
    const b = list({ batchId, includeArchived: true }).batch
    if (!b) fail('没有这个批次：' + String(batchId))
    const c = b.cards.find((x) => x.platform === platform)
    if (!c) fail('这个批次里没有这张卡片：' + String(platform))
    if (c.status !== 'published') fail('只有已发布的卡片能归档为文件')
    const d = (await dataIndex()).cards[`${batchId}:${platform}`]
    const lines = [`# ${c.title || c.name}`, '', `- 平台：${c.name}`, `- 批次：${b.title}`, ...(c.publishedAt ? [`- 发布时间：${c.publishedAt}`] : []), ...(c.publishedUrl ? [`- 链接：${c.publishedUrl}`] : []), '', '## 正文', '', c.body || '（无）', '']
    if (c.tags?.length) lines.push('## 标签', '', c.tags.join(' '), '')
    if (c.claims?.length) lines.push('## 出处', '', ...c.claims.map((x) => `- ${x.text}：${x.source || '待核实（无出处）'}`), '')
    if (d) lines.push(`## 数据（${d.week}）`, '', `- 播放 ${d.views ?? '—'} · 收藏 ${d.saves ?? '—'} · 关注 ${d.follows ?? '—'}${d.verdict ? ' · ' + d.verdict : ''}`, '')
    const date = String(c.publishedAt || clock().toISOString()).slice(0, 10)
    return writeNew('已发作品', `${date}-${platform}-${slug(c.title || c.name)}`, lines.join('\n'))
  }

  async function exportTopics() {
    wr.guard()
    return writeNew('选题', `${stamp(clock())}-选题`, topicsMd(await snapshotTopics()))
  }

  async function exportWeek({ week, platform }) {
    wr.guard()
    const s = (await metricsTool({ action: 'get', week, ...(platform ? { platform } : {}) })).snapshot
    return writeNew('账号数据', `${week}${platform ? '-' + platform : ''}`, metricsMd([s]))
  }

  return { configured: wr.configured, archiveInsight, archivePost, exportTopics, exportWeek }
}
