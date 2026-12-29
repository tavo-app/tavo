// 一个会话在主进程里的全部运行时状态（Live）长什么样。2026-12-14 从 session.ts 搬出来（降熵 C4），字段与注释原样。
// **只有类型**：每条 import 都是 import type，编译后这个文件是空的，不会给 session.ts 添循环依赖。
// 加字段照旧加在这里；字段怎么用、谁来写，看 session.ts 里对应的函数。
import type { ChildProcess } from 'child_process'
import type { WebContents } from 'electron'
import type { ChatEvent } from '../../shared/agentChat.ts'
import type { RoleAccessSummary } from '../../shared/roleAccessSummary.ts'
import type { PersonalRoleStartValues } from '../../shared/roleSessionSnapshot.ts'
import type { TeamMessageItem } from '../../shared/teamProtocol.ts'
import type { SkippedPlugin } from '../../shared/chatPlugin.ts'
import type { TurnOrigin } from './turnOrigin.ts'
import type { trackLinkScans } from './acp/symlinkScan.ts'
import type { ExplicitSend } from './explicitSend.ts'
import type { ModelParams } from './applyParams.ts'
import type { InboxBox, InboxDir, TeamInbox } from './teamInbox.ts'
import type { AcpLaunchProfile, AcpTexts } from './acp/profile.ts'
import type { ShellDiffTracker } from './shellDiff.ts'
import type { TurnModifiedTracker } from './turnModified.ts'
import type { AutoContinue } from './autoContinue.ts'
import type { SessionRecord } from './sessionState.ts'
import type { createApprovalRegistry } from './approvalRegistry.ts'
import type { SilenceState } from './slashSilence'
import type { AcpLive } from './acp/transport.ts'

