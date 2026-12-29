// 通用 ACP agent 的协议层声明（ACP 通用化 P2a 任务 3 起）：`AcpProtocolProfile` 每加一个字段，omp 取今天的值（`omp/acpProtocol.ts`），
// 通用取值集中在这里 —— 不等启动器（任务 12）就能拿假 agent 测。`GenericProtocolInput` 之后每个任务各往里补一项，任务 12 接数据声明。
//
// 取值都按 ACP 规范（schema 1.35.0）走，不照 omp 的实现细节：
//   · 不声明 elicitation 能力、也不答（omp 那条「配对第二条审批通道」是它自己的实现，不是协议的）；
//     数据声明写了 `elicitation: 'form'` 的（P2f）才声明 `elicitation.form`，表单摆成征询卡（`acp/formCards.ts`）
//   · 审批回包按选项的 kind 认、永不选 `*_always`；没有 `*_once` 可选就回 cancelled（协议给了这一档）
//   · PromptResponse.usage 缺就是缺，不补 0；只有 USD 的花费进 costUsd
//   · 报错原因认 data 的几种常见形状（S3）；报错不标 kind:'setup'（S-a，会把人引到老三家的设置流程）
//   · 配置项先按类别认、分组的选项展平；会话中途的配置变化要接（P2a 任务 4）
//   · 审批由宿主先判（白名单 + 工作区 + 来源规矩，`acp/approvalPolicy.ts`），按停时挂着的卡先回 cancelled（P2a 任务 7）
//   · 续接按对方声明的能力三级兜底（resume → load → 新开并明说），关会话按请求发（声明了 close 才发、等回包），
//     既不能 resume 也不能 load 的不让空闲回收收（P2a 任务 5）；超时 / 进程半路退出不算「会话没了」（S1）
//   · 模式锁（`askFirst` / `askingModes`）照数据声明给，不声明就不管模式（P2a 任务 8）；「没先问就动手」的检测跟着 host-policy 走
//   · 登录（P2a 任务 11）：-32000 = 要登录、按数据声明的 setupErrors 认「要配置」，两样都进 transport 的待登录（`phase: 'auth'`）；
//     登录方式按 `acp/auth.ts` 的 `planAuthMethods` 分类；initialize 声明 `auth.terminal`（我们能在终端里跑登录命令）
//
// **通用层不依赖 omp**：这个文件不 import `omp/*`、代码里不写 `'omp'` 字面量（`scripts/check-agent-ids.mjs` 只许减）；注释里提到 omp 只为对照它的取值。整份冻住（含嵌套对象）：同一家 agent 的所有会话共用一份。
// electron-free（`acp/electronFree.test.ts` 钉着）。
import { tm } from '../../../shared/i18n/current.ts'
import { ONCE_FORBIDDEN_RE, acpVersionBelow, parseAcpVersion, type AcpAgentDecl, type AcpFieldRef, type AcpLoginDecl } from '../../../shared/acpAgentDecl.ts'
import type { AcpPermissionOption, AcpProtocolProfile, AcpTexts } from './profile.ts'
import { resumeLevelOf } from './capabilities.ts'
import { isSetupError, planAuthMethods } from './auth.ts'

