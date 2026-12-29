// src/renderer/src/features/phone/startPlan.ts
// 「手机要起一个还没启动的对话，会用哪个 CLI」的纯判断（2026-10-28，从 provider.ts 的 startSession 抽出）。
// startSession（真起会话）与 startPlan 查询（模型键要按这个 CLI 取清单 / 校验）共用——同一件事只判一处，不让手机猜。
import type { ChatModelOption } from '../../../../shared/agentChat'
import { validateParams, type EffortLevel } from '../../../../shared/phoneParams.ts'

export interface PlanCli { id: string; available: boolean; chatSupported: boolean; acp?: unknown }
/** cli = 建这段对话时点名的那家（电脑空 Frame 的按钮，或手机「新建」里选的） */
export interface PlanPane { resumeId?: string; resumeCli?: string; cli?: string }
export interface StartPlan { usable: PlanCli; resume?: { cli: PlanCli; resumeId: string } }

const phoneUsable = (c: PlanCli): boolean => c.available && c.chatSupported && !c.acp
export const phoneAgents = <T extends PlanCli>(clis: readonly T[]): T[] => clis.filter(phoneUsable)

/** 建对话时点名了哪家就用哪家；没点名、或那家现在用不了 = 本机第一个可用的（同桌面空态）。**接得上就接**（2026-10-02 真机回归）：只在稳的时候带 resumeId——
 *  记了签发者（resumeCli）且那个 CLI 现在能用（一个 resumeId 只有签发它的 harness 认得，不猜：2026-09-04 事故把 Claude 的 id 递给 omp、对话永久报废）。
 *  带工作树的对话也接：手机起会话走电脑同一条准备流程（agentChat/paneStartPrep.ts），会话就起在那棵工作树里（2026-12-15 之前起在项目根上、接不回，所以那时不接）。没有可用的 CLI = null */
export function planStart<T extends PlanCli>(clis: readonly T[], pane: PlanPane | undefined): { usable: T; resume?: { cli: T; resumeId: string } } | null {
  // 手机起会话永远不落到 ACP 新 agent（带 acp 的一律跳过，包括个人助理三家都用不了时的兜底）
  const usable = clis.find((c) => c.id === pane?.cli && phoneUsable(c)) ?? clis.find(phoneUsable)
  if (!usable) return null
  const rc = pane?.resumeId && pane.resumeCli ? clis.find((c) => c.id === pane.resumeCli && c.available && c.chatSupported) : undefined
  return { usable, ...(rc && pane?.resumeId ? { resume: { cli: rc, resumeId: pane.resumeId } } : {}) }
}

export const startCliIdOf = (plan: StartPlan): string => plan.resume?.cli.id ?? plan.usable.id

/** 手机先选好的 { model?, effort? } 按「起会话的那个 CLI」的清单校验（规则同主进程 setParams：只认清单里的值，shared/phoneParams.ts）。
 *  通过时只给要带进 start 的非空字段（换模型隐含的 effort:'' 不带，CLI 用默认档） */
export function launchParams(
  params: unknown,
  models: readonly ChatModelOption[],
  cliLevels: readonly EffortLevel[] | undefined
): { ok: true; launch: { model?: string; effort?: string } } | { ok: false; reason: 'bad-model' | 'bad-effort' } {
  if (params === undefined || params === null) return { ok: true, launch: {} }
  const v = validateParams(params, models, cliLevels, undefined)
  if (!v.ok) return { ok: false, reason: v.error }
  return { ok: true, launch: { ...(v.model ? { model: v.model } : {}), ...(v.effort ? { effort: v.effort } : {}) } }
}
