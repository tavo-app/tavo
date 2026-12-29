// 角色能力意图 → 三个 harness 各自的参数。**纯函数、零依赖、node --test 裸跑。**
//
// 一条硬规矩：报告是绑定的副产物。每往某家的参数里放一样东西，就 push 一条 BindingLine；
// 编辑器里那段「粒度差异」将来从这里渲染，不再手写 —— 手写的说明已经落后过代码一次
//（编辑器曾写「Codex 没有工具级开关」，而 2026-09-05 实测 --disable shell_tool 真能摘掉 shell）。
import type { HarnessId, RoleCaps, RoleRaw } from './types'
import type { I18nKey } from './i18n/index.ts'
import type { AcpAgentDecl, AcpConstraintKey } from './acpAgentDecl.ts'
import { tm } from './i18n/current.ts'
import { BUILTIN_AGENT_IDS, isBuiltinAgentId, sessionAgentIds, type AgentId, type BuiltinAgentId } from './agentIds.ts'
import { acpDecl } from './acpAgents.ts'

export type Enforcement = 'hard' | 'soft' | 'degraded' | 'unsupported'
export type CapKey = 'write' | 'shell' | 'imageGen' | 'mcpServers' | 'mcpTools' | 'raw' | 'paths'

export interface BindingLine {
  cap: CapKey
  level: Enforcement
  /** 给人看的一句话：落成了什么参数、附注 */
  how: string
  /** 界面显示用的分段（按语言取词典）。**`how` 恒为中文、会写进发给 AI 的角色章程（roleCharter.ts），
   *  不要拿去显示；界面用 `howText(line)`。** 没有 ui 的行（纯命令行参数）显示时直接用 how。 */
  ui?: HowPart[]
}

export interface HowPart {
  key?: I18nKey
  params?: Record<string, string | number>
  /** 无 key 时的字面文本（纯参数，不需要翻译） */
  text?: string
}

export interface RoleBounds {
  caps?: RoleCaps
  raw?: RoleRaw
}

export interface BindingContext {
  /** 本机实际配置的 MCP server 名。Codex 对不存在的名字会拒绝启动，所以有清单就按它过滤；
   *  通配 → server 名的降级匹配也靠它。不给 = 不过滤（调用方自己负责）。 */
  knownMcpServers?: readonly string[]
  /** Codex 的配置目录（`CODEX_HOME` 或 `~/.codex`），由调用方算好传入 ——
   *  纯函数不读环境变量、不摸文件系统。摘系统 skill 要拼它的绝对路径（见 imageGen 分支）；
   *  不给就摘不掉，档位维持 degraded。渲染层的 NewChatRoleCards / CanvasRoleEditor 现在经 IPC
   *  `agent:codexHome` 也拿得到；原来拿不到的只有终端命令条 `CanvasAgentBar` 那条路，2026-12-15 已删。 */
  codexHome?: string
  /** 阶段三第三项：**这条路径会附 Claude 的 PreToolUse 写守卫**（`--settings` 附
   *  `eas-write-guard.mjs`，补 `--disallowedTools` 挡不住 Bash 的洞）。由调用方声明，
   *  纯函数自己判断不了「这次真的会不会附」——那要看 `session.ts` 起会话时算出的
   *  `writeGuardSettings` 是否非空，`bindRole` 拿不到、也不该拿到那个决定过程。
   *
   *  两条路径的取值不同：对话会话（`AgentChatView` 经 `adapters/claude.ts`）传
   *  `!!opts.writeGuardSettings`，与这次真实拼出来的 `--settings` 是否存在保持一致；
   *  已删除的终端命令条（`CanvasAgentBar`，2026-09-03 下线、2026-12-15 删文件）当年从不走
   *  `--settings` 这条机制，固定传 `false`（或不传，效果一样）——它拼命令是给用户在
   *  终端里自己跑的裸 `claude` 调用，没有任何东西会给它生成/附加这份 `--settings` 文件。
   *  渲染层的 `NewChatRoleCards` / `CanvasRoleEditor` 展示的是"如果开对话会话会怎样"的预览，
   *  按对话会话的口径传 `true`。 */
  claudeWriteGuard?: boolean
  /** 会话目录（只给 `caps.paths` 用）：Codex 要判「只读库是不是落在可写根里」。不给 = 判不了，那一格退 degraded。 */
  cwd?: string
  /** Codex 这次实际选的沙箱档（`StartOpts.sandbox`，缺省 = adapter 的 workspace-write）。只给 `caps.paths` 用。 */
  codexSandbox?: string
  /** ACP agent 的数据声明（P2b 任务 7）：`kind` 不是内置三家时，声明取 `ctx.acpDecl ?? acpDecl(kind)`（测试声明 / 通用启动声明经这里传进来，
   *  不在静态表里也认得）。有声明 → ACP 分支；都没有 → 每条点亮的约束 unsupported。内置三家不看它 */
  acpDecl?: AcpAgentDecl
}

/** ACP agent 的审批里 TAVO 替它拒的几类（`session/request_permission` 的 `toolCall.kind`，交给 `acp/approvalPolicy.ts` 判 `deny-role`） */
export type AcpDenyKind = 'edit' | 'delete' | 'move' | 'execute'

/** Claude 写守卫按路径模式的名单项（与 resources/agent-hooks/kbPolicy.mjs 的 roots 同形状） */
export interface KbGuardRoot { root: string; perm: 'read' | 'write'; name?: string }

export interface RoleBinding {
  claude: {
    deny: string[]
    /** `caps.paths` 的只读库 → `--settings` 里 `permissions.deny` 的路径规则（`--disallowedTools` 不能按路径）。
     *  由 session.ts 写进守卫那份 settings 文件；没有只读库时恒为空数组。 */
    pathDeny: string[]
    /** 给写守卫的名单（全部库，含可写库：判软链越界与 .eas-index 要用）。没有只读库时恒为空数组。 */
    kbRoots: KbGuardRoot[]
  }
  codex: {
    disable: string[]
    disableServers: string[]
    /** 阶段三第二项：server → 工具名数组（已排序去重），落成 `-c mcp_servers.<名>.disabled_tools=[…]`。
     *  只收 `caps.mcp.denyTools` 里形如 `<server>__<tool>` 的精确条目——通配条目仍走
     *  `disableServers` 那条按 server 名整个关的降级老路（见 bindRole 里 mcp.denyTools 分支）。 */
    disabledTools: Record<string, string[]>
    skillsOff: string[]
    sandbox: 'read-only' | undefined
  }
  omp: { removeTools: string[]; dropServers: string[]; dropServerPatterns: string[] }
  /** 只有 ACP 分支带（有声明的 ACP agent；内置三家与真不认识的都没有这个键）。机制照做：`denyKinds` 交给宿主审批判 `deny-role`
   *  （只拒它请示过的），`dropServers` / `dropServerPatterns` 交给通用启动声明的 `mcpServers()` 不连；档位照声明写在 report 里 */
  acp?: { denyKinds: AcpDenyKind[]; dropServers: string[]; dropServerPatterns: string[] }
  /** 只含 `kind` 那一家的行 */
  report: BindingLine[]
}

