// 本机网页的协议、会话与 guest 接线（任务 6 · 首启 0 期安全批 S2 ①）。纯判定在 localPage.ts，单测在那边。
//
// 一条链：
//   1. 挂载（index.ts 的 will-attach-webview → localPageAttach）：只动 `file:` 的 webview —— 算页面根、登记成 host、
//      把 src 换成 `eas-page://<host>/<路径>`、分区由主进程定：用户点过「允许联网」的文件（local-page-net.json）走 ONLINE_PARTITION，
//      其余一律 OFFLINE_PARTITION（渲染层给的分区不算数）。渲染层节点里仍记 `file://`，换页靠拆掉 guest 重建
//      （renderer/features/web/localNav.ts），不对本机网页 guest loadURL。
//   2. 协议处理器（两个本机网页会话共用一个）：resolvePageFile 过了才给文件，只给根里面的。
//   3. 会话：离线会话 sealSession 设一个连不上的代理（socks5://127.0.0.1:1，loopback 也进代理），
//      webRequest 网络闸（pageRequestAllowed），权限只放全屏与写剪贴板（webPermissions 'local'）。
//      联网会话不封代理、UA 去掉应用标记；网络闸照样只放子资源、主框架不许跳网页。
//   4. guest（installLocalPageGuest）：页面自己只能跳同根、不许开窗、WebRTC 只走代理（= 走不通）。
//      被拦的「想联网 / 想跳去别处 / 想开窗」进提示盒子并通知渲染层（任务 7，LocalPageBar），由用户点头。
//   5. IPC（registerLocalPageHandlers）：只认发起窗口自己的、本机网页会话的 webview。**只有人点得开联网**：
//      AI 工具 / 插件桥 / 手机 / 团队 / 定时都不引用这几条（localPageBarWiring.test.ts 钉着）。
//
// 实测过、决定了这里形状的几件事（2026-11-25 spike，别「简化」掉）：
//   - session.webRequest 看不见 dedicated worker 里的 `fetch('file://…')` —— 所以必须换成自定义协议，光靠网络闸关不住读文件。
//   - WebRTC TCP 中继 / WebTransport / FedCM 绕过 webRequest —— 死代理把它们关住；WebRTC 再加 disable_non_proxied_udp。
//   - DNS 预取关不住（残留：页面能让本机解析一个域名，但连不上；01 图纸记着）。
//   - 同源 pushState 能改 getURL() —— 放行与否只看挂载时登记的根和 did-navigate / did-start-navigation 记下的 host，**不读 getURL()**。
//   - 协议处理器里 request.destination 恒空、也没有 Sec-Fetch-Dest —— 主文档靠 Accept 以 text/html 开头认（失败回 Response.error()，
//     页面看到 did-fail-load；子资源回 404 / 403）。
//   - did-attach 时 getWebContentsId() 会抛 —— guest 状态在 web-contents-created 里按 contents.id 记，不靠它。
//   - 封不上（setProxy 抛错）→ 本机网页一律给 `eas-page://p-none/…`（会 did-fail-load），**绝不降级成不封**。
import { app, session, shell, webContents as allContents, type BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { declarePrivilegedScheme } from '../privilegedSchemes'
import { ASSISTANT_FILE_HOST, ASSISTANT_FILE_PARTITION, BROWSER_PARTITION, LOCAL_PAGE_SCHEME, isFileUrl, toFileUrl, toLocalPageUrl, type LocalNotice } from '../../shared/localPageUrl.ts'
import { googleOpenTarget, googlePageOf } from './googleSignin.ts'
import { FILE_MAX_BYTES, assistantPreviewFileOf, assistantPreviewRequestAllowed, resolveAssistantFile } from '../assistant/files.ts'
import { createNoticeBox, createPageNet, createPushThrottle, displayUrlOf } from './localPageNet.ts'
import { guardedHandle } from '../ipcGuard.ts'
import { stripAppTokens } from './webUserAgent.ts'
import {
  OFFLINE_PARTITION, ONLINE_PARTITION, attachPlan, pageNavigationAllowed, createPageRoots, createRootCache, isWideDir, pagePathOf, pageRootFor,
  pageRequestAllowed, pageContentType, resolvePageFile, rewriteFileUrls, rootAllowsPath, netSecretFile, type PageRoot, type WideOpts
} from './localPage.ts'
import { parseByteRange } from '../byteRange.ts'
import { sensitiveFileLocation, within } from '../fileAccess/fsReadGuard.ts'
import { fileBody } from '../fileAccess/fileBody.ts'
import { hardenSessionPermissions } from './webPermissions.ts'
import { applicationHome } from '../appHome.ts'
import { hostHomes, tempRootsOf, toolDirsOf } from '../fileAccess/wideRoots.ts'
import { assistantRoot } from '../assistant/service.ts'
import { allBaseRoots } from '../wiki/paths'
import { onRootsChanged } from '../projects/rootsChanged.ts'
import { projectRootPaths } from '../projects/builtinRoot.ts'

/** 回包时改写 file:// 引用的上限：再大就原样流式给（改写要整份进内存） */
const REWRITE_MAX = 5 * 1024 * 1024
/** 认不出编码时看的字节数（pageContentType 只看开头） */
const HEAD_BYTES = 64 * 1024
const FAIL_HOST = 'p-none'

/** 与 fsGuard.realResolve 同一套：Windows 走 native（8.3 短名归一），其余走 JS 版；异步，绝不在主进程同步 realpath 项目根。 */
const realpathAsync: (p: string) => Promise<string> = process.platform === 'win32' ? promisify(fs.realpath.native) : promisify(fs.realpath)
const isFile = async (p: string): Promise<boolean> => (await fs.promises.stat(p)).isFile()

const pageRoots = createPageRoots()
/** builtin 根（起步项目）身份校验用的同步 io：只对 builtin 条目调（普通项目不碰盘），与 fsGuard.realResolve 同口径 */
const builtinIo = {
  real: (p: string): string => (process.platform === 'win32' ? fs.realpathSync.native(p) : fs.realpathSync(p)),
  stat: (p: string) => fs.statSync(p, { bigint: true })
}
/** 项目根 ＋ 所有知识库根（只读库也算）。直接读 projects.json，同 fsGuard（不依赖 projects.ts 的初始化顺序）。
 *  项目条目先过 builtinRoot.projectRootPaths（首启 C 期任务 8，计划评审重要 12）：起步根被换成同名新目录 / 软链就不再是本机网页的根。
 *  它在根缓存刷新（createRootCache.run）开头同步跑——挂载时顺手发的那次刷新也会走到，和这里本来就有的同步 readFileSync 一样；
 *  所以同步 realpath / stat **只对 builtin 条目**做（起步项目在本机家目录 / 验收临时目录里，不是网盘），普通项目照旧交给缓存异步 realpath */
function listRoots(): string[] {
  let projects: string[] = []
  try {
    projects = projectRootPaths(JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'projects.json'), 'utf8')), builtinIo)
  } catch { /* 没有 / 坏了 = 没有项目根 */ }
  let bases: string[] = []
  try { bases = allBaseRoots() } catch { /* 同上 */ }
  return [...projects, ...bases]
}
const rootCache = createRootCache({ list: listRoots, realpath: realpathAsync })