export interface PersonalRoleReceipt {
  key: string
  values: PersonalRoleStartValues
  accepted: boolean
  delivered?: boolean
  readyId?: string
  readyEvent?: Extract<ChatEvent,{k:'session.ready'}>
  reported?: boolean
}
export interface Live {
  /** 对方（ACP agent）问的征询卡收回应（P2f 任务 4，`askAcpCard` 第一次摆卡时挂上，= `answerAcpCard`）。挂在 live 上而不是直接调：
   *  `enqueueDesk` / `deliverCardAnswer` 被几份沙箱测试整段抽出来跑，多一个顶层标识符就 ReferenceError。没有 = 'none' */
  answerAgentCard?(cardId: string, status: 'answered' | 'cancelled', answer: unknown, turnOrigin: TurnOrigin): 'none' | 'ok' | 'invalid'
  /** 同上，收的是电脑输入框发来的原文（`parseCardReply` 认得的回应标记）。`turnOrigin` 同 enqueueDesk 的口径：只有显式 desk 才算电脑前，缺省 host（终审裁定 13） */
  answerAgentCardText?(payload: string, turnOrigin: TurnOrigin): 'none' | 'ok' | 'invalid'
  /** 工作区软链扫描的现查视图（P2b 任务 7，`acp/symlinkScan.ts` 的 `trackLinkScans`）：`makeAcpLive` 的 `open()` 只对宿主审批的声明
   *  （`approvals === 'host-policy'`）发起、异步扫、不等，每次 open() 换一份；`decideApproval` 请求到达那一刻按当下的工作区根现查。
   *  视图对还没出结果的根（在扫的、open() 之后才出现的）只记那个根没扫完。omp 与 Claude / Codex 没有这个键；没有 = 整个工作区按「没扫完」 */
  linkScan?: ReturnType<typeof trackLinkScans>
  rolePendingPolicy?:RoleAccessSummary
  roleLaunchReceipt?:RoleAccessSummary
  roleReportOpen?:boolean
  roleReportDraft?:string
  roleReportReady?:{sequence:number;text:string}
  roleReportSeq?:number
  personalRoleReceipt?: PersonalRoleReceipt
  personalRoleNativeId?: string // remains bound after the one-shot archive receipt is consumed
  /** CLI 在 session.ready 里报的实际模型（lastUsedModel.ts 记「上轮用过的模型」用；Codex 报空） */
  lastReportedModel?: string
  /** Some CLIs echo launch arguments in stderr/native errors. Never archive/log that output for a non-empty private override. */
  privateRoleDiagnostics?: true
  explicitSend?: ExplicitSend
  dispatchExplicit?: ExplicitSend
  sendConfigGeneration?: number
  /** 对方没接受、已经从 rec 退掉的模型 / 强度（paramsRefused 记，下次再改时清）。两处要当它「没变」：用户核对过的发送（liveSendConfig）
   *  不因为退回就作废；Bot 每条都带着自己的设置来比（sendBotAgentMessage），不然每条都重试一次、再报一次 */
  refusedParams?: ModelParams
  /** 团队成员这一轮最后一段回复（只为判「是不是在问用户」，askedUser.ts）；turn.start 清空 */
  lastReplyText?: string
  /** 宿主投递的收件箱（团队消息，P2 T22）：对方忙 / 有待答卡 / 暂停中先排着，这一轮真结束后合并成一条投进去。
   *  上行、下行各一个箱子（中间层成员两头都有消息，原来共用一个箱子会把另一方向排着的整箱丢掉），纯逻辑见 teamInbox.ts */
  inbox?: TeamInbox
  inboxTimer?: ReturnType<typeof setTimeout>
  /** 用户在团队消息卡上点了「先别投递」：收件箱只排不投，直到再点恢复 */
  inboxHeld?: boolean
  /** 取出来送给它的那一箱走到哪了（flushInbox 立，说明见 takeBackInbox）：sending = 还没写给引擎；sent = 写出去了，这一轮正在处理；
   *  missed = 处理到一半 Bot 的窗口关了、工具被拒；back = 没写出去，已放回收件箱、先不重投。sent / missed 一轮说完就清 */
  inboxTurn?: { at: 'sending' | 'sent' | 'missed' | 'back'; dir: InboxDir; box: InboxBox; text: string }
  spokeAt?: number
  /** 成员这一轮当中发的交付，扣到这一轮结束再送给上级（P2b） */
  heldDeliver?: TeamMessageItem
  /** 这份活已经提醒过一次「说完了但没交付」（remindSilent）；交付后重新算 */
  silentTold?: boolean
  /** 宿主正替它起几批人（等着开工的到点了；可能又弹了确认卡，一开就是几分钟）：这期间它停着是在等他们 */
  starting?: number
  /** 成员最近一轮没说完就断了（引擎报错、进程没了、起不来）：over = 那一轮已经收场，why = 报的原因。新一轮开始、好好说完、告诉过派它的人（reportCut）都清 */
  cut?: { over?: boolean; why?: string }
  /** 连着断了几回：头一回请派它的人叫醒它，叫醒又断就按没做成记账。好好说完一轮清零 */
  cuts?: number
  /** 最近一次 MCP 装配跳过的已接插件（缺失 / 停用 / 撞名 / 配置无效），状态事件据此标红；只在内存，每次装配覆盖（P2，spec 7.2） */
  pluginSkipped?: SkippedPlugin[]
  /** ACP 会话的密钥柜令牌怎么签（令牌 ①，P2b 任务 3b）：`makeAcpLive` 建会话时照启动声明的 `secretGrants` 记下（omp 不写 = 没有这个键）。
   *  'request-only' = 第三方会话：finalizeEnv 签零预授权的那张，桥的 /secret-env 租约入口经 `isRequestOnlySession` 现查它 */
  secretGrants?: AcpLaunchProfile['secretGrants']
  /** ACP 会话装哪些 MCP（P2b 任务 3b）：`makeAcpLive` 建会话时照启动声明的 `pluginServers` 记下（omp 不写、Claude / Codex 不经它 = 没有这个键）。
   *  只经 `pluginScopeOf` 读：'workbench-only' = 第三方会话只装 eas-term 与笔纵，执行清单 / 时间线 / 插件状态跟着一起关 */
  pluginServers?: AcpLaunchProfile['pluginServers']
  /** ACP 会话协议层报给用户的那几句（P2b 任务 8）：`makeAcpLive` 建会话时照协议声明记下（Claude / Codex 没有这个键）。
   *  只给 handleEvent 的私有角色诊断用：这家「没接受角色要的模型」「没有强度设置」两句是宿主自己的固定说明，原样放行 */
  acpTexts?: AcpTexts
  /** 插件列表版本（P2，spec 7.4）：每次 attach / detach 真的改了列表就 +1，随回包与状态事件发给渲染层；渲染层只认更大的 */
  pluginRev: number
  /** 忙时改了带工具的插件：本轮 turn.done 后停进程，下一条消息带新 MCP 重起（spec 7.4） */
  mcpDirty?: boolean
  /** 最近一次 begin 有没有开出云轮（默认机器或 @ 了机器）。ACP 起进程（open）时据此写 `SessionRecord.cloudToolsSinceRestart`。仅内存 */
  cloudTools?: boolean
  /** 上次实际投递给 CLI 的征询卡偏好；变化时只加一条宿主提示，不强停进程 / 后台任务。仅内存。 */
  chatCardsPreference?: boolean
  /** 征询卡摆出后宿主正在结束这一轮（spec 5.2）。turn.done 到达时据此改写成 pausedForCard 并清掉 */
  cardPausing?: boolean
  /** Claude 钩子兜底计时器：钩子没生效就停进程 */
  cardPauseTimer?: ReturnType<typeof setTimeout>
  /** 已为哪张卡触发过暂停：每张卡只暂停一次（shouldPauseForCard） */
  cardPausedFor?: string
  /** 这一轮已经推过停止提示了（noteStopped，P1b 尾巴 T4）：连按停止 / 调整方向打断后又按停都不再叠；下一个 turn.start 落下 */
  stopNoticed?: boolean
  /** 终端命令前后的 git 快照对比（shellDiff.ts）：Bash 里改文件也能在卡片上看到红绿 diff */
  shellDiff?: { cwd: string; tracker: ShellDiffTracker; /** 「本次修改」（turnModified.ts） */ modified: TurnModifiedTracker; /** 规范文件同级互通（main/rulesSync） */ rules: import('../rulesSync/turnRules.ts').SessionRules }
  /** 这段会话已经内联过的图片累计（只在 writeStdin 里用，见 inline.ts 的 InlineSpent） */
  inlineSpent?: { images: number; bytes: number }
  /** CLI 最近一次报的后台任务数（background.tasks）。进程没了一律当 0 —— 后台 shell 随进程一起走。 */
  bgTaskCount?: number
  /** 其中算「对话还在继续」的个数（countsAsOngoing：cd 类常驻命令不算，同渲染层的「后台运行中」口径）。
   *  手机发起的那一轮在甘特里什么时候收尾看它（externalRounds，2026-10-21）；空闲回收仍看 bgTaskCount */
  bgOngoing?: number
  /** 团队成员说完了一轮，在等自己放在后台的命令（awaitWake）。有它 = 还在做，没停下来；到点就不等了 */
  wakeTimer?: ReturnType<typeof setTimeout>
  /** 当前这一轮是会话层为「后台跑完、CLI 自己接着说」补的 turn.start，还没有用户消息插进来。 */
  selfTurn?: boolean
  /** 正在补那个 turn.start（让 turn.start 分支分得清是补的还是用户消息的）。 */
  selfTurnStarting?: boolean
  /** 还在说话时后台就跑完了，通知排在 CLI 那儿还没并进来：并进来要等主对话自己的下一次工具来回；没等到的话，说完这一轮 CLI 马上自己另起一轮 */
  wakeOwed?: boolean
  /** 上一轮说完时还欠着：这一刻之前来的 session.ready 就是另起的那一轮（它只报这个，不再报 background.wake） */
  wakeBy?: number
  /** 写给 CLI 的那句并进正在说的这一轮没有（absorbSelfInitiatedDone）：主对话每次工具来回，它把排着的话一并带上。false = 还没，true = 并了；
   *  没有值 = 手上没有会并进去的话：还在等准入、这一句已经答完，或者是斜杠命令（它从不中途带，留到这一轮说完单独跑） */
  merged?: boolean
  dispatchGeneration?: number
  dispatchAbort?: AbortController
  dispatchKey?: string
  stoppingProc?: ChildProcess
  /** Only this local stop waits for a remote termination witness; never a persistent busy flag. */
  cloudStopPending?: object
  dispatchProc?: ChildProcess
  dispatchPending?: string

