// HTTP Range 头（只认单段 `bytes=a-b` / `bytes=a-` / `bytes=-n`）。
// 从 canvas.ts 的 easfile 处理器里抽出来（行为逐字不变），本机网页的 eas-page: 处理器共用。
// 零 electron、零 fs。
//
//   'none'          —— 没带、格式认不出、或两头都空：整份 200（照样要带 Accept-Ranges，见 canvas.ts 注释）
//   'unsatisfiable' —— 416（起点超界、起点大于终点、数字大到 Infinity）
//   { start, end }  —— 闭区间，end 已夹到 size - 1
export function parseByteRange(header: string | null, size: number): { start: number; end: number } | 'none' | 'unsatisfiable' {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header) : null
  if (!m || (!m[1] && !m[2])) return 'none'
  let start: number
  let end: number
  if (m[1]) {
    start = parseInt(m[1], 10)
    end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1
  } else {
    // 后缀形式 "bytes=-N"：最后 N 字节
    start = Math.max(0, size - parseInt(m[2], 10))
    end = size - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'unsatisfiable'
  return { start, end }
}
