// 定时任务汇报的纯判断（零 React、零 window，单测在 reportsFacts.test.ts）：角标数字与颜色、一行的状态词条、点一行打开哪个文件。
// 数据来自主进程 main/assistant/scheduleReports.ts（助理目录 定时任务/ 下的副本 + 索引），这里不碰盘。
import type { BriefError, ReportOutcome, ReportReasonCode, ScheduleReport, ScheduleReportsView } from '../../../../shared/scheduleReports.ts'
import type { I18nKey } from '../../../../shared/i18n/index.ts'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'

export interface ReportsBadge { count: number; failed: boolean }

/** 团子右上方的角标：数字 = 未读条数；未读里有一条不成功就是警示色 */
export function badgeOf(view: ScheduleReportsView): ReportsBadge {
  return { count: view.unread, failed: view.reports.some((r) => r.unread && r.outcome !== 'ok') }
}

/** 角标上的字：个位数原样，更多显示 9+ */
export const badgeText = (count: number): string => (count > 9 ? '9+' : String(count))

export const OUTCOME_KEY: Record<ReportOutcome, I18nKey> = {
  ok: 'assistant.reports.st.ok',
  fail: 'assistant.reports.st.fail',
  timeout: 'assistant.reports.st.timeout',
  interrupted: 'assistant.reports.st.interrupted'
}

/** 状态胶囊的色调（对话卡片的 data-status）：成功绿、失败红、超时 / 中断黄 */
export const OUTCOME_TONE: Record<ReportOutcome, 'ok' | 'danger' | 'caution'> = { ok: 'ok', fail: 'danger', timeout: 'caution', interrupted: 'caution' }

/** 点一行直接打开的文件：有文字结果就是结果；没有就不直接打开（展开看原因 / 运行记录） */
export const directOpenOf = (r: ScheduleReport): string | null => r.resultPath ?? null

/** 固定原因（主进程认出来的代码）的词条；没有代码的原因照原文显示 */
export const REASON_KEY: Record<ReportReasonCode, I18nKey> = {
  interrupted: 'assistant.reports.why.interrupted',
  exited: 'assistant.reports.why.exited',
  timeout: 'assistant.reports.why.timeout',
  quit: 'assistant.reports.why.quit',
  deleted: 'assistant.reports.why.deleted'
}

/** 这一行的第二行文字：成功给摘要；不成功时有固定原因就按词典，否则给原因原文，再退回摘要 */
export function lineOf(r: ScheduleReport, tr: (key: I18nKey, params?: Record<string, string | number>) => string): string {
  if (r.outcome === 'ok') return r.summary
  if (r.reasonCode) return tr(REASON_KEY[r.reasonCode], r.reasonMinutes !== undefined ? { n: r.reasonMinutes } : undefined)
  return r.reason?.trim() || r.summary
}

/** 产出文件在行上最多摆几个，剩下的折成「+N」 */
export const FILE_CHIPS_MAX = 3

/** 管理页运行记录里的一次运行（run.json 的 startedAt）对应的汇报副本：同一个任务、同一个开始时间，且这次有文字结果。
 *  没有（这个功能上线前的运行、超出保留期被挪走的、没产出文字的）返回 null，管理页回退原来的内联文本 */
export function reportOfRun(reports: readonly ScheduleReport[], taskId: string, startedAt: number): ScheduleReport | null {
  return reports.find((r) => r.taskId === taskId && r.startedAt === startedAt && !!r.resultPath) ?? null
}

/** 简报没写成的原因词条（行上的重试按钮悬停提示 / 名额用完的那句） */
export const BRIEF_ERROR_KEY: Record<BriefError, I18nKey> = {
  notInstalled: 'assistant.reports.briefErr.notInstalled',
  notLoggedIn: 'assistant.reports.briefErr.notLoggedIn',
  modelUnavailable: 'assistant.reports.briefErr.modelUnavailable',
  resourceBusy: 'assistant.reports.briefErr.resourceBusy',
  badReply: 'assistant.reports.briefErr.badReply',
  other: 'assistant.reports.briefErr.other',
  cap: 'assistant.reports.briefErr.cap'
}

/** 一行第二行文字的三种形态：正在写简报 / 有简报（带「助手简报」小标签）/ 没有简报（照第一期的摘要或原因）。
 *  简报只管这一句的显示；状态词条、未读点、角标颜色不看它 */
export type LineView = { kind: 'pending' } | { kind: 'brief'; text: string } | { kind: 'plain'; text: string }
export function lineViewOf(r: ScheduleReport, tr: (key: I18nKey, params?: Record<string, string | number>) => string): LineView {
  if (r.briefState === 'pending') return { kind: 'pending' }
  if (r.briefState === 'ok' && r.brief) return { kind: 'brief', text: r.brief }
  if (r.kind === 'digest' && r.digest) {
    return { kind: 'plain', text: r.digest.failed > 0 ? tr('assistant.reports.digestLineFail', r.digest) : tr('assistant.reports.digestLine', r.digest) }
  }
  return { kind: 'plain', text: lineOf(r, tr) }
}

/** 一行的标题：汇总行用词典里的「每日汇总」，其余是任务名 */
export const titleOf = (r: ScheduleReport, tr: (key: I18nKey) => string): string => (r.kind === 'digest' ? tr('assistant.reports.digestTitle') : r.taskName)
/** 一行右上角的状态词条：汇总行是「汇总」（颜色仍随有没有失败），其余是运行结果 */
export const statusKeyOf = (r: ScheduleReport): I18nKey => (r.kind === 'digest' ? 'assistant.reports.digestChip' : OUTCOME_KEY[r.outcome])

/** 写这条简报的 AI 的显示名（失败原因里点名它）。老条目没记就是 Claude（那时只有它写）；记了但不认识的照它自己的 id 说，不冒名 */
export const aiNameOf = (r: { cli?: string }): string => agentDisplayName(r.cli || 'claude')
