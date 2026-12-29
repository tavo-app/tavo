// MCP stdio 传输的帧：一行一条 JSON-RPC。**纯函数，零依赖。**
// 给 mcpClient.ts（宿主连插件 server）用。半包 / 粘包 / 非法行都要扛得住 ——
// 子进程 stdout 的切块和消息边界毫无关系。

export interface SplitResult {
  /** 完整的行（已去掉换行），按顺序 */
  lines: string[]
  /** 没收完的尾巴，下次拼在新块前面 */
  rest: string
}

/** 单帧上限（UTF-16 字符数）。面板经现有 RPC 取 1MB 代理块，base64 后约 1.4MB；6M 字符留足余量又挡得住「一行无限长」。 */
export const MAX_FRAME_CHARS = 6 * 1024 * 1024

export interface BoundedSplit extends SplitResult {
  /** 正在丢弃一条超长帧：之后的数据一律不累积，直到见到下一个换行 */
  discarding: boolean
  /** 这一块里被丢掉的超长帧个数（调用方据此失败挂起的请求并记日志） */
  dropped: number
}

/**
 * 带上限、不做无谓拼接的切帧（第 3a 期：面板一块块取 base64 代理，宿主主线程解析每一行）。
 *  · 没有换行的块只累积，不对整缓冲 split——旧实现每来一块都 `rest + chunk` 再 split，一条大帧分很多块到达时接近平方；
 *  · 任何一帧超过 `max` 就丢掉并进入「丢弃到下一个换行」状态，不让一个坏插件把宿主内存吃满。
 */
export function splitFramesBounded(rest: string, chunk: string, opts: { max?: number; discarding?: boolean } = {}): BoundedSplit {
  const max = opts.max ?? MAX_FRAME_CHARS
  let dropped = 0
  let buf = chunk
  if (opts.discarding) {
    const nl = chunk.indexOf('\n')
    if (nl < 0) return { lines: [], rest: '', discarding: true, dropped: 0 }
    buf = chunk.slice(nl + 1); rest = ''      // 超长帧的尾巴丢掉，后面的数据照常处理
  }
  if (buf.indexOf('\n') < 0) {
    const tail = rest + buf
    return tail.length > max ? { lines: [], rest: '', discarding: true, dropped: 1 } : { lines: [], rest: tail, discarding: false, dropped: 0 }
  }
  const parts = (rest + buf).split('\n')
  let tail = parts.pop() ?? ''
  const lines: string[] = []
  for (const raw of parts) {
    if (raw.length > max) { dropped++; continue }
    const l = raw.replace(/\r$/, '')
    if (l.trim().length > 0) lines.push(l)
  }
  let discarding = false
  if (tail.length > max) { dropped++; tail = ''; discarding = true }
  return { lines, rest: tail, discarding, dropped }
}

export function splitFrames(rest: string, chunk: string): SplitResult {
  const { lines, rest: tail } = splitFramesBounded(rest, chunk, { max: Infinity })
  return { lines, rest: tail }
}

/** 解析一行。不是合法 JSON 对象就返回 null —— 调用方跳过、记一笔，不抛。 */
export function parseFrame(line: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(line)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function encodeFrame(msg: unknown): string {
  return JSON.stringify(msg) + '\n'
}

/** 这条消息是响应（有 id 且有 result/error）、请求（有 id 有 method）还是通知（无 id 有 method） */
export function classify(m: Record<string, unknown>): 'response' | 'request' | 'notification' | 'unknown' {
  const hasId = m.id !== undefined && m.id !== null
  if (typeof m.method === 'string') return hasId ? 'request' : 'notification'
  if (hasId && ('result' in m || 'error' in m)) return 'response'
  return 'unknown'
}
