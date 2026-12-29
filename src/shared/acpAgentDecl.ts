// ACP agent 的数据声明与校验（ACP 通用化 P2a 任务 10）。
//
// 一家 ACP agent 怎么起（exec）、配置与凭证怎么隔离（isolation / credentialStore / envPassthrough）、系统提示怎么送、
// 模型与「动手前先问」的配置项叫什么、登录怎么走、每条约束能做到哪一步，全写成数据；通用启动器
// （`main/agentChat/acp/genericProfile.ts`，任务 12）按它生成启动声明，真名单在 P2b 的 `shared/acpAgents.ts`。
// 这个文件只管类型与校验：零 electron、纯函数（不读文件系统与环境）、只 import `agentIds.ts` 与 `acpTomlSubset.ts`（owned 的 .toml body 用同一份 TOML 子集判据，P2g）。
//
// 校验要在起进程之前挡住「数据写错了」：
//   · D4：注册表里的 npx 包绝不拿来下载执行。`exec` 只许指向本机已装好的程序（裸命令名）；启动器的名字、包管理器的
//     「下载并执行」子命令查的是整条命令行，不只 `bin`：`exec.args`、登录用的 `login.fallback.terminalArgs`、
//     查用量的 `usage.terminalArgs`（它们都会拼在 `exec.bin` 后面跑）也各查一遍；大小写、前后空格、Windows 后缀、路径、`sh -c` 里的整串命令都算；
//   · TAVO 不收 key：透传名单与隔离变量里不许有 EAS_*、不许有能往子进程里注入代码的变量，隔离变量不许碰 PATH / HOME。
// 报错是给开发者与日志看的中文短句（不上界面，所以不走词典），一次列出全部问题；**任何一条都不回显字段的值**
// （透传名单、启动参数里可能误写了密钥），只报字段路径与第几项。声明里多出来的未知字段不拒（以后加字段不会让旧数据失效）。
//
// `id` 在 P2a 是 `string`（放宽 `AgentId` 留 P2b）；校验里「不能和内置 agent 重名」用 `BUILTIN_AGENT_IDS`。
import { BUILTIN_AGENT_IDS } from './agentIds.ts'
import { isTomlSubsetText } from './acpTomlSubset.ts'

// ── 类型 ────────────────────────────────────────────────────────────────────

export type AcpLoginKind = 'agent' | 'terminal' | 'instructions' | 'terminal-then-agent'

export interface AcpLoginDecl {
  /** 键 = methodId，覆盖对方的分类 */
  methods?: Readonly<Record<string, AcpLoginKind>>
  /** 单独跑的登录参数（拼在 `exec.bin` 后面） */
  fallback?: { readonly terminalArgs: readonly string[] }
  /** 对方报哪些错算「还没设置好」：`code` 对得上且 `data` 里出现 `dataMatch`；每项至少给一个字段 */
  setupErrors?: readonly { readonly code?: number; readonly dataMatch?: string }[]
}

/** ACP 的 toolCall.kind 原词表（请示里的 kind；approvalPolicy 按它判读 / 搜索与角色限制） */
export type AcpToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
const TOOL_KIND: Readonly<Record<AcpToolKind, true>> = { read: true, edit: true, delete: true, move: true, search: true, execute: true, think: true, fetch: true, switch_mode: true, other: true }
const ASK_TOOL_NAME: Readonly<Record<NonNullable<AcpAgentDecl['askToolName']>, true>> = { server_tool: true, mcp__server__tool: true }
const ASK_TOOL_NAME_FROM: Readonly<Record<NonNullable<AcpAgentDecl['askToolNameFrom']>, true>> = { name: true, 'meta.toolName': true, title: true }
const MANAGED_FORMAT: Readonly<Record<AcpManagedFile['format'], true>> = { json: true, 'toml-block': true, owned: true }
const PRIVATE_REQUEST_BAD_PREFIX_RE = /^(?:session|fs|terminal|elicitation)\//i
const MANAGED_FILE_RE = /^[A-Za-z0-9._/-]+$/
const FORBID_KEY_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/

/** 请示里一个字段的位置（P2g 机制 2）：`toolCall` = 请示的 toolCall 对象，`request` = 请示的 params，`announced` = 同一 toolCallId 先到的 tool_call 通知。
 *  `path` 1 到 6 段，每段 `[A-Za-z0-9._-]+` */
export type AcpFieldRef = { readonly at: 'toolCall' | 'request' | 'announced'; readonly path: readonly string[] }

/**
 * 一份受管配置文件（P2f 起；P2g 加 `owned` 与 `passAs`）：`file` 相对 `isolation` 第一个变量指的目录（`home-ok` 下相对隔离出来的 HOME）；`body` 是我们这一段的原文；
 * `mustContain` 是读回时必须原样在块里的行（只给 toml-block，且必填；json 按语义读回、owned 逐字节读回，写了就是自相矛盾）；
 * `forbidOutside` 是块外不许出现的键路径（只给 toml-block，如 `hooks`、`workspace.require_trust`）：块外定义了它或它下面的任何东西 → 不写、这次不起。
 * `owned` = 整份文件归 TAVO（`file` 只许 `.json` / `.toml` / `.yaml`，`body` 按扩展名验；`.yaml` 只许 JSON 写法的对象）；`passAs` 只给 owned：把这份文件的绝对路径作为 `[arg, 路径]` 接在 `exec.args` 后面传
 */
export type AcpManagedFile = {
  readonly file: string
  readonly format: 'json' | 'toml-block' | 'owned'
  readonly body: string
  readonly mustContain?: readonly string[]
  readonly forbidOutside?: readonly string[]
  readonly passAs?: { readonly arg: string }
}

export type AcpConstraintKey = 'write' | 'shell' | 'imageGen' | 'mcpServers' | 'mcpTools' | 'paths'
export type AcpConstraintLevel = 'hard' | 'soft' | 'degraded' | 'unsupported'

