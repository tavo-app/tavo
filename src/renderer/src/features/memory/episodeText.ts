import type { T } from '../../../../shared/i18n/index.ts'
import type { EpisodeFacts } from '../../../../shared/memoryUsed.ts'

export function episodeText(t: T, ep: EpisodeFacts | undefined, fallback: string): string {
  if (!ep) return fallback
  const text = ep.excerpt ?? ''
  const role = ep.role ?? t('assistant.mem.epText.member')
  switch (ep.event) {
    case 'user': return text || fallback
    case 'assign': return text ? t('assistant.mem.epText.assign', { role, text }) : fallback
    case 'deliver': return text ? (ep.branch ? t('assistant.mem.epText.deliverBranch', { role, text, branch: ep.branch }) : t('assistant.mem.epText.deliver', { role, text })) : fallback
    case 'accept': return text ? t('assistant.mem.epText.acceptNote', { role, text }) : t('assistant.mem.epText.accept', { role })
    case 'reject': return text ? t('assistant.mem.epText.reject', { role, text }) : fallback
    case 'doc': return text ? t('assistant.mem.epText.doc', { text }) : fallback
    case 'brief': return text ? t('assistant.mem.epText.brief', { text }) : fallback
    default: return fallback
  }
}
