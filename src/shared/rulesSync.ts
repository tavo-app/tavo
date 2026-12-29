// 规范文件同级互通给界面看的那一份（main/rulesSync 产出，事件 `rules.sync`，按 id 更新，挂在当轮、随历史落盘）。
// 只带显示要用的短文字；真要改文件的数据都在主进程的流水里，界面只回 id + 动作。

export type RulesFile = 'CLAUDE.md' | 'AGENTS.md'
export type RulesLevel = 'project' | 'global'
/** applied = 已带过去；own = 只跟一家有关、没带；conflict = 两边改了同一条；ask = 另一份还没有内容，要不要带过去 */
export type RulesNoteKind = 'applied' | 'own' | 'conflict' | 'ask'
/** open = 等你（conflict / ask）；done = 成了；undone = 撤销了；kept = 各留各的 / 不用 */
export type RulesNoteState = 'open' | 'done' | 'undone' | 'kept'
export type RulesAction = 'undo' | 'from' | 'to' | 'keep' | 'yes' | 'no'

/** 带过去的一条，点开才看；`section` = 它所在的小节标题（不带井号） */
export interface RulesNoteItem {
  type: 'add' | 'modify' | 'delete'
  /** 规范原文（Markdown）；删除 = 原来那条 */
  text: string
  section?: string
}

export interface RulesSyncNote {
  id: string
  level: RulesLevel
  kind: RulesNoteKind
  state: RulesNoteState
  /** 改动在哪一份 */
  from: RulesFile
  /** 带到哪一份 */
  to: RulesFile
  /** 几条 */
  count: number
  /** 子文件夹（相对项目）；项目根与总纲领没有 */
  folder?: string
  /** 是哪几条（applied / ask）；最多 RULES_ITEMS_MAX 条，其余只计在 count 里。旧提示没有这一项 */
  items?: RulesNoteItem[]
  /** 没带过去的条数（只跟一家有关） */
  own?: number
  /** conflict：两份各自的写法 */
  fromText?: string
  toText?: string
}

export type RulesActResult = { ok: true; note: RulesSyncNote } | { ok: false; reason: 'gone' | 'changed' | 'failed' }

export const RULES_TEXT_MAX = 300
export const RULES_NOTES_PER_TURN = 6
export const RULES_ITEMS_MAX = 20
export const RULES_ITEM_MAX = 600
const SECTION_MAX = 120
const FILES: readonly RulesFile[] = ['CLAUDE.md', 'AGENTS.md']
const LEVELS: readonly RulesLevel[] = ['project', 'global']
const KINDS: readonly RulesNoteKind[] = ['applied', 'own', 'conflict', 'ask']
const STATES: readonly RulesNoteState[] = ['open', 'done', 'undone', 'kept']
const ITEM_TYPES: readonly RulesNoteItem['type'][] = ['add', 'modify', 'delete']
const ACTIONS: readonly RulesAction[] = ['undo', 'from', 'to', 'keep', 'yes', 'no']
export const isRulesAction = (v: unknown): v is RulesAction => ACTIONS.includes(v as RulesAction)

/** 历史文件 / 事件里读回来的一条；形状不对回 null */
export function sanitizeRulesNote(raw: unknown): RulesSyncNote | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !/^[\w-]{1,64}$/.test(r.id)) return null
  if (!LEVELS.includes(r.level as RulesLevel) || !KINDS.includes(r.kind as RulesNoteKind) || !STATES.includes(r.state as RulesNoteState)) return null
  if (!FILES.includes(r.from as RulesFile) || !FILES.includes(r.to as RulesFile)) return null
  const n = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? Math.min(v, 9999) : 0)
  const s = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
  const folder = s(r.folder, 200), fromText = s(r.fromText, RULES_TEXT_MAX), toText = s(r.toText, RULES_TEXT_MAX), own = n(r.own)
  const items = (Array.isArray(r.items) ? r.items as unknown[] : []).slice(0, RULES_ITEMS_MAX).flatMap((x): RulesNoteItem[] => {
    const i = (x ?? {}) as Record<string, unknown>, text = s(i.text, RULES_ITEM_MAX), section = s(i.section, SECTION_MAX)
    return text && ITEM_TYPES.includes(i.type as RulesNoteItem['type']) ? [{ type: i.type as RulesNoteItem['type'], text, ...(section ? { section } : {}) }] : []
  })
  return {
    id: r.id, level: r.level as RulesLevel, kind: r.kind as RulesNoteKind, state: r.state as RulesNoteState,
    from: r.from as RulesFile, to: r.to as RulesFile, count: n(r.count),
    ...(folder ? { folder } : {}), ...(items.length ? { items } : {}), ...(own ? { own } : {}), ...(fromText ? { fromText } : {}), ...(toText ? { toText } : {})
  }
}
