// 手机上的助理记忆页（2026-11-03，P-B；方案 docs/reports/2026-11-03-phone-assistant-proposal.html）：
// 看（要你看一眼 / 最近记下 / 全部）、审阅（保留 / 丢掉）、彻底忘记。**手机不做编辑和手填**（想记什么对助理说一句）。
// 不 import electron：记忆库的读写、时钟、解锁许可都由调用方注入，node --test 直接跑。
//
// 边界（手机是不可信客户端）：
//   · 敏感条目（像健康 / 财务 / 证件，用电脑同一个 looksSensitive 判）**在电脑上就把标题与正文拿掉**，只给「类型 + 已锁定」；
//     手机 Face ID 通过后调 `asstUnlock` 申请 5 分钟许可，之后才给正文（许可只在电脑内存里、按设备记，重启即失效）。
//     Face ID 本身只在手机上判，**这是软闸**（同花钱卡的「必须登录」）：它挡的是「手机被借用时一眼看光」，不是配对令牌被盗。
//   · 敏感候选未解锁不能「保留」（看不见就不能点头），但能「丢掉」；「彻底忘记」不需要看见，锁着的也能忘记，且必须 confirm:true（不可恢复）。
//   · id / slug 必须是电脑上真有的；回包不含助理目录路径、来源、读取记录、被取代指向等内部字段。
import { isValidSlug, DAY, type AssistantCandidate, type AssistantOverview, type MemoryEntry, type MemoryTier, type MemoryType } from '../../shared/assistantMemory.ts'
import { looksSensitive } from '../assistant/gate.ts'

/** Face ID 通过后给的许可时长 */
export const UNLOCK_MS = 5 * 60_000
export const MEM_ACTIONS: readonly string[] = ['asstMemory', 'asstUnlock', 'asstMemDecide', 'asstForget']
const RECENT_DAYS = 7
const KEY_RE = /^[A-Za-z0-9_-]{1,80}$/

type Refused = { ok: false; code: string; message?: string }
export interface AsstMemDeps {
  now(): number
  /** 记忆库总览；没准备好 = null */
  overview(): AssistantOverview | null
  approve(id: string): { ok: true } | Refused
  discard(id: string): { ok: true } | Refused
  forget(slug: string, mode: 'archive' | 'purge'): { ok: true } | Refused
  /** 这台设备的解锁许可到什么时刻（0 = 没有） */
  unlockedUntil(): number
  setUnlockedUntil(t: number): void
  /** 记忆变了：通知电脑上的记忆页刷新 */
  changed(): void
}
export interface AsstMemRes { code: number; body: unknown }

const asObj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {})
const bad: AsstMemRes = { code: 400, body: { error: 'bad-args' } }
const err = (code: number, error: string): AsstMemRes => ({ code, body: { error } })

const sensitiveEntry = (e: MemoryEntry): boolean => looksSensitive(e.title) || looksSensitive(e.body)
const sensitiveCand = (c: AssistantCandidate): boolean => c.reason === 'sensitive' || looksSensitive(c.title) || looksSensitive(c.body)

