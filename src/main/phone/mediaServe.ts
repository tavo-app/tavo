// 手机看视频：GET / HEAD /media?projectId=…&nodeId=… 的流式响应（HTTP Range）。
// 鉴权、白名单、留痕由调用方（server.ts）在进来之前做完；这里只管「这个节点能不能当视频发、怎么发」。
// 依赖全注入、零 electron，能用真的 http 服务器单测。
//
// 边界和手机读别的文件同一套：节点必须真在该项目的 Frame 里（resolve）→ 路径在项目根 / 知识库根内（guard）→ 不是凭证类文件（refuse），
// 手机只给节点 id，从不给路径。再加两条这里特有的：只认视频 / 声音 / PDF 的扩展名（PDF 还要核文件头；不当任意文件下载口）、走隧道时超体积直接拒（不白烧服务器流量）。
import fs from 'node:fs'
import type http from 'node:http'
import { isPdf, looksPdf, mediaMimeOf, parseRange, tunnelVerdict, videoMimeOf } from './media.ts'
import { phoneJson } from './phoneJson.ts'

export interface MediaDeps {
  via: 'lan' | 'tunnel'
  resolve: (projectId: string, nodeId: string) => Promise<{ path: string; video?: boolean } | null>
  /** 对话资产的句柄（`/media?h=`，chatAssets.ts）：归属已查完，回真实路径 */
  openHandle?: (h: string) => Promise<{ path: string } | { code: number; error: string }>
  guard: (file: string) => { ok: true; path: string } | { ok: false }
  /** 凭证类文件（.env / 私钥 / 凭证目录…）true = 拒绝 */
  refuse: (file: string) => boolean
  tunnelMax: number
  /** PDF（2026-12-23）：手机要整份取回来才能显示，所以局域网也有上限；走外网的上限比视频低 */
  pdfMax: number
  pdfTunnelMax: number
  /** 整台电脑同时在播的视频流计数（调用方持有，跨请求共享） */
  active: { n: number; max: number }
  /** 一次播放的第一个请求（没带 Range 或从 0 开始）调用一次，留痕用；拖进度的后续请求不重复记 */
  onStart?: (nodeId: string) => void
}

function json(res: http.ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra })
  res.end(phoneJson(body))
}

export async function serveMedia(req: http.IncomingMessage, res: http.ServerResponse, deps: MediaDeps): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method-not-allowed' }, { Allow: 'GET, HEAD' })
  const q = new URL(req.url ?? '/', 'http://x').searchParams
  const projectId = q.get('projectId')
  const nodeId = q.get('nodeId')
  const h = q.get('h')
  let found: { path: string }
  if (h !== null) {
    if (projectId || nodeId || !deps.openHandle) return json(res, 400, { error: 'bad-args' })
    const r = await deps.openHandle(h)
    if ('error' in r) return json(res, r.code, { error: r.error })
    found = r
  } else {
    if (!projectId || !nodeId) return json(res, 400, { error: 'bad-args' })
    const r = await deps.resolve(projectId, nodeId)
    if (!r) return json(res, 404, { error: 'not-in-frame' })
    if (!r.video && !isPdf(r.path)) return json(res, 415, { error: 'not-video' })
    found = r
  }
  const g = deps.guard(found.path)
  if (!g.ok) return json(res, 403, { error: 'out-of-bounds' })
  if (deps.refuse(g.path)) return json(res, 403, { error: 'sensitive-file' })
  const pdf = isPdf(g.path)
  const mime = pdf ? 'application/pdf' : h !== null ? mediaMimeOf(g.path) : videoMimeOf(g.path)
  if (!mime) return json(res, 415, { error: 'not-video' })

  let size: number
  try {
    const st = fs.statSync(g.path)
    if (!st.isFile()) return json(res, 404, { error: 'read-failed' })
    size = st.size
  } catch {
    return json(res, 404, { error: 'read-failed' })
  }

  if (pdf && !looksPdf(g.path)) return json(res, 415, { error: 'not-pdf' })
  if (pdf && size > deps.pdfMax) return json(res, 413, { error: 'pdf-too-large', size, limit: deps.pdfMax })
  const tv = tunnelVerdict(deps.via, size, pdf ? deps.pdfTunnelMax : deps.tunnelMax)
  if (!tv.ok) return json(res, 413, { error: 'too-large-for-tunnel', size: tv.size, limit: tv.limit })

  const rg = parseRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, size)
  if (rg.kind === 'invalid') return json(res, 416, { error: 'bad-range' }, { 'Content-Range': `bytes */${size}` })
  const start = rg.kind === 'partial' ? rg.start : 0
  const end = rg.kind === 'partial' ? rg.end : size - 1
  const length = size === 0 ? 0 : end - start + 1

  const headers: Record<string, string | number> = {
    'Content-Type': mime,
    'Content-Length': length,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  }
  if (rg.kind === 'partial') headers['Content-Range'] = `bytes ${start}-${end}/${size}`

  if (req.method === 'HEAD') {
    res.writeHead(rg.kind === 'partial' ? 206 : 200, headers)
    return void res.end()
  }
  if (deps.active.n >= deps.active.max) return json(res, 503, { error: 'busy' }, { 'Retry-After': '2' })

  if (start === 0) deps.onStart?.(nodeId ?? '')
  if (length === 0) {
    res.writeHead(200, headers)
    return void res.end()
  }
  deps.active.n++
  let released = false
  const release = (): void => {
    if (released) return
    released = true
    deps.active.n--
  }
  const stream = fs.createReadStream(g.path, { start, end })
  res.writeHead(rg.kind === 'partial' ? 206 : 200, headers)
  stream.on('error', () => { release(); res.destroy() })
  stream.on('close', release)
  res.on('close', () => { stream.destroy(); release() }) // 手机断开 / 拖走了：马上停读、还名额
  stream.pipe(res)
}
