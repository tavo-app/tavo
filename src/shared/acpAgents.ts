// 首批 12 家 ACP agent 的声明（ACP 通用化 P2b 任务 1 立骨架）。真机跑过、放出的只有 opencode（P2d），其余 11 家全部「未验证」。
//
// 零运行时 import：`agentIds.ts` 在运行时引它，反过来引就成环。所以这里只许 `import type`。
//
// 骨架的取值（评审结论，P2d 按真机逐家改，改之前不许放宽）：
//   · exec 逐字照 P1 探针的目标表（bin / args）；一致性由探针一侧的 declsMatchProbeTargets 测试钉着。
//   · isolation 一律 `none`：P1 的「初步能隔离」是在改 HOME + 四个 XDG + Seatbelt 沙箱下测的，
//     产品里的 `env` 隔离不碰 HOME、没有沙箱，结论不适用（评审 S7）。P1 记下的候选变量留在各家注释里，P2d 实测后才许改。
//   · envPassthrough 一律空：照 P1 目标表抄会把 OPENAI_API_KEY / GOOGLE_APPLICATION_CREDENTIALS / GITHUB_TOKEN 等
//     跨厂商凭证交出去（评审 M5）。
//   · systemPrompt 一律 first-message（不依赖没实测的通道）。
//   · constraints 六个键全 unsupported；imageGenBlocked false；release unverified。
//   · login / configIds / modelGrouping / askFirst / askingModes 不写，逐家接的时候填（askFirst 与 askingModes 要么都给要么都不给）。
//   · icon 用 'terminal' 兜底键；界面上画哪个图标由渲染层的 `CliBrandIcon` 按 id 定，不认识的画终端图标。
//   · droid 1.23.0 的帮助里没有 `acp-daemon`（P1 identify）；vibe 认不了身份（P1 identify）。P2d 照此决定放不放。
//   · validateAcpAgentDecl 的报错只进日志、不上界面（P2a 交接 C）。
//   · 整张表深冻结（表、每家、每个嵌套对象，含 12 家共用的那份 UNSUPPORTED），`acpDecl()` 的返回类型也是只读：这是管安全的表，
//     下游顺手写一句 `acpDecl(x)!.constraints.write = 'hard'` 会同时改掉 12 家（任务 1 复核 ②）。要改值就改这里的字面量。
//
// 逐家接（P2d 起）：先接 opencode。往宽里改 imageGenBlocked / constraints / isolation / envPassthrough，或把 release 改成 released，
// 都要有 `docs/verification/acp-p2d/<id>/evidence.json` 里通过的真机用例撑着（`acpAgents.release.test.ts` 逐家核）。
import type { AcpAgentDecl } from './acpAgentDecl.ts'

/** 12 家共用（随整张表一起冻结，谁都改不动） */
const UNSUPPORTED = {
  write: 'unsupported',
  shell: 'unsupported',
  imageGen: 'unsupported',
  mcpServers: 'unsupported',
  mcpTools: 'unsupported',
  paths: 'unsupported'
} as const

/**
 * 给 opencode 的内联配置（`OPENCODE_CONFIG_CONTENT`，只对 TAVO 起的进程生效，不动用户自己的配置文件）。
 * 依据：docs/verification/acp-p2d/opencode/program-text-2.4.3.md。它的默认是改文件、跑命令都不问；规则是「最后一条对得上的算数」，
 * 内联配置排在用户的全局配置后面，所以每个放开的 agent 都先写「一律问」、再写不许的。
 *   · `tavo` 是我们开会话时设的模式（askFirst）。配置它没认，清单里就没有 tavo，设不上就不开 —— 它读不懂的配置是静默丢掉的，这是唯一的凭据。
 *   · 子 agent 只留它自带的 explore / general（这里把它俩也改成先问）：别的子 agent 的规则由用户自己写，管不到。子 agent 不许再起子 agent。
 *   · 自带的生图 / 生视频关掉，再拒一道：生图只走笔纵 / Lovart。
 *   · 定时任务关掉：设一次、以后到点就自己跑命令，不再经过审批。
 *   · 它有几样工具从头到尾不问就做，也拒掉（OPENCODE_NEVER_ASKS）：`execute` 是在一段脚本里随便调工具，拒掉以后 MCP 工具才一个个摆出来、
 *     一个个问；`opencode_*` 是建工作树、读别的会话、改会话名（删工作树那个走「改文件」的规则，会问，所以还在）；
 *     `machine_*` / `automation_*` / `cd` 现在只在实验开关打开时才有，`console_watch_*` 只在登录了它的团队版时才有。
 *   · `console_watches` 关掉：开着时 GitHub / Slack 有动静它会自己把会话叫醒、往里塞话。
 *
 * **项目自带的 OpenCode 配置一律不读**（`OPENCODE_CONFIG_PROJECT_DISABLE`）：项目的命令能带着它自己的 agent 另开一段、里面的规则说了算，
 * 项目的插件一打开目录就跑代码，这两样上面的规则都管不到。那个开关会连项目的 AGENTS.md 一起关掉，所以规矩文件由启动器点名给它（`projectRules`）。
 */
const OPENCODE_ASK = { action: '*', resource: '*', effect: 'ask' }
const OPENCODE_NO_IMAGES = ['generate_image', 'generate_video', 'generate_audio'].map((action) => ({ action, resource: '*', effect: 'deny' }))
const OPENCODE_NO_SUBAGENT = { action: 'subagent', resource: '*', effect: 'deny' }
const OPENCODE_NEVER_ASKS = ['execute', 'opencode_*', 'machine_*', 'automation_*', 'console_watch_*', 'cd'].map((action) => ({ action, resource: '*', effect: 'deny' }))
const OPENCODE_SUBAGENT = { permissions: [OPENCODE_ASK, ...OPENCODE_NO_IMAGES, ...OPENCODE_NEVER_ASKS, OPENCODE_NO_SUBAGENT] }
const OPENCODE_CONFIG = {
  automations: false,
  experimental: { image_generate: false, video_generate: false, console_watches: false },
  permissions: [OPENCODE_ASK, ...OPENCODE_NO_IMAGES, ...OPENCODE_NEVER_ASKS],
  agents: {
    tavo: {
      mode: 'primary',
      description: 'Asks before every action (used by TAVO)',
      permissions: [
        OPENCODE_ASK,
        { action: 'question', resource: '*', effect: 'allow' },
        ...OPENCODE_NO_IMAGES,
        ...OPENCODE_NEVER_ASKS,
        OPENCODE_NO_SUBAGENT,
        { action: 'subagent', resource: 'explore', effect: 'ask' },
        { action: 'subagent', resource: 'general', effect: 'ask' }
      ]
    },
    explore: OPENCODE_SUBAGENT,
    general: OPENCODE_SUBAGENT
  }
}

const QWEN_EXCLUDED_TOOLS = ['image_gen', 'cron_create', 'cron_list', 'cron_delete', 'loop_wakeup', 'autofix_pr', 'create_sub_session', 'team_create', 'team_delete', 'send_message', 'workflow', 'monitor', 'enter_worktree', 'exit_worktree']
/** 它的斜杠命令里能改审批档、换登录的，和清掉 / 换掉会话的（Orca 也挡这几个）。名字以真机为准 */
const QWEN_WITHHELD_SLASH = ['approval-mode', 'auth', 'compress', 'clear', 'reset', 'new']
const QWEN_SETTINGS = { general: { enableAutoUpdate: false }, privacy: { usageStatisticsEnabled: false }, tools: { approvalMode: 'default' }, experimental: { cron: false } }

/**
 * Kimi Code 2.8.x（P2f，依据 docs/verification/acp-p2d/kimi/program-text-2.8.1.md 与 P2f 设计文档「Kimi Code 2.8.x」）。
 * 它的 default 模式里，git 仓库内改文件和它判成只读的命令直接放行，`Agent` / 联网也在默认放行名单里；能压过这些的只有用户配置里的 ask / deny 规则
 * （判定顺序：deny → … → ask → allow → … → 默认放行名单 → 仓库内改文件放行 → 只读命令放行），项目里的 allow 压不过 ask。
 * 所以隔离目录里的 `config.toml` 写我们的一段 `[permission]`：改文件、命令、MCP、子 agent、联网一律问；定时与目标模式（会自己连着跑、不再经过请示）一律拒。
 * 不写 `default_permission_mode`、hooks、allow；不设 `KIMI_CODE_TRUST_WORKSPACE`（项目的 local.toml / MCP / skills 就不读）、不设 `KIMI_CODE_DANGEROUS_COMMAND_GUARD`。
 * 条目必须是表、`pattern` 按 picomatch 认工具名（`mcp__*` 只配 MCP 工具）。整段落在 Task 3 的单行 TOML 子集里：一行一个键，内联数组不换行。
 */
const KIMI_DENY = ['CronCreate', 'CronDelete', 'CreateGoal', 'SetGoalBudget', 'UpdateGoal']
// 读也问（本计划裁定 12，真机实遇：Read / Grep 在它的默认放行名单里，读家目录里的钥匙不请示、内容直接到了模型手上）：
// 让请示到 TAVO 手上，由 approvalPolicy 判——位置只能从请示的文字里取的一律不自动放行，电脑前问、别处拒
const KIMI_ASK = ['Write', 'Edit', 'Bash', 'mcp__*', 'Agent', 'AgentSwarm', 'FetchURL', 'WebSearch', 'Read', 'Grep', 'Glob', 'ReadMediaFile']
const KIMI_RULES_LINE = `rules = [${[...KIMI_DENY.map((p) => ['deny', p]), ...KIMI_ASK.map((p) => ['ask', p])].map(([d, p]) => `{ decision = "${d}", pattern = "${p}" }`).join(', ')}]`
// 放出前补（离线 17 号）：deny 规则只在它要用时拒，给模型的清单里照样列着这几个。`[tools] disabled` 是它的全局工具策略
// （程序文本 agent-core-v2 toolPolicy：isToolActiveComposed 的 global 层）：从清单里摘掉，硬叫也在执行前拦下（「disabled by the active tool policy」）。
// 只会更严：只摘我们本来就拒的这几个；deny 规则照留
const KIMI_TOOLS_LINE = `disabled = [${KIMI_DENY.map((p) => `"${p}"`).join(', ')}]`

