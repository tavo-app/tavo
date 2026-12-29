// 知识库读写判定：全仓唯一的「这条路径能不能读 / 写 / 写索引」决策点（spec §4.6、§5）。
//
// 纯函数、零 electron / fs 依赖：文件系统由调用方注入（真实实现见 policyFs.ts）。
// Claude 的 PreToolUse 守卫是独立 .mjs、不能 import TS，逻辑要保持足够简单以便照抄；
// 所以另导出 decideForRoots，只吃扁平可 JSON 序列化的 {root, perm, name?} 列表。
//
// 注入契约：fs.real(p) = p 的规范路径（解开符号链接），只对「已存在」的路径有效，不存在就抛错（带 code ENOENT / ENOTDIR）。
// 必填 fs.isSymlink(p)：p 本身是不是符号链接（lstat）；用来识别「悬空链接」——它的目标尚不存在，但写入会顺着它在别处建文件。运行时若缺失，凡有不存在的尾巴一律 unverifiable。
// 不存在的路径（要新建的文件）由 resolveForPolicy 处理：原始路径（不先折叠 `..`）逐级缩短，找到最深的已存在祖先，
// 对祖先 real，再把还不存在的尾巴接在规范祖先后面；尾巴里出现 `..` 一律拒绝（无法验证 → fail closed）。
//
// ★ unverifiable：路径词法上在某库内（或最深已存在祖先的真实位置在某库内），却无法解析 / 验证（悬空符号链接、不存在尾巴里的 `..`、
//   ELOOP / EACCES、含 NUL、缺 isSymlink 注入却有未存在的尾巴…）。这是 HARD DENY——所有调用方（含放行 outside 的 Claude PreToolUse 守卫）都必须拒绝，
//   绝不能当 outside 放过。只有「词法在所有库外、且真实位置也在所有库外」才是可放行的 outside。
// ★ 悬空符号链接：沿路遇到的第一个不存在的段若本身是符号链接（目标尚不存在，写入会顺链接在目标处建文件），
//   不论链接在库内库外都 unverifiable。代价：库外经悬空链接的写入也被拒，罕见，可接受。
// ★ TOCTOU：纯判定函数管不了 decide 与落盘之间被换进来的符号链接。调用方应对 resolved 操作、独占创建（'wx' / O_EXCL）、
//   可能时不跟随符号链接（O_NOFOLLOW）。Claude 的 PreToolUse 守卫结构上无法让 Claude 改写到 resolved（Claude 写的是原始路径），
//   所以那条通道保持「软」（spec §4.6 表已如此标注）。
// ★ Task 11 的 .mjs 守卫必须先把 Claude 的工具路径按会话 cwd 转成绝对路径再调 decide（相对路径现在会 unverifiable 硬拒绝）。
// ★ Task 11 的 .mjs 守卫必须照抄：parse / collapse / resolveForPolicy、根校验、必填的 isSymlink、以及 unverifiable 的硬拒绝。
//   照抄版在 resources/agent-hooks/kbPolicy.mjs；**改这里的判定必须同一个提交改它**，policyParity.test.ts 逐字比对两边。
//
// 只评判「库内路径」：不在任何已连接库内的路径一律回 outside，库外路径怎么处置由调用方决定。
// 语义：
//   read  —— 库内一律放行（含 .eas-index 与库根）。
//   write —— 仅 perm==='write' 的库、不在 .eas-index/ 内、且不是库根本身；
//            只读库 → readOnly；.eas-index/ 内 → notIndex；库根本身 → isRoot。
//   index —— 仅 <库根>/.eas-index/ 内（含目录本身），任何 perm 都放行（只读库也要落索引，spec §2 决定 3）；其余 → notIndex。
//   其他任何 op → badOp（未知操作一律拒绝，不落到 write 分支）。
// 判定一律按 resolved（规范路径）；词法上在某库内、真实位置却在库外或别的库 → symlink。
// ★ 放行结果带 resolved：调用方必须对 resolved 做实际操作，不能再用原始输入（否则判定与落盘会对不上）。
//   Windows 路径的 resolved 用 `/` 分隔、盘符小写，Node 能直接使用。
// 失败一律关闭：real 抛非 ENOENT/ENOTDIR 错、路径含 NUL、相对路径 → 库内则 unverifiable，库外 outside；根解析失败或根不是绝对目录（空、`/`、`C:`、`C:\`）→ 该库不参与。
// Windows 风味：两种分隔符；盘符恒小写；每段去掉末尾的点和空格（系统会忽略它们；但 `\\?\` 扩展命名空间里它们是字面字符，不去）；接受 `\\?\` 与 `\\?\UNC\` 前缀。
// 不处理 8.3 短文件名（PROGRA~1 之类）、NTFS 备用数据流。


