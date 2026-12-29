// 手机那条路的「少传点字节」两件事（2026-11-13）：条件请求（ETag / 304）与按需压缩。
// **纯函数，零 electron、零 fs**，`node --test` 裸跑。
//
// 为什么要做（2026-11-13 实测）：
//  · `resources/phone/index.html` **今天是 263KB**，而下发它的那段注释还写着「体积也就 24KB，缓存它没有任何收益」——
//    那条注释写于 2026-08-30，页面从那以后涨了 11 倍，结论没人重新算过。异地打开一次 = 263KB 过隧道。
//  · 全链路**没有任何压缩**：带 `Accept-Encoding: gzip` 去打 `/api`，回包没有 `Content-Encoding`；隧道那侧也没有。
//    实测这个页面 gzip 能压到 86KB（省 67%），长文档预览省 54%，对话记录这类文本同理。
//
// **`no-store` 换成 `no-cache` 不等于放松**：当初禁缓存是为了「用户升级软件后手机别还跑旧版 JS」，
// 那个目的由 **ETag 的内容哈希**接住 —— 页面内容一变（含界面语言切换，见 pageSource 把词典也拼进去了）
// 哈希就变，手机那份当场失效、全量重下。没变才给 304。`no-store` 是「连存都不许存」，
// `no-cache` 是「可以存，但每次都要问一句」—— 后者才是这里要的。

/** 小于这个就别压了：压缩本身的开销和包头比省下来的多 */
export const GZIP_MIN_BYTES = 1024

/** 内容哈希 → 强 ETag。**不用弱 ETag（`W/`）**：我们比的是逐字节相同的内容，没有「语义等价」这回事 */
export function etagOf(stamp: string): string {
  return `"${stamp}"`
}

/**
 * `If-None-Match` 命中没有。按 RFC 9110：可以是逗号分隔的多个，也可以是 `*`。
 * 比较用**弱比较**（忽略 `W/` 前缀）—— 我们只发强 ETag，但手机那头可能被中间件改成弱的。
 */
export function notModified(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch || !etag) return false
  const raw = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch
  const strip = (s: string): string => s.trim().replace(/^W\//, '')
  const want = strip(etag)
  for (const part of raw.split(',')) {
    const got = strip(part)
    if (got === '*' || got === want) return true
  }
  return false
}

/** 客户端收不收 gzip。只认 gzip —— brotli 压得更小但 CPU 贵得多，而这是在主进程里压 */
export function gzipWanted(accept: string | string[] | undefined): boolean {
  if (!accept) return false
  const raw = (Array.isArray(accept) ? accept.join(',') : accept).toLowerCase()
  for (const part of raw.split(',')) {
    const [name, ...params] = part.split(';').map((x) => x.trim())
    if (name !== 'gzip' && name !== '*') continue
    // `gzip;q=0` 是**明确拒绝**，不是接受
    const q = params.map((p) => p.match(/^q=([\d.]+)$/)?.[1]).find((x) => x !== undefined)
    if (q !== undefined && Number(q) === 0) continue
    return true
  }
  return false
}

/** 这种内容压不压得动。已经是压缩格式的（图片 / 视频 / 字体 / 压缩包）压了白费 CPU —— 实测 PNG 只省 7% */
export function compressible(contentType: string | undefined): boolean {
  if (!contentType) return false
  const t = contentType.split(';')[0].trim().toLowerCase()
  if (t.startsWith('text/')) return true
  if (t === 'application/json' || t === 'application/javascript' || t === 'image/svg+xml') return true
  return false
}

/** 要不要给这一份回包压缩：客户端收、类型压得动、够大。三条都满足才压 */
export function shouldGzip(opts: { accept: string | string[] | undefined; contentType: string; bytes: number; min?: number }): boolean {
  return gzipWanted(opts.accept) && compressible(opts.contentType) && opts.bytes >= (opts.min ?? GZIP_MIN_BYTES)
}
