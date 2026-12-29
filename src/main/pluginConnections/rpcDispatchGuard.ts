import { AsyncLocalStorage } from 'node:async_hooks'

/** 请求级主进程断言。只在内存传递，不进工具参数/HTTP头/凭证；并发调用各自持有。 */
export interface RpcDispatchGuard {
  url: string
  method: string
  beforeSend: () => void
  sent: boolean
  failure?: unknown
}
const guards = new AsyncLocalStorage<RpcDispatchGuard | undefined>()
export function withRpcDispatchGuard<T>(guard: RpcDispatchGuard | undefined, run: () => T): T {
  return guards.run(guard, run) // undefined 也显式隔离，免费/其它请求不能继承外层门禁。
}
function reject(guard: RpcDispatchGuard, error: unknown): never {
  guard.failure = error
  throw error
}
function matching(input: string | URL | Request, init: RequestInit = {}): RpcDispatchGuard | undefined {
  const guard = guards.getStore()
  if (!guard || String(input) !== guard.url || init.method?.toUpperCase() !== 'POST') return undefined
  if (init.body instanceof URLSearchParams || new Headers(init.headers).get('content-type')?.startsWith('application/x-www-form-urlencoded')) return undefined
  let body: unknown
  try { if (typeof init.body !== 'string') throw Error(); body = JSON.parse(init.body) }
  catch { return reject(guard, Error('Guarded MCP request body is not JSON')) }
  const messages = Array.isArray(body) ? body : [body]
  // 同一异步链上的 token refresh、SSE、通知等不属于这次受控 RPC。
  return messages.some(m => m && typeof m === 'object' && (m as { method?: unknown }).method === guard.method) ? guard : undefined
}
export function checkRpcDispatch(input: string | URL | Request, init?: RequestInit): void {
  const guard = matching(input, init)
  if (!guard) return
  if ('failure' in guard) throw guard.failure
  try { guard.beforeSend() } catch (error) { reject(guard, error) }
}
/** DNS/PAC 后、同步进入真正 sender 之前；不是在 OAuth/SDK 的准备阶段冒充已经发送。 */
export function noteRpcDispatched(input: string | URL | Request, init?: RequestInit): void {
  const guard = matching(input, init)
  if (guard) guard.sent = true
}
