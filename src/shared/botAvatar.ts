// Appearance only: this identifier is never an identity, role, permission or model prompt.
export const BOT_ANIMALS = ['cat', 'rabbit', 'panda', 'frog', 'penguin', 'dog'] as const
export const BOT_TINTS = ['teal', 'warm', 'violet', 'gold'] as const
export type BotAnimal = (typeof BOT_ANIMALS)[number]
export type BotTint = (typeof BOT_TINTS)[number]
export type BotAvatarPreset = `${BotAnimal}~${BotTint}`
export const ANIMAL_TINT: Record<BotAnimal, BotTint> = {
  cat: 'warm',
  rabbit: 'violet',
  panda: 'violet',
  frog: 'teal',
  penguin: 'teal',
  dog: 'gold'
}
export const DEFAULT_BOT_PICTURE: BotAvatarPreset = 'cat~warm'
export function isBotAvatarPreset(v: unknown): v is BotAvatarPreset {
  if (typeof v !== 'string' || v.length > 18) return false
  const [k, t, ...extra] = v.split('~')
  return !extra.length && BOT_ANIMALS.includes(k as BotAnimal) && BOT_TINTS.includes(t as BotTint)
}
export function botPictureParts(ref: BotAvatarPreset): [BotAnimal, BotTint] {
  return ref.split('~') as [BotAnimal, BotTint]
}
