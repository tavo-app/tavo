// One role-file decoder for the ordinary registry and read-only diagnostics. New builtins
// are appended in the same order; whether to persist that migration belongs to the caller.
import fs from 'node:fs'
import path from 'node:path'
import type { AgentRole } from '../../shared/types'
import { writeFileAtomic } from '../atomicFile.ts'
import { BUILTIN_ROLES } from './builtinRoles.ts'
import { upgradeBuiltinRole } from './roleFactoryUpgrade.ts'
import { ROLES_FILE_VERSION, sanitizeRoles } from './rolesSchema.ts'

/**
 * 写名册（roles.ts 的 save 只转到这里；2026-12-13 从 roles.ts 挪来并改成原子写，零 electron 所以能做行为测试）。
 * 以前直接 fs.writeFileSync 覆盖：写到一半崩溃 / 断电，roles.json 剩半截 → 下次 readRoleRoster 读不懂、回到出厂角色，
 * 用户再保存一次就拿出厂名册把自己建的角色全盖掉。现在同目录临时文件 → fsync → rename，要么是旧的整份，要么是新的整份。
 * 其余和以前逐条相同：目录不在会建；覆盖前留一份 `.eas-backup`（备份失败不阻断）；内容是两格缩进的 JSON 加换行；
 * 文件权限不变（已有文件沿用它的，新文件是普通文件的默认权限——atomicFile 默认的 0600 是给 userData 里的存档用的，这份在 ~/.eas 下，不收紧）。
 * `o.rename` 只给测试注入「最后一步失败」。
 */
export function writeRoleRoster(file: string, roles: AgentRole[], o: { rename?: (from: string, to: string) => void } = {}): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  let mode = 0o666 // 新文件：和 fs.writeFileSync 新建时一样，再过 umask
  let existed = false
  try {
    mode = fs.statSync(file).mode & 0o777
    existed = true
  } catch { /* 还没有这份文件 */ }
  if (existed) {
    try {
      fs.copyFileSync(file, file + '.eas-backup')
    } catch {
      /* 备份失败不阻断 */
    }
  }
  writeFileAtomic(file, JSON.stringify({ version: ROLES_FILE_VERSION, roles }, null, 2) + '\n', { mode, rename: o.rename })
  // 临时文件的权限过了 umask，可能比原文件少几位（比如原来 0664）；补回去，保持「覆盖写不改权限」
  if (existed) {
    try {
      if ((fs.statSync(file).mode & 0o777) !== mode) fs.chmodSync(file, mode)
    } catch { /* 补不回去不影响内容 */ }
  }
}

export function readRoleRoster(file: string): { roles: AgentRole[]; needsWriteback: boolean } {
  try {
    const parsed = sanitizeRoles(JSON.parse(fs.readFileSync(file, 'utf8')))
    if (parsed.length) {
      const saved = parsed.map(r => upgradeBuiltinRole(r, BUILTIN_ROLES))
      const have = new Set(saved.map(r => r.id))
      const missing = BUILTIN_ROLES.filter(r => !have.has(r.id)).map(r => ({ ...r, builtin: true }))
      return { roles: [...saved, ...missing], needsWriteback: missing.length > 0 }
    }
  } catch { /* First run or unreadable file: same in-memory factory fallback as the normal loader. */ }
  return { roles: BUILTIN_ROLES.map(r => ({ ...r, builtin: true })), needsWriteback: false }
}
