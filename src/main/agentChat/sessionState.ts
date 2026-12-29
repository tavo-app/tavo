
import type { CostTally } from '../../shared/teamCost'

import type { SessionBrief, StartOpts } from '../../shared/agentChat.ts'
import type { RoleBounds } from '../../shared/roleBinding'

/** 空闲多久回收进程。**2026-08-20 从 15 分钟改成 2 小时**（用户要求）。
 *
 *  原来取 15 分钟的理由（spec §A.5）是「resume 一次就是一次冷启动，实测数秒，
 *  而人离开十几分钟多半不会马上回来」。实际用下来那个假设不成立：
 *  开着对话去开个会、吃个饭是常态，回来发现进程没了，下一条消息要等冷启动 +
 *  重放上下文。省下的那点内存换不来这个打断。
 *
 *  上下文不会因此丢（resumeId 一直留着），改的只是「多久之后要多花一次冷启动」。
 *
 *  **这是一处定义，别在别的文件里再写一个。** */
export const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000

export interface SessionRecord {
  cloudPreferred?: boolean
  /** 上一次（重）启动进程时，`cloudPreferred` 的值。只给常驻进程的 cli（Claude 靠 stdin
   *  持续投递多轮消息、omp 同理）用——Codex 每条消息本来就重启，这个字段对它没有实际作用。
   *  由调用方在进程真正起来后写回，这里只读，不猜 */
  cloudActiveSinceRestart?: boolean
  /** 这条对话的默认机器 id（云执行机器库）。**恒有 `cloudPreferred === !!cloudMachine`**，两个一起写（cloudTurn.ts）。
   *  旧记录只有 `cloudPreferred:true` 时在 begin / 读偏好时补成这个项目的第一台；补不上是 `'legacy'`（begin 报 not-ready，不悄悄改本机） */
  cloudMachine?: string
  /** 上一次（重）启动常驻进程（Claude / omp）时，有没有一轮云执行开着——开着 MCP 桥才把 `execution_*` 列给它，
   *  进程拿到的工具清单就此定了。这一轮要用 execution_*（@ 了机器）而它为假 → 先重起（与 cloudActiveSinceRestart 同一条路） */
  cloudToolsSinceRestart?: boolean
  agentLeafId?: string
  /** Existing canvas agent node; independent of split-pane leaf identity. */
  agentNodeId?: string
  /** 对话存档名（点过「新对话」的节点 ≠ 节点 id）。渲染层自报、已过 safeHistoryKey */
  historyKey?: string
  /** 对话输入框暂存附件的 key（渲染层自报、已过 isSafeAttachKey）。spawn 点用它现算 Claude 的 --add-dir，
   *  清扫用它判断这个对话还有没有在线会话。**不进 effectiveOpts**：目录是 spawn 时现算的，不是进程选项 */
  attachKey?: string
  id: string
  cli: string
  /** 多账号：这段会话用的账号 id（undefined = 默认账号）。续聊 / 重启都沿用它——会话文件在账号目录里，换号找不到（D3A） */
  accountId?: string
  cwd: string
  alive: boolean
  ended?: 'ok' | 'interrupted'
  /** 自动恢复已经试了几次。**只对团队 agent 用**（用户自己的对话由他自己决定要不要接着聊）。
   *  重启成功后清零 —— 下一次中断是新的一轮，不该背着上次的账。 */
  retries?: number
  /** 下一次自动恢复的时刻（ms epoch）。undefined = 没有在等待重试。 */
  retryAt?: number
  /** **这一轮里派过后台任务**（Workflow / Task / Agent 这类工具）。
   *
   *  为什么需要它：ultracode 派出去的 workflow 是**后台跑**的 ——
   *  主 agent 调完立刻拿到一个 task id、**那一轮当场就结束了**（busy 落回 false），
   *  然后一路静默等通知。它看起来跟「人走开了」一模一样，但它在干活。
   *
   *  2026-08-20 开发版实测（起一个最小 ultracode）：
   *    T+012s busy=false 静默 1s
   *    T+060s busy=false 静默 39s
   *    T+120s busy=false 静默 100s   ← 一路涨
   *  按 15 分钟的老阈值，900 秒必死，而且每次都死在派完活的同一处 ——
   *  正是用户报的「三次派发，三次死在同一处，从来没跑到写文件那一步」。
   *
   *  对照组：Task 工具是**同步**的（实测 `Agent=ok`，那一轮不结束），
   *  busy 一直是 true，走 4 小时那档，本来就碰不到。
   *
   *  下一轮 turn.start 时清掉 —— 那说明后台任务回来了、它又开始说话了。 */
  bgTask?: boolean
  lastActiveAt: number
  model?: string
  effort?: string
  /** Codex 的沙箱级别（read-only / workspace-write / danger-full-access，对应
   *  capabilities.sandboxLevels）。只在 start 时定一次，这里不用 pending 机制——
   *  目前没有「运行中途改沙箱」的入口。但 Codex 的 exec 每条消息都会触发 restart
   *  （见 session.ts），若 effectiveOpts 不把它带上，每次 restart 都会静默退回
   *  buildArgs 里的默认值（workspace-write），用户选的 read-only 形同虚设——
   *  这不是一个可以晚点再补的边角情形，是 Codex 场景下几乎每条消息都会踩到的路径。 */
  sandbox?: string
  /** TAVO harness 这段对话的审批档位（见 StartOpts.approvalMode）。同 sandbox：每次 restart 都要带过去 */
  approvalMode?: 'always-ask' | 'write' | 'yolo'
  /** 待生效的模型/effort——中途改的不动当前值，下次发送时才生效（决定 3） */
  pending?: { model?: string; effort?: string }
  resumeId?: string
  /** 用户在 B 的询问卡片上明确选了"这次不装"审批 hook。跟 sandbox 同一个理由必须
   *  存在 SessionRecord 上，不能只是 start() 那一次性的参数：这是"这个会话"要不要
   *  保护的持续状态，不是"这一次 restart"的一次性开关——Codex 的每条消息都会触发
   *  restart，如果 effectiveOpts 不把它带上，每次 restart 都会静默变回"要装"，
   *  用户明确拒绝过的选择形同虚设（原样照抄 sandbox 字段头顶那段注释的论证）。 */
  skipApprovalHook?: boolean
  /** 「先问再做」模式。跟 sandbox / skipApprovalHook 一样要带过 restart ——
   *  不带的话空闲回收后重开，模型就不再先问了，而界面上开关还开着 */
  askFirst?: boolean
  /** 角色契约原文。**只在 spawn 时用一次**（拼进系统提示） */
  roleContract?: string
  /** 角色的能力意图。**每次 spawn 都要用**（包括恢复会话） */
  roleBounds?: RoleBounds
  /** 角色卡 id。**跟 roleBounds 一样必须带过 restart** —— 协同板是按它查角色名的，
   *  丢了这条会话在板上就退回 CLI 名，而它其实还在按角色契约干活。 */
  roleId?: string
  /** 起会话那一刻的协同板文本（已截断）。restart 时原样带上 ——
   *  丢了的话恢复出来的会话不知道旁边还有谁在改哪些文件，
   *  契约里「改文件前先看板」那句就没有起点了。 */
  boardText?: string
  /** 「角色文档」指针段（章程 + 台账路径）。同 boardText：起会话时算一次，restart 原样带上 ——
   *  丢了的话恢复出来的会话就不知道章程在哪、该往哪条台账记 board_note。 */
  roleDocs?: string
  /** 本机 MCP server 名清单，起会话时算一次，restart 沿用 */
  knownMcpServers?: string[]
  /** Codex 的配置目录。跟 knownMcpServers 同一个理由必须原样存在这里并被 effectiveOpts
   *  带过 restart——Codex 的 exec 每条消息都会触发 restart，丢了它角色的 imageGen 摘 skill
   *  就会从第二条消息起悄悄退回 degraded（skillsOff 算不出来，见 roleBinding.ts）。 */
  codexHome?: string
  /** 阶段三第三项：Claude 上 `caps.write=false` 的第二道闸——`--settings` 文件路径，跟
   *  knownMcpServers / codexHome 同一个理由必须原样存在这里并被 effectiveOpts 带过
   *  restart：起会话时算一次（`session.ts` 的 `agentChat:start` handler），restart 沿用，
   *  不重算——丢了的话第二条消息起 `--settings` 就悄悄不见了，界面上角色卡片仍显示
   *  「已加两道闸」，实际只剩 `--disallowedTools` 那一道。undefined = 这道闸不适用
   *  （非 Claude / 角色没勾 write:false / shell:false 已经把 Bash 整个挡掉）。 */
  writeGuardSettings?: string
  /** skill「自动发现」开关算出来的隐藏名单（见 StartOpts 同名字段）。起会话时算一次。 */
  hiddenSkillNames?: string[]
  hiddenSkillPaths?: string[]
  codexGoalsOff?: boolean
  /** 谁开的 / 叫什么。**身份必须存在这里，不能只留在渲染层的 pane 上。**
   *
   *  「关节点不杀进程」把节点和进程的生命周期拆开了：pane 随节点关闭消失，进程还在跑。
   *  身份要是跟着 pane 走，关掉节点那一刻看板就不认识它了 —— 角色名退回 CLI 名、
   *  「全部叫停」把它漏掉（不再算团队成员）、team_status 完全看不见它 —— 而它仍在烧
   *  token。2026-08-19 真机验证抓到：关掉 css-dup-auditor 的节点后，进程 69707 还在写
   *  .plans/，面板上却只剩一个没名字的 claude。那正是「关节点不杀进程必须与面板能停
   *  同时成立」这条纪律被绕过去的路径。**身份是会话的属性，不是视图的属性。** */
  owner?: 'team' | 'schedule' | 'assistant' | 'bot'
  /** 助理会话无痕，见 shared/agentChat.ts SessionRecord */
  assistantIncognito?: boolean
  /** 助理会话的存档名（owner:'assistant' 才有），见 shared/agentChat.ts */
  assistantChatKey?: string
  /** 定时任务运行 id（owner:'schedule' 才有），见 shared/agentChat.ts */
  scheduleRunId?: string
  role?: string
  /** 团队任务树的上下级（只有 owner:'team' 才有，起会话时由 teamIdentity.ts 清洗写入）。
   *  **同 owner 一样存在会话上**：节点关了、进程重启（restart 复用这条记录）都不能丢，
   *  否则面板的树会在那一刻断成散点。depth 主进程现算，1 = 主对话直接派的。 */
  batchId?: string
  parentId?: string
  depth?: number
  /** 团队成员在排队等名额（本机档位满了，sessionBudget.memberMayStart）。排队时**不占名额**，
   *  否则两个排队的成员互相把对方算成占用、谁都起不来 */
  queued?: boolean
  /** 团队成员上一轮以向用户提问收尾（askedUser.ts 的保守判定）。面板据此标「等你」；用户发下一条消息时清 */
  askedUser?: boolean

