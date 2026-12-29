import type { CSSProperties } from 'react'
import { botPictureParts, type BotAvatarPreset } from '../../../../shared/botAvatar'
import art from './animals/geometry.json'
import palettes from './animals/palette.json'
type Vars = CSSProperties & Record<`--ba-${string}`, string>
// Static licensed path geometry. No SVG, image URL or CSS enters this renderer from a user.
export function AnimalPicture({ preset }: { preset: BotAvatarPreset }) {
  const [animal, tint] = botPictureParts(preset),
    shape = art[animal],
    pair = palettes[tint],
    vars: Vars = {}
  for (const [k, v] of Object.entries(pair[0])) {
    vars[`--ba-${k}-l`] = v
    vars[`--ba-${k}-d`] = pair[1][k as keyof (typeof pair)[1]]
  }
  return (
    <svg
      className="bot-animal"
      data-bot-animal={animal}
      data-bot-tint={tint}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      style={vars}
    >
      <rect width="32" height="32" fill="var(--ba-plate)" />
      <g transform={shape.transform}>
        {shape.paths.map(([paint, d], i) => (
          <path key={i} fill={`var(--ba-${paint})`} d={d} />
        ))}
      </g>
    </svg>
  )
}