export interface AcpAgentDecl {
  id: string
  registryId: string
  displayName: string
  icon: string
  exec: { bin: string; args: readonly string[] }
  docsUrl: string
  /**
   * env 型的两个补充（P2f）：`sameDir` = 几个变量都指同一个目录（第一个变量那份，Qwen 的配置与会话目录要在一起才续得上）；
   * `home` = 再把 HOME 也指到那个目录（Kimi 还照真家目录找 `~/.agents/AGENTS.md` 与 `~/.agents/skills`）。不写 = 各指各的、不碰 HOME
   */
  isolation: { kind: 'env'; vars: readonly string[]; sameDir?: true; home?: true } | { kind: 'xdg' } | { kind: 'home-ok' } | { kind: 'none' }
  credentialStore: 'file' | 'keychain' | 'unknown'
  envPassthrough: readonly string[]
  /** 基础环境里再剔掉的变量名前缀（P2f，大小写不分）：基础环境只按凭证形状减，`OPENAI_BASE_URL`、`KIMI_MODEL_*` 这类会改它连哪、用哪个模型的照样留着。
   *  起进程与登录终端都剔；`fixedEnv` 与隔离变量在剔完之后才加，不受影响。不写 = 不多剔 */
  envStrip?: readonly string[]
  /** 起它、登录它时一律带上的固定值（P2d）：关自动更新、关钥匙串、把它的默认规则改成「先问」。写在仓库里、谁都看得到，别放密钥 */
  fixedEnv?: Readonly<Record<string, string>>
  /**
   * 关了它的项目配置、连 AGENTS.md 也一起不读时（P2d）：启动时把项目规矩文件的绝对路径写进 `fixedEnv[env]` 那份 JSON 的 `key` 里
   * （一组路径；一份都没有就不写这个键）。`env` 必须是 `fixedEnv` 里值为 JSON 对象的那个，`key` 不能是里面已有的。
   */
  projectRules?: { readonly env: string; readonly key: string } | { readonly into: 'first-message' }
  /** 实测过的版本范围 `[min, below)`（P2d）：对方握手时报的版本不在里面就不开。`fixedEnv` 改的是它自己的配置写法，换一个大版本可能就不认了 */
  versions?: { readonly min: string; readonly below: string }
  systemPrompt: 'acp' | 'first-message' | { launchArg: string }
  configIds?: { model?: string; effort?: string }
  modelGrouping?: 'provider' | 'flat'
  askFirst?: { value: string; configId?: string }
  askingModes?: readonly string[]
  /** 它请示「搜索」时没带位置是什么意思（P2d）：`'cwd'` = 就在会话目录里搜，宿主审批按那个目录判。不写 = 不知道，照旧当「没说在哪」 */
  searchWithoutPath?: 'cwd'
  /** 它先报「开始执行」、紧接着才请示（P2d，OpenCode 次次如此）：「没先问就动手」改成做完了还没见过请示才算。不写 = 一报开始就算 */
  startsBeforeAsking?: true
  /** 它请示时，`toolCall.name` 带的就是它接下来按名去执行的那个工具，MCP 工具是 `<服务器>_<工具>`（P2d，OpenCode；填之前要核的是「请示与执行用同一个名字」）：
   *  摆卡片、只看不改的那几个据此免点（`acp/freeTools.ts`）。不写 = 不认名字，MCP 工具次次都问 */
  askToolName?: 'server_tool' | 'mcp__server__tool'
  /** 工具名在请示里的位置（P2f）。只和 `askToolName` 一起出现（和 P2g 的 `askToolFrom` 互斥）；不写 = 'name' */
  askToolNameFrom?: 'name' | 'meta.toolName' | 'title'
  /** 请示没有 kind 时按工具名推（P2f）；没列的算 other。只和 `askToolName`（或 P2g 的 `askToolFrom`）一起出现 */
  askKindFromName?: Readonly<Record<string, AcpToolKind>>
  /** 请示报 kind: 'other' 时也按 `askKindFromName` 推（P2g 放出 goose：它每次都报 other，角色限制拦不到改文件 / 跑命令）。
   *  只许 true；名字表里只许 edit / delete / move / execute —— 推出来的类别只会让角色多拦，不会进宿主的免点（只会更严） */
  askKindOverridesOther?: true
  /** 卡片标题里的对象改从请示的 `rawInput` 取（P2g 放出 goose：它自己拼的标题把超过 60 字的路径截成「…」）。
   *  取 path / file / command / query / url / uri / name / pattern / source 里第一个非空字符串，替换标题「 · 」后面那段；只管显示，不进审批判定。
   *  'announced-args'（放出 Kimi 前补「短命令卡」）：请示里的「Requesting approval to …」把命令 / 网址截成前 50 字加「…」、又不带 rawInput；
   *  完整参数在同一 toolCallId 请示之前报的 tool_call / tool_call_update 的文字内容（参数 JSON）里。只在截下的那段正好是参数里同一个键的开头时接回整段，
   *  对不上就原样；只管显示。只和 `askToolNameFrom: 'title'` 一起出现 */
  askTitleTarget?: 'rawInput' | 'announced-args'
  /** 请示没有 locations 时从 diff.path / 「Requesting approval to …」取（P2f）。只和 `askToolName`（或 P2g 的 `askToolFrom`）一起出现 */
  locationsFrom?: 'content'
  /** 每次开会话都发一次设模式并读回核对，不信报回的当前值（P2f）。要有 `askFirst` */
  askFirstAlways?: true
  /** 我们自己写的受管配置文件（P2f，每份的字段见 `AcpManagedFile`）。P2g 起可以是一份或一组（最多 4 份，`file` 不重复）；写一份对象的旧写法照旧合法、指纹不变。按顺序逐份写、逐份读回，任何一份不成 = 这次不起 */
  managedConfig?: AcpManagedFile | readonly AcpManagedFile[]
  /** 项目里有这些就不开（P2g 机制 1）：相对会话目录的路径，存在就不开；`{ path, jsonKey }` = 这份 JSON 存在且（解析不了或有这个点号键路径）就不开。
   *  最多 64 项；字符规则同 `autoReadFiles`。不写 = 不查 */
  refuseProjectPaths?: readonly (string | { readonly path: string; readonly jsonKey: string })[]
  /** 工具名从哪来（P2g 机制 2），和 `askToolName` / `askToolNameFrom` 互斥。`mcp.split` 在取到的 `name` 上拆，所以要有 `name`；
   *  结构化的 `{ server, tool }` 直接取。profile 里原样透传，换算成内部形状是 P2g 任务 3。不写 = 照旧（旧字段或不认名字） */
  askToolFrom?: {
    readonly name?: AcpFieldRef | 'title-prefix'
    readonly mcp?: { readonly split: 'server_tool' | 'mcp__server__tool' | 'server__tool' } | { readonly server: AcpFieldRef; readonly tool: AcpFieldRef }
  }
  /** 按确切的选项 id 选（P2g 机制 3）：两个都非空、不同；含 always / permanent / auto_run（大小写不分）的 id 校验就拒。不写 = 按 kind 找第一个 *_once */
  onceOptionIds?: { readonly allow: string; readonly reject: string }
  /** 配置项锁（P2g 机制 4）：最多 8 项、configId 不重复、值是非空字符串或布尔。不写 = 不锁 */
  configLocks?: readonly { readonly configId: string; readonly value: string | boolean }[]
  /** 认出名字就拒（P2g 机制 5）：一字不差或以 * 结尾的前缀，最多 64 项；要有 `askToolName` 或 `askToolFrom`（认不出名字时写它自相矛盾） */
  askDenyNames?: readonly string[]
  /** 握手时合进 `clientCapabilities._meta`（P2g 机制 7）：键带厂商命名空间（含 / 或 .）、纯 JSON、序列化后不超过 2048 字节 */
  clientCapabilitiesMeta?: Readonly<Record<string, unknown>>
  /** 对方的私有（非标准 ACP）请求怎么回（P2f）：方法名不许是 `session/*`、`fs/*`、`terminal/*`、`elicitation/*` */
  privateRequests?: Readonly<Record<string, { readonly reply: unknown } | { readonly originGated: { readonly accepted: unknown; readonly refused: unknown } }>>
  /** 对方回「忙」时重试（P2f） */
  busyRetry?: { readonly code: number; readonly dataCode: string; readonly maxTries: number }
  /** 对方的 elicitation 只接表单型（P2f） */
  elicitation?: 'form'
  /** 不放给用户的斜杠命令名（P2f）：不带 `/` 的小写命令名 */
  withheldSlash?: readonly string[]
  /** 它自己会把哪些文件读进给模型的话里（本计划裁定 12b）：相对会话目录及其上级各一级的路径（`AGENTS.md`、`.kimi-code/AGENTS.md`）。
   *  起进程前逐级查：有一份是指到所在目录之外的软链、或照规矩文件的判据（`ruleFileCheck`：真文件、`.md`、不碰密钥）不算数，就不开这次对话。只查不读 */
  autoReadFiles?: readonly string[]
  login?: AcpLoginDecl
  /** 不登录也能用，登录只是多出自己账号里的模型（OpenCode 自带免费模型）：选模型的弹层里据此给一行登录入口。不写 = 没登录就用不了，或不知道 */
  signInOptional?: true
  usage?: { terminalArgs?: readonly string[]; url?: string }
  constraints: Partial<Record<AcpConstraintKey, AcpConstraintLevel>>
  imageGenBlocked: boolean
  release: 'released' | 'unverified'
}

/** 校验结果：通过只有 `{ ok: true }`；不通过给出**全部**问题（不是第一个就停），每条一句中文，不含字段的值 */
export type AcpAgentDeclCheck = { ok: true } | { ok: false; errors: string[] }

// ── 环境变量名的规矩（声明校验用；登录环境 / 透传过滤也复用这两个判断）────────────────

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const EAS_ENV_RE = /^EAS_/i
/**
 * 能往子进程里注入代码、改它从哪加载模块 / 读哪份 rc 的变量：NODE_OPTIONS、NODE_PATH、ELECTRON_RUN_AS_NODE（node / electron 系）、
 * PYTHONPATH、PERL5OPT、RUBYOPT（脚本解释器）、BASH_ENV、ENV（sh 非交互时读的 rc）、ZDOTDIR、DYLD_*（macOS 动态链接器）、
 * LD_*（Linux 动态链接器）。大小写都算。
 * 前九个名字与 DYLD_ 前缀照 P1 探针启动器的同名名单抄的（那是开发机脚本，产品代码不 import 它；探针目录的测试钉着「它有的这里都有」），
 * `LD_*` 是产品侧多加的。代理变量（HTTP_PROXY 一类）不在其内：那是探针隔离模式自己的兜底，不是声明校验的事；用户走代理的话透传反而是需要的。
 * 最终评审 B 再补十个（只补产品侧这一份，探针那份不动；漂移测试是单向的「探针有的这里都有」）：PYTHONSTARTUP / PYTHONHOME / PYTHONINSPECT
 * （Python 启动时执行的脚本、换掉标准库、跑完进交互）、JAVA_TOOL_OPTIONS / _JAVA_OPTIONS / JDK_JAVA_OPTIONS（JVM 启动参数，能挂 -javaagent）、
 * GIT_SSH_COMMAND（git 起 ssh 时执行的整条命令）、PROMPT_COMMAND（bash 每次出提示前执行）、PERL5LIB / RUBYLIB（换掉模块搜索路径）。
 * `acpBaseEnv` 也用这个判断从基础环境里剔，所以它们同样不会从用户的 shell 环境漏给第三方 agent。
 */
const INJECTION_ENV_RE =
  /^(?:NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE|PYTHONPATH|PERL5OPT|RUBYOPT|BASH_ENV|ENV|ZDOTDIR|PYTHONSTARTUP|PYTHONHOME|PYTHONINSPECT|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|GIT_SSH_COMMAND|PROMPT_COMMAND|PERL5LIB|RUBYLIB)$|^(?:DYLD|LD)_/i
const PATH_OR_HOME_RE = /^(?:PATH|HOME)$/i
/** 固定值还多拒这些：程序从哪找、家目录在哪、四个 XDG 目录（子命令会继承，git / gh 就读不到用户自己的配置了） */
const SHELL_OWNED_RE = /^(?:PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|XDG_[A-Z0-9_]+)$/i
const PROXY_RE = /^(?:HTTP|HTTPS|ALL|NO|FTP)_PROXY$/i

/** 是不是 EAS_* 变量（大小写都算）：Eas-Term 自己的门票，任何声明、任何环境都不许给第三方 agent */
export function isEasEnvName(name: string): boolean {
  return EAS_ENV_RE.test(name)
}

/** 是不是能往子进程里注入代码的变量名（见上；大小写都算） */
export function isInjectionEnvName(name: string): boolean {
  return INJECTION_ENV_RE.test(name)
}

// ── 「现下载执行」的形状（D4 / M11）──────────────────────────────────────────