/** 造一份通用声明要的输入。任务 3 起有身份两项，后续任务各加字段 */
export interface GenericProtocolInput {
  /** 数据声明里的 id（日志前缀用） */
  id: string
  /** 给用户看的名字，文案里的 {agent} */
  displayName: string
  /** 认不出配置项类别时退而按 id 认的模型 / 强度那两项（P2a 任务 4）。不给 = 只按类别认，认不出就不发 set_config_option */
  configIds?: { model?: string; effort?: string }
  /** 系统提示怎么送（P2a 任务 6，取值见 `AcpProtocolProfile.systemPrompt`；任务 12 把数据声明的 `{ launchArg }` 映射成 'launch-arg'）。
   *  不给 = 'acp'：对方声明了通道就走通道，没声明自动退成拼在第一条消息前面 */
  systemPrompt?: AcpProtocolProfile['systemPrompt']
  /** 模式锁（P2a 任务 8）：「动手前先问」的那个模式，照 `AcpProtocolProfile.askFirst`。不给 = 不管模式 */
  askFirst?: { value: string; configId?: string }
  /** 算「先问」的那几个模式，照 `AcpProtocolProfile.askingModes`（非空才判） */
  askingModes?: readonly string[]
  /** 数据声明的 `login`（P2a 任务 11）：方法分类覆盖、单独跑的登录参数、哪些报错算「要配置」。不给 = 只按对方报的 schema 分类、不认 setup 类报错 */
  login?: AcpLoginDecl
  /** 数据声明的 `exec.args`：schema 终端型登录方法的参数拼在它后面。不给 = 没有这类终端型方法（只给说明，N-e） */
  execArgs?: readonly string[]
  /** 数据声明的 `docsUrl`：说明型登录方法带上。不给 = 不带链接 */
  docsUrl?: string
  /** 数据声明的 `versions`（P2d）：实测过的版本范围 `[min, below)`，对方报的不在里面就不开。不给 = 不查 */
  versions?: AcpAgentDecl['versions']
  /** 数据声明的 `searchWithoutPath`（P2d），照 `AcpProtocolProfile.searchWithoutPath`。不给 = 不知道 */
  searchWithoutPath?: 'cwd'
  /** 数据声明的 `startsBeforeAsking`（P2d），照 `AcpProtocolProfile.startsBeforeAsking` */
  startsBeforeAsking?: true
  /** 数据声明的 `askToolName`（P2d），照 `AcpProtocolProfile.askToolName`。不给 = 不认名字 */
  askToolName?: AcpAgentDecl['askToolName']
  /** 以下是数据声明的通用字段（P2f 任务 1）：只透传，行为由后面的任务接上 */
  askToolNameFrom?: AcpAgentDecl['askToolNameFrom']
  askKindFromName?: AcpAgentDecl['askKindFromName']
  askKindOverridesOther?: AcpAgentDecl['askKindOverridesOther']
  askTitleTarget?: AcpAgentDecl['askTitleTarget']
  locationsFrom?: AcpAgentDecl['locationsFrom']
  askFirstAlways?: true
  managedConfig?: AcpAgentDecl['managedConfig']
  privateRequests?: AcpAgentDecl['privateRequests']
  busyRetry?: AcpAgentDecl['busyRetry']
  elicitation?: AcpAgentDecl['elicitation']
  withheldSlash?: AcpAgentDecl['withheldSlash']
  /** 以下是数据声明的 P2g 通用字段（P2g 任务 1）：只透传，行为由后面的任务接上 */
  refuseProjectPaths?: AcpAgentDecl['refuseProjectPaths']
  askToolFrom?: AcpAgentDecl['askToolFrom']
  onceOptionIds?: AcpAgentDecl['onceOptionIds']
  configLocks?: AcpAgentDecl['configLocks']
  askDenyNames?: AcpAgentDecl['askDenyNames']
  clientCapabilitiesMeta?: AcpAgentDecl['clientCapabilitiesMeta']
}

/** 对方报来的一段短文字（版本号）要放进报错：不可信，只认数字 / 字符串，去 C0 / C1 控制字符、双向控制符（U+202A–202E、U+2066–2069）
 *  与零宽字符（U+200B–200F、U+FEFF），截到 32 个字符 */
function cleanVersionText(v: unknown): string {
  if (typeof v !== 'number' && typeof v !== 'string') return ''
  return Array.from(String(v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')).slice(0, 32).join('')
}

/** id 或 kind 说着「永久 / 总是 / 自动运行」的选项：永不选，会在对方那边记住，等于替用户改了他的配置 */
function foreverOption(o: AcpPermissionOption): boolean {
  return ONCE_FORBIDDEN_RE.test(o.optionId) || ONCE_FORBIDDEN_RE.test(o.kind)
}

/** transport 的 rpcError 把对方的 JSON-RPC error 原样挂在 `rpc` 上；没有（超时、进程退出、进程不在）就是 undefined */
const rpcOf = (e: Error): { code?: number; message?: string; data?: unknown } | undefined =>
  (e as Error & { rpc?: { code?: number; message?: string; data?: unknown } }).rpc

/** 旧字段 `askToolNameFrom` 说的位置 → 内部形状里的路径（都在请示的 toolCall 上） */
const LEGACY_NAME_PATH: Readonly<Record<NonNullable<AcpAgentDecl['askToolNameFrom']>, readonly string[]>> = { name: ['name'], 'meta.toolName': ['_meta', 'toolName'], title: ['title'] }
/** 深冻一份纯数据（握手附注用：拷过的那份连同里层一起冻上） */
function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k])
    Object.freeze(v)
  }
  return v
}
function frozenRef(at: AcpFieldRef['at'], path: readonly string[]): AcpFieldRef {
  return Object.freeze({ at, path: Object.freeze([...path]) })
}

