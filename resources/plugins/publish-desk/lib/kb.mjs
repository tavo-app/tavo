// 知识库只读读取（自媒体助手 P1）。宿主把用户授权的目录通过 EAS_PLUGIN_CONFIG 交给插件（config.fields 的 directory 字段，access=read），
// 这里只做三件事：map（契约文件在不在）/ read（分页读一个文件）/ search（字面量搜索）。**只读，永远不写**。
//
// 守卡照本地文件插件（plugins-store/local-files/lib/files.mjs）的思路，且更严：
//   · 路径只能是授权目录内的相对路径；任何一级是软链都拒（不只是文件本身）；多硬链接文件拒；单文件 ≤1MB；
//   · 只认 .md / .json / .txt；隐藏文件和疑似凭证的文件名（.env、secret、token、credentials…）不读；
//   · 授权目录被换成别的目录（inode 变了 / 路径解析变了）就拒绝继续读；
//   · search 有条目、字节、时间三道预算，超了就停并标 truncated，不会把进程钉死。
// 错误信息是写给 AI 看的中文，说清楚为什么拒。
import fs from 'node:fs'
import path from 'node:path'

const MAX_FILE = 1024 * 1024
const EXTS = new Set(['.md', '.json', '.txt'])
const SECRET_NAME = /(^|[._\-\s])(env|secret|secrets|credential|credentials|token|tokens|password|passwd|apikey|api-key|private)([._\-\s]|$)/i
const READ_DEFAULT = 20000, READ_MAX = 60000
const SEARCH = { depth: 6, files: 3000, bytes: 20 * 1024 * 1024, ms: 2500, limit: 10, limitMax: 30, snippet: 200 }
const SKIP_DIRS = new Set(['node_modules', '.git'])