let offlineSealed = false
/** 助理文件预览的会话（ASSISTANT_FILE_PARTITION）封好没有：没封好挂载一律给 p-none */
let assistantSealed = false

/** 「允许联网」的记录（userData/local-page-net.json）。头一次用时才读；installLocalPages 里先读一次，挂载时不碰盘 */
let netStore: ReturnType<typeof createPageNet> | null = null
const netOf = (): ReturnType<typeof createPageNet> => (netStore ??= createPageNet({ file: path.join(app.getPath('userData'), 'local-page-net.json') }))
const pageNet = { has: (f: string): boolean => netOf().has(f), set: (f: string, on: boolean): void => netOf().set(f, on) }
/** 每个 guest 最近一条没处理的提示（主框架 did-navigate / guest 销毁时清） */
const notices = createNoticeBox()

/** 推送限频（每个 guest 每秒最多一条，压住的过一秒推最新的；dom-ready 补取也拿得到最新的） */
const pushes = createPushThrottle()

/** 进提示盒子（同一类去重见 createNoticeBox），进了就通知这个 guest 所在的窗口（渲染层 LocalPageBar）。
 *  盒子里与推出去的都是**显示用**的网址（去 userinfo、截 2KB，displayUrlOf）；要真打开的完整网址主进程自己留（GuestState.window） */
function notify(guest: WebContents, n: LocalNotice): void {
  const shown: LocalNotice = n.kind === 'net' ? n
    : n.kind === 'google' ? { kind: 'google', via: n.via, url: displayUrlOf(n.url) }
    : { kind: n.kind, url: displayUrlOf(n.url) }
  if (guest.isDestroyed() || !notices.put(guest.id, shown)) return
  const id = guest.id
  pushes.push(id, () => {
    const latest = notices.peek(id)
    const host = guest.isDestroyed() ? null : guest.hostWebContents
    if (latest && host && !host.isDestroyed()) host.send('localPage:notice', { guestId: id, notice: latest })
  })
}

/** 先把 local-page-net.json 读进来（installLocalPages 调）：挂载时（will-attach-webview）不碰盘 */
function preloadPageNet(): void {
  netOf().has('')
}

