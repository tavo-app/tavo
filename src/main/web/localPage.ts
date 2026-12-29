// 本机网页（画布上打开的本机 HTML）的纯判定（任务 6 · 首启 0 期安全批 S2 ①）。
//
// 为什么要它：原来本机 HTML 直接以 `file://` 装进 webview，页面里一句 `fetch('file:///Users/…/.ssh/…')`
// 就能读项目外的任何文件，还能随便联网。现在主进程在挂载时把它换成特权协议
// `eas-page://<host>/<绝对路径>`（localPageSession.ts），host 对应一个「页面根」，
// 协议处理器只给根里面的文件；会话离线（死代理 ＋ 网络闸）。
//
// 这里只放不碰 electron、不碰真实磁盘的部分（磁盘操作一律由调用方注入），单测直接 import：
//   isWideDir / pageRootFor —— 算根（纯字符串）。宽目录（家目录、下载、根目录、应用数据……）不当根，
//                              只放这一个文件和它的附属（`a.*`、`a_files/`）。
//   createPageRoots         —— host ↔ 根的登记表。
//   createRootCache         —— 项目根 / 知识库根的真实路径缓存（异步刷新，挂载时只读缓存，绝不同步 realpath）。
//   resolvePageFile         —— 协议处理器的判定：这个网址能不能给、给哪个真实文件。
//   pageRequestAllowed      —— 会话 onBeforeRequest 的判定。**只看请求本身和挂载时登记的根，不看 getURL()**
//                              （同源 pushState 能把 getURL() 改成别的文件，实测）。
//   pageContentType / rewriteFileUrls —— 回包的类型与编码、把页面里写死的 `file://` 根内引用改成同源路径。
import crypto from 'node:crypto'
import path from 'node:path'
import { within } from '../fileAccess/fsReadGuard.ts'
import { KEY_STEM, refuseReason, sensitiveNameHint } from '../attachments/credentials.ts'
import { ASSISTANT_FILE_PARTITION, isFileUrl, toFileUrl } from '../../shared/localPageUrl.ts'

export const OFFLINE_PARTITION = 'persist:local-page'
/** 任务 7：用户允许联网的页面走这个会话（本任务里挂载恒选离线） */
export const ONLINE_PARTITION = 'persist:local-page-net'
/** 助理文件预览的分区（定义在 shared/localPageUrl.ts，这里转出去给老的引用方） */
export { ASSISTANT_FILE_PARTITION }

/** will-attach-webview 里对一个 webview 怎么办（localPageAttach 照它做）：
 *  - 'skip'            —— 不动（不是本机文件也不在本机网页分区的普通网页；助理预览分区里的非本机网址——网络闸拦主框架）；
 *  - 'offline-only'    —— 不是本机文件却写了本机网页分区：只把分区压回离线（主框架 http 会被网络闸拦）；
 *  - { assistantFile } —— 助理预览分区里的本机文件（任务 8）：只换协议成 `eas-page://a-files/…`，分区不动；
 *                         渲染层给的 `eas-page://<别的 host>/…` 也先换回 file: 再落到 a-files（host 不由渲染层定）；
 *  - { file }          —— 本机文件（`file:`，或渲染层直接给的 `eas-page:` 先换回 file:）：改道。 */
export function attachPlan(partition: unknown, src: unknown): 'skip' | 'offline-only' | { file: string } | { assistantFile: string } {
  const s = typeof src === 'string' && /^eas-page:/i.test(src) ? toFileUrl(src) : src
  if (partition === ASSISTANT_FILE_PARTITION) return typeof s === 'string' && isFileUrl(s) ? { assistantFile: s } : 'skip'
  if (typeof s === 'string' && isFileUrl(s)) return { file: s }
  return partition === OFFLINE_PARTITION || partition === ONLINE_PARTITION ? 'offline-only' : 'skip'
}

