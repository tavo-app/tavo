import { chatSummaryFrom, titleSourceText } from './chatTitle.ts'
import { HISTORY_WINDOW, tailWindow } from './historyArchive.ts'
import { currentSummary, normalizeSummaryNodes } from './summaryNodes.ts'

/** 存档里用得到的字段（比主进程那份 Raw 窄，不依赖它） */
export interface SummarySource {
  turns?: unknown
  summaryNodes?: unknown
}

/** 没有可显示的摘要（空对话、整条只有附件……）返回 null。绝不抛 */
export function archiveSummary(raw: SummarySource | null | undefined): string | null {
  if (!raw || typeof raw !== 'object') return null
  const all: unknown[] = Array.isArray(raw.turns) ? raw.turns : []
  const userTexts: string[] = []
  for (const t of tailWindow(all, HISTORY_WINDOW)) {
    const o = t as { role?: unknown; text?: unknown } | null
    if (o && o.role === 'user') userTexts.push(typeof o.text === 'string' ? o.text : '')
  }
  const nodes = normalizeSummaryNodes(raw.summaryNodes)
  return currentSummary(nodes, chatSummaryFrom(titleSourceText(userTexts)))
}
