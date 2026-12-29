// Codex 的 adapter：只做能力声明 + 启动参数拼装，事件翻译在 codexEvents.ts。
//
// **Ruling 5 已裁定**：子项目 A 内走 `codex exec --json`，不是 `codex app-server`。
// app-server 原生带审批，但标着 experimental，摸清握手与消息格式需要另一个 spike，
// 不该阻塞内核落地。exec 模式做不了逐次审批——`capabilities.approval` 因此是**空数组**，
// 这不是漏填，是明确告诉 UI「这个 CLI 只有沙箱级权限，没有逐次审批卡片」。
// UI 据此自动退回显示 `sandboxLevels`，不需要为 Codex 写任何分支——
// 这正是能力声明机制存在的意义。
//
// 参数依据：docs/cli-headless-接口实测.md 「二、Codex」，2026-08-14 实测。
// - 不给 --sandbox 时 Codex 默认 read-only，写文件会被静默拒绝——所以 buildArgs
//   永远带上 --sandbox，缺省用 workspace-write。
// - 实测不给 `< /dev/null` 会卡在 `Reading additional input from stdin...`——这条事实现在
//   由 buildArgs 返回值里的 stdin 字段表达（见 shared/agentChat.ts 上 CliAdapter 的注释），
//   下面直接返回 'ignore'，不再靠下游记住这个怪癖。
//
// app-server 接上时：加一个新 adapter 分支（或给这个文件加 experimental 开关），
// 把 approval 改回非空——UI 一行都不用改。
//
// **现状补记（2026-10-07 核对，上面是 2026-08 的裁定原文，别当现状读）**：AI 对话把 `taskLifecycle: true`
// 传给 codexCapabilityLaunch，启动器（mcp/eas-codex-launcher.mjs）在这条路径上把 exec 参数里的
// flags 转给 `codex app-server`（codex-task-bridge.mjs 的 parseTaskArgs），`-c instructions=` 随之沿用；
// 审批策略仍是 never。另外 `-c instructions=` 会**替换** Codex 自带的基础提示，不是追加
//（真机统计：eas-term 会话的基础提示 679–844 字，Codex Desktop 恒 21420 字）。
// 总纲领方案对此另有 A/B 待测，见 docs/superpowers/plans/2026-10-07-charter-shadow.md。

import type { CliAdapter, StartOpts } from '../../../shared/agentChat.ts'
import { replyLanguagePrompt } from '../../../shared/agentChat.ts'
import { bindRole, codexAddServerArgs, codexDisableServerArg, codexDisabledToolsArg, codexSkillsConfigArg } from '../../../shared/roleBinding.ts'
import { detectByWhich } from './detect.ts'
import { listCodexModels } from '../codexModels.ts'
import { createCodexTranslator } from '../codexEvents.ts'

const DEFAULT_SANDBOX = 'workspace-write'