/** 被拦的跳转目标给用户看的样子：网页原样、本机网页（含别的根）换回 file://、拖进来的 file: 原样；别的协议不提示 */
function navTargetOf(url: string): string | null {
  if (/^https?:/i.test(url) || isFileUrl(url)) return url
  if (/^eas-page:/i.test(url)) return toFileUrl(url)
  return null
}

/** 家目录、工具目录、临时目录根与拦目录（projects.folderGuardCtx）同一份来源：wideRoots.ts */
function homes(): string[] { return hostHomes() }

function wideOpts(): WideOpts {
  const home = applicationHome()
  const platform = process.platform
  const p = platform === 'win32' ? path.win32 : path.posix
  const tmp = tempRootsOf(os.tmpdir(), platform)
  const priv = [app.getPath('userData'), assistantRoot(), ...toolDirsOf(hostHomes(), platform)]
  if (platform === 'darwin') priv.push(p.join(home, 'Library'))
  if (platform === 'win32') priv.push(p.join(home, 'AppData'))
  const privExcept = platform === 'darwin' ? [p.join(home, 'Library', 'Mobile Documents'), p.join(home, 'Library', 'CloudStorage')] : []
  return { home, tmp, priv, privExcept, platform }
}

/** 敏感凭证位置，或在私有目录（应用数据 / 助理 / ~/.claude …）里且不是被打开的那个文件本身 */
function isBlocked(real: string, onlyReal: string | null): boolean {
  if (sensitiveFileLocation(real, homes(), process.platform)) return true
  const o = wideOpts()
  const inPriv = o.priv.some((x) => within(real, x, o.platform)) && !o.privExcept.some((x) => within(real, x, o.platform))
  return inPriv && !(onlyReal && within(real, onlyReal, o.platform) && within(onlyReal, real, o.platform))
}

export function registerLocalPageScheme(): void {
  declarePrivilegedScheme({ scheme: LOCAL_PAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } })
}

export function isLocalPageSession(sess: Session): boolean {
  return sess === session.fromPartition(OFFLINE_PARTITION) || sess === session.fromPartition(ONLINE_PARTITION)
}

/** will-attach-webview 里、hardenWebviewPreferences 之后调。只动 `file:`。
 *  网址解析不了 / 会话没封上 → 照样给一个会 did-fail-load 的 `eas-page://p-none/…`，**不给 about:blank**
 *  （about:blank 会触发 did-navigate，渲染层把节点原来的网址盖掉）。 */
export function localPageAttach(prefs: Record<string, unknown>, params: Record<string, string>): void {
  // 助理文件预览（ASSISTANT_FILE_PARTITION）只换协议、host 固定 a-files、分区不动（任务 8）；渲染层直接给 eas-page:（或自己挑了联网的那个本机网页分区）
  // 也不算数：一律当 file: 重新算根、回离线会话。判定在 localPage.attachPlan（单测钉着）
  const plan = attachPlan(prefs.partition, params.src)
  if (plan === 'skip') return
  if (typeof plan === 'object' && 'assistantFile' in plan) {
    // 会话没封上（死代理 / 协议处理器没装好）→ 给 p-none：那个会话的处理器只认 a-files，必然打不开，绝不退回 file://
    params.src = toLocalPageUrl(plan.assistantFile, assistantSealed ? ASSISTANT_FILE_HOST : FAIL_HOST) ?? `${LOCAL_PAGE_SCHEME}://${FAIL_HOST}/`
    return
  }
  if (plan === 'offline-only') { prefs.partition = OFFLINE_PARTITION; return }
  const src = plan.file
  prefs.partition = OFFLINE_PARTITION
  void rootCache.refresh().catch(() => {}) // 挂载只读缓存；顺手发一次不等结果的刷新
  const failing = toLocalPageUrl(src, FAIL_HOST) ?? `${LOCAL_PAGE_SCHEME}://${FAIL_HOST}/`
  const file = pagePathOf(failing, process.platform)
  if (!offlineSealed || !file) { params.src = failing; return }
  // 用户点过「允许联网」的文件走联网会话（键 = committedFileOf 给的同一种路径）。**放行与否只在这里定**：之后网络闸只看会话，不读 pageNet
  prefs.partition = pageNet.has(file) ? ONLINE_PARTITION : OFFLINE_PARTITION
  const o = wideOpts()
  const root = pageRootFor(file, { roots: rootCache.pairs(), wide: (d) => isWideDir(d, o), platform: process.platform })
  const host = pageRoots.register(root)
  params.src = toLocalPageUrl(src, host) ?? failing
}

