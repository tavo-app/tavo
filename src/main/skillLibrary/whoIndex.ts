import type { SkillUse, SkillUseBucket, SkillWhoTable } from '../../shared/skillUsage.ts'
import { USAGE_DEDUPE_MS, validName } from './usage.ts'

export const KEEP_PER_BUCKET = 10
export const MAX_USES = 3000
export const FILE_KEEP_MS = 14 * 86_400_000
export const MAX_FILES = 300

/** 一个记录文件读到哪了 */
export interface FileMark { offset: number; mtime: number }
export interface WhoIndex { v: 1; scannedAt: number; files: Record<string, FileMark>; skills: SkillWhoTable }
/** 扫描线程交回来的一次使用（cwd 只用来归项目，不进索引） */
export interface WhoHit extends SkillUse { name: string; cwd: string; /** 按「读了 SKILL.md」近似认出来的 */ approx: boolean }

const bare = <T>(): Record<string, T> => Object.create(null) as Record<string, T>
export const emptyWho = (): WhoIndex => ({ v: 1, scannedAt: 0, files: bare(), skills: bare() })

const CLI = /^[\w-]{1,40}$/
const SID = /^[\w-]{1,80}$/
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function cleanUse(v: unknown): SkillUse | null {
  if (!obj(v) || !num(v.at) || typeof v.sid !== 'string' || !SID.test(v.sid)) return null
  if (typeof v.cli !== 'string' || !CLI.test(v.cli)) return null
  return { at: v.at, cli: v.cli, sid: v.sid, ...(v.sub === true ? { sub: true as const } : {}) }
}

/** 读盘清洗：整体坏了当空（下次点统计重扫一遍就回来），坏条目单条丢 */
export function sanitizeWho(raw: unknown): WhoIndex {
  if (!obj(raw) || raw.v !== 1 || !num(raw.scannedAt)) return emptyWho()
  const out = emptyWho()
  out.scannedAt = raw.scannedAt
  if (obj(raw.files)) for (const [k, m] of Object.entries(raw.files)) if (obj(m) && num(m.offset) && num(m.mtime)) out.files[k] = { offset: m.offset, mtime: m.mtime }
  if (obj(raw.skills)) for (const [name, projects] of Object.entries(raw.skills)) {
    if (!validName(name) || !obj(projects)) continue
    const row = bare<SkillUseBucket>()
    for (const [pid, b] of Object.entries(projects)) {
      if ((pid !== '' && !validName(pid)) || !obj(b) || !Array.isArray(b.recent)) continue
      const recent = b.recent.map(cleanUse).filter((u): u is SkillUse => !!u)
      if (!recent.length) continue
      const n = num(b.n) ? Math.max(Math.floor(b.n), recent.length) : recent.length
      row[pid] = { n, approx: num(b.approx) ? Math.min(Math.floor(b.approx), n) : 0, recent }
    }
    if (Object.keys(row).length) out.skills[name] = row
  }
  return trimWho(out, out.scannedAt)
}

/** 把一批新扫到的并进去。Codex / omp 是按「读了 SKILL.md」近似的，同一会话 5 分钟内重复读只算一次（与实时统计同口径） */
export function mergeWho(prev: WhoIndex, scan: { hits: readonly WhoHit[]; files: Record<string, FileMark>; startedAt: number }, projectOf: (cwd: string) => string | null): WhoIndex {
  const next: WhoIndex = { v: 1, scannedAt: scan.startedAt, files: Object.assign(bare<FileMark>(), scan.files), skills: bare() }
  for (const [name, row] of Object.entries(prev.skills)) {
    const copy = bare<SkillUseBucket>()
    for (const [pid, b] of Object.entries(row)) copy[pid] = { ...b, recent: [...b.recent] }
    next.skills[name] = copy
  }
  const projects = new Map<string, string>()
  const lastRead = new Map<string, number>()
  for (const row of Object.entries(prev.skills)) for (const b of Object.values(row[1])) for (const u of b.recent) {
    const k = u.sid + '\u0000' + row[0]
    lastRead.set(k, Math.max(lastRead.get(k) ?? 0, u.at))
  }
  for (const h of [...scan.hits].sort((a, b) => a.at - b.at)) {
    if (!validName(h.name)) continue
    const use = cleanUse(h)
    if (!use) continue
    if (h.approx) {
      const k = use.sid + '\u0000' + h.name
      const before = lastRead.get(k)
      if (before !== undefined && use.at - before < USAGE_DEDUPE_MS) continue
      lastRead.set(k, use.at)
    }
    if (!projects.has(h.cwd)) projects.set(h.cwd, projectOf(h.cwd) ?? '')
    const pid = projects.get(h.cwd)!
    const row = (next.skills[h.name] ??= bare<SkillUseBucket>())
    const b = (row[pid] ??= { n: 0, approx: 0, recent: [] })
    b.n++
    if (h.approx) b.approx++
    b.recent.push(use)
  }
  return trimWho(next, scan.startedAt)
}

/** 裁到上限以内。条目被裁光的桶连次数一起去掉，所以名字再多也不会一直涨 */
export function trimWho(idx: WhoIndex, now: number): WhoIndex {
  const all: number[] = []
  for (const row of Object.values(idx.skills)) for (const b of Object.values(row)) {
    b.recent.sort((x, y) => y.at - x.at)
    b.recent.length = Math.min(b.recent.length, KEEP_PER_BUCKET)
    for (const u of b.recent) all.push(u.at)
  }
  if (all.length > MAX_USES) {
    const floor = all.sort((x, y) => y - x)[MAX_USES - 1]
    let room = MAX_USES - all.filter((t) => t > floor).length // 正好卡在线上的同一时刻：只放得下这么多
    for (const [name, row] of Object.entries(idx.skills)) {
      for (const [pid, b] of Object.entries(row)) {
        b.recent = b.recent.filter((u) => u.at > floor || (u.at === floor && room-- > 0))
        if (!b.recent.length) delete row[pid]
      }
      if (!Object.keys(row).length) delete idx.skills[name]
    }
  }
  const files = Object.entries(idx.files).filter(([, m]) => now - m.mtime < FILE_KEEP_MS).sort((a, b) => b[1].mtime - a[1].mtime).slice(0, MAX_FILES)
  idx.files = Object.assign(bare<FileMark>(), Object.fromEntries(files))
  return idx
}