/** 页面自己发起的跳转（will-navigate）放不放：只放同一个**已提交**的根。
 *  不许看「正在进的」那个 —— 事件顺序是 did-start-navigation → will-navigate，页面 `location = 'eas-page://别的根/…'`
 *  时 pending 已经是别的根了，拿它比等于跨根放行（复核 2026-11-26 抓出来的）。 */
export function pageNavigationAllowed(url: string, committedHost: string | null): boolean {
  if (!committedHost || !/^eas-page:/i.test(url)) return false
  try { return new URL(url).host.toLowerCase() === committedHost.toLowerCase() } catch { return false }
}

export interface RootPair { raw: string; real: string }
export interface PageRoot { root: string; onlyFile?: string }
export interface WideOpts { home: string; tmp: readonly string[]; priv: readonly string[]; privExcept: readonly string[]; platform: NodeJS.Platform }

const api = (platform: NodeJS.Platform): typeof path.posix => (platform === 'win32' ? path.win32 : path.posix)
const same = (a: string, b: string, platform: NodeJS.Platform): boolean => within(a, b, platform) && within(b, a, platform)

/** 宽目录：**恰等于** 文件系统根、`/Volumes/<x>`、家目录及其祖先、家目录下 Desktop / Documents / Downloads / Eas-Term、tmp 各项；
 *  **等于或在里面** priv（应用数据、助理目录、~/.claude ~/.codex ~/.eas ~/.omp ~/Library）且不在 privExcept（iCloud / 网盘同步目录）。 */
export function isWideDir(dir: string, o: WideOpts): boolean {
  const p = api(o.platform)
  const d = p.normalize(dir).replace(/(.)[\\/]+$/, '$1')
  if (p.dirname(d) === d) return true
  if (o.platform === 'darwin' && /^\/volumes\/[^/]+$/i.test(d)) return true
  if (within(o.home, d, o.platform)) return true
  for (const n of ['Desktop', 'Documents', 'Downloads', 'Eas-Term', 'TAVO']) if (same(d, p.join(o.home, n), o.platform)) return true
  for (const t of o.tmp) if (same(d, t, o.platform)) return true
  if (o.priv.some((x) => within(d, x, o.platform)) && !o.privExcept.some((x) => within(d, x, o.platform))) return true
  return false
}

/** 这个文件属于哪个页面根。纯字符串，不碰磁盘：
 *  罩着它的登记根（别名或真实路径都认）里取最里层、且不宽的那个，root 记真实路径；
 *  没有就退到文件所在目录；那个目录也宽 → 只放这一个文件（onlyFile）。 */
export function pageRootFor(file: string, o: { roots: readonly RootPair[]; wide: (dir: string) => boolean; platform: NodeJS.Platform }): PageRoot {
  const p = api(o.platform)
  const f = p.normalize(file)
  let best: { real: string; depth: number } | null = null
  for (const r of o.roots) {
    if (o.wide(r.raw) || o.wide(r.real)) continue
    for (const base of [r.raw, r.real]) {
      if (!within(f, base, o.platform)) continue
      const depth = p.normalize(base).split(/[\\/]+/).filter(Boolean).length
      if (!best || depth > best.depth) best = { real: r.real, depth }
    }
  }
  if (best) return { root: best.real }
  const dir = p.dirname(f)
  return o.wide(dir) ? { root: dir, onlyFile: f } : { root: dir }
}

/** 'p-' + sha256(root + '\0' + (onlyFile ?? '')) 前 16 位。同一个根永远同一个 host（localStorage 跟着它走，休眠重建后还在）。 */
export function pageHost(r: PageRoot): string {
  return 'p-' + crypto.createHash('sha256').update(r.root + '\0' + (r.onlyFile ?? '')).digest('hex').slice(0, 16)
}

export function createPageRoots(): { register(r: PageRoot): string; get(host: string): PageRoot | undefined } {
  const byHost = new Map<string, PageRoot>()
  return {
    register(r) {
      const host = pageHost(r)
      byHost.set(host, r.onlyFile ? { root: r.root, onlyFile: r.onlyFile } : { root: r.root })
      return host
    },
    get: (host) => byHost.get(host.toLowerCase())
  }
}