/** 工具身份怎么认的内部形状（P2g 任务 3）：写了 `askToolFrom` 就是它；旧声明 `askToolName: X` + `askToolNameFrom: F`
 *  换算成 `{ name: { at: 'toolCall', path: F 的路径 }, mcp: { split: X } }`（OpenCode / Qwen / Kimi 据此解读，逐字节同换算前）；
 *  都没写 = undefined（翻译器照今天只从 toolCall.name 读名字、不拆）。整份深冻、不冻调用方的对象 */
export function toolFromOf(input: Pick<GenericProtocolInput, 'askToolName' | 'askToolNameFrom' | 'askToolFrom'>): NonNullable<AcpAgentDecl['askToolFrom']> | undefined {
  const v = input.askToolFrom
  if (v) {
    const name = v.name === undefined ? undefined : v.name === 'title-prefix' ? ('title-prefix' as const) : frozenRef(v.name.at, v.name.path)
    const m = v.mcp
    const mcp = m === undefined ? undefined : 'split' in m ? Object.freeze({ split: m.split }) : Object.freeze({ server: frozenRef(m.server.at, m.server.path), tool: frozenRef(m.tool.at, m.tool.path) })
    return Object.freeze({ ...(name !== undefined ? { name } : {}), ...(mcp ? { mcp } : {}) })
  }
  // 只写了 askToolNameFrom（数据声明校验不许，直接造协议声明的测试会这样写）：照换算前，名字照它的位置读、不拆
  if (!input.askToolName && !input.askToolNameFrom) return undefined
  const name = frozenRef('toolCall', LEGACY_NAME_PATH[input.askToolNameFrom ?? 'name'])
  return Object.freeze(input.askToolName ? { name, mcp: Object.freeze({ split: input.askToolName }) } : { name })
}