/** Claude 里「改文件」的三个内置工具 */
export const CLAUDE_WRITE_TOOLS = ['Write', 'Edit', 'NotebookEdit'] as const
/** Claude 里能跑 shell 命令的内置工具。**不只 Bash**：Monitor 也执行命令（流式读输出），只禁 Bash 时它还在
 *  （2026-10-23 实测 Claude Code 2.1.301 的 init 工具清单）。以后 Claude 再加能跑命令的工具，加在这里，所有 shell:false 的角色一起生效。 */
export const CLAUDE_SHELL_TOOLS = ['Bash', 'Monitor'] as const
/** omp 里能改文件的内置工具（`OMP_TOOLS` 的子集）。
 *  **`lsp` 也在里面**（2026-10-26 审查 C1，按随包 omp 18.1.2 的源码核过）：它的 `rename`（`apply` 缺省为真）、`rename_file`、
 *  `code_actions`（`apply=true`）都会把编辑落到盘上；omp 只在 `restrictToolNames` 时把 LSP 切成只读，而 `--tools` 只设 `toolNames`、
 *  从不设它——所以 write:false 只能整个摘掉 lsp。读类的 read / grep / glob / web_search / todo 不动。 */
export const OMP_WRITE_TOOLS = ['write', 'edit', 'ast_edit', 'lsp'] as const
/** 图像类 MCP 的通配（原 roles.ts illustrator 那组，不带 mcp__ 前缀）。
 *  **黑名单**：用户装了没被覆盖到的生图 server，得自己填进 denyServers。
 *  ⚠️ **这七条不能加也不能减**：`main/roles/rolesSchema.ts` 的 `migrateToolsV1` 靠「七条全在」认出 v1 旧存档里的「不许生图」，
 *  多一条旧存档就认不出来、限制静默消失。要多拦一类，加到下面的 `NO_IMAGE_SERVER_PATTERNS`。 */
export const IMAGE_MCP_PATTERNS = ['*image*', '*dalle*', '*imagen*', '*flux*', '*banana*', '*midjourney*', '*stable*diffusion*'] as const
export const NO_IMAGE_SERVER_PATTERNS: readonly string[] = [...IMAGE_MCP_PATTERNS, '*bizone*']

/** 这份边界许不许接笔纵画板：只有点亮「不许生图」的不许。**笔纵接不接只由它判**（session.ts 的 `assemblePlugins` 等处），
 *  整个不接、连看画板也不行 —— TAVO harness 与 ACP agent 的粒度只到 server 名，四家落成一样的结果才说得清。 */
export function allowsBizone(bounds: RoleBounds | undefined): boolean {
  return bounds?.caps?.imageGen !== false
}

/** 只认 `*`，其余字符字面匹配，大小写不敏感 */
export function globMatch(pattern: string, name: string): boolean {
  const re = new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i')
  return re.test(name)
}

/** TOML 点路径里的一段 key：纯 `[A-Za-z0-9_-]` 才能裸写，否则（比如 server 名自带
 *  `.` 或 `"`）必须用带引号的 key 包起来——裸写的话 `.` 会被 TOML 解析成多一层嵌套、
 *  `"` 直接破坏语法。2026-09-06 评审修复：`mcp_servers.<名>.enabled=false` /
 *  `.disabled_tools=` 都是把 server 名接在点路径中间，此前没做这层转义。转义规则同
 *  `codexSkillsConfigArg`（先转 `\` 再转 `"`）。 */
function tomlKeySegment(name: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(name)) return name
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `"${esc(name)}"`
}

/** Codex 关掉某个 MCP server 的 `-c` 取值字面量：`mcp_servers.<名>.enabled=false`。
 *  收口成一个函数是因为它原来在两处各手写一份（`adapters/codex.ts` 的无头启动路径、
 *  `CanvasAgentBar.tsx` 拼终端命令那条路径，后者 2026-12-15 已删）——两处都要拼 `-c`，值只此一种写法，
 *  改一处忘了另一处的话，终端里跑起来的角色护栏会比无头模式松一截，且没有测试能拦。 */
export function codexDisableServerArg(name: string): string {
  return `mcp_servers.${tomlKeySegment(name)}.enabled=false`
}

/** Codex 按路径禁用系统 skill 的 `-c` 取值：TOML 内联表数组，逐字实测过 —— 路径必须是
 *  `SKILL.md` 文件的完整路径，写目录无效。路径里的 `\` 与 `"` 要转义（先转 `\`，
 *  否则会把转义 `"` 新加的反斜杠自己又转义一遍）。零依赖：不引任何 TOML 库。 */
export function codexSkillsConfigArg(paths: string[]): string {
  // 空数组不该生成 `skills.config=[]`——那是一句合法的 TOML，含义是「清空用户 config.toml
  // 里已经写的全部 skills.config」，跟「这个角色没有要摘的 skill」完全是两回事。调用方靠
  // 空串判断要不要拼这个 `-c`（见 adapters/codex.ts 的 `if (arg)` 守卫）。
  if (!paths.length) return ''
  const esc = (p: string): string => p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `skills.config=[${paths.map((p) => `{path="${esc(p)}",enabled=false}`).join(',')}]`
}

/** Codex 按工具名精确摘掉 MCP 工具的 `-c` 取值：`mcp_servers.<名>.disabled_tools=[…]`
 *  （TOML 数组）。2026-09-06 阶段三第二项探针实测：这个键真把指定工具从模型的工具搜索
 *  结果里拿掉（判据是延迟工具搜索，不是问模型），Codex 给它的名字是 `mcp__<server>.<tool>`
 *  （点号分隔，不是 Claude 那种双下划线）。转义规则同 `codexSkillsConfigArg`（先转 `\`
 *  再转 `"`，否则会把转义 `"` 新加的反斜杠自己又转义一遍）；空数组返回空串，
 *  同 `codexSkillsConfigArg` 的约定——调用方靠这个决定要不要拼这个 `-c`。 */
export function codexDisabledToolsArg(server: string, tools: string[]): string {
  if (!tools.length) return ''
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `mcp_servers.${tomlKeySegment(server)}.disabled_tools=[${tools.map((t) => `"${esc(t)}"`).join(',')}]`
}

/** 给 Codex 显式装配本次基础能力与所选业务插件的 MCP 配置。
 * 不依赖全局注册是否存在；只设置连接字段，不覆盖 enabled/disabled_tools。
 * envVars 仅转发父进程变量名，凭证值不能进入命令行。 */
export function codexAddServerArgs(server: {
  nativeRemote?: Record<string, unknown>
  name: string
  command: string
  args?: readonly string[]
  env?: Readonly<Record<string, string>>
  envVars?: readonly string[]
}): string[] {
  // Compatibility fallback: preserve Codex's existing native remote registration.
  // A partial -c stdio override would destroy its URL/auth configuration.
  if (server.nativeRemote) return []
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const k = `mcp_servers.${tomlKeySegment(server.name)}`
  const out = [`${k}.command="${esc(server.command)}"`]
  if (server.args?.length) out.push(`${k}.args=[${server.args.map((a) => `"${esc(a)}"`).join(',')}]`)
  const env = Object.entries(server.env ?? {})
  if (env.length) out.push(`${k}.env={${env.map(([n, v]) => `${tomlKeySegment(n)}="${esc(v)}"`).join(',')}}`)
  if (server.envVars?.length) out.push(`${k}.env_vars=[${server.envVars.map(n => JSON.stringify(n)).join(',')}]`)
  return out
}

