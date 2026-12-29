// 记忆页「经历」一页的行模型（纯函数，单测在 episodeRows.test.ts）：按天分组、每行的图标 / 名字 / 正文，以及打开先落在哪一页、常驻索引用量。
// 「派工给…」「交付…」这层意思由图标说（悬停有字），所以这里的正文只留原话；「用到 N 条记忆」那处没有图标，仍用 episodeText 的整句。
import type { MemoryEpisodeView } from '../../../../shared/assistantMemory.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'

export type EpisodeLook = 'say' | 'assign' | 'deliver' | 'accept' | 'reject' | 'doc' | 'brief' | 'note'
export interface EpisodeRow { look: EpisodeLook; tone?: 'ok' | 'bad'; name: string; text: string; branch?: string }

/** 图标的悬停字；note（老数据）用它的类别名 */
export const lookLabel = (t: T, look: EpisodeLook, kind: string): string => t((look === 'note' ? `assistant.mem.ep.${kind}` : `assistant.mem.look.${look}`) as I18nKey)

export function episodeRow(t: T, ep: MemoryEpisodeView): EpisodeRow {
  const f = ep.ep
  const text = f?.excerpt || ep.text
  const role = f?.role ?? t('assistant.mem.epText.member')
  switch (f?.event) {
    case 'assign': return { look: 'assign', name: role, text }
    case 'deliver': return { look: 'deliver', name: role, text, ...(f.branch ? { branch: f.branch } : {}) }
    case 'accept': return { look: 'accept', tone: 'ok', name: role, text: f.excerpt || t('assistant.mem.look.accept') }
    case 'reject': return { look: 'reject', tone: 'bad', name: role, text }
    case 'doc': return { look: 'doc', name: t('assistant.mem.look.doc'), text }
    case 'brief': return { look: 'brief', name: t('assistant.mem.look.brief'), text }
  }
  if (f?.event === 'user' || ep.kind === 'user_said') return { look: 'say', name: t('assistant.mem.you'), text }
  return { look: 'note', name: t(`assistant.mem.ep.${ep.kind}` as I18nKey), text }
}

export interface EpisodeDay { key: string; day: 'today' | 'yesterday' | 'date' | 'unknown'; at: number; items: MemoryEpisodeView[] }

/** 按本地日子分组，组的先后 = 每天第一次出现的先后；时间读不出来的单独一组放最后 */
export function episodeDays(episodes: readonly MemoryEpisodeView[], now: number): EpisodeDay[] {
  const keyOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }
  const n = new Date(now)
  const today = keyOf(now), yesterday = keyOf(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).getTime())
  const days = new Map<string, EpisodeDay>()
  const lost: MemoryEpisodeView[] = []
  for (const ep of episodes) {
    const at = Date.parse(ep.at)
    if (!Number.isFinite(at)) { lost.push(ep); continue }
    const key = keyOf(at), had = days.get(key)
    if (had) had.items.push(ep)
    else days.set(key, { key, day: key === today ? 'today' : key === yesterday ? 'yesterday' : 'date', at, items: [ep] })
  }
  return [...days.values(), ...(lost.length ? [{ key: 'unknown', day: 'unknown' as const, at: 0, items: lost }] : [])]
}

export type MemoryTab = 'ep' | 'mem'
/** 打开先落在哪一页：有要你确认的先去处理；没有经历但有条目时不给一页空的 */
export const startTab = (n: { attention: number; episodes: number; entries: number }): MemoryTab =>
  n.attention > 0 || (n.episodes === 0 && n.entries > 0) ? 'mem' : 'ep'

/** 常驻索引用量：字节和行数两个上限，哪个更满算哪个（任何一个到顶都会开始挤出） */
export function indexUse(used: { bytes: number; lines: number }, max: { bytes: number; lines: number }): { pct: number; tight: boolean } {
  const share = Math.max(used.bytes / max.bytes, used.lines / max.lines)
  return { pct: Math.min(100, Math.round(share * 100)), tight: share > 0.8 }
}
