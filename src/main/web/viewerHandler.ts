// easview 协议处理器（文件预览适配器 Task 4；spec 4.4、计划层取法 1 / 2 / 4 / 5；修补轮裁定 T4-1 / T4-3 / T4-4）——零 electron，
// Request / Response 用全局的，`node --test` 直接跑（viewerHandler.test.ts）。electron 胶水（scheme 登记、protocol.handle、IPC）在 viewerProtocol.ts。
//
// 先领票、再开页（T4-3）：宿主渲染层经 IPC `viewer:openTicket(path, viewer)` 申请 → openTicket 跑同一道主文件闸（checkMainFile），过了就发一张
//   随机票据，绑定（真实路径, 查看器类型）；**一次性**（page 路由开会话时用掉）、**60 秒不用就作废**、最多同时 TICKET_LIMIT 张（满了丢最早的）。
//   页面地址里只有票据、没有路径：查看器页就算被恶意文件打穿，也开不了别的文件的页，只能读自己那份与它的伴随资源。
// 全部同一个 host `v`（同源，查看器页 fetch 自己的文件不过 CORS）：
//   easview://v/page/<ticket>
//       票据不在 / 用过 / 过期 → 404。在 → 先作废它，再按票据里的真实路径重判一遍主文件闸（文件可能在领票之后变了）：
//       过了 → 开会话（nonce → 主文件真实路径、查看器、格式、大小、伴随资源账，**外加主文件身份钉 dev / ino / size / mtime**——评审裁定 T6-1），
//       最多 SESSION_LIMIT 个，满了丢最久没用的；
//       回查看器页：CSP（meta 与同值响应头，响应头另加 frame-ancestors 'none'——meta 里写它无效）、<meta name="fp"> 里的 ViewerPageConfig、viewer.js。
//       没过也回 200，config 只有 error（查看器自己报错，不卡在加载）。**只 stat，不读文件。**
//   easview://v/f/<nonce>/<段…>
//       只认 page 发出的会话；段逐个 decodeURIComponent 后以 / 相接。等于主文件**真实路径**的 basename → 主文件（每次重判闸门，
//       真实路径必须还是会话里那份，**dev / ino / size / mtime 必须和开会话时钉的一样**：原地改写、原子替换、变大变小都 404——
//       PDF 按块懒取，不钉的话后面的块来自另一份文件；查看器把「开好之后的 404」报成 changed，宿主重新领票开页）；否则是伴随资源——**只有 gltf / obj / fbx 的会话有**（T4-1，pdf / stl / glb 一律 404），走 resolveCompanion +
//       会话总量（同一真实路径只计一次；超了在打开之前就拒，打开之后按 fstat 的大小再同步核一次）。都认 Range（parseByteRange，416 照回）。
//       打开带 O_NOFOLLOW | O_NONBLOCK，再 fstat：普通文件、不超上限、dev + ino 与判定时 stat 的一致（中间被换掉 → 404）。流式读，不整读进内存。
//   easview://v/lib/<model|pdf>/<包内名>
//       包没装好（installed 校验 SHA）→ 404；名字不在包目录 → 404；否则按目录切片回。包格式只经 viewerPack.ts（裁定 P18）。
//   easview://v/guard.js
//       查看器页 head 里的第一个脚本（主进程自己出的固定内容）：把 WebRTC 构造器锁成 undefined——CSP 管不到 WebRTC，
//       guest 的 WebRTC 策略只关得住 UDP、关不住 TURN over TCP（见 GUARD_JS 注释）。
// **一切拒绝都回 404、空 body、不带原因**（计划层取法 4、裁定 P8），唯一例外是 lib 后面跟了不认识的资源类 → 400。处理中抛错也是 404，只 warn 错误类型。
// 查看器页的 CSP 没有任何 http(s)；'wasm-unsafe-eval' 只在这一页（主渲染层 CSP 由 mainCspPin.test.ts 钉着不动）。导航 / 开窗 / WebRTC 不归 CSP 管，
// 由 viewerGuest.ts 在主进程关（03b「文件预览查看器」）。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { parseByteRange } from '../byteRange.ts'
import { checkMainFile, mimeOf, resolveCompanion, type FileId, type PreviewLimits } from './viewerPaths.ts'
import { PACK_NAME_RE, type PackHandle } from './viewerPack.ts'
import { COMPANION_FORMATS, PREVIEW_LIMITS, type PreviewFormat, type ViewerPageConfig, type ViewerTicket } from '../../shared/filePreview.ts'
import type { ViewerBundleId } from '../../shared/viewerDeps.ts'

