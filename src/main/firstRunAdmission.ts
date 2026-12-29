// 首启确认之前的主进程闸（2026-11-27，首启 C 期任务 6；设计稿 4.1 C-04；护栏 03b「首启选择」）。
// **零 import**：index.ts 把它注入 ipcGuard 的准入回调（setIpcAdmission），单测直接跑。
//
// 没有合法 firstRunChoiceVersion（新装还没点「确认并继续」、偏好坏了重弹）时：
// · FIRST_RUN_GATED 里的通道一律拒（抛错）：起会话、起终端、装插件、登记项目，以及会起子进程 / 花钱的那几条
//   （一次性提炼、知识库索引、助手简报重试、装 / 登录 CLI、云执行探测与推送、语音识别）。
//   渲染层在那之前本来就不该调它们；这道闸兜的是「哪条旁路漏了」——比如房间发送（room:prepareSendStart → room:decideSend
//   经 target.enqueue 直接调 startManagedPane，全程不经过 agentChat:start）。
// · FIRST_RUN_QUIET 里的只读查询**不调 handler**，回一个「还没查」的替身（修订 1，裁定 3）：它们一调就会起探测进程
//   （claude auth status / codex login status、claude --help / codex --version、codex app-server），确认前一个都不许起。
//   替身带 `unchecked: true`（模型目录是 `note: 'first-run-pending'`）：调用方**不许把它当最终结论缓存**，
//   确认成功后 FirstRunChoices 发一次「配置变了」（cliSetupSignal），正摆着这些状态的界面据此重查。
// 两份名单是否齐全由 firstRunAdmissionCoverage.test.ts 扫描钉着：新加一个能起东西 / 起子进程的 IPC，不写明确认前怎么办那条测试就红。
//
// 偏好坏了的老用户（damaged，没有版本号）确认前：画布恢复时的终端 / 对话被拒（占位空着，确认后 FirstRunChoices 补跑 materializeCanvas）；
// 定时任务到点开的对话也会被拒、记一次失败运行 —— 这是这道闸唯一会让用户看得见的副作用。

export const FIRST_RUN_GATED = [
  'vector:open',
  'vector:download',
  'agentChat:start',
  'dispatch:create', // 查那家装没装、登没登录，随后就起一个新会话
  'agentChat:switchAgent', // 换 agent = 起一个新会话并把话发出去
  'botTalk:send',
  'botTools:send', 'botTools:answer', // Native Bot runs/continues via a main-only port, not agentChat:start IPC.
  'botTools:merge', // Moves the mainline and runs the project's regression command.
  'botRelayRun:start',
  'botSubscription:action', 'botClaudeFile:action', 'botTalk:prepareClaudeFile',
  'botRelayRun:claudePreflight',
  'botRelayRun:patch',
  'botRelaySetup:view',
  'botRelaySetup:action',
  'room:prepareSend',
  'room:prepareSendStart',
  'room:decideSend',
  'pty:create',
  'plugins:install',
  'projects:addViaDialog',
  'projects:pickForFrame',
  'projects:relocate',
  'projects:ensureStarter',
  // 修订 1（裁定 5）：会起子进程 / 花钱的。首启 A 屏的装 / 登录都在确认之后，不受影响
  'agentChat:distillSummary',
  // 技能库冲突页让 AI 写分工 / 真选一次：一次性调用，花钱
  'skillConflicts:propose', 'skillConflicts:choose',
  'wiki:indexStart',
  'assistant:reportBriefRetry',
  'cliAuth:startInstall',
  'cliAuth:startLogin',
  'omp:startLogin',
  // 机器库（2026-12-16）：检查一台机器 / 改项目在机器上的路径都会经 SSH 起进程（hello），取代旧的 cloudExecution:probe / provisionPush
  'cloudMachines:probe',
  // 「填 IP 就能用」（2026-12-21）：连接 / 安装会经 SSH 起进程、写服务器
  'cloudMachines:setupAct',
  'agentChat:planCloudTest', 'agentChat:cloudEvidence', 'agentChat:temporaryCommandEvidence', 'cloudExecution:testProject', 'cloudExecution:setManualEnabled',
  'cloudMachines:setProject',
  // 远程 AI 子任务（第二期）：读日志 / 停 / 丢弃走 SSH，取回 / 拉回起 git（取回还走 SSH）。确认前本来不会有子任务，这道闸兜旁路
  'cloudTasks:log', 'cloudTasks:cancel', 'cloudTasks:fetch', 'cloudTasks:pull', 'cloudTasks:discard',
  'stt:start',
  // 修订 1：扫描（起子进程那一类）找出来的、不依赖已有会话就会起 AI CLI 的用户动作：加 / 删账号（claude / codex auth）、列 omp 服务商、发助理卡片
  'accounts:add',
  'accounts:remove',
  'assistant:sendCardDecide',
  // ACP 通用化 P2a 任务 11b：通用 ACP 会话的登录（起登录终端、让对方登录、重连会起进程）。经 live.acp.* 成员调用与按引用传的 spawnDirectPty，
  // 覆盖扫描追不到，firstRunAdmission.test.ts「acp login channels are first-run gated」按名字钉着。确认前本来没有会话，这道闸兜旁路
  'agentChat:acpAuthenticate',
  'agentChat:acpOpenLogin',
  'agentChat:acpReconnect',
  // 没开对话的登录（P2c-2 任务 2）：同样起登录终端 / 第三方进程，同一条测试按名字钉。两个撤销（acpCliCancelLogin / acpCancelLogin）只停不起，不进来
  'agentChat:acpCliOpenLogin',
  'agentChat:acpCliAuthenticate',
  // ACP 通用化 P2b 任务 5：只握手的预检会起第三方进程（经启动声明的 profiles.launch.launch 成员调用与注入的 transport），覆盖扫描追不到，
  // firstRunAdmission.test.ts「precheck is first-run gated (pinned by name)」按名字钉着。确认前抛错而不是回替身：替身会被当成「检测过了」
  'agentChat:acpPrecheck'
] as const