/** `caps.mcp.denyTools` 里能升成 Codex 精确 `disabled_tools` 的条目形状：`<server>__<tool>`
 *  ——不含 `*`、正好一个 `__` 分隔、两段都非空。其余形状（含 `*`，或不是这个形状）
 *  维持原样，走通配降级为按 server 名整个关那条老路（见 bindRole 里 mcp.denyTools 分支）。
 *
 *  2026-09-06 最终评审 Minor 5：条目按 Claude 的全名形状写成 `mcp__<server>__<tool>` 时
 *  先把 `mcp__` 前缀剥掉再解析——不剥的话 `split('__')` 会切出三段、判成"不是精确形状"，
 *  白白退回通配降级。**只收紧不放松**：剥完仍要满足上面全部条件才升 hard，剥不出
 *  精确形状的照旧退回 rest。（Claude 分支不受影响，它仍按原字符串拼 `mcp__${p}`。） */
function parsePreciseTool(entry: string): { server: string; tool: string } | null {
  if (entry.includes('*')) return null
  const body = entry.startsWith('mcp__') ? entry.slice('mcp__'.length) : entry
  const parts = body.split('__')
  if (parts.length !== 2) return null
  const [server, tool] = parts
  if (!server || !tool) return null
  return { server, tool }
}

const uniq = (xs: string[]): string[] => [...new Set(xs)]

/** 词法规整（只给 caps.paths 判包含用）：反斜杠→`/`、去尾部 `/`、小写（宁严：大小写不同也当同一处）。 */
function lexKey(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return (s === '' ? '/' : s).toLowerCase()
}
/** a 在 b 之内（含相等）？纯词法，不解链接——调用方（session.ts）会把库根的真实路径也作为一项传进来。 */
function lexWithin(a: string, b: string): boolean {
  const ka = lexKey(a)
  const kb = lexKey(b)
  return ka === kb || ka.startsWith(kb.endsWith('/') ? kb : kb + '/')
}
/** workspace-write 默认就可写的临时目录（$TMPDIR、/tmp；macOS 上 $TMPDIR 在 /var/folders 下）。
 *  2026-10-14 `codex sandbox -P :workspace` 实测：库在 $TMPDIR 下时 shell 写入照样成功。纯函数不读环境变量，按常见前缀判。 */
const CODEX_TMP_PREFIXES = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders']
/** Claude 权限规则里的绝对路径要写成 `//<路径>`（单个 `/` 开头是「相对 settings 文件」）。Windows 盘符路径同样按 `//C:/…` 拼，**未实测**。 */
function claudeAbsRule(tool: string, root: string): string {
  const s = root.replace(/\\/g, '/').replace(/\/+$/, '')
  return `${tool}(//${s.replace(/^\/+/, '')}/**)`
}

/** 不认识的 agent 点亮任何约束时的落法说明。**必须与 roles.zh.ts 的 `roles.how.unknownAgent` 逐字相同**（howText 在中文下等于 how，有测试钉着）。 */
const UNKNOWN_AGENT_HOW = '这家 agent 没有声明怎么落实这条限制，按做不到处理'
const UNKNOWN_AGENT_UI: HowPart[] = [{ key: 'roles.how.unknownAgent' }]
/** 「不许生图」连笔纵一起拦：四家的落法里都有这一句。**必须与 roles.zh.ts 的 `roles.how.noBizone` 逐字相同**（同上） */
const NO_BIZONE_HOW = '笔纵画板整个不接'
const NO_BIZONE_UI: HowPart = { key: 'roles.how.noBizone' }
/** bindRole 认识的三家。取自 `BUILTIN_AGENT_IDS`（内置名单）而不是 `isKnownAgentId`：它已经认首批 ACP agent（AgentId 放宽了），严格只读收尾只许对这三家声明 hard。 */
const BUILTIN_KINDS: readonly string[] = BUILTIN_AGENT_IDS

// ── ACP agent（P2b 任务 7）：机制照做、档位如实 ───────────────────────────────────
// TAVO 自己做得到的照做：拒它**请示过的**改文件 / 跑命令（宿主审批的 `deny-role`）、session/new 不连被禁的 MCP。
// 但档位只取声明的 `constraints[cap]`（没实测过的全是 unsupported，P2d 起实测过的才变宽）：它不请示就动手、用自己配置里的 MCP、
// 用自带的生图，TAVO 都拦不住，不是 hard 的格子照实补一句。paths 一律 unsupported（没有按路径的写限制）；raw 不适用。
// how 恒为中文、与 roles.zh.ts 逐字相同（howText 在中文下等于 how）；会进章程，不写任何路径。
const ACP_WRITE_KINDS: readonly AcpDenyKind[] = ['edit', 'delete', 'move']
const ACP_SHELL_KINDS: readonly AcpDenyKind[] = ['execute']
const ACP_LEVELS: readonly Enforcement[] = ['hard', 'soft', 'degraded', 'unsupported']

/** 第三方 ACP 会话按角色不连的 MCP server：imageGen:false → 图像类通配（含笔纵）、denyServers → 按名、denyTools → 降级成按 server 名的通配。
 *  bindAcp 交给通用启动声明 `mcpServers()` 的就是它；插件装配（`acpPlugins.ts` 的 acpPluginRoleBlocked，P2e 终审 I1）也按它判，两处不会各说各话 */
export function acpServerDrops(caps: RoleCaps): { dropServers: string[]; dropServerPatterns: string[] } {
  return {
    dropServers: uniq([...(caps.mcp?.denyServers ?? [])]),
    dropServerPatterns: uniq([...(caps.imageGen === false ? NO_IMAGE_SERVER_PATTERNS : []), ...(caps.mcp?.denyTools ?? [])])
  }
}

/** 一个 server 名会不会被丢：按名精确（区分大小写）或命中任一通配（globMatch，大小写不敏感）。`acp/mcpServers.ts` 的 readMcpServers 与插件装配共用这一个判据 */
export function serverDropped(name: string, servers: readonly string[], patterns: readonly string[]): boolean {
  return servers.includes(name) || patterns.some((p) => globMatch(p, name))
}

