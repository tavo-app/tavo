// 选题（自媒体助手 P2）。存在 assistant-topics.json（与批次 / 词库的 publish-desk.json 分文件，见 jsonstore.mjs）。
//
// 谁能做什么（工具面强制，不是密码学隔离）：
//   · AI（desk_topic）：propose 新选题（一律「待你拍板」）、改字段、link 对标 / 差异点、从知识库 import_kb（同样只进「待你拍板」）、
//     采纳之后推进工作阶段（找参考 / 拆解 / 写作，前后都行）。
//   · 用户（面板 panel/grant，宿主注入 by=面板会话）：采纳 / 放弃 / 恢复 / 推进到已发 / 关联发布批次 / 手改 / 直接新建（热点做成选题）。
// 「采纳」「放弃」「标已发」是用户的决定，AI 这边的任何参数组合都碰不到。
// 阶段闭环（2026-11-02）：用户在面板点「采纳 / 开始找参考 / 进入拆解 / 开始写作」，宿主把一条消息发给对话，AI 干这一阶段的活，
// 用 desk_topic stage_result 把**候选**写回（只写候选：不改阶段、不替用户勾选）；用户在面板勾选（panel/grant select），
// 点下一步（advance）时勾选的内容沉淀成 picks、带链接的并进对标链接，候选清空——下一阶段的消息和 AI 的 list 都读得到用户的选择。
import { randomBytes } from 'node:crypto'
import { createJsonStore } from './jsonstore.mjs'

const MAX_TOPICS = 300
const STATUSES = ['proposed', 'adopted', 'refs', 'breakdown', 'writing', 'published', 'dropped']
const WORK = ['adopted', 'refs', 'breakdown', 'writing']
const NEXT = { adopted: 'refs', refs: 'breakdown', breakdown: 'writing' }
const STAGES = ['refs', 'breakdown', 'writing']
const CAND_MAX = 10
const fail = (message, code = 'INVALID_INPUT') => { throw Object.assign(new Error(message), { code }) }

const store = createJsonStore({
  name: 'assistant-topics',
  empty: () => ({ schema: 1, version: 0, topics: [] }),
  validate: (db) => { if (db.schema !== 1 || !Array.isArray(db.topics)) fail('自媒体助手选题数据损坏（未覆盖原文件）', 'CORRUPT_DATA') }
})

// ── 字段清洗 ──
// 去控制字符（多行字段保留换行）→ trim；空串视为没给
function clean(v, label, max, multiline = false) {
  if (typeof v !== 'string') fail(`${label}需为文本`)
  let s = v.replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, multiline ? '' : ' ').trim()
  if (s.length > max) fail(`${label}过长（最多 ${max} 个字符）`)
  return s
}
function cleanTitle(v) {
  const s = typeof v === 'string' ? clean(v, '标题', 120) : ''
  if (!s) fail('标题需为 1–120 个字符')
  return s
}
function cleanMinutes(v) {
  if (!Number.isInteger(v) || v < 1 || v > 1440) fail('预估分钟需为 1–1440 的整数')
  return v
}
function cleanWeek(v) {
  if (typeof v !== 'string' || !/^\d{4}-W\d{2}$/.test(v)) fail('周需为 2026-W37 这样的格式')
  return v
}
function cleanRefs(v) {
  if (!Array.isArray(v)) fail('refs 需为数组')
  if (v.length > 5) fail('对标链接最多 5 条')
  const out = [], seen = new Set()
  for (const r of v) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail('对标链接格式无效：需为 { url, note? }')
    const url = typeof r.url === 'string' ? r.url.trim() : ''
    let u
    try { u = new URL(url) } catch { fail('对标链接无效：需为 http(s) 网址') }
    if (url.length > 500 || !/^https?:$/.test(u.protocol) || u.username || u.password) fail('对标链接无效：需为不带账号密码的 http(s) 网址（最长 500 字符）')
    if (seen.has(url)) continue
    seen.add(url)
    const note = r.note === undefined ? '' : clean(r.note, '对标备注', 100)
    out.push(note ? { url, note } : { url })
  }
  return out
}