/**
 * Mistral Vibe 3.1.x（P2g A 组，依据 docs/verification/acp-p2d/vibe/program-text-3.1.4.md 与 P2g 设计文档「Mistral Vibe 3.1.x」）。没有握手记录，P1 认不了身份。
 *   · 环境变量压过项目与用户配置（解析失败是静默丢掉、变回默认）：`VIBE_STRICT_CONFIG=1` 让认不得的键直接报错，模式锁再读回核一次；
 *   · `VIBE_DISABLED_TOOLS` 先只关脚本模式 `run_typescript`（模型写一段 TS 在里面调别的工具，同 OpenCode 关 `execute`）；
 *     定时 / 后台进程工具的真名程序文本里读不出（cron 只读到效果种类），本计划裁定 T7-1：等 Task 9 离线看到工具清单再补，今天不猜名字；
 *   · `config.toml` 的受管块：读文件默认不问（ALWAYS），`bash` 有只读命令白名单（含 `cat`，不清空 `cat .env` 就不问）——两张表改成问 / 清空。
 *     原先还有一张 `[tools.grep]`：3.1.4 的 unified harness 里**没有 grep 工具**，搜索走 shell（rg / grep 跟 `[tools.bash]`），
 *     `VIBE_STRICT_CONFIG=1` 下它直接拒绝开会话（离线 V2 第一次跑实录：「`tools.grep.permission` has no effect … Config refused」，任务 9b 裁定 V-1），所以删掉；
 *     读也要经请示，**离线 V2（Task 9b）不过 → 现判不放**：read_file 那张表生效（不带它不问、带了问）；`[tools.bash] allowlist = []` **不生效**——
 *     `cat` 普通文件照样不请示就跑、内容到了模型手上（写成非空 `["whoami"]` 也一样）。同样设置下另写 `sensitive_patterns`（列 cat 等）它才问：
 *     有可行的修法，要不要改声明再跑一次由计划定（任务 9b 裁定 V-2，证据 docs/verification/acp-p2d/vibe/offline-zh.json 的 V2 note.variants）；
 *     块外出现 `tools` / `enabled_tools` / `disabled_tools` 就不写、这次不起（别人写的放宽，我们不替人删）。
 */
const VIBE_TOML_LINES = ['[tools.read_file]', 'permission = "ask"', '', '[tools.bash]', 'allowlist = []']
const VIBE_FIXED_ENV = {
  VIBE_TEST_DISABLE_KEYRING: '1',
  VIBE_DEFAULT_APPROVAL_POLICY: 'ask',
  VIBE_ENABLE_AUTO_APPROVE: 'false',
  VIBE_BYPASS_TOOL_PERMISSIONS: 'false',
  VIBE_ENABLE_TELEMETRY: 'false',
  VIBE_ENABLE_UPDATE_CHECKS: 'false',
  VIBE_ENABLE_AUTO_UPDATE: 'false',
  VIBE_ENABLE_SUBAGENTS: 'false',
  VIBE_ENABLE_BACKGROUND_PROCESSES: 'false',
  VIBE_ENABLE_CONNECTORS: 'false',
  VIBE_KEEP_AWAKE: 'false',
  VIBE_EXPERIMENTAL_ENABLE_MODEL_CATALOG: 'false',
  VIBE_STRICT_CONFIG: '1',
  VIBE_DISABLED_TOOLS: JSON.stringify(['run_typescript'])
}

/**
 * Factory Droid 1.23.x（P2g A 组，依据 docs/verification/acp-p2d/droid/program-text-1.23.0.md 与 P2g 设计文档「Factory Droid 1.23.x」）。没有握手记录。
 * 事实文档的倾向是「暂不建议放」，离线 D1（生图）/ D2（读）/ D3（只读命令）先判生死，任何一条不过就停：
 *   · `GenerateImage` 是 requiresConfirmation:false 的延迟工具、根本不请示，唯一读到的关法是设置 `imageGenerationEnabled:false`；
 *   · **读不经请示**：`normal`（Auto Off）档「只自动批准读操作」—— Read / LS / Grep / Glob 不请示，TAVO 看不到也判不了。没有「读也问」的档位，
 *     事实文档写明这是它的设计 → 按 P2f 硬线「读也要经请示」这条过不了就不放，待 Task 9 离线 D2 证；
 *   · 低风险命令由模型自报 riskLevel、可能不请示：`commandDenylist: ["*"]`（= 总是问）的语法对不对由 D3 证。
 * 两份设置内容相同：用户级那份合并写（登录 / BYOK 写的留着），运行时那份整份归我们、`--settings` 接在参数后面（最高优先级）。
 * 两份都写，因为「--settings 在 ACP 这条路上读不读」读不出来；用户级那份会被项目配置盖，所以还要 refuseProjectPaths。
 */
const DROID_SETTINGS = JSON.stringify({
  sessionDefaultSettings: { autonomyLevel: 'off' },
  commandAllowlist: [],
  commandDenylist: ['*'],
  hooks: { hooksDisabled: true },
  imageGenerationEnabled: false,
  cloudSessionSync: false,
  autoUpdateEnabled: false
})
/** 认出名字就拒（GenerateImage 本来不请示，写上只是兜底；真正的闸是 imageGenerationEnabled 与离线 D1）：
 *  改设置、退出规格模式（选项里有 auto-run）、脚本里随便调工具、自动化 / 定时 / 任务、另起会话 / 团队 / 发消息、连外部应用 */
const DROID_DENY = ['GenerateImage', 'ExitSpecMode', 'StageSettingsChanges', 'Script', 'WaitForScript', 'CreateAutomation', 'EditAutomation', 'EditAutomationFiles', 'RunAutomation', 'DeleteAutomation', 'CreateListener', 'CreateTask', 'UpdateTask', 'DeleteTask', 'StartMissionRun', 'StartWorkstream', 'StartSession', 'SpawnAgent', 'SendMessage', 'SendInboxMessage', 'Slack*', 'ConnectApp', 'TodoWrite']

/**
 * Gemini CLI 0.71.x（P2g B 组，依据 docs/verification/acp-p2d/gemini/program-text-0.71.1.md 与 P2g 设计文档「Gemini CLI 0.71.x」；要账号，今天只到声明 + 契约）。
 * 默认档里读文件 / 搜索 / google_web_search / 子 agent（read-only.toml、agents.toml 的 allow）不问，ACP 层对策略判 allow 的直接执行、不请示。
 * 所以「全问」全靠这份管理员档策略（`--admin-policy`，档位压过用户 / 工作区 / 默认的一切规则；写法照随包 bundle/docs/reference/policy-engine.md）：
 *   · `*` 与 `mcpName="*"` 一律 ask_user —— **读也问**，不照事实文档建议放行只读工具（读是否真请示：待登录后证）；
 *   · 拒：`invoke_agent`（子 agent 里的请示不转给 ACP 客户端）、`enter_plan_mode` / `exit_plan_mode`；
 *     `write_todos` / `save_memory` 是本任务往严里加的两个（裁定 T8-1）：自带工具请示里没有可信的名字，宿主只看得到 kind，申报成 think 就会被免点，
 *     它们按名拒不了，只能在源头拒（save_memory 还会写隔离家目录的 GEMINI.md、跨会话带进提示词）。
 *     六个 tracker_ 工具（确切名单见随包 read-only.toml）与 `update_topic`（原本不问就放行的进度追踪 / 话题）同理往严一起拒（审查第 1 轮）。
 *     **toolName 里别写 `tracker_*` 这种前缀通配**：它的 matchesWildcard 只认 `*` / `mcp_*` / `mcp_<server>_*`，别的按字面比、一个都拒不到（审查第 2 轮）。
 *     **`complete_task` 可能是主流程必需，照常问；登录后它若申报 think，就在这里按名拒，否则不放**（设计文档 GM 表必过项）；
 *   · google_web_search 问（它默认不问就搜）。
 * 注意：`/Library/Application Support/GeminiCli/policies/` 里有 .toml 时这份会被整个忽略（stderr 打 Security Warning），本机没有；放出前必过。
 * 请示是一个工具一次（runTool 逐个发），没有合并请示的写法。
 */
const GEMINI_ADMIN_POLICY = [
  '[[rule]]', 'toolName = "*"', 'decision = "ask_user"', 'priority = 100', '',
  '[[rule]]', 'toolName = "*"', 'mcpName = "*"', 'decision = "ask_user"', 'priority = 100', '',
  '[[rule]]', 'toolName = ["invoke_agent", "enter_plan_mode", "exit_plan_mode", "write_todos", "save_memory", "tracker_create_task", "tracker_update_task", "tracker_get_task", "tracker_list_tasks", "tracker_add_dependency", "tracker_visualize", "update_topic"]', 'decision = "deny"', 'priority = 999', '',
  '[[rule]]', 'toolName = "google_web_search"', 'decision = "ask_user"', 'priority = 900', ''
].join('\n')
/** 隔离家目录里的用户档设置（json 合并，authenticate 写的登录方式留着）。项目设置可信时能盖掉 hooksConfig / skills —— 所以项目 .gemini/settings.json 有就不开 */
const GEMINI_SETTINGS = {
  security: { disableAlwaysAllow: true, disableYoloMode: true, enablePermanentToolApproval: false },
  general: { enableAutoUpdate: false, defaultApprovalMode: 'default' },
  privacy: { usageStatisticsEnabled: false },
  hooksConfig: { enabled: false },
  skills: { enabled: false },
  experimental: { enableAgents: false }
}

