// 把 adapter 注册表与「这台机器上探测到的可用性」合成渲染层能用的 CliInfo 列表。
// 纯函数——探测本身（adapter.detect()）是 IO，由调用方（session.ts 的 IPC handler）
// 先跑完，再把结果按 { [id]: boolean } 的形状喂进来，这里只管合成，可测的就是这一层。
// 文件末尾的 createCliListCache 是 listClis 那层 60 秒缓存，探测函数同样由调用方给。

import type { AcpCliInfo, CliAdapter, CliInfo } from '../../shared/agentChat.ts'
import { acpCliInfoOf } from './adapters/acp.ts'

/** availability 按 adapter.id 查；判据精确是 `=== true`——缺失的 key、显式的 false、
 *  乃至任何非布尔的真值都算不可用（宁可少显示一个选项，也不要让用户选一个装不上的 CLI
 *  然后报错）。capabilities 原样透传，不挑字段重新拼装——UI 靠它整体决定渲染哪些控件。
 *
 *  approvalHook 同样原样透传（2026-08-17 全分支最终评审 I2/I3）：它跟 capabilities 是
 *  两件事——capabilities.approval 非空只说明"这个 CLI 有细粒度审批能力"，approvalHook
 *  才说明"实现方式是不是装 Claude 那份 PreToolUse hook 文件"。渲染层的询问卡片、
 *  工具栏 chip、卸载按钮三处都要判后者；在这个字段被带过来之前它们只能拿前者当替身，
 *  今天两个 adapter 恰好重合，第三个 CLI 一来就分叉（详见 shared/agentChat.ts 的注释）。
 *  用 `?? undefined` 而不是直接取值，是为了让"没声明"这一支在结构化克隆过 IPC 时
 *  稳定地是 undefined，而不是随 adapter 写法在 undefined / 缺字段之间摇摆。 */
/** 有 adapter 之外、但**值得让用户看见**的 CLI。
 *
 *  为什么要有这个清单：用户第一次打开软件时，会话面板该告诉他「这个软件支持哪些 CLI」，
 *  而不是只列出恰好已经装了的。这一类更特殊 —— 装了也不能用于会话（headless 只打印
 *  最终消息，写不出 adapter），但在终端里能用上全部 MCP 能力。把它藏起来，用户
 *  永远不知道有这条路；不加标注地列出来，用户会装完发现选不了。所以要**显示 + 标注**。 */
export interface TerminalOnlyCli {
  id: string
  displayName: string
  /** 一句话说明它能用在哪 —— 直接显示给用户看 */
  scopeNote: string
  installCmd: string
}

