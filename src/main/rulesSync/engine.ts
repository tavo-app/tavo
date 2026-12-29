// 一对规范文件（同一级的 CLAUDE.md ↔ AGENTS.md）的一次互通、撤销、选用哪边、新建另一份。不引 electron；写边界由调用方给（`canWrite`）。
//
// 状态在 `<dir>/`（userData/rules-sync）：`pairs/<散列>.json` 是「双方认可的底」，`journal.json` 是最近几次的流水（撤销与等回答要用）。
// 底只随我们搬过的改动推进，外面改的留在差里 —— 这样才认得出「两边改了同一条」。读不懂这些文件就当没有，不影响规范文件本身。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { RULES_ITEM_MAX, RULES_ITEMS_MAX, RULES_TEXT_MAX, type RulesAction, type RulesActResult, type RulesFile, type RulesLevel, type RulesSyncNote } from '../../shared/rulesSync.ts'
import { readJsonFile, writeFileAtomic } from '../atomicFile.ts'
import { applyChanges, changeFamilyOnly, diffEntries, hasEntry, importsSibling, invert, keyOf, MAX_BYTES, onlyAutoContent, siblingText, type Change } from './entries.ts'

export type Side = 'claude' | 'agents'
export interface RulesPair {
  level: RulesLevel
  claude: string
  agents: string
  /** 子文件夹（相对项目），显示用 */
  folder?: string
}
/** 一轮开始时两份各自的内容；null = 那时没有这份 */
export type Snapshot = Record<Side, string | null>

export const FILE_OF: Record<Side, RulesFile> = { claude: 'CLAUDE.md', agents: 'AGENTS.md' }
const otherOf = (s: Side): Side => (s === 'claude' ? 'agents' : 'claude')
const JOURNAL_MAX = 60
/** 新建出来的文件里，用户自己的条目不超过几条才算「记了几条」；多了当成一份现成的规范，只作起点 */
const FEW = 3

interface PairState { agreed: Record<Side, string>; declined?: true }
interface Entry {
  note: RulesSyncNote
  pair: RulesPair
  /** 改动所在的一边 */
  side: Side
  /** 搬到另一份的改动（撤销用） */
  changes?: Change[]
  /** 另一份写之前 / 之后；before = null：那份是我们建的 */
  before?: string | null
  after?: string
  /** conflict：原来共同的那条、两边现在的写法 */
  conflict?: { was: string; from: string; to: string }
}

export interface EngineDeps {
  dir: string
  /** 这个位置现在许不许写（项目那份 = fsGuard；总纲领 = 就是那两个固定位置） */
  canWrite(pair: RulesPair, file: string): boolean
  /** 这一边的 CLI 在这台机器上用没用过；没用过就不问要不要替它建一份 */
  usesCli(side: Side): boolean
}

type SideFile = { state: 'absent' } | { state: 'ok'; text: string; mode: number } | { state: 'refused' }

/** 读一份。项目里的那份，软链真正指到的地方必须就在同一个文件夹（克隆来的仓库能把它链到别处，读了会搬进另一份、写了会写到外面） */
export function readSide(file: string, level: RulesLevel): SideFile {
  try {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return { state: 'absent' }
    const real = fs.realpathSync.native(file)
    if (!/\.md$/i.test(real)) return { state: 'refused' }
    if (level === 'project' && path.dirname(real) !== fs.realpathSync.native(path.dirname(file))) return { state: 'refused' }
    const st = fs.statSync(real)
    if (!st.isFile() || st.size > MAX_BYTES) return { state: 'refused' }
    return { state: 'ok', text: fs.readFileSync(real, 'utf8'), mode: st.mode & 0o777 }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return { state: code === 'ENOENT' || code === 'ENOTDIR' ? 'absent' : 'refused' }
  }
}

