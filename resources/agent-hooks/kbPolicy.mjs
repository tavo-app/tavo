// 知识库读写判定的**照抄版**：给 Claude 的 PreToolUse 写守卫（eas-write-guard.mjs）用。
//
// 原件是 src/main/wiki/policy.ts（+ policyFs.ts 的 nodePolicyFs）。守卫是 Claude Code 拉起的独立 node 进程，
// 不能 import TS、也不能 import electron，所以只能照抄一份纯 JS。**逻辑必须与原件逐行同义**：
// parse / build / collapse / probe（= resolveForPolicy）、根校验（空 / `/` / `C:\` 不能当库）、必填 isSymlink、
// 悬空符号链接一律 unverifiable、unverifiable 硬拒绝、isRoot、badOp、Windows 段末点空格与 `\\?\` 字面规则、
// 以及 deny 文案（只含库名不含路径）。
//
// 一致性由 src/main/wiki/policyParity.test.ts 钉死：同一张真实 tmpdir 用例表（含 Task 9 审查抓到的洞：
// 经软链在只读库里新建文件、`RW/link/../x.md`、各处悬空链接、.eas-index 写入、未知操作）分别喂两边，
// 断言 allow / reason / use / resolved 逐字相同。**改原件就改这里，不许改那张表去迁就某一边。**
//
// 语义摘要（细节与理由见 policy.ts 文件头）：
//   read  —— 库内一律放行；write —— 仅可写库、不在 .eas-index/ 内、不是库根本身；
//   index —— 仅 .eas-index/；其他 op → badOp；库外 → outside（由调用方处置，守卫放行）；
//   无法验证的库内路径 → unverifiable（守卫必须拒绝，不能当 outside 放过）。
import fs from 'node:fs'

const INDEX_DIR = '.eas-index'
const WIN_SHAPE = /^(?:[A-Za-z]:|\\\\)/

/** 拆成 根 + 各段（不折叠 `..`）。非绝对 / 含 NUL / 盘符相对（`C:x`、`C:`）→ null。 */
function parse(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.includes('\0')) return null
  if (!WIN_SHAPE.test(raw)) {
    if (!raw.startsWith('/')) return null
    return { root: '/', segs: raw.split('/').filter((s) => s !== ''), win: false }
  }
  let s = raw
  let literal = false // \\?\ 扩展命名空间：段末的点和空格是字面字符，不剥
  if (/^\\\\\?\\UNC\\/i.test(s)) { s = '\\\\' + s.slice(8); literal = true }
  else if (/^\\\\\?\\/.test(s)) { s = s.slice(4); literal = true }
  s = s.replace(/\\/g, '/')
  let root
  let rest
  if (/^[A-Za-z]:\//.test(s)) {
    root = s[0].toLowerCase() + ':/'
    rest = s.slice(3).split('/')
  } else if (s.startsWith('//')) {
    const parts = s.slice(2).split('/').filter((x) => x !== '')
    if (parts.length < 2) return null
    root = '//' + parts[0] + '/' + parts[1]
    rest = parts.slice(2)
  } else {
    return null // `C:`、`C:x`：相对盘符，不接受
  }
  const segs = []
  for (const seg of rest) {
    if (seg === '') continue
    if (seg === '.' || seg === '..') { segs.push(seg); continue }
    const stripped = literal ? seg : seg.replace(/[. ]+$/, '') // win32 忽略段末的点和空格
    if (stripped === '') return null // `...` 之类含义不明：拒绝
    segs.push(stripped)
  }
  return { root, segs, win: true, literal }
}

/** 由 parse 结果取前 n 段拼成可交给 realpath 的字符串（Windows 用反斜杠）。 */
function build(p, n) {
  const body = p.segs.slice(0, n)
  if (!p.win) return '/' + body.join('/')
  let root = p.root.replace(/\//g, '\\')
  if (p.literal) root = root.startsWith('\\\\') ? '\\\\?\\UNC\\' + root.slice(2) : '\\\\?\\' + root
  const sep = root.endsWith('\\') ? '' : '\\'
  return body.length ? root + sep + body.join('\\') : root
}

/** 折叠 `.` / `..` 得到词法规范形：根 + 段。 */
function collapse(p, extra = []) {
  const stack = []
  for (const seg of [...p.segs, ...extra]) {
    if (seg === '.') continue
    if (seg === '..') { stack.pop(); continue }
    stack.push(seg)
  }
  const joined = stack.join('/')
  const text = p.root.endsWith('/') ? p.root + joined : stack.length ? p.root + '/' + joined : p.root
  return { text, depth: stack.length }
}

function lexNorm(raw) {
  const p = parse(raw)
  return p ? collapse(p) : null
}

/** 同 policy.ts 的 probe：对原始路径（不先折叠 `..`）求 realpath；不存在则找最深已存在祖先。永不抛错。 */
function probe(absPath, io) {
  try {
    const p = parse(absPath)
    if (!p) return { path: null, anc: null }
    let bad = false
    for (let i = p.segs.length; i >= 0; i--) {
      let canon
      try {
        canon = io.realpath(build(p, i))
      } catch (e) {
        const code = e?.code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') bad = true
        continue
      }
      const cp = typeof canon === 'string' ? parse(canon) : null
      if (!cp) return { path: null, anc: null }
      const anc = collapse(cp).text
      const tail = p.segs.slice(i)
      if (bad) return { path: null, anc }
      if (tail.includes('..')) return { path: null, anc }
      if (tail.length > 0) {
        if (typeof io.isSymlink !== 'function') return { path: null, anc }
        if (io.isSymlink(build(p, i + 1))) return { path: null, anc, dangling: true }
      }
      return { path: collapse(cp, tail.filter((x) => x !== '.')).text, anc }
    }
    return { path: null, anc: null }
  } catch {
    return { path: null, anc: null }
  }
}

export function resolveForPolicy(absPath, io) {
  return probe(absPath, io).path
}

const keyOf = (p, ci) => (ci ? p.toLowerCase() : p)

function relIn(root, p) {
  if (p === root) return ''
  const prefix = root.endsWith('/') ? root : root + '/'
  return p.startsWith(prefix) ? p.slice(prefix.length) : null
}

function deny(reason, use) {
  return { allow: false, reason, use }
}

function match(roots, p) {
  let best = null
  let bestLen = -1
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i]
    if (r === null) continue
    const rel = relIn(r, p)
    if (rel !== null && r.length > bestLen) { best = { idx: i, rel }; bestLen = r.length }
  }
  return best
}