/** 候选：{ text（必填，≤600）, url?（http(s)）, note?（≤120）}，1–10 条；id 由插件按顺序发（c1…），AI 不能指定 */
function cleanCandidates(v) {
  if (!Array.isArray(v) || v.length < 1 || v.length > CAND_MAX) fail(`候选需 1–${CAND_MAX} 条`)
  return v.map((c, i) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) fail('候选格式无效：需为 { text, url?, note? }')
    for (const k of Object.keys(c)) if (!['text', 'url', 'note'].includes(k)) fail(`候选含未授权字段：${k}`)
    const text = typeof c.text === 'string' ? clean(c.text, '候选正文', 1500, true) : ''
    if (!text) fail('候选正文不能为空')
    const out = { id: 'c' + (i + 1), text }
    if (c.url !== undefined) out.url = cleanRefs([{ url: c.url }])[0].url
    if (c.note !== undefined) { const n = clean(c.note, '候选备注', 120); if (n) out.note = n }
    return out
  })
}
const pickOf = (c) => ({ text: c.text, ...(c.url ? { url: c.url } : {}), ...(c.note ? { note: c.note } : {}) })

const TEXT_FIELDS = { line: ['分类', 24, false], hook: ['钩子', 300, true], angle: ['角度', 500, true], note: ['备注', 2000, true], diff: ['差异点', 500, true] }
/** 把 args 里的内容字段清洗成 patch；allowed 之外的键直接拒（status / id 等由调用方单独处理） */
function contentPatch(args, allowed) {
  const patch = {}
  for (const k of Object.keys(args)) {
    if (k === 'action' || k === 'by') continue
    if (!allowed.includes(k)) fail(`未授权字段：${k}`)
    const v = args[k]
    if (v === undefined) continue
    if (k === 'title') patch.title = cleanTitle(v)
    else if (k === 'estMinutes') patch.estMinutes = cleanMinutes(v)
    else if (k === 'week') patch.week = cleanWeek(v)
    else if (k === 'refs') patch.refs = cleanRefs(v)
    else if (TEXT_FIELDS[k]) { const [label, max, multi] = TEXT_FIELDS[k]; const s = clean(v, label, max, multi); if (s) patch[k] = s }
  }
  return patch
}

const now = () => new Date().toISOString()
const newId = (db) => { for (;;) { const id = 't_' + randomBytes(4).toString('hex'); if (!db.topics.some((x) => x.id === id)) return id } }
const sameTitle = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
function assertNewTitle(db, title) {
  if (db.topics.some((x) => sameTitle(x.title, title))) fail('已有同名选题，请换个标题或改已有的')
}
function assertRoom(db, n = 1) { if (db.topics.length + n > MAX_TOPICS) fail(`选题最多 ${MAX_TOPICS} 条，请先清理已放弃的`) }
function find(db, id) {
  if (typeof id !== 'string' || !id) fail('缺少选题 id')
  const t = db.topics.find((x) => x.id === id)
  if (!t) fail('没有这个选题：' + id)
  return t
}
const closed = (t) => t.status === 'dropped' || t.status === 'published'
const view = (t) => JSON.parse(JSON.stringify(t))

function create(db, patch, { status, source }) {
  assertRoom(db)
  assertNewTitle(db, patch.title)
  const t = { id: newId(db), status, source, createdAt: now(), updatedAt: now(), ...patch }
  db.topics.push(t)
  return t
}

