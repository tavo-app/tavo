// 手机取图：`GET /asset` 的响应（2026-12-23 从 server.ts 抽出来，和 mediaServe.ts 同一种分法）。
// 鉴权、白名单由调用方在进来之前做完；这里管「这张图能不能发、按哪一档缓存发」。依赖全注入、零 electron，能用真的 http 服务器单测。
import fs from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import { cacheHeadersFor, fileEtag, isImmutableTarget, parseAssetQuery, type AssetTarget } from './assetRoute.ts'
import { notModified } from './httpCache.ts'
import { tunnelVerdict } from './media.ts'
import { phoneJson } from './phoneJson.ts'
import { previewOf } from '../../shared/filePreview.ts'
import { MID_EDGE, THUMB_EDGE } from './thumbPlan.ts'

export interface AssetDeps {
  via: 'lan' | 'tunnel'
  /** 手机只给 id，路径一律在电脑这侧查。
   *  **own = 应用自己的图库 / 附件暂存区里的**（路径由内容哈希推出，或在这段对话的用户轮里登记过，归属已经查完）：它们住在应用数据目录，
   *  不在任何项目根里，再过 guard / refuse 就永远是 403——2026-11-13 到 12-23 手机上 AI 返回的图一张都看不到，就是这个原因 */
  locate(t: AssetTarget): Promise<{ path: string; own?: true } | { code: number; error: string }>
  guard(file: string): { ok: true; path: string } | { ok: false }
  refuse(file: string): boolean
  /** 缩到长边 edge 的 data URL；缩不了 = null */
  thumb(file: string, edge: number): Promise<string | null>
  maxImage: number
  tunnelMax: number
  /** 真的发了内容才调（304 不调），留痕用 */
  onServed(t: AssetTarget): void
}

export async function serveAsset(req: http.IncomingMessage, res: http.ServerResponse, d: AssetDeps): Promise<void> {
  const deny = (code: number, error: string): void => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(phoneJson({ error }))
  }
  const parsed = parseAssetQuery(new URL(req.url ?? '/', 'http://x').searchParams)
  if (!parsed.ok) return deny(400, parsed.error)
  const { target, size } = parsed
  const found = await d.locate(target)
  if ('error' in found) return deny(found.code, found.error)
  let file = found.path
  if (!found.own) {
    const g = d.guard(file)
    if (!g.ok) return deny(403, 'out-of-bounds')
    file = g.path
    if (d.refuse(file)) return deny(403, 'refused')
  }
  if (previewOf(file).viewer !== 'image') return deny(415, 'not-image')

  try {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return deny(404, 'not-found')
    // **先定档再算 ETag**：缩出来的（缩略图 / 中图）不许走不可变档。反过来写的话，内容寻址的图缩出来会是「must-revalidate 但没有校验器」，
    // 304 永远进不去、每次重画整张重传（2026-11-13 分发前审查抓到过）
    const immutable = size === 'full' && isImmutableTarget(target) && (target.kind !== 'user' || !!found.own)
    // 可变档的 ETag 用 inode 身份 + 大小 + mtime（不读内容）；三种尺寸是同一个源文件，要用 variant 分开，不然会收到假 304 + 错字节
    // t2 / m2：2026-12-23 之前缩出来的图被压成正方形，换标记让手机丢掉存着的旧图
    const etag = immutable ? undefined : fileEtag({ dev: Number(stat.dev), ino: Number(stat.ino), size: stat.size, mtimeNs: BigInt(Math.round(stat.mtimeMs)) }, size === 'thumb' ? 't2' : size === 'mid' ? 'm2' : '')
    const headers = cacheHeadersFor({ immutable, etag })
    const fresh = (): boolean => {
      if (!etag || !notModified(req.headers['if-none-match'], etag)) return false
      res.writeHead(304, headers)
      res.end()
      return true
    }
    let body: Buffer | null = null, type: string, svgAttachment = false
    if (size !== 'full') {
      if (fresh()) return
      const m = /^data:([^;]+);base64,(.*)$/.exec((await d.thumb(file, size === 'mid' ? MID_EDGE : THUMB_EDGE)) ?? '')
      if (!m) return deny(415, 'no-thumb')
      type = m[1]
      body = Buffer.from(m[2], 'base64')
    } else {
      if (stat.size > d.maxImage) return deny(413, 'image-too-large')
      if (!tunnelVerdict(d.via, stat.size, d.tunnelMax).ok) return deny(413, 'too-large-for-tunnel')
      if (fresh()) return
      const ext = path.extname(file).slice(1).toLowerCase()
      type = ext === 'jpg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : 'image/' + ext
      if (ext === 'svg') svgAttachment = true
    }
    d.onServed(target)
    // **`nosniff` 不能省，SVG 还要再加一道**（同胞路由 `/media` 本来就带 nosniff）：
    // 手机页这个源的 localStorage 里存着配对令牌（`eas.phone.token`）。项目里一个带脚本的 .svg
    // （AI 写的、clone 来的、同伴交给你的都算）在 `<img>` 里是安全的，但用户在手机上长按图片选
    // 「在新标签页中打开图片」就是一次**顶层导航** —— 以 image/svg+xml 渲染的话脚本就在这个源里跑起来了，
    // 读走令牌等于拿到 send / approve / panelRpc 全套写权限。
    // `Content-Disposition: attachment` 只影响导航，不影响 `<img>` 子资源加载，所以图照样显示。
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': String(body?.length ?? stat.size),
      'X-Content-Type-Options': 'nosniff',
      ...(svgAttachment ? { 'Content-Disposition': 'attachment' } : {}),
      ...headers
    })
    if (body) return void res.end(body)
    if (!stat.size) return void res.end()
    // 原图最大 30MB：一段段发，别整份读进主进程。按头里报的大小截住，发的时候文件变长了也不会多
    const stream = fs.createReadStream(file, { end: stat.size - 1 })
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  } catch {
    return deny(404, 'read-failed')
  }
}
