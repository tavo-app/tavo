import type { BotErrorCode, BotReply } from '../../../../shared/projectBot'
export function valueOf<T>(r: BotReply<T>): T {
  if (!r.ok) throw Error(r.code)
  return r.value
}
export function errorKey(e: unknown) {
  const code = (e instanceof Error ? e.message : '') as BotErrorCode
  if (code === 'project-not-found' || code === 'not-found') return 'teamUi.bot.errGone' as const
  if (code === 'invalid-avatar') return 'teamUi.bot.errAvatar' as const
  if (code === 'engine-unknown') return 'teamUi.bot.errEngine' as const
  if (code === 'invalid-input') return 'teamUi.bot.errInput' as const
  return 'teamUi.bot.errStore' as const
}