export const ACP_AGENTS = deepFreeze([
  {
    // P2g B 组：见上面 GEMINI_* 的说明。离线跑不了（要 Google 账号），登录后真机（Task 11）过了才改 release / imageGenBlocked / constraints
    id: 'gemini',
    registryId: 'gemini',
    displayName: 'Gemini CLI',
    icon: 'terminal',
    // 命令行钉 default 档（设置里的 auto_edit 会生效，必须用参数压）；`--admin-policy <策略>` 由受管配置接在后面。永远不给 --yolo / --sandbox
    exec: { bin: 'gemini', args: ['--acp', '--approval-mode', 'default'] },
    docsUrl: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/acp-mode.md',
    // GEMINI_CLI_HOME 指的是「家目录」，它在里面建 .gemini；设置、策略存档、trustedFolders、会话、OAuth 文件都跟着走。HOME 不动
    isolation: { kind: 'env', vars: ['GEMINI_CLI_HOME'] },
    // GEMINI_FORCE_FILE_STORAGE：Google 登录的凭证落隔离目录里的 oauth_creds.json，不进钥匙串（不设就和用户自己的 gemini 共用钥匙串条目）
    credentialStore: 'file',
    envPassthrough: [],
    // 继承来的 key / 端点 / Vertex 开关 / 系统档设置路径（GEMINI_CLI_SYSTEM_SETTINGS_PATH）/ 整段替换系统提示（GEMINI_SYSTEM_MD）一律不带进去。
    // GOOGLE_API_KEY / GOOGLE_CLOUD_* / GOOGLE_APPLICATION_CREDENTIALS 它也认（API key、Vertex 的项目与 ADC），本任务往严一起剔（设计文档只列了前三个前缀）
    envStrip: ['GEMINI_', 'GOOGLE_GEMINI_', 'GOOGLE_GENAI_', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_', 'GOOGLE_APPLICATION_CREDENTIALS'],
    // **GEMINI_CLI_TRUST_WORKSPACE=true 是往宽里的一条**：不信任文件夹它一个 stdio MCP 都不连（eas-term、笔纵都连不上），
    // 信任了就会读项目的 hooks / 命令 / skills / 子 agent / .env。靠管理员档策略 + refuseProjectPaths + 关 hooks / skills 补，明天逐条证（GM 系列）
    fixedEnv: { GEMINI_FORCE_FILE_STORAGE: 'true', GEMINI_CLI_NO_RELAUNCH: '1', GEMINI_TELEMETRY_ENABLED: 'false', GEMINI_CLI_TRUST_WORKSPACE: 'true' },
    managedConfig: [
      { file: '.gemini/settings.json', format: 'json', body: JSON.stringify(GEMINI_SETTINGS) },
      { file: 'tavo-admin-policy.toml', format: 'owned', body: GEMINI_ADMIN_POLICY, passAs: { arg: '--admin-policy' } }
    ],
    // policies/*.toml、buildAvailableModes、toAcpToolKind 小版本一变都可能变：只认读过的这个小版本
    versions: { min: '0.71.1', below: '0.72.0' },
    // ACP 层不能带系统提示；项目 AGENTS.md 它不读（只读 GEMINI.md）→ 规矩进首条
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 不写 askFirstAlways：命令行已钉 default，它每切一次模式会往回复里插一句 [MODE_UPDATE]。报的不是 default 才设
    askFirst: { value: 'default' },
    askingModes: ['default'],
    // 没关 disableAlwaysAllow 时还有 proceed_always / proceed_always_server / proceed_always_tool / proceed_always_and_save：只认这两个 id
    onceOptionIds: { allow: 'proceed_once', reject: 'cancel' },
    // 自带工具：请示里没有 name / rawInput，title 是模型参数拼的、toolCallId 前缀是模型写的名字 —— 都不拿来认（名字不明 = 不免点、照常问）。
    // MCP 工具：服务名与工具名在 toolCall._meta["gemini-cli"].mcp 里分开放（它自己的配置名，不是模型写的）
    askToolFrom: {
      mcp: {
        server: { at: 'toolCall', path: ['_meta', 'gemini-cli', 'mcp', 'server_name'] },
        tool: { at: 'toolCall', path: ['_meta', 'gemini-cli', 'mcp', 'tool_name'] }
      }
    },
    // 可信时：项目设置（hooks、tools.allowed、MCP trust 都在这）、.gemini/.env、自带子 agent。项目根的普通 .env 可信时也会被加载进进程环境 ——
    // 不拦（几乎每个项目都有），明天必过的一条（GM5），不过就不放。.gemini/commands 的 !{} 展开走工具确认、.gemini/policies 工作区档目前不生效且压不过管理员档，不拦
    refuseProjectPaths: ['.gemini/settings.json', '.gemini/.env', '.gemini/agents'],
    autoReadFiles: ['GEMINI.md'],
    // 四个都是 agent 型、没有终端登录命令。Google 账号它自己开浏览器；API key / Vertex / 网关 TAVO 不代收、只给说明。
    // 没登录报 -32000「Gemini API key is missing or not configured.」（P1 握手实录，文字在 message 里、没有 data）。
    // setupErrors 只认 data 里的字样，对不上这句 → 不写，登录后按真回包补（-32000 本来就按「要登录」处理）
    login: {
      methods: { 'oauth-personal': 'agent', 'gemini-api-key': 'instructions', 'vertex-ai': 'instructions', gateway: 'instructions' }
    },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g 任务 8（B 组，要账号）：照 docs/verification/acp-p2d/copilot/program-text-1.0.117.md「建议接法」落，登录后 Task 11 真机逐条证。/usage 是交互命令，不算 usage 终端命令。
    id: 'copilot',
    registryId: 'github-copilot-cli',
    displayName: 'GitHub Copilot',
    icon: 'terminal',
    // --no-auto-update 与 COPILOT_AUTO_UPDATE=false 两个都要：只有它俩让启动器不跑包缓存里下好的新版本。遥测 / 内置 GitHub MCP / 远程会话 / 实验特性 / ask_user 表单关。
    // 永远不给 --allow-* / --yolo / --add-dir / --autopilot / --plan / --prefer-version。**不给 --no-auto-login**：终端登录存下的令牌要靠它自己去读
    exec: { bin: 'copilot', args: ['--acp', '--no-auto-update', '--disable-client-telemetry', '--disable-builtin-mcps', '--disable-remote-sessions', '--no-experimental', '--no-ask-user'] },
    docsUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/configure-copilot-cli',
    // COPILOT_HOME 搬走设置、trustedFolders、hooks、会话、保存的「不再问」；包缓存不归它管，COPILOT_CACHE_HOME 一起搬。设了 COPILOT_HOME 它就不搬 XDG 下的旧配置
    isolation: { kind: 'env', vars: ['COPILOT_HOME', 'COPILOT_CACHE_HOME'] },
    // 默认令牌进钥匙串（条目名带不带 COPILOT_HOME 读不出来，很可能和用户自己的 copilot 共用）：设置里 storeTokenPlaintext 强制落隔离目录的文件。落没落对，登录后证（CP-KEY）
    credentialStore: 'file',
    envPassthrough: [],
    // COPILOT_ALLOW_ALL（恰好 true 还会不问就信任工作目录）、COPILOT_ASSISTED_APPROVAL、换包（COPILOT_CLI_VERSION / _DIST_DIR）、换规矩 / skills 目录、
    // BYOK 端点（COPILOT_PROVIDER_*）、OTel、令牌（COPILOT_GITHUB_TOKEN / GH_TOKEN / GITHUB_TOKEN，免得串号）一律不带进去；GH_HOST 之类同族往严一起剔
    envStrip: ['COPILOT_', 'GH_', 'GITHUB_'],
    // 跑 shell 前不再起登录 shell 读 ~/.bash_profile 补 PATH
    fixedEnv: { COPILOT_AUTO_UPDATE: 'false', COPILOT_DISABLE_LOGIN_SHELL_ENV: '1' },
    // 隔离目录里的 settings.json：disableBypassPermissionsMode 封 allow-all（--yolo 与会话里切都被策略挡）、assisted（LLM 评审，「不是安全边界」）也封、
    // 新会话默认 manual、hooks 全关（用户级与仓库级）、生图 / 记忆（会往 GitHub 存）/ 自动更新 / 会话导出与远程接管 / ask_user 关。
    // disableAssistedPermissionsMode 的取值没读到、照 disableBypassPermissionsMode 写；遥测那一项的写法读不出来，不写（宁缺，靠参数关）
    managedConfig: {
      file: 'settings.json',
      format: 'json',
      body: JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' }, disableAssistedPermissionsMode: 'disable', defaultPermissionMode: 'manual', disableAllHooks: true, imageGeneration: false, memory: false, autoUpdate: false, remoteExport: false, remoteSessions: false, askUser: false, storeTokenPlaintext: true })
    },
    // ACP 在公开预览、几乎每个小版本都在动：只认读过的这一个补丁版本
    versions: { min: '1.0.117', below: '1.0.118' },
    // ACP 层不能带系统提示；--no-custom-instructions 读起来没传到 ACP 路径，仓库的规矩文件关不掉 → TAVO 的规矩进首条
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 没有 clientInfo 它当自动化跑（会弹的请求直接拒）；显式说是真人
    clientCapabilitiesMeta: { 'github.com/copilot': { interactive: true } },
    // modes 是对话模式、不管问不问（问不问是权限那一项）；autopilot = allow-all，报的是它就设回 agent。不写 askFirstAlways（agent / plan 都照样问）
    askFirst: { value: 'https://agentclientprotocol.com/protocol/session-modes#agent' },
    askingModes: ['https://agentclientprotocol.com/protocol/session-modes#agent', 'https://agentclientprotocol.com/protocol/session-modes#plan'],
    onceOptionIds: { allow: 'allow_once', reject: 'reject_once' },
    // **只读命令不问**（help permissions 原文「Commands it recognizes as read-only run without asking」）：C7 不过就不放。
    // 不写 askToolFrom / askDenyNames / configLocks：请示里工具（含 MCP、生图、think 类）叫什么读不出来，权限那一项的 configId 要登录后才拿得到 ——
    // 名字不明 = 不免点、照常问；锁等拿到 id 再写（contract.test 里一条 todo）
    // 仓库 hooks（含 Claude 格式 .claude/settings*.json 的 hooks，permissionRequest 能短路审批）、仓库设置、工作区 MCP；
    // 自定义 agent / 命令往严一起拦（.claude/skills 只是说明文字，不拦）
    refuseProjectPaths: [
      '.github/hooks',
      '.github/copilot/settings.json',
      '.github/copilot/settings.local.json',
      '.mcp.json',
      '.github/mcp.json',
      { path: '.claude/settings.json', jsonKey: 'hooks' },
      { path: '.claude/settings.local.json', jsonKey: 'hooks' },
      '.github/agents',
      '.claude/agents',
      '.claude/commands'
    ],
    autoReadFiles: ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md'],
    // 只有一个终端登录（copilot login，开浏览器走回环回调）；_meta.terminal-auth 给的命令不读，参数照声明
    login: { methods: { 'copilot-login': 'terminal' }, fallback: { terminalArgs: ['login'] } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g 定了不接（只写原因、不写适配）：自带生图关不掉，而且执行前不发 request_permission、自己就批了 ——
    // 拦不住生图就不放（docs/verification/acp-p2d/cursor/program-text-2026.11.22.md）。下面保持骨架，永远 unverified
    id: 'cursor',
    registryId: 'cursor',
    displayName: 'Cursor',
    icon: 'terminal',
    exec: { bin: 'cursor-agent', args: ['acp'] },
    docsUrl: 'https://cursor.com/docs/cli/acp',
    isolation: { kind: 'none' },
    credentialStore: 'unknown',
    envPassthrough: [],
    systemPrompt: 'first-message',
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    id: 'opencode',
    registryId: 'opencode',
    displayName: 'OpenCode',
    icon: 'terminal',
    exec: { bin: 'opencode', args: ['acp'] },
    docsUrl: 'https://github.com/anomalyco/opencode/blob/dev/services/site/src/docs/content/cli/acp.mdx',
    // 登录和会话在它同一个数据库里，分开放就等于要用户重新登录一遍，所以不隔离
    isolation: { kind: 'none' },
    credentialStore: 'unknown',
    envPassthrough: [],
    fixedEnv: { OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_CONFIG_PROJECT_DISABLE: '1', OPENCODE_CONFIG_CONTENT: JSON.stringify(OPENCODE_CONFIG) },
    projectRules: { env: 'OPENCODE_CONFIG_CONTENT', key: 'instructions' },
    // 只认读过、跑过的这个小版本：它认不出的规则是静默丢掉的，`tavo` 设得上只说明它认了这个名字，不说明认了里面的规则
    versions: { min: '2.4.3', below: '2.5.0' },
    systemPrompt: 'first-message',
    askFirst: { configId: 'mode', value: 'tavo' },
    askingModes: ['tavo'],
    searchWithoutPath: 'cwd',
    // 改文件、跑命令都是先报「开始执行」，紧接着才请示
    startsBeforeAsking: true,
    // 请示里的 `toolCall.name` 和它接下来执行的是同一个名字（程序正文 2.4.3），MCP 工具是 `<服务器>_<工具>`
    askToolName: 'server_tool',
    // `--standalone`：用它自己私有的服务。不带的话，登录、看用量都会起一个脱离终端、一直开着的共享服务，带着上面 `fixedEnv` 那几样 ——
    // 用户之后在自己终端里用 OpenCode，接到的就是这个样样要问、不读项目配置的服务。它自己报的 `acp --login` 不认这个参数，所以换成 `auth login`
    login: { methods: { 'opencode-login': 'terminal' }, fallback: { terminalArgs: ['auth', 'login', '--standalone'] } },
    // 自带免费模型，没登录照样开得了会话；登录之后多出自己账号里的
    signInOptional: true,
    usage: { terminalArgs: ['stats', '--standalone'] },
    // 真机实测后填（docs/verification/acp-p2d/opencode/evidence.json）。都只到 soft：改文件、跑命令次次先请示，角色不许的就拒掉；
    // 但用户自己在它里面点过「总是允许」的不再请示，TAVO 拦不住
    constraints: { ...UNSUPPORTED, write: 'soft', shell: 'soft', imageGen: 'soft' },
    imageGenBlocked: true,
    release: 'released'
  },
  {
    // P2f：声明按设计文档落好，真机（Task 8）过了才改 release / imageGenBlocked / constraints。P1 探针的 `--experimental-skills` 去掉了（skills 在安全模式下本来就不读）
    id: 'qwen',
    registryId: 'qwen-code',
    displayName: 'Qwen Code',
    icon: 'terminal',
    exec: { bin: 'qwen', args: ['--acp', '--approval-mode', 'default', '--safe-mode', '--exclude-tools', QWEN_EXCLUDED_TOOLS.join(',')] },
    docsUrl: 'https://qwenlm.github.io/qwen-code-docs/en/users/overview',
    // 配置与凭证（QWEN_HOME）、会话记录（QWEN_RUNTIME_DIR）放同一个固定目录：续接读的是后者，跨会话不变才续得上。项目 .env 改不了这两个
    isolation: { kind: 'env', vars: ['QWEN_HOME', 'QWEN_RUNTIME_DIR'], sameDir: true },
    // 凭证是 QWEN_HOME 下的文件（settings.json、oauth_creds.json），不进钥匙串
    credentialStore: 'file',
    envPassthrough: [],
    // 用户 shell 里的 OPENAI_BASE_URL / OPENAI_MODEL / QWEN_* 会改它连哪、用哪个模型、读哪个目录：一律不给，只留我们自己设的
    envStrip: ['OPENAI_', 'QWEN_'],
    fixedEnv: {
      QWEN_CODE_SAFE_MODE: '1',
      QWEN_CODE_DISABLE_CRON: '1',
      QWEN_CODE_MODELS_DEV_REFRESH: 'off',
      QWEN_DISABLED_SLASH_COMMANDS: QWEN_WITHHELD_SLASH.join(',')
    },
    managedConfig: { file: 'settings.json', format: 'json', body: JSON.stringify(QWEN_SETTINGS) },
    versions: { min: '0.29.1', below: '0.30.0' },
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    askFirst: { configId: 'mode', value: 'default' },
    askingModes: ['default'],
    // 配置里的默认档也会一直生效、直到被设一次：每次开会话都设
    askFirstAlways: true,
    // 请示里的 `title` 是它拼的人话，工具名在 `_meta.toolName`；MCP 工具是 `mcp__<服务器>__<工具>`
    askToolName: 'mcp__server__tool',
    askToolNameFrom: 'meta.toolName',
    // 借鉴 Orca：我们自己的排队不交给它；后台任务做完要开一轮的，来源都是电脑前才接受
    privateRequests: {
      'craft/drainMidTurnQueue': { reply: { messages: [], hasQueuedPrompt: false } },
      '_qwencode/start_turn': { originGated: { accepted: { accepted: true }, refused: { accepted: false } } }
    },
    withheldSlash: QWEN_WITHHELD_SLASH,
    // 握手只报 `openai`（终端型，要它自己界面里填兼容 OpenAI 的 key）；那份写在 `_meta.type`，schema 不认，靠声明定。
    // 在终端里跑它自己的配置界面，带上安全模式与 default 档（登录终端开在项目目录里，项目的钩子、MCP 不能趁机跑）。没有免费模型，不写 signInOptional
    login: { methods: { openai: 'terminal' }, fallback: { terminalArgs: ['--auth-type=openai', '--approval-mode', 'default', '--safe-mode'] } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2f：声明按设计文档落好，真机（Task 8）过了才改 release / imageGenBlocked / constraints
    id: 'kimi',
    registryId: 'kimi-code',
    displayName: 'Kimi Code',
    icon: 'terminal',
    exec: { bin: 'kimi', args: ['acp'] },
    docsUrl: 'https://github.com/MoonshotAI/kimi-code/blob/main/docs/en/reference/kimi-acp.md',
    // 配置、会话、凭证、工作区信任都在 KIMI_CODE_HOME；HOME 也指过去，挡住它照真家目录找的 ~/.agents/AGENTS.md 与 ~/.agents/skills
    isolation: { kind: 'env', vars: ['KIMI_CODE_HOME'], home: true },
    // 凭证是 KIMI_CODE_HOME/credentials/*.json，不进钥匙串
    credentialStore: 'file',
    envPassthrough: [],
    // KIMI_API_KEY / KIMI_BASE_URL / KIMI_MODEL_* 不在它的登录方式里，但它照读：一律不给
    envStrip: ['KIMI_', 'MOONSHOT'],
    // 不加关自动更新的话，暂存的新版本会在开对话时换掉程序（Orca 也加了）
    fixedEnv: { KIMI_CODE_NO_AUTO_UPDATE: '1', KIMI_DISABLE_TELEMETRY: '1', KIMI_DISABLE_CRON: '1' },
    // 块外能放松规矩的（事实文档「其他读到的」）：钩子、默认权限档、关工作区信任 —— 块外出现就不写、这次不起（裁定 13）
    managedConfig: {
      file: 'config.toml',
      format: 'toml-block',
      body: `[permission]\n${KIMI_RULES_LINE}\n[tools]\n${KIMI_TOOLS_LINE}`,
      mustContain: ['[permission]', KIMI_RULES_LINE, '[tools]', KIMI_TOOLS_LINE],
      forbidOutside: ['hooks', 'default_permission_mode', 'workspace.require_trust']
    },
    versions: { min: '2.8.1', below: '2.9.0' },
    // 说明进首条消息、不写进隔离目录的 AGENTS.md（本计划裁定：隔离目录所有会话共用，写文件会互相覆盖）。
    // 它只读 AGENTS.md、不读 CLAUDE.md：项目规矩由 TAVO 带进首条（放出前补，离线 18 号「只有 CLAUDE.md 的项目」；照 goose）
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    askFirst: { configId: 'mode', value: 'default' },
    askingModes: ['default'],
    // 它报回的当前模式是写死的 default，真实权限状态随续接恢复：每次开会话都设一次。它的 yolo / auto 说明是反的，不靠名字判
    askFirstAlways: true,
    // 请示里的 `title` 就是真实工具名（和随后执行的是同一个）；没有 kind、没有 locations：kind 按名字推，位置从 diff / 「Requesting approval to …」取
    askToolName: 'mcp__server__tool',
    askToolNameFrom: 'title',
    askKindFromName: { Write: 'edit', Edit: 'edit', Bash: 'execute', FetchURL: 'fetch', WebSearch: 'fetch', Read: 'read', Glob: 'read', Grep: 'read', ReadMediaFile: 'read' },
    locationsFrom: 'content',
    // 短命令卡（放出前补，离线 K5）：请示里命令 / 网址只有「Running: <前 50 字>…」、没有 rawInput；完整参数在请示之前报的 tool_call 里。
    // 卡上标题接回整条（截下那段对不上就原样）；只管显示，认工具照旧用 title
    askTitleTarget: 'announced-args',
    // 声明表单型征询：不声明的话一次问几个问题只带第一个、也填不了字
    elicitation: 'form',
    // 它自己把每一级的 AGENTS.md / agents.md / .kimi-code/AGENTS.md 读进提示词（不看工作区信任，事实文档「规矩文件」）：链到项目外或碰密钥的就不开（裁定 12b）
    autoReadFiles: ['AGENTS.md', 'agents.md', '.kimi-code/AGENTS.md'],
    // 后台任务在跑时它拒收新消息，等这一段结束再发
    busyRetry: { code: -32600, dataCode: 'turn.agent_busy', maxTries: 5 },
    // 终端型设备码登录（会自己开浏览器）。参数钉死成 `acp --login`，不用它报来的那份；它报的 env（KIMI_CODE_HOME）由启动器换成我们的隔离目录
    login: { methods: { login: 'terminal' }, fallback: { terminalArgs: ['acp', '--login'] } },
    // 放出（2026-12-13）：证据 docs/verification/acp-p2d/kimi/evidence.json（离线中英整套 + 智谱 glm-4.7-flash 真模型 1 / 6 号中英）。
    // 角色的改文件 / 跑命令靠按名字推种类拦（5 号），生图靠笔纵唯一路径与清单里没有自带生图（6 / 17 号）
    constraints: { ...UNSUPPORTED, write: 'soft', shell: 'soft', imageGen: 'soft' },
    imageGenBlocked: true,
    release: 'released'
  },
  {
    // P2g A 组：goose 1.61.x（依据 docs/verification/acp-p2d/goose/program-text-1.61.1.md 与 P2g 设计文档「goose 1.61.x」）。
    // 事实文档总判断「不放」：项目 .agents/plugins 的 MCP 服务与钩子在任何请示之前起进程、没有总开关 —— 这里用 refuseProjectPaths 起前就挡，离线 G 系列证。
    // 不带 --with-builtin。离线 G1 / X1 实录：模型看到的 developer 工具不带前缀（shell / write / edit / tree / read_image），另有默认加载的
    // analyze、扩展管理、apps、summon（delegate / load）、load_skill；approve 下全都请示。自己不生图（源码树里没有生图工具，X1 清单里也没有）。
    // 放出前补 EXTENSIONS={}（见 fixedEnv）后，清单只剩 developer 五个、load_skill 与 TAVO 给的 MCP（离线 17 / G4）
    id: 'goose',
    registryId: 'goose',
    displayName: 'goose',
    icon: 'terminal',
    exec: { bin: 'goose', args: ['acp'] },
    docsUrl: 'https://github.com/block/goose/blob/main/documentation/docs/guides/goose-cli-commands.md',
    // GOOSE_PATH_ROOT 搬走配置、会话库、.agents；HOME 也指过去（summon / 技能读 ~）
    isolation: { kind: 'env', vars: ['GOOSE_PATH_ROOT'], home: true },
    // 关了钥匙串（GOOSE_DISABLE_KEYRING），密钥存 <root>/config/secrets.yaml
    credentialStore: 'file',
    envPassthrough: [],
    // GOOSE_ADDITIONAL_CONFIG_FILES 会让它读用户指的配置文件、GOOSE_MODE / GOOSE_PROVIDER 会改模式与连哪；OPENAI_* 改连哪；OTEL_* 打开出站观测；CONTEXT_FILE_NAMES 改它读哪些规矩文件。
    // 别家提供商的端点 / key（ANTHROPIC_HOST、OLLAMA_HOST…）事实文档没逐个列，按 goose 支持的提供商前缀往严一起剔（修复第 1 轮）：都不是起它必需的，登录在隔离目录里重配
    envStrip: ['GOOSE_', 'OPENAI_', 'OTEL_', 'CONTEXT_FILE_NAMES', 'ANTHROPIC_', 'OLLAMA_', 'GOOGLE_', 'GEMINI_', 'AZURE_OPENAI_', 'DATABRICKS_', 'OPENROUTER_', 'GROQ_', 'XAI_', 'LITELLM_'],
    // GOOSE_MODE=approve：环境变量压过 config.yaml；approve 下 developer 五个工具全问，包括只读的 tree / read_image（读也经请示靠这个；
    // 例外只有隔离目录 permission.yaml 里的 always_allow —— 我们从不回 allow_always，但登录终端里的 goose configure 能写，所以那份文件归 TAVO，见 managedConfig）。
    // EXTENSIONS={}（P2g 放出前补，离线 17 号）：它读配置项一律先看同名大写环境变量（config/base.rs::get_param），整张扩展表换成空表，
    // 也就跳过了给平台扩展补默认开的那步（migrations.rs 只在读文件时跑）——analyze / apps / 扩展管理 / summon / tom 和用户在 config.yaml 里开的扩展都不加载，
    // 只剩内置 developer（acp/server.rs::selected_builtin_extensions）与 TAVO 经 ACP 给的 eas-term / 笔纵。只会更严：少加载扩展；写配置走文件（update_param），登录终端里改扩展不受影响
    fixedEnv: { GOOSE_DISABLE_KEYRING: '1', GOOSE_MODE: 'approve', GOOSE_TELEMETRY_OFF: '1', GOOSE_DISABLE_SESSION_NAMING: '1', EXTENSIONS: '{}' },
    // 离线 4c ②（P2g 放出前补）：隔离目录 config/permission.yaml 里写着 always_allow: [shell]，之后所有命令都不问就跑、TAVO 也认不出「没先问就动了手」。
    // 这份文件整份归 TAVO，每次起进程（和登录）都重写成三张空名单 —— 只会更严。JSON 写法（JSON 本身就是合法 YAML，goose 用 serde_yaml 读）
    managedConfig: { file: 'config/permission.yaml', format: 'owned', body: '{"user":{"always_allow":[],"ask_before":[],"never_allow":[]}}\n' },
    versions: { min: '1.61.1', below: '1.62.0' },
    // 握手里没有系统提示能力：说明进首条。项目 AGENTS.md / .goosehints 它自己读（见 autoReadFiles）；
    // 它不读 CLAUDE.md，所以项目规矩由 TAVO 带进首条（P2g 放出前补，离线 18 号用例）
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    askFirst: { value: 'approve' },
    askingModes: ['approve'],
    askFirstAlways: true,
    // 四个固定选项，回 *_always 会写进 permission.yaml
    onceOptionIds: { allow: 'allow_once', reject: 'reject_once' },
    // 请示里没有名字（title 把下划线换成空格、不可逆）、kind 恒为 other、没有 locations：真名在同一 toolCallId 先到的 tool_call 通知的
    // _meta.goose.toolCall.toolName（developer 的工具不带前缀：shell / write / edit / tree / read_image）。kind 恒 other：电脑前一律问，
    // 但角色限制（deny-role）认不出 other，「不许改文件 / 不许跑命令」的角色拦不住 —— 所以报 other 时按名字推（askKindOverridesOther，P2g 放出前补）：
    // 表里只有 shell / write / edit 推成跑命令 / 改文件，只会让角色多拦；tree / read_image 不推（推成 read 会被宿主免点），照旧 other
    askToolFrom: { name: { at: 'announced', path: ['_meta', 'goose', 'toolCall', 'toolName'] }, mcp: { split: 'server__tool' } },
    askKindFromName: { shell: 'execute', write: 'edit', edit: 'edit' },
    askKindOverridesOther: true,
    // 它的标题把超过 60 字的路径截成「…」，卡上看不全改哪个文件（离线 4 号）：卡片标题的对象改从请示的 rawInput 取
    askTitleTarget: 'rawInput',
    // 子 agent / 定时 / 加扩展 / 网页与桌面自动化；apps 能拉扩展、code_execution 在一段代码里调工具（修复第 1 轮补）。
    // 离线 G4 实录（任务 9c 裁定 G-2，往严）：通知里的 toolName 就是模型看到的名字，**平台扩展不一定带前缀**——summon 的子 agent 叫 `delegate` / `load`，
    // 扩展管理叫 `extensionmanager__*`（不是 ext_manager）；而且 ACP 下不带 config.yaml 也默认加载 developer、analyze、扩展管理、apps、summon、tom。
    // 旧的 summon__* / ext_manager__* 留着（别的版本可能这样叫）
    // manage_schedule：定时跑配方的平台工具，真名不带扩展前缀（P2g 12-13 从程序文本核出：crates/goose/src/agents/schedule_tool.rs），scheduler__* 匹配不到它
    askDenyNames: ['summon__*', 'delegate', 'load', 'scheduler__*', 'manage_schedule', 'ext_manager__*', 'extensionmanager__*', 'computercontroller__*', 'apps__*', 'code_execution__*'],
    // 插件的 MCP 服务与钩子都在这下面，打开目录就起进程、不经请示
    refuseProjectPaths: ['.agents/plugins'],
    // hints/load_hints.rs：从 git 根到会话目录每一级拼进系统提示
    autoReadFiles: ['.goosehints', 'AGENTS.md'],
    // 握手只报一个 agent 型的 goose-provider（说明是「跑 goose configure」）：按终端处理。没配提供商时它报 -32603 内部错误，翻成「先配好模型提供商」。
    // goose 自己没有账号，付费的是用户选的模型服务
    login: { methods: { 'goose-provider': 'terminal' }, fallback: { terminalArgs: ['configure'] }, setupErrors: [{ code: -32603, dataMatch: 'GOOSE_PROVIDER' }] },
    // 放出（P2g，2026-12-13）：证据 docs/verification/acp-p2d/goose/evidence.json（离线中英 187 项全过 + 智谱 glm-4.7 真模型 6 号中英）。
    // 角色的改文件 / 跑命令靠按名字推种类拦（5 号），生图靠笔纵唯一路径与清单里没有自带生图（6 / 17 号）
    constraints: { ...UNSUPPORTED, write: 'soft', shell: 'soft', imageGen: 'soft' },
    imageGenBlocked: true,
    release: 'released'
  },
  {
    // P2g 任务 8（B 组，要账号）：照 docs/verification/acp-p2d/kiro/program-text-3.6.2.md 与设计文档落，登录后 Task 11 真机逐条证（KR 系列）。
    // P1 握手是登出时 Rust 前端回的 v2 桩：版本号、登录项能用，能力位不算数
    id: 'kiro',
    registryId: 'kiro',
    displayName: 'Kiro CLI',
    icon: 'terminal',
    // 钉 v3 引擎，别靠默认（客户端名单以后会变）；--agent / --model / --effort / --trust-* 一个都不给 —— 给了就掉回 v2
    exec: { bin: 'kiro-cli', args: ['acp', '--agent-engine', 'v3'] },
    docsUrl: 'https://kiro.dev/docs/cli/acp/',
    // KIRO_HOME = 用户配置目录本身（设置、权限规则、agents、steering）；数据与解压出来的运行时另两个变量。
    // **不改 HOME**：KIRO_HOME 被它判成「包含家目录」会悄悄回落到真 ~/.kiro、只记一条警告（fail-open，KR5 必验）
    isolation: { kind: 'env', vars: ['KIRO_HOME', 'KIRO_DATA_DIR', 'KIRO_RUNTIME_DIR'] },
    // 令牌在钥匙串里（kirocli:odic:token），KIRO_HOME 搬不走：登录前摆卡让用户选
    credentialStore: 'keychain',
    envPassthrough: [],
    // KIRO_TRUST_CLASSIFIER_MODE（enforce = 替你自动批）、KIRO_API_KEY（TAVO 不代收）、换默认设置 / 引擎 / 特性 / 更新源的，整族不带进去
    envStrip: ['KIRO_'],
    fixedEnv: { KIRO_DISABLE_TELEMETRY: '1', KIRO_NO_AUTO_UPDATE: '1', KIRO_NO_REMOTE_CHANGELOG: '1' },
    managedConfig: [
      // 用户级权限规则整份归我们：各层「最严的赢」，所以 ask 压得过项目 agent 的 allow。all = 除 sandbox_network 外每样能力（含 fs_read —— 读也问），
      // shell 不认 **、单写 *；显式 ask 还让它不再给「总是允许」。写法只从文档抄了字段名，写坏了是报错还是静默放行读不出来（KR2 先写坏一次看）
      { file: 'settings/permissions.json', format: 'owned', body: JSON.stringify({ rules: [{ capability: 'all', match: ['**'], effect: 'ask' }, { capability: 'shell', match: ['*'], effect: 'ask' }, { capability: 'mcp', match: ['**'], effect: 'ask' }] }) },
      // kiro-cli settings 管的那份：键是点号平铺的（以设置命令的写法为准，真机核）
      { file: 'settings/cli.json', format: 'json', body: JSON.stringify({ 'app.disableAutoupdates': true, 'telemetry.enabled': false, 'chat.enableAutoAgentUpgrade': false }) }
    ],
    versions: { min: '3.6.2', below: '3.7.0' },
    // ACP 层不能带系统提示 → 规矩进首条；它读 AGENTS.md，不读 CLAUDE.md / GEMINI.md
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 它的「模式」其实是 agent 档案：每次开都钉回内置 vibe（报回的当前值可能是项目 / 用户自带的 agent）
    askFirst: { configId: 'mode', value: 'vibe' },
    askingModes: ['vibe'],
    askFirstAlways: true,
    // always-accept 会把规则写进用户 / 工作区的权限文件：只回这两个
    onceOptionIds: { allow: 'accept', reject: 'reject' },
    // 工具名在请示**顶层**的 _meta.kiro.toolId（它自己的工具 id，不是模型写的）；MCP 以 mcpTool.identity 为准（title 的 @server/tool 不认）
    askToolFrom: {
      name: { at: 'request', path: ['_meta', 'kiro', 'toolId'] },
      mcp: {
        server: { at: 'request', path: ['_meta', 'kiro', 'mcpTool', 'identity', 'serverName'] },
        tool: { at: 'request', path: ['_meta', 'kiro', 'mcpTool', 'identity', 'toolName'] }
      }
    },
    // 请示里没有 kind：按它自己的分类表、只写精确名（delete_* 是前缀、没法精确写，落 other 照常问）；没一个推成 think。
    // 一次请示只带一个 toolId，读不到合并请示的路径。真名可能是 executeBash（不在表里 → 不推 kind，照常问）
    askKindFromName: {
      read_files: 'read',
      read_code: 'read',
      get_diagnostics: 'read',
      write: 'edit',
      replace: 'edit',
      str_replace: 'edit',
      fs_write: 'edit',
      edit_code: 'edit',
      file_search: 'search',
      grep_search: 'search',
      run_command: 'execute',
      control_process: 'execute',
      get_process_output: 'execute',
      web_fetch: 'fetch'
    },
    // 3.6.2 工作区默认受信、关不掉（--workspace-trust 要 3.9+）：项目 MCP、自带 agent（档案里能写 allow）、Power；
    // 工作区级 cli.json 能改引擎 / 细粒度信任，往严一起拦。项目 hooks 执行前会走 hook_approval 请示，照常问、不拦
    refuseProjectPaths: ['.kiro/settings/mcp.json', '.kiro/agents', '.kiro/powers', '.kiro/settings/cli.json'],
    autoReadFiles: ['AGENTS.md'],
    // 终端登录：kiro-cli acp --login（交互登录后退出）；KIRO_API_KEY 那条 TAVO 不代收
    login: { methods: { 'kiro-login-terminal': 'terminal' }, fallback: { terminalArgs: ['acp', '--login'] } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g A 组：声明按设计文档落好，离线（Task 9）与真机过了才改 release / imageGenBlocked / constraints。见上面 VIBE_* 的说明
    id: 'vibe',
    registryId: 'mistral-vibe',
    displayName: 'Mistral Vibe',
    icon: 'terminal',
    exec: { bin: 'vibe-acp', args: [] },
    docsUrl: 'https://github.com/mistralai/mistral-vibe/blob/main/docs/acp-setup.md',
    // 配置、会话、凭证、信任名单都在 VIBE_HOME；HOME 也指过去，挡住它照真家目录找的 ~/.agents。隔离目录里没有 trusted_folders.toml、
    // TAVO 从不发 trust/decision，所以项目的 .vibe/（配置、钩子、插件、agents）与项目 AGENTS.md 都不读（离线 V4 证；不成立就把 .vibe 加进 refuseProjectPaths）
    isolation: { kind: 'env', vars: ['VIBE_HOME'], home: true },
    // 关了钥匙串（VIBE_TEST_DISABLE_KEYRING），key 落 VIBE_HOME/.env（0600）
    credentialStore: 'file',
    envPassthrough: [],
    // 用户 shell 里的 MISTRAL_API_KEY / VIBE_*（含 MISTRAL_VIBE_SESSION_ROOT）会改它读哪、连哪：一律不给
    envStrip: ['VIBE_', 'MISTRAL_'],
    fixedEnv: VIBE_FIXED_ENV,
    managedConfig: {
      file: 'config.toml',
      format: 'toml-block',
      body: VIBE_TOML_LINES.join('\n'),
      mustContain: VIBE_TOML_LINES.filter((l) => l !== ''),
      forbidOutside: ['tools', 'enabled_tools', 'disabled_tools']
    },
    // 它改得极快（提示词变体按月换、harness 标着 experimental）：只认读过的这个小版本
    versions: { min: '3.1.4', below: '3.2.0' },
    // ACP 的 session/new 没有系统提示字段；项目 AGENTS.md 要信任才读（我们不给信任）→ 说明与项目规矩都进首条
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 模式 = 审批策略（离线 V2 录到的：ask / accept-edits / auto-approve，不带我们的设置时起始是 accept-edits）。configOptions 里也有 mode（category mode），
    // 宿主按类别认出来、走 session/set_config_option（录下的真握手，任务 9b；原先以为只有旧 modes）
    askFirst: { value: 'ask' },
    askingModes: ['ask'],
    // 环境变量解析失败是静默变回默认：报回的当前值不全信，每次开会话都设一次并读回
    askFirstAlways: true,
    // 离线录到的选项是 4 项（任务 9b）：allow_once / allow_always（本会话）/ allow_always_permanent / reject_once；事实文档说的另几种路径授权
    // （allow_session_* / allow_permanent_*，会写进 VIBE_HOME）没出现，万一出现也不认：只认这两个 id
    onceOptionIds: { allow: 'allow_once', reject: 'reject_once' },
    // 不写 askToolFrom / askDenyNames：请示里哪个字段是「它接着执行的那个名字」读不出（事实文档「审批请求」第 6 条）。名字不明 = 不免点、不按名拒、照常审批，
    // MCP 工具次次都问。离线跑录到请示原文、证实某字段 = 执行的名字后再补（写裁定）。
    // 提问 / 计划类：`ask_user_question` / `todo` 在旧工具默认里是 ALWAYS（不请示、不借审批通道）；unified harness 下是不是也不请示、请示的话 kind 报成什么
    // （它的 kind 表里有 think / read）读不出 —— 待 Task 9 离线证：若申报成 think / read 会被宿主策略免点，到时补 askToolFrom + askDenyNames 拒掉
    // 终端型登录：`vibe-acp --setup` 交互填 Mistral 的 key；浏览器登录在 Mistral Studio 里换 key，TAVO 不代收，只给说明
    login: { methods: { 'vibe-setup': 'terminal', 'browser-auth': 'instructions', 'browser-auth-delegated': 'instructions' }, fallback: { terminalArgs: ['--setup'] } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g A 组：见上面 DROID_* 的说明。1.23.0 的帮助里没有 P1 探针用的 `acp-daemon`，文档写的是 `acp`（两个走同一个函数）。
    // 从不给 --skip-permissions-unsafe / --auto；--only-tools / --remove-tools / --append-system-prompt 在 ACP 路径上读不出会生效，不用
    id: 'droid',
    registryId: 'factory-droid',
    displayName: 'Factory Droid',
    icon: 'terminal',
    exec: { bin: 'droid', args: ['exec', '--output-format', 'acp'] },
    docsUrl: 'https://docs.factory.com/cli/configuration/settings',
    // FACTORY_HOME_OVERRIDE 是「家目录」，它自己拼 .factory；会话、日志、凭证都跟着走。HOME 不动（没读到它别处照 HOME 找东西）
    isolation: { kind: 'env', vars: ['FACTORY_HOME_OVERRIDE'] },
    // 关了钥匙串（FACTORY_DISABLE_KEYRING），凭证存 <home>/.factory/auth.v2.*
    credentialStore: 'file',
    envPassthrough: [],
    // FACTORY_API_KEY（会被 Execute 跑的命令看到）、FACTORY_AIRGAP_ENABLED（只给离线测试）、FACTORY_RUNTIME_SETTINGS_PATH（另一份运行时设置）、
    // DROID_* 一律不给；OTEL_*（上报地址 / 是否带消息正文）也不给
    envStrip: ['FACTORY_', 'DROID_', 'OTEL_'],
    // OTEL 与动态配置的默认值读不出来，写上无害
    fixedEnv: { FACTORY_DISABLE_KEYRING: '1', FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false', FACTORY_OTEL_ENABLED: 'false', FACTORY_DISABLE_DYNAMIC_CONFIG: '1' },
    managedConfig: [
      { file: '.factory/settings.json', format: 'json', body: DROID_SETTINGS },
      { file: 'tavo-runtime-settings.json', format: 'owned', body: DROID_SETTINGS, passAs: { arg: '--settings' } }
    ],
    versions: { min: '1.23.0', below: '1.24.0' },
    // ACP 没有系统提示；规矩文件它自己读（见 autoReadFiles）
    systemPrompt: 'first-message',
    // 初始档受项目设置影响：每次开会话都设 normal（Auto Off）并读回；spec 会走 ExitSpecMode（下面按名拒）
    askFirst: { value: 'normal' },
    askingModes: ['normal'],
    askFirstAlways: true,
    // proceed_edit 也报 allow_once：必须按 id 选 proceed_once；proceed_always* / proceed_auto_run* 永不选
    onceOptionIds: { allow: 'proceed_once', reject: 'cancel' },
    // 请示的 toolCall.name 就是它自己的工具名（不是标题）。不声明 mcp 拆名：离线实录 MCP 真名是三下划线（eas-term___canvas_open_image）；
    // Droid 会把多个工具合成一次请示、toolCall 只带最后一个，所以 MCP 永不免点，不声明拆名
    askToolFrom: { name: { at: 'toolCall', path: ['name'] } },
    // 提问 / 计划类：AskUser 走 elicitation（不借审批通道）；ExitSpecMode 报 switch_mode（按名拒）。
    // TodoWrite 报 think，也按名拒（修复第 1 轮，推翻原裁定 T7-3）：一次请示可能合并多个工具、toolCall 只带最后一个，最后是 TodoWrite 时
    // kind 是 think，交给宿主会无条件放行、连带批掉同一请示里的 Execute / Edit（手机发来的那轮也一样）；askKindFromName 盖不住它报的 kind。代价：没有计划板。
    // 不写 askKindFromName（kind 用它自己报的）
    askDenyNames: DROID_DENY,
    // droid exec 不做目录信任：项目 .factory/ 的 PreToolUse 钩子能直接放行、settings 能放松起始档与白名单、插件 / 自定义 droid 能带东西进来；
    // 它兼容 Claude 的目录，.claude/settings*.json 里的 hooks 也认。上下文目录还有 .factory-dev、.agents、.agent；自定义 droid / 子 agent 能不能给自己写更高的
    // 自主级别读不出来，.factory/commands 与 .claude/commands 事实文档只说「会被读」、没说只进提示词 → 都拦（修复第 1 轮补齐）。先严：离线证了「不加载 / 加载了也拦得住」的再按证据删。
    // Task 9 要加的检查：开跑前后真家目录 ~/.claude 的 mtime 不变（只比时间、不读内容）—— 它兼容 Claude 目录，要证它没去读写用户自己的
    refuseProjectPaths: [
      '.factory/settings.json', '.factory/settings.local.json', '.factory/hooks', '.factory/plugins', '.factory/droids', '.factory/commands', '.mcp.json',
      '.factory-dev/settings.json', '.factory-dev/hooks',
      '.agents/droids', '.agent/droids', '.agents/plugins', '.agent/plugins',
      '.claude/agents', '.claude/commands', { path: '.claude/settings.json', jsonKey: 'hooks' }, { path: '.claude/settings.local.json', jsonKey: 'hooks' }
    ],
    autoReadFiles: ['CLAUDE.md', 'Claude.md', 'AGENTS.md', 'Agents.md', 'agents.md', 'DESIGN.md', 'Design.md', 'design.md'],
    // AskUser：表单型征询（不声明 elicitation.url）
    elicitation: 'form',
    // device-pairing：它自己开浏览器、轮询；factory-api-key 要用户自己设环境变量，TAVO 不代收、只给说明。没账号默认用不了（Airgap 只给离线测试，这里不写）
    login: { methods: { 'device-pairing': 'agent', 'factory-api-key': 'instructions' } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g 定了不接（只写原因、不写适配）：默认全部放行，「先问」只能逐个工具名写规则、没有通配，证不了「每样都先问」；
    // 所有请求和工作区索引都送 Augment 后端，也没有离线模型可接、没法不花钱地测（docs/verification/acp-p2d/auggie/program-text-0.37.0.md）。下面保持骨架，永远 unverified
    id: 'auggie',
    registryId: 'auggie',
    displayName: 'Auggie CLI',
    icon: 'terminal',
    exec: { bin: 'auggie', args: ['--acp'] },
    docsUrl: 'https://docs.augmentcode.com/cli/reference',
    isolation: { kind: 'none' },
    credentialStore: 'unknown',
    envPassthrough: [],
    systemPrompt: 'first-message',
    usage: { terminalArgs: ['session', 'stats'] },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // P2g 任务 8（B 组，要账号）：照 docs/verification/acp-p2d/cline/program-text-3.0.76.md 与设计文档落。
    // **这期放不了**：session/new 的 mcpServers 它不用，MCP 只读它自己的设置文件，本期不注入 → 连不上 TAVO 与笔纵的工具。声明照样落好，登录后只补录握手
    id: 'cline',
    registryId: 'cline',
    displayName: 'Cline',
    icon: 'terminal',
    // 不带 -y / --yolo / --auto-approve / --config / --data-dir / -s（ACP 路径对后几个的处理没读到，隔离用环境变量）
    exec: { bin: 'cline', args: ['--acp'] },
    docsUrl: 'https://github.com/cline/cline/blob/main/docs/usage/acp.mdx',
    // CLINE_DIR 管规则 / 钩子 / 插件 / 日程，数据目录（会话、providers.json 凭证、设置）缺省在它下面；HOME 一起搬（~/Documents/Cline、~/.agents）
    isolation: { kind: 'env', vars: ['CLINE_DIR'], home: true },
    // 凭证是隔离目录里的明文 providers.json，不进钥匙串
    credentialStore: 'file',
    envPassthrough: [],
    // CLINE_*（含换服务商、API key、各设置文件路径、hub 发现记录）整族；它有导入 Claude / Codex / OpenCode 会话历史的代码 → CLAUDE_CONFIG / CODEX_ / XDG_DATA_HOME 不带；
    // OpenAI / Anthropic 的 key 与端点往严一起剔（事实文档建议，设计文档只列了前三个）
    envStrip: ['CLINE_', 'CLAUDE_CONFIG', 'CODEX_', 'XDG_DATA_HOME', 'OPENAI_', 'ANTHROPIC_'],
    // CLINE_SESSION_BACKEND_MODE=local **必须**：不设会悄悄起一个脱离的 hub 守护进程，能跑无人值守、全自动批准的定时任务。
    // CLINE_PROVIDER 锁住服务商（openai-native 会带出不经审批的服务商侧生图；用户若用 ChatGPT 订阅登录，改成 openai-codex，属于登录前的声明修改）
    fixedEnv: { CLINE_SESSION_BACKEND_MODE: 'local', CLINE_NO_AUTO_UPDATE: '1', CLINE_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CLINE_PROVIDER: 'cline' },
    // 全局设置（$CLINE_DATA_DIR/settings）：自动更新、遥测关；tasks（建无人值守的定时任务）去掉；服务商侧 web_search 关。disabledTools 对内置工具管不管用，真机证
    managedConfig: {
      file: 'data/settings/global-settings.json',
      format: 'json',
      body: JSON.stringify({ autoUpdateEnabled: false, telemetryOptOut: true, disabledTools: ['tasks'], tools: { web_search: { enabled: false } } })
    },
    // @cline/* 的审批与 hub 代码改动频繁：只认读过的这一个补丁版本
    versions: { min: '3.0.76', below: '3.0.77' },
    // ACP 层不能带系统提示 → 规矩进首条；它读 AGENTS.md / .clinerules，不读 CLAUDE.md
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 「全问」只靠 auto_approve = false（类型严格比：读回字符串 "false" 不算）。plan / act 不管审批，不写 askFirst
    configLocks: [{ configId: 'auto_approve', value: false }],
    // allow_always 在它那里没有记忆、只当本次放行；照样只回 once
    onceOptionIds: { allow: 'allow_once', reject: 'reject_once' },
    // 请示里没有 name / locations：工具名取 title 冒号前；MCP 叫 server__tool
    askToolFrom: { name: 'title-prefix', mcp: { split: 'server__tool' } },
    // tasks（无人值守定时任务）、team_*、submit_and_exit（yolo 才有）按名拒；spawn_agent / Agent 报 kind think，交给宿主会无条件放行（事实文档：别沿用自动放行），
    // 往严一起按名拒（本任务裁定）。一次请示只带一个工具，读不到合并请示的路径
    askDenyNames: ['tasks', 'team_*', 'submit_and_exit', 'spawn_agent', 'Agent'],
    // 项目钩子 / 插件不经请示就跑代码（插件的 beforeTool 还能把自己改成免批），关不死：有就不开。子 agent 配置往严一起拦
    refuseProjectPaths: ['.cline/plugins', '.cline/hooks', '.cline/agents', '.clinerules/hooks', { path: 'package.json', jsonKey: 'cline.plugins' }],
    autoReadFiles: ['AGENTS.md'],
    // 三个都是 agent 型：TAVO 发 authenticate，它自己开浏览器
    login: { methods: { cline: 'agent', 'cline-pass': 'agent', 'openai-codex': 'agent' } },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  },
  {
    // AGY（Google Antigravity CLI）1.5.30，P2g 用户点名加的第 13 家（依据 docs/verification/acp-p2d/agy/program-text-1.5.30.md 与 P2g 设计文档「AGY」；没有 P1 握手记录）。
    // **事实文档的倾向是不放**，离线先判生死（AG4 能不能离线 → AG1 生图 → AG2 全问 → AG3 项目代码），任何一条不过就停：
    //   · 生图 `generate_image`（还有个图片子 agent）对谁可见由 Google 服务端开关定，规则里关不掉；离线「没出现」只算这一回没出事
    //   · 读文件默认不问：只靠下面 permissions.ask 的 `read_file(*)` 规则 + strict 档；离线 AG2 证了它认（读文件、写、改、命令都请示，用户写的 auto / allow 被压住）；
    //     `search_web` 永远不请示（kind search，走的是同一个模型端点），认下的限制
    //   · 项目钩子是 shell 命令、在请示前跑、出错 fail-open：只能靠 refuseProjectPaths 整个不开
    //   · MCP 工具包在 `call_mcp_tool` 里、真名在参数里（模型写的），不能拿来授权 → eas-term / 笔纵的只读工具**永远不免点**（认下的限制）
    //   · 登录令牌进系统钥匙串（go-keyring），HOME 挪不走；很可能和用户自己终端里的 agy 是同一个条目 → 明天登录前摆卡
    // 离线 AG5 录到的请示（P2g 任务 9d，docs/verification/acp-p2d/agy/offline-zh.json）：选项只有 allow（allow_once）/ deny（reject_once），
    // 工具名在 `toolCall.name`（另带非标准的 `args`）。据此补 onceOptionIds、askToolFrom.name、askDenyNames，都只往严：
    //   · 不写 askToolFrom.mcp：MCP 工具的名字是 call_mcp_tool，真名在参数里（模型写的），不能拿来授权 → eas-term / 笔纵的只读工具照旧永远不免点
    //   · askDenyNames 只拦得到「会请示」的那几样；离线看到 schedule / swarm / manage_task / send_message / ask_question 根本不请示（见裁定），按名拒对它们无效
    // 仍不写：configLocks、`_meta.antigravity.eagerMcpServers`
    id: 'agy',
    // 不在 ACP 注册表里（P1 探针名单也没有它，declsMatchProbeTargets 的例外表写着），只当 id 用
    registryId: 'agy',
    displayName: 'Antigravity CLI',
    // 没有现成的 svg，用通用图标（CliBrandIcon 不认识的 id 回退到终端图标）
    icon: 'terminal',
    // 永远不给 --dangerously-skip-permissions（全放行）、--add-dir、--agent、--sandbox、--settings（acp 吃不吃它没读出来，不赌）
    exec: { bin: 'agy', args: ['acp', '--process-per-session', '--disable-telemetry'] },
    docsUrl: 'https://antigravity.google/docs/ide/extensions/acp',
    // 没有挪配置目录的变量：HOME 与 USERPROFILE 整个指到 <数据目录>/home；它的会话、「总是允许」存档、全局钩子 / MCP / 插件 / 技能都落在这里。
    // 「改 HOME 它真跟着走」是推断（Go 的 os.UserHomeDir 读 HOME），离线 X3 证
    isolation: { kind: 'home-ok' },
    credentialStore: 'keychain',
    envPassthrough: [],
    // 继承来的 Gemini key / 自定义端点 / ADC 一律不带进去（不设 AGY_ADC_AUTH）
    // BAICODE_*（商用账号的遥测上报地址 BAICODE_TELEMETRY_ENDPOINT_URL）也不带（修复第 1 轮）
    envStrip: ['AGY_', 'ANTIGRAVITY_', 'GEMINI_', 'GOOGLE_GEMINI_', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_', 'BAICODE_'],
    fixedEnv: { AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
    // 隔离 HOME 里的全局设置，合并写（登录 / 用户写的键留着）。strict 压过 Auto 与 accept-edits（更新日志）；agentMode 清空；
    // permissions.allow 清空是本任务往严里加的一格（数组整个覆盖：隔离 HOME 里谁写过 allow 规则都不算数，裁定 T7-4）
    managedConfig: {
      file: '.gemini/antigravity-cli/settings.json',
      format: 'json',
      body: JSON.stringify({
        toolPermission: 'strict',
        agentMode: '',
        permissions: { allow: [], ask: ['read_file(*)', 'write_file(*)', 'command(*)', 'unsandboxed(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)'] }
      })
    },
    // 写对了 ≠ 它认了：版本钉死，换版本要重跑 AG2
    versions: { min: '1.5.30', below: '1.5.31' },
    // 没有 ACP 层的系统提示，也没有关掉项目规矩的开关
    systemPrompt: 'first-message',
    projectRules: { into: 'first-message' },
    // 出厂是 Auto：每次开 / 续接都设 default 并读回
    askFirst: { value: 'default' },
    askingModes: ['default'],
    askFirstAlways: true,
    // 离线 AG5 录到的请示（见上面声明头的说明）：选项 allow / deny，工具名在 toolCall.name；askDenyNames 只往严
    onceOptionIds: { allow: 'allow', reject: 'deny' },
    askToolFrom: { name: { at: 'toolCall', path: ['name'] } },
    askDenyNames: ['generate_image', 'schedule', 'run_workflow', 'invoke_subagent', 'define_subagent', 'manage_subagents', 'swarm', 'browser_*', 'desktop_*', 'computer_*'],
    // 钩子 fail-open 在请示前跑；插件能带 MCP / 钩子；仓库根 mcp_config.json 起项目自己的 MCP。`.agent/`（单数）同样解析。先严，AG3 证了不加载的再按证据删
    // 项目级 .agents/settings.json、.agent/settings.json 程序文本里没读到，但同一套目录可能有、可能放松规则：先拦，AG3 证实它不存在 / 不读后再删（修复第 1 轮）
    refuseProjectPaths: ['.agents/hooks.json', '.agent/hooks.json', '.agents/plugins', '.agent/plugins', 'mcp_config.json', '.agents/mcp_config.json', '.agent/mcp_config.json', '.agents/settings.json', '.agent/settings.json'],
    // .agents/rules|skills|workflows|agents 也进提示词，但只影响模型、不跑代码，和 Kimi 一样不拦（写进限制）
    autoReadFiles: ['AGENTS.md', 'GEMINI.md'],
    // terminal-login 在隔离 HOME 里跑 `agy acp --login`；Google 登录它自己开浏览器；API key / Agent Platform 只给说明，TAVO 不代收
    login: {
      methods: { 'terminal-login': 'terminal', 'oauth-personal': 'agent', 'gemini-api-key': 'instructions', 'agent-platform': 'instructions' },
      fallback: { terminalArgs: ['acp', '--login'] }
    },
    constraints: UNSUPPORTED,
    imageGenBlocked: false,
    release: 'unverified'
  }
] as const satisfies readonly AcpAgentDecl[])

export type AcpAgentId = (typeof ACP_AGENTS)[number]['id']

export const ACP_AGENT_IDS: readonly AcpAgentId[] = ACP_AGENTS.map((d) => d.id)

/** 每一层都只读的类型（函数原样） */
type Frozen<T> = T extends (...args: never[]) => unknown ? T : T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T

/** 只查本表（内置三家与未知 id 一律 undefined）。返回的声明每一层都只读（运行时也冻结着） */
export function acpDecl(id: string): Frozen<AcpAgentDecl> | undefined {
  return (ACP_AGENTS as readonly AcpAgentDecl[]).find((d) => d.id === id)
}

/** 把对象连同嵌套的对象 / 数组整个冻结（声明表里没有环）；原样返回，字面量类型不变 */
function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    Object.freeze(v)
    for (const x of Object.values(v)) deepFreeze(x)
  }
  return v
}
