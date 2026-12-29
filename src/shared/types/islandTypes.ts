import type { AgentKind } from './agentTypes.ts'
import type { RemoteCli } from '../cloudTasks.ts'

// ---- 灵动岛（屏幕顶部常驻状态栏）----
// 主窗口 → 主进程 → 灵动岛窗口，单向推一份完整快照；灵动岛只展示，不持有状态。
// 快照而非增量：这条链路一帧几百字节，为省这点带宽引入增量同步，
// 换来的是「灵动岛显示的和主窗口不一致」这类最难查的 bug。
/** 一个正在跑的任务（折叠态计数用它，列表态逐条显示） */
export interface IslandRunning {
  /** ptyId —— 也是点击跳转时回传的定位键 */
  key: string
  project: string
  /** 终端名（画布节点自定义名优先） */
  term: string
  /** 纯项目名 / 所属画板空间（≥2 个空间才有）。`project` 仍是带空间前缀的老写法，Dock 菜单在用 */
  projectName?: string
  space?: string
  /** 这一轮的短目标（灵动岛最小一档的任务总结） */
  goal?: string
  /** 跑的是哪个 harness（CliInfo.id）；灵动岛只画图标 */
  harness?: string
  /** 本轮开始时间戳。灵动岛按它自己走秒，不靠推送刷新——
   *  否则秒数跳动的频率就等于推送频率，看起来像卡住。 */
  startedAt: number
  /** 远程 AI 子任务（云执行第二期）：这一行不是本机终端，key 是 `remote:<taskId>`，点了跳到对话里那张子任务卡。
   *  machine 是机器显示名；只带名字，不带任何远程日志内容 */
  remote?: { machine: string; cli: RemoteCli; taskId: string }
}

/** 一条待用户处理的通知。
 *  kind:'done' = 答完了（信息，8 秒自动收）；
 *  kind:'approval' = 停在那儿等你选（常驻到处理，agent 正阻塞着）。 */
export interface IslandNotice {
  /** 审批请求的身份（stampApprovalRev）。approve 动作原样带回，渲染层核对后才写回终端 */
  rev?: string
  paneKind?: 'agent' | 'terminal'
  /** ptyId + 轮次，用于去重与队列定位 */
  id: string
  kind: 'done' | 'approval'
  /** 仅 kind:'done'：有值（含空串）= 这一轮说完了但后台任务还在跑，值是任务名。
   *  行为完全照 done（8 秒自动收、前台只折叠），只是文案写「后台运行中」——
   *  显示一律走 shared/noticeLabel.ts，别在各处自己判。 */
  background?: string
  project: string
  term: string
  /** 纯项目名 / 所属画板空间（≥2 个空间才有）。`project` 仍是带空间前缀的老写法，Dock 菜单在用 */
  projectName?: string
  space?: string
  /** 这一轮的短目标（灵动岛最小一档的任务总结）。来源：用户发的话，或 AI 用 set_turn_goal 改写 */
  goal?: string
  /** 跑的是哪个 harness（CliInfo.id）；灵动岛只画图标 */
  harness?: string
  /** AI 放进 Frame、用户还没审阅的汇报文件（最多 4 条）；点一条 = 直接聚焦到那个节点并记为已读 */
  files?: { nodeId: string; title: string }[]
  /** files 之外还有几条没列出 */
  filesMore?: number
  /** 有未读文件时，AI 回复本身是否还没看（桌面状态面板「AI 回复」图标同一口径，2026-10-12）。灵动岛据此画回复小图标 */
  replyUnread?: boolean
  /** 用户让岛先别为这条打扰他（向左滑 / 点「不打扰」）。**不是删除也不是处理完**：待处理标记还在，只是进「不打扰」那一栏、
   *  不计未读、不自动弹出；真处理了（点进去 / 去那个终端）它才消失。2026-11-24 起由主窗口下发（原来是直接从快照里拿掉） */
  muted?: true
  /** 用户这一轮问的（一行截断） */
  ask?: string
  /** 模型的最终回答（CSS 截两行） */
  answer?: string
  /** 本轮耗时 ms（这次提问到答完） */
  roundMs?: number
  /** 会话累计耗时 ms（这个终端起会话至今） */
  totalMs?: number
  model?: string
  effort?: string
  /** 这个终端跑的是哪个 CLI。用来解释「为什么没有提问和回答」——
   *  Codex 不落 transcript，卡片只能给项目名和耗时，得说清楚是拿不到而不是没内容。 */
  agent?: AgentKind
  at: number

  // ---- 以下仅 kind:'approval' ----
  /** 屏幕上问的那句话 */
  question?: string
  /** 待执行的命令 / 待改的文件。**不截断显示**——审批的正是这一段，
   *  截一半可能让 `rm -rf node_modules` 和 `rm -rf ~/Documents` 长得一样。 */
  body?: string
  /** 可点的选项。按 index 写回 pty，不按文案猜语义 */
  options?: { index: number; label: string }[]
  /** 命中危险模式（rm -rf / sudo / curl|sh …）→ 不给直通按钮，强制跳回终端 */
  dangerous?: boolean
  /** 写回之后 spinner 没重新转起来 = 那次点击没生效，卡片降级成「跳回终端」 */
  stale?: boolean
}

/** 灵动岛的一帧完整状态 */
export interface IslandState {
  running: IslandRunning[]
  notices: IslandNotice[]
  /** 主窗口此刻是不是在前台。
   *  前台时通知只折叠着提示、不自动展开卡片——你正看着屏幕，弹一张卡挡在最上面是打扰。 */
  foreground?: boolean
  /** 刘海尺寸（逻辑像素）。主进程量好后随状态一起下发，渲染层照着在中间留出这么宽的
   *  透明区，内容分居两侧。w=0 表示这块屏幕没有刘海（外接显示器 / 非 Mac），
   *  此时不留空隙、窗口也不贴屏幕上沿而是挂在菜单栏下方。 */
  notch?: { w: number; h: number }
  /** 用户把岛收成了「摄像头左边一颗呼吸的圆点」。
   *  常驻的一条黑块会挡住顶部内容，右键收起后只留这颗点，点它再展开。
   *  收起态**仍然在跑**（通知照收、圆点会随状态变色），只是不占地方。 */
  mini?: boolean
  /** 专注模式开着（2026-11-24，状态面板底栏那个开关，见 main/prefs.ts focusMode）：岛缩成小体型，不自动弹出；点它才恢复体型 */
  focus?: boolean
}

/** 灵动岛回传的动作 */
export interface IslandAction {
  /** mini/unmini 只切形态，不带 key —— 它们不针对某个终端 */
  type: 'focus' | 'dismiss' | 'approve' | 'mini' | 'unmini' | 'openFile'
  /** focus/approve：ptyId；dismiss（= 不打扰）：notice id */
  key: string
  /** approve 专用：用户点的那个选项的**序号**。写回 pty 的就是它，
   *  不传文案——文案是给人看的，序号才是 CLI 认的。 */
  choice?: number
  /** openFile 专用：要打开的汇报文件所在画布节点（key 是它所属对话的 id） */
  node?: string
  /** approve 专用：点击时看到的那条审批的身份（IslandNotice.rev）。对不上就不写回终端 */
  rev?: string
}