// ── AI 工具 desk_topic ──
export async function topicTool(args, kb) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('参数需为对象')
  switch (args.action) {
    case 'list': return list(args)
    case 'propose': {
      if ('status' in args) fail('propose 不能指定 status：新选题一律是「待你拍板」，采纳只有用户能做')
      const patch = contentPatch(args, ['title', 'line', 'hook', 'angle', 'note', 'diff', 'estMinutes', 'refs', 'week'])
      if (!patch.title) fail('标题需为 1–120 个字符')
      return { topic: view(await store.mutate((db) => create(db, patch, { status: 'proposed', source: 'ai' }))) }
    }
    case 'update': {
      if (typeof args.id !== 'string' || !args.id) fail('缺少选题 id')
      const { status } = args
      if (status !== undefined) {
        if (!WORK.includes(status) || status === 'adopted') fail('只有用户能采纳 / 放弃 / 恢复 / 标已发；AI 只能在已采纳后把阶段设为 refs / breakdown / writing')
      }
      const patch = contentPatch(args, ['id', 'status', 'title', 'line', 'hook', 'angle', 'note', 'diff', 'estMinutes', 'refs', 'week'])
      delete patch.id
      return { topic: view(await store.mutate((db) => {
        const t = find(db, args.id)
        if (closed(t)) fail('这个选题已结束（已放弃或已发布），不能再改')
        if (status !== undefined) {
          if (t.status === 'proposed') fail('这个选题还没采纳，先由用户采纳后才能推进阶段')
          t.status = status
        }
        if (patch.title && !sameTitle(patch.title, t.title)) assertNewTitle(db, patch.title)
        Object.assign(t, patch, { updatedAt: now() })
        return t
      })) }
    }
    case 'link': {
      const patch = contentPatch(args, ['id', 'refs', 'diff'])
      return { topic: view(await store.mutate((db) => {
        const t = find(db, args.id)
        if (closed(t)) fail('这个选题已结束（已放弃或已发布），不能再改')
        if (patch.refs) {
          const have = t.refs ?? []
          const merged = [...have, ...patch.refs.filter((r) => !have.some((h) => h.url === r.url))]
          if (merged.length > 5) fail('对标链接最多 5 条（已有 ' + have.length + ' 条）')
          t.refs = merged
        }
        if (patch.diff) t.diff = patch.diff
        t.updatedAt = now()
        return t
      })) }
    }
    case 'stage_result': {
      for (const k of Object.keys(args)) if (!['action', 'id', 'stage', 'items', 'summary'].includes(k)) fail(`未授权字段：${k}`)
      if (!STAGES.includes(args.stage)) fail('stage 需为 refs / breakdown / writing')
      const items = cleanCandidates(args.items)
      const summary = args.summary === undefined ? '' : clean(args.summary, '阶段小结', 300, true)
      return { topic: view(await store.mutate((db) => {
        const t = find(db, args.id)
        if (closed(t)) fail('这个选题已结束（已放弃或已发布），不能再改')
        if (t.status === 'proposed') fail('这个选题还没采纳，先由用户采纳后才能写阶段结果')
        t.candidates = { stage: args.stage, items, ...(summary ? { summary } : {}), at: now() }
        t.selected = []   // 勾选只有用户能做；新一组候选来了，旧勾选作废
        t.updatedAt = now()
        return t
      })) }
    }
    case 'import_kb': return importKb(args, kb)
    default: fail('未知 action：' + String(args.action) + '（可用：list / propose / update / link / stage_result / import_kb）')
  }
}

async function list(args) {
  const patch = {}
  if (args.status !== undefined) { if (!STATUSES.includes(args.status)) fail('status 无效'); patch.status = args.status }
  if (args.week !== undefined) patch.week = cleanWeek(args.week)
  const db = await store.read()
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]))
  for (const t of db.topics) counts[t.status] = (counts[t.status] ?? 0) + 1
  const topics = db.topics
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => (!patch.status || t.status === patch.status) && (!patch.week || t.week === patch.week))
    .sort((a, b) => (a.t.updatedAt < b.t.updatedAt ? 1 : a.t.updatedAt > b.t.updatedAt ? -1 : b.i - a.i))
    .map(({ t }) => view(t))
  return { counts, topics }
}

// ── 从知识库候选文件导入（只建「待你拍板」，不碰进行中） ──
// 候选文件的位置由 kb.candidates() 决定（自动识别或 assistant.config.json），文件名里有 2026-W37 这样的周编号就按周分组，
// 没有就每个文件各是一组。格式见 KNOWLEDGE-BASE.md：只要有标题，其余字段都可选，字段名宽松。
const pickText = (c, keys, max) => { for (const k of keys) if (typeof c[k] === 'string' && c[k].trim()) return c[k]; return undefined }
const pickMinutes = (c) => { for (const k of ['est_minutes', 'estMinutes', 'minutes']) if (Number.isInteger(c[k]) && c[k] >= 1 && c[k] <= 1440) return c[k]; return undefined }
const candList = (body) => Array.isArray(body) ? body : (body && typeof body === 'object' ? (body.candidates ?? body.topics ?? body.items) : null)

