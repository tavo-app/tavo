import { stripHostMarkers } from '../../../../shared/assistantMention.ts'
import { optionsOf } from './options.ts'

interface AssistTurn { role: string; text: string; compact?: unknown; team?: unknown; unsentText?: string }
/** Only the caller's loaded conversation. No global storage or model requests. */
export function composerHistory(turns: readonly AssistTurn[]): string[] { return composerHistoryEntries(turns).map((e) => e.text) }
/** 同上，连那一轮一起给：召回时要把它带的图片 / 引用也放回来（不放的话正文里的 @图片1 没有图） */
export function composerHistoryEntries<T extends AssistTurn>(turns: readonly T[]): { text: string; turn: T }[] {
  const items: { text: string; turn: T }[] = [], seen = new Set<string>()
  for (let i = turns.length - 1; i >= 0 && items.length < 50; i--) {
    const t = turns[i]
    if (t.role !== 'user' || t.compact || t.unsentText || !t.text.trim() || seen.has(t.text)) continue
    // ↑ 召回放回输入框的是用户自己的话：宿主拼的「引用展开段」不带回去（带回去再发一次就是两份）
    const shown = stripHostMarkers(t.text)
    if (!shown.trim()) continue
    seen.add(t.text); items.push({ text: shown, turn: t })
  }
  return items
}
/** 翻历史用的是按下第一个 ↑ 那一刻的快照，实时列表可能已经多出新消息（队列放行 / 手机发来）：
 *  下标只在快照里有意义。prev 是上一次拿到的「快照 → 那些轮次」，同一份快照就沿用 */
export interface RecallSnapshot<T> { items: readonly string[]; entries: readonly { text: string; turn: T }[] }
export function recallSnapshot<T>(prev: RecallSnapshot<T> | null, items: readonly string[], entries: readonly { text: string; turn: T }[]): RecallSnapshot<T> {
  return prev?.items === items ? prev : { items, entries: entries.length === items.length && entries.every((e, i) => e.text === items[i]) ? entries : [] }
}
export function composerSuggestion(turns: readonly AssistTurn[], unavailable = false): string {
  if (unavailable) return ''
  // Never resurrect options from a question that the user already answered.
  for (let i = turns.length - 1, scanned = 0; i >= 0 && scanned < 8; i--, scanned++) {
    const t = turns[i]
    if (t.role !== 'assistant' || t.compact || t.team || t.unsentText) break
    if (t.text.length > 24000) continue
    const options = optionsOf(t.text)?.options
    if (options?.length) return (options.find(o => /[（(](?:推荐|recommended)[）)]/i.test(o.label)) ?? options[0]).label // i18n-allow: 识别 AI 输出里的「推荐」
  }
  return ''
}
export interface HistoryCursor { items: readonly string[]; index: number; draft: string }
export function historyStep(cursor: HistoryCursor | null, key: string, text: string, history: readonly string[]): { text: string; state: HistoryCursor | null } | null {
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null
  if (cursor && text !== cursor.items[cursor.index]) return null
  if (!cursor) {
    if (key !== 'ArrowUp' || text !== '' || !history.length) return null
    return {text:history[0],state:{items:[...history],index:0,draft:text}}
  }
  const index = key === 'ArrowUp' ? Math.min(cursor.index + 1, cursor.items.length - 1) : cursor.index - 1
  return index < 0 ? {text:cursor.draft,state:null} : {text:cursor.items[index],state:{...cursor,index}}
}
export function acceptsAssistKey(e: {key:string; text:string; from:number; to:number; keyCode?:number; isComposing?:boolean; ctrlKey?:boolean; altKey?:boolean; metaKey?:boolean; shiftKey?:boolean; menuOpen?:boolean; disabled?:boolean}): boolean {
  return ['Tab','ArrowUp','ArrowDown'].includes(e.key) && !e.isComposing && e.keyCode !== 229 && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && !e.menuOpen && !e.disabled && e.from === e.to && e.to === e.text.length
}
