// 主进程侧的完整归档：保存 = 旧档的位置表 → 按序号并集 → 原子写（没变的轮次按字节搬，见 archiveFile.ts）；读取 = 只回最近 n 条。
// 零 electron；路径由调用方（agentHistory.ts）校验后传入。
import fs from 'node:fs'
import { normalizedRoleAccount, type RoleSessionSnapshot } from '../../shared/roleSessionSnapshot.ts'
import { dropTemporary, temporaryOf } from './agentHistoryStorage.ts'
import { ArchiveMoved, scanArchive, stampOf, writeArchiveFile, type Piece, type Span } from './archiveFile.ts'
import { hasImageLists, hasInlineReturnedImages } from './historyImages.ts'
import { mergeArchiveTurns, assignLegacySeq, tailWindow, HISTORY_WINDOW, type SeqTurn } from '../../shared/historyArchive.ts'
import { normalizeSummaryNodes, type SummaryNode } from '../../shared/summaryNodes.ts'
import { currentRun, normalizeAgentRuns, type AgentRuns } from '../../shared/agentRuns.ts'

export interface ArchiveMeta { cwd: string | null; resumeId: string | null; resumeCli: string | null; moduleId: string | null; accountId?: string | null; /** 这段对话上轮用的模型（下拉认的 id）；没带 = 沿用档里的 */ model?: string | null }
export type Raw = { cwd?: unknown; personalRoleSnapshot?: unknown; moduleId?: unknown; pinned?: unknown; turns?: unknown; resumeId?: unknown; resumeCli?: unknown; accountId?: unknown; model?: unknown; savedAt?: unknown; startedAt?: unknown; summaryNodes?: unknown; agentRuns?: unknown }

/** 「没有文件」= 新记录，可以从空开始；「有文件但读不出/解析不了」= 不能用窗口覆盖全量，返回 null 让保存拒绝。 */
export function readRaw(file: string): Raw | null {
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null }
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : null
  } catch { return null }
}

/** 除对话内容以外的字段。`turns` 只说有没有：null = 档里没有这个数组，[] = 空的，[null] = 有内容 */
type Head = Raw & { turns?: null[] }
interface TurnAt extends Span { seq: number | null; /** 带图片列表：每次存盘都要再过一遍图片整理 */ images: boolean }
interface ArchiveIndex { stamp: string | null; head: Record<string, unknown>; hasTurns: boolean; turns: TurnAt[]; /** 还有没落进图片库的内联图片 */ inline: boolean; usedAt: number }

const headOf = (x: ArchiveIndex): Head => (x.hasTurns ? { ...x.head, turns: x.turns.length ? [null] : [] } : x.head)

// ── 每一轮在档里的位置（archiveFile.ts），按「是不是同一版文件」认 ────────────────
// 流式输出时每 1～3 秒存一次。这里只记位置、不留内容，所以能多留几份；文件被别处改过（inode / 大小 / mtime 任一不同）就从头走一遍。
const CACHE_MAX = 16
const CACHE_IDLE_MS = 60_000
const cache = new Map<string, ArchiveIndex>()
let sweepTimer: ReturnType<typeof setTimeout> | null = null
let scans = 0

function sweep(now = Date.now()): void {
  for (const [file, hit] of cache) if (now - hit.usedAt >= CACHE_IDLE_MS) cache.delete(file)
  if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null }
  if (cache.size) {
    sweepTimer = setTimeout(() => sweep(), CACHE_IDLE_MS)
    sweepTimer.unref?.()
  }
}

function remember(file: string, index: ArchiveIndex): void {
  index.usedAt = Date.now()
  cache.delete(file)
  cache.set(file, index)
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  sweep()
}

