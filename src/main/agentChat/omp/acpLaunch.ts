// omp 的启动声明（ACP 通用化 P0「拆」任务 8）：`agentChat/session.ts` 的 `makeAcpLive` 以前直接调的那几样 omp 函数
// （版本闸、受管配置、选服务商、起进程、上游拒绝过的工具、按角色剔除 MCP、`bindRole(…, 'omp')`）搬到这里，
// 会话层只经 `AcpLaunchProfile`（`acp/profile.ts`）用它们。**行为一字不改**：接线金样 `acp/ompGolden.wiring.test.ts` 钉着
// 「会话层 → 声明 → omp 参数」整条链，`acpLaunch.test.ts` 钉这里每一支。
//
// **零 electron、零 mcpBridge**（`acp/electronFree.test.ts` 钉着）：打包与否从 `HostPaths.isPackaged` 读（以前读 `app.isPackaged`，
// 两者同源，见 `omp/host.ts`）；MCP 配置路径、mcpEnv、密钥令牌都由会话层算好传进来。
// 用户看得到的几句（资源面板的名字、写不进配置目录、丢掉 MCP 的提示）P2a 任务 3 起走词典：中文与 P0 照搬的原文逐字相同，英文界面下是英文。
import os from 'node:os'
import path from 'node:path'
import type { HostPaths } from '../../../shared/agentChat.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { ompLaunchProvider } from '../../../shared/ompProvider.ts'
import { bindRole } from '../../../shared/roleBinding.ts'
import { applicationHome } from '../../appHome.ts'
import { currentGlobalRules, writeGlobalRules } from '../../rulesSync/globalRules.ts'
import type { AcpLaunchProfile } from '../acp/profile.ts'
import { autoOnlyRuleFile, projectRulesText, readRuleFile, ruleFileCheck, shadowedRuleFiles } from '../acp/projectRules.ts'
import { readContractReport } from './contract.ts'
import { openOmpProcess, writeManagedConfig, type OmpLaunchInput } from './launch.ts'
import { readMcpServers, type AcpMcpTransport } from '../acp/mcpServers.ts'
import { OMP_PINNED_VERSION, ompAgentDir } from './paths.ts'
import { readOmpSetup } from './store.ts'
import { addToolRejects, readToolRejects } from './toolRejects.ts'
import type { AcpMcpServer, AcpProcess } from '../acp/transport.ts'
import { checkOmpVersion } from './versionGate.ts'

/** 搬过来之前 `makeAcpLive` 直接调的那几样（形状照真函数取最小的那部分，测试可以给桩；真依赖见文件末的 `ompAcpLaunch`） */
export interface OmpAcpLaunchDeps {
  checkOmpVersion(userData: string): { verdict: string; found: string | null }
  readContractReport(userData: string): { version: string | null } | null
  readToolRejects(userData: string, version: string): string[]
  addToolRejects(userData: string, version: string, names: readonly string[]): void
  writeManagedConfig(host: HostPaths, options: { guidanceEnabled: boolean; cloudPreferred: boolean }): void
  readOmpSetup(userData: string): { provider?: { id?: string } }
  openOmpProcess(input: OmpLaunchInput): { ok: true; proc: AcpProcess } | { ok: false; message: string; setup: boolean }
  ompLaunchProvider(selector: string | undefined, fallback: string | undefined): string | undefined
  readMcpServers(configPath: string | null, denyServers?: readonly string[], denyPatterns?: readonly string[], transports?: readonly AcpMcpTransport[]): { servers: AcpMcpServer[]; dropped: string[] }
  OMP_PINNED_VERSION: string
  /** 用户的总纲领写进它受管目录的 AGENTS.md（引擎自己会读那份；2026-12-22）。没给 = 不带 */
  writeGlobalRules?(host: HostPaths): void
  /** 引擎漏读的项目规矩：同级 AGENTS.md 只有自动内容时，它不会再读 CLAUDE.md（`acp/projectRules.ts` 的 `shadowedRuleFiles`） */
  missedProjectRules?(cwd: string): string | undefined
}