export function createGenericAcpProtocol(input: GenericProtocolInput): AcpProtocolProfile {
  const agent = input.displayName
  const toolFrom = toolFromOf(input)
  const texts: AcpTexts = Object.freeze({
    turnFailed: () => tm('chat.acp.turnFailed', { agent }),
    sessionLost: () => tm('chat.acp.sessionLost', { agent }),
    switchFailed: (reason: string) => tm('chat.acp.switchFailed', { agent, reason }),
    switchUnanswered: () => tm('chat.acp.switchUnanswered', { agent }),
    processGone: () => tm('errCore.acp.processGone', { agent }),
    noProject: () => tm('chat.acp.noProject', { agent }),
    exited: (code: string, signal: string) => tm('errCore.acp.exited', { agent, code, signal }),
    notRunning: () => tm('errCore.acp.notRunning', { agent }),
    rpcTimeout: (method: string, ms: number) => tm('errCore.acp.rpcTimeout', { agent, method, ms }),
    rpcFailed: (method: string) => tm('errCore.acp.rpcFailed', { agent, method }),
    toolsDegraded: (tools: string) => tm('chat.acp.toolsDegraded', { agent, tools }),
    mcpReloadFailed: (reason: string) => tm('chat.acp.mcpReloadFailed', { agent, reason }),
    // 带角色的会话（P2b 任务 8，P2a 交接 9 / 10）：没接受角色要的模型 / 强度 → 致命、说出是哪家；没有强度项 → 丢掉强度、提示一次
    roleModelRefused: () => tm('chat.acp.roleModelRefused', { agent }),
    roleEffortDropped: () => tm('chat.acp.roleEffortDropped', { agent }),
    notSent: () => tm('chat.acp.notSent')
  })
  // 登录声明拷一份（只读用），方法分类按它与 execArgs / docsUrl 算
  const login = input.login
  const setupErrors = login?.setupErrors
  const versions = input.versions ? Object.freeze({ ...input.versions }) : undefined
  const authHow = { ...(login ? { login } : {}), ...(input.execArgs ? { execArgs: [...input.execArgs] } : {}), docsUrl: input.docsUrl ?? '' }
  return Object.freeze({
    logTag: `[acp:${input.id}]`,
    // 协议版本（P2a 任务 12，S9）：TAVO 只会说 1；对方报别的（含没报）就不开，不硬跑一个不认识的协议。
    // 对方报的版本是不可信的文字，洗过再放进报错（cleanVersionText）；字符串加引号显示（报 '1' 时读成「报的是 "1"」，不和「只认 1」自相矛盾）。
    // 协议版本过了再看它自己的版本（P2d）：声明了实测范围的，没报、读不懂（含预发布写法）、不在范围里都不开 —— 「动手前先问」靠它认我们给的
    // 那份配置，没试过的版本认不认不知道
    acceptInitialize: (res: Readonly<Record<string, unknown>>) => {
      const v = res?.protocolVersion
      if (v !== 1) {
        const clean = cleanVersionText(v)
        const shown = clean === '' ? '?' : typeof v === 'string' ? `"${clean}"` : clean
        return tm('errCore.acp.protocolMismatch', { agent, version: shown, url: input.docsUrl ?? '' })
      }
      if (!versions) return null
      const info = res.agentInfo
      const raw = typeof info === 'object' && info !== null ? (info as { version?: unknown }).version : undefined
      const got = parseAcpVersion(raw)
      const min = parseAcpVersion(versions.min)
      const below = parseAcpVersion(versions.below)
      if (got && min && below && !acpVersionBelow(got, min) && acpVersionBelow(got, below)) return null
      return tm('errCore.acp.versionUntested', { agent, version: cleanVersionText(raw) || '?', min: versions.min, below: versions.below, url: input.docsUrl ?? '' })
    },
    // 键序就是 initialize 报文里的顺序。不读写文件、不开终端（那两样要宿主自己实现，P2a 不做）；不声明 elicitation（见文件头）。
    // `auth.terminal`（P2a 任务 11）：我们能在终端里跑对方给的登录参数（主进程起 PTY，`acp/loginPty.ts`），对方据此报 terminal 型登录方法
    clientCapabilities: Object.freeze({
      fs: Object.freeze({ readTextFile: false, writeTextFile: false }),
      terminal: false,
      auth: Object.freeze({ terminal: true }),
      // 声明了表单型提问的（P2f）才多这一项、排在最后：没声明的报文一个字节不变
      ...(input.elicitation === 'form' ? { elicitation: Object.freeze({ form: Object.freeze({}) }) } : {}),
      // 厂商附注（P2g `clientCapabilitiesMeta`，如 Copilot 的 github.com/copilot.interactive）：声明了才多这一项、排在最后；
      // 深拷一份（声明校验已保证是纯 JSON、带命名空间、不超过 2KB）。没写的报文一个字节不变
      ...(input.clientCapabilitiesMeta ? { _meta: deepFreeze(structuredClone(input.clientCapabilitiesMeta)) } : {})
    }),
    // 先按 schema 的配置项类别（model / thought_level / mode）认，认不出再按声明的 id；没声明就不带 ids —— 不猜一个名字去发。
    // 拷一份再冻：不冻调用方传进来的对象
    config: Object.freeze({ categories: true, ...(input.configIds ? { ids: Object.freeze({ ...input.configIds }) } : {}) }),
    roleEffortOptional: true,
    // 会话中途的 config_option_update 要接（握手期到的记下、握手完补发，见 transport 的 noteConfigUpdate）
    liveUpdates: true,
    // 没有模型配置项不算致命：照常握手（要不要引导去配，由登录 / 配置那几个任务定）
    missingModel: null,
    // 有 resumeId 时按对方 initialize 声明的能力接：resume → load → 新开并明说（transport 的 handshake）
    resume: 'by-capability',
    // 对方声明了 sessionCapabilities.close 才发 session/close，按请求发、等回包（最多 2 秒）再结束进程
    close: 'request-by-capability',
    // 接得回上下文（声明了 resume 或 loadSession）才让空闲回收收（G4）
    reapable: (caps) => resumeLevelOf(caps) !== 'none',
    // 收尾口径从严（任务 5 复核）：握手中途进程退出算致命、退役进程的报文一律丢、session/new 成功了才换掉旧 id
    lifecycle: 'strict',
    // 系统提示：默认先试 ACP 通道，对方没声明 / 不认就拼在第一条非显式消息前面（transport 管退路与送达状态）
    systemPrompt: input.systemPrompt ?? 'acp',
    // S1：对方回了 JSON-RPC 错误（transport 的 rpcError 把它原样挂在 `rpc` 上）就算会话没了 —— -32002（schema 的 Resource not found）
    // 是本义，别的错误码也按没了处理、新开并明说；-32000（auth_required）除外，那是要登录，不是会话没了（任务 11 接成待登录）。
    // 没有 `rpc` 的（等回包超时、进程半路退出、进程不在）一律不算：那是瞬时故障，清掉 resumeId 就再也接不回原来那段对话。
    // 这一档排在 isAuthRequired / isSetupError 之后才问（transport 的 resumeErrorKind）
    isSessionGone: (e: Error) => {
      const rpc = (e as Error & { rpc?: { code?: unknown } }).rpc
      return !!rpc && rpc.code !== -32000
    },
    // 要登录（P2a 任务 11）：schema 的 auth_required = -32000，只认对方真回的 JSON-RPC 错误（超时 / 进程退出不算）
    isAuthRequired: (e: Error) => rpcOf(e)?.code === -32000,
    // 要配置：按数据声明的 setupErrors（code 对得上且 data / data.message / data.details 里有 dataMatch），没声明不认
    isSetupError: (e: Error) => {
      const rpc = rpcOf(e)
      return !!rpc && isSetupError(rpc, setupErrors)
    },
    // 登录方式（P2a 任务 11）：对方 initialize 报的 authMethods 按声明分类（`acp/auth.ts`）；`_meta.terminal-auth.command` 不读
    authPlans: (raw: unknown) => planAuthMethods(raw, authHow),
    agentName: () => agent,
    texts,
    permissionResult(decision: 'allow' | 'deny' | 'cancelled', options: readonly AcpPermissionOption[]): unknown {
      const cancelled = { outcome: { outcome: 'cancelled' } }
      if (decision === 'cancelled') return cancelled
      const kind = decision === 'allow' ? 'allow_once' : 'reject_once'
      // 写了 onceOptionIds：只选 id 一字不差且 kind 对得上的；没写：第一个 kind 对的。两种都永不选 id / kind 说着「永久」的
      const wanted = input.onceOptionIds?.[decision === 'allow' ? 'allow' : 'reject']
      const hit = wanted !== undefined
        ? options.find((o) => o.optionId === wanted && o.kind === kind && !foreverOption(o))
        : options.find((o) => o.kind === kind && !foreverOption(o))
      // 找不到对应的 *_once（或这张卡是按停时被取消的）：回 cancelled，绝不拿 *_always 或反方向的那个凑数；选中的 kind 运行时再核一次
      return hit && (hit.kind === 'allow_once' || hit.kind === 'reject_once') ? { outcome: { outcome: 'selected', optionId: hit.optionId } } : cancelled
    },
    // 审批由宿主先判（P2a 任务 7，D7 + S4）：不论它自己的档位，思考与工作区之内的读 / 搜索直接放行，其余按来源规矩
    //（只有电脑前亲手发的那一轮弹卡，别的来源直接拒并说原因）；按停时挂着的卡先回「已取消」，免得它干等、3 秒后被杀
    approvals: 'host-policy',
    cancelApprovalsOnInterrupt: true,
    ...(input.searchWithoutPath ? { searchWithoutPath: input.searchWithoutPath } : {}),
    ...(input.startsBeforeAsking ? { startsBeforeAsking: true as const } : {}),
    ...(input.askToolName ? { askToolName: input.askToolName } : {}),
    ...(input.askToolNameFrom ? { askToolNameFrom: input.askToolNameFrom } : {}),
    ...(input.askKindFromName ? { askKindFromName: input.askKindFromName } : {}),
    ...(input.askKindOverridesOther ? { askKindOverridesOther: true as const } : {}),
    ...(input.askTitleTarget ? { askTitleTarget: input.askTitleTarget } : {}),
    ...(input.locationsFrom ? { locationsFrom: input.locationsFrom } : {}),
    ...(input.askFirstAlways ? { askFirstAlways: true as const } : {}),
    ...(input.managedConfig ? { managedConfig: input.managedConfig } : {}),
    ...(input.privateRequests ? { privateRequests: input.privateRequests } : {}),
    ...(input.busyRetry ? { busyRetry: input.busyRetry } : {}),
    ...(input.elicitation ? { declElicitation: input.elicitation } : {}),
    ...(input.withheldSlash ? { withheldSlash: input.withheldSlash } : {}),
    ...(input.refuseProjectPaths ? { refuseProjectPaths: input.refuseProjectPaths } : {}),
    ...(input.askToolFrom ? { askToolFrom: input.askToolFrom } : {}),
    ...(toolFrom ? { toolFrom } : {}),
    ...(input.onceOptionIds ? { onceOptionIds: input.onceOptionIds } : {}),
    ...(input.configLocks ? { configLocks: input.configLocks } : {}),
    ...(input.askDenyNames ? { askDenyNames: input.askDenyNames } : {}),
    ...(input.clientCapabilitiesMeta ? { clientCapabilitiesMeta: input.clientCapabilitiesMeta } : {}),
    usage: Object.freeze({ missing: 'missing', usdOnly: true }),
    elicitation: 'off',
    richErrorData: true,
    cleanErrorText: true,
    setupKind: false,
    // 模式锁（P2a 任务 8）：声明了才带；拷一份再冻（不冻调用方传进来的对象）
    ...(input.askFirst ? { askFirst: Object.freeze({ ...input.askFirst }) } : {}),
    ...(input.askingModes ? { askingModes: Object.freeze([...input.askingModes]) } : {})
  } satisfies AcpProtocolProfile)
}