/** roots: [{root, perm:'read'|'write', name?}]；op: 'read'|'write'|'index'；fs: {real(p), isSymlink(p)}；opts: {caseInsensitive?} */
export function decideForRoots(roots, absPath, op, fs, opts) {
  const ci = opts?.caseInsensitive === true
  const outside = deny('outside', '该路径不在任何已连接的知识库内，知识库工具只处理库内文件')
  if (op !== 'read' && op !== 'write' && op !== 'index') {
    return deny('badOp', '未知的操作类型，知识库只支持 read / write / index')
  }
  const io = { realpath: (q) => fs.real(q), isSymlink: (typeof fs.isSymlink === 'function' ? (q) => fs.isSymlink(q) : undefined) }
  const pr = probe(absPath, io)
  const lex = lexNorm(absPath)
  const unverifiable = (name) =>
    deny('unverifiable', `无法确认这条路径指向哪里${name ? `（它落在知识库『${name}』里）` : ''}，一律拒绝；请改用库内真实存在的文件路径`)
  if (lex === null) return unverifiable(undefined)
  const lexRoots = []
  const realRoots = []
  for (const r of roots) {
    const ln = lexNorm(r.root)
    if (!ln || ln.depth === 0) { lexRoots.push(null); realRoots.push(null); continue }
    const rr = resolveForPolicy(r.root, io)
    const rrParsed = rr === null ? null : parse(rr)
    lexRoots.push(keyOf(ln.text, ci))
    realRoots.push(rrParsed && rrParsed.segs.length > 0 ? keyOf(rr, ci) : null)
  }
  const byLex = match(lexRoots, keyOf(lex.text, ci))
  if (pr.dangling) return unverifiable(byLex ? roots[byLex.idx].name : undefined)
  if (pr.path === null) {
    const byAnc = pr.anc === null ? null : match(realRoots, keyOf(pr.anc, ci))
    const hit = byLex ?? byAnc
    if (hit) return unverifiable(roots[hit.idx].name)
    return outside
  }
  const resolved = pr.path
  const byReal = match(realRoots, keyOf(resolved, ci))
  const label = (i) => (roots[i].name ? `知识库『${roots[i].name}』` : '该知识库')
  if (!byReal && !byLex) return outside
  if (!byReal && byLex && realRoots[byLex.idx] === null) return unverifiable(roots[byLex.idx].name)
  if (!byReal || (byLex && byLex.idx !== byReal.idx)) {
    const i = byLex.idx
    return deny('symlink', `这条路径经符号链接指向${label(i)}之外，不允许；请直接用库内的真实文件路径`)
  }
  const { idx, rel } = byReal
  const base = roots[idx]
  const inIndex = rel === INDEX_DIR || rel.startsWith(INDEX_DIR + '/')
  if (op === 'read') return { allow: true, resolved }
  if (op === 'index') {
    if (inIndex) return { allow: true, resolved }
    return deny('notIndex', `索引操作只能写${label(idx)}的 .eas-index/ 目录；改笔记请用 wiki_write（仅可写库）`)
  }
  if (base.perm !== 'write') {
    return deny('readOnly', `${label(idx)}是只读的，不能修改；读取请用 wiki_read，要改请让用户在设置里把它设为可改`)
  }
  if (rel === '') return deny('isRoot', `不能把${label(idx)}的根目录本身当文件写；请指定库内的具体笔记路径`)
  if (inIndex) return deny('notIndex', `.eas-index/ 是${label(idx)}的索引目录，不能当笔记写；索引由系统维护`)
  return { allow: true, resolved }
}

/** 照抄 policyFs.ts：real 必须用 realpathSync.native（JS 版会先词法折叠 `..`）。 */
export function nodePolicyFs() {
  return {
    real: (p) => fs.realpathSync.native(p),
    isSymlink: (p) => {
      try { return fs.lstatSync(p).isSymbolicLink() } catch { return false }
    },
  }
}