export function createOmpAcpLaunch(deps: OmpAcpLaunchDeps): AcpLaunchProfile {
  /** 这个版本已经吃过的亏（见 `omp/toolRejects.ts`）。**只在报告版本等于钉死版本时用**：
   *  换了二进制，上一个版本的拒绝集不该继续生效（新版本可能又把那个工具加回来了）。 */
  const persistedToolRejects = (host: HostPaths): readonly string[] => {
    const report = deps.readContractReport(host.userData)
    return report && report.version === deps.OMP_PINNED_VERSION ? deps.readToolRejects(host.userData, report.version) : []
  }
  // 整份冻住（顶层、resources、cost、toolRejects）：`ompAcpLaunch` 是全进程一份，谁在运行时改了它的字段就改了之后每个 omp 会话（P2a N8）
  return Object.freeze({
    // 对外的名字与内置身份都是 omp（P2a 任务 2 拆开：通用 ACP agent 只有 id、没有 builtin）
    id: 'omp',
    builtin: 'omp',
    // 冻住（含 cost）：`ompAcpLaunch` 是全进程一份，每个会话都把这同一个 cost 交给资源账本，谁改了它就改了所有会话的预留。
    // 名字是函数：按起会话那一刻的界面语言现取（中文 'TAVO harness 启动' / 'TAVO harness 对话'）
    resources: Object.freeze({ start: () => tm('chat.omp.resStart'), run: () => tm('chat.omp.resRun'), cost: Object.freeze({ cpu: 7, memoryBytes: 512 * 1024 ** 2 }) }),
    preflight(host) {
      // 版本闸：手里的二进制与钉死版本不符时不静默跑 —— 协议、CLI 形状、设置 schema 都可能
      // 跟着版本变，跑一个不认识的版本等于在猜。只在打包版拦：开发 / 验收实例换了二进制是常态。
      const gate = deps.checkOmpVersion(host.userData)
      if (gate.verdict === 'mismatch' && host.isPackaged) {
        return { ok: false, message: tm('errCore.omp.versionMismatch', { found: gate.found ?? '?', want: deps.OMP_PINNED_VERSION }), setup: false }
      }
      return { ok: true }
    },
    prepare(host, o) {
      // 受管配置**每次起进程之前重写一遍**：这是我们的目录、我们说了算
      // （与 agentRules 分发规则同一条纪律）。写不进去就不该起 —— 那等于分发一个
      // approvalMode 是 yolo、生图没被 deny 的 agent。
      //
      // **`models.yml` 恒为 `providers: {}`。** 上游明写 `apiKey` 会
      // 「wins over OAuth tokens from the broker」，我们写任何一条进去，
      // 都等于顶掉 omp 自己存好的凭证 —— 症状是登录成功却 401（2026-09-02）。
      deps.writeManagedConfig(host, { guidanceEnabled: o.guidanceEnabled, cloudPreferred: o.cloudPreferred })
      deps.writeGlobalRules?.(host)
    },
    prepareFailed: (reason) => tm('errCore.omp.prepareFailed', { reason }),
    launch(input) {
      const setup = deps.readOmpSetup(input.host.userData)
      return deps.openOmpProcess({
        onLaunchArgs: input.onLaunchArgs,
        cwd: input.cwd,
        host: input.host,
        cloudPreferred: input.cloudPreferred,
        // **一个 key 都不注入** —— 凭证是 omp 自己的事（`auth-broker` + `agent.db`）
        provider: deps.ompLaunchProvider(input.model, setup.provider?.id),
        // MCP 桥的凭证由会话层算好传进来 —— launch.ts 不认识 mcpBridge（见它的文件头）
        finalizeEnv: input.finalizeEnv,
        onStopped: input.onStopped,
        mcpEnv: input.mcpEnv,
        // 角色契约 + 协同板快照 + 能力说明……由会话层的 acpSystemPrompt 拼好；omp 走 `--append-system-prompt=`（`ompAcpArgs`）
        roleContract: [input.systemPrompt, deps.missedProjectRules?.(input.cwd)].filter(Boolean).join('\n\n') || input.systemPrompt,
        roleOmp: bindRole(input.roleBounds, 'omp').omp,
        approvalMode: input.approvalMode,
        // 带上引擎扩展：它自己起的那一段从 stderr 报上来，协议声明的 `selfRunSignal` 读（`omp/selfRunSignal.ts`）
        selfRunSignal: true,
        // 这个版本已经吃过亏的名字 + 自愈重试带下来的名字。**只减不加**：两者都是从
        // 「上游点名拒绝」来的，不是从「我们觉得可以」来的。
        toolRejects: [...new Set([...persistedToolRejects(input.host), ...input.removeTools])]
      })
    },
    mcpServers(configPath, roleBounds) {
      // 角色禁用的 server 在这里就摘掉、不交给 omp（omp 的 session/new 只收「要连哪些」）；只留 stdio 型，其余记进 dropped。
      // 不看对方报的 mcpCapabilities（第三个参数，P2a 任务 9）：omp 只收 stdio，照传 ['stdio']，结果与今天逐字相同
      const ob = bindRole(roleBounds, 'omp').omp
      return deps.readMcpServers(configPath, ob.dropServers, ob.dropServerPatterns, ['stdio'])
    },
    // ACP 只收 stdio 型，插件里的 http/sse 型带进去会让**整个 session/new 失败**（上游对认不出的 transport 直接 throw），
    // 而用户看到的是一条 JSON-RPC error，跟「模型配错了」长得一模一样 —— 所以丢掉，并说一声。
    droppedNotice: (names) => tm('chat.omp.mcpDropped', { names: names.join(tm('chat.acp.listSep')) }),
    // omp 不延迟加载 MCP 工具：笔纵 53 个工具每次请求约 1.15 万 token。先只列 bizone_attach，
    // 模型要生成时调用它再放出全量（见 bizoneOnDemand.ts）。
    bizoneOnDemand: true,
    toolRejects: Object.freeze({
      /** 上游点名拒绝的工具：落盘，让下一个会话不用再吃一次同样的失败。
       *  版本取自最近一次契约报告；没有报告就只本次会话生效。 */
      add(host: HostPaths, names: readonly string[]) {
        const report = deps.readContractReport(host.userData)
        if (report?.version) deps.addToolRejects(host.userData, report.version, names)
      }
    })
  } satisfies AcpLaunchProfile)
}

/** 真依赖的那一份（`acp/profiles.ts` 的 `acpProfilesFor` 给 omp adapter 的就是它） */
export const ompAcpLaunch = createOmpAcpLaunch({
  checkOmpVersion,
  readContractReport,
  readToolRejects,
  addToolRejects,
  writeManagedConfig,
  readOmpSetup,
  openOmpProcess,
  ompLaunchProvider,
  readMcpServers,
  OMP_PINNED_VERSION,
  writeGlobalRules: (host) => { writeGlobalRules(path.join(ompAgentDir(host.userData), 'AGENTS.md'), currentGlobalRules()) },
  // 走命令行参数，Windows 整条命令行最多 3 万多字：只带 12KB，超了写明去读原文件
  missedProjectRules: (cwd) => projectRulesText(shadowedRuleFiles(cwd, os.homedir(), ruleFileCheck([os.homedir(), applicationHome()], process.platform), autoOnlyRuleFile), readRuleFile, 12 * 1024)
})
