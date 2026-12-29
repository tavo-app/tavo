// omp 在 ACP 协议层的取值（ACP 通用化 P0「拆」任务 6）：transport.ts 只认 `AcpProtocolProfile`（`acp/profile.ts`），
// omp 的那几处字面量都搬到这里。取值逐字照拆之前的 transport.ts —— 协议层金样（`acp/ompGolden.transport.test.ts`）
// 比的是写给 omp 的原始行，一个字节不许变。
//
// electron-free（`acp/electronFree.test.ts` 钉着）：transport 在 `node --test` 下裸跑时也要用它。
import type { AcpProtocolProfile, AcpTexts } from '../acp/profile.ts'
import { tm } from '../../../shared/i18n/current.ts'
import { parseToolRejects } from './contract.ts'
import { createSelfRunSignalReader, SELF_RUN_SILENCE_MS } from './selfRunSignal.ts'

// 协议层报给用户的那几句（P2a 任务 3 从 transport.ts / translator.ts 收过来）：原来就走词典的照用原键与原参数；
// 两句原来写死中文的（「这一轮失败了」「进程已结束」）进了词典，中文逐字照旧
const ompTexts: AcpTexts = Object.freeze({
  turnFailed: () => tm('chat.omp.turnFailed'),
  sessionLost: () => tm('chat.omp.sessionLost'),
  switchFailed: (reason: string) => tm('chat.omp.switchFailed', { reason }),
  switchUnanswered: () => tm('chat.omp.switchUnanswered'),
  processGone: () => tm('errCore.omp.processGone'),
  noProject: () => tm('chat.omp.noProject'),
  exited: (code: string, signal: string) => tm('errCore.omp.exited', { code, signal }),
  notRunning: () => tm('errCore.omp.notRunning'),
  rpcTimeout: (method: string, ms: number) => tm('errCore.omp.rpcTimeout', { method, ms }),
  rpcFailed: (method: string) => tm('errCore.omp.rpcFailed', { method }),
  toolsDegraded: (tools: string) => tm('chat.omp.toolsDegraded', { tools }),
  // omp 两轮之间重配 MCP 只为笔纵按需载入（`bizoneOnDemand.ts`），所以是笔纵那句
  mcpReloadFailed: (reason: string) => tm('chat.bizone.reloadFailed', { reason }),
  // 带角色的会话没接受模型 / 强度（P2b 任务 8 从 transport 收过来）：原键原文，中文照旧。不给 roleEffortDropped（不声明 roleEffortOptional）
  roleModelRefused: () => tm('errCore.chat.personalRoleModelRefused'),
  notSent: () => tm('errCore.omp.notSent')
})