const LAUNCHER_NAMES = 'npx / uvx / bunx / pnpx / pipx / dnx / pkgx'
/**
 * 启动器的名字作为一个「词」出现（两侧是字符串边界或非字母数字）就算：`NPX`、`npx.cmd`、`/usr/local/bin/npx`、
 * `sh -c "cd x && npx y"`、`--runner=npx`、`npx-cli.js` 都中；`npxy`、`xnpx` 不中。宁可多拒，声明里没有合法理由出现这几个词。
 * `dnx`（.NET 10 的 `dotnet tool exec`）与 `pkgx` 是最终评审 B 补的
 */
const LAUNCHER_WORD_RE = /(?:^|[^a-z0-9])(?:npx|uvx|bunx|pnpx|pipx|dnx|pkgx)(?:[^a-z0-9]|$)/i
/**
 * 包管理器的「下载并执行」子命令：pnpm / yarn / bun 的 dlx 与 x，npm 的 exec 与 x（`npm x` 是 `npm exec` 的别名）；
 * 四家的 create 与 init（`npm init foo` = 现下载 `create-foo` 再跑）、deno 的 x（最终评审 B 补的）
 */
const PM_DOWNLOAD_SUBCOMMANDS: ReadonlyMap<string, readonly string[]> = new Map([
  ['pnpm', ['dlx', 'x', 'create', 'init']],
  ['yarn', ['dlx', 'x', 'create', 'init']],
  ['bun', ['dlx', 'x', 'create', 'init']],
  ['npm', ['exec', 'x', 'create', 'init']],
  ['deno', ['x']]
])
const PM_DOWNLOAD_NAMES = 'pnpm / yarn / bun 的 dlx 与 x，npm 的 exec 与 x，这四家的 create 与 init，deno 的 x'

const word = (w: string) => (x: string): boolean => x === w
/**
 * 别的「现下载执行」写法：这几个词按顺序出现（不要求紧挨着）就算（最终评审 B 补的）。uv run --with（临时装包再跑，`--with` 开头的都算：
 * `--with-requirements`、`--with-editable`）、go run（现拉模块，常写成 `x@latest`）、gem exec、nix run / nix shell、dotnet tool exec（dnx 的全称）
 */
const DOWNLOAD_SEQUENCES: ReadonlyArray<{ readonly name: string; readonly match: ReadonlyArray<(w: string) => boolean> }> = [
  { name: 'uv run --with', match: [word('uv'), word('run'), (x) => x.startsWith('--with')] },
  { name: 'go run', match: [word('go'), word('run')] },
  { name: 'gem exec', match: [word('gem'), word('exec')] },
  { name: 'nix run', match: [word('nix'), word('run')] },
  { name: 'nix shell', match: [word('nix'), word('shell')] },
  { name: 'dotnet tool exec', match: [word('dotnet'), word('tool'), word('exec')] }
]

/**
 * 不许作 `exec.bin` 的名字：通用运行时、包管理器、shell 与包装器（最终评审 B 的 I2，比继续补黑名单稳）。声明只该指向 agent 自己装好的程序，
 * 首批 12 家全都是；借这些名字起 agent 就等于留了「现下载 / 跑任意脚本」的口子。比较前去前后空格、转小写、去 Windows 可执行后缀；
 * 名字后面跟版本号的也算（`python3.11`、`pip3.12`、`node22`）。W2 复核补了版本管理器（mise / rtx / asdf / volta / fnm / nvm / proto）、
 * 多合一程序（busybox）、脚本解释器（osascript / awk / gawk / lua / tclsh / Rscript / pythonw）、包装器（arch / caffeinate / stdbuf / script）与 yarnpkg
 */
const GENERIC_BIN_RE =
  /^(?:npm|npx|pnpm|pnpx|yarn|yarnpkg|bun|bunx|deno|uv|uvx|pip|pip3|pipx|go|gem|nix|nix-shell|dnx|dotnet|pkgx|corepack|mise|rtx|asdf|volta|fnm|nvm|proto|node|nodejs|python|python2|python3|pythonw|py|perl|ruby|php|java|osascript|awk|gawk|lua|tclsh|rscript|sh|bash|zsh|dash|ksh|fish|csh|tcsh|busybox|env|cmd|powershell|pwsh|wsl|xargs|sudo|doas|nohup|time|exec|timeout|arch|caffeinate|stdbuf|script)(?:\d+(?:\.\d+)*)?$/
/** deno 的远程包写法：`npm:` / `jsr:`（任务说明点名的是 npm:），再加直接给网址（和探针的同名规则一致，都是现下载执行） */
const DENO_REMOTE_SPECIFIER_RE = /(?:^|[^a-z0-9])(?:npm|jsr|https?):/i
const WIN_EXE_EXT_RE = /\.(?:exe|cmd|bat|com|ps1)$/

/** 命令行里的「词」：转小写、按非 `[a-z0-9._:-]` 切开（空白、引号、路径分隔符、; & | = @ 都算分隔），再去掉 Windows 可执行后缀 */
function wordsOf(s: string): string[] {
  const words: string[] = []
  for (const piece of s.toLowerCase().split(/[^a-z0-9._:-]+/)) {
    let w = piece
    while (WIN_EXE_EXT_RE.test(w)) w = w.replace(WIN_EXE_EXT_RE, '')
    if (w !== '') words.push(w)
  }
  return words
}

/** 有没有「包管理器 … 它的下载子命令」：不要求紧挨着（`pnpm --silent dlx`），包管理器也可以藏在 env / corepack / sh -c 后面。线性扫一遍 */
function usesDownloadSubcommand(words: readonly string[]): boolean {
  const later = new Set<string>()
  for (let i = words.length - 1; i >= 0; i--) {
    const subs = PM_DOWNLOAD_SUBCOMMANDS.get(words[i])
    if (subs !== undefined && subs.some((s) => later.has(s))) return true
    later.add(words[i])
  }
  return false
}

// ── 通用小工具 ──────────────────────────────────────────────────────────────

/** 任何一个列表的上限。声明里的列表都是个位数，防的是病态输入（超长稀疏数组）把校验拖死 */
const MAX_LIST = 1000

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function nonEmptyStr(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== ''
}

/** 取值表：用 `Record<联合, true>` 写，联合少一个 / 多一个都编译不过，类型与运行时名单不会漂 */
function oneOf<T extends string>(table: Readonly<Record<T, true>>, v: unknown): v is T {
  return typeof v === 'string' && Object.hasOwn(table, v)
}

const nameList = (table: object): string => Object.keys(table).join(' / ')

const ISOLATION_KIND: Readonly<Record<AcpAgentDecl['isolation']['kind'], true>> = { env: true, xdg: true, 'home-ok': true, none: true }
const CREDENTIAL_STORE: Readonly<Record<AcpAgentDecl['credentialStore'], true>> = { file: true, keychain: true, unknown: true }
const SYSTEM_PROMPT_MODE: Readonly<Record<Extract<AcpAgentDecl['systemPrompt'], string>, true>> = { acp: true, 'first-message': true }
const MODEL_GROUPING: Readonly<Record<NonNullable<AcpAgentDecl['modelGrouping']>, true>> = { provider: true, flat: true }
const LOGIN_KIND: Readonly<Record<AcpLoginKind, true>> = { agent: true, terminal: true, instructions: true, 'terminal-then-agent': true }
const CONSTRAINT_KEY: Readonly<Record<AcpConstraintKey, true>> = { write: true, shell: true, imageGen: true, mcpServers: true, mcpTools: true, paths: true }
const CONSTRAINT_LEVEL: Readonly<Record<AcpConstraintLevel, true>> = { hard: true, soft: true, degraded: true, unsupported: true }
const RELEASE: Readonly<Record<AcpAgentDecl['release'], true>> = { released: true, unverified: true }

const ID_RE = /^[a-z][a-z0-9-]{1,31}$/
const BARE_BIN_RE = /^[A-Za-z0-9._-]+$/
const DOTS_ONLY_RE = /^\.+$/
/** 以 - 开头的单个参数：不含空白与控制字符 */
const LAUNCH_ARG_RE = /^-[^\s\p{Cc}]+$/u

interface Item {
  /** 在原数组里的下标（报错说「第几项」用） */
  readonly i: number
  readonly s: string
}

/** 取一个字符串数组的全部字符串项；不是数组 / 太长 / 有非字符串项都按条报错。返回的只含字符串项，下标是原下标 */
function stringItems(v: unknown, label: string, e: string[]): Item[] {
  if (!Array.isArray(v)) {
    e.push(`${label} 缺失或不是数组`)
    return []
  }
  if (v.length > MAX_LIST) {
    e.push(`${label} 太长（最多 ${MAX_LIST} 项）`)
    return []
  }
  const items: Item[] = []
  for (let i = 0; i < v.length; i++) {
    const it: unknown = v[i]
    if (typeof it === 'string') items.push({ i, s: it })
    else e.push(`${label} 第 ${i + 1} 项不是字符串`)
  }
  return items
}

// ── 各字段的校验 ────────────────────────────────────────────────────────────

function checkId(v: unknown, e: string[]): void {
  if (typeof v !== 'string') {
    e.push('id 缺失或不是字符串')
    return
  }
  if (!ID_RE.test(v)) e.push('id 只许小写字母、数字、连字符，以字母开头，长 2 到 32 位')
  else if ((BUILTIN_AGENT_IDS as readonly string[]).includes(v)) e.push('id 不能和内置 agent 重名')
}

function requireText(v: unknown, label: string, e: string[]): void {
  if (!nonEmptyStr(v)) e.push(`${label} 缺失或不是非空字符串`)
}