  /** 这次会话带的插件（PluginInfo.id，按接入顺序）。**必须记在会话上、不能从画布节点取** ——
   *  restart 会重算 buildArgs 并重新生成 MCP 配置，那时若拿不到这个值，
   *  重启后的会话就悄悄丢掉了插件的工具（同 owner 那条的理由）。
   *  P2（spec 7.1）起是列表；只经插件操作队列（Task 6）改动。 */
  pluginIds: string[]
  /** 本对话里用户在征询卡上拒绝过的插件（选「不用插件」或取消，spec 6.6）：下次起进程不再列进插件路由。只在内存，应用重启后清空（不落盘） */
  declinedPluginIds?: string[]
  /** omp 会话里笔纵工具已经按需载入过（模型调用了 bizone_attach）。**记在会话上**：
   *  omp 空闲回收后续接会重新起进程、换新租约，没有它笔纵又会被藏回去。 */
  bizoneAttached?: boolean
  /** 用户点了「恢复完整工具」：专线（插件 focus）对这条对话不再生效。记在会话上，restart/续接都认 */
  focusOff?: boolean
  /** 会话建立的时刻。面板给「在跑」的行显示已运行时长要用它。
   *  **不能拿 lastActiveAt 顶替** —— 那个每收到一块 stdout 就续期，对活跃会话永远趋近
   *  0，显示出来是「在跑 0s」，读起来像根本没在跑。 */
  startedAt: number
  /** 这一轮还没跑完。turn.start → true，turn.done → false。
   *
   *  **没有它就分不清「卡死」和「干完了」。** 跨进程能拿到的另一个信号只有静默时长，
   *  而 headless 流式模式跑完一轮并不退出 —— 它和真卡住的进程在静默上完全一样。
   *  2026-08-19 实测：invariant-auditor 写完 findings 之后静默 13 分钟，面板报「可能
   *  卡住」，实际早干完了。undefined = 还没跑过任何一轮。 */
  busy?: boolean
  /** 这个会话烧了多少。**token 累加、花费取最新** —— 两个字段语义相反，
   *  实测与理由见 shared/teamCost.ts 文件头那张表。 */
  tally?: CostTally
  /** 通用 ACP 会话最近一次报的系统提示送达状态（`systemPrompt.state` 事件，P2b 任务 4）。只有没有内置身份的会话由 `makeAcpLive` 记；
   *  `listSessionBriefs` 原样带进 `SessionBrief.systemPromptState`（渲染层重挂载后读回）。内置三家永远没有这个键 */
  systemPromptState?: SessionBrief['systemPromptState']
}