/** 项目根 / 知识库根 → 真实路径的缓存。refresh 合并并发（跑着的时候再叫只排一轮）；读不出来或卡住（超时）的根跳过。 */
export function createRootCache(d: { list(): string[]; realpath(p: string): Promise<string>; timeoutMs?: number }): { pairs(): readonly RootPair[]; refresh(): Promise<void> } {
  let pairs: readonly RootPair[] = []
  let running: Promise<void> | null = null
  let queued: Promise<void> | null = null
  const timeout = d.timeoutMs ?? 5000
  // 超时不会取消底层 realpath：卡住的网盘根每刷一次就多压一个卡住的 libuv 线程（默认 4 个），压满后主进程所有异步 fs 都卡。
  // 所以记住「还没回来」的根，回来之前不再对它发 realpath（照样按跳过处理）
  const stuck = new Set<string>()
  const realOf = (p: string): Promise<string | null> => {
    if (stuck.has(p)) return Promise.resolve(null)
    stuck.add(p)
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(null), timeout)
      t.unref?.()
      const done = (r: string | null): void => { stuck.delete(p); clearTimeout(t); resolve(r) }
      d.realpath(p).then((r) => done(r), () => done(null))
    })
  }
  const run = async (): Promise<void> => {
    let list: string[]
    try { list = [...new Set(d.list().filter((p) => typeof p === 'string' && p))] } catch { return }
    const reals = await Promise.all(list.map(realOf))
    pairs = list.flatMap((raw, i) => (reals[i] ? [{ raw, real: reals[i]! }] : []))
  }
  const refresh = (): Promise<void> => {
    if (!running) {
      running = run().finally(() => { running = null })
      return running
    }
    if (!queued) queued = running.then(() => { queued = null; return refresh() })
    return queued
  }
  return { pairs: () => pairs, refresh }
}

/** 宽松解码：合法的 `%XX` 换成字节，裸 `%`（`100%.html`）原样留着 —— 同 Chromium 把 file: 网址换成路径的做法。
 *  `decodeURIComponent` 遇到裸 `%` 会抛，那样名字里带 `%` 的文件就永远打不开。 */
export function decodeUrlPath(p: string): string {
  if (!p.includes('%')) return p
  const bytes: number[] = []
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '%' && /^[0-9a-f]{2}$/i.test(p.slice(i + 1, i + 3))) { bytes.push(parseInt(p.slice(i + 1, i + 3), 16)); i += 2; continue }
    const cp = p.codePointAt(i)!
    if (cp > 0xffff) i++
    bytes.push(...Buffer.from(String.fromCodePoint(cp), 'utf8'))
  }
  return Buffer.from(bytes).toString('utf8')
}

/** eas-page 网址 → 本机绝对路径（已解码、已规整 `..`）。不是 eas-page:、带 NUL、Windows 上没有盘符 → null。
 *  `/~unc/srv/share/x` 只在 Windows 认（`\\srv\share\x`）。 */
