// 小E 性格 → 瓷片上的形象与主色色相（选项瓷片第 1 期 b；契约 docs/architecture/15e-选项瓷片契约.md）。
// 图是「无脚团子 + 一件道具」：沉稳 · 茶杯 / 活泼 · 小喇叭（原案是气球，会飘，换了）/ 简洁 · 便签（设定、提示词、怎么补一张见 ui/mascot/dango-props/README.md；
// R2 团子与手绘矢量道具随包离线使用，旧 PNG 留作回退。
// 以后哪一个的图要换、暂时拿掉，写 null —— 整组瓷片自动退回成行，不挡发版（三张要到齐才出图）。
import type { Persona } from '../notify/soundPrefs'
import calmSvg from '../../ui/mascot/dango-props/ripple/calm.svg'
import livelySvg from '../../ui/mascot/dango-props/ripple/lively.svg'
import conciseSvg from '../../ui/mascot/dango-props/ripple/concise.svg'

/** 每个性格都要写明：有图给地址，没图写 null。漏写一个 typecheck 会拦 */
export const PERSONA_FIGURES: Record<Persona, string | null> = {
  calm: calmSvg,
  lively: livelySvg,
  concise: conciseSvg
}

/** 染色卡的色相，和形象的主色是同一个：沉稳 · 青蓝 / 活泼 · 橙 / 简洁 · 紫。
 *  是身份色（15 号图纸 ④ 对分类色的豁免），不是状态色；但 205 离软件里「进行中」的蓝、20 离「等你审批」的橙都不算远，真机上看一眼再调 */
export const PERSONA_HUES: Record<Persona, number> = { calm: 205, lively: 20, concise: 285 }