async function readHead(file: string, n: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let got = 0
  // createReadStream 能读 asar 里的文件（应用自带网页），fs.promises.open 在 asar 里要先解包
  for await (const c of fs.createReadStream(file, { start: 0, end: n - 1 })) { chunks.push(c as Buffer); got += (c as Buffer).length; if (got >= n) break }
  return Buffer.concat(chunks)
}

const streamBody = (file: string, start: number, end: number): ReadableStream => fileBody(file, { start, end })

/** 页面里写死的 file:// 根内引用改成同源路径：按根（含它的别名写法）与 onlyFile 规则字面判 */
function inRootOf(r: PageRoot): (decoded: string) => boolean {
  const aliases = rootCache.pairs().filter((p) => within(p.real, r.root, process.platform) && within(r.root, p.real, process.platform)).map((p) => p.raw)
  return (decoded) => {
    const f = process.platform === 'win32' ? path.win32.normalize(decoded) : path.posix.normalize(decoded)
    return rootAllowsPath(r, f, process.platform, aliases)
  }
}

/** online = 这是「允许联网」会话的处理器：密钥类文件（netSecretFile，字面与真实路径各判一次）回 403——页面读得到就能发出去。
 *  离线会话不拦（读得到也发不出去）。两个会话的处理器是同一个函数、各绑各的 online（installLocalPages） */
async function handlePageRequest(request: Request, online: boolean): Promise<Response> {
  const html = (request.headers.get('accept') ?? '').toLowerCase().startsWith('text/html')
  const fail = (status: number): Response => (html ? Response.error() : new Response(null, { status, headers: { 'Cache-Control': 'no-cache' } }))
  let host = ''
  try { host = new URL(request.url).host } catch { return fail(404) }
  const root = pageRoots.get(host)
  const onlyReal = root?.onlyFile ? await realpathAsync(root.onlyFile).catch(() => null) : null
  const secret = online ? (p: string): boolean => netSecretFile(p, process.platform) : undefined
  const r = await resolvePageFile(request.url, {
    get: (h) => pageRoots.get(h), realpath: realpathAsync, isFile, secret,
    blocked: (real) => isBlocked(real, onlyReal) || !!secret?.(real), platform: process.platform
  })
  if (!r.ok || !root) return fail(r.ok ? 404 : r.why === 'outside' || r.why === 'blocked' ? 403 : 404)
  try {
    const size = (await fs.promises.stat(r.file)).size
    const range = parseByteRange(request.headers.get('range'), size)
    const base = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
    if (range === 'none' && size <= REWRITE_MAX) {
      const buf = await fs.promises.readFile(r.file)
      const type = pageContentType(r.file, buf)
      const body = /^text\/(html|css)\b/.test(type) ? rewriteFileUrls(buf, inRootOf(root)) : buf
      return new Response(new Uint8Array(body) as Uint8Array<ArrayBuffer>, { status: 200, headers: { ...base, 'Content-Type': type, 'Content-Length': String(body.length) } })
    }
    const type = pageContentType(r.file, size > 0 ? await readHead(r.file, Math.min(HEAD_BYTES, size)) : Buffer.alloc(0))
    if (range === 'none') {
      return new Response(size > 0 ? streamBody(r.file, 0, size - 1) : null, { status: 200, headers: { ...base, 'Content-Type': type, 'Content-Length': String(size) } })
    }
    return new Response(streamBody(r.file, range.start, range.end), {
      status: 206,
      headers: { ...base, 'Content-Type': type, 'Content-Length': String(range.end - range.start + 1), 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }
    })
  } catch {
    return fail(404)
  }
}

/** 助理文件预览会话（ASSISTANT_FILE_PARTITION）的协议处理器：只认 `eas-page://a-files/…` 且 assistantPreviewFileOf 认的（files/ 与 定时任务/ 里的真实文件，
 *  记忆 / 别的 host / 助理目录外 / 不存在一律不给）。文件 ≤ 512KB（files.ts 存的上限 FILE_MAX_BYTES；先 stat，超了回 404），整份读、不做 Range；页面里写死的 `file://` 引用指向同样认的文件才改写成同源 */
async function handleAssistantRequest(request: Request): Promise<Response> {
  const html = (request.headers.get('accept') ?? '').toLowerCase().startsWith('text/html')
  const fail = (status: number): Response => (html ? Response.error() : new Response(null, { status, headers: { 'Cache-Control': 'no-cache' } }))
  const root = assistantRoot()
  const file = assistantPreviewFileOf(root, request.url)
  if (!file) return fail(403)
  try {
    // 先 stat：files/ 里按说都 ≤ FILE_MAX_BYTES（assistant_save_file 存的上限），但别的进程 / 用户能往里塞大文件，整份读进主进程内存不行
    if ((await fs.promises.stat(file)).size > FILE_MAX_BYTES) return fail(404)
    const buf = await fs.promises.readFile(file)
    const type = pageContentType(file, buf)
    const body = /^text\/(html|css)\b/.test(type) ? rewriteFileUrls(buf, (decoded) => resolveAssistantFile(root, path.normalize(decoded)) !== null) : buf
    return new Response(new Uint8Array(body) as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(body.length), 'Cache-Control': 'no-cache' } })
  } catch {
    return fail(404)
  }
}

