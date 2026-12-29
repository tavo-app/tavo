import type { ReviewDraftOpenIntent } from '../../../../../shared/roomReviewDraft.ts'
/** Existing empty string means deliberately cleared; only absent/untouched may take a seed. */
export const applyRejectSeed = (existing: string | undefined, seed: string, dirty: boolean): string => existing !== undefined || dirty ? existing ?? '' : seed
export function createReviewDraftIntent() {
  let current: { intent: ReviewDraftOpenIntent; at: number } | null = null, revision = 0
  const listeners = new Set<() => void>()
  return {
    request(intent: ReviewDraftOpenIntent, now: number) { current = { intent: { ...intent }, at: now }; revision++; for (const cb of listeners) cb() },
    take(spaceId: string, taskId: string, now: number): ReviewDraftOpenIntent | null {
      const c = current
      if (!c) return null
      if (now - c.at > 3000) { current = null; return null }
      if (c.intent.spaceId !== spaceId || c.intent.taskId !== taskId) return null
      current = null; return c.intent
    },
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
    version: () => revision
  }
}
export const reviewDraftIntent = createReviewDraftIntent()
/** Only the host installs navigation. Captured click authority is checked across delayed panel confirmation. */
export function openReviewDraftIntent(intent: ReviewDraftOpenIntent, deps: {
  current(): boolean; exists(spaceId: string): boolean
  switchSpace(spaceId: string, callback: () => void): void
  setSpace(spaceId: string): void; openDetail(spaceId: string, taskId: string): boolean
  intents: ReturnType<typeof createReviewDraftIntent>; now(): number
}): void {
  if (!deps.current() || !deps.exists(intent.spaceId)) return
  deps.switchSpace(intent.spaceId, () => {
    if (!deps.current() || !deps.exists(intent.spaceId)) return
    deps.setSpace(intent.spaceId)
    if (!deps.current()) return
    // Intent before opening: an already-mounted detail subscribes, and a new detail reads it on mount.
    deps.intents.request(intent, deps.now())
    if (!deps.current() || !deps.openDetail(intent.spaceId, intent.taskId)) deps.intents.take(intent.spaceId, intent.taskId, deps.now())
  })
}
let host: ((intent: ReviewDraftOpenIntent, current: () => boolean) => void) | undefined
export function bindReviewDraftIntentHost(next: NonNullable<typeof host>): () => void { host = next; return () => { if (host === next) host = undefined } }
export function showReviewDraftIntent(intent: ReviewDraftOpenIntent, current: () => boolean): void { if (current()) host?.(intent, current) }
