// 权限档 → 一张选项瓷片（选项瓷片第 2 期，2026-11-21；契约 docs/architecture/15e-选项瓷片契约.md）。
// 设置 › 权限与安全（谨慎 / 标准 / 放开三张）和首启页（标准 / 放开两张）画的是同一批档位：名字、一句说明、「推荐」标记、
// 放开的警示图标、形象、色相都从这里出，两处不各写一份 —— 免得一边改了另一边还是旧的（叫法不一致就是这么来的：
// 首启页以前叫「完全放开」，设置页叫「放开」）。
// 瓷片的 value 由调用方给：设置页用档位 id（cautious / standard / open），首启页用它存盘的 chatPermission（guarded / full）。
import type { T } from '../../../../shared/i18n/index.ts'
import type { PermissionTier } from '../../../../shared/permissionTiers'
import type { OptionTile } from '../../ui/OptionTiles'
import { TIER_FIGURES, TIER_HUES } from './permissionTierFigures'
import { TIER_SCENES } from './permissionTierScenes'

export function permissionTierTile(tier: PermissionTier, value: string, tr: T): OptionTile {
  return {
    value,
    label: tr(`settings.perm.tier.${tier}` as const),
    desc: tr(`settings.perm.tierDesc.${tier}` as const),
    tag: tier === 'standard' ? tr('settings.firstRun.recommended') : undefined,
    mark: tier === 'open' ? 'warn' : undefined,
    figure: TIER_FIGURES[tier],
    hue: TIER_HUES[tier],
    // 舞台背景里的一幕（两处都用舞台形态 variant="stage"，2026-12-16）
    scene: TIER_SCENES[tier]
  }
}