/** 一个活会话是否已经空闲超过阈值、该回收了。
 *  已经死了的会话不算——回收动作（杀进程）针对的是「还占着资源但没人理」的进程，
 *  死会话没有进程可杀，重复判 true 没有意义，也会误导调用方再杀一次不存在的进程。
 *  用严格大于：「超过」15 分钟才回收，刚好卡在 15 分钟整不算。 */
/** 团队 agent 交活之后的回收阈值。**比普通会话短得多，这是有意的。**
 *
 *  那 15 分钟是给普通 AI 对话留的：你可能只是走开一会儿，回来接着聊，
 *  杀掉就丢了上下文。团队 agent 不是这个场景 —— 它这一轮的产出**已经落盘**在
 *  `.plans/<role>/`，进程留着不再产生任何价值，而一个 CLI 进程还挂着 API 连接。
 *  派 5 个就是 5 份闲置。
 *
 *  为什么不设得更短（比如 30 秒）：agent 停下来之后，人还需要一点时间决定
 *  「它是干完了还是卡在半路」——后者要用 `team_send` 推它继续，进程没了就推不动了。
 *  三分钟够看一眼 findings.md。 */
export const TEAM_IDLE_TIMEOUT_MS = 3 * 60 * 1000

export const BUSY_IDLE_TIMEOUT_MS = 4 * 60 * 60 * 1000

