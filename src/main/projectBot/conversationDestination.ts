import type { BotConversation, BotConversationParams } from '../../shared/botConversation.ts'

/** A conversation remembers which login it was sent to. When this turn would go to another one, may the
 * same conversation go along? The earlier messages travel with it, so only two cases are allowed:
 * it is the same login after all, or the user picked a model of ANOTHER provider for this turn (what
 * an ordinary chat does). A default changed elsewhere, or the same provider under a different
 * account or key, never carries an old conversation over silently. */
export interface DestinationMove {
  /** Provider whose active login wrote the saved destination; null when that login is gone or was changed. */
  owner: string | null
  /** Provider the last turn went to, if it is known. */
  prior?: string
  next: string
  /** This turn names its model; it does not merely follow the default. */
  picked: boolean
}
export function mayContinue({ owner, prior, next, picked }: DestinationMove): boolean {
  if (owner === next) return true
  return picked && (owner ?? prior ?? next) !== next
}

/** What the two send paths (an ordinary Bot message, a named worker) know when the destinations differ. */
export interface ConversationMove {
  /** Saved destination, where this conversation was sent so far. */
  from: string
  doc: BotConversation
  params: BotConversationParams
  /** Model the native session reported for the last turn, when that turn was a native one. */
  ranOn?: string | null
}