// **整份冻住（含嵌套对象）**：这是全进程一份、所有 omp 会话共用的声明，哪个会话改了它的字段就改了所有会话。
// 冻住不改报文：键序与取值照旧（协议层金样比的是原始行）。函数本身不冻（`parseToolRejects` 是 `contract.ts` 的导出）。
export const ompAcpProtocol: AcpProtocolProfile = Object.freeze({
  logTag: '[omp]',
  clientCapabilities: Object.freeze({
    fs: Object.freeze({ readTextFile: false, writeTextFile: false }),
    terminal: false,
    // **必须声明**：不声明的话 omp 直接拒掉需要问用户的工具，
    // 而不是「省掉第二条通道」（`acp/translator.ts` 文件头记着两条通道的关系）
    elicitation: Object.freeze({ form: true })
  }),
  // 没配 provider 时 configOptions 里没有 'model' 这一项（见下面 missingModel）；'mode'（default / plan）不是我们的「模型 / 强度」。
  // 照今天只按 id 认、不看类别（omp 的三项其实都带类别，但改认法就是改它的行为，P2a 任务 4 有意不动）
  config: Object.freeze({ categories: false, ids: Object.freeze({ model: 'model', effort: 'thinking' }) }),
  // 会话中途的 config_option_update / available_commands_update / current_mode_update 照今天丢
  liveUpdates: false,
  // **没配 provider 的唯一判据**（2026-09-02 在 18.1.2 上实测：没配时 configOptions 只有 mode 与 thinking 两项）。
  // transport 发的是 'setup' 而不是 'auth' —— 'auth' 会让工具栏摆出「去登录」，那条路只认 claude/codex，点下去是死路。
  // `error` 是中止握手抛的那句；握手失败那支用 `matches` 认出它，不再重复报一条致命错。
  missingModel: Object.freeze({
    message: () => tm('chat.omp.noProvider'),
    error: 'TAVO harness 还没配 provider',
    matches: (m: string) => /还没配 provider/.test(m)
  }),
  // 照今天：有 resumeId 就只发 session/resume（omp 不重放历史；它 initialize 时声明了什么都一样，金样钉着报文）。
  // 不声明 isAuthRequired / isSetupError：续接报错照今天只问 isSessionGone
  resume: 'resume-only',
  // 照今天：session/close 是通知、发完当场结束进程（P2a 任务 5 起通用声明改按请求发）
  close: 'notify',
  // 恒能续接（session/resume），空闲回收照常收
  reapable: () => true,
  // 收尾口径照今天（任务 5 复核修复时通用声明改成 'strict'，omp 不跟：金样与老行为都不动）。
  // 只有一样 2026-12-10 起和 'strict' 相同：没开成 / 没开成就被关掉时把欠着的那一轮收掉（transport 的 turnOwed），不然用户的下一条一直停在排队里
  lifecycle: 'legacy',
  // 系统提示走启动参数（`--append-system-prompt=`，`omp/acpLaunch.ts`）：协议层不加字段、不拼前缀，报文照旧（P2a 任务 6）
  systemPrompt: 'launch-arg',
  // 上游在内存与磁盘都找不到那个会话时直接抛（`acp-agent.ts:1258-1270`）。omp 那边 message 只是 "Internal error"，
  // 匹配得上是因为 transport 的 `rpcError` 把 `data.details`（"ACP session not found: <id>"）拼进了 message
  isSessionGone: (e: Error) => /not found/i.test(String(e.message)),
  // 永不进待登录（P2a 任务 11）：不声明 isAuthRequired / isSetupError，登录方式恒空（「没配 provider」照今天走 missingModel 那条 setup）
  authPlans: () => [],
  // 上游把 `--tools` 里不认识的工具名点名报出来（`contract.ts` 的文案说明）：transport 减掉那几个重起一次
  parseToolRejects,
  agentName: () => tm('roles.harness.omp'),
  texts: ompTexts,
  // 四个选项都实测见过：allow_once / allow_always / reject_once / reject_always。**只用 *_once** ——
  // *_always 会在 omp 那侧记住（`session-tools.ts:832-836` 写进 #acpPermissionDecisions），等于我们替用户改了他的配置。
  // 照今天：不看选项（omp 的 optionId 就是这四个名字），「已取消」也按拒绝回。键序是报文里的顺序（协议层金样比原始行）
  permissionResult: (decision: 'allow' | 'deny' | 'cancelled') => ({
    outcome: { outcome: 'selected', optionId: decision === 'allow' ? 'allow_once' : 'reject_once' }
  }),
  // 照今天：omp 按自己的审批档（`--approval-mode`）决定问不问，问来的一律弹卡；按停不替挂着的卡回话（P2a 任务 7 起通用声明改由宿主先判、按停回已取消）
  approvals: 'agent-enforced',
  cancelApprovalsOnInterrupt: false,
  // 它自己起的那一段（长命令被放到后台，一轮说完以后跑完，它把结果塞回会话接着干）什么都不推给我们，这时发消息它回
  // -32003 + `data.reason:'session_busy'`（18.17.0 `acp-agent.ts` 的 `sessionBusy`）。不算失败：等它空下来原样再发（`acp/profile.ts` 的 `busyHold`）
  busyHold: Object.freeze({ code: -32003, reason: 'session_busy' }),
  // 那一段的开头、结尾、内容由我们带进去的引擎扩展从 stderr 报上来（`omp/selfRunSignal.ts`）：发消息之前界面就知道它在忙、看得见、按得了停。
  // 扩展没带上 / 没加载（旁路没通）时照今天，上面那条 busyHold 兜着
  // 忙碌兜底：19.x 不会自己接着干（这条在真引擎上应当永远不触发）；换了版本开始自己干、旁路又没接上时，靠它从 ACP 帧上看出来
  selfRunFromFrames: true,
  selfRunSignal: Object.freeze({ reader: createSelfRunSignalReader, silenceMs: SELF_RUN_SILENCE_MS }),
  // 照今天：prompt 的响应缺 token 时补 0；花费不看币种（上游今天恒为 'USD'，`acp-agent.ts:2150-2159`）
  usage: Object.freeze({ missing: 'zero', usdOnly: false }),
  // 两条审批通道按时序 + 文本配对（`acp/translator.ts` 文件头）
  elicitation: 'omp-paired',
  // omp 的 -32603 原因只在 data.details（见 isSessionGone 那条）
  richErrorData: false,
  // 「没有项目目录」等照今天标 kind:'setup'
  setupKind: true
} satisfies AcpProtocolProfile)
