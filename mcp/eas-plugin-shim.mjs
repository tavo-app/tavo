#!/usr/bin/env node
// 自家插件在 AI 对话会话里的**转发 shim**（stdio MCP server，零依赖）。
//
// 为什么不让 harness 直接 spawn 插件进程（设计稿决定 #2）：
//   · 面板那边已经由宿主起了一个插件进程；harness 再起一个，就是两份状态、两倍内存
//   · harness 直连的话，模型调了工具宿主一无所知，「模型调了 board_add → 面板刷新」做不到
// 所以这里只做**转发**：把 harness 发来的 initialize / tools/list / tools/call /
// resources/read 原样 POST 到 TAVO 网关的 /plugin/rpc，网关转给宿主里那**一个**插件进程。
// 普通会话沿用原令牌；Bot 与第三方 ACP 会话用它这次进程的能力租约和已装配插件名单，没有新开端口。
//
// 环境变量（由 agent-mcp.json 的 env 与会话 spawn env 注入）：
//   EAS_PLUGIN        插件名（agent-mcp.json 写死）
//   EAS_TERM_PORT/TOKEN 网关（会话 spawn 时 mcpEnv() 注入，harness 传给子进程）
//   EAS_PROJECT       会话 cwd —— 塞进 tools/call 的 _meta.eas.context.cwd，插件 server 不猜
//
// 生命周期：initialize 时向网关登记随机 shimId；每 15s 心跳；stdin 关了就 bye。
// 网关 45s 没心跳即视为这个会话没了，把它对插件进程的引用释放掉。
// 被注销之后（睡眠醒来、插件进程换了）下一次调用会自动重新登记并重发，见 rpc()。

import readline from 'readline'
import http from 'node:http'
import crypto from 'node:crypto'

const PLUGIN = process.env.EAS_PLUGIN
const PORT = process.env.EAS_TERM_PORT
const TOKEN = process.env.EAS_TERM_TOKEN
const BOT_SCOPED = process.env.EAS_BOT_PLUGIN_SCOPED === '1'
const LEASE = process.env.EAS_CAPABILITY_LEASE
// 第三方 ACP 会话（OpenCode 等，P2e）：进程里没有全局令牌，和 Bot 一样拿本会话的能力租约走自己那条路由 /plugin/lease（网关见 agentChat/acp/pluginLease.ts）
const LEASE_ROUTE = !BOT_SCOPED && process.env.EAS_PLUGIN_LEASE_ROUTE === '1'
const BY_LEASE = BOT_SCOPED || LEASE_ROUTE
const AUTH = BY_LEASE ? LEASE : TOKEN
const ROUTE = BOT_SCOPED ? '/plugin/scoped' : LEASE_ROUTE ? '/plugin/lease' : '/plugin'
const PROJECT = process.env.EAS_PROJECT
const SHIM_ID = crypto.randomBytes(8).toString('hex')
const HEARTBEAT_MS = 15_000
/**
 * tools/call 可能很长（插件自己的工具，我们不知道它要跑多久）。
 * 必须比宿主转发给插件的内层超时（pluginHost.ts 的 requestTracked('tools/call', …) 10 分钟）长出至少 5 分钟：
 * 内层从真正转发才开始计时，转发前宿主可能还在等用户过授权 / 付费确认，这段时间外层已经在算了。
 * 原来两边都是 10 分钟，外层先断，用户看到连接错误而不是插件的结果。不等式由 src/main/plugins/pluginShimTimeout.test.ts 钉着。
 */
const CALL_TIMEOUT_MS = 15 * 60 * 1000
const QUICK_TIMEOUT_MS = 30_000

function post(path, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!PORT || !AUTH) return reject(new Error('不在 TAVO 里'))
    const data = JSON.stringify(body)
    const req = http.request(
      {
        host: '127.0.0.1',
        port: Number(PORT),
        path,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(data),
          ...(BY_LEASE ? {'x-eas-capability': AUTH} : {'x-eas-token': AUTH})
        },
        timeout: timeoutMs
      },
      (res) => {
        let s = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (s += c))
        res.on('end', () => {
          try {
            resolve(JSON.parse(s))
          } catch {
            reject(new Error('网关响应不是 JSON'))
          }
        })
      }
    )
    req.on('timeout', () => {
      req.destroy(new Error('网关超时'))
    })
    req.on('error', reject)
    req.end(data)
  })
}