const samePlace = (a: string, b: string): boolean => {
  try { return fs.realpathSync.native(a) === fs.realpathSync.native(b) } catch { return false }
}
const clip = (s: string, max = RULES_TEXT_MAX): string => (s.length > max ? s.slice(0, max - 1) + '…' : s)
/** 提示里报几条、点开看哪几条。新写的标题下面有别的条目时不单算一条（它写在那些条目的 section 上） */
function listed(changes: readonly Change[]): Pick<RulesSyncNote, 'count' | 'items'> {
  const shown = new Set(changes.filter((c) => c.type !== 'delete').flatMap((c) => c.headings))
  const all = changes.filter((c) => c.kind !== 'heading' || c.type !== 'add' || !shown.has(c.to!))
  // 标题当小字显示，不排版：去掉井号、链接的地址、反引号与粗体记号
  const bare = (heading: string): string => heading.replace(/^#{1,6}\s+/, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/`|\*\*/g, '')
  return { count: all.length, items: all.slice(0, RULES_ITEMS_MAX).map((c) => {
    const text = c.to ?? c.from ?? ''
    return { type: c.type, text: clip(c.kind === 'heading' ? bare(text) : text, RULES_ITEM_MAX), ...(c.headings[0] ? { section: bare(c.headings[0]) } : {}) }
  }) }
}
const ownEntries = (text: string): Change[] => diffEntries('', text).filter((c) => c.kind !== 'heading')

export interface RulesEngine {
  settle(pair: RulesPair, start: Snapshot, mentioned: ReadonlySet<Side>): RulesSyncNote[]
  act(id: string, action: RulesAction): RulesActResult
}

export function createRulesEngine(deps: EngineDeps): RulesEngine {
  const pairFile = (p: RulesPair): string => path.join(deps.dir, 'pairs', `${crypto.createHash('sha256').update(`${p.claude}\n${p.agents}`).digest('hex').slice(0, 32)}.json`)
  const journalFile = path.join(deps.dir, 'journal.json')
  const save = (file: string, value: unknown): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileAtomic(file, JSON.stringify(value)) }
  const isState = (v: unknown): v is PairState => { const a = (v as PairState | null)?.agreed; return typeof a?.claude === 'string' && typeof a?.agents === 'string' }
  const loadPair = (p: RulesPair): PairState | null => { const r = readJsonFile(pairFile(p), isState, { tries: 1 }); return r.state === 'ok' ? r.value : null }
  const loadJournal = (): Entry[] => { const r = readJsonFile(journalFile, Array.isArray, { tries: 1 }); return r.state === 'ok' ? (r.value as Entry[]).filter((e) => typeof e?.note?.id === 'string' && !!e.pair) : [] }
  const saveJournal = (list: Entry[]): void => save(journalFile, list.slice(-JOURNAL_MAX))
  const record = (e: Entry): RulesSyncNote => { saveJournal([...loadJournal(), e]); return e.note }
  const update = (e: Entry): RulesSyncNote => { saveJournal(loadJournal().map((x) => (x.note.id === e.note.id ? e : x))); return e.note }

  const write = (pair: RulesPair, side: Side, text: string, mode?: number): boolean => {
    const file = pair[side]
    if (!deps.canWrite(pair, file)) return false
    try { writeFileAtomic(file, text, { mode: mode ?? 0o644 }); return true } catch (e) { console.error('[rulesSync] 写不进', FILE_OF[side], (e as Error).message); return false }
  }
  const makeNote = (pair: RulesPair, side: Side, rest: Pick<RulesSyncNote, 'kind' | 'state' | 'count'> & Partial<RulesSyncNote>): RulesSyncNote => ({
    id: crypto.randomUUID(), level: pair.level, from: FILE_OF[side], to: FILE_OF[otherOf(side)], ...(pair.folder ? { folder: pair.folder } : {}), ...rest
  })

  function oneSide(pair: RulesPair, st: PairState, side: Side, before: string, both: boolean): RulesSyncNote[] {
    const o = otherOf(side)
    const cur = readSide(pair[side], pair.level), target = readSide(pair[o], pair.level)
    if (cur.state !== 'ok' || target.state === 'refused') return []
    const all = diffEntries(before, cur.text)
    const share = all.filter((c) => !changeFamilyOnly(c)), own = all.length - share.length
    const targetText = target.state === 'ok' ? target.text : ''
    const empty = onlyAutoContent(targetText)
    const accept = (list: readonly Change[]): void => { st.agreed[side] = applyChanges(st.agreed[side], list).text }

    if (!share.length) { accept(all); return own && !empty ? [record({ pair, side, note: makeNote(pair, side, { kind: 'own', state: 'done', count: own }) })] : [] }
    if (empty) {
      accept(all)
      // 另一份还没有用户写的内容：只写一条进去，会让只认那一份的 agent 从此看不到这边的全部规范。要带就整份带，先问
      const whole = ownEntries(siblingText(cur.text, targetText))
      if (st.declined || !deps.usesCli(o) || !whole.length) return []
      if (loadJournal().some((e) => e.note.kind === 'ask' && e.note.state === 'open' && e.side === side && e.pair[side] === pair[side])) return []
      return [record({ pair, side, note: makeNote(pair, side, { kind: 'ask', state: 'open', ...listed(whole) }) })]
    }
    const r = applyChanges(targetText, share)
    const notes: RulesSyncNote[] = []
    const held = new Set<Change>()
    if (r.missed.length && !both) {
      const drift = diffEntries(st.agreed[o], targetText).filter((c) => c.type === 'modify')
      for (const c of r.missed) {
        const u = drift.find((d) => keyOf(d.from!) === keyOf(c.from!))
        if (!u) continue
        held.add(c)
        notes.push(record({ pair, side, conflict: { was: c.from!, from: c.to!, to: u.to! }, note: makeNote(pair, side, { kind: 'conflict', state: 'open', count: 1, fromText: clip(c.to!), toText: clip(u.to!) }) }))
      }
    }
    if (r.done.length) {
      if (!write(pair, o, r.text, target.state === 'ok' ? target.mode : undefined)) return notes
      st.agreed[o] = applyChanges(st.agreed[o], r.done).text
      notes.unshift(record({ pair, side, changes: r.done, before: targetText, after: r.text, note: makeNote(pair, side, { kind: 'applied', state: 'done', ...listed(r.done), ...(own ? { own } : {}) }) }))
    }
    accept(all.filter((c) => !held.has(c)))
    return notes
  }

  return {
    settle(pair, start, mentioned) {
      if (samePlace(pair.claude, pair.agents)) return []
      const now = { claude: readSide(pair.claude, pair.level), agents: readSide(pair.agents, pair.level) }
      if (now.claude.state === 'refused' || now.agents.state === 'refused') return []
      const text = (s: Side): string => { const f = now[s]; return f.state === 'ok' ? f.text : '' }
      const changed = (['claude', 'agents'] as const).filter((s) => mentioned.has(s) && now[s].state === 'ok' && text(s) !== (start[s] ?? ''))
      if (!changed.length || importsSibling(text('claude'))) return []
      const loaded = loadPair(pair)
      const st: PairState = loaded ?? { agreed: { claude: start.claude ?? '', agents: start.agents ?? '' } }
      const notes: RulesSyncNote[] = []
      for (const side of changed) {
        const before = start[side] ?? ''
        const o = otherOf(side)
        if (onlyAutoContent(before)) {
          const count = ownEntries(text(side)).length
          if (!count) continue
          // 这一轮才有的规范文件：一整份的当起点，不往另一份里倒；只记了几条的照常带过去，再问要不要把那边已有的补进来
          if (!onlyAutoContent(text(o)) && count > FEW) { st.agreed = { claude: text('claude'), agents: text('agents') }; continue }
          const had = !onlyAutoContent(text(o))
          notes.push(...oneSide(pair, st, side, before, changed.length > 1))
          if (had && changed.length === 1 && !st.declined) {
            const back = ownEntries(siblingText(text(o))).filter((c) => !hasEntry(text(side), c.to!))
            if (back.length) notes.push(record({ pair, side: o, note: makeNote(pair, o, { kind: 'ask', state: 'open', ...listed(back) }) }))
          }
          continue
        }
        notes.push(...oneSide(pair, st, side, before, changed.length > 1))
      }
      try { save(pairFile(pair), st) } catch (e) { console.error('[rulesSync] 底没存上', (e as Error).message) }
      return notes
    },

    act(id, action) {
      const e = loadJournal().find((x) => x.note.id === id)
      if (!e) return { ok: false, reason: 'gone' }
      const { pair, side, note } = e
      const o = otherOf(side)
      const st = loadPair(pair) ?? { agreed: { claude: '', agents: '' } }
      const finish = (next: Partial<RulesSyncNote>, more: Partial<Entry> = {}): RulesActResult => {
        try { save(pairFile(pair), st) } catch { /* 只影响以后认不认得出两边都改过 */ }
        try { return { ok: true, note: update({ ...e, ...more, note: { ...note, ...next } }) } } catch { return { ok: true, note: { ...note, ...next } } }
      }
      const src = readSide(pair[side], pair.level), dst = readSide(pair[o], pair.level)

      if (action === 'undo' && note.kind !== 'conflict' && note.state === 'done' && e.after !== undefined) {
        if (dst.state !== 'ok') return { ok: false, reason: 'changed' }
        if (dst.text === e.after) {
          if (e.before === null) {
            if (!deps.canWrite(pair, pair[o])) return { ok: false, reason: 'failed' }
            try { fs.unlinkSync(pair[o]) } catch { return { ok: false, reason: 'failed' } }
          } else if (!write(pair, o, e.before ?? '', dst.mode)) return { ok: false, reason: 'failed' }
        } else {
          // 后来又改过：只反做我们搬过去的那几条，别的留着
          const r = applyChanges(dst.text, invert(e.changes ?? []))
          if (!r.done.length) return { ok: false, reason: 'changed' }
          if (!write(pair, o, r.text, dst.mode)) return { ok: false, reason: 'failed' }
        }
        st.agreed[o] = applyChanges(st.agreed[o], invert(e.changes ?? [])).text
        return finish({ state: 'undone' })
      }

      if (note.state !== 'open') return { ok: false, reason: 'changed' }

      if (note.kind === 'ask') {
        if (action === 'no') { st.declined = true; return finish({ state: 'kept' }) }
        if (action !== 'yes') return { ok: false, reason: 'failed' }
        if (src.state !== 'ok' || dst.state === 'refused') return { ok: false, reason: 'changed' }
        const old = dst.state === 'ok' ? dst.text : null
        let text: string, changes: Change[]
        if (old === null || onlyAutoContent(old)) {
          const body = siblingText(src.text, old ?? '') + '\n'
          text = old?.trim() ? `${body}\n${old.replace(/^\s+/, '')}` : body
          changes = diffEntries('', body)
        } else {
          const r = applyChanges(old, diffEntries('', src.text).filter((c) => !changeFamilyOnly(c) && c.kind !== 'heading'))
          text = r.text
          changes = r.done
        }
        if (!changes.length) return finish({ state: 'kept' })
        if (!write(pair, o, text, dst.state === 'ok' ? dst.mode : undefined)) return { ok: false, reason: 'failed' }
        st.agreed = { ...st.agreed, [side]: src.text, [o]: text }
        return finish({ state: 'done', ...listed(changes) }, { changes, before: old, after: text })
      }

      if (note.kind === 'conflict' && e.conflict) {
        const { was, from, to } = e.conflict
        const settleAgreed = (a: string, b: string): void => {
          const change = (t: string): Change => ({ type: 'modify', kind: 'item', from: was, to: t, before: [], headings: [], gapBefore: 0 })
          st.agreed[side] = applyChanges(st.agreed[side], [change(a)]).text
          st.agreed[o] = applyChanges(st.agreed[o], [change(b)]).text
        }
        if (action === 'keep') { settleAgreed(from, to); return finish({ state: 'kept' }) }
        if (action !== 'from' && action !== 'to') return { ok: false, reason: 'failed' }
        // from = 用改动那一份的写法，改另一份；to = 反过来
        const [f, at, old, next] = action === 'from' ? [dst, o, to, from] as const : [src, side, from, to] as const
        if (f.state !== 'ok') return { ok: false, reason: 'changed' }
        const r = applyChanges(f.text, [{ type: 'modify', kind: 'item', from: old, to: next, before: [], headings: [], gapBefore: 0 }])
        if (!r.done.length && !hasEntry(f.text, next)) return { ok: false, reason: 'changed' }
        if (r.done.length && !write(pair, at, r.text, f.mode)) return { ok: false, reason: 'failed' }
        settleAgreed(next, next)
        return finish({ state: 'done', ...(action === 'from' ? { toText: note.fromText } : { fromText: note.toText }) })
      }
      return { ok: false, reason: 'failed' }
    }
  }
}
