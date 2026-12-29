// 操作电脑的驱动进程（2026-12-21；零 electron，driverHost.test.ts 直接跑）。
//
// - 主进程独占一个驱动：stdin/stdout 直连（mcp --direct --embedded），不开 socket，别的程序连不进来；
//   TAVO 崩了，管道一断它自己退出。
// - 只放行 DRIVER_TOOLS 里这几个工具，且一律在后台操作；切到前台、整个桌面、写文件的参数在这里就拒，不靠上层自觉。
// - 一次只跑一个调用。超时 = 不知道做没做成：**杀掉驱动并如实报错，绝不重发**。
// - stop() 立刻生效：排着队的不再发，正在做的那一个随进程一起断。
import fs from 'node:fs/promises'
import { McpClient, type McpClientOpts } from '../plugins/mcpClient.ts'

export const DRIVER_CALL_TIMEOUT_MS = 10_000
export const DRIVER_COST = { cpu: 5, memoryBytes: 128 * 1024 ** 2 }
const DRIVER_TOOLS = new Set(['check_permissions', 'list_windows', 'get_window_state', 'click', 'set_value', 'press_key', 'hotkey', 'scroll', 'drag', 'list_apps', 'launch_app'])
const REFUSED_ARGS = ['delivery_mode', 'scope', 'target', 'locked_input', 'screenshot_out_file', 'debug_image_out',
  // 打开应用只许「打开」：不带文件、网址、启动参数，不开调试口
  'urls', 'additional_arguments', 'webkit_inspector_port', 'creates_new_application_instance']

/** missing 没装或被动过 / start 起不来 / crashed 中途没了 / timeout 卡住 / stopped 被停 / refused 不放行 / failed 驱动说没做成 */
export type DriverErrorCode = 'missing' | 'start' | 'crashed' | 'timeout' | 'stopped' | 'refused' | 'failed'
export class DriverError extends Error {
  readonly code: DriverErrorCode
  constructor(code: DriverErrorCode, message: string = code) { super(message); this.code = code }
}
export interface DriverResult { text: string; image: { data: string; mimeType: string } | null; data: Record<string, unknown> }

type Client = Pick<McpClient, 'initialize' | 'request' | 'close' | 'exited' | 'alive'>
export interface DriverHostDeps {
  /** 核对过的可执行文件；null = 没装 */
  binary(): Promise<string | null>
  /** 驱动自己的家目录：别让它碰用户的 ~ */
  home: string
  clientVersion: string
  /** 启动记账（生产是 startManagedSession，immediate） */
  admit<T>(start: (signal: AbortSignal) => Promise<{ value: T; completed: Promise<unknown> }>): Promise<T>
  createClient?: (opts: McpClientOpts) => Client
  timeoutMs?: number
}
export interface DriverHost {
  call(tool: string, args: Record<string, unknown>): Promise<DriverResult>
  stop(): void
  running(): boolean
}

export function driverEnv(home: string): Record<string, string> {
  // 从零列起，不继承主进程环境：里面可能有密钥，也可能有能改驱动行为的 CUA_*
  // 遥测与「查新版本」都是驱动自己往外连（PostHog / GitHub），全关：版本由 driverPack 钉死
  return { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, CUA_DRIVER_EMBEDDED: '1', CUA_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_UPDATE_CHECK: '0' }
}

export function createDriverHost(d: DriverHostDeps): DriverHost {
  const timeoutMs = d.timeoutMs ?? DRIVER_CALL_TIMEOUT_MS
  let client: Client | null = null
  let tail: Promise<unknown> = Promise.resolve()
  // 每停一次加一：停之前排队的、正在起的、正在做的，回来一看号变了就作废
  let epoch = 0

  async function ensure(mine: number): Promise<Client> {
    if (client?.alive) return client
    const command = await d.binary()
    if (!command) throw new DriverError('missing')
    await fs.mkdir(d.home, { recursive: true, mode: 0o700 }).catch(() => {})
    if (mine !== epoch) throw new DriverError('stopped')
    let made: Client | null = null
    try {
      made = await d.admit<Client>(async signal => {
        if (signal.aborted || mine !== epoch) throw new DriverError('stopped')
        const c = (d.createClient ?? (o => new McpClient(o)))({ name: 'cua-driver', command, args: ['mcp', '--direct', '--embedded'], env: driverEnv(d.home), cwd: d.home, suppressStderr: true })
        client = c // 先挂上：握手途中按停也要能杀到它
        return { value: c, completed: c.exited }
      })
      await within(made.initialize(d.clientVersion))
    } catch (e) {
      made?.close()
      if (client === made) client = null
      if (mine !== epoch) throw new DriverError('stopped')
      throw e instanceof DriverError && e.code === 'stopped' ? e : new DriverError('start', e instanceof Error ? e.message : String(e))
    }
    if (mine !== epoch) { made.close(); throw new DriverError('stopped') }
    return made
  }

  async function within<T>(p: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new DriverError('timeout')), timeoutMs) })])
    } finally { clearTimeout(timer) }
  }

  async function run(tool: string, args: Record<string, unknown>, mine: number): Promise<DriverResult> {
    if (mine !== epoch) throw new DriverError('stopped')
    const c = await ensure(mine)
    let raw: unknown
    try {
      // 内层超时放宽一点，让外层先判，错误码才分得清
      raw = await within(c.request('tools/call', { name: tool, arguments: args }, timeoutMs + 5_000))
    } catch (e) {
      if (mine !== epoch) throw new DriverError('stopped')
      const alive = c.alive
      const timedOut = e instanceof DriverError && e.code === 'timeout'
      // 卡住的、已经没了的都不留；驱动只是回了个错（参数不对）就接着用
      if (timedOut || !alive) { c.close(); if (client === c) client = null }
      throw timedOut ? e : new DriverError(alive ? 'failed' : 'crashed', e instanceof Error ? e.message : String(e))
    }
    if (mine !== epoch) throw new DriverError('stopped')
    const r = raw as { isError?: boolean; content?: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: Record<string, unknown> }
    const text = (r.content ?? []).flatMap(x => x.type === 'text' && x.text ? [x.text] : []).join('\n')
    if (r.isError) throw new DriverError('failed', text.slice(0, 2_000))
    const img = r.content?.find(x => x.type === 'image' && x.data)
    return { text, image: img ? { data: img.data!, mimeType: img.mimeType ?? 'image/png' } : null, data: r.structuredContent ?? {} }
  }

  return {
    call(tool, args) {
      if (!DRIVER_TOOLS.has(tool)) return Promise.reject(new DriverError('refused', tool))
      const bad = REFUSED_ARGS.find(k => k in args)
      if (bad) return Promise.reject(new DriverError('refused', bad))
      const mine = epoch
      const out = tail.then(() => run(tool, args, mine))
      tail = out.catch(() => {})
      return out
    },
    stop() { epoch++; const c = client; client = null; c?.close() },
    running: () => !!client?.alive
  }
}
