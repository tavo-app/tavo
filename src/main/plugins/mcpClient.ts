// 宿主连插件 MCP server 的**客户端**（stdio，一行一条 JSON-RPC）。零依赖，
// 是 mcp/eas-mcp.mjs 的镜像：那边是 server 收请求，这边是 client 发请求。
//
// 只做四件事：initialize 握手、request/notify、收 server 主动发的通知、进程退出时把
// 所有挂着的请求一起拒掉（不这么做，面板会一直转圈等一个永远不来的响应）。
// 帧的切分与解析在 jsonrpcFrames.ts（纯函数，有测试）。
import { killProcessTree, shouldTreeKill } from '../killProcessTree.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { classify, encodeFrame, parseFrame, splitFramesBounded, MAX_FRAME_CHARS } from '../jsonrpcFrames.ts'

export interface McpClientOpts {
  /** 日志里怎么称呼它 */
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string
  /** Configured plugins may print secrets; drain stderr without logging it. */
  suppressStderr?: boolean
}

export interface McpToolDef {
  name: string
  description?: string
  inputSchema?: unknown
  _meta?: Record<string, unknown>
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export interface TrackedMcpRequest {
  result: Promise<unknown>
  /** RPC response (including error), actual process exit, or never dispatched. */
  completed: Promise<'response'|'exit'|'not-started'>
  cancel(): void
}

export const MCP_CLIENT_PROTOCOL = '2025-06-18'

export class McpClient {
  private proc: ChildProcess
  private buf = ''
  /** 正在丢弃一条超长帧（直到下一个换行） */
  private discarding = false
  private nextId = 1
  private pending = new Map<number, Pending>()
  private closed = false
  private tracked = new Map<number,(why:'response'|'exit'|'not-started')=>void>()
  /** server 主动发来的通知（resources/updated 之类） */
  onNotification: ((method: string, params: unknown) => void) | null = null
  /** 进程没了（不管谁杀的）。宿主据此把它从复用表里摘掉 */
  onExit: ((code: number | null) => void) | null = null
  /** 进程**真实**退出（或根本起不来、没有 pid）时落定。启动准入的预算只认它，
   *  不认 close() 的返回——close 只是发了信号，不是退出证据。onExit 是单个回调，
   *  宿主已经占着；这里是可以多方 await 的承诺。 */
  readonly exited: Promise<void>
  private settleExited!: () => void
  readonly name: string

  constructor(opts: McpClientOpts) {
    this.name = opts.name
    this.exited = new Promise<void>((resolve) => { this.settleExited = resolve })
    this.proc = spawn(opts.command, opts.args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })
    this.proc.stdout?.setEncoding('utf8')
    this.proc.stdout?.on('data', (chunk: string) => this.feed(chunk))
    this.proc.stderr?.setEncoding('utf8')
    this.proc.stderr?.on('data', (s: string) => {
      if (opts.suppressStderr) return
      const t = s.trim()
      if (t) console.log(`[plugin:${this.name}] ${t.slice(0, 400)}`)
    })
    this.proc.on('error', (e) => {
      console.error(`[plugin:${this.name}] 起不来`, e)
      this.failAll(new Error(`插件进程起不来：${e.message}`))
      // 起不来（ENOENT）时 Node 只发 error/close 不发 exit：这里也要通知宿主，复用表才会把死实例摘掉（2026-09-14 审查）
      if(!this.proc.pid){this.closed=true;this.finishTracked('not-started');this.settleExited();this.onExit?.(null)}
    })
    this.proc.on('exit', (code) => {
      this.closed = true
      this.failAll(new Error('插件进程已退出'))
      this.finishTracked('exit')
      this.settleExited()
      this.onExit?.(code)
    })
  }

  get pid(): number | undefined {
    return this.proc.pid
  }
  get alive(): boolean {
    return !this.closed && this.proc.exitCode === null
  }

  private feed(chunk: string): void {
    const r = splitFramesBounded(this.buf, chunk, { discarding: this.discarding })
    const { lines, rest } = r
    this.buf = rest
    this.discarding = r.discarding
    if (r.dropped > 0) {
      // 一帧超过上限被丢了——它很可能就是某个请求的回包，等它只会干等到超时：直接让挂起的请求失败
      console.warn(`[plugin:${this.name}] 丢弃了 ${r.dropped} 条超长帧（上限 ${MAX_FRAME_CHARS} 字符）`)
      this.failAll(new Error('插件回包超过大小上限，已丢弃'))
    }
    for (const line of lines) {
      const m = parseFrame(line)
      if (!m) continue
      const kind = classify(m)
      if (kind === 'response') {
        const id = typeof m.id === 'number' ? m.id : Number(m.id)
        this.tracked.get(id)?.('response')
        this.tracked.delete(id)
        const p = this.pending.get(id)
        if (!p) continue
        this.pending.delete(id)
        clearTimeout(p.timer)
        if ('error' in m) {
          const err = m.error as { message?: string; code?: number; data?: unknown } | undefined
          const e = new Error(err?.message || 'MCP 错误') as Error & { code?: number; data?: unknown }
          e.code = err?.code
          e.data = err?.data
          p.reject(e)
        } else p.resolve(m.result)
      } else if (kind === 'notification') {
        this.onNotification?.(m.method as string, m.params)
      }
      // server → client 的请求（sampling 之类）一期不支持：不回也不崩
    }
  }

