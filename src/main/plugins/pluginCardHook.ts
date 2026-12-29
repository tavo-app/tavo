// 插件工具返回 → 对话征询卡（2026-10-14，二期）。映射与校验在 shared/pluginCards.ts；本文件只管把结果摆进调用它的那条对话。
// 品牌位 = 调用的这个插件（宿主填，插件改不了）；摆不出卡（不是从对话来的 / 校验失败）不影响工具结果本身。
import type { CapabilityContext } from '../capabilitySessions.ts'
import { cardForToolResult, type PluginCardDef } from '../../shared/pluginCards.ts'
import { CARD_INTERACTIVE } from '../../shared/chatCard.ts'
import { publishCard } from '../chatCards.ts'
import { resolveCardFiles } from '../cardFiles.ts'

const END_TURN = '【宿主】已在对话里摆出卡片等用户回应：本轮请直接结束，不要再输出内容；用户的回应会作为下一条消息带「卡片回应」标记送回。' // i18n-allow: 工具返回给 AI 的话

export function showPluginCard(pluginId: string, pluginName: string, defs: readonly PluginCardDef[] | undefined, toolName: string, result: unknown, caller: Pick<CapabilityContext, 'agentSessionId' | 'teamRole'> | undefined): void {
  const sid = caller?.agentSessionId
  if (!sid || caller?.teamRole) return
  const checked = cardForToolResult(defs, toolName, result)
  if (!checked) return
  const r = result as { content?: unknown[] }
  if (!checked.ok) {
    if (Array.isArray(r.content)) r.content.push({ type: 'text', text: `【宿主】卡片没摆出：${checked.error}` }) // i18n-allow: 工具返回给 AI 的话
    return
  }
  // 插件卡带 files 也要过和 card_* 工具同一道核验（文件真在、不在凭证 / 私密位置）；插件不知道对话工作目录，只认绝对路径（2026-11-24 评审）
  let spec = checked.value
  if (spec.files?.length) {
    const resolved = resolveCardFiles(spec.files, undefined)
    if (!resolved.ok) {
      if (Array.isArray(r.content)) r.content.push({ type: 'text', text: `【宿主】卡片没摆出：${resolved.error}` }) // i18n-allow: 工具返回给 AI 的话
      return
    }
    spec = { ...spec, files: resolved.value } as typeof spec
  }
  const shown = publishCard(sid, spec, { pluginId, name: pluginName })
  // 关闭征询卡时保留插件原结果，同时明确告诉 AI 没有摆卡、需要改用文字询问，不误报「等用户点卡」。
  if (!shown.ok && Array.isArray(r.content)) r.content.push({ type: 'text', text: shown.error })
  if (shown.ok && CARD_INTERACTIVE[spec.kind] && Array.isArray(r.content)) r.content.push({ type: 'text', text: END_TURN })
}