function bindAcp(caps: RoleCaps, decl: AcpAgentDecl): RoleBinding {
  const report: BindingLine[] = []
  const denyKinds: AcpDenyKind[] = []
  const { dropServers, dropServerPatterns } = acpServerDrops(caps)
  // 声明写错（不在四档里）一律当 unsupported：宁严，不替它升档
  const levelOf = (cap: AcpConstraintKey): Enforcement => {
    const v = decl.constraints[cap]
    return v && ACP_LEVELS.includes(v) ? v : 'unsupported'
  }
  const push = (cap: CapKey, level: Enforcement, parts: [string, HowPart][]): void => {
    report.push({ cap, level, how: parts.map(([zh]) => zh).join('；'), ui: parts.map(([, ui]) => ui) })
  }
  const notHard = (level: Enforcement, zh: string, key: I18nKey): [string, HowPart][] => (level === 'hard' ? [] : [[zh, { key }]])
  const UNASKED = '它不请示直接动手的，TAVO 拦不住'
  const OWN_SERVERS = '它自己配置里的 MCP server 不经 TAVO，拦不住'

  if (caps.write === false) {
    denyKinds.push(...ACP_WRITE_KINDS)
    const level = levelOf('write')
    push('write', level, [
      ['TAVO 拒绝它请示过的改文件（edit / delete / move）', { key: 'roles.how.acpDenyWrite' }],
      ...notHard(level, UNASKED, 'roles.how.acpUnasked'),
      ...(caps.shell === false ? [] : [['命令没禁，它仍可用命令改文件', { key: 'roles.how.acpShellNote' }] as [string, HowPart]]),
      ['会写文件的插件不接', { key: 'roles.how.acpPluginsWrite' }]
    ])
  }
  if (caps.shell === false) {
    denyKinds.push(...ACP_SHELL_KINDS)
    const level = levelOf('shell')
    push('shell', level, [['TAVO 拒绝它请示过的跑命令（execute）', { key: 'roles.how.acpDenyShell' }], ...notHard(level, UNASKED, 'roles.how.acpUnasked'), ['会跑命令的插件不接', { key: 'roles.how.acpPluginsShell' }]])
  }
  if (caps.imageGen === false) {
    const level = levelOf('imageGen')
    // 它自带的生图关没关照声明的 imageGenBlocked（真机实测过才是 true）；关掉之后剩下的漏洞是用户自己给它配的 MCP
    const own: [string, HowPart][] = decl.imageGenBlocked === true
      ? [['它自带的生图工具已关掉', { key: 'roles.how.acpImageOff' }], ...notHard(level, OWN_SERVERS, 'roles.how.acpOwnServers')]
      : notHard(level, '它自带的生图能力 TAVO 拦不住', 'roles.how.acpImageOwn')
    push('imageGen', level, [['图像类 MCP server 按名整个不连', { key: 'roles.how.acpImage' }], [NO_BIZONE_HOW, NO_BIZONE_UI], ...own, ['会出画面的插件不接', { key: 'roles.how.acpPluginsImage' }]])
  }
  const servers = caps.mcp?.denyServers ?? []
  if (servers.length) {
    const level = levelOf('mcpServers')
    push('mcpServers', level, [[`session/new 不连：${servers.join(', ')}`, { key: 'roles.how.acpDropServers', params: { names: servers.join(', ') } }], ...notHard(level, OWN_SERVERS, 'roles.how.acpOwnServers')])
  }
  const tools = caps.mcp?.denyTools ?? []
  if (tools.length) {
    // 同 omp：工具级只能降级成按 server 名整个不连，精确形状也没有对应落法（落进 acpServerDrops 的通配）
    const level = levelOf('mcpTools')
    push('mcpTools', level, [['工具级限制降级为按 server 名整个不连；`<server>__<tool>` 形状没有对应落法', { key: 'roles.how.acpToolsDegraded' }], ...notHard(level, OWN_SERVERS, 'roles.how.acpOwnServers')])
  }
  const n = (caps.paths ?? []).filter((p) => p.mode === 'ro' && typeof p.root === 'string' && p.root).length
  if (n) push('paths', 'unsupported', [[`只读知识库 ${n} 个：TAVO 对这家 agent 没有按路径的写限制；只靠 wiki_* 工具判定与提示`, { key: 'roles.how.kbAcp', params: { n } }]])

  return {
    claude: { deny: [], pathDeny: [], kbRoots: [] },
    codex: { disable: [], disableServers: [], disabledTools: {}, skillsOff: [], sandbox: undefined },
    omp: { removeTools: [], dropServers: [], dropServerPatterns: [] },
    acp: { denyKinds: uniq(denyKinds) as AcpDenyKind[], dropServers, dropServerPatterns },
    report
  }
}

/** `kind` 是 string（P2b 任务 7）：通用声明的 `decl.id` 不在 `AgentId` 里也能传进来。内置三家照下面的老路，输出一个字不变；
 *  有声明的 ACP agent（`ctx.acpDecl ?? acpDecl(kind)`）走 `bindAcp`；都不是 → 每条点亮的约束报 unsupported、不放任何参数 */
