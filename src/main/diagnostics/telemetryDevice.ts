// 设备编号（did）的本机存取（2026-12-23）。协议：独立站仓库 docs/客户端设备编号协议.md；接线在 telemetry.ts。
// 只有用户主动加入改进计划才会生成；随机 UUID，不取硬件序列号 / MAC / 账号。零 electron，可直接单测。
//
// 两个文件（都在 userData）：
//   telemetry-device.json      { did, inst, since } —— 有它才算有编号
//   telemetry-device-del.json  ["<旧编号>", …]     —— 用户要求删除、但服务器还没答应的。界面写着「关掉时会删掉这台电脑的数据」，
//                              断网时发一次就算了等于没删，所以留着重发，收到回应才划掉。这里面只有编号，没有别的。
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { writeFileAtomic } from '../atomicFile.ts'
import { firstUsedDay, readBook, today, validDate } from './telemetryLedger.ts'

export interface Device { did: string; inst: string; since: string }

const FILE = 'telemetry-device.json'
const DEL = 'telemetry-device-del.json'
const MAX_PENDING = 20
const isDid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
const isDevice = (v: unknown): v is Device => {
  const d = v as Device | null
  return !!d && typeof d === 'object' && isDid(d.did) && validDate(d.inst) && validDate(d.since)
}
const isPending = (v: unknown): v is string[] => Array.isArray(v) && v.every(isDid)

/** 读不出来一律当没有：宁可少带编号，也不猜一个 */
export function readDevice(userData: string): Device | null {
  try { return readBook(join(userData, FILE), isDevice) ?? null } catch { return null }
}

/** 生成新编号并落盘；写不进去就抛，调用方不许把计划标成已加入 */
export function createDevice(userData: string, now: number): Device {
  const since = today(now)
  const device: Device = { did: randomUUID(), inst: firstUsedDay(userData) ?? since, since }
  writeFileAtomic(join(userData, FILE), JSON.stringify(device))
  return device
}

export function pendingDeletes(userData: string): string[] {
  try { return readBook(join(userData, DEL), isPending) ?? [] } catch { return [] }
}

function writePending(userData: string, list: string[]): void {
  if (list.length) writeFileAtomic(join(userData, DEL), JSON.stringify(list.slice(-MAX_PENDING)))
  else fs.rmSync(join(userData, DEL), { force: true })
}

/** 先记下「这个编号要删」，再删编号文件。中途断电也不会出现「编号没了、删除请求也没了」 */
export function retireDevice(userData: string): string | null {
  const device = readDevice(userData)
  if (device) writePending(userData, [...pendingDeletes(userData).filter((d) => d !== device.did), device.did])
  fs.rmSync(join(userData, FILE), { force: true })
  return device?.did ?? null
}

/** 服务器收到了：划掉这一个 */
export function deleteConfirmed(userData: string, did: string): void {
  writePending(userData, pendingDeletes(userData).filter((d) => d !== did))
}
