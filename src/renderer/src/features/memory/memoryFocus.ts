// 记忆页的「定位到某一条」（统一记忆第一期 Task 7）：从对话里「用到 N 条记忆」/「记住了 N 条」点进来时带一个 {slug, n}。
// 纯函数 + 一个模块级的「已用过」集合，单测在 memoryFocus.test.ts。
import { isEpisodeSlug } from '../../../../shared/memoryUsed.ts'
import type { MemoryEpisodeView } from '../../../../shared/assistantMemory.ts'

export type MemoryFocus = { slug: string; n: number }

/** 每个定位请求只用一次：记忆页重新挂载（Bot 右挂收起再开、切页签回来）时不再把旧请求套一遍 */
const applied = new WeakSet<MemoryFocus>()
export function claimFocus(f: MemoryFocus | null | undefined): f is MemoryFocus {
  if (!f || applied.has(f)) return false
  applied.add(f)
  return true
}

/** 一个经历 slug 在已载入的「最近经历」里的落点：还没载入 → wait；在列表里 → found；不在（比最近 N 条更早）→ missing */
export function episodeFocusState(slug: string | null, episodes: readonly MemoryEpisodeView[] | null, failed = false): 'none' | 'wait' | 'found' | 'missing' | 'failed' {
  if (!slug || !isEpisodeSlug(slug)) return 'none'
  if (failed) return 'failed'
  if (episodes === null) return 'wait'
  return episodes.some((e) => e.id === slug && e.newest) ? 'found' : 'missing'
}

/** 这一行是不是定位 / 高亮的那一行：同 slug 多行时只认最新那行 */
export const isFocusedEpisode = (ep: MemoryEpisodeView, sel: string | null): boolean => ep.newest && ep.id === sel