/** 「没有文件」= 新记录，可以从空开始；「有文件但读不出 / 解析不了」= 不能用窗口覆盖全量，返回 null 让保存拒绝。 */
function indexOf(file: string): ArchiveIndex | null {
  try {
    const stamp = archiveStamp(file)
    const hit = cache.get(file)
    if (hit && stamp !== null && hit.stamp === stamp) { remember(file, hit); return hit }
    cache.delete(file)
    if (stamp === null) return { stamp, head: {}, hasTurns: false, turns: [], inline: false, usedAt: 0 }
    scans++
    const turns: TurnAt[] = []
    let inline = false
    const got = scanArchive(file, (turn, at) => {
      const seq = (turn as SeqTurn | null)?.seq
      const images = hasImageLists(turn)
      if (images && hasInlineReturnedImages([turn])) inline = true
      turns.push({ ...at, seq: typeof seq === 'number' ? seq : null, images })
    })
    const index: ArchiveIndex = { ...got, turns, inline, usedAt: 0 }
    remember(file, index)
    return index
  } catch (e) {
    cache.delete(file)
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { stamp: null, head: {}, hasTurns: false, turns: [], inline: false, usedAt: 0 } : null
  }
}

/** 测试用：清空缓存 */
export function forgetArchiveCache(): void {
  cache.clear()
  if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null }
}
/** 测试用：到现在为止从头走过几遍档 */
export const archiveScans = (): number => scans

/** 只要身份、置顶这些字段时用它，不把对话内容读进来。null = 读不出来 */
export function readArchiveHead(file: string): Raw | null {
  const index = indexOf(file)
  return index && headOf(index)
}

// A first user turn can be on disk before the adapter has issued its session id, but its
// account must already match. Recheck the *actual* file when a pending receipt is consumed.
export function archiveAcceptsRoleReceipt(meta: Pick<Raw, 'resumeId'|'resumeCli'|'accountId'>, s: RoleSessionSnapshot): boolean {
  if (normalizedRoleAccount(meta.accountId) !== s.accountId) return false
  if (meta.resumeId == null) return meta.resumeCli == null || meta.resumeCli === s.cli
  return meta.resumeId === s.resumeId && meta.resumeCli === s.cli
}

/** 落盘前对每一轮的整理（内联图片落进图片库）。**逐轮独立**：没有图片列表的旧轮次不会再交给它 */
type Transform = (turns: SeqTurn[], previous: SeqTurn[]) => SeqTurn[]

interface Merged { pieces: Piece[]; turns: Omit<TurnAt, keyof Span>[]; inline: boolean }

/** 旧档 ∪ 送来的内容，按序号排好。绝大多数时候只碰送来的那几轮；旧档缺序号、送来的缺序号、有内联图片时整份读进来按老规矩并 */
function mergeTurns(file: string, old: ArchiveIndex, windows: readonly (readonly SeqTurn[])[], transform: Transform): Merged {
  const out: Merged = { pieces: [], turns: [], inline: false }
  const add = (t: SeqTurn): void => {
    const images = hasImageLists(t)
    out.pieces.push({ json: JSON.stringify(t) })
    out.turns.push({ seq: typeof t.seq === 'number' ? t.seq : null, images })
    if (images && hasInlineReturnedImages([t])) out.inline = true
  }
  const ordered = old.turns.every((t, i) => t.seq !== null && (!i || t.seq > (old.turns[i - 1].seq as number)))
  if (!ordered || old.inline || windows.some((w) => w.some((t) => typeof t?.seq !== 'number'))) {
    const previous: SeqTurn[] = []
    if (old.turns.length) scanArchive(file, (turn) => { previous.push(turn as SeqTurn) })
    transform(windows.reduce<SeqTurn[]>((all, w) => mergeArchiveTurns(all, w), previous), previous).forEach(add)
    return out
  }
  const latest = new Map<number, SeqTurn>()
  for (const w of windows) for (const t of w) latest.set(t.seq as number, t)
  const fresh = transform([...latest.values()].sort((a, b) => (a.seq as number) - (b.seq as number)), [])
  const edit = (json: string): string => JSON.stringify(transform([JSON.parse(json) as SeqTurn], [])[0])
  let i = 0
  const keepUntil = (limit: number): void => {
    for (; i < old.turns.length && (old.turns[i].seq as number) < limit; i++) {
      const { start, end, seq, images } = old.turns[i]
      out.pieces.push(images ? { start, end, edit } : { start, end })
      out.turns.push({ seq, images })
    }
  }
  for (const t of fresh) {
    keepUntil(t.seq as number)
    if (old.turns[i]?.seq === t.seq) i++ // 同一轮以新来的为准
    add(t)
  }
  keepUntil(Infinity)
  return out
}

