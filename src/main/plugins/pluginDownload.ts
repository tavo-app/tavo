// 插件包往哪儿取、取坏了怎么退（P3，2026-11-13）。**纯逻辑，零 electron，`node --test` 裸跑。**
//
// 为什么要有这一小块：加了 CDN 镜像之后「取字节」不再是一次调用，而是一条有顺序、有退路的链 ——
// 而这条链的语义很容易写错成「镜像失败就整个失败」。它的规矩只有三条：
//   ① 官方源才有镜像可走，镜像在前、主地址在后（第三方来源只能走它自己的 origin，没有镜像这回事）；
//   ② **镜像不是信任边界**：每一条路下回来的字节都要过同一个 sha256；不对就当没下到，接着走下一条；
//   ③ **只有最后一条也不行才算失败**。CDN 挂了、被运营商劫持了、缓存了半截，用户都不该装不上插件。

/** 这个条目可走的下载地址，按优先顺序。官方源且有合格镜像时镜像在前。 */
export function pluginDownloadRoutes(entry: { url: string; cdnUrl?: string }, opts: { official: boolean }): string[] {
  return opts.official && entry.cdnUrl ? [entry.cdnUrl, entry.url] : [entry.url]
}

export type DownloadVerified =
  | { ok: true; bytes: Buffer; url: string; attempts: number }
  | { ok: false; error: string; attempts: number }

/**
 * 按顺序取，第一个「下得到且哈希对」的赢。
 * `get` 抛错、或者回来的字节哈希不对，都只是**这一条**路不行 —— 换下一条。
 * 全都不行时报最后一次的原因（镜像的错误不该盖掉主地址的错误，因为主地址是最后一条）。
 */
export async function downloadVerified(
  routes: readonly string[],
  get: (url: string) => Promise<Buffer>,
  verify: (bytes: Buffer) => boolean,
  mismatch: string
): Promise<DownloadVerified> {
  let error = mismatch
  let attempts = 0
  for (const url of routes) {
    attempts++
    try {
      const bytes = await get(url)
      if (verify(bytes)) return { ok: true, bytes, url, attempts }
      error = mismatch
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }
  return { ok: false, error, attempts }
}