/** 定时任务会话跑完一轮后的兜底回收：runner 正常会在结果落盘后主动关进程，这一档只防它没关上（方案「和现有回收的关系」）。 */
export const SCHEDULE_IDLE_TIMEOUT_MS = 30_000

export function shouldReap(
  s: SessionRecord,
  now: number,
  delivered?: boolean
): boolean {
  if (!s.alive) return false
  // 三档，按「杀错了有多疼」排：
  //
  // ① 团队派生 **且这一轮已经跑完** → 3 分钟。停下来的 agent 留着只是占资源。
  // ② **这一轮还在跑** → 4 小时。它可能正在等自己派出去的子 agent（ultracode /
  //    Task），那段时间 stdout 完全静默，按 15 分钟算会把一个正常干活的会话
  //    杀在半路 —— **整趟工作不可逆地没了**，而它明明在干活。
  //    这一条以前不存在：老代码只是让 busy 的会话走「长」阈值（15 分钟），
  //    而上面那段注释写的却是「不能回收」，读起来像是已经保护住了。
  // ③ 其余（包括 busy === undefined，一轮都没跑过的新会话）→ 15 分钟。
  const limit =
    // ⓪ 定时任务会话：这一轮说完了、也没有后台任务在等 → 30 秒（见 SCHEDULE_IDLE_TIMEOUT_MS）
    s.owner === 'schedule' && s.busy === false && s.bgTask !== true
      ? SCHEDULE_IDLE_TIMEOUT_MS
      : // ① 团队 agent **说完了这一轮、而且真的交了活** → 3 分钟。
    //    没交活的掉到下面那档去，给人（或主 agent 用 team_send）推它一把的时间。
    s.owner === 'team' && s.busy === false && delivered === true
      ? TEAM_IDLE_TIMEOUT_MS
      : // ② 这一轮还在跑，**或者派了后台任务正在等它回来** → 4 小时。
        //    后者是 ultracode 那条路：workflow 在后台跑，主 agent 那一轮已经结束，
        //    静默得跟「人走开了」一模一样 —— bgTask 是唯一分得开的信号。
        s.busy === true || s.bgTask === true
        ? BUSY_IDLE_TIMEOUT_MS
        : // ③ 其余：普通对话闲着、以及**没交活就停下的团队 agent**
          IDLE_TIMEOUT_MS
  return now - s.lastActiveAt > limit
}