export type PolicyOp = 'read' | 'write' | 'index'
export type PolicyReason = 'readOnly' | 'outside' | 'symlink' | 'notIndex' | 'isRoot' | 'badOp' | 'unverifiable'
export type PolicyResult = { allow: true; resolved: string } | { allow: false; reason: PolicyReason; use: string }
export interface PolicyRoot { root: string; perm: 'read' | 'write'; name?: string }
export interface PolicyOpts { caseInsensitive?: boolean } // 调用处按 process.platform 决定（darwin/win32 为 true）；默认 false
export interface PolicyFs { real(p: string): string; isSymlink(p: string): boolean }

const INDEX_DIR = '.eas-index'
const WIN_SHAPE = /^(?:[A-Za-z]:|\\\\)/

interface Parsed { root: string; segs: string[]; win: boolean; literal?: boolean }
interface Probe { path: string | null; anc: string | null; dangling?: boolean } // anc：最深的已存在祖先的规范路径（即使整体无法验证也尽量给出）

/** 拆成 根 + 各段（不折叠 `..`）。非绝对 / 含 NUL / 盘符相对（`C:x`、`C:`）→ null。 */
function parse(raw: string): Parsed | null {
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
  let root: string
  let rest: string[]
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
  const segs: string[] = []
  for (const seg of rest) {
    if (seg === '') continue
    if (seg === '.' || seg === '..') { segs.push(seg); continue }
    const stripped = literal ? seg : seg.replace(/[. ]+$/, '') // win32 忽略段末的点和空格
    if (stripped === '') return null // `...` 之类含义不明：拒绝
    segs.push(stripped)
  }
  return { root, segs, win: true, literal }
}