/** 写进 `temporary`，返回新档的位置表；改名由调用方做 */
function write(temporary: string, file: string, old: ArchiveIndex, { turns: _turns, ...head }: Record<string, unknown>, merged: Merged): ArchiveIndex {
  const { stamp, spans } = writeArchiveFile(temporary, head, merged.pieces, old.stamp === null ? null : { file, stamp: old.stamp })
  return { stamp, head, hasTurns: true, turns: spans.map((at, i) => ({ ...at, seq: merged.turns[i].seq, images: merged.turns[i].images })), inline: merged.inline, usedAt: 0 }
}

/** 在主进程里当场写一份：写临时文件 → 改名。写不成就忘掉位置表，下次照旧从头走一遍 */
function commit(file: string, prepare: (temporary: string) => ArchiveIndex): boolean {
  const temporary = temporaryOf(file)
  try {
    const next = prepare(temporary)
    fs.renameSync(temporary, file)
    remember(file, next)
    return true
  } catch (e) {
    cache.delete(file)
    throw e
  } finally {
    dropTemporary(temporary)
  }
}

/** 只改对话内容以外的字段，对话原样搬过去（`append`：顺带并进去一轮）。没有档 / 读不出来 / 没有内容 / `change` 给 null → false */
function rewriteHead(file: string, change: (head: Head) => Record<string, unknown> | null, append?: SeqTurn): boolean {
  const old = indexOf(file)
  if (!old || !old.turns.length) return false
  const head = change(headOf(old))
  if (!head) return false
  return commit(file, (temporary) => write(temporary, file, old, head, append ? mergeTurns(file, old, [[append]], (t) => t)
    : { pieces: old.turns.map(({ start, end }) => ({ start, end })), turns: old.turns, inline: old.inline }))
}

/** 空窗口不写盘也不删旧档（与 writeHistorySnapshot 的约定一致）。 */
export function saveArchive(file: string, meta: ArchiveMeta, incoming: readonly SeqTurn[], transform: Transform = t=>t, issued?:RoleSessionSnapshot, acceptPrevious?: (raw:Raw)=>boolean): boolean {
  if (!incoming.length) return false
  const old = indexOf(file)
  if (old === null) { console.error('[agentHistory] 旧档存在但读不出来，拒绝用窗口覆盖：', file); return false }
  if (acceptPrevious && !acceptPrevious(headOf(old))) return false
  const head = nextHead(headOf(old), meta, issued)
  if (!head) return false
  return commit(file, (temporary) => write(temporary, file, old, head, mergeTurns(file, old, [incoming], transform)))
}

