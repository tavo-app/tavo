// 派给 TAVO harness 的成员跟着谁的模型。规则在 teamCli.ts 的 memberModels，这里只管去问本机。
// 单独一个文件，别并回 teamCliProbe.ts：团队空间「交给 AI 做」也依赖那份，守卫按文件数它能碰到哪些接口（handoffNoSend.test.ts）。
import { picksOwnModel } from '../../../../shared/agentIds.ts'
import { ompModelUsable } from '../../../../shared/ompSetup.ts'

/** 派它的那段对话自己就在用 harness → 同一个，它正跑着；不是 → 和新开一段普通对话一样：用户上次选的 > 设置里选的。
 *  后两样可能是早就退了登录的那家，现在的清单里没有就跳过；清单读不到不当成没有 */
export async function harnessModelFor(lead?: { cli: string; model?: string }): Promise<string | undefined> {
  if (lead?.model && picksOwnModel(lead.cli)) return lead.model
  const [prefs, status, catalog] = await Promise.all([
    window.api.prefs.get().catch(() => null),
    window.api.omp.status().catch(() => null),
    window.api.agentChat.modelCatalog('omp').catch(() => null)
  ])
  const usable = catalog?.modelCatalog.status === 'ready' && catalog.models.length ? catalog.models : undefined
  return [prefs?.lastModelChoice?.omp?.model, status?.model].find((m) => ompModelUsable(usable, m))
}