// ── guest 状态：已提交的根 ＋ 正在进的根（子资源请求和提交通知走两条管道，只认已提交的会偶发拦掉页首的样式脚本）
/** committed / pending = 根（host）；file / url = 已提交的本机文件路径与 eas-page 网址；window = 最近一次被拦的 http(s) 开窗（openWindow 只开它） */
interface GuestState { committed: string | null; pending: string | null; file: string | null; url: string | null; window: string | null }
const guests = new Map<number, GuestState>()
const hostOf = (url: string): string | null => {
  if (!/^eas-page:/i.test(url)) return null
  try { return new URL(url).host.toLowerCase() } catch { return null }
}
function hostsOf(id: number | undefined): string[] {
  if (id === undefined) return []
  const g = guests.get(id)
  return g ? [g.committed, g.pending].filter((h): h is string => !!h) : []
}

/** 已提交的本机文件路径（只在主框架 did-navigate 更新，同文档跳转不算）。任务 7 / 8 的提示用 */
export function committedFileOf(guestId: number): string | null {
  return guests.get(guestId)?.file ?? null
}

/** web-contents-created 里、本机网页会话的 webview guest 走这里（index.ts 在通用分支之前调用并 return）。 */
export function installLocalPageGuest(contents: WebContents, routeFavorites: (url: string) => boolean): void {
  const id = contents.id
  const g: GuestState = { committed: null, pending: null, file: null, url: null, window: null }
  /** 这个 guest 在不在联网会话里（挂载时 localPageAttach 按 pageNet 定的，之后不变） */
  const online = contents.session === session.fromPartition(ONLINE_PARTITION)
  guests.set(id, g)
  contents.once('destroyed', () => { guests.delete(id); notices.clear(id); pushes.forget(id) })
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    g.pending = hostOf(details.url)
  })
  contents.on('did-navigate', (_e, url) => {
    g.committed = hostOf(url)
    g.pending = null
    g.file = g.committed ? pagePathOf(url, process.platform) : null
    g.url = g.committed ? url : null
    g.window = null
    notices.clear(id) // 整页导航：上一页的提示作废，net 从这页起重新报第一条
  })
  // 主框架没进成：正在进的根作废，否则网络闸会一直放行它的子资源。两条都要：出错走 did-fail-load；
  // 被中止的（ERR_ABORTED：window.stop()、被新导航顶掉、宿主 stop()）**只发 did-fail-provisional-load**、不发 did-fail-load。
  // 页面自己跳别的根那条由下面 will-navigate 拦下时清掉，不靠这两条。
  contents.on('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) g.pending = null })
  contents.on('did-fail-provisional-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) g.pending = null })
  contents.on('will-navigate', (event, url) => {
    if (routeFavorites(url)) { event.preventDefault(); g.pending = null; return }
    // **只和已提交的根比**（pageNavigationAllowed）：这时 did-start-navigation 已经把 pending 设成目标了
    // 站内链接、同根的别的页面。联网会话里只许去**也放行过**的文件：没放行过的不能借这个 guest 留在联网会话里
    if (pageNavigationAllowed(url, g.committed) && (!online || pageNet.has(pagePathOf(url, process.platform) ?? ''))) return
    event.preventDefault() // 跳网页 / 跳别的根 / 联网会话里跳没放行过的文件 / location / 表单 / 拖进来的文件：都不准，问用户
    g.pending = null
    const target = navTargetOf(url)
    if (target) notify(contents, { kind: 'nav', url: target })
  })
  // 开窗一律不准，问用户：网页 → 「打开」开受控小窗（openWindow，只开这里记下的那条）；同根 / 别的本机文件 → 新节点；
  // 空白窗（window.open('')，打印 / 导出常用）→ 「用系统浏览器打开」这一页
  contents.setWindowOpenHandler(({ url }) => {
    const web = /^https?:/i.test(url)
    g.window = web ? url : null
    notify(contents, { kind: 'window', url: web || isFileUrl(url) ? url : /^eas-page:/i.test(url) ? toFileUrl(url) : 'about:blank' })
    return { action: 'deny' }
  })
}

/** 网页会话（persist:browser 等）的 guest 被拖进本机文件（will-navigate 到 file:）：拦下、提示「想打开」，点了在本节点重建成本机网页。
 *  返回 true = 是这种情况（调用方 preventDefault） */
export function browserFileNav(contents: WebContents, url: string): boolean {
  if (!isFileUrl(url)) return false
  notify(contents, { kind: 'nav', url })
  return true
}

// ── 网页节点（persist:browser）的 Google 登录引导：Google 拒绝在嵌入式网页视图里登录（拦截页 /signin/rejected），
// 认出登录页 / 拦截页就在节点顶部提示「用系统浏览器登录」。判定在 googleSignin.ts（零 electron）。
// **不改 UA 去骗 Google**：那是和 Google 的风控对抗，迟早被识破、还可能连累账号；正路是交给系统浏览器。
/** lastSignin = 这个 guest 最近一次走到的登录页（拦截页回它）；target = 条上「用系统浏览器打开」要开的完整网址（显示形态会截断）；
 *  url = 主框架当前网址（did-navigate / did-navigate-in-page 记的，弹窗提示用它；本文件不读 getURL()，结构测试钉着） */
interface BrowserGuestState { lastSignin: string | null; target: string | null; url: string | null }
const browserGuests = new Map<number, BrowserGuestState>()

/** web-contents-created 里、persist:browser 的 webview guest 走这里（index.ts 网页会话那一支）。别的会话 / 弹窗本身不装 */
export function installBrowserGuest(contents: WebContents): void {
  if (contents.getType() !== 'webview' || contents.session !== session.fromPartition(BROWSER_PARTITION)) return
  const id = contents.id
  const b: BrowserGuestState = { lastSignin: null, target: null, url: null }
  browserGuests.set(id, b)
  contents.once('destroyed', () => { browserGuests.delete(id); notices.clear(id); pushes.forget(id) })
  contents.on('did-navigate-in-page', (_e, url, isMainFrame) => { if (isMainFrame) b.url = url })
  contents.on('did-navigate', (_e, url) => {
    b.url = url
    // 整页导航：上一页的提示作废（拖文件产生的 nav 提示也一样，和本机网页同一口径）
    notices.clear(id)
    b.target = null
    const page = googlePageOf(url)
    if (page === 'signin') b.lastSignin = url
    else if (hostnameOf(url) !== 'accounts.google.com') b.lastSignin = null
    if (page) browserGoogleNotice(contents, 'page', googleOpenTarget(url, b.lastSignin))
  })
}

const hostnameOf = (url: string): string | null => { try { return new URL(url).hostname } catch { return null } }

/** 记下完整网址，再进提示盒子推给渲染层（推出去的是显示形态） */
export function browserGoogleNotice(guest: WebContents, via: 'page' | 'popup', target: string): void {
  const b = browserGuests.get(guest.id)
  if (!b || guest.isDestroyed()) return
  b.target = target
  notify(guest, { kind: 'google', via, url: target })
}

/** 网页节点 window.open 开的受控小窗：走到 Google 登录页 → 在 opener 上提示（打开的是 opener 当前页，从系统浏览器重新走一遍）；
 *  走到拦截页 → 同样提示，并关掉这个注定登不进去的小窗 */
export function watchGooglePopup(opener: WebContents, popup: BrowserWindow): void {
  popup.webContents.on('did-navigate', (_e, url) => {
    const page = googlePageOf(url)
    if (!page) return
    const from = opener.isDestroyed() ? null : browserGuests.get(opener.id)?.url ?? null
    if (from && /^https:/i.test(from)) browserGoogleNotice(opener, 'popup', from)
    if (page === 'blocked' && !popup.isDestroyed()) popup.close()
  })
}

/** IPC 认网页会话 guest：发起窗口自己的、persist:browser 里的 webview */
function browserGuestOf(event: IpcMainInvokeEvent, guestId: unknown): WebContents | null {
  if (typeof guestId !== 'number' || !Number.isInteger(guestId) || guestId < 0) return null
  const guest = allContents.fromId(guestId)
  if (!guest || guest.isDestroyed()) return null
  if (guest.getType() !== 'webview') return null
  if (guest.hostWebContents !== event.sender) return null
  if (guest.session !== session.fromPartition(BROWSER_PARTITION)) return null
  return guest
}

/** IPC 只认：发起窗口自己的（hostWebContents 是它）、本机网页会话里的 webview。别的（网页节点、别的窗口、伪造的 id）一律当不认识 */
function localGuestOf(event: IpcMainInvokeEvent, guestId: unknown): WebContents | null {
  if (typeof guestId !== 'number' || !Number.isInteger(guestId) || guestId < 0) return null
  const guest = allContents.fromId(guestId)
  if (!guest || guest.isDestroyed()) return null
  if (guest.getType() !== 'webview') return null
  if (guest.hostWebContents !== event.sender) return null
  if (!isLocalPageSession(guest.session)) return null
  return guest
}

/** whenReady 里注册。openPopup = index.ts 开受控小窗（和网页节点 window.open 同一套：无 preload、沙箱、persist:browser） */
export function registerLocalPageHandlers(o: { openPopup(url: string): void }): void {
  guardedHandle('localPage:state', (event, guestId: unknown) => {
    const guest = localGuestOf(event, guestId)
    if (!guest) {
      // 网页节点也要能补取（Google 登录提示）：不认它，dom-ready 补取会把刚推过来的提示清成 null
      const web = browserGuestOf(event, guestId)
      return { local: false, online: false, notice: web ? notices.peek(web.id) : null }
    }
    return { local: true, online: guest.session === session.fromPartition(ONLINE_PARTITION), notice: notices.peek(guest.id) }
  })
  // 「用系统浏览器登录」：只开主进程记下的完整网址（https），且渲染层条上显示的那条和它的显示形态完全一致
  guardedHandle('localPage:openGoogle', (event, guestId: unknown, shown: unknown) => {
    const guest = browserGuestOf(event, guestId)
    const b = guest ? browserGuests.get(guest.id) : undefined
    const target = b?.target
    if (!guest || !b || !target || typeof shown !== 'string' || !/^https:/i.test(target) || displayUrlOf(target) !== shown) return { ok: false }
    b.target = null
    notices.clear(guest.id)
    void shell.openExternal(target).catch((e) => console.error('[localPage] 系统浏览器打不开', e))
    return { ok: true }
  })
  // 用户在提示条上点「允许联网」/ ⋯ 菜单里点「不再允许」。键 = 主框架提交的文件（pushState 改不了）；渲染层拿回的网址重建 guest，
  // 新 guest 挂载时按记录选会话 —— 这个 guest 本身不换会话
  guardedHandle('localPage:allowNet', (event, guestId: unknown, on: unknown) => {
    const guest = localGuestOf(event, guestId)
    const file = guest ? committedFileOf(guest.id) : null
    const url = guest ? guests.get(guest.id)?.url ?? null : null
    if (!guest || typeof on !== 'boolean' || !file || !url) return { ok: false, url: null }
    try { pageNet.set(file, on) } catch (e) { console.error('[localPage] local-page-net.json 写不进', e); return { ok: false, url: null } }
    notices.clear(guest.id)
    return { ok: true, url: toFileUrl(url) }
  })
  // shown = 渲染层条上显示的那条网址：只在它和主进程记下的那条（显示形态）完全相等时才开 —— 开的仍是主进程记的完整网址，
  // 不是渲染层给的；对不上（页面又开了一个、用户看到的是旧的）就不开
  guardedHandle('localPage:openWindow', (event, guestId: unknown, shown: unknown) => {
    const guest = localGuestOf(event, guestId)
    const g = guest ? guests.get(guest.id) : undefined
    const url = g?.window
    if (!guest || !g || !url || typeof shown !== 'string' || displayUrlOf(url) !== shown) return { ok: false }
    g.window = null
    notices.clear(guest.id)
    o.openPopup(url)
    return { ok: true }
  })
}

// ── 以下是网络层（死代理、文件闸、网络闸）。**这一段之后不许出现 pageNet 的读取**：放行只在挂载时定（结构测试按位置钉着）

/** 死代理：所有出站（含 WebRTC TCP 中继、WebTransport、FedCM 这些 webRequest 看不见的）都连到 127.0.0.1:1 失败。
 *  `<-loopback>` 是把 loopback 也**拉进**代理（Chromium 默认 loopback 直连），否则页面能连本机服务。 */
export async function sealSession(sess: Session): Promise<void> {
  await sess.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1', proxyBypassRules: '<-loopback>' })
}

/** 封代理最多等多久。installLocalPages 在 createWindow 之前被 await：setProxy 一直不回 = 窗口永远不出来 */
const SEAL_TIMEOUT_MS = 3000
/** sealSession 和超时 race：封好 → true；超时 → false 并写一行日志（调用方让 sealed 留 false = 打不开，**绝不降级成不封**）；
 *  setProxy 抛错照旧抛给调用方。超时之后 setProxy 才回也不改判（挂载已按没封上给过 p-none） */
async function sealWithin(sess: Session, what: string): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), SEAL_TIMEOUT_MS)
    timer.unref?.()
  })
  try {
    const ok = await Promise.race([sealSession(sess).then(() => true as const), late])
    if (!ok) console.error(`[localPage] ${what}封代理超时（${SEAL_TIMEOUT_MS}ms 没回），按没封上处理：打不开，不降级成不封`)
    return ok
  } finally {
    clearTimeout(timer)
  }
}

