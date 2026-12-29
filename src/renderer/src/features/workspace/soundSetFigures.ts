// 提示音套组 → 瓷片上的 3D 图标与主色色相（选项瓷片第 1 期；契约 docs/architecture/15e-选项瓷片契约.md）。
// 图在 ui/figures/sound/（来源、提示词、怎么补一张见那里的 README）。
import type { SoundSetId } from '../notify/soundSets'
import clickPng from '../../ui/figures/sound/click.png'
import bubblePng from '../../ui/figures/sound/bubble.png'
import pixelPng from '../../ui/figures/sound/pixel.png'
import woodPng from '../../ui/figures/sound/wood.png'

/** 每个套组都要写明：有图给地址，没图写 null。漏写一个 typecheck 会拦；写了 null，整组瓷片退回成行，不挡发版 */
export const SOUND_FIGURES: Record<SoundSetId, string | null> = {
  click: clickPng,
  bubble: bubblePng,
  pixel: pixelPng,
  wood: woodPng
}

/** 染色卡的色相，和图标的主色是同一个：钢蓝 / 青 / 洋红 / 琥珀 */
export const SOUND_HUES: Record<SoundSetId, number> = { click: 215, bubble: 175, pixel: 330, wood: 35 }
