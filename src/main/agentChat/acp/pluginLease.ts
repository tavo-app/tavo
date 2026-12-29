// 第三方 ACP 会话（OpenCode 等）的业务插件租约路由 /plugin/lease/*（P2e 任务 4）。纯函数 + 依赖注入，零 electron。
//
// 新 agent 的进程里没有全局令牌（EAS_TERM_TOKEN），插件 shim 只能拿本会话的能力租约（EAS_CAPABILITY_LEASE）来调，
// 这里是它们的插件调用进 TAVO 的唯一一条路。照 Bot 的 /plugin/scoped/*（projectBot/botPluginScope.ts + mcpBridge.ts 那块）写，
// 但和 Bot 完全分开：Bot 会话一律拒（Bot 只走自己那条），shimId 前缀是 `acp-`。
// 每次请求、tools/call 转发前后、插件层每段复核都重新认一遍：租约还在、会话没变、不是 Bot、插件这次真装上了（ctx.acpPlugins）、
// 在用户点名的名单里（ACP_PLUGIN_ALLOW）、MCP 与插件开关都开着。项目、时间线会话都由租约算，请求体里给的一概不认。
// 角色限制已在装配时连插件一起拦了（acpPluginRoleBlocked），这里不再套 botToolAllowed 那类过滤。
import { createHash } from 'node:crypto'
import type { CapabilityContext, CapabilityLease } from '../../capabilitySessions.ts'
import { ACP_PLUGIN_ALLOW } from '../../../shared/acpPlugins.ts'
import { dropCollidingPluginTools } from '../../../shared/pluginFocus.ts'
import { capPluginToolResult } from '../../../shared/pluginToolResultCap.ts'

export const ACP_LEASE_ROUTES: readonly string[] = ['/plugin/lease/rpc', '/plugin/lease/heartbeat', '/plugin/lease/bye']

const NOT_CURRENT = 'Plugin lease is not current'

/** 这条租约此刻能不能接这个插件；能就给出由租约 id + 插件 + shim 派生的 shimId 与调用方身份 */
export function scopeAcpPlugin(ctx: CapabilityContext, leaseId: string, plugin: unknown, shim: unknown, enabled: boolean): { shimId: string; caller: CapabilityContext } | null {
  if (!enabled || !ctx.agentSessionId || !ctx.project || ctx.botPlugins || typeof plugin !== 'string' || !ctx.acpPlugins?.includes(plugin) ||
    !ACP_PLUGIN_ALLOW.includes('eas:' + plugin) || typeof shim !== 'string' || !/^[a-f0-9]{16}$/.test(shim) || !/^[a-f0-9]{32}$/.test(leaseId)) return null
  const hash = createHash('sha256').update(JSON.stringify([plugin, shim])).digest('hex')
  return { shimId: `acp-${leaseId}-${hash}`, caller: { ...ctx } }
}

/** 异步调用前后各认一次：会话换了 / 租约撤了 / 插件停了，慢回包也交不回去 */
export async function withCurrentAcpPlugin<T>(check: () => unknown, run: () => Promise<T>): Promise<T> {
  check(); const result = await run(); check(); return result
}

type RpcBody = { plugin?: string; shimId?: string; project?: string; timelineSession?: string; method?: string; params?: unknown }
type RpcResult = { ok: boolean; result?: unknown; [k: string]: unknown }

/** mcpBridge 注入的宿主能力（都是真函数，测试里换成假的） */
export interface AcpLeaseRouteDeps {
  authenticate(lease: CapabilityLease): CapabilityContext
  owner(sid: string): 'team' | 'schedule' | 'assistant' | 'bot' | undefined
  /** MCP 总开关与插件 `eas:<name>` 开关都开着 */
  pluginEnabled(name: string): boolean
  workbenchToolNames(): ReadonlySet<string>
  cardPauseRefusal(sid: string, kind: 'plugin', name: string): string | undefined
  captureCaller(ctx: CapabilityContext): CapabilityContext
  rpc(body: RpcBody, planCaller: { identity: CapabilityContext; revalidate: () => CapabilityContext } | undefined, caller: CapabilityContext, revalidateCaller: () => void, scoped: boolean): Promise<RpcResult>
  heartbeat(shimId: string): void
  bye(shimId: string): void
}

export async function handleAcpLeaseRoute(url: string, leaseHeader: unknown, readBody: () => Promise<string>, d: AcpLeaseRouteDeps): Promise<{ status: number; body: unknown }> {
  try {
    const lease = JSON.parse(String(leaseHeader ?? '')) as CapabilityLease
    const before = d.authenticate(lease), sid = before.agentSessionId
    if (!sid || d.owner(sid) === 'bot' || before.botPlugins || !before.acpPlugins) throw Error(NOT_CURRENT)
    const caller = d.captureCaller(before)
    const body = JSON.parse(await readBody()) as { plugin?: unknown; shimId?: unknown; method?: unknown; params?: unknown }
    const name = typeof body.plugin === 'string' ? body.plugin : ''
    const method = typeof body.method === 'string' ? body.method : ''
    const tool = String((body.params as { name?: unknown } | undefined)?.name ?? '')
    const rpc = url === '/plugin/lease/rpc', calling = rpc && method === 'tools/call'
    const check = () => {
      const ctx = d.authenticate(lease)
      const scoped = ctx.agentSessionId === sid && d.owner(sid) !== 'bot' ? scopeAcpPlugin(ctx, lease.id, name, body.shimId, d.pluginEnabled(name)) : null
      if (!scoped) throw Error(NOT_CURRENT)
      return scoped
    }
    const { shimId, caller: identity } = check()
    if (!rpc) {
      if (url === '/plugin/lease/bye') d.bye(shimId)
      else d.heartbeat(shimId)
      return { status: 200, body: { ok: true } }
    }
    if (calling) {
      if (tool.startsWith('room_') || d.workbenchToolNames().has(tool)) throw Error('This tool belongs to the workbench, not a business plugin')
      const paused = d.cardPauseRefusal(sid, 'plugin', name)
      if (paused) return { status: 200, body: { ok: true, result: { content: [{ type: 'text', text: paused }], isError: true } } }
    }
    const binding = () => {
      const live = check()
      if (calling && d.cardPauseRefusal(sid, 'plugin', name)) throw Error('The conversation is waiting for the user')
      return live.caller
    }
    const result = await withCurrentAcpPlugin(check, () => d.rpc(
      { plugin: name, shimId, project: identity.project, method, params: body.params, ...(name === 'timeline' ? { timelineSession: sid } : {}) },
      name === 'execution-plan' ? { identity, revalidate: binding } : undefined, caller, () => { binding() }, true))
    if (method === 'tools/list' && result.ok) {
      const r = result.result as { tools?: { name: string }[] } | undefined
      if (r && Array.isArray(r.tools)) return { status: 200, body: { ...result, result: { ...r, tools: dropCollidingPluginTools(r.tools.filter((t) => !t.name.startsWith('room_')), d.workbenchToolNames()) } } }
    }
    return { status: 200, body: calling && result.ok ? { ...result, result: capPluginToolResult(result.result) } : result }
  } catch (error) {
    return { status: 403, body: { ok: false, error: error instanceof Error ? error.message : String(error) } }
  }
}