/** 由 Parsed 取前 n 段拼成可交给 realpath 的字符串（Windows 用反斜杠）。 */
function build(p: Parsed, n: number): string {
  const body = p.segs.slice(0, n)
  if (!p.win) return '/' + body.join('/')
  let root = p.root.replace(/\//g, '\\')
  if (p.literal) root = root.startsWith('\\\\') ? '\\\\?\\UNC\\' + root.slice(2) : '\\\\?\\' + root // 交给 realpath 的串要带回 \\?\ 前缀，系统才不会剥段末的点和空格
  const sep = root.endsWith('\\') ? '' : '\\'
  return body.length ? root + sep + body.join('\\') : root
}

/** 折叠 `.` / `..` 得到词法规范形：根 + 段。 */
function collapse(p: Parsed, extra: readonly string[] = []): { text: string; depth: number } {
  const stack: string[] = []
  for (const seg of [...p.segs, ...extra]) {
    if (seg === '.') continue
    if (seg === '..') { stack.pop(); continue }
    stack.push(seg)
  }
  const joined = stack.join('/')
  const text = p.root.endsWith('/') ? p.root + joined : stack.length ? p.root + '/' + joined : p.root
  return { text, depth: stack.length }
}

function lexNorm(raw: string): { text: string; depth: number } | null {
  const p = parse(raw)
  return p ? collapse(p) : null
}

/**
 * 求用于判定的规范路径：对原始路径（不先折叠 `..`）求 realpath；不存在则找最深已存在祖先，
 * 规范祖先 + 不存在的尾巴。永不抛错；无法确认安全时 path 为 null，anc 尽量给出最深已存在祖先。
 */
function probe(absPath: string, io: { realpath(p: string): string; isSymlink(p: string): boolean }): Probe {
  try {
    const p = parse(absPath)
    if (!p) return { path: null, anc: null }
    let bad = false // 遇到过非 ENOENT/ENOTDIR 的错误（ELOOP / EACCES…）：整体无法验证
    for (let i = p.segs.length; i >= 0; i--) {
      let canon: string
      try {
        canon = io.realpath(build(p, i))
      } catch (e) {
        const code = (e as { code?: string } | null)?.code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') bad = true
        continue
      }
      const cp = typeof canon === 'string' ? parse(canon) : null
      if (!cp) return { path: null, anc: null }
      const anc = collapse(cp).text
      const tail = p.segs.slice(i)
      if (bad) return { path: null, anc }
      if (tail.includes('..')) return { path: null, anc } // 不存在的尾巴里有 `..`：无法验证它会落到哪
      if (tail.length > 0) {
        if (typeof io.isSymlink !== 'function') return { path: null, anc } // 缺注入：无法排除悬空链接
        if (io.isSymlink(build(p, i + 1))) return { path: null, anc, dangling: true } // 悬空符号链接（不论它在库内库外）
      }
      return { path: collapse(cp, tail.filter((x) => x !== '.')).text, anc }
    }
    return { path: null, anc: null }
  } catch {
    return { path: null, anc: null }
  }
}

export function resolveForPolicy(absPath: string, io: { realpath(p: string): string; isSymlink(p: string): boolean }): string | null {
  return probe(absPath, io).path
}

const keyOf = (p: string, ci: boolean): string => (ci ? p.toLowerCase() : p)

/** p 在 root 内（含 root 本身）？返回相对部分（'' 表示就是根），不在则 null。两边已是 key 形式。 */
function relIn(root: string, p: string): string | null {
  if (p === root) return ''
  const prefix = root.endsWith('/') ? root : root + '/'
  return p.startsWith(prefix) ? p.slice(prefix.length) : null
}

function deny(reason: PolicyReason, use: string): PolicyResult {
  return { allow: false, reason, use }
}

interface Hit { idx: number; rel: string }

/** 在若干（已 key 化的）根里找包含 p 的最长根。 */
function match(roots: readonly (string | null)[], p: string): Hit | null {
  let best: Hit | null = null
  let bestLen = -1
  for (let i = 0; i < roots.length; i++) {
    const r = roots[i]
    if (r === null) continue
    const rel = relIn(r, p)
    if (rel !== null && r.length > bestLen) { best = { idx: i, rel }; bestLen = r.length }
  }
  return best
}

export function decideForRoots(roots: readonly PolicyRoot[], absPath: string, op: PolicyOp, fs: PolicyFs, opts?: PolicyOpts): PolicyResult {
  const ci = opts?.caseInsensitive === true
  const outside = deny('outside', '该路径不在任何已连接的知识库内，知识库工具只处理库内文件') // i18n-allow: 给模型看的指引
  if (op !== 'read' && op !== 'write' && op !== 'index') {
    return deny('badOp', '未知的操作类型，知识库只支持 read / write / index') // i18n-allow: 给模型看的指引
  }
  // 缺 isSymlink（JS / .mjs 调用方漏注入）时留 undefined：probe 会把任何非空的不存在尾巴判成无法验证
  const io = { realpath: (q: string): string => fs.real(q), isSymlink: (typeof fs.isSymlink === 'function' ? (q: string): boolean => fs.isSymlink(q) : undefined) as (p: string) => boolean }
  const pr = probe(absPath, io)
  const lex = lexNorm(absPath)
  const unverifiable = (name: string | undefined): PolicyResult =>
    deny('unverifiable', `无法确认这条路径指向哪里${name ? `（它落在知识库『${name}』里）` : ''}，一律拒绝；请改用库内真实存在的文件路径`) // i18n-allow: 给模型看的指引
  if (lex === null) return unverifiable(undefined) // 含 NUL / 相对路径 / 非字符串：无法定位，硬拒绝
  const lexRoots: (string | null)[] = []
  const realRoots: (string | null)[] = []
  for (const r of roots) {
    const ln = lexNorm(r.root)
    // 根必须是绝对路径且至少有一段：空、`/`、`C:`、`C:\` 都不能成为库（否则整块盘变成库）
    if (!ln || ln.depth === 0) { lexRoots.push(null); realRoots.push(null); continue }
    const rr = resolveForPolicy(r.root, io)
    const rrParsed = rr === null ? null : parse(rr)
    lexRoots.push(keyOf(ln.text, ci))
    // 根自己解析失败：保留词法根（落在其中的路径 → unverifiable），真实根为 null 不参与匹配
    realRoots.push(rrParsed && rrParsed.segs.length > 0 ? keyOf(rr as string, ci) : null)
  }
  const byLex = match(lexRoots, keyOf(lex.text, ci))
  if (pr.dangling) return unverifiable(byLex ? roots[byLex.idx].name : undefined) // 悬空软链：目标可能落进任何库，不论链接本身在库内库外一律硬拒绝
  if (pr.path === null) {
    // 无法验证：词法在库内、或最深已存在祖先的真实位置在库内 → 硬拒绝；两边都在库外才算 outside
    const byAnc = pr.anc === null ? null : match(realRoots, keyOf(pr.anc, ci))
    const hit = byLex ?? byAnc
    if (hit) return unverifiable(roots[hit.idx].name)
    return outside
  }
  const resolved = pr.path
  const byReal = match(realRoots, keyOf(resolved, ci))
  const label = (i: number): string => (roots[i].name ? `知识库『${roots[i].name}』` : '该知识库') // i18n-allow: 给模型看的指引
  if (!byReal && !byLex) return outside
  if (!byReal && byLex && realRoots[byLex.idx] === null) return unverifiable(roots[byLex.idx].name) // 库根自己解析不了
  if (!byReal || (byLex && byLex.idx !== byReal.idx)) {
    // 词法上在某库内，真实位置却在库外或别的库：符号链接越界
    const i = (byLex as Hit).idx
    return deny('symlink', `这条路径经符号链接指向${label(i)}之外，不允许；请直接用库内的真实文件路径`) // i18n-allow: 给模型看的指引
  }
  const { idx, rel } = byReal
  const base = roots[idx]
  const inIndex = rel === INDEX_DIR || rel.startsWith(INDEX_DIR + '/') // ci 时 rel 已小写，INDEX_DIR 本身是小写
  if (op === 'read') return { allow: true, resolved }
  if (op === 'index') {
    if (inIndex) return { allow: true, resolved }
    return deny('notIndex', `索引操作只能写${label(idx)}的 .eas-index/ 目录；改笔记请用 wiki_write（仅可写库）`) // i18n-allow: 给模型看的指引
  }
  // write
  if (base.perm !== 'write') {
    return deny('readOnly', `${label(idx)}是只读的，不能修改；读取请用 wiki_read，要改请让用户在设置里把它设为可改`) // i18n-allow: 给模型看的指引
  }
  if (rel === '') return deny('isRoot', `不能把${label(idx)}的根目录本身当文件写；请指定库内的具体笔记路径`) // i18n-allow: 给模型看的指引
  if (inIndex) return deny('notIndex', `.eas-index/ 是${label(idx)}的索引目录，不能当笔记写；索引由系统维护`) // i18n-allow: 给模型看的指引
  return { allow: true, resolved }
}

/** 面向完整连接对象的入口：只取 path / perm / name，委托给 decideForRoots。 */
export function decide(
  bases: readonly { path: string; perm: 'read' | 'write'; name: string }[],
  absPath: string,
  op: PolicyOp,
  fs: PolicyFs,
  opts?: PolicyOpts,
): PolicyResult {
  return decideForRoots(bases.map((b) => ({ root: b.path, perm: b.perm, name: b.name })), absPath, op, fs, opts)
}
