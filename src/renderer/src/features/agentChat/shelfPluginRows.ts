// 插件页「+」的新页签列哪些插件（纯函数）：已安装、还没接入的，和市场里还没装的。
// 能不能接只问现成的两处判据（attachEligibility、pluginRowState）；这段对话的 agent 根本接不了的不列，免得选上一个用不了的。
import type { PluginInfo, PluginRegistryEntry } from '../../../../shared/types'
import { attachEligibility } from '../../../../shared/attachEligibility.ts'
import { pluginRowState, type PluginAttachCtx } from './pluginAttachPolicy.ts'

const hit = (q: string, ...texts: (string | undefined)[]): boolean => {
  const kw = q.trim().toLowerCase()
  return !kw || texts.some((x) => x?.toLowerCase().includes(kw))
}
const usable = (id: string, ctx: PluginAttachCtx): boolean => {
  const s = pluginRowState(id, ctx)
  return s.kind === 'attach' || (s.kind === 'blocked' && s.hintKey !== 'chat.plug.status.unsupported')
}
export function idlePlugins(list: readonly PluginInfo[], ctx: PluginAttachCtx, q: string): PluginInfo[] {
  return list.filter((p) => attachEligibility(p, { card: true }).kind && usable(p.id, ctx) && hit(q, p.displayName, p.name, p.description))
}
export function marketPlugins(entries: readonly PluginRegistryEntry[], list: readonly PluginInfo[], ctx: PluginAttachCtx, q: string): PluginRegistryEntry[] {
  const have = new Set(list.filter((p) => p.cli === 'eas').map((p) => p.name))
  return entries.filter((e) => !have.has(e.name) && usable('eas:' + e.name, ctx) && hit(q, e.displayName, e.name, e.description))
}