function checkHttpsUrl(v: unknown, label: string, e: string[]): void {
  if (typeof v !== 'string') {
    e.push(`${label} 缺失或不是字符串`)
    return
  }
  if (!v.startsWith('https://')) {
    e.push(`${label} 必须以 https:// 开头`)
    return
  }
  let host = ''
  try {
    host = new URL(v).hostname
  } catch {
    // 解析不了：下面按「不是合法的网址」报
  }
  if (host === '') e.push(`${label} 不是合法的网址`)
}

/**
 * 一条会拼在 `exec.bin` 后面跑的命令行（bin + 一组参数）有没有「现下载执行」的形状：
 * 参数里出现启动器的名字；整条命令行里有包管理器的下载子命令；有 deno run 加远程包（npm: 为主）；有 uv tool run（等同 uvx）。
 * `argsLabel` 用在「第几项」的报错里，`cmdLabel` 用在整条命令行的报错里。
 */
function checkCommandShape(argsLabel: string, cmdLabel: string, binText: string | null, items: readonly Item[], e: string[]): void {
  for (const { i, s } of items) {
    if (LAUNCHER_WORD_RE.test(s)) e.push(`${argsLabel} 第 ${i + 1} 项出现下载并执行的启动器（${LAUNCHER_NAMES}）`)
  }
  const words = [...(binText === null ? [] : wordsOf(binText)), ...items.flatMap((x) => wordsOf(x.s))]
  if (usesDownloadSubcommand(words)) e.push(`${cmdLabel} 里有包管理器的下载并执行子命令（${PM_DOWNLOAD_NAMES}）`)
  const deno = words.indexOf('deno')
  if (deno >= 0 && words.indexOf('run', deno + 1) >= 0 && items.some((x) => DENO_REMOTE_SPECIFIER_RE.test(x.s))) e.push(`${cmdLabel} 里有 deno run 加远程包（npm: / jsr: / 网址），现下载执行`)
  const uv = words.indexOf('uv')
  const uvTool = uv >= 0 ? words.indexOf('tool', uv + 1) : -1
  if (uvTool >= 0 && words.indexOf('run', uvTool + 1) >= 0) e.push(`${cmdLabel} 里有 uv tool run（等同 uvx，现下载执行）`)
  const seq = DOWNLOAD_SEQUENCES.find((s) => inOrder(words, s.match))
  if (seq) e.push(`${cmdLabel} 里有 ${seq.name}（现下载执行）`)
}

/** 这几个判断按顺序各命中一个词（不要求紧挨着）。贪心取最早的命中就够：早命中不会让后面的少一个可选位置。线性扫一遍 */
function inOrder(words: readonly string[], match: ReadonlyArray<(w: string) => boolean>): boolean {
  let at = 0
  for (const w of words) if (at < match.length && match[at](w)) at++
  return at === match.length
}

/** `exec.bin` 比较用的样子：去前后空格、转小写、去 Windows 可执行后缀与尾部的点 / 空白（可以叠着写：`npx.cmd.exe`、`npm.`、`python3.exe.`；
 *  Windows 会把文件名尾部的点和空格去掉，`npm.` 起的就是 npm —— W2 复核） */
function binBase(bin: string): string {
  let b = bin.trim().toLowerCase()
  while (WIN_EXE_EXT_RE.test(b) || /[.\s]$/.test(b)) b = b.replace(WIN_EXE_EXT_RE, '').replace(/[.\s]+$/, '')
  return b
}

/** 返回 `exec.bin`（是字符串才有），给登录 / 用量那两组参数当「接在哪个程序后面」用 */
function checkExec(v: unknown, e: string[]): string | null {
  if (!isObj(v)) {
    e.push('exec 缺失或不是对象（要 { bin, args }）')
    return null
  }
  const bin = v.bin
  let binText: string | null = null
  if (typeof bin !== 'string') {
    e.push('exec.bin 缺失或不是字符串')
  } else {
    binText = bin
    if (!BARE_BIN_RE.test(bin) || DOTS_ONLY_RE.test(bin)) e.push('exec.bin 只许是裸命令名（字母、数字、. _ -，不带路径分隔符与空白，也不是 . 或 ..）；程序在哪由 TAVO 按 PATH 去找')
    if (LAUNCHER_WORD_RE.test(bin)) e.push(`exec.bin 是下载并执行的启动器（${LAUNCHER_NAMES}）：声明只许指向本机已装好的 agent，不许现下载`)
    else if (GENERIC_BIN_RE.test(binBase(bin))) e.push('exec.bin 是通用的运行时 / 包管理器 / shell / 包装器（node、python、npm、go、sh、env、sudo 一类）：声明只许指向 agent 自己装好的程序，不许借它们现下载或跑脚本')
  }
  checkCommandShape('exec.args', 'exec', binText, stringItems(v.args, 'exec.args', e), e)
  return binText
}

/** 环境变量名的一组：返回其中合法的名字（原样，给重复 / 重叠检查用）。`isolation` 为真时再多拒 PATH / HOME */
function checkEnvNames(v: unknown, label: string, e: string[], isolation: boolean): string[] {
  const names: string[] = []
  for (const { i, s } of stringItems(v, label, e)) {
    const at = `${label} 第 ${i + 1} 项`
    if (!ENV_NAME_RE.test(s)) {
      e.push(`${at}不是合法的环境变量名（只许字母、数字、下划线，且不以数字开头）`)
      continue
    }
    if (isEasEnvName(s)) e.push(`${at}是 EAS_* 变量：这是宿主自己的门票，任何声明都不许给第三方 agent`)
    if (isInjectionEnvName(s)) e.push(`${at}是能往进程里注入代码的变量（NODE_OPTIONS、DYLD_*、LD_* 一类），不许写进声明`)
    if (isolation && PATH_OR_HOME_RE.test(s)) e.push(`${at}不能是 PATH 或 HOME（那是安全壳自己管的）`)
    names.push(s)
  }
  return names
}

const MAX_FIXED_ENV = 32
const MAX_FIXED_ENV_VALUE = 8192

/** 固定环境变量：名字照隔离那一组的规矩再收紧，值只许是有内容、有上限的文字。返回合法的名字（给重复检查用）；报错不带名字与值 */
function checkFixedEnv(v: unknown, e: string[]): string[] {
  if (v === undefined) return []
  if (!isObj(v)) {
    e.push('fixedEnv 必须是对象（{ 变量名: 值 }）')
    return []
  }
  const names = Object.keys(v)
  if (names.length > MAX_FIXED_ENV) {
    e.push(`fixedEnv 太长（最多 ${MAX_FIXED_ENV} 项）`)
    return []
  }
  const ok: string[] = []
  names.forEach((name, i) => {
    const at = `fixedEnv 第 ${i + 1} 项`
    const value = v[name]
    if (typeof value !== 'string' || value === '' || value.length > MAX_FIXED_ENV_VALUE || value.includes('\u0000')) {
      e.push(`${at}的值必须是非空文字，不含 NUL，最多 ${MAX_FIXED_ENV_VALUE} 个字符`)
    }
    if (!ENV_NAME_RE.test(name)) {
      e.push(`${at}不是合法的环境变量名（只许字母、数字、下划线，且不以数字开头）`)
      return
    }
    if (isEasEnvName(name)) e.push(`${at}是 EAS_* 变量：这是宿主自己的门票，任何声明都不许给第三方 agent`)
    if (isInjectionEnvName(name)) e.push(`${at}是能往进程里注入代码的变量（NODE_OPTIONS、DYLD_*、LD_* 一类），不许写进声明`)
    if (SHELL_OWNED_RE.test(name)) e.push(`${at}是安全壳自己管的（PATH、家目录、XDG 目录），不许写死`)
    if (PROXY_RE.test(name)) e.push(`${at}是代理变量：怎么上网由用户定，不许写死`)
    ok.push(name)
  })
  if (new Set(ok.map((n) => n.toUpperCase())).size !== ok.length) e.push('fixedEnv 里有重复的变量名（大小写不分）')
  return ok
}

/** 同一个变量不能既写死又隔离 / 透传：谁盖谁说不清 */
function checkFixedOverlap(fixed: readonly string[], isolated: readonly string[], passed: readonly string[], e: string[]): void {
  const upper = new Set(fixed.map((n) => n.toUpperCase()))
  if (isolated.some((n) => upper.has(n.toUpperCase()))) e.push('fixedEnv 与 isolation.vars 不能有同名变量（大小写不分）')
  if (passed.some((n) => upper.has(n.toUpperCase()))) e.push('fixedEnv 与 envPassthrough 不能有同名变量（大小写不分）')
}

