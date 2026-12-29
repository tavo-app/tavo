// 老入口 `/invoke` 的调用方上下文清洗（2026-10-21，0.4.139 发版前审查 B1）。
//
// `/invoke` 只认全局令牌 `x-eas-token`，而这把令牌（连同端口）注入在**每个**受管会话 / 终端 CLI 子进程的环境变量里
// （mcpEnv → EAS_TERM_PORT / EAS_TERM_TOKEN），还明文落在 mcp-endpoint.json。被提示注入的 agent 一条 curl 就能打这个口子。
// 原来请求体里的 `ctx` 原样传给 invokeRenderer，于是它能自报：
//   · `hostTrigger: 'after'` —— 渲染层 team_spawn 直接 auto=true，跳过批次确认卡、整树 ≤12 / 同层 ≤4 / 预算判定；
//   · `agentSessionId` —— 冒充别的会话 team_report / team_send（验收 → 触发宿主派活）、往别人的对话里记产出……
// 这些都是**宿主身份**，CLI 子进程拿得到的凭证不能用来声明它（同 2026-10-12 删 `/agent-approval/resolve` 的口径）。
//
// 所以只留正规 shim（mcp/eas-mcp.mjs 的 CTX）实际会发的三个字段，其余一律丢掉：
//   · ptyId / project / teamRole —— 都来自起进程时宿主写进 env 的值，渲染层拿它们反查「在哪个终端 / 项目」，
//     teamRole 只会让调用方受到更多限制（成员闸门），自报了也拿不到更多能力。
// 受管会话的会话身份走租约入口（/capability/rpc，ctx 由 capabilitySessions 从租约解析），不走这里。
//
// 唯一的例外是隔离验收实例（EAS_VERIFY=1 且未打包，调用方传 verify=true）：一批 scripts/verify-*.mjs 用全局令牌 + agentLeafId /
// agentSessionId / agentNodeId 模拟「某个对话节点在调」。正式包永远不放，hostTrigger / focus 验收实例也不放。
//
// 纯函数、不引 electron，node --test 直接跑。

export interface LegacyInvokeCtx {
  ptyId?: string
  project?: string
  teamRole?: string
  agentSessionId?: string
  agentLeafId?: string
  agentNodeId?: string
}

const SHIM_FIELDS = ['ptyId', 'project', 'teamRole'] as const
const VERIFY_FIELDS = ['agentSessionId', 'agentLeafId', 'agentNodeId'] as const

/** 只收不含 NUL、不超长的字符串；别的类型（对象、数组、数字）一律当没给 */
const okString = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 4096 && !v.includes('\0')

export function legacyInvokeCtx(raw: unknown, opts: { verify?: boolean } = {}): LegacyInvokeCtx {
  const out: LegacyInvokeCtx = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  const o = raw as Record<string, unknown>
  const keys: readonly (keyof LegacyInvokeCtx)[] = opts.verify ? [...SHIM_FIELDS, ...VERIFY_FIELDS] : SHIM_FIELDS
  for (const k of keys) {
    const v = o[k]
    if (okString(v)) out[k] = v
  }
  return out
}