const fileBlocked = new WeakSet<Session>()
/** 普通网页会话（persist:browser 及渲染层随便起的分区）不许加载 file: / eas-page:：本机文件只能走本机网页会话。WeakSet 保证只装一次。
 *  **会占掉这个会话的 onBeforeRequest**（Electron 每个会话只有一个）—— 以后要在这些会话上另装网络闸，得合进这里。 */
export function blockLocalFiles(sess: Session): void {
  if (fileBlocked.has(sess)) return
  fileBlocked.add(sess)
  const cancel = (url: string): boolean => /^(file|eas-page):/i.test(url)
  try {
    sess.webRequest.onBeforeRequest({ urls: ['file:///*', 'file://*/*', `${LOCAL_PAGE_SCHEME}://*/*`] }, (d, cb) => cb({ cancel: cancel(d.url) }))
  } catch {
    // 过滤写法不被接受时退回全量过滤（慢一点，但不许漏）
    sess.webRequest.onBeforeRequest((d, cb) => cb({ cancel: cancel(d.url) }))
  }
}

/** 网络闸。online = 这是不是联网会话（会话本身就是放行依据）；离线被拦的联网请求报给提示盒子（「已拦下 …（host）」） */
function gate(sess: Session, online: boolean): void {
  sess.webRequest.onBeforeRequest((details, callback) => {
    const v = pageRequestAllowed({ url: details.url, resourceType: details.resourceType, hosts: hostsOf(details.webContentsId), online })
    callback({ cancel: !v.allow })
    if (v.report !== 'net' || details.webContentsId === undefined) return // SharedWorker 没有 webContentsId：认不出是谁，不提示
    const guest = allContents.fromId(details.webContentsId)
    let host = ''
    try { host = new URL(details.url).host } catch { return }
    if (guest && host) notify(guest, { kind: 'net', host })
  })
}