/** 这段文字是不是一份 JSON 对象；不是（含解析不了、数组）→ null */
function jsonObject(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null
  try {
    const v: unknown = JSON.parse(text)
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

/** 项目规矩文件写进哪份固定配置的哪个键 */
function checkProjectRules(v: unknown, fixedEnv: unknown, e: string[]): void {
  if (v === undefined) return
  if (isObj(v) && Object.hasOwn(v, 'into')) {
    if (v.into !== 'first-message' || Object.keys(v).length !== 1) e.push('projectRules.into 只许是 first-message，且不能和 env / key 同时给')
    return
  }
  if (!isObj(v) || !nonEmptyStr(v.env) || typeof v.key !== 'string') {
    e.push('projectRules 必须是 { env, key } 或 { into: first-message }')
    return
  }
  const conf = isObj(fixedEnv) && Object.hasOwn(fixedEnv, v.env) ? jsonObject(fixedEnv[v.env]) : null
  if (!conf) e.push('projectRules.env 必须是 fixedEnv 里值为 JSON 对象的那个变量')
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(v.key)) e.push('projectRules.key 只许字母开头的字母、数字、下划线')
  else if (conf && Object.hasOwn(conf, v.key)) e.push('projectRules.key 在那份 JSON 里已经有了')
}

const VERSION_RE = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

/** `1.2.3` → 三个数；别的写法（含 `1.2.3-beta`、带 v）→ null */
export function parseAcpVersion(v: unknown): readonly [number, number, number] | null {
  const m = typeof v === 'string' ? VERSION_RE.exec(v) : null
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** a < b：三段按数字比 */
export function acpVersionBelow(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i]
  return false
}

function checkVersions(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('versions 必须是对象（{ min, below }）')
    return
  }
  const min = parseAcpVersion(v.min)
  const below = parseAcpVersion(v.below)
  if (!min) e.push('versions.min 必须是三段数字的版本号（如 2.4.3）')
  if (!below) e.push('versions.below 必须是三段数字的版本号（如 3.0.0）')
  if (min && below && !acpVersionBelow(min, below)) e.push('versions.min 必须小于 versions.below')
}

/** 前缀剔不得的：程序从哪找、家目录、语言、终端、临时目录、ssh 代理、代理（剔掉它们 agent 起的命令整个跑不起来或连不上网） */
const ESSENTIAL_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR', 'TEMP', 'TMP', 'SSH_AUTH_SOCK', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']
const ENV_PREFIX_RE = /^[A-Za-z][A-Za-z0-9_]{2,63}$/

/** 这个变量名落在 `envStrip` 的某个前缀里吗（大小写不分）。启动器剔基础环境、声明校验查透传名单共用 */
export function isEnvStripped(name: string, prefixes: readonly string[] | undefined): boolean {
  if (!prefixes?.length) return false
  const up = name.toUpperCase()
  return prefixes.some((p) => up.startsWith(p.toUpperCase()))
}

/** 基础环境再剔的前缀：至少三个字符、只许字母数字下划线；不许盖住 PATH / HOME 那几个必需的；透传名单里点名的不能又被剔掉 */
function checkEnvStrip(v: unknown, passed: readonly string[], e: string[]): void {
  if (v === undefined) return
  const ok: string[] = []
  for (const { i, s } of stringItems(v, 'envStrip', e)) {
    const at = `envStrip 第 ${i + 1} 项`
    if (!ENV_PREFIX_RE.test(s)) {
      e.push(`${at}必须是 3 到 64 个字符的变量名前缀（字母开头，只许字母、数字、下划线）`)
      continue
    }
    if (ESSENTIAL_ENV.some((n) => n.startsWith(s.toUpperCase()))) e.push(`${at}会剔掉 PATH、HOME、语言、终端、临时目录、代理这类必需的变量`)
    ok.push(s)
  }
  if (passed.some((n) => isEnvStripped(n, ok))) e.push('envPassthrough 里有被 envStrip 剔掉的变量：既要透传又要剔掉，互相矛盾')
}

/** 返回 `isolation.vars` 里合法的名字（kind 不是 env 时为空） */
function checkIsolation(v: unknown, e: string[]): string[] {
  if (!isObj(v)) {
    e.push('isolation 缺失或不是对象（要 { kind }）')
    return []
  }
  const kind = v.kind
  if (!oneOf(ISOLATION_KIND, kind)) {
    e.push(`isolation.kind 必须是 ${nameList(ISOLATION_KIND)} 之一`)
    return []
  }
  if (kind !== 'env') {
    if (v.vars !== undefined) e.push('isolation.vars 只能出现在 kind 为 env 的隔离里（别的 kind 写了它就是自相矛盾）')
    if (v.sameDir !== undefined || v.home !== undefined) e.push('isolation.sameDir / home 只能出现在 kind 为 env 的隔离里')
    return []
  }
  const vars = v.vars
  if (Array.isArray(vars) && vars.length === 0) e.push('isolation.vars 至少要有一个变量（kind 为 env 时）')
  if (v.sameDir !== undefined && v.sameDir !== true) e.push('isolation.sameDir 只许是 true（不是就别写）')
  else if (v.sameDir === true && !(Array.isArray(vars) && vars.length >= 2)) e.push('isolation.sameDir 要有至少两个变量（只有一个就不用写）')
  if (v.home !== undefined && v.home !== true) e.push('isolation.home 只许是 true（不是就别写）')
  return checkEnvNames(vars, 'isolation.vars', e, true)
}

/**
 * 同一个变量不能既要隔离又要透传（透传会把隔离指向的位置又换回用户真实的），各自也不许原样重复。
 * 各自内部按原样比（`HTTPS_PROXY` 与 `https_proxy` 在 POSIX 上是两个变量，走代理的用户两个都要透传）；
 * 隔离 × 透传按大小写不分比（Windows 的环境变量名不分大小写，往紧里走）。
 */
function checkRepeats(isolated: readonly string[], passed: readonly string[], e: string[]): void {
  if (new Set(isolated).size !== isolated.length) e.push('isolation.vars 里有重复的变量名')
  if (new Set(passed).size !== passed.length) e.push('envPassthrough 里有重复的变量名')
  const passedUpper = new Set(passed.map((n) => n.toUpperCase()))
  if (isolated.some((n) => passedUpper.has(n.toUpperCase()))) e.push('isolation.vars 与 envPassthrough 不能有同名变量（大小写不分）：同一个变量既要隔离又要透传，互相矛盾')
}

function checkSystemPrompt(v: unknown, e: string[]): void {
  if (oneOf(SYSTEM_PROMPT_MODE, v)) return
  if (!isObj(v)) {
    e.push(`systemPrompt 必须是 ${nameList(SYSTEM_PROMPT_MODE)}，或 { launchArg }`)
    return
  }
  const arg = v.launchArg
  if (typeof arg !== 'string' || !LAUNCH_ARG_RE.test(arg)) e.push('systemPrompt.launchArg 必须是以 - 开头的单个参数（如 --system-prompt），不含空白')
}

function checkOptionalText(v: unknown, label: string, e: string[]): void {
  if (v !== undefined && !nonEmptyStr(v)) e.push(`${label} 必须是非空字符串`)
}

function checkConfigIds(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('configIds 必须是对象（{ model?, effort? }）')
    return
  }
  checkOptionalText(v.model, 'configIds.model', e)
  checkOptionalText(v.effort, 'configIds.effort', e)
}

function checkAskFirst(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('askFirst 必须是对象（{ value, configId? }）')
    return
  }
  if (!nonEmptyStr(v.value)) e.push('askFirst.value 缺失或不是非空字符串')
  checkOptionalText(v.configId, 'askFirst.configId', e)
}

function checkAskingModes(v: unknown, e: string[]): void {
  if (v === undefined) return
  for (const { i, s } of stringItems(v, 'askingModes', e)) if (s.trim() === '') e.push(`askingModes 第 ${i + 1} 项必须是非空字符串`)
}

function checkLogin(v: unknown, execBin: string | null, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('login 必须是对象（{ methods?, fallback?, setupErrors? }）')
    return
  }
  const { methods, fallback, setupErrors } = v
  if (methods !== undefined) {
    if (!isObj(methods)) {
      e.push('login.methods 必须是「方法 id → 分类」的对象')
    } else {
      let n = 0
      for (const id of Object.keys(methods)) {
        n++
        if (id.trim() === '') e.push(`login.methods 第 ${n} 项的键（方法 id）是空的`)
        if (!oneOf(LOGIN_KIND, methods[id])) e.push(`login.methods 第 ${n} 项的分类必须是 ${nameList(LOGIN_KIND)} 之一`)
      }
    }
  }
  if (fallback !== undefined) {
    if (!isObj(fallback)) e.push('login.fallback 必须是对象（{ terminalArgs }）')
    else checkCommandShape('login.fallback.terminalArgs', 'login.fallback.terminalArgs', execBin, stringItems(fallback.terminalArgs, 'login.fallback.terminalArgs', e), e)
  }
  if (setupErrors !== undefined) {
    if (!Array.isArray(setupErrors)) {
      e.push('login.setupErrors 必须是数组')
    } else if (setupErrors.length > MAX_LIST) {
      e.push(`login.setupErrors 太长（最多 ${MAX_LIST} 项）`)
    } else {
      for (let i = 0; i < setupErrors.length; i++) {
        const entry: unknown = setupErrors[i]
        const at = `login.setupErrors 第 ${i + 1} 项`
        if (!isObj(entry)) {
          e.push(`${at}必须是对象（{ code?, dataMatch? }）`)
          continue
        }
        const { code, dataMatch } = entry
        if (code !== undefined && !(typeof code === 'number' && Number.isInteger(code))) e.push(`${at}的 code 必须是整数`)
        if (dataMatch !== undefined && !nonEmptyStr(dataMatch)) e.push(`${at}的 dataMatch 必须是非空字符串`)
        // 两个字段都不写的空条目会把所有报错都当成「还没设置好」
        if (code === undefined && dataMatch === undefined) e.push(`${at}至少要有 code 或 dataMatch 之一（空条目会把所有报错都当成「还没设置好」）`)
      }
    }
  }
}

