import path from 'node:path'
import { createBizoneRuntime, bizoneClientEnv } from './bizoneRuntime.ts'
import { createBizoneConnector, type BizoneClient, type BizoneConnectorDeps } from './bizoneConnector.ts'
import { spendActive } from '../secrets/spendGate.ts'
import { createBizoneGenerationGuard } from './bizoneGenerationGuard.ts'
import { McpClient, type McpClientOpts } from '../plugins/mcpClient.ts'
import { nodeRunner, type NodeRunner } from '../nodeBin.ts'
import { startManagedSession } from '../runtime/sessionStartup.ts'

/** Trusted production assembly; neither plugin manifests nor leases supply executable paths. */
export function createBizoneHosted(options: {
  appOwnedDataDir: string
  version: string
  runtime?: Pick<ReturnType<typeof createBizoneRuntime>, 'installed' | 'tokenFile' | 'ensureRunning'> & { refreshInstallation?: () => Promise<void> }
  runner?: (args: string[]) => NodeRunner
  client?: (options: McpClientOpts) => BizoneClient
  /** 测试注入；生产默认应用级 startManagedSession（宿主跨会话共享，任何窗口无权替别人取消）。 */
  admit?: BizoneConnectorDeps['admit']
  /** 付费授权闸门：花钱的提交（非报价）要 active() 为真；不传 = 用中心闸门 spendGate.ts（没接线一律拦，fail-closed） */
  spendGate?: { active(caller?: { agentSessionId?: string; teamRole?: string }): boolean }
}) {
  const runtime = options.runtime ?? createBizoneRuntime()
  const connector = createBizoneConnector({
    version: options.version,
    backend: runtime,
    // 插件连接器直接启动，不进全局等待队列；预算仍随真实退出释放。
    admit: options.admit ?? (opts => startManagedSession({ ...opts, windowId: null, projectId: null, immediate: true })),
    createClient: () => {
      const installed = runtime.installed()
      if (!installed) throw Object.assign(new Error('未找到已验证的笔纵画板应用及正式 MCP 依赖'), { code: 'BIZONE_MISSING' })
      const run = (options.runner ?? nodeRunner)([installed.server])
      return (options.client ?? (opts => new McpClient(opts)))({
        name: 'builtin-bizone', command: run.command, args: run.args,
        env: { ...bizoneClientEnv(runtime.tokenFile), ...run.env },
        cwd: path.dirname(installed.server)
      })
    }
  })
  const guard = createBizoneGenerationGuard({ appOwnedDataDir: options.appOwnedDataDir, underlying: connector, spendGate: options.spendGate ?? { active: (c) => spendActive(c) } })
  return { ...guard, tools: async () => {
    await runtime.refreshInstallation?.()
    if (!runtime.installed()) throw Object.assign(new Error('未找到已验证的笔纵画板应用及正式 MCP 依赖'), { code: 'BIZONE_MISSING' })
    return guard.tools()
  } }

}