/** 确认前不调 handler、回替身的只读查询（修订 1，裁定 3）。omp:usage 回 null（= 和 omp 没装时一样）；
 *  omp:listAuthProviders 回 []（任务 6 复审挂账：它是只读的服务商名单，额度条 / 模型菜单确认前也会问，抛错不如空表）；
 *  agentChat:acpCatalog 回 { entries: [], unchecked: true }（ACP 通用化 P2b 任务 3a：设置页「更多 agent」的只读目录，handler 会对每家跑一次 which）；
 *  agentChat:acpPeek 回 { ok: false, reason: 'unknown' }（P2c-2 任务 1：新 agent 的只读状态。它本来就不起进程，进这里是为了确认前不抛错 —— 空对话一挂上就会问） */
export const FIRST_RUN_QUIET = ['cliAuth:check', 'agent:probe', 'agentChat:modelCatalog', 'omp:usage', 'omp:listAuthProviders', 'botTalk:ready', 'botTalk:models', 'agentChat:acpCatalog', 'agentChat:acpPeek'] as const

/** 账号 id 的形状：与 shared/accounts.ts 的 DEFAULT_ACCOUNT_ID / ACCOUNT_ID_RE 同一份（本文件零 import，内联；firstRunAdmission.test.ts 比对着）。
 *  替身原样回传渲染层给的 accountId，不合格的（超长、带路径、乱码）丢掉 */
const ACCOUNT_ID_SHAPE = /^(?:default|acc-[a-z0-9]{8})$/

/** id 的形状（cliAuth:check 替身用：别的 id 形状的参数是 ACP agent，不冒充 claude） */
const STUB_ID_SHAPE = /^[a-z][a-z0-9-]{0,31}$/

const gated: ReadonlySet<string> = new Set(FIRST_RUN_GATED)

/** 做过首启选择没有：版本号是非负整数就算（旧一点的版本也算点过，与 telemetryGate 同口径） */
export function firstRunChosen(p: { firstRunChoiceVersion?: unknown }): boolean {
  const v = p.firstRunChoiceVersion
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

/** 不在 GATED → 放行（QUIET 也算放行：它不抛错，走替身）；在 GATED → 做过首启选择才放行 */
export function admitBeforeFirstRun(channel: string, p: { firstRunChoiceVersion?: unknown }): boolean {
  return !gated.has(channel) || firstRunChosen(p)
}

/** 「还没查」的替身。每次新建一份（调用方改了它不会污染下一次） */
function stubOf(channel: string, args: readonly unknown[]): unknown {
  if (channel === 'agentChat:acpCatalog') return { entries: [], unchecked: true }
  if (channel === 'agentChat:acpPeek') return { ok: false, reason: 'unknown' }
  if (channel === 'botTalk:models') return {ok:true,value:{models:[]}}
  if (channel === 'botTalk:ready') return {ok:true,value:'unavailable'}
  if (channel === 'cliAuth:check') {
    // 别的 id（ACP agent）不再冒充 claude：cliAuth 只认两家，新 agent 的登录状态走 acpState，这里回「没装、没查」
    // 没有新增任何名字字面量判断：沿用原来那一处 `=== 'codex'`，传进来的 id 与映射结果不同、又是 id 形状 → 照实回
    const raw = args[0]
    const cli = raw === 'codex' ? 'codex' : 'claude'
    if (typeof raw === 'string' && raw !== cli && STUB_ID_SHAPE.test(raw)) return { cli: raw, installed: false, status: null, unchecked: true }
    const accountId = typeof args[2] === 'string' && args[2].length <= 16 && ACCOUNT_ID_SHAPE.test(args[2]) ? args[2] : undefined
    // installed:true + status:null = 「读不到」口径：不拦、不推去装；unchecked 让调用方知道要在确认后重查
    return { cli, ...(accountId ? { accountId } : {}), installed: true, status: null, unchecked: true }
  }
  if (channel === 'agent:probe') {
    return { claude: { installed: false, models: [], efforts: [] }, codex: { installed: false, models: [], efforts: [] }, unchecked: true }
  }
  if (channel === 'omp:usage') return null
  if (channel === 'omp:listAuthProviders') return []
  // agentChat:modelCatalog：note 与渲染层 ompAuthProbe.ts 认的是同一个字面值（onboardingProbesWiring.test.ts 钉着）
  return { models: [], modelCatalog: { status: 'loading', source: 'none', note: 'first-run-pending' } }
}

/** 准入的完整判定（index.ts 注入 setIpcAdmission）：true = 照常跑；false = 抛错；{ stub } = 不调 handler、回这个值 */
export function beforeFirstRun(channel: string, args: readonly unknown[], p: { firstRunChoiceVersion?: unknown }): boolean | { stub: unknown } {
  if (firstRunChosen(p)) return true
  if (gated.has(channel)) return false
  if ((FIRST_RUN_QUIET as readonly string[]).includes(channel)) return { stub: stubOf(channel, args) }
  return true
}