/** 助理文件预览的会话（任务 8）：和画布本机网页**不是同一个会话**，协议处理器也是自己的（只给 a-files ＋ files/），
 *  所以 a-files 的网址在本机网页会话里没有根（p-哈希 登记表里没有它）、本机网页的 p-… 在这里也不认。
 *  顺序：网络闸先装（就算后面失败，file: / http 也已经全拒）→ 协议处理器 → 死代理 → 标记封好。不许抛。
 *  权限档（'none'）、不许跳转 / 开窗 / WebRTC 策略在 index.ts（web-contents-created 的助理分支）。 */
async function installAssistantPreview(): Promise<void> {
  try {
    const s = session.fromPartition(ASSISTANT_FILE_PARTITION)
    s.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !assistantPreviewRequestAllowed(assistantRoot(), details.url) }))
    s.protocol.handle(LOCAL_PAGE_SCHEME, handleAssistantRequest)
    assistantSealed = await sealWithin(session.fromPartition(ASSISTANT_FILE_PARTITION), '助理文件预览会话')
  } catch (e) {
    console.error('[localPage] 助理文件预览会话没装好 / 封不上，助理的 HTML 预览一律打不开（不降级成不封）', e)
  }
}

/** whenReady 里、createWindow 之前 await（02 图纸的启动顺序）。两个会话：权限 / 协议 / 网络闸；离线会话封死代理；根缓存先刷一轮（最多等 1 秒）。 */
export async function installLocalPages(): Promise<void> {
  // 这里**不许抛**：调用方 await 完才建窗口，抛出去窗口就没了。哪一步失败都只让 offlineSealed 留在 false（本机网页打不开）
  try {
    const offline = session.fromPartition(OFFLINE_PARTITION)
    const online = session.fromPartition(ONLINE_PARTITION)
    for (const s of [offline, online]) {
      hardenSessionPermissions(s, 'local')
      const isOnline = s === online
      s.protocol.handle(LOCAL_PAGE_SCHEME, (req) => handlePageRequest(req, isOnline))
      gate(s, s === online)
    }
    // 联网会话对外和网页节点一个口径：UA 去掉应用名与 Electron 标记（webUserAgent.ts）
    online.setUserAgent(stripAppTokens(online.getUserAgent(), app.getName()))
    const sealed = await sealWithin(offline, '本机网页离线会话')
    preloadPageNet()
    offlineSealed = sealed
  } catch (e) {
    console.error('[localPage] 本机网页会话没装好 / 封不上，本机网页一律打不开（不降级成不封）', e)
  }
  await installAssistantPreview()
  onRootsChanged(() => { void rootCache.refresh().catch(() => {}) })
  await Promise.race([rootCache.refresh().catch(() => {}), new Promise<void>((r) => setTimeout(r, 1000).unref?.())])
}