  private failAll(e: Error): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(e)
    }
    this.pending.clear()
  }

  request(method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> {
    if (!this.alive) return Promise.reject(new Error('插件进程不在'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`插件 ${method} 超时（${Math.round(timeoutMs / 1000)}s）`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.proc.stdin?.write(encodeFrame({ jsonrpc: '2.0', id, method, params }))
    })
  }

  private finishTracked(why:'exit'|'not-started'):void {
    for(const finish of this.tracked.values())finish(why)
    this.tracked.clear()
  }

  /** Caller timeout is NOT execution completion. Keep only bounded ID/resolver
   * metadata until a late response or actual exit; never replay the request.
   * Cancellation is advisory and cannot release the resource lease by itself.
   */
  requestTracked(method:string,params:unknown,timeoutMs=30_000,beforeSend?:()=>void):TrackedMcpRequest {
    let finish!:(why:'response'|'exit'|'not-started')=>void
    const completed=new Promise<'response'|'exit'|'not-started'>(r=>{finish=r})
    const id=this.nextId++
    let dispatched=false,cancelled=false
    const result=new Promise<unknown>((resolve,reject)=>{
      try {
        if(!this.alive)throw Error('插件进程不在')
        if(this.tracked.size>=128)throw Error('插件未结束的请求过多，请等待完成或关闭服务')
        if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('invalid request timeout')
        const frame=encodeFrame({jsonrpc:'2.0',id,method,params})
        beforeSend?.() // 主进程请求级最后门禁；未写入就以 not-started 收尾。
        const timer=setTimeout(()=>{
          this.pending.delete(id)
          reject(Error(`插件 ${method} 超时；后台执行状态尚未确认，请勿自动重试`))
        },timeoutMs)
        this.pending.set(id,{resolve,reject,timer})
        this.tracked.set(id,finish)
        dispatched=true
        this.proc.stdin?.write(frame, error=>{
          // A write failure does not prove the server did not receive bytes.
          if(error){const p=this.pending.get(id);if(p){clearTimeout(p.timer);this.pending.delete(id);p.reject(error)}}
        })
      }catch(error){
        reject(error)
        if(!dispatched)finish('not-started')
        else {const p=this.pending.get(id);if(p){clearTimeout(p.timer);this.pending.delete(id)}}
      }
    })
    return {result,completed,cancel:()=>{
      if(cancelled||!dispatched||!this.tracked.has(id))return
      cancelled=true
      this.notify('notifications/cancelled',{requestId:id,reason:'User requested cancellation'})
    }}
  }

  notify(method: string, params: unknown): void {
    if (!this.alive) return
    this.proc.stdin?.write(encodeFrame({ jsonrpc: '2.0', method, params }))
  }

  /** 握手后记下插件自报的 `instructions`（给 AI 的工作说明），宿主转发给会话时用（pluginHost） */
  instructions: string | undefined

  async initialize(clientVersion: string): Promise<void> {
    const r = await this.request('initialize', {
      protocolVersion: MCP_CLIENT_PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'eas-term', version: clientVersion }
    }) as { instructions?: unknown } | undefined
    this.instructions = typeof r?.instructions === 'string' ? r.instructions : undefined
    this.notify('notifications/initialized', {})
  }

  async listTools(): Promise<McpToolDef[]> {
    const r = (await this.request('tools/list', {})) as { tools?: McpToolDef[] } | undefined
    return Array.isArray(r?.tools) ? r!.tools! : []
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    try {
      this.proc.stdin?.end()
    } catch {
      /* 已经关了 */
    }
    // 给它 2s 自己退，不退再杀
    const t = setTimeout(() => {
      // 按进程树杀：插件起的子进程（导演台的 ffmpeg）不能在插件被 SIGKILL 后变孤儿继续写盘（killProcessTree.ts）。
      // 已经退出的别再按旧 PID 动手（可能已被系统复用，会误杀不相干的进程树）；ChildProcess.kill 对已退出的进程是空操作，不会碰复用的 PID
      if (shouldTreeKill(this.proc)) killProcessTree(this.proc.pid as number)
      try {
        this.proc.kill('SIGKILL')
      } catch {
        /* 已经没了 */
      }
    }, 2000)
    t.unref()
    try {
      this.proc.kill('SIGTERM')
    } catch {
      /* 已经没了 */
    }
  }
}