/** 自动恢复的退避节奏。
 *
 *  为什么要退避而不是立刻重试：网络抖动的恢复时机没法预判，断着的时候连撞几次，
 *  **每一次都是一个完整上下文的钱**。20 秒 → 1 分钟 → 3 分钟，覆盖了绝大多数
 *  「一下子就好了」和「过一会儿才好」，加起来 4 分多钟；再不行就是真出事了，
 *  那时候该让人看见，而不是继续默默烧。 */
export const RECOVERY_DELAYS_MS = [20_000, 60_000, 180_000]

export type RecoveryPlan =
  /** 还没到点，等到 `at` 再来 */
  | { act: 'wait'; at: number }
  /** 现在就重启并续上 */
  | { act: 'go'; attempt: number }
  /** 试到头了，交给人 */
  | { act: 'give-up' }

/** 这个会话要不要自动恢复、什么时候。返回 null = 不归自动恢复管。
 *
 *  用户的要求原话：「我希望子 agent 不打扰用户，可以通过中断了的机制让主 agent
 *  重新唤醒他继续任务」。所以判据卡得很紧，只处理**确实是被打断的团队 agent**：
 *
 *  · `owner !== 'team'` → 不管。用户自己开的对话，要不要接着聊是他的事，
 *    替他重启一个进程既花钱又唐突。
 *  · `ended !== 'interrupted'` → 不管。正常跑完退出的不需要「恢复」。
 *  · 还活着 → 不管。
 *  · **没有 resumeId → 不管**。这是最要紧的一条：没有它，重启起来的是一个
 *    什么都不记得的新会话，它既不知道任务是什么、也不知道做到哪了，
 *    只会从头再来一遍 —— 那不是恢复，那是又花一份钱做重复的事。 */
export function planRecovery(s: SessionRecord, now: number): RecoveryPlan | null {
  if (s.owner !== 'team') return null
  if (s.alive) return null
  if (s.ended !== 'interrupted') return null
  if (!s.resumeId) return null
  const tried = s.retries ?? 0
  if (tried >= RECOVERY_DELAYS_MS.length) return { act: 'give-up' }
  const at = s.retryAt ?? now + RECOVERY_DELAYS_MS[tried]
  if (now < at) return { act: 'wait', at }
  return { act: 'go', attempt: tried + 1 }
}

/** 下一条消息该怎么发的判定，顺序固定：
 *    1. 进程不活（已被回收或从没起过）→ restart
 *    2. 有待生效参数（pending）→ restart（决定 3：改参数不打断当前任务，
 *       但下一条消息必须用新参数重开）
 *    3. 否则 → send（直接喂给活着的进程，不重启）
 *
 *  restart 时的 opts：用当前 model/effort 被 pending 覆盖过的结果——没被 patch 到
 *  的字段保留原值，不会因为只改了 effort 就把 model 弄丢；并带上 resumeId，
 *  好让新进程无感接上原来的会话（决定 4）。
 *
 *  `now` 在这里不参与判定：是否该回收（杀进程、把 alive 置 false）由外部的空闲
 *  扫描用 shouldReap 完成并写回 SessionRecord，这里只读那个已经维护好的 alive
 *  标志。参数依然保留在签名里，一是和 shouldReap 同型，二是给调用方一个固定的
 *  调用约定，不必因为将来这里要加时间相关判定而改调用点。 */
