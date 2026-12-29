// 本机卡片位置侧文件 userData/teamspace-layout.json：{ spaceId: { cardId: {x,y} } }。
// **只存位置，不存内容**：别人的卡片内容绝不落盘到参与者本机。坐标是该空间世界坐标，与 spaceViewports 同一坐标系。
import fs from 'node:fs'
import path from 'node:path'

import { SPACE_FILE_RE } from './roomStore.ts'

export type Pos = { x: number; y: number }
export type LayoutMap = Record<string, Record<string, Pos>>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const posOk = (p: unknown): p is Pos => isObj(p) && Number.isFinite(p.x) && Number.isFinite(p.y)
const idOk = (s: string): boolean => s.length >= 1 && s.length <= 64

export function loadLayout(file: string): LayoutMap {
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return {} }
  if (!isObj(raw)) return {}
  const out: LayoutMap = {}
  for (const [sid, cards] of Object.entries(raw)) {
    if (!SPACE_FILE_RE.test(sid) || !isObj(cards)) continue
    const m: Record<string, Pos> = {}
    for (const [cid, p] of Object.entries(cards)) if (idOk(cid) && posOk(p)) m[cid] = { x: p.x, y: p.y }
    if (Object.keys(m).length) out[sid] = m
  }
  return out
}

export function saveLayout(file: string, m: LayoutMap): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(m, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* ignore */ }
    throw e
  }
}

export function putPositions(m: LayoutMap, spaceId: string, pos: Record<string, Pos>): LayoutMap {
  if (!SPACE_FILE_RE.test(spaceId)) return m
  const add: Record<string, Pos> = {}
  for (const [cid, p] of Object.entries(pos)) if (idOk(cid) && posOk(p)) add[cid] = { x: p.x, y: p.y }
  if (!Object.keys(add).length) return m
  return { ...m, [spaceId]: { ...(m[spaceId] ?? {}), ...add } }
}

export function pruneSpace(m: LayoutMap, spaceId: string, aliveIds: readonly string[]): LayoutMap {
  const cur = m[spaceId]
  if (!cur) return m
  const alive = new Set(aliveIds)
  const kept = Object.fromEntries(Object.entries(cur).filter(([id]) => alive.has(id)))
  if (Object.keys(kept).length === Object.keys(cur).length) return m
  const { [spaceId]: _old, ...rest } = m
  return Object.keys(kept).length ? { ...rest, [spaceId]: kept } : rest
}

export function dropSpace(m: LayoutMap, spaceId: string): LayoutMap {
  if (!(spaceId in m)) return m
  const { [spaceId]: _gone, ...rest } = m
  return rest
}

/** 只保留存活空间的位置（Task 5 启动对账用）：不在 aliveSpaceIds 里的空间整体丢掉；没丢任何东西时返回同一对象 */
export function reconcileLayout(m: LayoutMap, aliveSpaceIds: readonly string[]): LayoutMap {
  const alive = new Set(aliveSpaceIds)
  const keys = Object.keys(m)
  if (keys.every((k) => alive.has(k))) return m
  return Object.fromEntries(keys.filter((k) => alive.has(k)).map((k) => [k, m[k]]))
}
