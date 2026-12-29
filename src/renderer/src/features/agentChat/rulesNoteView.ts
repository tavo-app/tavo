import type { T } from '../../../../shared/i18n/index.ts'
import type { RulesFile, RulesNoteItem, RulesSyncNote } from '../../../../shared/rulesSync.ts'

export const rulesNoteLook = (n: Pick<RulesSyncNote, 'state'>): 'line' | 'card' => (n.state === 'open' ? 'card' : 'line')

/** 这一份在界面上叫什么 */
export function rulesFileName(note: Pick<RulesSyncNote, 'level' | 'folder'>, file: RulesFile, t: T): string {
  if (note.level === 'global') return t(file === 'CLAUDE.md' ? 'chat.rules.globalClaude' : 'chat.rules.globalCodex')
  return note.folder ? `${note.folder}/${file}` : file
}

/** 那句话，按「N 条规范」拆成三段：前、它自己、后。没有这几个字的句子整句在第一段 */
export function rulesNoteText(n: RulesSyncNote, t: T): [before: string, what: string, after: string] {
  const from = rulesFileName(n, n.from, t), to = rulesFileName(n, n.to, t)
  const around = (sentence: string, tail = ''): [string, string, string] => {
    const [before, after = ''] = sentence.split('{what}') // t() 不认识的占位原样留着
    return [before, n.count === 1 ? t('chat.rules.ruleOne') : t('chat.rules.rules', { n: n.count }), after + tail]
  }
  if (n.state === 'undone') return [t('chat.rules.undone', { to }), '', '']
  if (n.kind === 'own') return [t('chat.rules.own', { to }), '', '']
  if (n.kind === 'conflict') return [n.state === 'open' ? t('chat.rules.conflict') : n.state === 'done' ? t('chat.rules.same', { from, to }) : t('chat.rules.kept'), '', '']
  if (n.kind === 'ask' && n.state === 'kept') return [t('chat.rules.askNo'), '', '']
  if (n.kind === 'ask' && n.state === 'open') return around(t('chat.rules.ask', { to }))
  return around(t('chat.rules.applied', { to }), n.own ? t('chat.rules.plusOwn', { n: n.own }) : '')
}

/** 卡片第二行：为什么要你定 */
export function rulesNoteWhy(n: RulesSyncNote, t: T): string {
  if (n.kind === 'conflict') return t('chat.rules.conflictWhy')
  return t('chat.rules.askWhy', { to: rulesFileName(n, n.to, t), agent: n.to === 'CLAUDE.md' ? 'Claude' : 'Codex' })
}

/** 挨着的、同一节里同一种改动归一组，小节名只写一次 */
export function groupRulesItems(items: readonly RulesNoteItem[]): { type: RulesNoteItem['type']; section?: string; texts: string[] }[] {
  const out: { type: RulesNoteItem['type']; section?: string; texts: string[] }[] = []
  for (const x of items) {
    const last = out[out.length - 1]
    if (last && last.type === x.type && last.section === x.section) last.texts.push(x.text)
    else out.push({ type: x.type, section: x.section, texts: [x.text] })
  }
  return out
}

/** 一条规范去掉开头的列表记号（前面另画了加减号，不叠两个） */
export const entryBody = (text: string): string => text.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+/, '')

type Parts = [same: string, differs: string, same: string]
/** 两句话只差中间几个词时，把差的那段拆出来；整句都不一样就不拆。按词比，不会把一个数字切开 */
export function markDiff(a: string, b: string): [Parts, Parts] {
  const words = (s: string): string[] => Array.from(new Intl.Segmenter('zh', { granularity: 'word' }).segment(s), (x) => x.segment)
  const x = words(a), y = words(b), most = Math.min(x.length, y.length)
  let head = 0, tail = 0
  while (head < most && x[head] === y[head]) head++
  while (tail < most - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++
  if (a === b || head + tail === 0) return [[a, '', ''], [b, '', '']]
  const cut = (w: string[]): Parts => [w.slice(0, head).join(''), w.slice(head, w.length - tail).join(''), w.slice(w.length - tail).join('')]
  return [cut(x), cut(y)]
}