  runtimeStartupId?: string
  /** Only present before the managed start callback attempts dispatch. */
  runtimePendingMessage?: string
  /** A synthetic done after transport failure must not close the original user-message plan turn. */
  planTurnSyntheticDone?: boolean
  planTurnRecovering?: boolean
  /** 本 live 会话已做过一次「本对话有未完成清单」的续接提示（内存标记；重启后新会话再提示一次） */
  planResumeHinted?: boolean
  /** omp：模型在这一轮调用了 bizone_attach。omp 的工具集按轮冻结，本轮用不上新工具，
   *  这一轮正常结束后自动续一句让它接着做（见 bizoneOnDemand.ts）。用户自己先开口就作废。 */
  bizoneContinue?: boolean
  /** 持续执行 P2：本对话的「自动继续」状态（默认没有 = 关；只在内存，重启后不保留）。纯决策在 autoContinue.ts */
  ac?: AutoContinue
  /** 这一轮是自动续跑发起的（turn.done 时据此给 rounds 记一笔） */
  acContinuing?: boolean
  /** 自动投递已排队/送出后，用户手动接管须换进程租约；不是当前付费来源（仅实际写出登记）。 */
  spendHandoff?: boolean
  /** 实际投递换代；已排队的宿主续句不能跨进用户后来的手动轮。 */
  spendDelivery?: object
  /** 这一轮从哪发的（首启 B 期，turnOrigin.ts）：只在真正写出去时记（deliverMessage / restartAndDeliverNow 的 writeStdin 成功与显式交接、
   *  两处 acp.deliver 的 onSent），同一轮再写入一条按 mergeOrigin 取更严的；turn.done（含打断，不含被吞掉的空一轮）、致命错误、会话结束清空。
   *  undefined = 不知道来源 → 审批工具一律拒（promptMayAsk）。background.wake 自起的一轮不经写出点，所以是 undefined */
  turnOrigin?: TurnOrigin
  /** 消息走位置参数的那家（Codex，一条消息一个进程）这一轮从哪发的，跟着进程走、换了进程就不认。只给「操作电脑」看；
   *  不并进 turnOrigin：审批、Bot 交付那几处靠它「没记 = 拒」 */
  argvOrigin?: { proc: unknown; origin: TurnOrigin }
  /** 这个 ACP 进程里写出过的每一条，按 mergeOrigin 合起来的来源（P2d）：它自己接着干的那一段（background.wake 带 continues）照它算 —— 后台的活说不清是哪一轮派的，
   *  只要有一轮不是电脑前发的就不许问。两处 acp.deliver 的 onSent 记，换了进程（open()）从头记：后台的活跟着旧进程没了 */
  procOrigin?: TurnOrigin
  /** ACP 那条路上等记忆块（≤ TURN_MEMORY_TIMEOUT_MS）的投递链：后来的一条排在它后面投，顺序不乱（prepareTurnMemory） */
  memoryGate?: Promise<void>
  /** 正排在 memoryGate 上、还没投出去的那几条（原文 draft）。按停（interruptManagedTurn）把它们全标 cancelled、原文经 message.unsent 还回输入框——
   *  以前这些消息在 transport 队列里，interrupt() 会清掉；现在在宿主这边等，得宿主自己清 */
  memoryWaits?: { cancelled: boolean; draft: string; explicit: boolean }[]
  /** 这一轮的进展 / 请求数 / 是否失败 / 清单进度（turn.start 清零） */
  acTurn?: { progress: boolean; requests: number; failed: boolean; text: string; plan: { done: number; total: number } | null }
  /** Only the latest spawn may mutate this session; keep ownership through stdio drain after exit. */
  processGeneration?: object
  rec: SessionRecord
  /** 换过 agent 的对话才有（switchAgent.ts）：拼交接、认送到、把会话 id 写回接手记录。没换过的恒为 undefined，走的还是原来的路 */
  switched?: { wrap(message: string, max?: number): string; see(e: ChatEvent): void; identity(id: string): void; /** 交接还没送到 */ pending(): boolean }
  /** 这个会话是「换过来」起的、消息还没真写出去 */
  switchStart?: { sent(id: string): void; failed(message: string): void }
  /** 这个会话正要被换掉：队列先不放行，会话被关时 abort */
  switching?: { abort(): void }
  proc?: ChildProcess
  /** **这次进程消失是我们自己动的手。**
   *
   *  区分它是因为退出码分不清：`kill()` 送信号时 `on('exit')` 拿到的 code 是 null，
   *  而外部把进程杀掉（系统压力、崩溃、网络层把它带走）拿到的**也是 null**。
   *  老判据把 null 一律当成「我们 kill 的」，于是真正被打断的会话被记成正常结束，
   *  自动恢复永远不会触发。
   *
   *  三处主动 kill（restart / 空闲回收 / 用户点停）都要在 kill 之前把它立起来。 */
  killing?: boolean
  /** 进程被回收过（空闲回收 / 会话预算回收），还没接上：下一条消息重启时紧跟 turn.start 推 session.resuming（冷启动提示），推完清掉 */
  reaped?: boolean
  translator: { push(line: string): ChatEvent[]; openToolUses?(): ReadonlyMap<string, { name: string; input: unknown }>; resetOpenToolUses?(): void }
  approvals: ReturnType<typeof createApprovalRegistry>
  /** 这个进程起参时带了 --permission-prompt-tool（permissionPrompt.ts 的五个条件都满足）。tools/list 据此才列出 permission_prompt */
  promptToolOn?: boolean
  /** 这个进程里 Claude 的 acceptEdits 是本对话审批卡设的（用户点了「这段对话里改文件都不用再问」，首启 B 期任务 7）。
   *  敲定时置位（onPromptSettled）、起新进程时清掉（acceptEdits 随进程失效）；事件出去前由 permissionModeMark.ts 据它标 setHere */
  editsSetHere?: boolean
  stdoutBuf: string
  /** 这次进程里已经报过一次「像是没登录」了。
   *
   *  **必须限一次**：codex 未登录时会连刷十条 401（重连 1/5…5/5，两种传输各一轮），
   *  不拦的话日志和界面都会被同一件事刷满。归约器那侧对文本相同的 notice 会合并计数，
   *  所以界面本来就只有一条 —— 但那是「显示成一条」，不是「只发生一次」，
   *  日志仍会记十遍，而这条链路的日志正是排障唯一的依据。
   *
   *  跟着进程走、不跟着会话走：restart 之后是新一次尝试，该重新报。 */
  authNoticed?: boolean
  modelRequest?: number
  /** 这个会话的事件只推给创建它的那个 webContents——不是全窗口广播。
   *  和 pty.ts 的 `wc.send(pty:data:${id}, ...)` 同一个道理。 */
  wc: WebContents
  /** 创建它的 webContents 的数字 id，创建时就取好。**不要在清理时现读 live.wc.id**：
   *  `win.on('closed')` 触发时 webContents 已经销毁，读它的属性会抛
   *  （index.ts 里那句 `const wcId = win.webContents.id` 提前取值就是为了这个）。
   *  pty.ts 的 entry.wcId 是同样的做法。 */
  wcId: number
  /** 切模型/切强度的 slash 回执静默期。状态机在 slashSilence.ts（纯函数，可单测）。 */
  silence: SilenceState
  /** 静默计数是写在哪个进程上的（applyParams 当场写、handleEvent 补写时记）。deliverMessage 开口照旧清静默，
   *  直投（不经 queueReady）时只把**同一进程上、截止之内**的计数放回去——换过进程的，旧进程的回执不会来 */
  silenceProc?: ChildProcess
  /** 一轮在跑时切的模型 / 强度，还没写的 slash 行（只有 paramChange 'slash' 的 CLI，目前是 Claude）。按命令名去重、后写覆盖先写。
   *  CLI 要等这一轮说完才处理 slash，当场写的话回执落在这一轮的结尾，按计数吞掉的是这一轮的回答、放出去的是回执（缺陷 B 同类）。
   *  这一轮真结束时由 handleEvent 写进去（CLI 马上要自己另起一轮时推到那一轮结束）；进程没了 / 换了就丢——新进程按 rec 里的新参数起 */
  slashOwed?: Record<string, string>
  /** 走 ACP 的会话（目前只有 omp）。**它在，就说明这个会话整条不走上面那套**：
   *  不经 `feed()`（那里假定翻译器只回事件数组）、不经 `writeStdin()`（那是 Claude 的行格式）。
   *
   *  下面每一处 `if (live.acp)` 对 Claude / Codex 都恒假 —— 它们的 Live 里没有这个字段，
   *  所以那两条路走的还是与今天逐字相同的代码。判据是**这个字段在不在**，
   *  不是 `rec.cli === 'omp'`（`adapters/index.ts` 文件头禁止按 CLI 名字分支）。 */
  acp?: AcpLive
}
