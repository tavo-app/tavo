// 「每天汇总」的纯逻辑（零 electron / fs，单测在 scheduleDigest.test.ts）：什么时候到点、把一天的运行归成每个任务一行、渲染成 Markdown。
// 落盘与索引在 scheduleReports.ts（tally 记账 + publishDigestIfDue）；叙述句（可选）走 briefFlow，同一套「无工具的一次性调用」。
//
// 记账方式：提醒选「每天汇总」的任务，每次运行结束只往索引的 tally 里累加（次数 / 失败数 / 最近一次结果 + 一句摘要），不亮角标；
// 到点（每天 18:00，本地时间）把 tally 归成一条汇总汇报并清零。**不从条目反推**：条目有「每任务最近 30 次」的保留上限，
// 一个每 5 分钟跑一次的任务一天 288 次，反推出来的数是错的。
// 「只发一次」：索引里记 digestDue（上一个已处理的到点时刻），到点时刻没变过就不再发；该时刻 tally 为空也算处理过（不补发空汇总，
// 也不会让 18:01 才来的运行触发一条「迟到的汇总」）。睡眠 / 关机错过了：醒来后的第一个 tick 处理最近一个到点时刻，一条汇总覆盖这之前累计的全部。
// 叙述句挑哪家的顺序 `CLI_ORDER` 用无人值守名单 `UNATTENDED_AGENT_IDS`（P2b 任务 6）：汇总没人在旁边，只交给内置三家。

import { UNATTENDED_AGENT_IDS, type BuiltinAgentId } from '../../shared/agentIds.ts'

export const DIGEST_HOUR = 18
export const DIGEST_TASK_ID = 'digest0'
export const DIGEST_FOLDER = 'digest'
/** 汇总里每个任务带的「最近一次结果」摘要上限（码点）：它是不可信结果的开头，截短 */
export const DIGEST_SUMMARY_CHARS = 120

export type DigestOutcome = 'ok' | 'fail' | 'timeout' | 'interrupted'
// 无人值守的汇总只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
export type DigestCli = BuiltinAgentId

export interface TallyEntry {
  name: string
  runs: number
  failed: number
  last: DigestOutcome
  lastAt: number
  /** 最近一次结果的开头一句（摘要，可空） */
  lastSummary: string
  /** 这个任务开了「助手简报」→ 汇总末尾写一句叙述 */
  brief: boolean
  /** 任务自己用的 AI：叙述句由开了简报的任务里最常用的那家写 */
  cli?: DigestCli
}
export type Tally = Record<string, TallyEntry>

/** 最近一个已过去的到点时刻：今天 hour:00 已过就是今天的，否则是昨天的（本地时间） */
export function dueBoundary(now: number, hour = DIGEST_HOUR): number {
  const d = new Date(now)
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, 0, 0, 0).getTime()
  if (today <= now) return today
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, hour, 0, 0, 0).getTime()
}

/** 累加一次运行（返回新的 tally，不改入参）。同一个任务改了名字取最新的 */
export function addRun(tally: Tally | undefined, taskId: string, run: { name: string; outcome: DigestOutcome; at: number; summary: string; brief: boolean; cli?: DigestCli }): Tally {
  const prev = tally?.[taskId]
  const entry: TallyEntry = {
    name: run.name,
    runs: (prev?.runs ?? 0) + 1,
    failed: (prev?.failed ?? 0) + (run.outcome === 'ok' ? 0 : 1),
    last: run.outcome,
    lastAt: run.at,
    lastSummary: Array.from(run.summary.replace(/\s+/g, ' ').trim()).slice(0, DIGEST_SUMMARY_CHARS).join(''),
    brief: run.brief || prev?.brief === true,
    ...(run.cli ?? prev?.cli ? { cli: (run.cli ?? prev?.cli) as DigestCli } : {})
  }
  return { ...(tally ?? {}), [taskId]: entry }
}

export interface DigestTotals { tasks: number; runs: number; failed: number; brief: boolean }
export function totalsOf(tally: Tally): DigestTotals {
  const es = Object.values(tally)
  return { tasks: es.length, runs: es.reduce((n, e) => n + e.runs, 0), failed: es.reduce((n, e) => n + e.failed, 0), brief: es.some((e) => e.brief) }
}

/** 渲染成 Markdown：每个任务一行（名字、次数、失败数、最近一次的结果与摘要）。t 由调用方注入（主进程用词典，单测用假的） */
export function renderDigest(tally: Tally, day: string, t: (key: DigestKey, params?: Record<string, string | number>) => string): string {
  const lines = [`# ${t('assistant.digest.title', { day })}`, '']
  const sorted = Object.entries(tally).sort(([, a], [, b]) => a.name.localeCompare(b.name))
  for (const [, e] of sorted) {
    const last = t(OUTCOME_WORD[e.last])
    lines.push(e.failed === 0
      ? `- ${t('assistant.digest.taskAllOk', { name: e.name, runs: e.runs })}`
      : `- ${t('assistant.digest.taskSomeFail', { name: e.name, runs: e.runs, failed: e.failed, last })}`)
    if (e.lastSummary) lines.push(`  ${t('assistant.digest.lastSummary', { summary: e.lastSummary })}`)
  }
  return lines.join('\n') + '\n'
}

export type DigestKey =
  | 'assistant.digest.title' | 'assistant.digest.taskAllOk' | 'assistant.digest.taskSomeFail' | 'assistant.digest.lastSummary'
  | 'assistant.reports.st.ok' | 'assistant.reports.st.fail' | 'assistant.reports.st.timeout' | 'assistant.reports.st.interrupted'
const OUTCOME_WORD: Record<DigestOutcome, DigestKey> = {
  ok: 'assistant.reports.st.ok', fail: 'assistant.reports.st.fail', timeout: 'assistant.reports.st.timeout', interrupted: 'assistant.reports.st.interrupted'
}

const CLI_ORDER: readonly DigestCli[] = UNATTENDED_AGENT_IDS
/** 汇总叙述句用哪家 AI：开了简报的任务里，运行次数最多的那家；并列按 claude > codex > omp。没有开简报的任务返回 undefined */
export function pickNarrativeCli(tally: Tally): DigestCli | undefined {
  const votes = new Map<DigestCli, number>()
  for (const e of Object.values(tally)) if (e.brief) votes.set(e.cli ?? 'claude', (votes.get(e.cli ?? 'claude') ?? 0) + e.runs)
  let best: DigestCli | undefined
  for (const c of CLI_ORDER) if (votes.has(c) && (best === undefined || (votes.get(c) as number) > (votes.get(best) as number))) best = c
  return best
}