export const SESSION_LIMIT = 32
export const TICKET_LIMIT = 32
export const TICKET_TTL_MS = 60_000

const CSP =
  "default-src 'none'; script-src easview: 'wasm-unsafe-eval'; connect-src easview: data: blob:; img-src easview: data: blob:; " +
  "style-src easview: 'unsafe-inline'; font-src data: blob:; worker-src easview: blob:; base-uri 'none'; form-action 'none'"
/** 响应头多一条 frame-ancestors：谁都不许把查看器页嵌进去（meta 里写这条会被浏览器忽略，所以只放头里）。 */
const CSP_HEADER = CSP + "; frame-ancestors 'none'"

/** 查看器页的第一个脚本（easview://v/guard.js，主进程自己出、不在包里）：把 WebRTC 构造器锁成不可写、不可配置的 undefined，
 *  后面的 viewer.js 与被打穿后的脚本都改不回去。CSP 管不到 WebRTC，guest 的 `disable_non_proxied_udp` 只关得住 UDP——
 *  2026-12-01 真机：TURN over TCP 照样直连本地服务（STUN Allocate 包）。这是插件面板 panelHtml.ts 同一招（03b ③「面板零出站不只是 CSP」）。 */
const GUARD_JS =
  ";['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCSessionDescription','RTCIceCandidate'].forEach(function(n){" +
  'try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}})\n'

/** 查看器页 meta 里的 CSP（Task 0 的探针页逐字用过同一串）。响应头是它再加 `; frame-ancestors 'none'`。 */
export function viewerCsp(): string {
  return CSP
}

export interface ViewerHandlerDeps {
  installed(id: ViewerBundleId): Promise<boolean>
  pack(id: ViewerBundleId): Promise<PackHandle | null>
  /** 票据与会话号都用它：至少 16 位 base64url。 */
  nonce(): string
}
export interface ViewerHandlerOptions {
  /** 只给测试用的上限替身。 */
  limits?: Partial<PreviewLimits>
  /** 票据过期用的时钟（测试换假时钟）。 */
  now?: () => number
}
export interface ViewerHandler {
  /** protocol.handle('easview', …) 的处理函数；从不 reject。 */
  handle(req: Request): Promise<Response>
  /** IPC viewer:openTicket 的实现：过主文件闸就发票。参数来自渲染层，什么都可能。 */
  openTicket(path: unknown, viewer: unknown, owner?: number): Promise<ViewerTicket>
  /**
   * IPC viewer:release 的实现（终审 M-1）：宿主拆查看器（离屏回收 / 卸载 / 换文件 / 重开）时放掉这张票——还没开页就作废票，开过页就删掉
   * 它开出的会话。只有领票时的那个窗口（owner = 发起 IPC 的 webContents id）放得掉；没记 owner 的票谁都放不掉。回放没放掉东西。
   */
  release(ticket: unknown, owner: unknown): boolean
}

