// 手机上助理的「定时任务汇报」（2026-11-03，P-D；对应电脑助理面板的汇报页，数据来自 assistant/scheduleReports.ts）。
// 汇报是宿主在每次运行结束后复制进助理目录的一份副本，**不进项目状态机**；手机只读 + 标已读。
// 不 import electron：汇报视图、读文件、标已读都由调用方注入，node --test 直接跑。
//
// 边界：
//   · 回包不带任何绝对路径（dir / runPath / resultPath / 产出文件的 path 全部去掉）；产出文件只给名字 / 大小 / 类型，点开到电脑上看。
//   · `reason` 原文不下发（可能带路径或 CLI 原话），只给认得出的 reasonCode + 分钟数，手机按自己的词典显示。
//   · 详情按列表里真有的 id 取（手机给的 id 只用来在列表里找，路径永远由主进程自己的索引给）。
//   · 标已读是写动作（只读设备拒绝）；只认列表里有的 id。
import type { ScheduleReport, ScheduleReportsView } from '../../shared/scheduleReports.ts'

export const REPORT_ACTIONS: readonly string[] = ['asstReports', 'asstReportsSeen']
const TEXT_MAX = 200_000
const MAX_IDS = 500

export interface ReportsDeps {
  /** 汇报总览；助理目录没准备好 = null */
  view(): ScheduleReportsView | null
  /** 读 result.md 正文（路径来自主进程自己的索引）；读不到 = null */
  readResult(absPath: string): string | null
  markSeen(ids: string[] | 'all'): number
  changed(): void
}
export interface AsstReportsRes { code: number; body: unknown }
const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const bad: AsstReportsRes = { code: 400, body: { error: 'bad-args' } }

function rowOf(r: ScheduleReport): Record<string, unknown> {
  return {
    id: r.id, taskName: r.taskName, outcome: r.outcome, startedAt: r.startedAt, endedAt: r.endedAt, summary: r.summary, unread: r.unread,
    hasResult: !!r.resultPath, files: r.files.map((f) => ({ name: f.name, bytes: f.bytes, kind: f.kind })),
    ...(r.trigger ? { trigger: r.trigger } : {}), ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}), ...(r.reasonMinutes ? { reasonMinutes: r.reasonMinutes } : {}),
    ...(r.brief ? { brief: r.brief } : {}), ...(r.briefState ? { briefState: r.briefState } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.digest ? { digest: r.digest } : {})
  }
}

export async function handleAsstReports(action: string, rawArgs: unknown, deps: ReportsDeps): Promise<AsstReportsRes> {
  if (!REPORT_ACTIONS.includes(action)) return bad
  const args = asObj(rawArgs)
  const view = deps.view()
  if (!view) return { code: 503, body: { error: 'not-ready' } }

  if (action === 'asstReports') {
    if (args.id === undefined) return { code: 200, body: { data: { reports: view.reports.slice(0, 100).map(rowOf), unread: view.unread } } }
    const r = typeof args.id === 'string' ? view.reports.find((x) => x.id === args.id) : undefined
    if (!r) return { code: 404, body: { error: 'not-found' } }
    const raw = r.resultPath ? deps.readResult(r.resultPath) : null
    const text = raw ? raw.slice(0, TEXT_MAX) : ''
    return { code: 200, body: { data: { report: rowOf(r), text, ...(raw && raw.length > TEXT_MAX ? { truncated: true } : {}) } } }
  }

  // asstReportsSeen
  let ids: string[] | 'all'
  if (args.ids === 'all') ids = 'all'
  else if (Array.isArray(args.ids) && args.ids.length <= MAX_IDS && args.ids.every((x) => typeof x === 'string' && x.length <= 160)) {
    const known = new Set(view.reports.map((x) => x.id))
    ids = (args.ids as string[]).filter((x) => known.has(x))
  } else return bad
  const left = deps.markSeen(ids)
  deps.changed()
  return { code: 200, body: { data: { unread: left } } }
}
