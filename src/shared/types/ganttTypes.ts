/** 甘特图上的一条任务：一次「你发了什么 → agent 干完」。
 *  prompt/follow 都是**用户发出去的**文本，agent 的输出不记。 */
export interface GanttTask {
  id: string
  projectId: string
  /** 这条记录来自哪种会话。**缺省 = terminal** —— 0.4.62 之前落盘的记录都没有
   *  这个字段，读的时候一律当终端，不要写迁移。 */
  kind?: 'terminal' | 'agent'
  /** 会话标识：终端是 pty 的 id，AI 对话是 agentChat 的 sessionId（`ac-N`）。
   *
   *  **字段名叫 ptyId 是历史包袱**，它要的其实是「任务归属于哪个会话」。
   *  这跟 uiSlice 的 setPtyRunning / flagAttention 是同一个包袱、同一个处理方式
   *  （见 AgentChatView 里那段说明：那两个 action 也是拿会话 id 当 ptyId 传）。
   *  改名要动已落盘的数据，收益不抵风险；靠上面的 kind 区分即可。 */
  ptyId: string
  /** 点条能跳回那个终端 / AI 对话节点 */
  leafId: string
  /** 记录时所在的画布节点 id。**leafId 重启就换，节点 id 不换** —— 甘特图靠它在重启后
   *  仍能查到用户给节点起的（或后来改的）名字。不在画布上的会话没有。 */
  nodeId?: string
  /** 记录时这个会话叫什么（节点名 / 用户改过的标签名）。节点关掉之后显示名的最后来源；
   *  没起过名就没有，界面退回「AI 对话 N / 终端 N」。见 features/gantt/sessionName.ts */
  label?: string
  /** 原文，超过 2000 字截断 */
  prompt: string
  /** 这一轮里补发的指令（agent 已经在跑时又发的），各自也截断 2000 字 */
  follow?: string[]
  startAt: number
  /** null = 还在跑 */
  endAt: number | null
  /** 上次被强杀导致没能写 endAt，读取时补的标记。不编造结束时间。 */
  aborted?: true
  /** 写入这条记录时，主进程本次运行的 id（gantt:push 里由主进程盖章，渲染层传的会被覆盖）。
   *  跟本次运行的 id 不一致，就说明这条记录来自更早的一次运行——不管 ptyId 是多少。
   *  必须用它而不是单看 ptyId：pty.ts 的 ptyId 只是进程内自增的小整数，每次启动都
   *  从 1 重来，两次运行之间完全可能撞出同一个号，单看 ptyId 会把撞号的旧记录误判成活的。
   *  旧数据没有这个字段 → 必然来自更早的运行 → 天然判定不一致，不用额外兼容逻辑。 */
  runId?: string
}

/** gantt:clear 的可选范围参数——不传 = 清空全部；传了就只清落在 [from, to] 内的记录。
 *  判据见 main/tracking/ganttClear.ts 的 overlapsRange：还没结束的任务（endAt===null）按「到现在」
 *  算它的结束端，跟主区渲染时判断「要不要画进这个窗口」用的是同一套口径。 */
export interface GanttClearRange {
  from: number
  to: number
}
