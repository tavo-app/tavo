// 定时任务「汇报」的数据形状（主进程 main/assistant/scheduleReports.ts 产出，助手面板「汇报」页与团子角标消费）。
// 汇报是宿主在每次运行结束后复制到助理目录 `定时任务/` 下的一份副本（见 03b「助理目录」），不进项目状态机。

import type { BuiltinAgentId } from './agentIds.ts'

export type ReportOutcome = 'ok' | 'fail' | 'timeout' | 'interrupted'
export type ReportTrigger = 'scheduled' | 'catchup' | 'manual'
/** 运行器写的几种固定原因（schedule/runner.ts、service.ts 里的中文原文），主进程认出来给个代码，界面按词典显示，英文界面不漏中文 */
export type ReportReasonCode = 'interrupted' | 'exited' | 'timeout' | 'quit' | 'deleted'

export interface ReportFile {
  name: string
  bytes: number
  /** 扩展名（md / html / txt / csv / json）；渲染层据此选图标 */
  kind: string
  /** 绝对路径；读 / 显示 / 打开一律经 `assistant:file*`，主进程再验一次 */
  path: string
}

/** 助手简报的状态：pending 正在写；ok 写好了；failed 没写成（原因看 briefError） */
export type BriefState = 'pending' | 'ok' | 'failed'
/** 简报没写成的原因：Claude 没装 / 没登录 / 模型不可用 / 资源紧张排不上队 / 回复不对 / 其它，以及今天的简报条数用完了 */
export type BriefError = 'notInstalled' | 'notLoggedIn' | 'modelUnavailable' | 'resourceBusy' | 'badReply' | 'other' | 'cap'

export interface ScheduleReport {
  /** `<任务文件夹>/<年-月>/<日-时分>`，也是主进程 markSeen 认的 id */
  id: string
  taskId: string
  taskName: string
  outcome: ReportOutcome
  startedAt: number
  endedAt: number
  trigger?: ReportTrigger
  /** 结果前两行的摘要（≤160 字）；没有文字结果时为空 */
  summary: string
  /** 失败 / 超时 / 中断的原因原文（主进程原话，可能是中文或 CLI 的英文）；认得出的固定原因看 reasonCode，界面优先用它 */
  reason?: string
  reasonCode?: ReportReasonCode
  /** reasonCode 为 timeout 时：任务设的最长分钟数 */
  reasonMinutes?: number
  /** 这次运行目录（绝对路径） */
  dir: string
  /** result.md 的绝对路径；这次没有产出文字时不给 */
  resultPath?: string
  /** run.json（运行记录）的绝对路径，每次都有 */
  runPath: string
  /** 产出文件（任务文件夹 outputs/ 里本次新写的） */
  files: ReportFile[]
  unread: boolean
  /** 助手简报（Claude haiku 写的一句话，纯文本）。只是显示用：状态 / 未读 / 角标颜色都由宿主按运行结果算，简报改不了它们 */
  brief?: string
  briefState?: BriefState
  briefError?: BriefError
  /** 'digest' = 每天汇总（宿主把一天里「提醒选了每天汇总」的任务归成一条；点亮角标）。普通运行不带这个字段 */
  kind?: 'digest'
  digest?: { tasks: number; runs: number; failed: number }
  /** 写这条简报用的 AI（任务自己用的那个；汇总取开了简报的任务里最常用的）。界面写失败原因时点名它 */
  // 无人值守的简报只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
  cli?: BuiltinAgentId
}

export interface ScheduleReportsView {
  reports: ScheduleReport[]
  unread: number
}