export const codexAdapter: CliAdapter = {
  id: 'codex',
  displayName: 'Codex',

  capabilities: {
    cloudExecution: 'gateway-v1',
    models: [], // 由 -m 传任意模型名，不预设列表——不是没填，是设计如此
    // 未探到每模型档位时保留旧默认；动态 model/list 的 effortLevels 优先。
    effortLevels: [
      { id: 'low', label: '低' },
      { id: 'medium', label: '中' },
      { id: 'high', label: '高' }
    ],
    compact: false, // Codex 无对等的 slash command
    contextUsage: true,
    // 空数组：exec 模式做不了逐次审批（见文件头）
    approval: [],
    sandboxLevels: [
      { id: 'read-only', label: '只读' },
      { id: 'workspace-write', label: '可改工作区' },
      { id: 'danger-full-access', label: '完全放开' }
    ]
  },

  // 没有 approvalHook 字段：exec 模式做不了逐次审批，不装任何 hook（见文件头）。
  // app-server 落地时它会声明 capabilities.approval:['exec']，但那不该被自动当成
  // "要装 Claude 的 hook 文件"——app-server 原生带审批协议，大概率完全不需要装
  // 任何 hook 文件；即便真的需要，那也会是一种全新的 approvalHook 取值，不是复用
  // 'claude-pretooluse'（2026-08-14 全分支评审 I6 第 2 点：capabilities.approval
  // 与 approvalHook 是两件不同的事，混成一个布尔正是 C1 那个 Critical 的根）。

  detect: detectByWhich('codex'),

  /** 模型清单问 `codex app-server` 的 `model/list` 要（codexModels.ts 有原因）。
   *  探测失败返回 undefined；会话层保留缓存与可重试的目录状态。 */
  probeModels: (_host, options) => listCodexModels({ force: options?.force, accountEnv: options?.accountEnv }),

  createTranslator: createCodexTranslator,

  buildArgs(opts: StartOpts): { bin: string; args: string[]; stdin: 'pipe' | 'ignore' } {
    // cwd / codexSandbox 只给 caps.paths（只读知识库）用：会话目录落在只读库里时 bindRole 会把沙箱收成 read-only（见 roleBinding.ts）。
    // 没有 caps.paths 时这两个字段不影响任何输出（roleBinding.test 钉着「零只读库 = 逐字相同」）。
    // Cloud mode replaces native shell execution, not the original role's policy.
    // The gateway authorizes against the unmodified role; local Read/Edit stay native.
    const effectiveBounds = opts.cloudPreferred
      ? { ...opts.roleBounds, caps: { ...opts.roleBounds?.caps, shell: false as const } }
      : opts.roleBounds
    const b = bindRole(effectiveBounds, 'codex', { knownMcpServers: opts.knownMcpServers, codexHome: opts.codexHome, cwd: opts.cwd, codexSandbox: opts.sandbox })
    // resumeId 存在时子命令是 `exec resume <id>`，否则是普通 `exec`
    const args: string[] = ['exec']
    // 角色 write:false 优先；其余使用启动页显式选择或工作区默认。
    // --sandbox 属于 exec，必须放在 resume 子命令之前（0.147.0 实测）。
    args.push('--sandbox', b.codex.sandbox ?? opts.sandbox ?? DEFAULT_SANDBOX)
    if (opts.resumeId) args.push('resume', opts.resumeId)
    args.push('--json')
    // **必须带 --skip-git-repo-check**（2026-09-05 正式版事故：「codex 侧完全是坏的」）。
    // Codex 拒绝在非 git 目录里跑：`Not inside a trusted directory and --skip-git-repo-check
    // was not specified`，退出码 1、什么都不回 —— 用户的资料夹（自媒体/工作流程…）没有一个是
    // git 仓库，于是每条消息都是「CLI 进程退出（code 1）」。这个检查是 Codex 防「在错误目录里
    // 写文件」的护栏，而这里的 cwd 是用户在画布上明确选的项目，且已经套了 --sandbox。
    args.push('--skip-git-repo-check')
    if (opts.model) args.push('-m', opts.model)
    if (opts.effort) args.push('-c', `model_reasoning_effort=${opts.effort}`)
    // 角色契约 + 协同板快照。Codex 没有 --append-system-prompt，能用的是 -c instructions=
    //（2026-09-05 实测 instructions / developer_instructions / model_instructions_file 三个都生效，
    // 最后那个是整份替换不能用；维持 instructions）。**必须压成单行**：`-c` 的取值里带换行
    // 会把解析弄乱。这一段与终端那条路（已删除的 CanvasAgentBar 的 buildCodexCmd）是同一个结论，
    // 那边多做一步去双引号是因为它还要再过一次 shell；这里是 execFile 的 argv，
    // 不经 shell，引号原样传反而更准。
    // ⚠️ -c 不校验键名（实测 bogus 键照常起会话）—— 键名写错静默无效，测试逐字断言。
    //
    // 板文（Task 3 的 StartOpts.boardText，起会话那一刻的快照）与契约拼进同一段——
    // Codex 只有这一个系统提示式的入口，没有第二条 flag 可用。**只有板没契约也要拼**：
    // 没角色不代表用户不想让模型看到协同板。两段先各自 trim 再拼，整段再压成单行，
    // 顺序与 filter(Boolean) 保证「只有一段」时不会留多余空格。
    //
    // 角色文档指针段（P3 的 StartOpts.roleDocs）是第三段：把「## 你的角色文档\n- …」的标题
    // 压成「你的角色文档：- …」（去掉 markdown 标题记号、首个换行变冒号），随后跟着整段
    // 一起压单行 —— 与板文同一个理由，Codex 的 instructions 只有一行。
    const contract = [
      // 英文界面：让 AI 用英文回答（中文界面是空串，被 filter 去掉）
      replyLanguagePrompt(),
      opts.roleContract?.trim(),
      opts.boardText?.trim() ? `协同板（起会话时的快照）：${opts.boardText.trim()}` : '',
      opts.roleDocs?.trim() ? opts.roleDocs.trim().replace(/^## /, '').replace(/\n/, '：') : '',
      opts.capabilityGuidance?.trim(),
      opts.cloudGuidance?.trim()
    ]
      .filter(Boolean)
      .join(' ')
      .replace(/\s*\n\s*/g, ' ')
    if (contract) args.push('-c', `instructions=${contract}`)
    // 内置工具走 --disable <feature>，MCP 走 mcp_servers.<名>.enabled=false；
    // --disable shell_tool 实测真能摘掉 shell；MCP server 名字必须真实存在
    //（bindRole 已按 knownMcpServers 过滤，不存在的名字 Codex 会拒绝启动）。
    for (const f of b.codex.disable) args.push('--disable', f)
    for (const n of b.codex.disableServers) args.push('-c', codexDisableServerArg(n))
    // 阶段三第二项（2026-09-06 探针实测）：denyTools 里写得出确切工具名的条目
    //（`<server>__<tool>`，bindRole 已经分好类）落成 `mcp_servers.<名>.disabled_tools=[…]`，
    // 按工具名精确摘掉，不必再牺牲整个 server；通配条目仍走上面 disableServers 那条老路。
    // **按 server 名排序遍历**（2026-09-06 最终评审 Minor 6）：`bindRole` 生成报告那行
    // 已经 `.sort()` 过，这里若跟着 JS 对象键的插入顺序走，`-c` 的实际顺序会跟报告里
    // 念的顺序对不上——参数不会因此失效，但排查时两边一比就自相矛盾。
    for (const server of Object.keys(b.codex.disabledTools).sort()) {
      const arg = codexDisabledToolsArg(server, b.codex.disabledTools[server])
      if (arg) args.push('-c', arg)
    }
    // 摘系统 skill（如 imagegen）：只有 bindRole 判定 hard（拿到了 codexHome）才会有内容。
    // 守卫看 codexSkillsConfigArg 的返回值而不是 skillsOff.length——它内部对空数组
    // 返回空串（避免拼出「清空用户全部 skills.config」的合法参数），这里跟着它的约定走。
    // skill「自动发现」开关关掉的 skill 并进**同一个** `skills.config`：两个 `-c skills.config`
    // 后者会整个覆盖前者（它是一个数组值），角色摘掉的 imagegen 就会悄悄回来。
    const skillsArg = codexSkillsConfigArg([...new Set([...b.codex.skillsOff, ...(opts.hiddenSkillPaths ?? [])])])
    if (skillsArg) args.push('-c', skillsArg)
    // 持续执行 P0：无人值守类会话关掉原生 goal。**必须用 -c features.goals=false，不能用 --disable goals**：
    // -c 不校验键名（没有 goals 特性的老版本照常起），--disable 对未知特性名直接拒绝启动（exit 1，2026-11-05 实测）；
    // 在 app-server 上同样生效（goal/set 回 "goals feature is disabled"）。
    if (opts.codexGoalsOff) args.push('-c', 'features.goals=false')
    // 基础能力与所选业务插件显式装配；不写 enabled，保留用户和角色的限制。
    // env_vars 让 Codex 将受管环境传到 MCP 子进程；只有父进程有变量还不够。
    const managedServers = opts.sessionMcp ?? (opts.pluginMcp ? [opts.pluginMcp] : [])
    for (const server of managedServers) {
      for (const c of codexAddServerArgs(server)) args.push('-c', c)
      // Native timeout > shim 900s > host budget 600s > bounded Runner 180s.
      // Only the owned workbench is extended, never arbitrary user MCP servers.
      // waitsForUser：Bot 派真成员要等用户点确认卡（最多 9 分钟），同一个上限够用。
      // cloudGuidance 有值 = 这一轮开着云轮（含只 @ 了机器、本机 shell 照常的那种），execution_run 同样要等得起
      // desktopTools：操作电脑的要紧动作等用户点头，每步最多两分钟
      if ((opts.cloudPreferred || opts.cloudGuidance || opts.waitsForUser || opts.desktopTools) && server.name === 'eas-term' && server.env?.EAS_CAPABILITY_MODULE === 'workbench')
        // Native -c paths split on dots without decoding quoted segments.
        // The fixed owned name is a legal bare segment; quoting creates a fake server.
        args.push('-c', 'mcp_servers.eas-term.tool_timeout_sec=960')
      // 托管任务一律 approvalPolicy:'never'，标了会改东西的工具会被它自己拒掉（0.179.0 实测：requires approval, but approval policy is never）。
      // 只点名这两个：没授权一步都做不了，要紧的动作另要用户在小条上点头。工具的标注照实写，不为它改假
      if (opts.desktopTools && server.name === 'eas-term' && server.env?.EAS_CAPABILITY_MODULE === 'workbench')
        for (const tool of ['desktop_act', 'desktop_open']) args.push('-c', `mcp_servers.eas-term.tools.${tool}.approval_mode="approve"`)
    }
    // 历史遗留的「直连笔纵」条目（用户 ~/.codex/config.toml 里的 bizone-canvas 直接跑画板自带 mcpServer.js）不经过付费闸门。
    // 这次会话没装配受管的 bizone-canvas（笔纵偏好关闭 / 专线 focus 过滤了它）时，Codex 会回落到这条直连——显式把它关掉。
    // 只在 config.toml 里确有这条（knownMcpServers 里有）时才写：给不存在的 server 写 enabled=false，Codex 会拒绝启动（见上面 disableServers 的注释）。
    // 受管的 bizone-canvas 在场时不动：受管条目经上面的 `-c` 覆盖直连条目，走笔纵 guard，付费有闸。
    if (!managedServers.some((s) => s.name === 'bizone-canvas') && opts.knownMcpServers?.includes('bizone-canvas') && !b.codex.disableServers.includes('bizone-canvas')) {
      args.push('-c', codexDisableServerArg('bizone-canvas'))
    }
    // exec 模式的 prompt 是位置参数，不经 stdin 收——不关掉 stdin 会卡在
    // "Reading additional input from stdin..."（实测），必须是 'ignore'。
    return { bin: 'codex', args, stdin: 'ignore' }
  }
}
