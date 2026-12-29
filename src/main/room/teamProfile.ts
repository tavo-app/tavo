// 本机团队称呼：只影响显示，不写入房间账本 / 身份。文件路径由主进程固定注入，不接收渲染层路径。
import fs from 'node:fs'
import path from 'node:path'
import type { RoomProfileSetResult } from '../../shared/roomStatus.ts'
import { stripNameControls } from '../../shared/roomProtocol.ts'

export const NICK_MAX = 24
export interface TeamProfile { nick?: string }

/** 与 cleanName 同一底层清洗规则，但昵称超长必须拒绝，不能静默截断。 */
export function cleanNick(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const nick = stripNameControls(v).trim()
  const n = Array.from(nick).length
  return n >= 1 && n <= NICK_MAX ? nick : null
}
export function loadTeamProfile(file: string): TeamProfile {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const nick = cleanNick((v as Record<string, unknown>).nick)
    return nick ? { nick } : {}
  } catch { return {} }
}
/** 同目录 tmp + rename；任何写失败抛出，不覆盖旧文件。 */
export function saveTeamProfile(file: string, nick: string | null): TeamProfile {
  const clean = nick === null ? null : cleanNick(nick)
  if (nick !== null && clean === null) throw new Error('bad-nick')
  const profile: TeamProfile = clean ? { nick: clean } : {}
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(profile), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* 写失败时 tmp 可能不存在 */ }
    throw e
  }
  return profile
}
export const withHostNick = (room: { name: string }, nick: string | null): { name: string; hostNick?: string } =>
  nick ? { ...room, hostNick: nick } : room

/** 惰性读缓存；只有落盘成功后才更新内存并广播。纯依赖可直接测试，IPC 仍由 guardedHandle 授权。 */
export function createTeamProfile(d: { file(): string; changed(): void }) {
  let cache: TeamProfile | null = null
  const get = (): { nick: string } => ({ nick: (cache ??= loadTeamProfile(d.file())).nick ?? '' })
  const set = (v: unknown): RoomProfileSetResult => {
    if (typeof v !== 'string') return { ok: false, error: 'bad-args' }
    // 仅明确空白表示清空；只有格式控制符不算一个合法称呼，也不偷偷清空旧值。
    const nick = v.trim() === '' ? null : cleanNick(v)
    if (nick === null && v.trim() !== '') return { ok: false, error: 'bad-args' }
    let next: TeamProfile
    try { next = saveTeamProfile(d.file(), nick) } catch { return { ok: false, error: 'store-error' } }
    cache = next
    d.changed()
    return { ok: true, nick: next.nick ?? '' }
  }
  return { get, set }
}