async function importKb(args, kb) {
  if (!kb || !kb.connected) fail('未连接知识库：请先在「自媒体助手」面板的设置里选择知识库目录（只读授权）。')
  for (const k of Object.keys(args)) if (!['action', 'week', 'file'].includes(k)) fail(`未授权字段：${k}`)
  const c = kb.candidates()
  const files = c.files.map((name) => ({ name, week: (/(\d{4}-W\d{2})/.exec(name) || [])[1] ?? null }))
  if (!c.dir || !files.length) fail('知识库里没有候选文件：把候选写成 JSON 放进候选目录，格式见插件的 KNOWLEDGE-BASE.md，或用 assistant.config.json 指定位置。')
  const keyOf = (f) => f.week ?? f.name
  let group
  if (args.file !== undefined) {
    const f = files.find((x) => x.name === args.file)
    if (!f) fail(`没有这个候选文件：${String(args.file).slice(0, 80)}；现有：${files.map((x) => x.name).slice(0, 10).join('、')}`)
    group = [f]
  } else if (args.week !== undefined) {
    const w = cleanWeek(args.week)
    group = files.filter((f) => f.week === w)
    if (!group.length) fail(`知识库里没有 ${w} 这一周的候选；可用：${[...new Set(files.map(keyOf))].join('、')}`)
  } else {
    const k = keyOf(files[0])  // kb.candidates() 已按名字倒序：最靠后的周 / 文件在最前
    group = files.filter((f) => keyOf(f) === k)
  }
  const parsed = []
  for (const f of group) {
    const file = kb.read({ path: `${c.dir}/${f.name}`, maxChars: 60000 })
    if (file.more) fail('候选文件过大，未导入：' + f.name)
    let body
    try { body = JSON.parse(file.text) } catch { fail('候选文件不是有效的 JSON：' + f.name) }
    parsed.push({ f, items: candList(body) ?? [], week: f.week ?? (body && typeof body.week === 'string' && /^\d{4}-W\d{2}$/.test(body.week) ? body.week : null) })
  }
  return store.mutate((db) => {
    let imported = 0, skipped = 0
    const topics = []
    for (const { f, items, week } of parsed) {
      items.forEach((c, i) => {
        try {
          if (!c || typeof c !== 'object' || Array.isArray(c)) throw 0
          const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 40) : String(i + 1)
          const kbRef = `${f.name}#${id}`
          const title = cleanTitle(pickText(c, ['title', 'name', 'topic', '标题']))
          if (db.topics.some((x) => x.kbRef === kbRef) || db.topics.some((x) => sameTitle(x.title, title))) throw 0
          const patch = { title }
          const line = pickText(c, ['type', 'line', 'track', 'category', '赛道'])
          if (line) { const s = clean(line, '分类', 1000).slice(0, 24); if (s) patch.line = s }
          for (const [keys, to, max] of [[['hook', '钩子'], 'hook', 300], [['angle', '角度'], 'angle', 500]]) {
            const v = pickText(c, keys); if (v) { const s = clean(v, to, 100000, true).slice(0, max); if (s) patch[to] = s }
          }
          const mins = pickMinutes(c); if (mins) patch.estMinutes = mins
          const t = create(db, { ...patch, ...(week ? { week } : {}), kbRef }, { status: 'proposed', source: 'kb' })
          imported++; topics.push(t.id)
        } catch (e) {
          if (e && e.code === 'INVALID_INPUT' && /最多 300/.test(e.message)) throw e
          skipped++
        }
      })
    }
    return { week: parsed[0]?.week ?? null, files: group.map((f) => f.name), imported, skipped, topics }
  })
}

