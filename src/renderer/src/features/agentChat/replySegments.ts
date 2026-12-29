import { isReplyTurn } from '../../../../shared/replyTurns.ts'
import { isPunctOnly } from './punctOnly.ts'

export interface SegmentTurn { role: string; text?: string; compact?: unknown; team?: unknown; failure?: unknown }

/** 这一轮要不要另起一段：有正文才算；空正文与只有标点的并进前一段 */
function opensSegment(turn: SegmentTurn): boolean {
  const text = turn.text ?? ''
  return text.length > 0 && !isPunctOnly(text)
}

/** 每一段的首尾下标（闭区间，按出现顺序）。段里的每一轮都是普通的助手回答。 */
export function replySegments(turns: readonly SegmentTurn[]): { start: number; end: number }[] {
  const segments: { start: number; end: number }[] = []
  for (let start = 0; start < turns.length; ) {
    if (!isReplyTurn(turns[start])) { start++; continue }
    let end = start
    while (end + 1 < turns.length && isReplyTurn(turns[end + 1]) && !opensSegment(turns[end + 1])) end++
    segments.push({ start, end })
    start = end + 1
  }
  return segments
}