/** 存档此刻是哪一版。没有文件 → null */
export function archiveStamp(file: string): string | null {
  try { return stampOf(fs.statSync(file)) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export type PreparedArchive =
  | { state: 'ready'; /** 合并所依据的那一版；提交前必须还是它 */ base: string | null; /** 旧档去掉正文后的样子，给主进程核对身份用 */ head: Raw }
  | { state: 'refused' }
  /** 有还没落进图片库的内联图片：写图片库的边界检查在主进程，整份交回主进程做 */
  | { state: 'inline' }

/**
 * 保存的前半步，在存档线程里跑（archiveWorker.ts）：旧档的位置表 → 并集 → 写进 `temporary` 并落盘。**不碰正式存档**，
 * 改名由主进程核对完再做（archiveWriter.ts）。`windows` 是攒在一起的几次保存，从旧到新依次并进去。
 */
export function prepareArchive(file: string, temporary: string, meta: ArchiveMeta, windows: readonly (readonly SeqTurn[])[], transform: Transform, issued?: RoleSessionSnapshot): PreparedArchive {
  const filled = windows.filter((w) => w.length)
  if (!filled.length) return { state: 'refused' }
  const old = indexOf(file)
  if (old === null) { console.error('[agentHistory] 旧档存在但读不出来，拒绝用窗口覆盖：', file); return { state: 'refused' } }
  if (old.inline || filled.some((w) => hasInlineReturnedImages(w as unknown[]))) return { state: 'inline' }
  const { summaryNodes: _nodes, ...head } = headOf(old)
  const next = nextHead(headOf(old), meta, issued)
  if (!next) return { state: 'refused' }
  try {
    // 改名不变 inode、大小和 mtime：提交之后这张位置表就是正式存档的
    remember(file, write(temporary, file, old, next, mergeTurns(file, old, filled, transform)))
  } catch (e) {
    cache.delete(file)
    if (!(e instanceof ArchiveMoved)) throw e // 换了一版：照样交回去，主进程一核对版本就会重做
  }
  return { state: 'ready', base: old.stamp, head }
}

/** 旧档 + 这次的身份 → 要写的字段（不含对话内容）；身份对不上、不该写 → null */
function nextHead(previous: Head, meta: ArchiveMeta, issued?: RoleSessionSnapshot): Record<string, unknown> | null {
  // A stale autosave must not change the signed identity or erase its metadata.
  // No renderer autosave takes an issued argument; only the host role history service can supply it.
  if (issued && Object.keys(previous).length && !archiveAcceptsRoleReceipt(previous, issued)) return null
  if (issued && Object.hasOwn(previous, 'personalRoleSnapshot') && JSON.stringify(previous.personalRoleSnapshot) !== JSON.stringify(issued)) return null
  if (Object.hasOwn(previous,'personalRoleSnapshot') && (previous.resumeId!==meta.resumeId ||
      previous.resumeCli!==meta.resumeCli || normalizedRoleAccount(previous.accountId)!==normalizedRoleAccount(meta.accountId))) return null
  // 换过 agent 的对话（agentRuns）：这里只收对话内容，身份一律沿用盘上的 —— 渲染层的身份取自画布，要等新 agent 报 id 才更新，
  // 晚到的自动保存会把旧身份写回来。写身份的只有下面的 updateArchiveRuns（主进程）。没换过的对话 runs 为 null，一字不变走老路
  const runs = normalizeAgentRuns(previous.agentRuns)
  if (runs) {
    const cur = currentRun(runs)
    const same = meta.resumeCli === cur.cli && !!meta.resumeId && meta.resumeId === cur.resumeId
    meta = { ...meta, resumeCli: cur.cli, resumeId: cur.resumeId, accountId: cur.accountId, model: same ? meta.model : cur.model }
  }
  return {
    moduleId: meta.moduleId ?? (typeof previous.moduleId === 'string' ? previous.moduleId : null),
    pinned: previous.pinned === true,
    ...(Object.hasOwn(previous,'personalRoleSnapshot') ? {personalRoleSnapshot:previous.personalRoleSnapshot} :
      issued ? {personalRoleSnapshot:issued} : {}),
    v: 2, // v2：turns 带 seq，磁盘为全量
    savedAt: Date.now(),
    // 这段对话开始的时间（2026-11-04，摘要条显示「xx 开始」）：新对话第一次保存时定下，之后一直沿用；
    // 老档没有这个字段、又已经有内容 → 不编一个（留空，界面就不显示开始时间），别拿迁移那一刻冒充开始
    ...(() => { const t = typeof previous.startedAt === 'number' ? previous.startedAt : !previous.turns?.length ? Date.now() : null; return t === null ? {} : { startedAt: t } })(),
    resumeId: meta.resumeId,
    resumeCli: meta.resumeCli,
    // 多账号：这段对话绑的账号（默认账号不写）。从历史里接上这段时按它还原，不换号续聊
    ...(meta.accountId ? { accountId: meta.accountId } : {}),
    // 上轮用的模型（2026-12-14：重开这段对话默认用它）。这次没带（卸载兜底等）就沿用档里的——但只在还是同一家 agent 时，别把 Claude 的模型给了 Codex
    ...(() => { const m = meta.model || (previous.resumeCli === meta.resumeCli && typeof previous.model === 'string' ? previous.model : ''); return m ? { model: m.slice(0, 200) } : {} })(),
    // 对话摘要节点（2026-11-19）：**必须显式带过去**——这个快照是按固定字段重建的，不带就会被下一次保存冲掉
    // （流式输出时每 1～3 秒存一次）。写它的是 setArchiveSummaryNodes，这里只负责原样沿用；老档没有就不凭空加
    ...(() => { const n = normalizeSummaryNodes(previous.summaryNodes); return n.length ? { summaryNodes: n } : {} })(),
    // 接手记录同理：不带就会被下一次保存冲掉
    ...(runs ? { agentRuns: runs } : {}),
    cwd: Object.hasOwn(previous, 'personalRoleSnapshot') && typeof previous.cwd === 'string' ? previous.cwd : meta.cwd
  }
}

/** Main-only, after validating the existing envelope: update an already nonempty history atomically. */
export function attachArchiveRoleReceipt(file:string, receipt:RoleSessionSnapshot):boolean {
  return rewriteHead(file, (raw) => {
    if (Object.hasOwn(raw, 'personalRoleSnapshot')) return null
    // Never associate two issued conversations even if this helper were called without its service.
    if (!archiveAcceptsRoleReceipt(raw, receipt)) return null
    return { ...raw, resumeId: receipt.resumeId, resumeCli: receipt.cli, accountId: receipt.accountId ?? undefined, personalRoleSnapshot: receipt }
  })
}

/** 置顶 / 取消置顶。不是这个项目的档 → false */
export function setArchivePinned(file: string, cwd: string, pinned: boolean): boolean {
  return rewriteHead(file, (raw) => (raw.cwd === cwd ? { ...raw, pinned } : null))
}

/**
 * 只留最后 `n` 轮的档（老档补好序号），另报总数、派没派过人、有没有内联图片。读不了 / 坏档 → 抛。
 * 整份从头走一遍但逐轮放掉：只看最后几轮的地方都用它，别整份 JSON.parse。
 */
export function readArchiveTail(file: string, n: number): { raw: Raw & { turns?: SeqTurn[] }; total: number; crew: boolean; inline: boolean } {
  const turns: SeqTurn[] = []
  let total = 0, crew = false, inline = false
  const { head, hasTurns } = scanArchive(file, (turn) => {
    if ((turn as { dispatches?: unknown[] } | null)?.dispatches?.length) crew = true
    if (!inline && hasImageLists(turn) && hasInlineReturnedImages([turn])) inline = true
    turns.push(typeof (turn as SeqTurn).seq === 'number' ? turn as SeqTurn : { ...(turn as SeqTurn), seq: total })
    total++
    if (turns.length > n) turns.shift()
  })
  return { raw: hasTurns ? { ...head, turns } : head, total, crew, inline }
}

/** 已经读出来的档 → 最近 n 条。`whole`：raw 只有最后几轮时（readArchiveTail），整份的情况由它给。 */
export function archiveWindow(raw: Raw, n = HISTORY_WINDOW, whole?: { total: number; crew: boolean }): { turns: SeqTurn[]; total: number; resumeId: string | null; resumeCli: string | null; accountId: string | null; model: string | null; startedAt: number | null; summaryNodes: SummaryNode[]; agentRuns?: AgentRuns; crew?: true } {
  const all = Array.isArray(raw.turns) ? assignLegacySeq(raw.turns as SeqTurn[]) : []
  return {
    turns: tailWindow(all, n),
    total: whole?.total ?? all.length,
    resumeId: typeof raw.resumeId === 'string' ? raw.resumeId : null,
    resumeCli: typeof raw.resumeCli === 'string' ? raw.resumeCli : null,
    accountId: typeof raw.accountId === 'string' ? raw.accountId : null,
    model: typeof raw.model === 'string' && raw.model ? raw.model : null,
    startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : null,
    summaryNodes: normalizeSummaryNodes(raw.summaryNodes),
    ...(() => { const r = normalizeAgentRuns(raw.agentRuns); return r ? { agentRuns: r } : {} })(),
    // 看全量不看这一窗：派活之后又聊了几十轮的，派活那一轮已经不在窗口里，光看窗口「协作」页重启后就不见了
    ...((whole?.crew ?? all.some((t) => !!(t as { dispatches?: unknown[] } | null)?.dispatches?.length)) ? { crew: true as const } : {})
  }
}

/**
 * 把对话摘要节点写进存档（整份覆盖节点表，不动对话内容）。成功返回 true。
 *
 * **存档还不存在就返回 false，不凭空造一份**：没有对话内容的档是坏档（`writeHistorySnapshot` 也不写空窗口）。
 * 调用方（渲染层）节点留在内存里，等对话第一次存盘后再写一次。读不出来的档同样拒绝——不能拿节点表去覆盖一份解析不了的全量。
 * 直接写盘而不经缓存：缓存按 mtime + 大小校验，这一写之后自然失效，下一次 saveArchive 会读到带节点的新内容。
 */
export function setArchiveSummaryNodes(file: string, nodes: unknown): boolean {
  try {
    return rewriteHead(file, (raw) => ({ ...raw, summaryNodes: normalizeSummaryNodes(nodes) }))
  } catch {
    return false
  }
}

/**
 * 改接手记录，顶层身份跟着当前这家一起写（一次原子写，不会只写一半）。`change` 返回 null = 不用改（算成功）。
 * `append`：触发切换的那句用户的话，跟身份同一次写进去（界面随后的自动保存按同一个 seq 覆盖它）。
 * 存档不存在 / 读不出来 / 没有对话内容 / 带个人角色回执的一律返回 false，不凭空造档。
 */
export function updateArchiveRuns(file: string, change: (runs: AgentRuns | null, raw: Raw) => AgentRuns | null, append?: SeqTurn): boolean {
  const old = readArchiveHead(file)
  if (!old || !(old as Head).turns?.length || Object.hasOwn(old, 'personalRoleSnapshot')) return false
  const next = change(normalizeAgentRuns(old.agentRuns), old)
  if (!next) return true
  const cur = currentRun(next)
  try {
    return rewriteHead(file, ({ accountId: _account, model: _model, ...rest }) => ({
      ...rest, resumeId: cur.resumeId, resumeCli: cur.cli,
      ...(cur.accountId ? { accountId: cur.accountId } : {}), ...(cur.model ? { model: cur.model } : {}), agentRuns: next
    }), append)
  } catch (e) { console.error('[agentHistory] 接手记录写入失败', e); return false }
}

/** 盘上这段对话的接手记录；没换过 / 读不出来 → null */
export function readArchiveRuns(file: string): AgentRuns | null {
  return normalizeAgentRuns(readArchiveHead(file)?.agentRuns)
}

export function loadArchiveWindow(file: string, n = HISTORY_WINDOW): ReturnType<typeof archiveWindow> {
  let got: ReturnType<typeof readArchiveTail>
  try { got = readArchiveTail(file, n) } catch { return archiveWindow({}, n) }
  return archiveWindow(got.raw, n, got)
}