function checkUsage(v: unknown, execBin: string | null, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('usage 必须是对象（{ terminalArgs?, url? }）')
    return
  }
  if (v.terminalArgs !== undefined) checkCommandShape('usage.terminalArgs', 'usage.terminalArgs', execBin, stringItems(v.terminalArgs, 'usage.terminalArgs', e), e)
  if (v.url !== undefined) checkHttpsUrl(v.url, 'usage.url', e)
}

function checkConstraints(v: unknown, e: string[]): void {
  if (!isObj(v)) {
    e.push('constraints 缺失或不是对象（一项都没声明就写 {}）')
    return
  }
  let n = 0
  for (const key of Object.keys(v)) {
    n++
    if (!oneOf(CONSTRAINT_KEY, key)) {
      e.push(`constraints 第 ${n} 个键不认识（只许 ${nameList(CONSTRAINT_KEY)}）`)
      continue
    }
    const level = v[key]
    if (level !== undefined && !oneOf(CONSTRAINT_LEVEL, level)) e.push(`constraints.${key} 必须是 ${nameList(CONSTRAINT_LEVEL)} 之一`)
  }
}

/** `askToolNameFrom` / `askKindFromName` / `locationsFrom` 都是「怎么认工具名」的补充：`askToolNameFrom` 只和 `askToolName` 一起出现；
 *  另两样对两种写法都能用，和 `askToolName` 或 P2g 的 `askToolFrom` 一起出现 */
function checkAskToolCompanions(d: Record<string, unknown>, e: string[]): void {
  const has = d.askToolName !== undefined
  const named = has || d.askToolFrom !== undefined
  if (d.askToolNameFrom !== undefined) {
    if (!oneOf(ASK_TOOL_NAME_FROM, d.askToolNameFrom)) e.push(`askToolNameFrom 只许是 ${nameList(ASK_TOOL_NAME_FROM)} 之一`)
    else if (!has) e.push('askToolNameFrom 要和 askToolName 一起给')
  }
  if (d.locationsFrom !== undefined) {
    if (d.locationsFrom !== 'content') e.push('locationsFrom 只许是 content（不知道就别写）')
    else if (!named) e.push('locationsFrom 要和 askToolName 或 askToolFrom 一起给')
  }
  const k = d.askKindFromName
  if (k !== undefined) {
    if (!isObj(k) || Array.isArray(k)) {
      e.push('askKindFromName 必须是「工具名 → 类别」的对象')
    } else {
      let n = 0
      for (const name of Object.keys(k)) {
        n++
        if (name.trim() === '') e.push(`askKindFromName 第 ${n} 项的键（工具名）是空的`)
        if (!oneOf(TOOL_KIND, k[name])) e.push(`askKindFromName 第 ${n} 项的类别必须是 ${nameList(TOOL_KIND)} 之一`)
      }
    }
    if (!named) e.push('askKindFromName 要和 askToolName 或 askToolFrom 一起给')
  }
  if (d.askTitleTarget !== undefined && d.askTitleTarget !== 'rawInput' && d.askTitleTarget !== 'announced-args') e.push('askTitleTarget 只许是 rawInput 或 announced-args（不知道就别写）')
  else if (d.askTitleTarget === 'announced-args' && d.askToolNameFrom !== 'title') e.push('askTitleTarget: announced-args 要和 askToolNameFrom: title 一起给（只接「Requesting approval to …」那句截掉的部分）')
  if (d.askKindOverridesOther !== undefined) {
    if (d.askKindOverridesOther !== true) e.push('askKindOverridesOther 只许是 true（不要就别写）')
    else if (k === undefined) e.push('askKindOverridesOther 要和 askKindFromName 一起给')
    else if (isObj(k) && !Array.isArray(k)) {
      const narrow = ['edit', 'delete', 'move', 'execute']
      for (const name of Object.keys(k)) if (!narrow.includes(k[name] as string)) e.push(`askKindOverridesOther 下 askKindFromName 只许 ${narrow.join(' / ')}（「${name}」是 ${String(k[name])}，会把 other 推成免点的类别）`)
    }
  }
}

const MAX_MANAGED_FILES = 4

/** 一份受管文件。`at` 是报错里的字段路径（一份 = `managedConfig`，一组里的第 i 份 = `managedConfig[i]`）。返回合法的 passAs 参数（给重名检查用） */
function checkManagedFile(v: unknown, at: string, execArgs: readonly string[], launchArg: string | null, e: string[]): string | null {
  if (!isObj(v)) {
    e.push(`${at} 必须是对象（{ file, format, body, mustContain?, forbidOutside?, passAs? }）`)
    return null
  }
  const f = v.file
  if (typeof f !== 'string' || f === '' || !MANAGED_FILE_RE.test(f) || f.startsWith('/') || f.split('/').some((p) => p === '' || /^\.+$/.test(p))) {
    e.push(`${at}.file 必须是相对路径：只许字母、数字、. _ - /，不许 .. 与全是点的段、不许绝对路径、不许空段`)
  }
  if (!oneOf(MANAGED_FORMAT, v.format)) e.push(`${at}.format 必须是 ${nameList(MANAGED_FORMAT)} 之一`)
  const owned = v.format === 'owned'
  // owned 整份归我们、按扩展名验 body：只认这三种（写盘读回逐字节比，但对方要读得懂）。
  // .yaml（P2g goose 的 permission.yaml）只许 JSON 写法的对象：JSON 本身就是合法 YAML，不引 YAML 解析器、校验只用 JSON.parse
  const ext = typeof f === 'string' ? (/\.json$/.test(f) ? 'json' : /\.toml$/.test(f) ? 'toml' : /\.yaml$/.test(f) ? 'yaml' : null) : null
  if (owned && typeof f === 'string' && ext === null) e.push(`${at}.file 在 owned 下只许 .json、.toml 或 .yaml（按扩展名验 body）`)
  if (!nonEmptyStr(v.body)) e.push(`${at}.body 缺失或不是非空字符串`)
  // toml-block：第一条有内容的行必须是表头，不然块里的裸键会落到块前面那张别人的表下
  else if (v.format === 'toml-block' && !/^\s*\[\[?[^\]]+\]\]?\s*(?:#.*)?$/.test(v.body.split('\n').find((l) => l.trim() !== '' && !l.trim().startsWith('#')) ?? '')) {
    e.push(`${at}.body 在 toml-block 下第一条有内容的行必须是表头（如 [permission]）`)
  } else if (owned && ext === 'json' && !jsonObject(v.body)) e.push(`${at}.body 在 owned 的 .json 下必须是一份 JSON 对象`)
  else if (owned && ext === 'yaml' && !jsonObject(v.body)) e.push(`${at}.body 在 owned 的 .yaml 下必须是一份 JSON 写法的对象（JSON 本身是合法 YAML）`)
  else if (owned && ext === 'toml' && !isTomlSubsetText(v.body)) e.push(`${at}.body 在 owned 的 .toml 下必须落在受管配置认的 TOML 子集里、结构合法`)
  const must = v.mustContain
  // json 按语义读回、owned 逐字节读回，都不看 mustContain：写了也不生效，不许写；toml-block 靠它读回，必填
  if (v.format === 'json' || owned) {
    if (must !== undefined) e.push(`${at}.mustContain 只给 toml-block（json 按语义读回、owned 逐字节读回，写了不生效）`)
  } else if (!Array.isArray(must) || must.length === 0) e.push(`${at}.mustContain 必须是非空数组`)
  else if (must.length > MAX_LIST) e.push(`${at}.mustContain 太长（最多 ${MAX_LIST} 项）`)
  else if (must.some((m) => !nonEmptyStr(m))) e.push(`${at}.mustContain 每一项都必须是非空字符串`)
  const forbid = v.forbidOutside
  if (forbid !== undefined) {
    if (v.format !== 'toml-block') e.push(`${at}.forbidOutside 只给 toml-block`)
    else if (!Array.isArray(forbid) || forbid.length === 0) e.push(`${at}.forbidOutside 必须是非空数组（不需要就别写）`)
    else if (forbid.length > MAX_LIST) e.push(`${at}.forbidOutside 太长（最多 ${MAX_LIST} 项）`)
    else if (forbid.some((k) => typeof k !== 'string' || !FORBID_KEY_RE.test(k))) e.push(`${at}.forbidOutside 每一项都必须是裸键点号路径（如 hooks、workspace.require_trust）`)
    else if (new Set(forbid).size !== forbid.length) e.push(`${at}.forbidOutside 里有重复的键路径`)
  }
  const pass = v.passAs
  if (pass === undefined) return null
  // 合并写的文件里有别人的内容，不该当参数指给它
  if (!owned) {
    e.push(`${at}.passAs 只给 owned（合并写的文件里有别人的内容，不当参数传）`)
    return null
  }
  if (!isObj(pass) || typeof pass.arg !== 'string' || !LAUNCH_ARG_RE.test(pass.arg)) {
    e.push(`${at}.passAs 必须是 { arg }，arg 是以 - 开头的单个参数（如 --settings），不含空白`)
    return null
  }
  // `--settings x` 与合写的 `--settings=x` 都算已有
  const arg = pass.arg
  if (execArgs.some((a) => a === arg || a.startsWith(`${arg}=`))) {
    e.push(`${at}.passAs 的参数在 exec.args 里已经有了（同一个参数给两次，谁赢说不清）`)
    return null
  }
  if (launchArg !== null && arg === launchArg) {
    e.push(`${at}.passAs 的参数和 systemPrompt.launchArg 同名（同一个参数给两次，谁赢说不清）`)
    return null
  }
  return arg
}