export function pagePathOf(url: string, platform: NodeJS.Platform): string | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  if (u.protocol !== 'eas-page:') return null
  const decoded = decodeUrlPath(u.pathname)
  if (!decoded || decoded.includes('\0')) return null
  // win32：盘符以外的冒号一律解不出（修复轮 1）——`a.txt:stream`、`.env::$DATA` 是 NTFS 备用数据流，名字带冒号就绕开了按文件名的判定
  if (decoded.startsWith('/~unc/')) {
    if (platform !== 'win32' || decoded.includes(':')) return null
    return path.win32.normalize('\\\\' + decoded.slice('/~unc/'.length).replace(/\//g, '\\'))
  }
  if (platform === 'win32') {
    if (!/^\/[a-z]:\//i.test(decoded) || decoded.slice(3).includes(':')) return null
    return path.win32.normalize(decoded.slice(1))
  }
  return path.posix.normalize(decoded)
}

type Why = 'bad-url' | 'no-root' | 'missing' | 'outside' | 'blocked'

/** 字面判定（不碰磁盘）：这个路径在不在页面根里（root 或它的别名写法 aliases 之一之下；有 onlyFile 时再按附属规则）。
 *  给 rewriteFileUrls 的 inRoot 用；真正给不给文件仍以 resolvePageFile 的真实路径判定为准。 */
export function rootAllowsPath(r: PageRoot, file: string, platform: NodeJS.Platform, aliases: readonly string[] = []): boolean {
  if (![r.root, ...aliases].some((b) => within(file, b, platform))) return false
  if (!r.onlyFile) return true
  if (onlyFileAllows(file, r.onlyFile, platform)) return true
  const p = api(platform)
  return aliases.some((a) => within(file, a, platform) && onlyFileAllows(p.join(r.root, p.relative(a, file)), r.onlyFile!, platform))
}

/** onlyFile 放行：它自己、同目录同名前缀（a.html → a.*）、`<a>_files/` 之内 */
function onlyFileAllows(file: string, only: string, platform: NodeJS.Platform): boolean {
  const p = api(platform)
  if (same(file, only, platform)) return true
  const dir = p.dirname(only)
  const stem = p.basename(only).replace(/\.[^.]*$/, '')
  if (!stem) return false
  if (within(file, p.join(dir, stem + '_files'), platform) && !same(file, p.join(dir, stem + '_files'), platform)) return true
  if (!same(p.dirname(file), dir, platform)) return false
  const name = p.basename(file)
  const fold = platform === 'darwin' || platform === 'win32' ? (s: string) => s.toLowerCase() : (s: string) => s
  return fold(name).startsWith(fold(stem) + '.')
}

const PAGE_EXT = new Set(['html', 'htm', 'xhtml'])
/** 允许联网的本机网页会话里不给的密钥类文件（发版前修复 T2 / S5）：页面能 fetch 同项目里的文件再发出去，
 *  所以 `.env` / `.env.*`、`*.pem` / `*.key`、`*.p12` / `*.pfx` 等私钥容器、`id_rsa*` 这类私钥名、`.npmrc` / `.netrc`、
 *  路径里有 `.ssh` / `.aws` 这类凭证目录的一律不给。名单复用资产箱那边的两条（attachments/credentials：`refuseReason` 的扩展名与
 *  凭证目录段、`sensitiveNameHint` 的文件名），不另起一套；只多认 `id_rsa.*` 这种带后缀的私钥备份。
 *  网页文件本身（.html / .htm / .xhtml）不按名字拦：用户打开的页面叫 `secrets.html` 也得打得开。只看字符串、不读内容 */
export function netSecretFile(rawFile: string, platform: NodeJS.Platform): boolean {
  const p = api(platform)
  // 先 NFKC（修复轮 1）：APFS 按 Unicode 折叠大小写，`id_rſa`（U+017F）、`tls.Key`（开尔文符号 U+212A）在盘上就是 id_rsa / tls.key，
  // 而非 win32 的 fs.realpath 回的是请求的写法、不是盘上的名字——不规整的话字面与真实路径两道判定都认不出。扩展名的小写也在规整之后做
  const file = rawFile.normalize('NFKC')
  const name = p.basename(file)
  if (refuseReason(file, null, { homes: [], platform })) return true
  if (PAGE_EXT.has(p.extname(name).slice(1).toLowerCase())) return false
  return sensitiveNameHint(name) || KEY_STEM.test(name)
}

/** 协议处理器的判定。顺序有讲究：
 *  - 根外的一律报 outside —— 哪怕文件不存在（不然页面能拿 404 / 403 的差别探出根外有没有某个文件）；
 *  - 联网会话的密钥类文件（d.secret，netSecretFile）按请求的路径字面先判、在不在都报 blocked（403），之后真实路径再判一次（软链）——
 *    同样不让页面拿 403 / 404 探出项目里有没有 `.env`；
 *  - 判「在不在根里」用真实路径对真实根（软链指出去 = outside；别名根照样认）；
 *  - onlyFile 的附属规则在真实路径上再判一次（`a.css` 是指向别处的软链也算出去）。 */
export async function resolvePageFile(url: string, d: { get(host: string): PageRoot | undefined; realpath(p: string): Promise<string>; isFile(p: string): Promise<boolean>; blocked(real: string): boolean; secret?(p: string): boolean; platform: NodeJS.Platform }): Promise<{ ok: true; file: string } | { ok: false; why: Why }> {
  const want = pagePathOf(url, d.platform)
  if (!want) return { ok: false, why: 'bad-url' }
  let host: string
  try { host = new URL(url).host } catch { return { ok: false, why: 'bad-url' } }
  const r = d.get(host)
  if (!r) return { ok: false, why: 'no-root' }
  if (d.secret?.(want)) return { ok: false, why: 'blocked' }
  const p = api(d.platform)
  const lexicalOk = (within(want, r.root, d.platform)) && (!r.onlyFile || onlyFileAllows(want, r.onlyFile, d.platform))
  let realRoot: string
  try { realRoot = await d.realpath(r.root) } catch { return { ok: false, why: lexicalOk ? 'missing' : 'outside' } }
  let real: string
  try { real = await d.realpath(want) } catch {
    // 文件不在：只看字面（真实根 / 字面根两种写法都算），根外一律 outside
    const viaReal = within(want, realRoot, d.platform)
    return { ok: false, why: lexicalOk || viaReal ? 'missing' : 'outside' }
  }
  if (!within(real, realRoot, d.platform)) return { ok: false, why: 'outside' }
  if (r.onlyFile) {
    const realOnly = p.join(realRoot, p.relative(r.root, r.onlyFile))
    if (!onlyFileAllows(want, r.onlyFile, d.platform) || !onlyFileAllows(real, realOnly, d.platform)) return { ok: false, why: 'outside' }
  }
  if (!(await d.isFile(real).catch(() => false))) return { ok: false, why: 'missing' }
  if (d.blocked(real)) return { ok: false, why: 'blocked' }
  return { ok: true, file: real }
}

/** 本机网页会话的 onBeforeRequest 判定。hosts = 这个 guest 已提交的 ＋ 正在进的根；空 = 认不出是谁发的（SharedWorker 没有 webContentsId，实测）。
 *  - data: / blob: / about: 放行（页面自己生成的内容，不出本机）；
 *  - eas-page: 只放 hosts 里的根；认不出来源时只放主框架（guest 第一次加载时还没记上）；
 *  - http(s) / ws(s)：离线拦并报 'net'（任务 7 据此提示「这个页面想联网」）；允许联网时子资源放行，主框架跳走一律拦；
 *  - 其余（file: / filesystem: / chrome: …）一律拦。 */
export function pageRequestAllowed(o: { url: string; resourceType: string; hosts: readonly string[]; online: boolean }): { allow: boolean; report: 'net' | null } {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(o.url)?.[1]?.toLowerCase() ?? ''
  if (scheme === 'data' || scheme === 'blob' || scheme === 'about') return { allow: true, report: null }
  if (scheme === 'eas-page') {
    let host = ''
    try { host = new URL(o.url).host.toLowerCase() } catch { return { allow: false, report: null } }
    if (o.hosts.some((h) => h.toLowerCase() === host)) return { allow: true, report: null }
    return { allow: o.hosts.length === 0 && o.resourceType === 'mainFrame', report: null }
  }
  if (scheme === 'http' || scheme === 'https' || scheme === 'ws' || scheme === 'wss') {
    if (o.resourceType === 'mainFrame') return { allow: false, report: null }
    return o.online ? { allow: true, report: null } : { allow: false, report: 'net' }
  }
  return { allow: false, report: null }
}

const MIME: Record<string, string> = {
  html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript',
  json: 'application/json', map: 'application/json', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', xml: 'application/xml', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm', pdf: 'application/pdf', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  vtt: 'text/vtt'
}
const TEXTUAL = /^text\/|^application\/(json|xml|xhtml\+xml)$|^image\/svg\+xml$|^model\/gltf\+json$/

/** 回包的 Content-Type。文本类：有 BOM 或前 1024 字节写了 charset → 不带（交给页面自己的声明）；
 *  否则合法 UTF-8 才带 `charset=utf-8`；GBK 之类没写的 → 不带（强加 utf-8 会把 GBK 弄乱，不带又会把没声明的 UTF-8 弄乱，实测两头都撞过）。 */
export function pageContentType(file: string, head: Buffer): string {
  const ext = path.extname(file).slice(1).toLowerCase()
  const mime = MIME[ext] ?? 'application/octet-stream'
  if (!TEXTUAL.test(mime)) return mime
  if ((head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) || (head[0] === 0xfe && head[1] === 0xff) || (head[0] === 0xff && head[1] === 0xfe)) return mime
  if (/charset\s*=|@charset/i.test(head.subarray(0, 1024).toString('latin1'))) return mime
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true })
    return mime + '; charset=utf-8'
  } catch {
    return mime
  }
}

