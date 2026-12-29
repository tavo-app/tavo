// Claude Code 的 adapter：只做两件事——声明这个 CLI 会什么（capabilities），
// 拼装启动它的命令行（buildArgs）。事件翻译在 claudeEvents.ts，审批登记在
// approvalRegistry.ts，两边都不在这里重复。
//
// 参数依据：docs/cli-headless-接口实测.md 「一、Claude Code」，2026-08-14 实测，
// 版本 Claude Code 2.1.232。三条已验证过的硬约束（简报字面复述，别按旧印象改回去）：
// 1. --verbose 必须带——不带 stream-json 不完整。
// 2. 绝不能带 --bare——会跳过认证，返回 `Not logged in`。
// 3. 绝不能传 --permission-mode manual——那是直接拒绝，不是等待审批，会让审批卡片
//    永远等不到人。这里的做法是干脆不传 --permission-mode：审批走 PreToolUse hook
//    （项目级 .claude/settings.json 里配置的独立一条路），不依赖这个参数。
//
// -p 只是触发非交互「print 模式」的裸标志，不带参数——真正的用户输入通过
// --input-format stream-json 打开的 stdin 逐行写入（多轮会话靠同一个进程持续吃这些行），
// 不经过 buildArgs：StartOpts 里没有 prompt 字段，写 stdin 是上层（会话胶水层）的职责。

import { ASK_FIRST_PROMPT, OUTPUT_STYLE_PROMPT, replyLanguagePrompt } from '../../../shared/agentChat.ts'
import { BUILTIN_SLASH } from '../../../shared/slashCommands.ts'
import type { CliAdapter, StartOpts } from '../../../shared/agentChat.ts'
import { bindRole, CLAUDE_SHELL_TOOLS } from '../../../shared/roleBinding.ts'
import { detectByWhich } from './detect.ts'
import { createClaudeTranslator } from '../claudeEvents.ts'
import { readClaudeModels } from '../claudeModelCatalog.ts'

