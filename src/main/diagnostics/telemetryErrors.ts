import { createHash } from 'node:crypto'
import type { BuildInput, CrashKind } from './crashReports.ts'

export type ErrorFields = { ek: string; em: string; et: string; ef: string; fatal?: 1 }

const FRAMES = 5
export const DAILY_PER_ERROR = 5
/** 一天最多记多少种不同的错误。超过说明在刷，不再发 */
const DAILY_KINDS = 100

const KINDS: Record<CrashKind, { ek: string; em: string; fatal?: 1 }> = {
  'main-exception': { ek: 'exception', em: 'main' },
  'main-rejection': { ek: 'rejection', em: 'main' },
  'renderer-gone': { ek: 'renderer', em: 'renderer', fatal: 1 },
  'child-gone': { ek: 'crash', em: 'other' },
  'native-crash': { ek: 'crash', em: 'main', fatal: 1 }
}

/** 一帧 → 「函数名@相对文件名」。行列号、构建哈希去掉，同一处错误换个版本指纹尽量不变 */
export function frameKey(line: string, appRoot: string): string | null {
  const m = /^\s*at\s+(?:(.*?)\s+\()?(.+?)\)?$/.exec(line)
  if (!m) return null
  const fn = (m[1] ?? '').replace(/^async\s+/, '').replace(/[^\w.$<>]/g, '') || '-'
  let file = m[2].replace(/^async\s+/, '').replace(/(:\d+){1,2}$/, '')
  if (file.startsWith('node:')) return `${fn}@${file}`
  try { file = decodeURIComponent(file.replace(/^file:\/\//, '')) } catch { /* 不是合法转义就按原样 */ }
  file = file.replace(/\\/g, '/').replace(/^\/([A-Za-z]:)/, '$1')
  const root = appRoot.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
  if (root === '/' || !file.startsWith(root)) return `${fn}@outside`
  return `${fn}@${file.slice(root.length).replace(/-[\w-]{8}(?=\.\w+$)/, '')}`
}

export function errorFields(input: BuildInput & { name?: string }, appRoot: string): ErrorFields {
  const kind = KINDS[input.kind]
  // 没有错误对象的（进程没了）用退出原因的第一段当类型：crashed / oom / GPU …，都是系统给的固定词
  const type = (input.name || (input.kind === 'renderer-gone' || input.kind === 'child-gone' ? (input.reason ?? '').split(' ')[0] : '') || (input.kind === 'native-crash' ? 'native' : 'Error'))
  const et = type.replace(/-/g, '_').replace(/[^A-Za-z0-9_.]/g, '').slice(0, 40) || 'Error'
  // 错误信息可能有好几行、也可能长得像一帧：只取信息之后的部分
  const stack = String(input.stack ?? ''), at = input.message ? stack.indexOf(input.message) : -1
  const frames = (at >= 0 ? stack.slice(at + (input.message as string).length) : stack).split('\n').map((l) => frameKey(l, appRoot)).filter((f): f is string => !!f).slice(0, FRAMES)
  const ef = createHash('sha256').update(frames.length ? frames.join('\n') : `${kind.ek}|${kind.em}|${et}`).digest('hex').slice(0, 12)
  return { ek: kind.ek, em: kind.em, et, ef, ...(kind.fatal ? { fatal: 1 as const } : {}) }
}

export type ErrorBook = { day: string; n: Record<string, number> }
export function isErrorBook(v: unknown): v is ErrorBook {
  const b = v as ErrorBook | null
  return !!b && typeof b === 'object' && typeof b.day === 'string' && !!b.n && typeof b.n === 'object' && !Array.isArray(b.n)
    && Object.entries(b.n).every(([k, c]) => /^[0-9a-f]{12}$/.test(k) && Number.isInteger(c) && c >= 0)
}

/** 同一指纹一天最多 DAILY_PER_ERROR 条。返回新的账；null = 今天够了，别发。
 *  账要落盘：一启动就崩、反复重开的情况，光记在内存里等于没限 */
export function countError(book: ErrorBook | undefined, day: string, ef: string): ErrorBook | null {
  const n = book?.day === day ? book.n : {}
  const c = n[ef] ?? 0
  if (c >= DAILY_PER_ERROR || (c === 0 && Object.keys(n).length >= DAILY_KINDS)) return null
  return { day, n: { ...n, [ef]: c + 1 } }
}
