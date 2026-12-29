// 冲突处理的记录与撤销（零 electron：读写文件的口子由调用方注入，单测用内存假盘）。
//
// 记录存 <userData>/skillConflicts.json，与 skills.json 分开：那份是 skill 的设置，这份是「处理过什么、怎么还原」。
// 一条记录 = 一次操作；撤销就是把它拿掉，并把当时改过的东西还回去：
//   · pick（只留这个）：另一个改成点名才用 → 撤销时恢复它原来的发现设置
//   · skip（不用管）：不动任何东西 → 撤销就是重新提醒
//   · ai（采用 AI 写的分工）：往 SKILL.md 的描述末尾加了一句 → 没人动过就按原文还原头部；动过就只拿掉那一句；
//     连那句都找不到（用户自己重写过）就不碰，如实告诉用户
import type { ConflictAdd, ConflictFileUndo, ConflictRecord, ConflictSplit } from '../../shared/skillConflictTypes.ts'
import { appendSentence, cleanSentence, fitsLimit, removeSentence } from './conflictAi.ts'
import { applySkillMetaEdit, parseSkillFrontmatter } from './parse.ts'

const MAX_RECORDS = 500
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function sanitizeSplit(raw: unknown): ConflictSplit | null {
  const o = obj(raw)
  if (!str(o.a) || !str(o.b) || o.a === o.b || !str(o.roleA) || !str(o.roleB) || !Array.isArray(o.adds)) return null
  const adds: ConflictAdd[] = []
  for (const x of o.adds) {
    const { path, text } = obj(x)
    if (!str(path) || !str(text) || (path !== o.a && path !== o.b) || adds.some((y) => y.path === path)) return null
    adds.push({ path, text })
  }
  return adds.length ? { a: o.a, b: o.b, roleA: o.roleA.slice(0, 120), roleB: o.roleB.slice(0, 120), adds } : null
}

/** 读盘后的清洗：单条坏掉丢单条，不作废整份 */
export function sanitizeRecords(raw: unknown): ConflictRecord[] {
  const out: ConflictRecord[] = []
  for (const x of Array.isArray(raw) ? raw : []) {
    const o = obj(x)
    if (!str(o.id) || typeof o.at !== 'number') continue
    const head = { id: o.id, at: o.at }
    if (o.t === 'pick' && str(o.win) && str(o.lose)) out.push({ ...head, t: 'pick', win: o.win, lose: o.lose, prev: o.prev === 'on' || o.prev === 'off' ? o.prev : null })
    else if (o.t === 'skip' && str(o.a) && str(o.b)) out.push({ ...head, t: 'skip', a: o.a, b: o.b })
    else if (o.t === 'ai' && Array.isArray(o.splits) && Array.isArray(o.files)) {
      const splits = o.splits.map(sanitizeSplit).filter((s): s is ConflictSplit => !!s)
      const files = o.files.map(obj).filter((f) => str(f.path) && str(f.before) && str(f.after)) as unknown as ConflictFileUndo[]
      if (splits.length) out.push({ ...head, t: 'ai', splits, files: files.map((f) => ({ path: f.path, before: f.before, after: f.after })) })
    }
  }
  return out.slice(-MAX_RECORDS)
}

/** 读写一个 skill 的 SKILL.md。write 返回错误文案或 null（边界校验在 index.ts，走 write.ts 那道守卫） */
export interface SkillFileIo { read: (skillPath: string) => string | null; write: (skillPath: string, content: string) => string | null }

const HEAD = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/
const headOf = (raw: string): string | null => HEAD.exec(raw)?.[0] ?? null

export type WriteAddsResult = { ok: true; files: ConflictFileUndo[] } | { ok: false; error: 'missing' | 'head' | 'sentence' | 'tooLong' | 'write'; path: string; detail?: string }

/** 把一批分工写进描述。**先全部算好再写**；中途写失败把已经写的还回去，不留改了一半的状态 */
export function writeAdds(splits: readonly ConflictSplit[], nameOf: (path: string) => string | null, io: SkillFileIo): WriteAddsResult {
  const next = new Map<string, { raw: string; content: string }>()
  for (const s of splits) {
    for (const add of s.adds) {
      const other = nameOf(add.path === s.a ? s.b : s.a)
      const text = other === null ? null : cleanSentence(add.text, other)
      if (!text) return { ok: false, error: 'sentence', path: add.path }
      const have = next.get(add.path)
      const raw = have?.raw ?? io.read(add.path)
      if (raw === null) return { ok: false, error: 'missing', path: add.path }
      const cur = have?.content ?? raw
      const before = parseSkillFrontmatter(cur).description ?? ''
      const after = appendSentence(before, text)
      if (!fitsLimit(before, after)) return { ok: false, error: 'tooLong', path: add.path }
      const edited = applySkillMetaEdit(cur, { description: after })
      if (!edited.ok) return { ok: false, error: 'head', path: add.path }
      next.set(add.path, { raw, content: edited.content })
    }
  }
  const done: { path: string; raw: string }[] = []
  for (const [path, v] of next) {
    const err = io.write(path, v.content)
    if (err !== null) {
      for (const d of done.reverse()) io.write(d.path, d.raw)
      return { ok: false, error: 'write', path, detail: err }
    }
    done.push({ path, raw: v.raw })
  }
  return { ok: true, files: [...next].map(([path, v]) => ({ path, before: headOf(v.raw) ?? '', after: headOf(v.content) ?? '' })) }
}

/** 撤销一条 ai 记录。返回没能还原的 skill 路径（描述后来被改过），以及写失败的原因 */
export function undoAdds(record: Extract<ConflictRecord, { t: 'ai' }>, io: SkillFileIo): { kept: string[]; error?: string } {
  const kept: string[] = []
  for (const f of record.files) {
    const raw = io.read(f.path)
    if (raw === null) continue // skill 已经不在了，没什么可还原的
    const head = headOf(raw)
    let content: string
    if (head !== null && head === f.after) content = f.before + raw.slice(head.length)
    else {
      let d = parseSkillFrontmatter(raw).description ?? ''
      let hit = false
      for (const s of record.splits) for (const a of s.adds) if (a.path === f.path) {
        const r = removeSentence(d, a.text)
        if (r !== null) { d = r; hit = true }
      }
      const edited = hit ? applySkillMetaEdit(raw, { description: d }) : null
      if (!edited?.ok) { kept.push(f.path); continue }
      content = edited.content
    }
    const err = io.write(f.path, content)
    if (err !== null) return { kept, error: err }
  }
  return { kept }
}
