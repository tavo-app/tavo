// 权限档 → 瓷片上的形象与主色色相（选项瓷片第 1 期 b；契约 docs/architecture/15e-选项瓷片契约.md）。
// 图是「无脚团子 + 一件道具」：谨慎 · 放大镜 / 标准 · 铅笔 / 放开 · 打开的挂锁（设定、提示词、怎么补一张见 ui/mascot/dango-props/README.md；
// R2 团子与手绘矢量道具随包离线使用，旧 PNG 留作回退。
// 以后哪一档的图要换、暂时拿掉，写 null —— 整组瓷片自动退回成行，不挡发版（三张要到齐才出图）。
import type { PermissionTier } from '../../../../shared/permissionTiers'
import cautiousSvg from '../../ui/mascot/dango-props/ripple/cautious.svg'
import standardSvg from '../../ui/mascot/dango-props/ripple/standard.svg'
import openSvg from '../../ui/mascot/dango-props/ripple/open.svg'

/** 每一档都要写明：有图给地址，没图写 null。漏写一个 typecheck 会拦 */
export const TIER_FIGURES: Record<PermissionTier, string | null> = {
  cautious: cautiousSvg,
  standard: standardSvg,
  open: openSvg
}

/** 染色卡的色相，和形象的主色是同一个：谨慎 · 靛 / 标准 · 青 / 放开 · 玫红。
 *  是身份色（15 号图纸 ④ 对分类色的豁免），不是状态色；放开选玫红而不是橙，是不想让它被看成「等你审批」的橙 */
export const TIER_HUES: Record<PermissionTier, number> = { cautious: 250, standard: 175, open: 340 }
