// 房主侧卡片落盘：<spaceId>.cards.json，紧挨房间文件。照 roomStore.ts 的范式（原子写 / 0600 / 目录 0700）。
// 注意：roomStore.listRoomSpaceIds 只认 SPACE_FILE_RE 匹配的 <id>.json，`<id>.cards.json` 不匹配、不会被当成房间。
// **读不出来绝不覆盖**：loadCards 返回 'unreadable'，调用方据此拒绝写入（store-error）。
import fs from 'node:fs'
import path from 'node:path'

import { sanitizeCard } from '../../shared/roomCards.ts'
import { emptyCards, toDisk, type CardsState } from './cardsCore.ts'
import { SPACE_FILE_RE } from './roomStore.ts'

const fileOf = (dir: string, spaceId: string): string => {
  if (typeof spaceId !== 'string' || !SPACE_FILE_RE.test(spaceId)) throw new Error('bad-space-id')
  return path.join(dir, `${spaceId}.cards.json`)
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0)

export function loadCards(dir: string, spaceId: string): CardsState | null | 'unreadable' {
  const file = fileOf(dir, spaceId)
  let text: string
  try { text = fs.readFileSync(file, 'utf8') } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable'
  }
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return 'unreadable' }
  if (!isObj(raw) || !Array.isArray(raw.cards)) return 'unreadable'
  const cards = raw.cards.map(sanitizeCard).filter((c): c is NonNullable<typeof c> => c !== null)
  const removed = (Array.isArray(raw.removed) ? raw.removed : [])
    .filter((r): r is { id: string; rev: number } => isObj(r) && typeof r.id === 'string' && r.id.length <= 64 && typeof r.rev === 'number' && Number.isInteger(r.rev))
  const rev = Math.max(int(raw.rev), ...cards.map((c) => c.rev), ...removed.map((r) => r.rev))
  return { ...emptyCards(), rev, floor: int(raw.floor), cards, removed }
}

export function saveCards(dir: string, spaceId: string, s: CardsState): void {
  const file = fileOf(dir, spaceId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(toDisk(s), null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* tmp 可能没建出来 */ }
    throw e
  }
}

export function removeCardsFile(dir: string, spaceId: string): void {
  try { fs.unlinkSync(fileOf(dir, spaceId)) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}