// 知识库不要求固定目录结构。下面是「常见写法」：先试这些约定路径，再在根目录与下两级目录里按文件名找；
// 根目录的 assistant.config.json 可以精确指定（见 KNOWLEDGE-BASE.md）。认不出的角色 exists=false，不编造。
const FILES = [
  { id: 'pool', label: '选题池', exact: ['运营/选题池.md', '选题池.md', 'topic-pool.md', 'topic_pool.md', 'Topic Pool.md', 'topics.md', 'ideas.md', 'backlog.md'], re: /(选题池|topic[-_ ]?pool|ideas?|backlog)/i, exts: ['.md', '.txt'], key: 'pool' },
  { id: 'schedule', label: '本周排期', exact: ['运营/本周排期.md', '本周排期.md', '排期.md', 'schedule.md', 'calendar.md'], re: /(排期|schedule|calendar)/i, exts: ['.md', '.txt'], key: 'schedule' },
  { id: 'profile-md', label: '画像', exact: ['PROFILE.md', 'profile.md', '画像.md', 'persona.md'], re: /^(profile|persona|about|画像|人设)[^/]*$/i, exts: ['.md'], key: 'profile' },
  { id: 'profile-json', label: '画像（结构化）', exact: ['profile.json'], re: /^profile[^/]*$/i, exts: ['.json'], key: 'profileJson' }
]
const CAND_RE = /(候选|candidates?)/i
const isCandidate = (n) => CAND_RE.test(n) && /\.json$/i.test(n) && !/trace/i.test(n)
const isMetrics = (n) => /\.json$/i.test(n) && !/trace/i.test(n)
const DIRS = [
  { id: 'candidates', label: '周候选', exact: ['data/topics', 'topics', 'candidates', '选题', '候选'], key: 'candidates', file: isCandidate },
  { id: 'metrics', label: '周指标', exact: ['data/metrics', 'metrics', '指标'], dirRe: /(metrics|指标|analytics)/i, key: 'metrics', file: isMetrics },
  { id: 'workspaces', label: '内容工作区', exact: ['运营/内容', 'content', 'contents', '内容', 'works'], key: 'workspaces', dirs: true }
]
const CONFIG_NAME = 'assistant.config.json'
const SCAN_DEPTH = 2, SCAN_ENTRIES = 600
const globToRe = (g) => new RegExp('^' + String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$', 'i')

const NOT_CONNECTED = '未连接知识库：请在「自媒体助手」面板的设置里选择知识库目录（只读授权）。'
const fail = (msg) => { throw new Error(msg) }

// ── 热点关注域预设（assistant.config.json 的 hotDomains）：同面板里关注域的限制（1–8 个，名字 ≤24，关键词 ≤12 个、每个 ≤30）；
// 没在面板里改过时用它，改过以面板为准。非法条目丢弃并说明。
function parseHotDomains(raw) {
  const domains = [], errors = []
  if (raw === undefined) return { domains, errors }
  if (!Array.isArray(raw)) return { domains, errors: ['hotDomains 需为数组'] }
  const seen = new Set()
  raw.forEach((x, i) => {
    try {
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw Error('不是对象')
      const name = typeof x.name === 'string' ? x.name.trim() : ''
      if (!name || name.length > 24) throw Error('name 需为 1–24 个字符')
      if (seen.has(name.toLowerCase())) throw Error(`名称「${name}」重复`)
      const nameEn = x.nameEn === undefined ? '' : (typeof x.nameEn === 'string' && x.nameEn.trim().length <= 40 ? x.nameEn.trim() : (() => { throw Error('nameEn 需为不超过 40 个字符的文本') })())
      const kws = x.keywords === undefined ? [] : x.keywords
      if (!Array.isArray(kws) || kws.length > 12) throw Error('keywords 需为不超过 12 个的数组')
      const keywords = kws.map((w) => { if (typeof w !== 'string' || w.trim().length > 30) throw Error('关键词需为不超过 30 个字符的文本'); return w.trim() }).filter(Boolean)
      if (domains.length >= 8) throw Error('最多 8 个关注域')
      seen.add(name.toLowerCase())
      domains.push({ name, ...(nameEn ? { nameEn } : {}), keywords })
    } catch (e) { errors.push(`hotDomains[${i}]：${e.message}`) }
  })
  return { domains, errors }
}

// ── 用户自定义洞察报告模板（assistant.config.json 的 insightTemplates）──
// 每个模板：{ id, label, labelEn?, sections: [字符串 | {name, nameEn?}], key? }。非法条目丢弃并说明（不算整个配置写错）。
const BUILTIN_KIND_IDS = new Set(['trend', 'topic', 'note'])
const TPL_MAX = 8, TPL_SECTIONS_MAX = 10, TPL_NAME_MAX = 60
function parseTemplates(raw) {
  const templates = [], errors = []
  if (raw === undefined) return { templates, errors }
  if (!Array.isArray(raw)) return { templates, errors: ['insightTemplates 需为数组'] }
  const ids = new Set()
  raw.forEach((x, i) => {
    const at = `insightTemplates[${i}]`
    try {
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw Error('不是对象')
      if (typeof x.id !== 'string' || !/^[a-z][a-z0-9-]{1,23}$/.test(x.id)) throw Error('id 需为小写字母开头的 2–24 位字母 / 数字 / 连字符')
      if (BUILTIN_KIND_IDS.has(x.id) || ids.has(x.id)) throw Error(`id「${x.id}」已被占用`)
      const text = (v, label, max) => { if (typeof v !== 'string' || !v.trim() || v.trim().length > max) throw Error(`${label} 需为 1–${max} 个字符`); return v.trim() }
      const label = text(x.label, 'label', 40)
      const labelEn = x.labelEn === undefined ? undefined : text(x.labelEn, 'labelEn', 40)
      if (!Array.isArray(x.sections) || !x.sections.length || x.sections.length > TPL_SECTIONS_MAX) throw Error(`sections 需为 1–${TPL_SECTIONS_MAX} 节`)
      const sections = x.sections.map((s) => typeof s === 'string' ? { name: text(s, '章节名', TPL_NAME_MAX) } : (s && typeof s === 'object' ? { name: text(s.name, '章节名', TPL_NAME_MAX), ...(s.nameEn !== undefined ? { nameEn: text(s.nameEn, '章节英文名', TPL_NAME_MAX) } : {}) } : (() => { throw Error('章节需为文本或 {name, nameEn}') })()))
      let key
      if (x.key !== undefined) { key = text(x.key, 'key', TPL_NAME_MAX); if (!sections.some((s) => s.name === key || s.nameEn === key)) throw Error('key 必须是 sections 里的某一节') }
      if (templates.length >= TPL_MAX) throw Error(`最多 ${TPL_MAX} 个模板`)
      ids.add(x.id)
      templates.push({ id: x.id, label, ...(labelEn ? { labelEn } : {}), sections, ...(key ? { key } : {}) })
    } catch (e) { errors.push(`${at}：${e.message}`) }
  })
  return { templates, errors }
}

export function createKb(config) {
  const raw = config && typeof config === 'object' ? config.kb : undefined
  let root = null, initial = null
  try {
    if (raw && typeof raw.path === 'string' && path.isAbsolute(raw.path) && (raw.access === 'read' || raw.access === 'read-write')) {
      root = fs.realpathSync(raw.path)
      initial = fs.statSync(root)
      if (!initial.isDirectory()) root = null
    }
  } catch { root = null }

  if (!root) {
    return {
      connected: false,
      map: () => ({ connected: false, hint: NOT_CONNECTED }),
      read: () => fail(NOT_CONNECTED),
      search: () => fail(NOT_CONNECTED),
      candidates: () => fail(NOT_CONNECTED),
      templates: () => [],
      hotDomains: () => []
    }
  }

  const inside = (p) => p === root || p.startsWith(root + path.sep)
  function active() {
    let st
    try { st = fs.statSync(root) } catch { fail('授权目录已不可用，请重新选择知识库目录。') }
    if (!st.isDirectory() || st.dev !== initial.dev || st.ino !== initial.ino) fail('授权目录已变化（被替换或移动），请重新选择知识库目录。')
    if (fs.realpathSync(root) !== root) fail('授权目录已变化（路径解析不同），请重新选择知识库目录。')
  }
  // 相对路径 → 绝对路径。逐级 lstat：任何一级是软链就拒。missingOk=true 时最后一级不存在返回 null（map 用）
  function resolve(rel, { missingOk = false, allowDir = false } = {}) {
    if (typeof rel !== 'string' || !rel || rel.length > 512 || rel.includes('\0') || path.isAbsolute(rel) || /[\\:]/.test(rel)) fail('路径无效：只接受知识库内的相对路径，用 / 分隔。')
    const parts = rel.split('/')
    if (parts.some((x) => !x || x === '.' || x === '..')) fail('路径无效：不能含空段、. 或 ..。')
    active()
    let cur = root
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i])
      const st = fs.lstatSync(cur, { throwIfNoEntry: false })
      if (!st) { if (missingOk) return null; fail('文件不存在：' + rel) }
      if (st.isSymbolicLink()) fail('不支持软链接：' + parts.slice(0, i + 1).join('/'))
    }
    if (!inside(fs.realpathSync(cur))) fail('路径越出知识库目录。')
    const st = fs.lstatSync(cur)
    if (!allowDir && !st.isFile()) fail('仅支持读取普通文件（这是目录）：' + rel)
    return { abs: cur, st }
  }
  function checkFileName(rel) {
    const base = rel.split('/').pop()
    if (base.startsWith('.')) fail('不读取隐藏文件：' + rel)
    if (SECRET_NAME.test(base)) fail('不读取疑似凭证的文件：' + rel)
    if (!EXTS.has(path.extname(base).toLowerCase())) fail('仅支持 .md / .json / .txt 文件：' + rel)
  }

  // ── 角色识别 ──
  const visibleEntries = (abs) => { try { return fs.readdirSync(abs, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name)) } catch { return [] } }
  const isDir = (rel) => { try { const r = resolve(rel, { missingOk: true, allowDir: true }); return !!r && r.st.isDirectory() } catch { return false } }
  const isFile = (rel) => { try { const r = resolve(rel, { missingOk: true }); return !!r && r.st.isFile() } catch { return false } }
  /** 根目录与下两级目录里的全部相对路径（目录以 / 结尾），数量封顶 */
  function scan() {
    const out = []
    const walk = (abs, rel, depth) => {
      for (const e of visibleEntries(abs)) {
        if (out.length >= SCAN_ENTRIES) return
        if (e.isDirectory()) { out.push(rel + e.name + '/'); if (depth < SCAN_DEPTH) walk(path.join(abs, e.name), rel + e.name + '/', depth + 1) }
        else if (e.isFile()) out.push(rel + e.name)
      }
    }
    walk(root, '', 1)
    return out
  }
  const matchingFiles = (rel, pred) => { const r = resolve(rel, { missingOk: true, allowDir: true }); if (!r || !r.st.isDirectory()) return []; return visibleEntries(r.abs).filter((e) => e.isFile() && !SECRET_NAME.test(e.name) && pred(e.name)).map((e) => e.name) }
  function loadConfig() {
    let r
    try { r = resolve(CONFIG_NAME, { missingOk: true }) } catch (e) { return { error: e.message } }
    if (!r) return null
    try {
      if (r.st.size > 64 * 1024 || r.st.nlink !== 1) return { error: `${CONFIG_NAME} 过大或是多硬链接文件` }
      let c
      try { c = JSON.parse(fs.readFileSync(r.abs, 'utf8')) } catch { return { error: `${CONFIG_NAME} 不是有效的 JSON` } }
      if (!c || typeof c !== 'object' || Array.isArray(c) || c.schema !== 1) return { error: `${CONFIG_NAME} 需要 "schema": 1` }
      const okPath = (p, label) => { if (typeof p !== 'string') throw Error(`${label} 需为文本路径`); resolve(p, { missingOk: true, allowDir: true }); return p }
      const out = {}
      for (const k of ['pool', 'schedule', 'profile', 'profileJson']) if (c[k] !== undefined) out[k] = okPath(c[k], k)
      for (const k of ['candidates', 'metrics', 'workspaces']) {
        if (c[k] === undefined) continue
        if (!c[k] || typeof c[k] !== 'object' || typeof c[k].dir !== 'string') throw Error(`${k} 需为 { "dir": "相对路径", "match": "可选通配" }`)
        out[k] = { dir: okPath(c[k].dir, k + '.dir'), ...(c[k].match !== undefined ? { match: String(c[k].match).slice(0, 120) } : {}) }
      }
      const tpl = parseTemplates(c.insightTemplates)
      if (tpl.templates.length) out.insightTemplates = tpl.templates
      out.templateErrors = tpl.errors
      const hd = parseHotDomains(c.hotDomains)
      if (hd.domains.length) out.hotDomains = hd.domains
      out.hotDomainErrors = hd.errors
      return { value: out }
    } catch (e) { return { error: String(e.message || e).replace(/^路径无效：?/, '路径无效：') } }
  }
  let cached = null
  function roles() {
    const cfg = loadConfig()
    const conf = cfg?.value ?? {}
    const all = scan()
    const files = FILES.map((f) => {
      if (conf[f.key] !== undefined) return { ...f, path: conf[f.key], fromConfig: true }
      const hit = f.exact.find(isFile) ?? all.find((p) => !p.endsWith('/') && f.exts.includes(path.extname(p).toLowerCase()) && f.re.test(path.basename(p, path.extname(p))) && isFile(p))
      return { ...f, path: hit ?? f.exact[0] }
    })
    const dirs = DIRS.map((d) => {
      const c = conf[d.key]
      if (c) return { ...d, path: c.dir, match: c.match ? globToRe(c.match) : null, fromConfig: true }
      const ok = (rel) => isDir(rel) && (d.dirs ? true : d.file ? matchingFiles(rel, d.file).length > 0 : true)
      let hit = d.exact.find(ok)
      if (!hit) {
        const dirsAll = all.filter((p) => p.endsWith('/')).map((p) => p.slice(0, -1))
        hit = dirsAll.find((p) => (d.dirRe ? d.dirRe.test(path.basename(p)) : !d.dirs) && ok(p))
        if (!hit && d.id === 'candidates') hit = dirsAll.find((p) => ok(p))
      }
      if (!hit) hit = d.exact.find(isDir)  // 目录在但里面还没有匹配文件：仍指向它
      return { ...d, path: hit ?? d.exact[0], match: null }
    })
    return { files, dirs, cfg }
  }
  const dirNames = (d) => {
    const r = resolve(d.path, { missingOk: true, allowDir: true })
    if (!r || !r.st.isDirectory()) return null
    const es = visibleEntries(r.abs).filter((e) => !e.isSymbolicLink())
    let names = es.filter((e) => (d.dirs ? e.isDirectory() : e.isFile() && !SECRET_NAME.test(e.name) && (d.match ? d.match.test(e.name) : d.file(e.name)))).map((e) => e.name)
    // 周候选 / 周指标：文件名里是周编号 / 时间戳，倒序 = 最近的在前
    names.sort().reverse()
    return names
  }

  function map() {
    active()
    const { files: fr, dirs: dr, cfg } = roles()
    const files = fr.map((f) => {
      const r = resolve(f.path, { missingOk: true })
      return { id: f.id, label: f.label, path: f.path, exists: !!r && r.st.isFile(), ...(r && r.st.isFile() ? { bytes: r.st.size } : {}) }
    })
    const dirs = dr.map((d) => {
      const names = dirNames(d)
      if (!names) return { id: d.id, label: d.label, path: d.path, exists: false, count: 0, items: [] }
      return { id: d.id, label: d.label, path: d.path, exists: true, count: names.length, items: names.slice(0, 12) }
    })
    // 概览：根目录第一层（隐藏的不列），认不出契约时 AI 靠它知道库里有什么
    const top = visibleEntries(root)
    const overview = { dirs: top.filter((e) => e.isDirectory()).slice(0, 20).map((e) => ({ name: e.name, count: visibleEntries(path.join(root, e.name)).length })), files: top.filter((e) => e.isFile() && !SECRET_NAME.test(e.name)).slice(0, 20).map((e) => e.name) }
    const tpls = cfg?.value?.insightTemplates ?? []
    return { connected: true, root: path.basename(root), source: cfg?.value ? 'config' : 'auto', ...(cfg?.error ? { configError: cfg.error } : {}), files, dirs, overview, ...(tpls.length ? { insightTemplates: tpls.map((x) => ({ id: x.id, label: x.label, sections: x.sections.map((s) => s.name) })) } : {}), ...(cfg?.value?.templateErrors?.length ? { templateErrors: cfg.value.templateErrors } : {}), ...(cfg?.value?.hotDomains?.length ? { hotDomains: cfg.value.hotDomains.map((d) => d.name) } : {}), ...(cfg?.value?.hotDomainErrors?.length ? { hotDomainErrors: cfg.value.hotDomainErrors } : {}) }
  }

  /** 周候选文件的完整名单（给 desk_topic import_kb 用；不受 map 展示 12 条的上限） */
  function candidates() {
    active()
    const d = roles().dirs.find((x) => x.id === 'candidates')
    const names = dirNames(d)
    return names ? { dir: d.path, files: names } : { dir: null, files: [] }
  }

  function read(args = {}) {
    const rel = args.path
    const r = resolve(rel)
    checkFileName(rel)
    if (r.st.nlink !== 1) fail('不支持多硬链接文件：' + rel)
    if (r.st.size > MAX_FILE) fail('文件超过 1MB，不读取：' + rel)
    const offset = Number.isInteger(args.offset) && args.offset > 0 ? args.offset : 0
    const maxChars = Number.isInteger(args.maxChars) ? Math.min(Math.max(args.maxChars, 1), READ_MAX) : READ_DEFAULT
    const text = fs.readFileSync(r.abs, 'utf8')
    const slice = text.slice(offset, offset + maxChars)
    const end = offset + slice.length
    return { path: rel, bytes: r.st.size, offset, chars: slice.length, text: slice, more: end < text.length, ...(end < text.length ? { nextOffset: end } : {}) }
  }

  function search(args = {}) {
    const q = args.query
    if (typeof q !== 'string' || !q.trim() || q.length > 80) fail('关键词无效：需为 1–80 个字符的文本。')
    const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), SEARCH.limitMax) : SEARCH.limit
    let start = root, prefix = ''
    if (args.path !== undefined) {
      const r = resolve(args.path, { allowDir: true })
      if (!r.st.isDirectory()) fail('path 必须是目录。')
      start = r.abs; prefix = args.path + '/'
    }
    active()
    const needle = q.toLowerCase(), hits = [], t0 = Date.now()
    let scanned = 0, bytes = 0
    const overBudget = () => scanned >= SEARCH.files || bytes >= SEARCH.bytes || Date.now() - t0 > SEARCH.ms
    const stop = () => hits.length >= limit || overBudget()
    const walk = (dir, rel, depth) => {
      if (depth > SEARCH.depth || stop()) return
      let entries
      try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? 1 : -1)) } catch { return }
      for (const e of entries) {
        if (stop()) return
        if (e.name.startsWith('.') || e.isSymbolicLink() || SKIP_DIRS.has(e.name)) continue
        const abs = path.join(dir, e.name), r = rel + e.name
        if (e.isDirectory()) { walk(abs, r + '/', depth + 1); continue }
        if (!e.isFile() || !EXTS.has(path.extname(e.name).toLowerCase()) || SECRET_NAME.test(e.name)) continue
        let st
        try { st = fs.lstatSync(abs) } catch { continue }
        if (st.nlink !== 1 || st.size > MAX_FILE) continue
        scanned++; bytes += st.size
        let body
        try { body = fs.readFileSync(abs, 'utf8') } catch { continue }
        const lines = body.split('\n')
        for (let i = 0; i < lines.length && hits.length < limit; i++) {
          const at = lines[i].toLowerCase().indexOf(needle)
          if (at < 0) continue
          const from = Math.max(0, at - 40)
          hits.push({ path: prefix + r, line: i + 1, text: lines[i].slice(from, from + SEARCH.snippet).trim() })
        }
      }
    }
    walk(start, '', 0)
    // 预算用完而没凑够 limit = 可能还有没扫到的，告诉 AI（凑够了就不算截断）
    return { query: q, hits, scanned, truncated: overBudget() && hits.length < limit }
  }

  /** 用户在 assistant.config.json 里声明的洞察报告模板（没有 / 配置写错 → 空数组） */
  function templates() { try { active(); return loadConfig()?.value?.insightTemplates ?? [] } catch { return [] } }

  /** 知识库配置里预设的热点关注域（没有 / 配置写错 → 空数组） */
  function hotDomains() { try { active(); return loadConfig()?.value?.hotDomains ?? [] } catch { return [] } }

  return { connected: true, map, read, search, candidates, templates, hotDomains }
}
