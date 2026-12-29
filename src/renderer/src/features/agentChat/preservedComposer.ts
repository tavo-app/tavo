import type { ComposerInputElement } from './ComposerInput.tsx'
import type { Dispatch, SetStateAction } from 'react'
import type { DictChip } from './chips.ts'
import type { Attachments } from './useAttachments.ts'
import type { ImageRefs } from './useImageRefs.ts'
import type { PickedReferences } from './SlashPicker.tsx'
export interface PreservedComposer {
  /** Captured only on a later manual Send; checks immutable pane/SID and input revisions. */
  captureSend(): () => boolean
  text: string; setText: Dispatch<SetStateAction<string>>
  chips: DictChip[]; setChips: Dispatch<SetStateAction<DictChip[]>>
  editorRef: { current: ComposerInputElement | null }
  attachments: Attachments; imageRefs: ImageRefs
  /** 选过的文件 / 技能 / 插件引用：和文字是同一份草稿，芯片跟着走 */
  picked: PickedReferences
}
/** Identity-preserving choice, never snapshot/copy/merge/expand/clear existing drafts. */
export function composerSource<T>(original: T | undefined, local: T): T { return original ?? local }

import { createRetainedState } from '../../runtime/retainedState.ts'
type Lifetime = { memory: ReturnType<typeof createRetainedState>; sessionId?: string; current(): boolean }
const lifetimes = new Map<string, Lifetime>()
/** Exact pane incarnation, not dialog or intent identity. Owner is checked against the live store. */
export function preservedComposerLifetime(key: string, current: (sessionId?: string) => boolean): Lifetime {
  const prior = lifetimes.get(key)
  if (prior?.current()) return prior
  prior?.memory.dispose()
  const next: Lifetime = { memory: createRetainedState(), current: () => current(next.sessionId) }
  lifetimes.set(key, next)
  return next
}
export function sweepPreservedComposers(all = false): void {
  for (const [key, lifetime] of lifetimes) if (all || !lifetime.current()) { lifetime.memory.dispose(); lifetimes.delete(key) }
}

/** Rebase preserves list order; migrate only this later manual send's image labels to staged IDs/paths. */
export function rebasedComposerRefs(before: readonly { id: string }[], after: readonly { id: string }[], map: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const next: Record<string, number> = {}
  for (let i = 0; i < before.length; i++) if (after[i] && map[before[i].id] !== undefined) next[after[i].id] = map[before[i].id]
  return next
}