type Viewer = 'model' | 'pdf'
/** owner：领票的宿主窗口（webContents id），只用来判谁能 release；不进页面、不影响开页。 */
type Ticket = { real: string; viewer: Viewer; issued: number; owner?: number }
/** 开会话那一刻主文件的样子（评审裁定 T6-1）：之后每次取主文件都比对，任何一项变了 = 文件被改写 / 替换了 → 404。 */
type Pin = { dev: bigint; ino: bigint; size: number; mtimeNs: bigint }
/** ticket / owner：开出这个会话的票与领票窗口（release 按它俩找；会话号本身从不回渲染层）。 */
type Session = { mainReal: string; viewer: Viewer; format: PreviewFormat; size: number; pin: Pin; served: Map<string, number>; total: number; ticket: string; owner?: number }
const isOwner = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0
const samePin = (a: Pin, b: Pin): boolean => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs

const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/
// O_NOFOLLOW：检查和打开之间最后一段被换成软链的话，打开直接失败；O_NONBLOCK：被换成 FIFO 时 open 不会一直挂着
// （普通文件不受影响）。Windows 没有这两个标志，退化成普通打开。
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)
const isViewer = (s: unknown): s is Viewer => s === 'model' || s === 'pdf'

const notFound = (): Response => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
const badRequest = (): Response => new Response(null, { status: 400, headers: { 'Cache-Control': 'no-store' } })

const escapeAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function pageHtml(viewer: Viewer, cfg: ViewerPageConfig): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    `<meta name="fp" content="${escapeAttr(JSON.stringify(cfg))}">` +
    '<style>html,body{margin:0;height:100%;overflow:hidden}</style>' +
    '<script src="easview://v/guard.js"></script>' +
    `</head><body><script src="easview://v/lib/${viewer}/viewer.js"></script></body></html>`
  )
}

/** 段逐个解码再以 / 相接；坏编码 → null。 */
function joinDecoded(segs: string[]): string | null {
  try {
    return segs.map((s) => decodeURIComponent(s)).join('/')
  } catch {
    return null
  }
}

/** 打开一个要回给页面的文件：O_NOFOLLOW | O_NONBLOCK，fstat 必须是普通文件、不超 max、dev + ino 与判定时一致；
 *  给了 pin（主文件）时 size 与 mtime 也得和开会话时钉的一样——判定与打开之间被原地改写也拦得住。失败 → null（句柄已关）。 */
async function openRegular(real: string, max: number, id: FileId, pin?: Pin): Promise<{ fh: fsp.FileHandle; size: number } | null> {
  let fh: fsp.FileHandle
  try {
    fh = await fsp.open(real, OPEN_FLAGS)
  } catch {
    return null
  }
  try {
    const st = await fh.stat({ bigint: true })
    const size = Number(st.size)
    const pinned = !pin || samePin({ dev: st.dev, ino: st.ino, size, mtimeNs: st.mtimeNs }, pin)
    if (st.isFile() && size <= max && st.dev === id.dev && st.ino === id.ino && pinned) return { fh, size }
  } catch {
    // 落到下面关句柄
  }
  await fh.close().catch(() => {})
  return null
}

/** 整份 200 / 区间 206 / 416，流式读、不整读进内存。句柄由流读完或被取消时关。 */
function fileResponse(fh: fsp.FileHandle, size: number, mime: string, req: Request): Response {
  const base: Record<string, string> = {
    'Content-Type': mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    // 万一被当成文档直接打开：什么都不许加载、跑在沙箱里（取字节的 fetch 不受影响）
    'Content-Security-Policy': "default-src 'none'; sandbox"
  }
  const r = parseByteRange(req.headers.get('range'), size)
  if (r === 'unsatisfiable') {
    void fh.close().catch(() => {})
    return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
  }
  const ranged = r !== 'none'
  const start = ranged ? r.start : 0
  const end = ranged ? r.end : size - 1
  const length = end - start + 1
  const headers = ranged ? { ...base, 'Content-Length': String(length), 'Content-Range': `bytes ${start}-${end}/${size}` } : { ...base, 'Content-Length': String(size) }
  if (length <= 0) {
    void fh.close().catch(() => {})
    return new Response(null, { status: 200, headers })
  }
  const stream = fh.createReadStream({ start, end, autoClose: true })
  req.signal?.addEventListener('abort', () => stream.destroy(), { once: true })
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, { status: ranged ? 206 : 200, headers })
}

