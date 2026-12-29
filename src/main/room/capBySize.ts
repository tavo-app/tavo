// 响应体大小封顶（泛型版，D13）：卡片与任务共用。最近更新的优先保留，结果保持原顺序。
// 客户端 1 MiB 上限不放宽，所以房主这边按 400 KB 封顶并标 truncated；被丢掉的条目靠分页 / 全量快照补。
// R7：用真实字节长度（Buffer.byteLength），不用 text.length——中文 / emoji 的字节数远大于字符数。
export function capItemsBySize<T extends { updatedAt: number }>(items: readonly T[], maxBytes: number): { items: T[]; truncated: boolean } {
  const sized = items.map((c) => ({ c, n: Buffer.byteLength(JSON.stringify(c)) }))
  if (sized.reduce((t, x) => t + x.n, 0) <= maxBytes) return { items: [...items], truncated: false }
  const keep = new Set<T>()
  let used = 0
  for (const x of [...sized].sort((p, q) => q.c.updatedAt - p.c.updatedAt)) {
    if (used + x.n > maxBytes) continue
    used += x.n; keep.add(x.c)
  }
  return { items: items.filter((c) => keep.has(c)), truncated: true }
}

/** 分页专用封顶：按原顺序取连续前缀，至少保留 1 条（第一条单独超限也放行，否则翻页死循环）。
 *  与 capItemsBySize 的"贪心跳过"不同：不会跳过中间的大条目，所以游标（取返回的最后一条）翻页不丢不重。 */
export function capPrefixBySize<T>(items: readonly T[], maxBytes: number): { items: T[]; truncated: boolean } {
  const out: T[] = []
  let used = 0
  for (const x of items) {
    const n = Buffer.byteLength(JSON.stringify(x))
    if (out.length > 0 && used + n > maxBytes) return { items: out, truncated: true }
    out.push(x); used += n
  }
  return { items: out, truncated: false }
}