export async function handleAsstMemory(action: string, rawArgs: unknown, deps: AsstMemDeps): Promise<AsstMemRes> {
  const args = asObj(rawArgs)
  if (!MEM_ACTIONS.includes(action)) return bad
  const now = deps.now()
  const unlocked = deps.unlockedUntil() > now
  const ov = deps.overview()
  if (!ov) return err(503, 'not-ready')

  if (action === 'asstUnlock') {
    const until = now + UNLOCK_MS
    deps.setUnlockedUntil(until)
    return { code: 200, body: { data: { until } } }
  }

  const entryOf = (key: string): { e: MemoryEntry; tier: MemoryTier | 'archive' } | null => {
    const hit = ov.entries.find((x) => x.entry.slug === key)
    if (hit) return { e: hit.entry, tier: hit.tier }
    const arch = ov.archived.find((x) => x.slug === key)
    return arch ? { e: arch, tier: 'archive' } : null
  }
  const attention: AssistantCandidate[] = [...ov.pending, ...ov.inbox]
  const candOf = (id: string): AssistantCandidate | undefined => attention.find((c) => c.id === id)

  if (action === 'asstMemory') {
    // 详情：一条条目或一条候选
    if (args.key !== undefined) {
      if (typeof args.key !== 'string' || !KEY_RE.test(args.key)) return bad
      const c = candOf(args.key)
      if (c) {
        if (sensitiveCand(c) && !unlocked) return err(423, 'locked')
        return { code: 200, body: { data: { detail: { key: c.id, kind: c.kind === 'forget' ? 'forget' : ov.pending.includes(c) ? 'pending' : 'inbox', type: c.type, title: c.title, body: c.body, external: c.external, ...(c.reason ? { reason: c.reason } : {}), at: c.at } } } }
      }
      const hit = entryOf(args.key)
      if (!hit) return err(404, 'not-found')
      if (sensitiveEntry(hit.e) && !unlocked) return err(423, 'locked')
      const e = hit.e
      return { code: 200, body: { data: { detail: { key: e.slug, kind: hit.tier === 'archive' ? 'archived' : 'entry', type: e.type, tier: hit.tier, title: e.title, body: e.body, pinned: e.pinned, external: e.external, fromUser: e.source === 'user', created: Date.parse(e.created), modified: Date.parse(e.modified) } } } }
    }
    // 列表：只给标题（敏感未解锁连标题都不给）
    const row = (e: MemoryEntry, tier: MemoryTier): Record<string, unknown> => {
      const lock = sensitiveEntry(e) && !unlocked
      return { key: e.slug, kind: 'entry', type: e.type as MemoryType, tier, pinned: e.pinned, at: Date.parse(e.modified), ...(lock ? { locked: true } : { title: e.title }) }
    }
    const candRow = (c: AssistantCandidate, kind: 'pending' | 'inbox'): Record<string, unknown> => {
      const lock = sensitiveCand(c) && !unlocked
      return { key: c.id, kind: c.kind === 'forget' ? 'forget' : kind, type: c.type, external: c.external, ...(c.reason ? { reason: c.reason } : {}), at: c.at, ...(lock ? { locked: true } : { title: c.title }) }
    }
    const recentSince = now - RECENT_DAYS * DAY
    const recent = ov.entries
      .filter((x) => x.entry.source !== 'user' && Date.parse(x.entry.created) >= recentSince)
      .sort((a, b) => Date.parse(b.entry.created) - Date.parse(a.entry.created))
      .map((x) => row(x.entry, x.tier as MemoryTier))
    const all = ov.entries.map((x) => row(x.entry, x.tier as MemoryTier))
    const att = [...ov.pending.map((c) => candRow(c, 'pending')), ...ov.inbox.map((c) => candRow(c, 'inbox'))]
    return { code: 200, body: { data: { attention: att, recent, all, archived: ov.archived.length, counts: { attention: att.length, recent: recent.length, all: all.length }, unlocked } } }
  }

  if (action === 'asstMemDecide') {
    if (typeof args.id !== 'string' || !KEY_RE.test(args.id) || (args.action !== 'keep' && args.action !== 'drop')) return bad
    const c = candOf(args.id)
    if (!c) return err(404, 'not-found')
    if (args.action === 'keep' && sensitiveCand(c) && !unlocked) return err(423, 'locked')
    const r = args.action === 'keep' ? deps.approve(c.id) : deps.discard(c.id)
    if (!r.ok) return err(409, 'already-handled')
    deps.changed()
    return { code: 200, body: { data: { ok: true } } }
  }

  // asstForget
  if (args.confirm !== true) return bad
  if (!isValidSlug(args.slug)) return bad
  if (!entryOf(args.slug)) return err(404, 'not-found')
  const r = deps.forget(args.slug, 'purge')
  if (!r.ok) return err(409, 'already-handled')
  deps.changed()
  return { code: 200, body: { data: { ok: true } } }
}