/** 受管配置：一份对象（P2f 的写法），或一组 1 到 4 份、file 不重复（P2g） */
function checkManagedConfig(v: unknown, isolation: unknown, exec: unknown, systemPrompt: unknown, e: string[]): void {
  if (v === undefined) return
  const execArgs = isObj(exec) && Array.isArray(exec.args) && exec.args.length <= MAX_LIST ? exec.args.filter((x): x is string => typeof x === 'string') : []
  const launchArg = isObj(systemPrompt) && typeof systemPrompt.launchArg === 'string' ? systemPrompt.launchArg : null
  if (Array.isArray(v)) {
    if (v.length === 0 || v.length > MAX_MANAGED_FILES) {
      e.push(`managedConfig 是一组时要有 1 到 ${MAX_MANAGED_FILES} 份`)
      return
    }
    const args: string[] = []
    for (let i = 0; i < v.length; i++) {
      const arg = checkManagedFile(v[i], `managedConfig[${i}]`, execArgs, launchArg, e)
      if (arg !== null) args.push(arg)
    }
    const files = v.map((x: unknown) => (isObj(x) && typeof x.file === 'string' ? x.file : null)).filter((x): x is string => x !== null)
    if (new Set(files).size !== files.length) e.push('managedConfig 里有重复的 file（同一份写两次，谁赢说不清）')
    if (new Set(args).size !== args.length) e.push('managedConfig 里有两份的 passAs 是同一个参数')
  } else if (!isObj(v)) {
    e.push('managedConfig 必须是对象（{ file, format, body, mustContain?, forbidOutside?, passAs? }）或 1 到 4 份这样的对象')
    return
  } else checkManagedFile(v, 'managedConfig', execArgs, launchArg, e)
  // 文件放在隔离目录里：env → 第一个隔离变量指的目录；home-ok → 隔离出来的 HOME（P2g 机制 8，给 AGY）。xdg / none 没有「那个目录」
  const envIso = isObj(isolation) && isolation.kind === 'env' && Array.isArray(isolation.vars) && isolation.vars.length > 0
  const homeIso = isObj(isolation) && isolation.kind === 'home-ok'
  if (!envIso && !homeIso) e.push('managedConfig 要和 isolation 为 env 或 home-ok 一起给（file 相对第一个隔离变量指的目录，或隔离出来的 HOME）')
}

const MAX_REFUSE_PATHS = 64
const REL_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/
const relPathOk = (s: string): boolean => REL_PATH_RE.test(s) && !s.split('/').some((seg) => seg === '.' || seg === '..')

/** 项目里有就不开的路径：相对路径（规则同 autoReadFiles），或 { path, jsonKey }（jsonKey 是裸键点号路径） */
function checkRefuseProjectPaths(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!Array.isArray(v)) {
    e.push('refuseProjectPaths 必须是数组')
    return
  }
  if (v.length > MAX_REFUSE_PATHS) {
    e.push(`refuseProjectPaths 太长（最多 ${MAX_REFUSE_PATHS} 项）`)
    return
  }
  for (let i = 0; i < v.length; i++) {
    const it: unknown = v[i]
    const at = `refuseProjectPaths 第 ${i + 1} 项`
    if (typeof it === 'string') {
      if (!relPathOk(it)) e.push(`${at}必须是相对路径（字母、数字、. _ - 与 /，不许 . 或 .. 段）`)
    } else if (!isObj(it) || typeof it.path !== 'string' || typeof it.jsonKey !== 'string') {
      e.push(`${at}必须是路径字符串，或 { path, jsonKey }`)
    } else {
      if (!relPathOk(it.path)) e.push(`${at}的 path 必须是相对路径（字母、数字、. _ - 与 /，不许 . 或 .. 段）`)
      if (!FORBID_KEY_RE.test(it.jsonKey)) e.push(`${at}的 jsonKey 必须是裸键点号路径（如 cline.plugins）`)
    }
  }
}

const FIELD_AT: Readonly<Record<AcpFieldRef['at'], true>> = { toolCall: true, request: true, announced: true }
const MCP_SPLIT: Readonly<Record<'server_tool' | 'mcp__server__tool' | 'server__tool', true>> = { server_tool: true, mcp__server__tool: true, server__tool: true }
const FIELD_SEG_RE = /^[A-Za-z0-9._-]+$/

function fieldRefOk(v: unknown): boolean {
  return isObj(v) && oneOf(FIELD_AT, v.at) && Array.isArray(v.path) && v.path.length >= 1 && v.path.length <= 6 && v.path.every((p) => typeof p === 'string' && FIELD_SEG_RE.test(p))
}
const FIELD_REF_RULE = `{ at, path }（at 是 ${nameList(FIELD_AT)} 之一，path 1 到 6 段、每段只许字母、数字、. _ -）`

/** 工具名从哪来（P2g）：和旧的 askToolName / askToolNameFrom 互斥 */
function checkAskToolFrom(d: Record<string, unknown>, e: string[]): void {
  const v = d.askToolFrom
  if (v === undefined) return
  if (d.askToolName !== undefined || d.askToolNameFrom !== undefined) e.push('askToolFrom 不能和 askToolName / askToolNameFrom 一起给（说不清以哪个为准）')
  if (!isObj(v)) {
    e.push('askToolFrom 必须是对象（{ name?, mcp? }）')
    return
  }
  if (v.name === undefined && v.mcp === undefined) e.push('askToolFrom 至少要有 name 或 mcp（都不写就别写这个字段）')
  if (v.name !== undefined && v.name !== 'title-prefix' && !fieldRefOk(v.name)) e.push(`askToolFrom.name 只许是 title-prefix 或 ${FIELD_REF_RULE}`)
  const m = v.mcp
  if (m === undefined) return
  if (!isObj(m)) {
    e.push('askToolFrom.mcp 必须是 { split } 或 { server, tool }')
    return
  }
  const split = Object.hasOwn(m, 'split')
  const structured = Object.hasOwn(m, 'server') || Object.hasOwn(m, 'tool')
  if (split === structured) e.push('askToolFrom.mcp 必须且只能给 split 或 { server, tool } 之一')
  else if (split) {
    if (!oneOf(MCP_SPLIT, m.split)) e.push(`askToolFrom.mcp.split 必须是 ${nameList(MCP_SPLIT)} 之一`)
    // 拆的是已经取到的名字：没有 name 就没东西可拆
    else if (v.name === undefined) e.push('askToolFrom.mcp.split 要和 askToolFrom.name 一起给（拆的是取到的名字）')
  } else if (!fieldRefOk(m.server) || !fieldRefOk(m.tool)) e.push(`askToolFrom.mcp 的 server 与 tool 都必须是 ${FIELD_REF_RULE}`)
}

/** 会替用户永久放行的说法（含 auto-run / autorun / AUTO_RUN / auto run 等变体）。运行时 `genericProtocol.ts` 用同一条 */
export const ONCE_FORBIDDEN_RE = /always|permanent|auto[-_\s]?run/i

function checkOnceOptionIds(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v) || !nonEmptyStr(v.allow) || !nonEmptyStr(v.reject)) {
    e.push('onceOptionIds 必须是 { allow, reject }，两个都是非空字符串')
    return
  }
  if (v.allow === v.reject) e.push('onceOptionIds 的 allow 与 reject 不能相同')
  if (ONCE_FORBIDDEN_RE.test(v.allow) || ONCE_FORBIDDEN_RE.test(v.reject)) e.push('onceOptionIds 不能指向含 always / permanent / auto_run 的选项（会替用户永久放行）')
}

const MAX_CONFIG_LOCKS = 8

function checkConfigLocks(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!Array.isArray(v)) {
    e.push('configLocks 必须是数组')
    return
  }
  if (v.length > MAX_CONFIG_LOCKS) {
    e.push(`configLocks 太长（最多 ${MAX_CONFIG_LOCKS} 项）`)
    return
  }
  const ids: string[] = []
  for (let i = 0; i < v.length; i++) {
    const it: unknown = v[i]
    const at = `configLocks 第 ${i + 1} 项`
    if (!isObj(it)) {
      e.push(`${at}必须是 { configId, value }`)
      continue
    }
    if (!nonEmptyStr(it.configId)) e.push(`${at}的 configId 缺失或不是非空字符串`)
    else ids.push(it.configId)
    if (!(typeof it.value === 'boolean' || nonEmptyStr(it.value))) e.push(`${at}的 value 只许是非空字符串或布尔值`)
  }
  if (new Set(ids).size !== ids.length) e.push('configLocks 里有重复的 configId')
}

const MAX_DENY_NAMES = 64
const DENY_NAME_RE = /^[A-Za-z0-9_.-]+\*?$/

function checkAskDenyNames(d: Record<string, unknown>, e: string[]): void {
  const v = d.askDenyNames
  if (v === undefined) return
  if (Array.isArray(v) && v.length > MAX_DENY_NAMES) e.push(`askDenyNames 太长（最多 ${MAX_DENY_NAMES} 项）`)
  else for (const { i, s } of stringItems(v, 'askDenyNames', e)) if (!DENY_NAME_RE.test(s)) e.push(`askDenyNames 第 ${i + 1} 项必须是工具名（字母、数字、_ . -），可以以一个 * 结尾表示前缀`)
  // 名字认不出时这个字段永远不生效：写了就是自相矛盾
  if (d.askToolName === undefined && d.askToolFrom === undefined) e.push('askDenyNames 要和 askToolName 或 askToolFrom 一起给（认不出名字就拒不了）')
}