export const claudeAdapter: CliAdapter = {
  id: 'claude',
  displayName: 'Claude Code',
  usageReceipts: 'claude-result',

  capabilities: {
    // Preserve the previously verified stream-json commands. Common controls are handled by UI.
    // 2026-11-05 摘掉 'goal'：Claude 的 /goal 是会话级 Stop hook（模型判定条件、不满足就推着继续），与我们的摆卡暂停 hook 可能冲突，
    // 且没有预算、不可暂停。持续执行 P1 起由宿主统一接管（设计稿 docs/plans/2026-11-05-goal-continuation-design.md）。
    nativeSlash: BUILTIN_SLASH.filter(c => ['context', 'cost', 'usage', 'mcp', 'clear', 'recap', 'rename', 'autocompact', 'config', 'reload-skills', 'list-agents'].includes(c.name))
      .map(c => ({ name: c.name, description: c.desc })),
    // **兜底清单**（modelCatalog.ts 的第三级）。Claude Code 到 2.1.327 仍然没有任何列模型的
    // 接口 —— 无 `models` 子命令、`doctor` 不报、非法模型名的报错只说「不认识这个模型」不给清单、
    // 二进制里 `strings` 出来的 id 混着历史模型和噪音（2026-09-06 首次逐个试过，2026-11-18 复验一致）。
    // 所以这里写死的是**别名**（不是具体版本号），别名比模型 id 稳定得多：
    // `--model` 的说明里明写「Provide an alias for the latest model (e.g. 'fable', 'opus')」。
    // **2026-11-18 起主路径改读它自己的本机缓存**（见下面的 probeModels）：那里有完整版本名，
    // 下拉能显示「Opus 5.5」而不是光一个「Opus」。这份只在缓存读不到时用。
    models: [
      { id: 'fable', label: 'Fable' },
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
      { id: 'haiku', label: 'Haiku' }
    ],
    // 实测 `claude --help`：low, medium, high, xhigh, max
    effortLevels: [
      { id: 'low', label: '低' },
      { id: 'medium', label: '中' },
      { id: 'high', label: '高' },
      { id: 'xhigh', label: '很高' },
      { id: 'max', label: '最高' }
    ],
    compact: 'slash',
    contextUsage: true,
    approval: ['exec', 'patch', 'tool'],
    // 第二个受理云执行的 adapter（03b「云执行」护栏）：MCP 工具调用本来就在同一轮内
    // 回结果（Claude 自己的标准行为），且 --disallowedTools 能真正关掉原生 Bash——两条都满足。
    cloudExecution: 'gateway-v1'
  },

  // 逐次审批走 Claude Code 的 PreToolUse hook 机制——这是"用哪种审批机制"的声明，与
  // 上面 capabilities.approval("能不能弹审批卡片")是两件事（2026-08-14 全分支评审
  // I6 第 2 点，详见 shared/agentChat.ts 的 CliAdapter.approvalHook 注释）。
  approvalHook: 'claude-pretooluse',
  // 会话内改模型/effort 走 /model、/effort 命令（实测 headless 下同样生效），
  // 不必重启进程 —— 重启要冷启动数秒，还得靠 resume 把上下文接回来。
  paramChange: 'slash',

  detect: detectByWhich('claude'),

  /** 模型清单读 Claude Code 自己落在本机的缓存（claudeModelCatalog.ts 写了为什么是这条路）：
   *  纯读文件，不发请求、不碰凭证、不花钱。读不到就 undefined，由 modelCatalog 降级到上次成功的或上面的别名兜底。 */
  probeModels: (_host, options) => Promise.resolve(readClaudeModels(options?.accountEnv)),

  createTranslator: createClaudeTranslator,

  buildArgs(opts: StartOpts): { bin: string; args: string[]; stdin: 'pipe' | 'ignore' } {
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--strict-mcp-config',
      '--include-hook-events',
      // 流式输出（2026-08-17 加回来）。它让 stdout 多出一路 stream_event 增量分块，
      // 每个 token 一行 JSON。**加它之前先把消费者写好了** —— claudeEvents.ts 的
      // translateStreamEvent 产出 text.delta，reduce.ts 攒成正在流的那个轮次。
      // 顺序反过来就是 2026-08-14 评审 I5 说的那个状态：flag 开着、事件全被 default
      // 分支静默丢弃，纯成本零收益。
      //
      // 用户视角的理由：不带它的话，从发出消息到第一段文字出现之间是完全静默的，
      // 长任务里人不知道软件到底在不在干活。
      '--include-partial-messages',
      // 输出格式约定（不用 emoji、标题最多三级、不用分隔线）。
      // **走系统提示而不是在用户消息后面加后缀**：不污染用户说的话、整段会话一直有效、
      // 只在 spawn 时传一次（还能吃到 prompt 缓存）。规范文本本身是共享的，
      // 见 shared/agentChat.ts 的 OUTPUT_STYLE_PROMPT。
      '--append-system-prompt',
      // 开了审批保护时，把「先问再做」一并附上（伪无头：不装 hook、不阻塞，
      // 让模型自己先说打算。取舍见 ASK_FIRST_PROMPT 的说明）。
      // 拼成一条而不是传两次 --append-system-prompt：那个 flag 传两次的行为
      // 没实测过，拼字符串是确定的。
      // 三段拼成一条，**绝不传两次这个 flag**（传两次的行为没实测过，
      // 拼字符串是确定的 —— 这是加「先问再做」时定下的规矩，角色契约照办）。
      // 顺序：输出规范 → 先问再做 → 角色契约 → 协同板快照。角色放在契约后面、
      // 协同板放最后是有意的：一层比一层具体（通用规范 → 「你现在是开发工程师」→
      // 「起会话这一刻画布上正发生什么」），越具体的信息压在越上层更符合直觉。
      [
        OUTPUT_STYLE_PROMPT,
        // 英文界面：让 AI 用英文回答（中文界面是空串，被下面的 filter 去掉）
        replyLanguagePrompt(),
        opts.askFirst ? ASK_FIRST_PROMPT : '',
        // 全空白的契约当没有 —— 拼进去只会在系统提示里留一段空行
        opts.roleContract?.trim() ?? '',
        // 板文是起会话那一刻的快照（Task 3 的 StartOpts.boardText，session.ts 截断好
        // 传进来）——别人这会儿可能已经动了同一处，`board_read` 工具能拿到实时的那份。
        // 全空白同样当没有，理由与上面契约那行一致。
        opts.boardText?.trim() ? `## 协同板（起会话时的快照）\n${opts.boardText.trim()}` : '',
        // 角色文档指针段（P3 的 StartOpts.roleDocs，session.ts 算好传进来：章程 + 台账路径，
        // 只有指针不含全文）。放在最末：比板文还具体 —— 「你这个角色在这个项目、这条分支
        // 的文件在哪」。全空白同样当没有。
        opts.roleDocs?.trim() ?? '',
        opts.capabilityGuidance?.trim() ?? ''
      ]
        .filter(Boolean)
        .join('\n\n')
    ]
    // 只含自家两个 server 的那份配置（生成与 opt-out 判定在 main/mcpBridge.ts）。
    // 拿不到就退回原状：有 --strict-mcp-config 而无 --mcp-config = 零 MCP 工具。
    if (opts.mcpConfigPath) args.push('--mcp-config', opts.mcpConfigPath)
    if (opts.model) args.push('--model', opts.model)
    if (opts.effort) args.push('--effort', opts.effort)
    if (opts.resumeId) args.push('--resume', opts.resumeId)
    // 阶段三第三项：caps.write=false 的第二道闸。这份 `--settings` 文件（session.ts 的
    // `ensureWriteGuardSettings` 生成）里附了一条 PreToolUse hook，拦 Bash 里的写命令——
    // 补 `--disallowedTools` 挡不住 Bash 的那个洞。**必须排在 `--disallowedTools` 之前**：
    // 后者是变长参数，夹在它跟前面参数中间没关系，但绝不能反过来让变长参数吞掉
    // `--settings` 后面这个路径参数（同下面那条"变长参数必须排在最后"的理由）。
    // 未给（undefined）= 这道闸不适用，不凭空长出这个 flag（同 mcpConfigPath 的做法）。
    // skill「自动发现」开关（skillOverrides）与征询卡暂停钩子也走 `--settings`。现状（2026-10-17）：Claude 会话
    // 除会话级文件写盘失败外**都带 claudeSettings**（session.ts 的 ensureClaudeSessionSettings 把写闸 ∪ skill 开关 ∪ 钩子
    // 合成一份）—— **只拼一次 `--settings`**：传两次是后者整份替换前者，写闸会被静默丢掉（2026-09-30 实测）。
    // claudeSettings 缺省（写盘失败）时退回只附写闸那份。
    const settingsPath = opts.claudeSettings ?? opts.writeGuardSettings
    if (settingsPath) args.push('--settings', settingsPath)
    // 审批工具（首启 B 期任务 5，permissionPrompt.ts）：本来会直接拒绝的工具调用改成调 mcp__eas-term__permission_prompt，在电脑上问用户。
    // 定长参数，排在 --add-dir / --disallowedTools 这两个变长参数之前（不夹在两者中间）。未给 = 不凭空长出这个 flag（旧 CLI 不认识会起不来）。
    // **不配 --permission-mode / --permission-prompts**：模式照用户自己在 Claude 里设的，--permission-prompts 默认就是 host
    if (opts.permissionPromptTool) args.push('--permission-prompt-tool', opts.permissionPromptTool)
    // 对话附件的暂存目录。--add-dir 与 --disallowedTools 都是变长参数：它必须排在 --disallowedTools **之前**，
    // 否则会被后者吞成工具名；其余定长参数都在它前面。session.ts 在 spawn 点现算后注入，未给 = 不凭空长出这个 flag
    if (opts.addDirs?.length) args.push('--add-dir', ...opts.addDirs)
    // ── 角色的能力边界。**必须排在所有参数最后** ───────────────────────────
    //
    // `--disallowedTools` 是**变长参数**（`<tools...>`）：
    // 夹在中间会把后面的选项一起吞掉 —— `--mcp-config` 那次已经栽过一回
    // （原 CanvasAgentBar.buildClaudeCmd 里同一条结论，文件已删，见03a「已删除的终端命令条」）。有测试钉着这个顺序。
    //
    // **恢复会话时也要拼**：它和角色契约不同 —— 契约走系统提示，而 `--resume`
    // 不重放系统提示；工具边界是 CLI 层的强制规则，每次启动都要重新生效，
    // 不拼等于恢复会话时把护栏卸了。所以这里不看 `opts.resumeId`。
    //
    // **不做 shell 引用**：这是 execFile 的 argv，不经 shell，
    // 通配符 `*` 原样传过去才对。终端那条路要 `shq()` 是因为它还要再过一次 zsh。
    //
    // 能力意图 → deny 清单，翻译逻辑只在 shared/roleBinding.ts 一处。
    // `--allowedTools` 不再拼：它在 Claude 里是「免审批清单」而非白名单，角色不该碰审批。
    // ctx.claudeWriteGuard 只影响 bindRole 报告里 write:false 那行的措辞（有没有第二道闸），
    // **不影响 deny 数组本身**——报告不进 argv，传它只是为了让报告与这次真实拼出来的
    // args 保持一致（这次到底附没附 --settings，就看 opts.writeGuardSettings 是否给了）。
    const roleDeny = bindRole(opts.roleBounds, 'claude', { claudeWriteGuard: !!opts.writeGuardSettings }).claude.deny
    // 云执行开着时原生本机 shell 必须真的关掉（第二个受理 adapter，见 adapter 顶部 cloudExecution 声明）——
    // 和角色意图是两件独立的事（角色可能本来就允许 shell），所以是并集，不是替换；与角色已 deny 的去重，
    // 不重复列出同一个工具名。这里不看 `opts.resumeId`，理由与上面变长参数段落开头那条一致：
    // 工具边界每次启动都要重新生效，恢复会话也不能漏。
    const deny = opts.cloudPreferred ? [...new Set([...roleDeny, ...CLAUDE_SHELL_TOOLS])] : roleDeny
    if (deny.length) args.push('--disallowedTools', ...deny)

    // stdin 是送消息的活跃通道：--input-format stream-json 靠它逐行写用户消息，
    // 必须保持打开——绝不能是 'ignore'。
    return { bin: 'claude', args, stdin: 'pipe' }
  }
}
