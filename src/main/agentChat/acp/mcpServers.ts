// 一个 ACP 会话要带的 MCP 服务器：读会话层写出的那份 MCP 配置、按角色剔除、按对方收得下的 transport 筛，转成 ACP 的形状。
//
// P2a 任务 9 从 `omp/launch.ts` 原样挪来（S10：通用层不依赖 omp 文件），多了第四个参数 `transports`：
// stdio 恒按今天的读法收；http / sse 型（有 `url` 的）只在 `transports` 含它时留 —— 调用方按对方 initialize 报的
// `agentCapabilities.mcpCapabilities` 给（omp 的启动声明传 `['stdio']`，结果与挪之前逐字相同，用例跟着挪到了 `mcpServers.test.ts`）。
//
// **零 electron、零 mcpBridge**（`acp/electronFree.test.ts` 钉着）：MCP 配置路径由会话层算好传进来 ——
// `mcpBridge.agentMcpConfigPath` 深度依赖 electron 与插件系统，在这里调用就等于把整个模块钉死在主进程里。
import fs from 'node:fs'

import { serverDropped } from '../../../shared/roleBinding.ts'
import type { AcpMcpServer } from './transport.ts'

/** MCP 服务器的连法（ACP 的 `McpServer`：stdio 恒支持，http / sse 要对方在 `mcpCapabilities` 里声明） */
export type AcpMcpTransport = 'stdio' | 'http' | 'sse'

/** 这个会话要带的 MCP 服务器，转成 ACP 的形状。
 *
 *  **来源是同一份**（`agentMcpConfigPath` 写出的那份 JSON），不另写第二份配置 ——
 *  于是用户在「扩展能力」里关掉 MCP，下一次 `session/new` 就跟着不带。
 *
 *  三处必须归一，否则整个 `session/new` 会失败（不是降级）：
 *  · **对方收不下的 transport 不带**：插件里可能是 http/sse/url 型，没声明的 agent 对认不出的 transport 会直接 `throw`
 *    （omp 上游 `#toMcpConfig` 就是这样），而 `#configureMcpServers` 的异常会冒到 `session/new` ——
 *    用户看到的是一条 JSON-RPC error，和「模型配错了」长得一模一样。所以没进 `transports` 的进 `dropped`，由调用方说一声。
 *  · **stdio 型的 `env` 一律给数组，哪怕是空的**：上游 `#toNameValueMap` 无条件遍历它，省掉就是 TypeError。
 *    stdio 条目**不带 `type`**（schema 里 stdio 是不带判别字段的那一支；omp 的报文因此一字不变）。
 *  · **http / sse 型的 `headers` 也一律给数组**（schema 必填）：配置里的 `headers` 对象展开成 `{ name, value }`。 */
export function readMcpServers(
  /** MCP 配置文件的路径（`mcpBridge.agentMcpConfigPath(pluginIds)` 的产物）。
   *  **由调用方算好传进来**（见文件头）。`null` = 没有可用配置，安静返回空。 */
  configPath: string | null,
  /** 角色禁用的 MCP server 名。**在这里就摘掉，不交给 agent** ——
   *  ACP 的 `session/new` 只收一份「要连哪些」的名单，没有「连上但禁用」的说法。
   *  Claude 那侧是把它展开成 `mcp__<名>__*` 加进 deny，Codex 是
   *  `mcp_servers.<名>.enabled=false`；三条路各不相同，但结论一致：
   *  选了「视觉设计师」，图像类 MCP 的工具在会话里就不该存在。 */
  denyServers?: readonly string[],
  /** 通配（`*flux*`）：工具级限制在 ACP 上降级为按 server 名整个不连 */
  denyPatterns?: readonly string[],
  /** 对方收得下的连法。缺省只收 stdio（omp 传的就是它）；http / sse 由调用方按对方报的 `mcpCapabilities` 加 */
  transports: readonly AcpMcpTransport[] = ['stdio']
): { servers: AcpMcpServer[]; dropped: string[] } {
  const p = configPath
  if (!p) return { servers: [], dropped: [] }
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as { mcpServers?: Record<string, unknown> }
    const servers: AcpMcpServer[] = []
    const dropped: string[] = []
    const banned = denyServers ?? []
    const patterns = denyPatterns ?? []
    for (const [name, cfgRaw] of Object.entries(raw.mcpServers ?? {})) {
      // 角色禁掉的：**不进 servers，也不记进 dropped**（先于 transport 筛）——
      // dropped 是给用户看的「这几个没带上」，而这是有意不连的，不是故障。
      if (serverDropped(name, banned, patterns)) continue // 与插件装配（acpPluginRoleBlocked）同一个判据
      const cfg = (cfgRaw ?? {}) as { type?: unknown; command?: unknown; args?: unknown; env?: Record<string, string>; url?: unknown; headers?: Record<string, unknown> }
      if (typeof cfg.command === 'string' && cfg.command && transports.includes('stdio')) {
        servers.push({
          name,
          command: cfg.command,
          args: Array.isArray(cfg.args) ? (cfg.args as string[]) : [],
          env: Object.entries(cfg.env ?? {}).map(([k, v]) => ({ name: k, value: String(v) }))
        })
        continue
      }
      const type = cfg.type
      if ((type === 'http' || type === 'sse') && typeof cfg.url === 'string' && cfg.url && transports.includes(type)) {
        // headers 只认普通对象（数组当无效、给空数组，不展开成 '0' '1' 这样的头名）；值只收字符串与有限数字，
        // 对象 / 数组 / null 之类的值丢掉那一个头（不变成 "[object Object]"）；这条服务器本身照常保留
        const headers = cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers) ? cfg.headers : {}
        const pairs: { name: string; value: string }[] = []
        for (const [k, v] of Object.entries(headers)) {
          if (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) pairs.push({ name: k, value: String(v) })
        }
        servers.push({ type, name, url: cfg.url, headers: pairs })
        continue
      }
      dropped.push(name)
    }
    return { servers, dropped }
  } catch {
    return { servers: [], dropped: [] }
  }
}