const MAX_META_BYTES = 2048

/** 纯 JSON 值：null、布尔、有限数、字符串、数组、普通对象；深度有限（序列化已过、不会有环） */
function plainJson(v: unknown, depth: number): boolean {
  if (depth > 32) return false
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return true
  if (typeof v === 'number') return Number.isFinite(v)
  if (Array.isArray(v)) return v.every((x) => plainJson(x, depth + 1))
  if (typeof v !== 'object') return false
  const proto: unknown = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return false
  return Object.values(v).every((x) => plainJson(x, depth + 1))
}

function checkClientCapabilitiesMeta(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v) || !plainJson(v, 0)) {
    e.push('clientCapabilitiesMeta 必须是纯 JSON 的对象（不许函数、undefined、NaN、类实例）')
    return
  }
  const keys = Object.keys(v)
  if (keys.length === 0) e.push('clientCapabilitiesMeta 至少要有一个键（不需要就别写）')
  if (keys.some((k) => !k.includes('/') && !k.includes('.'))) e.push('clientCapabilitiesMeta 的每个键都要带厂商命名空间（含 / 或 .，如 github.com/copilot）')
  let bytes = Infinity
  try {
    bytes = new TextEncoder().encode(JSON.stringify(v)).length
  } catch {
    // 序列化不了（环）：按超长报
  }
  if (bytes > MAX_META_BYTES) e.push(`clientCapabilitiesMeta 序列化后不能超过 ${MAX_META_BYTES} 字节`)
}

function checkPrivateRequests(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v) || Array.isArray(v)) {
    e.push('privateRequests 必须是「方法名 → 回法」的对象')
    return
  }
  let n = 0
  for (const method of Object.keys(v)) {
    n++
    const at = `privateRequests 第 ${n} 项`
    if (method.trim() === '' || method !== method.trim() || PRIVATE_REQUEST_BAD_PREFIX_RE.test(method)) e.push(`${at}的方法名不能是空的、不带首尾空白，也不能是标准 ACP 方法（session/*、fs/*、terminal/*、elicitation/*）`)
    const r = v[method]
    if (!isObj(r)) {
      e.push(`${at}必须是 { reply } 或 { originGated: { accepted, refused } }`)
      continue
    }
    const hasReply = Object.hasOwn(r, 'reply')
    const gate = r.originGated
    if (hasReply === (gate !== undefined)) e.push(`${at}必须且只能给 reply 或 originGated 之一`)
    else if (gate !== undefined && !(isObj(gate) && Object.hasOwn(gate, 'accepted') && Object.hasOwn(gate, 'refused'))) e.push(`${at}的 originGated 必须是 { accepted, refused }`)
  }
}

function checkBusyRetry(v: unknown, e: string[]): void {
  if (v === undefined) return
  if (!isObj(v)) {
    e.push('busyRetry 必须是对象（{ code, dataCode, maxTries }）')
    return
  }
  if (typeof v.code !== 'number' || !Number.isInteger(v.code)) e.push('busyRetry.code 必须是整数')
  if (!nonEmptyStr(v.dataCode)) e.push('busyRetry.dataCode 缺失或不是非空字符串')
  if (typeof v.maxTries !== 'number' || !Number.isInteger(v.maxTries) || v.maxTries < 1 || v.maxTries > 10) e.push('busyRetry.maxTries 必须是 1 到 10 的整数')
}

function checkWithheldSlash(v: unknown, e: string[]): void {
  if (v === undefined) return
  for (const { i, s } of stringItems(v, 'withheldSlash', e)) if (!/^[a-z0-9][a-z0-9_-]*$/.test(s)) e.push(`withheldSlash 第 ${i + 1} 项必须是不带 / 的小写命令名`)
}

function checkAutoReadFiles(v: unknown, e: string[]): void {
  if (v === undefined) return
  for (const { i, s } of stringItems(v, 'autoReadFiles', e)) {
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(s) || s.split('/').some((seg) => seg === '.' || seg === '..')) e.push(`autoReadFiles 第 ${i + 1} 项必须是相对路径（字母、数字、. _ - 与 /，不许 . 或 .. 段）`)
  }
}

function checkDecl(d: unknown, e: string[]): void {
  if (!isObj(d)) {
    e.push('声明必须是一个对象')
    return
  }
  checkId(d.id, e)
  requireText(d.registryId, 'registryId', e)
  requireText(d.displayName, 'displayName', e)
  requireText(d.icon, 'icon', e)
  const execBin = checkExec(d.exec, e)
  checkHttpsUrl(d.docsUrl, 'docsUrl', e)
  const isolated = checkIsolation(d.isolation, e)
  if (!oneOf(CREDENTIAL_STORE, d.credentialStore)) e.push(`credentialStore 缺失或不是 ${nameList(CREDENTIAL_STORE)} 之一`)
  const passed = checkEnvNames(d.envPassthrough, 'envPassthrough', e, false)
  checkRepeats(isolated, passed, e)
  checkEnvStrip(d.envStrip, passed, e)
  checkFixedOverlap(checkFixedEnv(d.fixedEnv, e), isolated, passed, e)
  checkProjectRules(d.projectRules, d.fixedEnv, e)
  checkVersions(d.versions, e)
  checkSystemPrompt(d.systemPrompt, e)
  // 规矩并进首条消息是借系统提示那条通道走的（transport 拼在系统提示后面）；系统提示走启动参数的不经首条，规矩会被悄悄丢掉（P2f 修复轮 1）
  if (isObj(d.projectRules) && Object.hasOwn(d.projectRules, 'into') && isObj(d.systemPrompt)) e.push('projectRules.into first-message 不能和 systemPrompt.launchArg 一起用（规矩会送不到）')
  checkConfigIds(d.configIds, e)
  if (d.modelGrouping !== undefined && !oneOf(MODEL_GROUPING, d.modelGrouping)) e.push(`modelGrouping 必须是 ${nameList(MODEL_GROUPING)} 之一`)
  checkAskFirst(d.askFirst, e)
  checkAskingModes(d.askingModes, e)
  // 声明了「先问」就必须说清哪些模式算先问：没给的话对方中途把模式切走，transport 一概不判（最终评审 B 的 Minor 2）。元素本身由上一行查
  if (d.askFirst !== undefined && !(Array.isArray(d.askingModes) && d.askingModes.length > 0)) e.push('askFirst 要和非空的 askingModes 一起给（不给的话对方中途切走模式时发现不了）')
  // 要设过去的那个模式自己也得算「先问」，不然刚设上就被当成被切走
  else if (isObj(d.askFirst) && nonEmptyStr(d.askFirst.value) && Array.isArray(d.askingModes) && !d.askingModes.includes(d.askFirst.value)) e.push('askingModes 要包含 askFirst.value')
  if (d.searchWithoutPath !== undefined && d.searchWithoutPath !== 'cwd') e.push('searchWithoutPath 只许是 cwd（不知道就别写）')
  if (d.startsBeforeAsking !== undefined && d.startsBeforeAsking !== true) e.push('startsBeforeAsking 只许是 true（不是就别写）')
  if (d.askToolName !== undefined && !oneOf(ASK_TOOL_NAME, d.askToolName)) e.push('askToolName 只许是 server_tool 或 mcp__server__tool（不知道就别写）')
  checkAskToolCompanions(d, e)
  checkAskToolFrom(d, e)
  checkAskDenyNames(d, e)
  checkOnceOptionIds(d.onceOptionIds, e)
  checkConfigLocks(d.configLocks, e)
  checkRefuseProjectPaths(d.refuseProjectPaths, e)
  checkClientCapabilitiesMeta(d.clientCapabilitiesMeta, e)
  if (d.askFirstAlways !== undefined && d.askFirstAlways !== true) e.push('askFirstAlways 只许是 true（不是就别写）')
  else if (d.askFirstAlways === true && d.askFirst === undefined) e.push('askFirstAlways 要和 askFirst 一起给')
  checkManagedConfig(d.managedConfig, d.isolation, d.exec, d.systemPrompt, e)
  checkPrivateRequests(d.privateRequests, e)
  checkBusyRetry(d.busyRetry, e)
  if (d.elicitation !== undefined && d.elicitation !== 'form') e.push('elicitation 只许是 form（不知道就别写）')
  checkWithheldSlash(d.withheldSlash, e)
  checkAutoReadFiles(d.autoReadFiles, e)
  if (d.signInOptional !== undefined && d.signInOptional !== true) e.push('signInOptional 只许是 true（不是就别写）')
  checkLogin(d.login, execBin, e)
  checkUsage(d.usage, execBin, e)
  checkConstraints(d.constraints, e)
  if (typeof d.imageGenBlocked !== 'boolean') e.push('imageGenBlocked 缺失或不是布尔值')
  if (!oneOf(RELEASE, d.release)) e.push(`release 缺失或不是 ${nameList(RELEASE)} 之一`)
}

/**
 * 校验一份 ACP agent 数据声明。对任何输入（null、数字、数组、缺字段、字段类型错、读字段会抛错的对象）都不抛错；
 * 不合格就返回全部问题，每条一句中文，不回显字段的值。纯函数，不读文件系统、不读环境。
 */
export function validateAcpAgentDecl(d: unknown): AcpAgentDeclCheck {
  const errors: string[] = []
  try {
    checkDecl(d, errors)
  } catch {
    // 读字段本身抛了错（getter / Proxy 之类）：当坏输入处理，不往外抛
    errors.push('声明读不出来（读取字段时出错），请给纯数据对象')
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}
