// 插件「从哪来」的口径（纯函数，零 React）：插件市场的卡片徽标与详情页「来源」行都靠它，别各写一套。
// 为什么要有：以前详情页对一切没有市场回执的插件都写「来源：Eas 官方市场」——用户自建的、手装的也这么写，会误导（2026-11-03 验收时发现）。
// 自建 / 被改过 来自主进程加载时盖的章（PluginInfo.authored / authoredModified，见 main/plugins/pluginAuthored.ts），不是插件清单里的字段。
import type { PluginInfo } from '../../shared/types.ts'

export type PluginOriginKind = 'builtin' | 'market' | 'self' | 'selfModified' | 'local' | 'cli' | 'none'
export type OriginSource = Pick<PluginInfo, 'cli' | 'builtin' | 'marketSource' | 'authored' | 'authoredModified'>

export function pluginOrigin(p: OriginSource | undefined): PluginOriginKind {
  if (!p) return 'none'
  if (p.cli !== 'eas') return 'cli'
  if (p.builtin) return 'builtin'
  if (p.marketSource) return 'market' // 回执优先：自建的目录被市场版覆盖后就不再是自建
  if (p.authored) return 'self'
  if (p.authoredModified) return 'selfModified'
  return 'local'
}

/** 卡片 / 详情标题旁的小徽标；没有徽标的来源返回 null。tone 对应 ui-chip 的色相修饰类（--accent / --warn）。 */
export function originBadge(o: PluginOriginKind): { labelKey: 'panels.mk.badgeSelf' | 'panels.mk.badgeSelfModified'; tone: 'accent' | 'warn' } | null {
  if (o === 'self') return { labelKey: 'panels.mk.badgeSelf', tone: 'accent' }
  if (o === 'selfModified') return { labelKey: 'panels.mk.badgeSelfModified', tone: 'warn' }
  return null
}

/** 详情页「来源」那一行的词条；null = 沿用原来的写法（随包 / 市场回执里的地址 / 当前所选市场）。 */
export function originSourceKey(o: PluginOriginKind): 'panels.mk.sourceSelf' | 'panels.mk.sourceLocal' | null {
  if (o === 'self' || o === 'selfModified') return 'panels.mk.sourceSelf'
  if (o === 'local') return 'panels.mk.sourceLocal'
  return null
}
