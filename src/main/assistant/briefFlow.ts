// 助手简报的编排（零 electron：模型调用、时间、语言、根目录全部注入，单测用假的 RunModel）：
//   领名额（每日上限）→ 读结果副本 → 拼提示词 → 一次性调用 → 清洗写回（成功写 简报.md，失败写原因）。
// 真实的 RunModel 在 briefService.ts（经 wiki/indexJob.ts 的 createCliRunner，主进程一次性 claude -p：无工具 / 无 MCP / 不读用户级设置）。
// **绝不抛错**：任何失败都落成 briefState:'failed' + 原因码，界面回退到第一期那条结果摘要。

import { FillError, type RunModel } from '../wiki/indexJob.ts'
import { classifyBriefError, type BriefCli } from './briefCli.ts'
import { beginBrief, finishBrief, readResultText } from './scheduleReports.ts'
import { buildBriefPrompt, type BriefLang } from './scheduleBrief.ts'
import type { BriefError } from '../../shared/scheduleReports.ts'

export interface BriefFlowDeps {
  root: string
  now(): number
  lang(): BriefLang
  /** 按这条汇报要用的 AI（任务自己用的那个）给出一次性调用；某家没接上就抛，落成 failed 原因码 */
  run: (cli: BriefCli) => RunModel
  signal?: AbortSignal
  /** 每日上限（默认 BRIEF_DAILY_CAP；验收用环境变量压低来测「超限回退」） */
  cap?: number
}

const inFlight = new Set<string>()

/** 返回 true = 索引有变（调用方广播）；同一条正在写时再来一次直接忽略 */
export async function produceBrief(id: string, deps: BriefFlowDeps): Promise<boolean> {
  if (inFlight.has(id)) return false
  inFlight.add(id)
  try {
    const b = beginBrief(deps.root, id, deps.now(), deps.cap)
    if (!b.ok) return b.code === 'cap' // gone = 条目没了 / 没有文字结果，什么都没改
    const text = readResultText(b.ctx)
    if (!text || !text.trim()) { finishBrief(deps.root, id, { error: 'other' }, deps.now()); return true }
    try {
      const r = await deps.run(b.ctx.cli)(buildBriefPrompt({ taskName: b.ctx.taskName, outcome: b.ctx.outcome, text, lang: deps.lang() }), {
        signal: deps.signal ?? new AbortController().signal,
        baseName: b.ctx.taskName
      })
      finishBrief(deps.root, id, { text: r.text, ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {})}, deps.now())
    } catch (e) {
      finishBrief(deps.root, id, { error: codeOf(e) }, deps.now())
    }
    return true
  } finally {
    inFlight.delete(id)
  }
}

function codeOf(e: unknown): BriefError {
  if (e instanceof FillError) return e.code
  const err = e as { code?: unknown; message?: unknown } | null
  return classifyBriefError(typeof err?.message === 'string' ? err.message : String(e), typeof err?.code === 'string' ? err.code : undefined)
}