export function bindRole(bounds: RoleBounds | undefined, kind: string, ctx: BindingContext = {}): RoleBinding {
  const caps = bounds?.caps?.requireLocalReadOnly ? {...bounds.caps,write:false as const} : bounds?.caps ?? {}
  const decl = isBuiltinAgentId(kind) ? undefined : (ctx.acpDecl ?? acpDecl(kind))
  if (decl) return bindAcp(caps, decl)
  const raw = bounds?.raw ?? {}
  const known = ctx.knownMcpServers
  const claudeDeny: string[] = []
  const claudePathDeny: string[] = []
  const kbRoots: KbGuardRoot[] = []
  const codexDisable: string[] = []
  const codexServers: string[] = []
  const codexDisabledTools: Record<string, string[]> = {}
  const codexSkillsOff: string[] = []
  let codexSandbox: 'read-only' | undefined
  const ompRemove: string[] = []
  const ompDrop: string[] = []
  const ompPatterns: string[] = []
  const report: BindingLine[] = []
  const line = (cap: CapKey, level: Enforcement, how: string, ui?: HowPart[]): void => {
    report.push(ui ? { cap, level, how, ui } : { cap, level, how })
  }
  /** 通配匹配已知 server 名（Codex / omp 的降级路径） */
  const matchKnown = (patterns: readonly string[]): string[] =>
    (known ?? []).filter((n) => patterns.some((p) => globMatch(p, n)))

  if (caps.write === false) {
    const bashNote = caps.shell === false ? '' : '；Bash 未禁，模型仍可用命令改文件'
    if (kind === 'claude') {
      claudeDeny.push(...CLAUDE_WRITE_TOOLS)
      // 阶段三第三项：这条路径附没附 PreToolUse 写守卫（--settings 补的第二道闸），
      // 由调用方经 ctx.claudeWriteGuard 声明——纯函数自己判断不了「这次真的会不会附」。
      // 额外守一手 `caps.shell !== false`：shell 已经整个禁掉时 --disallowedTools Bash
      // 已经挡死了命令行，守卫是死重量，不该在报告里说「附了」误导人以为多了一层保护——
      // 真实的 session.ts 起会话时本就不会在这个组合下生成 writeGuardSettings（同一个判据），
      // 这里再判一次是为了让 bindRole 自己也自洽，不依赖调用方传值精确。
      const guardActive = ctx.claudeWriteGuard === true && caps.shell !== false
      const how = guardActive
        ? `--disallowedTools ${CLAUDE_WRITE_TOOLS.join(' ')} + PreToolUse 守卫拦 Bash 里的写命令（按命令模式：重定向、tee、sed -i、rm/mv/cp/mkdir/touch、git 写操作、包管理安装；脚本文件里的写操作拦不住）`
        : `--disallowedTools ${CLAUDE_WRITE_TOOLS.join(' ')}${bashNote}`
      const tools = CLAUDE_WRITE_TOOLS.join(' ')
      line('write', 'degraded', how, guardActive
        ? [{ key: 'roles.how.claudeWriteGuard', params: { tools } }]
        : [{ key: 'roles.how.claudeWrite', params: { tools } }, ...(bashNote ? [{ key: 'roles.how.bashNote' as const }] : [])])
    } else if (kind === 'codex') {
      codexSandbox = 'read-only'
      line('write', 'hard', '-s read-only（OS 沙箱，连命令行写入一起挡）', [{ key: 'roles.how.codexWrite' }])
    } else if (kind === 'omp') {
      ompRemove.push(...OMP_WRITE_TOOLS)
      line('write', 'degraded', `--tools 去掉 ${OMP_WRITE_TOOLS.join('/')}${bashNote.replace('Bash', 'bash')}`,
        [{ key: 'roles.how.ompRemove', params: { tools: OMP_WRITE_TOOLS.join('/') } }, ...(bashNote ? [{ key: 'roles.how.bashNoteOmp' as const }] : [])])
    } else {
      line('write', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
  }

  if (caps.shell === false) {
    if (kind === 'claude') {
      claudeDeny.push(...CLAUDE_SHELL_TOOLS)
      line('shell', 'hard', `--disallowedTools ${CLAUDE_SHELL_TOOLS.join(' ')}`)
    } else if (kind === 'codex') {
      codexDisable.push('shell_tool')
      line('shell', 'hard', '--disable shell_tool')
    } else if (kind === 'omp') {
      ompRemove.push('bash')
      line('shell', 'hard', '--tools 去掉 bash', [{ key: 'roles.how.ompRemove', params: { tools: 'bash' } }])
    } else {
      line('shell', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
  }

  if (caps.imageGen === false) {
    if (kind === 'claude') {
      const deny = NO_IMAGE_SERVER_PATTERNS.map((p) => `mcp__${p}`)
      claudeDeny.push(...deny)
      const flags = `--disallowedTools ${deny.join(' ')}`
      line('imageGen', 'hard', `${flags}；${NO_BIZONE_HOW}`, [{ text: flags }, NO_BIZONE_UI])
    } else if (kind === 'codex') {
      // 2026-09-06 阶段三探针（本机 Codex 0.147.0，三种鉴权模式都测过）：内置 `image_gen`
      // 工具从未进过模型的工具清单，`--disable image_generation` 前后 tools 清单完全一致；
      // 这条 --disable 仍然保留，因为 feature 的 effective state 确实被它扳成了 false
      // （`codex features list` 可核），万一未来版本真的接了内置生图，这条不会白留。
      // 模型嘴上说的「imagegen 工具」，实测是系统 skill
      // `$CODEX_HOME/skills/.system/imagegen/SKILL.md`（请求体 `### Available skills` 段列着它，
      // 教模型优先用内置 image_gen、兜底跑 `scripts/image_gen.py`）。按 SKILL.md 的完整路径
      // 禁用它（`skills.config=[{path=...,enabled=false}]`，写目录无效，实测过）才是真正摘掉
      // 生图能力的那一步，档位因此升到 hard。调用方给不出 codexHome（原来只有终端命令条
      // `CanvasAgentBar` 那条路故意不传 codexHome，2026-12-15 已删；对话节点与
      // 渲染层的 NewChatRoleCards / CanvasRoleEditor 都已能经 IPC 拿到）时摘不掉 skill，
      // 档位退回 degraded，如实告知而不是假装摘了。
      // 残余逃生口：子进程环境若带 OPENAI_API_KEY（终端起的 app 会继承外部 shell 的环境变量），
      // 模型仍可能手动跑 image_gen.py ——这与「write:false 留着 Bash 仍能改文件」同一类逃生口，
      // 只在报告里如实注明，不因此改判定档位。
      codexDisable.push('image_generation')
      const hit = matchKnown(NO_IMAGE_SERVER_PATTERNS)
      codexServers.push(...hit)
      const serverNote = `按名关掉 MCP server：${hit.join(', ') || '无匹配'}`
      const residualNote = '若环境有 OPENAI_API_KEY，skill 的 CLI 兜底仍可被手动跑'
      const serverPart: HowPart = hit.length
        ? { key: 'roles.how.serverNote', params: { names: hit.join(', ') } }
        : { key: 'roles.how.serverNoteNone' }
      const residualPart: HowPart = { key: 'roles.how.residual' }
      if (ctx.codexHome) {
        // `-c skills.config=[...]` 是整体覆盖用户 config.toml 里的 skills.config，不是追加——
        // 如果用户自己也手写了这个键，这条会把它整个盖掉。没做读用户配置合并（会引入 TOML
        // 解析与合并冲突的复杂度，阶段三不做），如实在 how 里告知。
        // Windows 上 codexHome 可能是反斜杠路径（如 `C:\Users\x\.codex`），拼路径时跟着
        // codexHome 自己用的分隔符走，不写死 `/`——两种分隔符混用在 Windows 上未实测过
        // codex 是否照样能读。
        const sep = ctx.codexHome.includes('\\') ? '\\' : '/'
        codexSkillsOff.push([ctx.codexHome, 'skills', '.system', 'imagegen', 'SKILL.md'].join(sep))
        line(
          'imageGen',
          'hard',
          `--disable image_generation（feature 生效状态实测为 false；本机内置 image_gen 本就不在工具清单）` +
            `+ 摘掉 imagegen 系统 skill（skills.config 按 SKILL.md 路径禁用）；${serverNote}；${NO_BIZONE_HOW}；${residualNote}` +
            `；注意这会整体覆盖你 config.toml 里自己写的 skills.config`,
          [{ key: 'roles.how.codexImageHard' }, serverPart, NO_BIZONE_UI, residualPart, { key: 'roles.how.skillsOverride' }]
        )
      } else {
        line(
          'imageGen',
          'degraded',
          `--disable image_generation（feature 生效状态实测为 false；本机内置 image_gen 本就不在工具清单）；` +
            `${serverNote}；${NO_BIZONE_HOW}；未摘掉 imagegen 系统 skill（这条路径拿不到 Codex 配置目录）；${residualNote}`,
          [{ key: 'roles.how.codexImageDegraded' }, serverPart, NO_BIZONE_UI, { key: 'roles.how.skillNotOff' }, residualPart]
        )
      }
    } else if (kind === 'omp') {
      ompPatterns.push(...NO_IMAGE_SERVER_PATTERNS)
      line('imageGen', 'degraded', `无内置生图；图像类 MCP server 按名整个不连；${NO_BIZONE_HOW}`, [{ key: 'roles.how.ompImage' }, NO_BIZONE_UI])
    } else {
      line('imageGen', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
  }

  const servers = caps.mcp?.denyServers ?? []
  if (servers.length) {
    if (kind === 'claude') {
      claudeDeny.push(...servers.map((n) => `mcp__${n}__*`))
      line('mcpServers', 'hard', servers.map((n) => `mcp__${n}__*`).join(' '))
    } else if (kind === 'codex') {
      const keep = known ? servers.filter((n) => known.includes(n)) : servers
      codexServers.push(...keep)
      line('mcpServers', 'hard', `-c mcp_servers.<名>.enabled=false：${keep.join(', ') || '（本机没有这些 server，跳过）'}`,
        [keep.length ? { key: 'roles.how.codexServers', params: { names: keep.join(', ') } } : { key: 'roles.how.codexServersNone' }])
    } else if (kind === 'omp') {
      ompDrop.push(...servers)
      line('mcpServers', 'hard', `session/new 不连：${servers.join(', ')}`, [{ key: 'roles.how.ompDropServers', params: { names: servers.join(', ') } }])
    } else {
      line('mcpServers', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
  }

  const tools = caps.mcp?.denyTools ?? []
  if (tools.length) {
    if (kind === 'claude') {
      claudeDeny.push(...tools.map((p) => `mcp__${p}`))
      line('mcpTools', 'hard', tools.map((p) => `mcp__${p}`).join(' '))
    } else if (kind === 'codex') {
      // 阶段三第二项（2026-09-06 探针）＋ 评审修复（2026-09-06）：先把「写得出确切工具名」
      // 的条目（形如 `<server>__<tool>`，不含 `*`）挑出来，且 server 在 knownMcpServers
      // 清单里（没给清单时不过滤，与 mcp.denyServers 同规矩）——同时满足才能升 hard；
      // 不满足的（含 `*`、不是这个形状、或 server 不在清单）一律退回 rest，走通配降级为
      // 按 server 名整个关的老路。这样即便 server 名字本身自带 `__`（比如真实 server 就叫
      // `a__b`），parsePreciseTool 把它误判成 `<server>__<tool>` 精确形状、又查无此 server
      // 时，也不会「既不生效也不报告」——退回原始字符串后，matchKnown 的字面匹配照旧能
      // 兜住它（整串当 pattern，字面匹配上真实叫 `a__b` 的 server）。
      // `mcp.denyTools —— Claude 直接通配；Codex/omp 降级为按 server 名匹配` 与
      // 「每条参数都有报告行」两条既有测试用的都是纯通配 bounds（`['*canvas*']` /
      // `['*t*']`），不触发本分支，故未受这次改动影响、也未去改它们。
      const rest: string[] = []
      for (const t of tools) {
        const p = parsePreciseTool(t)
        if (p && (!known || known.includes(p.server))) {
          ;(codexDisabledTools[p.server] ??= []).push(p.tool)
        } else {
          rest.push(t)
        }
      }
      // **通配条目先落地**（2026-09-06 最终评审 Minor 4）：`rest` 走 matchKnown 可能把某个
      // server 整个关掉（`denyTools: ['x__gen', '*x*']` 里的 `*x*`），而下面那轮去重要看得见
      // 这一批才判得准。原来的顺序是「先去重、再算 rest」——去重时 codexServers 里还只有
      // mcp.denyServers 那批，通配刚关掉的 server 上的精确条目躲过了去重，于是同一家 server
      // 一边被整关、一边又下发 disabled_tools，报告里也多出一条自相矛盾的 hard 行。
      if (rest.length) {
        const hit = matchKnown(rest)
        codexServers.push(...hit)
        line('mcpTools', 'degraded', `工具级通配降级为按 server 名整个关：${hit.join(', ') || '无匹配'}`,
          [hit.length ? { key: 'roles.how.toolsWildcardCodex', params: { names: hit.join(', ') } } : { key: 'roles.how.toolsWildcardCodexNone' }])
      }
      // 同一个 server 如果已经被整个关掉（mcp.denyServers 那批，或上面通配刚匹配上的），
      // 精确工具条目对它就是死重量——server 都不启动了，逐个工具再摘一遍毫无意义，报告里
      // 也不该出现「这家 server 一边被整关、一边又被精确摘工具」这种自相矛盾的两行。
      for (const s of Object.keys(codexDisabledTools)) {
        if (codexServers.includes(s)) delete codexDisabledTools[s]
      }
      if (Object.keys(codexDisabledTools).length) {
        for (const s of Object.keys(codexDisabledTools)) codexDisabledTools[s] = uniq(codexDisabledTools[s]).sort()
        // 排序遍历（Minor #10）：与 disabledTools 本身「排序去重」的描述保持一致，
        // 也让 -c 的拼接顺序和 how 里的摘要顺序不随 JS 对象键的插入顺序漂移。
        const servers = Object.keys(codexDisabledTools).sort()
        const argsList = servers.map((s) => codexDisabledToolsArg(s, codexDisabledTools[s]))
        const summary = servers.map((s) => `${s}: ${codexDisabledTools[s].map((t) => `mcp__${s}.${t}`).join(', ')}`).join('；')
        line(
          'mcpTools',
          'hard',
          `-c ${argsList.join(' -c ')}（按工具名精确摘掉；Codex 里叫 mcp__<server>.<tool>）：${summary}` +
            `（这条 -c 整键覆盖你 config.toml 里同一个 server 的 disabled_tools，不是追加）`,
          [{ key: 'roles.how.codexToolsHard', params: { args: argsList.join(' -c '), summary } }]
        )
      }
    } else if (kind === 'omp') {
      ompPatterns.push(...tools)
      // M7：omp 侧连「精确摘一个工具」这条路都没有——它的粒度只到 server 名，
      // 所以精确形状在这里也只能按 server 名整个不连，如实说出来。
      line('mcpTools', 'degraded', '工具级通配降级为按 server 名整个不连；`<server>__<tool>` 形状在 omp 上无对应落法', [{ key: 'roles.how.ompToolsDegraded' }])
    } else {
      line('mcpTools', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
  }

  // ── caps.paths：按路径的只读知识库（spec §4.6，Task 11）──────────────────────────────
  // 只看 mode==='ro' 的库；一个只读库都没有时整段不进（零只读库 = 绑定与改动前逐字相同，有测试钉着）。
  // 强度按 2026-10-14 探针写死，**任何一格都不许写成「已保护」除非它真是 OS 层**：
  //   · Claude 内置 Write/Edit：--settings 的 permissions.deny 路径规则 + 守卫按路径判。规则写法（`//绝对路径/**`）
  //     与 PreToolUse 对内置工具的拦截都**没有**不调模型的办法验证 → degraded（「尚未经真实会话验证」）；write:false 时整个禁掉 → hard。
  //   · Claude shell：守卫按命令字符串取目标再判 → soft（漏网清单见 eas-write-guard.mjs 文件头）；没附守卫 → unsupported。
  //   · Codex：`codex sandbox -P :workspace` 实测库不在可写根时 shell 写入被 OS 拒（Operation not permitted），:read-only 也拒；
  //     完全放开（danger-full-access）= 沙箱关闭，照样写进去 → degraded，且不替用户偷偷改成只读。
  //     会话目录就在只读库里 → 退回 -s read-only（整个工作区本就只读，不会弄坏会话）；只读库落在项目或临时目录里 →
  //     改只读会让整个项目不能改，不改，degraded。
  //   · omp：没有路径级手段 → unsupported，只靠 wiki_* 工具判定与提示。
  // how 恒为中文且**不带任何路径**（它会写进角色章程，库的真实路径不暴露给模型，spec §4.2）。
  const roPaths = (caps.paths ?? []).filter((p) => p.mode === 'ro' && typeof p.root === 'string' && p.root)
  if (roPaths.length) {
    const n = roPaths.length
    const pathsStart = report.length
    if (kind === 'claude') {
      // 只发 Edit(…)：Claude 的文件权限检查对所有内置写工具（Write / Edit / NotebookEdit）都按 Edit 规则匹配；
      // Write(path) / NotebookEdit(path) 能过校验但不会被匹配（本机 Claude 2.1.296 的 settings 文档），写了反而像多一层保护。
      for (const p of roPaths) claudePathDeny.push(claudeAbsRule('Edit', p.root))
      for (const p of caps.paths ?? []) {
        if (typeof p.root !== 'string' || !p.root) continue
        kbRoots.push(p.name ? { root: p.root, perm: p.mode === 'ro' ? 'read' : 'write', name: p.name } : { root: p.root, perm: p.mode === 'ro' ? 'read' : 'write' })
      }
      if (caps.write === false) {
        line('paths', 'hard', `只读知识库 ${n} 个：内置写工具已随「不许改文件」整个禁掉`, [{ key: 'roles.how.kbClaudeToolsOff', params: { n } }])
      } else {
        line('paths', 'degraded', `只读知识库 ${n} 个：--settings 路径 deny（Edit 规则，覆盖全部内置写工具）+ 守卫按路径判；路径规则尚未经真实会话验证`,
          [{ key: 'roles.how.kbClaudeTools', params: { n } }])
      }
      if (caps.shell !== false) {
        if (ctx.claudeWriteGuard === true) {
          line('paths', 'soft', 'Bash 写入由守卫按路径拦（字符串匹配；脚本文件、变量拼接、间接执行、xargs 吃算出来的路径、引号里的 awk 重定向、先建软链再顺着写都拦不住）', [{ key: 'roles.how.kbClaudeShell' }])
        } else {
          line('paths', 'unsupported', '没附守卫：Bash 仍能写只读知识库', [{ key: 'roles.how.kbClaudeShellNone' }])
        }
      }
    } else if (kind === 'codex') {
      const mode = codexSandbox ?? ctx.codexSandbox ?? 'workspace-write'
      if (mode === 'read-only') {
        line('paths', 'hard', `只读知识库 ${n} 个：-s read-only（OS 沙箱，连命令行写入一起挡）`, [{ key: 'roles.how.kbCodexReadOnly', params: { n } }])
      } else if (mode === 'danger-full-access') {
        line('paths', 'degraded', `只读知识库 ${n} 个：对话权限是「完全放开」，沙箱关闭，命令行能写进去；只剩 wiki_* 工具的判定`,
          [{ key: 'roles.how.kbCodexDanger', params: { n } }])
      } else if (mode !== 'workspace-write' || !ctx.cwd) {
        line('paths', 'degraded', `只读知识库 ${n} 个：无法确认沙箱可写目录，不算保护；只剩 wiki_* 工具的判定`, [{ key: 'roles.how.kbCodexUnknown', params: { n } }])
      } else if (roPaths.some((p) => lexWithin(ctx.cwd as string, p.root))) {
        codexSandbox = 'read-only'
        line('paths', 'hard', `只读知识库 ${n} 个：会话目录就在只读知识库里，改用 -s read-only（OS 沙箱）`, [{ key: 'roles.how.kbCodexFallback', params: { n } }])
      } else if (roPaths.some((p) => lexWithin(p.root, ctx.cwd as string) || CODEX_TMP_PREFIXES.some((t) => lexWithin(p.root, t)))) {
        line('paths', 'degraded', `只读知识库 ${n} 个：有库落在沙箱可写目录里（项目目录或临时目录），沙箱挡不住；改只读会让整个项目不能改，所以没改`,
          [{ key: 'roles.how.kbCodexInside', params: { n } }])
      } else {
        line('paths', 'hard', `只读知识库 ${n} 个：不在 -s workspace-write 的可写目录里（OS 沙箱挡写，含命令行）；按 ~/.codex 的用户配置可能放宽`, [{ key: 'roles.how.kbCodexHard', params: { n } }])
      }
    } else if (kind === 'omp') {
      line('paths', 'unsupported', `只读知识库 ${n} 个：TAVO harness 没有按路径的写限制，内置写工具和 bash 都能改；只靠 wiki_* 工具判定与提示`,
        [{ key: 'roles.how.kbOmp', params: { n } }])
    } else {
      line('paths', 'unsupported', UNKNOWN_AGENT_HOW, UNKNOWN_AGENT_UI)
    }
    // 严格只读（Task 12）：主进程已把 write / shell 并进 caps（kbGuard.ts 的 applyStrictDemotion），这里只补一行说明，点库名不带路径。
    // 退化了就**只留这一行**：上面按 CLI 写的强度行（omp「内置写工具和 bash 都能改」、Codex「完全放开」等）描述的是没退化时的情形，
    // 和「只看不改」并排进章程会自相矛盾（终审 M7）。参数侧的副作用（Claude pathDeny / kbRoots、Codex 沙箱）不动，只撤报告行。
    const demotedNames = [...new Set(roPaths.filter((p) => p.demoted && p.name).map((p) => p.name as string))]
    // 只对三家内置执行：不认识的 agent 没声明任何落法，不能替它声明 hard（`isKnownAgentId` 已经认首批 ACP agent，所以这里不用它）
    if (demotedNames.length && BUILTIN_KINDS.includes(kind)) {
      report.splice(pathsStart)
      line('paths', 'hard', `严格只读：此会话已退为只看不改（${demotedNames.join('、')}）`, [{ key: 'roles.how.kbStrictDemoted', params: { names: demotedNames.join('、') } }])
    }
  }

  if (kind === 'claude' && raw.claude?.deny?.length) {
    claudeDeny.push(...raw.claude.deny)
    line('raw', 'hard', `--disallowedTools ${raw.claude.deny.join(' ')}`)
  }
  if (kind === 'codex' && raw.codex?.disable?.length) {
    codexDisable.push(...raw.codex.disable)
    line('raw', 'hard', raw.codex.disable.map((f) => `--disable ${f}`).join(' '))
  }
  if (kind === 'omp' && raw.omp?.removeTools?.length) {
    ompRemove.push(...raw.omp.removeTools)
    line('raw', 'hard', `--tools 去掉 ${raw.omp.removeTools.join('/')}`, [{ key: 'roles.how.ompRemove', params: { tools: raw.omp.removeTools.join('/') } }])
  }

  return {
    claude: { deny: uniq(claudeDeny), pathDeny: uniq(claudePathDeny), kbRoots },
    codex: {
      disable: uniq(codexDisable),
      disableServers: uniq(codexServers),
      disabledTools: codexDisabledTools,
      skillsOff: uniq(codexSkillsOff),
      sandbox: codexSandbox
    },
    omp: { removeTools: uniq(ompRemove), dropServers: uniq(ompDrop), dropServerPatterns: uniq(ompPatterns) },
    report
  }
}

// ── 给界面用的标签与派生 ─────────────────────────────────────────────────────
// 这里只有**名词**（cap 叫什么、harness 叫什么、档位叫什么）。
// 「各家怎么落」那些句子仍然只由 bindRole 生成 —— 界面不许再手写它们。

/** 编辑器矩阵的三列：只有内置三家（AgentId 放宽后也不变；要带 ACP agent 的列用 `matrixAgents` 另给，交 `capMatrix` 的 agents 参数） */
export const HARNESSES: readonly BuiltinAgentId[] = ['claude', 'codex', 'omp']

/** 界面要的矩阵列（P2b 任务 7）：内置三家 + 开关开着时**已放出**的 ACP agent（= `sessionAgentIds`，未验证的不进）。
 *  测试可注入测试声明；产品里 `decls` 缺省用声明表 */
export function matrixAgents(enabled: boolean, decls?: Parameters<typeof sessionAgentIds>[1]): AgentId[] {
  return [...sessionAgentIds(enabled, decls)]
}
/** **中文常量，会进发给 AI 的角色章程（roleCharter.ts 经 `harnessName` 取）—— 不要拿去界面显示。**
 *  只有内置三家；别的 agent 的名字由 `harnessName` / `harnessLabel` 回退到声明的 displayName。
 *  界面显示用下面的 harnessLabel / capLabel / levelLabel / howText（按当前语言取）。 */
export const HARNESS_LABEL: Record<BuiltinAgentId, string> = { claude: 'Claude', codex: 'Codex', omp: 'TAVO harness' }

/** 发给 AI 的角色章程里用的名字：内置三家 = `HARNESS_LABEL` 的中文常量；声明表里的 ACP agent = 声明的 displayName；
 *  认不出 = 它自己。**永不 undefined**（放宽 AgentId 前直接查 HARNESS_LABEL，章程里会写出「undefined」，P2a 交接 2） */
export function harnessName(h: string): string {
  return isBuiltinAgentId(h) ? HARNESS_LABEL[h] : (acpDecl(h)?.displayName ?? h)
}
export const CAP_LABEL: Record<CapKey, string> = {
  write: '不许改文件',
  shell: '不许跑命令',
  imageGen: '不许生图',
  mcpServers: '禁用的 MCP server',
  mcpTools: '禁用的 MCP 工具',
  raw: '手写参数',
  paths: '只读知识库'
}
export const LEVEL_LABEL: Record<Enforcement, string> = { hard: '硬', soft: '软', degraded: '降级', unsupported: '不支持' }

/** 界面显示：按当前界面语言取（调用时现取；渲染层切语言会重渲染，调用点要在 render 里调）。
 *  内置三家照旧（omp 走词条）；声明表里的 ACP agent → 声明的 displayName（产品名，不分语言）；认不出 → 它自己，永不 undefined */
export function harnessLabel(h: string): string {
  return h === 'omp' ? tm('roles.harness.omp') : harnessName(h)
}
export function capLabel(c: CapKey): string {
  return tm(`roles.cap.${c}` as I18nKey)
}
export function levelLabel(l: Enforcement): string {
  return tm(`roles.level.${l}` as I18nKey)
}
/** 界面显示的「落法」一句话。中文下与 `line.how` 逐字相同（有测试样例核对过）。 */
export function howText(l: BindingLine): string {
  if (!l.ui) return l.how
  return l.ui.map((p) => (p.key ? tm(p.key, p.params) : (p.text ?? ''))).join(tm('roles.how.sep'))
}

export interface MatrixRow {
  cap: CapKey
  /** 这一行在当前草稿里是否点亮。没点亮的三个意图行仍给出「点亮后会怎样」的预览 */
  active: boolean
  cells: Partial<Record<HarnessId, BindingLine>>
}

const INTENTS = ['write', 'shell', 'imageGen'] as const

/** 档位从强到弱的次序，数字越大越弱。用于合并同一 cap 的多条 BindingLine 时
 *  取「最弱」的那个——弱档位意味着还有话没做完，不能被更强的那条盖住。 */
const ENFORCEMENT_WEAKNESS: Record<Enforcement, number> = { hard: 0, soft: 1, degraded: 2, unsupported: 3 }

/** 2026-09-06 评审修复（Important #1，控制者裁定）：同一个 cap 在同一家 harness 上
 *  可能有两条 BindingLine（比如 Codex 上 mcp.denyTools 精确条目升 hard、通配条目仍
 *  degraded，cap 都是 mcpTools）。`MatrixRow.cells` 一格只放一条，`bindRole` 之前用
 *  `.find()` 只取第一条，第二条被静默吞掉——用户会看不到"这家其实还整个关了 server"。
 *  不改 `MatrixRow.cells` 的结构，在这里把多条合并成一条：level 取最弱的那个（hard 最强、
 *  unsupported 最弱），how 用「；」把几条拼起来，让用户至少能读到全部信息。 */
function mergeCapLines(lines: BindingLine[]): BindingLine | undefined {
  if (!lines.length) return undefined
  if (lines.length === 1) return lines[0]
  const level = lines.reduce<Enforcement>(
    (worst, l) => (ENFORCEMENT_WEAKNESS[l.level] > ENFORCEMENT_WEAKNESS[worst] ? l.level : worst),
    lines[0].level
  )
  const ui = lines.some((l) => l.ui)
    ? lines.flatMap((l): HowPart[] => l.ui ?? [{ text: l.how }])
    : undefined
  return { cap: lines[0].cap, level, how: lines.map((l) => l.how).join('；'), ...(ui ? { ui } : {}) }
}

/** 编辑器三列矩阵的数据。三个意图行永远在（未点亮的按「假设点亮」预览）；
 *  mcpServers / mcpTools / raw / paths 只在草稿里真有内容时追加（paths 只由主进程按连接表合进来，角色卡里不会有）。 */
export function capMatrix(bounds: RoleBounds | undefined, ctx: BindingContext = {}, agents: readonly AgentId[] = HARNESSES): MatrixRow[] {
  const caps = bounds?.caps ?? {}
  const rows: MatrixRow[] = []
  for (const k of INTENTS) {
    const active = caps[k] === false
    const preview: RoleBounds = active ? (bounds ?? {}) : { ...bounds, caps: { ...caps, [k]: false } }
    const cells: MatrixRow['cells'] = {}
    for (const h of agents) {
      const merged = mergeCapLines(bindRole(preview, h, ctx).report.filter((l) => l.cap === k))
      if (merged) cells[h] = merged
    }
    rows.push({ cap: k, active, cells })
  }
  for (const k of ['mcpServers', 'mcpTools', 'raw', 'paths'] as const) {
    const cells: MatrixRow['cells'] = {}
    for (const h of agents) {
      const merged = mergeCapLines(bindRole(bounds, h, ctx).report.filter((l) => l.cap === k))
      if (merged) cells[h] = merged
    }
    if (Object.keys(cells).length) rows.push({ cap: k, active: true, cells })
  }
  return rows
}

/** 工具栏降级标记用：这张卡在这家上哪些限制打了折扣 */
export function degradedLines(bounds: RoleBounds | undefined, kind: HarnessId, ctx: BindingContext = {}): BindingLine[] {
  return bindRole(bounds, kind, ctx).report.filter((l) => l.level === 'degraded' || l.level === 'unsupported')
}