/** 只记错误的类型（构造器名 + errno 码），不记消息——消息里常带路径。 */
function errorKind(e: unknown): string {
  if (!(e instanceof Error)) return typeof e
  const code = (e as NodeJS.ErrnoException).code
  return code ? `${e.name} ${code}` : e.name
}

export function createViewerHandler(deps: ViewerHandlerDeps, opts: ViewerHandlerOptions = {}): ViewerHandler {
  const L: PreviewLimits = { ...PREVIEW_LIMITS, ...opts.limits }
  const now = opts.now ?? Date.now
  const tickets = new Map<string, Ticket>() // 插入序 = 发出序
  const sessions = new Map<string, Session>() // 插入序 = 最近使用序（用一次就挪到最后）

  const freshNonce = (): string => {
    const n = deps.nonce()
    if (!NONCE_RE.test(n)) throw new Error('nonce must be url-safe and at least 16 characters')
    return n
  }

  function release(ticket: unknown, owner: unknown): boolean {
    if (typeof ticket !== 'string' || !NONCE_RE.test(ticket) || !isOwner(owner)) return false
    let freed = false
    const t = tickets.get(ticket)
    if (t && t.owner === owner) {
      tickets.delete(ticket)
      freed = true
    }
    for (const [nonce, s] of sessions) {
      if (s.ticket === ticket && s.owner === owner) {
        sessions.delete(nonce)
        freed = true
      }
    }
    return freed
  }

  async function openTicket(p: unknown, viewer: unknown, owner?: number): Promise<ViewerTicket> {
    if (typeof p !== 'string' || !isViewer(viewer)) return { ok: false, reason: 'unsupported' }
    const c = await checkMainFile(p, viewer, L)
    if (!c.ok) return c
    const ticket = freshNonce()
    const t = now()
    for (const [k, v] of tickets) if (t - v.issued > TICKET_TTL_MS) tickets.delete(k)
    tickets.set(ticket, { real: c.real, viewer, issued: t, owner: isOwner(owner) ? owner : undefined })
    for (const old of tickets.keys()) {
      if (tickets.size <= TICKET_LIMIT) break
      tickets.delete(old)
    }
    return { ok: true, ticket, viewer: c.viewer, format: c.format, size: c.size }
  }

  async function page(segs: string[]): Promise<Response> {
    const key = segs[1]
    if (segs.length !== 2 || !NONCE_RE.test(key)) return notFound()
    const t = tickets.get(key)
    if (!t) return notFound()
    tickets.delete(key) // 一次性：不管下面成不成，这张都用掉了
    if (now() - t.issued > TICKET_TTL_MS) return notFound()
    let cfg: ViewerPageConfig
    try {
      const c = await checkMainFile(t.real, t.viewer, L)
      if (!c.ok) {
        cfg = { v: 1, error: c.reason }
      } else if (c.real !== t.real) {
        cfg = { v: 1, error: 'missing' } // 领票之后那个路径被换成了指向别处的软链
      } else {
        const nonce = freshNonce()
        const pin: Pin = { dev: c.id.dev, ino: c.id.ino, size: c.size, mtimeNs: c.mtimeNs }
        sessions.set(nonce, { mainReal: c.real, viewer: t.viewer, format: c.format, size: c.size, pin, served: new Map(), total: 0, ticket: key, owner: t.owner })
        for (const old of sessions.keys()) {
          if (sessions.size <= SESSION_LIMIT) break
          sessions.delete(old)
        }
        cfg = {
          v: 1,
          viewer: t.viewer,
          format: c.format,
          // 用主文件**真实路径**的名字：f 路由也按它认主文件（裁定 P9；主文件是软链时请求路径的名字对不上）
          fileUrl: `easview://v/f/${nonce}/${encodeURIComponent(path.basename(c.real))}`,
          libBase: `easview://v/lib/${t.viewer}/`,
          size: c.size
        }
      }
    } catch {
      cfg = { v: 1, error: 'unknown' }
    }
    return new Response(pageHtml(t.viewer, cfg), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP_HEADER, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    })
  }

  async function file(segs: string[], req: Request): Promise<Response> {
    const nonce = segs[1]
    if (segs.length < 3 || !NONCE_RE.test(nonce)) return notFound()
    const s = sessions.get(nonce)
    if (!s) return notFound()
    sessions.delete(nonce)
    sessions.set(nonce, s)
    const rel = joinDecoded(segs.slice(2))
    if (rel === null) return notFound()

    if (rel === path.basename(s.mainReal)) {
      const c = await checkMainFile(s.mainReal, s.viewer, L)
      if (!c.ok || c.real !== s.mainReal) return notFound()
      // 开会话之后被改写 / 替换过（T6-1）：不打开就拒；打开之后 fstat 再比一次（判定与打开之间被写也拦）
      if (!samePin({ dev: c.id.dev, ino: c.id.ino, size: c.size, mtimeNs: c.mtimeNs }, s.pin)) return notFound()
      const mime = mimeOf(c.real)
      const opened = mime ? await openRegular(c.real, L[s.viewer], c.id, s.pin) : null
      if (!mime || !opened) return notFound()
      return fileResponse(opened.fh, opened.size, mime, req)
    }

    // 伴随资源只给会引别的文件的格式（T4-1）：PDF 会话读不到同目录的 png / bin
    if (!COMPANION_FORMATS.has(s.format)) return notFound()
    const c = await resolveCompanion(s.mainReal, rel, L)
    if (!c.ok) return notFound()
    const mime = mimeOf(c.real)
    if (!mime) return notFound()
    const overTotal = (size: number): boolean => s.total - (s.served.get(c.real) ?? 0) + size > L.companionTotal
    if (overTotal(c.size)) return notFound() // 按判定时的大小先拦一道：超总量的不打开
    const opened = await openRegular(c.real, L.companionFile, c.id)
    if (!opened) return notFound()
    // 按打开后 fstat 的大小再核一次并记账，这一段没有 await：并发的几个请求不会都按旧总量放行
    if (overTotal(opened.size)) {
      await opened.fh.close().catch(() => {})
      return notFound()
    }
    s.total = s.total - (s.served.get(c.real) ?? 0) + opened.size
    s.served.set(c.real, opened.size)
    return fileResponse(opened.fh, opened.size, mime, req)
  }

  async function lib(segs: string[]): Promise<Response> {
    const kind = segs[1]
    if (!isViewer(kind)) return badRequest()
    const name = joinDecoded(segs.slice(2))
    if (!name || !PACK_NAME_RE.test(name)) return notFound()
    const mime = mimeOf(name)
    if (!mime || !(await deps.installed(kind))) return notFound()
    const pack = await deps.pack(kind)
    const bytes = pack ? await pack.read(name) : null
    if (!bytes) return notFound()
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { 'Content-Type': mime, 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
    })
  }

  async function route(req: Request): Promise<Response> {
    if (req.method !== 'GET') return notFound()
    const url = new URL(req.url)
    if (url.protocol !== 'easview:' || url.host !== 'v') return notFound()
    const segs = url.pathname.split('/').slice(1)
    switch (segs[0]) {
      case 'page':
        return page(segs)
      case 'f':
        return file(segs, req)
      case 'lib':
        return lib(segs)
      case 'guard.js':
        return segs.length === 1
          ? new Response(GUARD_JS, { status: 200, headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
          : notFound()
      default:
        return notFound()
    }
  }

  return {
    openTicket,
    release,
    async handle(req) {
      try {
        return await route(req)
      } catch (e) {
        console.warn('[easview] handler failed:', errorKind(e))
        return notFound()
      }
    }
  }
}
