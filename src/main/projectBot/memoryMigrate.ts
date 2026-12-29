// 旧项目 Bot 经验（<分区>/memory.json，projectMemory.ts 写的）→ 统一记忆 store。
// 只迁一次（写 memory.migrated）；旧文件原样保留（回滚用）；旧文件里已删除 / 忘记的条目本来就不在 entries 里，不会复活。
// 密钥仍由 store 的闸门整条拒收（不绕过），被拒的计入 skipped。
import fs from 'node:fs'
import path from 'node:path'
import { MIGRATION_SOURCE, type MemoryStore } from '../assistant/store.ts'
import { MEMORY_BUDGET } from '../../shared/assistantMemory.ts'

const LEGACY_FILE = 'memory.json'
const MARKER = 'memory.migrated'
const MAX_BYTES = 192 * 1024

interface LegacyRow { state: 'approved' | 'candidate'; fact: string; scope: string; deliveryId: string; deliverySeq: number }

function readLegacy(partitionDir: string): LegacyRow[] {
  const file = path.join(partitionDir, LEGACY_FILE)
  let text: string
  try {
    if (fs.statSync(file).size > MAX_BYTES) return []
    text = fs.readFileSync(file, 'utf8')
  } catch { return [] }
  let data: unknown
  try { data = JSON.parse(text) } catch { return [] }
  const entries = (data as { entries?: unknown } | null)?.entries
  if (!Array.isArray(entries)) return []
  const rows: LegacyRow[] = []
  for (const e of entries as Array<Record<string, unknown> | null>) {
    const src = e?.source as Record<string, unknown> | undefined
    if (!e || (e.state !== 'approved' && e.state !== 'candidate')) continue
    if (typeof e.fact !== 'string' || typeof e.scope !== 'string' || !e.fact.trim()) continue
    if (!src || typeof src.deliveryId !== 'string' || !src.deliveryId || typeof src.deliverySeq !== 'number') continue
    rows.push({ state: e.state, fact: e.fact, scope: e.scope, deliveryId: src.deliveryId, deliverySeq: src.deliverySeq })
  }
  return rows
}

/** 返回 moved = 进了新库的（已存 + 待审），skipped = 被闸门拒收 / 重复 / 写失败的。永不抛错 */
export function migrateLegacyBotMemory(partitionDir: string, store: MemoryStore): { moved: number; skipped: number } {
  let moved = 0, skipped = 0
  try {
    if (fs.existsSync(path.join(partitionDir, MARKER))) return { moved, skipped }
    const rows = readLegacy(partitionDir)
    const have = new Set<string>()
    for (const { entry } of store.listEntries()) for (const c of entry.cites ?? []) have.add(c)
    for (const p of store.listPending()) for (const c of p.cites ?? []) have.add(c)
    let complete = true
    for (const r of rows) {
      const cite = `delivery:${r.deliveryId}/${r.deliverySeq}`
      if (have.has(cite)) { skipped++; continue }
      const title = Array.from(r.fact).slice(0, MEMORY_BUDGET.titleChars).join('')
      // 适用范围单独一行、不带中文标签（英文界面直接显示正文；裁定 R14）。已经迁过的旧数据不改写
      const body = r.scope ? `${r.fact}\n[${r.scope}]` : r.fact
      const c = { type: 'project' as const, title, body }
      const approved = r.state === 'approved'
      // 旧已批准 = 用户认可过：直接存（explicit 只放行「敏感词」，密钥照旧整条拒收）。
      // 旧候选 = 没人审过：legacy:true 送进待审（原因 legacy，不算外部内容，出处照带），用户保留时再成条目。
      const ctx = { source: MIGRATION_SOURCE, external: false, explicit: true, ...(approved ? {} : { legacy: true }), scope: { kind: 'bot', projectId: '', botId: '' } as const, cites: [cite] }
      let res = store.addCandidate(c, ctx)
      // 已批准的撞上「和已有条目说法不同」闸时不退回待审（用户早认可了），直接采纳
      if (approved && res.ok && res.route === 'pending' && res.reason === 'conflict') {
        const ap = store.approve(res.id)
        if (ap.ok && ap.entry) res = { ok: true, route: 'saved', slug: ap.entry.slug }
      }
      if (res.ok) { moved++; continue }
      if (res.code === 'daily-full' || res.code === 'pending-full') complete = false
      skipped++
    }
    if (complete) fs.writeFileSync(path.join(partitionDir, MARKER), `${new Date().toISOString()}\n`)
  } catch (e) {
    console.error('[memory] 旧 Bot 经验迁移失败：', e instanceof Error ? e.message : e)
  }
  return { moved, skipped }
}
