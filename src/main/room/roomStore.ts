// 房主侧房间状态落盘。照 phone/store.ts 的范式：逐条校验、坏数据整条丢、待批不落盘。
// 本模块不 import electron：目录由调用方传入，测试可用临时目录。
//
// 每个空间一个文件 <spaceId>.json。落盘内容只有 spaceId / roomId / name / createdAt / closed / invites / peers。
// pending / handshakes / events / seq 一律不落盘（短命数据，跨重启无意义）；
// epoch 由调用方在每次启动时传入新值。
//
// **唯一的敏感明文是邀请 secret**：房主要靠它验 HMAC 加入证明，只能明文留着，
// 所以文件权限 0600、目录 0700。参与者 token 只存 sha256，不可反推。
// **文件不存在 = 没开过房间**：loadRoom 返回 null，绝不创建文件或目录。
import fs from 'node:fs'
import path from 'node:path'

import { emptyRoom, type InviteRec, type PeerRec, type RoomState } from './roomCore.ts'

/** spaceId 进文件名前的白名单（防路径穿越）；P0 遗留的 room.json 不匹配，直接被忽略 */
export const SPACE_FILE_RE = /^(default|sp-[0-9a-f]{8})$/
const fileOf = (dir: string, spaceId: string): string => {
  if (typeof spaceId !== 'string' || !SPACE_FILE_RE.test(spaceId)) throw new Error('bad-space-id')
  return path.join(dir, `${spaceId}.json`)
}
const HEX64 = /^[0-9a-f]{64}$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function validInvite(v: unknown): v is InviteRec {
  if (!isObj(v)) return false
  return typeof v.id === 'string' && typeof v.secret === 'string' && typeof v.createdAt === 'number' &&
    typeof v.bad === 'number' && typeof v.used === 'boolean' && typeof v.voided === 'boolean'
}

function validPeer(v: unknown): v is PeerRec {
  if (!isObj(v)) return false
  return typeof v.id === 'string' && typeof v.name === 'string' && (v.role === 'viewer' || v.role === 'collab') &&
    typeof v.tokenHash === 'string' && HEX64.test(v.tokenHash) &&
    typeof v.joinedAt === 'number' && typeof v.lastSeenAt === 'number' &&
    (v.revoked === undefined || typeof v.revoked === 'boolean')
}

/** 读。文件不存在 / 不是对象 / 缺基础字段 → null。不创建任何文件。 */
export function loadRoom(dir: string, spaceId: string, epoch: string): RoomState | null {
  const file = fileOf(dir, spaceId)
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!isObj(raw)) return null
  if (typeof raw.roomId !== 'string' || typeof raw.name !== 'string' || typeof raw.createdAt !== 'number') return null
  return {
    ...emptyRoom(spaceId, raw.roomId, raw.name, raw.createdAt, epoch),
    closed: raw.closed === true,
    invites: Array.isArray(raw.invites) ? raw.invites.filter(validInvite) : [],
    peers: Array.isArray(raw.peers) ? raw.peers.filter(validPeer) : []
  }
}

/** 写。原子：同目录 tmp（0600）写完 rename；目录缺失时以 0700 创建。 */
export function saveRoom(dir: string, s: RoomState): void {
  const file = fileOf(dir, s.spaceId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  const body = JSON.stringify(
    { spaceId: s.spaceId, roomId: s.roomId, name: s.name, createdAt: s.createdAt, closed: s.closed, invites: s.invites, peers: s.peers },
    null, 2
  )
  try {
    fs.writeFileSync(tmp, body, { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* tmp 可能没建出来 */ }
    throw e
  }
}

/** 列出盘上有房间文件的空间 id；只认 SPACE_FILE_RE 匹配的 *.json（不列 room.json / *.tmp） */
export function listRoomSpaceIds(dir: string): string[] {
  let names: string[]
  try { names = fs.readdirSync(dir) } catch { return [] }
  return names.filter((n) => n.endsWith('.json') && SPACE_FILE_RE.test(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort()
}

/** 读不出来的房间文件挪到一边：`<spaceId>.json.bad-<now>`（listRoomSpaceIds 不认它，之后不会再被加载）。
 *  不删：里面可能还有能人工救回的邀请 / 名单。返回新路径 */
export function quarantineRoomFile(dir: string, spaceId: string, now: number): string {
  const file = fileOf(dir, spaceId)
  const dest = `${file}.bad-${now}`
  fs.renameSync(file, dest)
  return dest
}

/** 删某空间的房间文件；文件本来就不在不算错 */
export function removeRoomFile(dir: string, spaceId: string): void {
  try { fs.unlinkSync(fileOf(dir, spaceId)) } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}