const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>|$)/gi
const TAG = /<[a-zA-Z][^>]*>/g
const ATTR = /(\s(?:href|src|poster|data|action)\s*=\s*)(["']?)(file:[^"'\s>]*)/gi
const CSS_URL = /(url\(\s*)(["']?)(file:[^"')\s]*)/gi

/** 把页面里写死的、**根内**的 `file://` 引用改成同源路径（`/a/b.css`，UNC 改 `/~unc/srv/…`）。
 *  只动标签里的 href / src / poster / data / action 属性与 url()（style 块、style 属性、css 文件）；
 *  脚本内容、正文文字、根外的引用一律不动。按 latin1 逐字节处理，非 ASCII 原样保留；
 *  inRoot 收到的是解码后的路径（`/Users/x/a.css`、`C:/a.css`、UNC 是 `//srv/share/a.css`）。没改动时原样返回同一块 Buffer。 */
export function rewriteFileUrls(body: Buffer, inRoot: (decodedPath: string) => boolean): Buffer {
  const s = body.toString('latin1')
  let changed = false
  const convert = (ref: string): string => {
    const m = /^file:\/\/([^/?#]*)(\/[^?#]*)?([?#].*)?$/is.exec(ref)
    if (!m) return ref
    const host = m[1].toLowerCase()
    const p = m[2] ?? '/'
    const decoded = decodeUrlPath(Buffer.from(p, 'latin1').toString('utf8'))
    let check: string
    let out: string
    if (host && host !== 'localhost') { check = '//' + host + decoded; out = '/~unc/' + m[1] + p }
    else if (/^\/[a-z]:\//i.test(decoded)) { check = decoded.slice(1); out = p }
    else { check = decoded; out = p }
    if (!inRoot(check)) return ref
    changed = true
    return out + (m[3] ?? '')
  }
  const fixAttrs = (t: string): string => t.replace(ATTR, (_a, pre: string, q: string, ref: string) => pre + q + convert(ref))
  const fixUrls = (t: string): string => t.replace(CSS_URL, (_a, pre: string, q: string, ref: string) => pre + q + convert(ref))
  const fixChunk = (t: string): string => fixUrls(t.replace(TAG, fixAttrs))
  let out = ''
  let last = 0
  for (const m of s.matchAll(SCRIPT)) {
    out += fixChunk(s.slice(last, m.index)) + fixAttrs(m[1]) + m[2] + m[3]
    last = m.index! + m[0].length
  }
  out += fixChunk(s.slice(last))
  return changed ? Buffer.from(out, 'latin1') : body
}