export function planSend(
  s: SessionRecord,
  now: number
): { action: 'send' | 'restart'; opts: StartOpts } {
  void now
  const opts = effectiveOpts(s)
  if (!s.alive) return { action: 'restart', opts }
  if (s.pending) return { action: 'restart', opts }
  // Codex exec has no writable stdin. turn.done makes the next turn ready
  // even while its one-shot process is finishing MCP/stdio cleanup.
  if (s.cli === 'codex' && s.busy === false) return { action: 'restart', opts }
  // 常驻进程（Claude 的 stdin pipe、omp 的 ACP 进程）的 shell/工具白名单只在启动参数里
  // 生效，运行中改不了；云开关一旦和上次启动时不一致（无论开还是关），必须重启才能让
  // 新的 --disallowedTools（Claude）/ --tools+deny（omp）真正生效，否则「云通道能放宽
  // 角色 shell 限制」—— 03b 护栏明令禁止的事就会在这里悄悄发生。
  if (!!s.cloudPreferred !== !!s.cloudActiveSinceRestart) return { action: 'restart', opts }
  return { action: 'send', opts }
}

/** 记下待生效的模型/effort，不动当前会话正在用的值——改的是「下一次要用什么」，
 *  不是「现在用什么」（决定 3）。和已有的 pending 合并而不是整体替换：用户可能
 *  先改了 model 还没来得及发下一条、又改了 effort，两次待生效的值都要保留，
 *  不能后一次调用把前一次冲掉。 */
export function applyParamChange(
  s: SessionRecord,
  patch: { model?: string; effort?: string }
): SessionRecord {
  return {
    ...s,
    pending: { ...s.pending, ...patch }
  }
}

// ---- 纯函数小工具 ----

function effectiveOpts(s: SessionRecord): StartOpts {
  return {
    cloudPreferred: s.cloudPreferred,
    cwd: s.cwd,
    model: s.pending?.model ?? s.model,
    effort: s.pending?.effort ?? s.effort,
    resumeId: s.resumeId,
    sandbox: s.sandbox,
    approvalMode: s.approvalMode,
    skipApprovalHook: s.skipApprovalHook,
    askFirst: s.askFirst,
    roleContract: s.roleContract,
    roleBounds: s.roleBounds,
    knownMcpServers: s.knownMcpServers,
    agentLeafId: s.agentLeafId,
    agentNodeId: s.agentNodeId,
    codexHome: s.codexHome,
    writeGuardSettings: s.writeGuardSettings,
    hiddenSkillNames: s.hiddenSkillNames,
    hiddenSkillPaths: s.hiddenSkillPaths,
    codexGoalsOff: s.codexGoalsOff,
    roleId: s.roleId,
    boardText: s.boardText,
    roleDocs: s.roleDocs
  }
}

/** 后台任务通知引起的那一轮结束（turn.done.selfInitiated），要不要**不当成本轮结束**。
 *
 *  2026-09-28 实测：恢复一个带着未完成后台任务被强杀的 Claude 会话，CLI 先补报一轮空回复，
 *  再回答用户那条唤醒消息。会话层早已为用户消息推过 turn.start —— 这时拿空回复的 result
 *  结束本轮，界面就显示「完成、没回答」，派发租约也被提前释放，用户只好再发一次。
 *
 *  规则：只有「当前这轮是 CLI 自己起的（后台跑完补的 turn.start）」时，selfInitiated 才结束本轮；
 *  用户的消息还在等回答时，它只记用量，不动 busy。
 *
 *  例外（merged）：那条消息写进去以后，它自起的这一轮里有过工具来回 —— CLI 趁那一下把消息一并带上了，这一轮说完就是答完，
 *  后面不会再有别的结束（2026-12-11 实测 2.1.337）。吞掉的话永远停在「进行中」。没有工具来回的，CLI 会另起一轮单独回答。 */
export function absorbSelfInitiatedDone(s: { selfInitiated: boolean; busy: boolean; selfTurn: boolean; merged?: boolean }): boolean {
  return s.selfInitiated && s.busy && !s.selfTurn && !s.merged
}