// ── 面板专属动作（宿主转发 panel/grant 时注入 by；AI 工具面够不到） ──
export async function topicGrant(params) {
  if (!params || typeof params !== 'object' || typeof params.by !== 'string' || !params.by) fail('这个操作只能在自媒体助手面板里由用户点击完成')
  const { action } = params
  const ACTIONS = ['create', 'adopt', 'drop', 'restore', 'advance', 'link_batch', 'edit', 'select']
  if (!ACTIONS.includes(action)) fail('未知操作：' + String(action))
  if (action === 'create') {
    const patch = contentPatch(params, ['title', 'line', 'hook', 'angle', 'note', 'diff', 'estMinutes', 'refs', 'week'])
    if (!patch.title) fail('标题需为 1–120 个字符')
    return { topic: view(await store.mutate((db) => create(db, patch, { status: 'adopted', source: 'user' }))) }
  }
  if (typeof params.id !== 'string' || !params.id) fail('缺少选题 id')
  const edit = action === 'edit' ? contentPatch(params, ['id', 'title', 'line', 'hook', 'angle', 'note', 'diff', 'estMinutes', 'refs', 'week']) : null
  if (edit) delete edit.id
  return { topic: view(await store.mutate((db) => {
    const t = find(db, params.id)
    switch (action) {
      case 'adopt':
        if (t.status !== 'proposed') fail('只有「待你拍板」的选题能采纳')
        t.status = 'adopted'; break
      case 'drop':
        if (t.status === 'published') fail('已发的选题不能放弃')
        if (t.status === 'dropped') fail('这个选题已放弃')
        t.status = 'dropped'; break
      case 'restore':
        if (t.status !== 'dropped') fail('只有已放弃的选题能恢复')
        t.status = 'proposed'; break
      case 'select': {
        if (!t.candidates) fail('这个选题还没有 AI 给的候选')
        if (!Array.isArray(params.ids) || params.ids.length > CAND_MAX) fail('勾选需为 id 数组')
        const have = new Set(t.candidates.items.map((c) => c.id))
        for (const id of params.ids) if (typeof id !== 'string' || !have.has(id)) fail('勾选的 id 不在候选里：' + String(id).slice(0, 20))
        t.selected = [...new Set(params.ids)]
        break
      }
      case 'advance':
        // 带着勾选走：候选属于当前阶段才沉淀；过期 / 对不上的候选直接丢（不当勾选带进下一阶段）
        if (t.candidates && t.candidates.stage === t.status) {
          const chosen = t.candidates.items.filter((c) => (t.selected ?? []).includes(c.id)).map(pickOf)
          t.picks = { ...(t.picks ?? {}), [t.status]: chosen }
          const urls = chosen.filter((c) => c.url).map((c) => ({ url: c.url, ...(c.note ? { note: c.note } : {}) }))
          if (urls.length) { const have = t.refs ?? []; t.refs = [...have, ...urls.filter((r) => !have.some((h) => h.url === r.url))].slice(0, 5) }
        }
        delete t.candidates; delete t.selected
        if (NEXT[t.status]) t.status = NEXT[t.status]
        else if (t.status === 'writing') {
          if (!t.batchId) fail('标记已发前，请先关联发布批次')
          t.status = 'published'
        } else fail('这个选题当前不能推进（需先采纳，或已结束）')
        break
      case 'link_batch': {
        const id = params.batchId
        if (typeof id !== 'string' || !/^[\w.:-]{1,64}$/.test(id)) fail('批次 id 无效')
        if (closed(t)) fail('这个选题已结束（已放弃或已发布）')
        t.batchId = id; break
      }
      case 'edit':
        if (edit.title && !sameTitle(edit.title, t.title)) assertNewTitle(db, edit.title)
        Object.assign(t, edit); break
    }
    t.updatedAt = now()
    return t
  })) }
}

// ── 备份：导出快照 / 合并导入（lib/backup.mjs 用）──
export async function snapshotTopics() { return view((await store.read()).topics) }
const isoOr = (v) => { const d = typeof v === 'string' ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : now() }
/** 把导出文件里的一条选题还原成存储形状；任何一处不合规就抛（调用方当作跳过） */
function cleanStored(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('不是对象')
  if (typeof x.id !== 'string' || !/^t_[0-9a-f]{8}$/.test(x.id)) throw new Error('id 无效')
  if (!STATUSES.includes(x.status)) throw new Error('状态无效')
  const content = {}
  for (const k of ['title', 'line', 'hook', 'angle', 'note', 'diff', 'estMinutes', 'refs', 'week']) if (x[k] !== undefined) content[k] = x[k]
  const patch = contentPatch(content, Object.keys(content))
  if (!patch.title) throw new Error('标题无效')
  const t = { id: x.id, status: x.status, source: ['ai', 'user', 'kb'].includes(x.source) ? x.source : 'user', createdAt: isoOr(x.createdAt), updatedAt: isoOr(x.updatedAt), ...patch }
  if (typeof x.kbRef === 'string' && x.kbRef.length <= 120) t.kbRef = x.kbRef
  if (typeof x.batchId === 'string' && /^[\w.:-]{1,64}$/.test(x.batchId)) t.batchId = x.batchId
  return t
}
export async function importTopics(list) {
  if (!Array.isArray(list)) throw new Error('选题数据不是数组')
  return store.mutate((db) => {
    let added = 0, skipped = 0
    for (const x of list) {
      try {
        const t = cleanStored(x)
        if (db.topics.some((y) => y.id === t.id || sameTitle(y.title, t.title))) throw new Error('已有')
        assertRoom(db); db.topics.push(t); added++
      } catch { skipped++ }
    }
    return { added, skipped }
  })
}