/** 握手时 harness 给的参数：连接被网关注销后用它自己重新登记（见下面 rpc 的重连） */
let initParams = null
let reinitializing = null
/** 重新登记：同一时刻只跑一次，几条并发的调用一起等同一次握手 */
function reinitialize() {
  reinitializing ??= rpcOnce('initialize', initParams, QUICK_TIMEOUT_MS).finally(() => { reinitializing = null })
  return reinitializing
}

/** 自动重连（2026-11-20）：网关把这条连接注销了（电脑睡眠后醒来被当成超时、插件文件更新后进程换了一个…）时，
 *  它回的错误带 `reinit`。harness 只在会话开头握手一次、AI 也没法 initialize —— 不在这里重连，这个会话之后每次调插件都失败。
 *  带 `reinit` 的错误都是在**转发给插件之前**就被拒的，所以重连后重发一遍不会让插件把同一件事做两次。只重试一次。 */
async function rpc(method, params, timeoutMs) {
  try {
    return await rpcOnce(method, params, timeoutMs)
  } catch (e) {
    if (!e.reinit || method === 'initialize' || !initParams) throw e
    await reinitialize()
    return await rpcOnce(method, params, timeoutMs)
  }
}

async function rpcOnce(method, params, timeoutMs) {
  const j = await post(ROUTE + '/rpc', BY_LEASE ? {plugin:PLUGIN,shimId:SHIM_ID,method,params} : { plugin: PLUGIN, shimId: SHIM_ID, project: PROJECT, ...(PLUGIN === 'timeline' ? { timelineSession: process.env.EAS_TIMELINE_SESSION } : {}), ...(PLUGIN === 'execution-plan' ? { planLease: JSON.parse(process.env.EAS_CAPABILITY_LEASE || 'null') } : process.env.EAS_CAPABILITY_LEASE ? { callerLease: JSON.parse(process.env.EAS_CAPABILITY_LEASE) } : {}), method, params }, timeoutMs)
  if (!j.ok) {
    const e = new Error(j.error || `${method} 失败`)
    e.code = j.code
    e.reinit = j.reinit === true
    throw e
  }
  return j.result
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n')
}
const ok = (id, result) => send({ jsonrpc: '2.0', id, result })
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

let beat = null
function startHeartbeat() {
  if (beat) return
  beat = setInterval(() => {
    post(ROUTE + '/heartbeat', { plugin: PLUGIN, shimId: SHIM_ID }, QUICK_TIMEOUT_MS).catch(() => {})
  }, HEARTBEAT_MS)
  beat.unref()
}
async function bye() {
  if (beat) clearInterval(beat)
  try {
    await post(ROUTE + '/bye', { plugin: PLUGIN, shimId: SHIM_ID }, 3000)
  } catch {
    /* 网关不在了也无所谓 */
  }
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', async (line) => {
  const raw = line.trim()
  if (!raw) return
  let msg
  try {
    msg = JSON.parse(raw)
  } catch {
    return
  }
  const { id, method, params } = msg
  try {
    if (method === 'initialize') {
      if (!PLUGIN || !PORT || !AUTH) {
        // 不在 TAVO 里：照样握手成功但一个工具都不报（同 eas-mcp.mjs 的纪律）
        ok(id, {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: `eas-plugin-${PLUGIN || 'unknown'}`, version: '1.0.0' }
        })
        return
      }
      const r = await rpc('initialize', params, QUICK_TIMEOUT_MS)
      initParams = params ?? {}
      startHeartbeat()
      ok(id, r)
    } else if (method?.startsWith('notifications/')) {
      // 通知无需响应
    } else if (method === 'tools/list') {
      if (!PLUGIN || !PORT || !AUTH) return ok(id, { tools: [] })
      ok(id, await rpc('tools/list', params ?? {}, QUICK_TIMEOUT_MS))
    } else if (method === 'tools/call') {
      // 把会话 cwd 带给插件：面板那边宿主会注入同样形状的 _meta.eas.context
      const p = { ...(params ?? {}) }
      p._meta = { ...(p._meta ?? {}), eas: { context: { cwd: PROJECT ?? '' } } }
      ok(id, await rpc('tools/call', p, CALL_TIMEOUT_MS))
    } else if (method === 'resources/read' || method === 'resources/list') {
      ok(id, await rpc(method, params ?? {}, QUICK_TIMEOUT_MS))
    } else if (method === 'ping') {
      ok(id, {})
    } else if (id !== undefined) {
      fail(id, -32601, `不支持的方法 ${method}`)
    }
  } catch (e) {
    if (id !== undefined) fail(id, typeof e.code === 'number' ? e.code : -32603, String(e.message || e))
  }
})
rl.on('close', () => {
  void bye().finally(() => process.exit(0))
})
