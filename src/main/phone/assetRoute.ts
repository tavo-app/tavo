// 手机那条路的静态资源路由（2026-11-13，P1）：`GET /asset` 的**纯逻辑**。
// **零 electron、零 fs**，`node --test` 裸跑。鉴权、留痕、读盘由 server.ts 在进来之前 / 之后做，同 `/media` 的分法。
//
// 为什么要有（方案 docs/plans/2026-11-13-手机静态资源与CDN方案.html）：
// 图片现在三条来源**全都是 base64 塞进 JSON 回包** —— 画布节点文件（server.ts 的 `file` 动作）、
// 对话附件（`chatImage`）、插件面板（panelRpc）。后果三条：
//   ① 膨胀 1.33×（而且全链路没有压缩在暗中补偿，2026-11-13 实测）；
//   ② **完全不可缓存** —— data URL 包在 JSON 里，没有 URL 可以给浏览器缓存，回包本身还是 `Cache-Control: no-store`；
//   ③ 整份读进主进程内存再转 base64（一张 20MB 的图 ≈ 27MB 字符串 + 原始 buffer）。
// 视频早就做对了（`GET /media`，Range 流式 + 隧道体积闸），这里就是把图片按同一套做法接上。
//
// **两档缓存**是这条路的核心，不是附赠：
//   · 内容寻址的（对话附件按哈希名）→ `immutable` 长缓存，**连验证请求都不发**；
//   · 可变的（画布节点指向的文件）→ `ETag` + `must-revalidate`，没变就是 304 零 body。
// 省下来的字节不经过隧道服务器，所以这条路**不需要也用不上 CDN**（管子里是端到端 TLS，服务器没有钥匙）。

/** 这条路由认的来源。互斥 —— 多给一类就是坏请求，不猜。
 *  chat = AI 返回的图（按哈希名）；user = 用户自己附的（userImages.ts）；handle = 对话资产的句柄（chatAssets.ts） */
export type AssetTarget =
  | { kind: 'node'; projectId: string; nodeId: string }
  | { kind: 'chat'; sessionId: string; historyKey: string; name: string }
  | { kind: 'user'; sessionId: string; historyKey: string; id: string }
  | { kind: 'handle'; h: string }
/** thumb = 列表里的小图；mid = 手机满屏看够用的中图；full = 原图 */
export type AssetSize = 'full' | 'thumb' | 'mid'

export type AssetParse =
  | { ok: true; target: AssetTarget; size: AssetSize }
  | { ok: false; error: 'bad-params' }

const ID = /^[A-Za-z0-9._:-]{1,128}$/
/** 对话附件是按哈希名取的（chatImageStore 读的时候还会再核一次哈希），这里只挡形状 */
const CHAT_NAME = /^[A-Za-z0-9._-]{1,160}$/
const HEX32 = /^[a-f0-9]{32}$/

/** `?project=&node=`、`?session=&name=`、`?session=&uimg=` 或 `?h=`，外加可选 `?thumb=1` / `?size=mid`。**给了两类 / 都不给都算坏请求**。 */
export function parseAssetQuery(q: URLSearchParams): AssetParse {
  const bad = { ok: false, error: 'bad-params' } as const
  const size: AssetSize = q.get('thumb') === '1' ? 'thumb' : q.get('size') === 'mid' ? 'mid' : 'full'
  const project = q.get('project'), node = q.get('node')
  const session = q.get('session') ?? '', name = q.get('name'), uimg = q.get('uimg'), h = q.get('h'), history = q.get('history') ?? ''
  const asNode = project !== null || node !== null
  const asChat = q.has('session') || name !== null || uimg !== null || q.has('history')
  if (Number(asNode) + Number(asChat) + Number(h !== null) !== 1) return bad   // 给了两类 / 都不给
  if (h !== null) return HEX32.test(h) ? { ok: true, target: { kind: 'handle', h }, size } : bad
  if (asNode) {
    if (!project || !node || !ID.test(project) || !ID.test(node)) return bad
    return { ok: true, target: { kind: 'node', projectId: project, nodeId: node }, size }
  }
  // session 可以为空串（只有归档键 history 的那种对话），但两个不能都空
  if (session && !ID.test(session)) return bad
  if (history && !ID.test(history)) return bad
  if (!session && !history) return bad
  if (uimg !== null) return name === null && HEX32.test(uimg) ? { ok: true, target: { kind: 'user', sessionId: session, historyKey: history, id: uimg }, size } : bad
  if (!name || !CHAT_NAME.test(name)) return bad
  return { ok: true, target: { kind: 'chat', sessionId: session, historyKey: history, name }, size }
}

/** 一年。内容寻址的资源用它 —— 同一个 URL 的字节永远不变，没有再问一次的必要 */
export const IMMUTABLE_MAX_AGE = 31536000

/**
 * 这一份该给什么缓存头。
 * · `immutable`：**只给内容寻址的**（URL 里就含内容哈希）。给错了会让用户看到旧图且无法刷新 —— 这是这条路上最贵的错误。
 * · 可变的：`max-age=0, must-revalidate` + ETag，每次问一句、没变 304。
 * 一律带 `private` —— 这是用户自己的东西，任何共享缓存都不许存（虽然路上没有中间缓存，但头要说清楚）。
 */
export function cacheHeadersFor(opts: { immutable: boolean; etag?: string }): Record<string, string> {
  if (opts.immutable) return { 'Cache-Control': `private, max-age=${IMMUTABLE_MAX_AGE}, immutable` }
  return { 'Cache-Control': 'private, max-age=0, must-revalidate', ...(opts.etag ? { ETag: opts.etag } : {}) }
}

/** 可变文件的 ETag：**不读内容**，用 inode 身份 + 大小 + 修改时间（纳秒）。代价恒定，和文件多大无关。
 *  已知损耗：iCloud / git checkout 这类会在内容没变时改 mtime → 白重传一次（**结果正确，只是没省到**）。
 *
 *  `variant` 必须带上（缩略图传 `'t'`）：**缩略图和原图是同一个源文件、同一份 stat**，不区分的话两边算出同一个 ETag，
 *  客户端拿原图的 `If-None-Match` 去请求缩略图会收到**假 304 + 错字节**（2026-11-13 真机验收当场抓到）。 */
export function fileEtag(st: { dev: number; ino: number; size: number; mtimeNs: bigint | number }, variant = ''): string {
  const base = `${st.dev.toString(36)}-${st.ino.toString(36)}-${st.size.toString(36)}-${BigInt(st.mtimeNs).toString(36)}`
  return variant ? `"${base}-${variant}"` : `"${base}"`
}

/** 缩略图和原图**必须是不同的缓存条目**，否则列表页拉过缩略图之后点开会拿到缩略图。
 *  走 URL 区分（`&thumb=1`）就天然分开了；这个函数只是把这件事钉下来、让测试能表达它。 */
export function cacheKeyOf(target: AssetTarget, size: AssetSize): string {
  const base = target.kind === 'node' ? `node:${target.projectId}/${target.nodeId}` : target.kind === 'handle' ? `h:${target.h}`
    : `${target.kind}:${target.sessionId}|${target.historyKey}/${target.kind === 'chat' ? target.name : target.id}`
  return size === 'full' ? base : `${base}#${size}`
}

/** 这类来源的内容是不是不可变的。AI 返回的图按哈希名取、用户附图是暂存区里写一次就不动的副本 → 是；画布节点与对话资产指向活文件 → 否。 */
export function isImmutableTarget(target: AssetTarget): boolean {
  return target.kind === 'chat' || target.kind === 'user'
}
