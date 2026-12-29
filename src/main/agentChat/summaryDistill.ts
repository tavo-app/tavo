import { FillError, type RunModel } from '../wiki/indexJob.ts'
import { isBriefCli, type BriefCli } from '../assistant/briefCli.ts'
import type { FillErrorCode } from '../../shared/wikiBases.ts'
import { cleanDistilled, distillPrompt } from '../../shared/summaryNodes.ts'

/** empty = 没有可提炼的字；timeout = 等太久；unsupported = 这个 AI 没有一次性调用；busy = 上一次还没回来 */
export type DistillFailCode = FillErrorCode | 'empty' | 'timeout' | 'unsupported' | 'busy'
export type DistillResult = { ok: true; text: string } | { ok: false; code: DistillFailCode }

/** 本对话的 CLI → 用哪家提炼；认不出返回 null */
export function pickDistillCli(cli: unknown): BriefCli | null {
  return isBriefCli(cli) ? cli : null
}

/** 调一次模型并把结果收成「一句概述 / 失败原因」。**不抛**：所有失败都变成带分类的结果，界面据此说人话 */
export async function distillWith(run: RunModel, text: string, signal: AbortSignal): Promise<DistillResult> {
  const src = typeof text === 'string' ? text.trim() : ''
  if (!src) return { ok: false, code: 'empty' }
  try {
    const got = await run(distillPrompt(src), { signal })
    const clean = cleanDistilled(got.text)
    return clean ? { ok: true, text: clean } : { ok: false, code: 'badReply' }
  } catch (e) {
    if (e instanceof FillError) return { ok: false, code: e.code }
    return { ok: false, code: /timeout/i.test(String((e as { message?: unknown } | null)?.message ?? e)) ? 'timeout' : 'other' }
  }
}
