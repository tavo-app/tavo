// 兜底入口的判据（spec 6.5 第二条）：卡片工具被 CLI 侧拒掉（如 Claude 自动模式分类器）时，AI 想摆的那张卡没出来，
// 但它想让用户选的插件就写在被拒调用的入参里（exec.start 的 detail 是完整 JSON）。取出来给界面补「接上 X / 先不用」。纯函数。
// **目前只对 Claude 生效**：只有 Claude 的 exec.start 把入参原样序列化成 detail；Codex 的 detail 是整个 mcp_tool_call item、
// omp 的入参形态不同，JSON 里没有顶层 options，这里一律返回 []（不补入口，也不会误报）。
import { cardKindOfTool, PLUGIN_ID_RE } from '../../../../shared/chatCard.ts'
import type { ExecItem, Turn } from './reduce.ts'

/** 宿主自己回的拒绝（校验失败、等卡中、定时任务、团队、非对话来源、对话界面没就绪 / 找不到对话）不算「被拒」——那是 AI 该改正或稍后重试的，不是 CLI 侧把工具拦了，不补入口。
 *  原文来自 main/chatCards.ts 的 handleCardTool / publishCard（「卡片只能摆在…」「团队成员不能摆花钱的确认卡…」「你是团队成员，不能再提议拉团队…」（P2 起成员能摆普通卡）「卡片没摆出：…」「定时任务里…」「对话界面还没就绪，稍后再试。」「找不到这条对话（可能已经关闭）。」）
 *  与 eas-card-pause 钩子的停止原因（「有待回应的征询卡…」）；cardRejected.test.ts 读源码核对这几句还在，宿主改了措辞这里要同步。 */
const HOST_REFUSAL = /卡片没摆出|卡片只能摆在|团队成员不能摆|你是团队成员|定时任务里|有待回应的征询卡|对话界面还没就绪|找不到这条对话/ // i18n-allow: 匹配宿主发给 AI 的原文

export function rejectedCardAttachIds(e: Pick<ExecItem, 'tool' | 'label' | 'detail' | 'state' | 'output'>): string[] {
  if (cardKindOfTool(e.tool?.name ?? e.label) !== 'choose' || e.state !== 'failed') return []
  // 被拒的调用一定带着拒绝原文；output 为空的 failed 是 turn.done / fatal / 重新加载时把还在跑的 exec 统一标失败（用户中途按停也在此列），不是被拒
  if (!e.output) return []
  if (HOST_REFUSAL.test(e.output)) return []
  let input: unknown
  try { input = JSON.parse(e.detail) } catch { return [] }
  const options = (input as { options?: unknown } | null)?.options
  if (!Array.isArray(options)) return []
  const ids = options.map((o) => (o as { attachPluginId?: unknown } | null)?.attachPluginId).filter((x): x is string => typeof x === 'string' && PLUGIN_ID_RE.test(x))
  return [...new Set(ids)]
}

/** 兜底入口此刻能不能出现在第 index 轮下：① 这条对话不忙——被拒的 exec.done 到达时模型多半还在继续这一轮，
 *  兜底路径没有「摆出即暂停」，此时点「接上」要等本轮结束（runCardAttach 最多等 30 秒）；② 这一轮在最近一次用户提问之后——
 *  更早轮次的被拒调用不再出入口（应用重启后历史里的旧入口不会成排回来）。没有任何用户消息时（只有助手轮次）只看 ①。 */
export function rejectedEntryOpen(turns: readonly Pick<Turn, 'role'>[], index: number, busy: boolean): boolean {
  if (busy) return false
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i].role === 'user') return index > i
  return true
}
