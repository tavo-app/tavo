import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_GRANT_MINUTES = 30
export const MAX_GRANT_MINUTES = 240
const FILE = 'foreground.grant'

/** 实例登记 / 授权的公共目录（B6 的登记册也放这里） */
export function instancesDir(): string {
  return path.join(os.userInfo().homedir, '.eas-instances')
}

interface Opts { dir?: string; now?: number }

/** 授权的到期时刻（毫秒）；没有 / 过期 / 坏文件都返回 null，从不抛 */
export function readForegroundGrant(o: Opts = {}): number | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(o.dir ?? instancesDir(), FILE), 'utf8')) as { until?: unknown }
    const until = typeof raw.until === 'number' && Number.isFinite(raw.until) ? raw.until : null
    return until !== null && until > (o.now ?? Date.now()) ? until : null
  } catch { return null }
}

/** 写授权，返回到期时刻。分钟数夹在 [1, 240]；不是数字用默认值——不会写出永不过期的授权 */
export function writeForegroundGrant(o: Opts & { minutes?: number } = {}): number {
  const dir = o.dir ?? instancesDir()
  const m = typeof o.minutes === 'number' && Number.isFinite(o.minutes) ? Math.min(MAX_GRANT_MINUTES, Math.max(1, Math.floor(o.minutes))) : DEFAULT_GRANT_MINUTES
  const until = (o.now ?? Date.now()) + m * 60_000
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ until, grantedAt: o.now ?? Date.now() }))
  return until
}

export function clearForegroundGrant(o: { dir?: string } = {}): void {
  try { fs.rmSync(path.join(o.dir ?? instancesDir(), FILE), { force: true }) } catch { /* 没有就算了 */ }
}