export function buildCliList(
  adapters: CliAdapter[],
  availability: Record<string, boolean>,
  /** 没装时预填进终端的安装命令，按 id 查。没有就不给「一键安装」 */
  installCmds: Record<string, string> = {},
  /** 仅终端可用的那些（排在有 adapter 的后面） */
  terminalOnly: TerminalOnlyCli[] = [],
  /** 通用 ACP agent 上次要不要登录 / 配置（P2b 任务 4：会话层传 `acp/acpState.ts` 记下的，没有记录回 'unknown'）。只给 ACP 那几项问，内置三家不问 */
  acpAuthOf: (id: string) => AcpCliInfo['authState'] = () => 'unknown'
): CliInfo[] {
  const main: CliInfo[] = adapters.map((a) => {
    const available = availability[a.id] === true
    // 通用 ACP agent（ACP 通用化 P2b 任务 3a）：`auth` 照上面透传就是 'acp'，另带一份 `acp`（不带 release、不带查用量的命令行）。
    // 内置三家连 `acp` 这个键都不出 —— 开关关 = 今天，`cliList.test.ts` 用 deepStrictEqual 逐项比着
    const info = acpCliInfoOf(a, available)
    const acp = info ? { ...info, authState: acpAuthOf(a.id) } : undefined
    return {
      id: a.id,
      displayName: a.displayName,
      available,
      chatSupported: true,
      // 已装的不给安装命令 —— 免得界面上出现「已经装了还劝你装」
      installCmd: available ? undefined : installCmds[a.id],
      capabilities: a.capabilities,
      approvalHook: a.approvalHook ?? undefined,
      // 两个能力位跟着 approvalHook 一起过 IPC —— 渲染层的「走哪条配置链路」
      // 与「默认别选它」都只认这两个字段。**不带出去 = 渲染层只剩按 id 猜这一条路。**
      // **`auth` 补默认值而不是留 undefined**：留空的话下游写得出
      // `=== 'cli-login'` 那种判据，而它对两个旧 adapter 恒假、会把它们的登录预检
      // 整个跳过（`blockedByAuth` 恒为 false，没登录的节点不再拦发送）。
      // 缺省即老行为 —— 让那种写法根本写不出来，比靠人记得写对可靠。
      auth: a.auth ?? 'cli-login',
      bundled: a.bundled ?? undefined,
      transport: a.transport ?? undefined,
      ...(acp ? { acp } : {})
    }
  })
  const extra: CliInfo[] = terminalOnly.map((t) => {
    const available = availability[t.id] === true
    return {
      id: t.id,
      displayName: t.displayName,
      available,
      chatSupported: false,
      scopeNote: t.scopeNote,
      installCmd: available ? undefined : t.installCmd,
      // 不能用于会话 → 能力一律为空，UI 不会为它渲染任何模型/强度/审批控件。
      // **照 CliCapabilities 的真实字段填**，别凭印象编（contextUsage 是必填的）
      capabilities: { models: [], effortLevels: [], compact: false, contextUsage: false, approval: [], sandboxLevels: [] },
      approvalHook: undefined,
      // 仅终端可用的那些走的仍是「CLI 自己的登录态」那条路
      auth: 'cli-login' as const
    }
  })
  return [...main, ...extra]
}

/** 探测结果留多久 */
const CLI_LIST_TTL_MS = 60_000

/** `agentChat:listClis` 背后那层缓存（原在 session.ts 的 handler 里，行为不变，P2c-2 任务 1 搬来好测 + 加 `fresh`）：
 *  · 60 秒内给缓存；在跑的探测大家合并成一次（开机时几个节点一起来问，只起一轮 which）；探测失败不留缓存；
 *  · `fresh`（用户点「重新检测」）：不看缓存、当场重新探测 —— 在跑的照样合并；结果照样进缓存；
 *  · `invalidate`（装好 / 卸掉之后）：连**正在跑的那次**一起作废 —— 它可能是装好之前探的，并进去或进了缓存，装好之后还要显示 60 秒「没装」。
 *    已经在等它的照旧拿到它的结果；之后来问的另起一次。
 *  探测函数每次由 handler 直接交进来、不在建的时候存下：`firstRunAdmissionCoverage.test.ts` 按 handler 的源码追「会不会起子进程」，存下就追不到了。 */
export function createCliListCache(now: () => number = Date.now): { read(probe: () => Promise<CliInfo[]>, fresh?: boolean): Promise<CliInfo[]>; invalidate(): void } {
  let cache: { at: number; data: CliInfo[] } | null = null
  /** 这一代在跑的那次；上一代的作废时就不在这儿了 */
  let inflight: Promise<CliInfo[]> | null = null
  /** 作废一次加一代：上一代的落定时不许动 cache / inflight，那已经是新一代的 */
  let generation = 0
  return {
    async read(probe, fresh = false) {
      if (!fresh && cache && now() - cache.at < CLI_LIST_TTL_MS) return cache.data
      if (inflight) return inflight
      const mine = generation
      inflight = probe()
        .then((data) => {
          if (mine === generation) cache = { at: now(), data }
          return data
        })
        .finally(() => {
          if (mine === generation) inflight = null
        })
      return inflight
    },
    invalidate() {
      generation++
      cache = null
      inflight = null
    }
  }
}
