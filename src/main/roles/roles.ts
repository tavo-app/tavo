import { invalidateSendGlobals } from '../agentChat/roomSendGlobals.ts'
import {applicationHome} from '../appHome.ts'
// Agent 角色：把每次开终端要重复交代的东西固化下来。
//
// 角色不是人设。「你是一个资深架构师」这种提示词是最弱的杠杆——同一个模型给不给
// 这句话，行为差异远小于「你能不能写文件」。真正改变产出的是三样：
//   · 用什么模型 / 什么思考档位
//   · 产出物是什么形状、落在哪
//   · 什么算做完
// 所以一个角色是一份**可执行的配置**，不是一段文案。
//
// 落点：~/.eas/roles.json。内置角色见下方 BUILTIN_ROLES（数量以那个数组为准，别在注释里写死
// —— 这里原先写「7 个」，加了一个之后就一直骗人）。用户可改可加可删（删了内置的能一键恢复）。
// 存档 version 2（2026-09-05）：tools 字段换成 caps/raw，读到 v1 时逐条迁移并在下次 save 时写回。
// 读的时候逐条 sanitize —— 这文件用户和外部工具都能改，一条坏数据不该让整个角色系统失效
// （同 canvasSlice 里 sanitizeCanvas 的思路，那个教训已经付过学费）。
// ⚠️ **反向不兼容**：v2 存档被 0.4.78 及更早版本读到会把 caps 整份丢掉（那版按 v1 清洗且不看
// version）。表现是架构师/测试工程师的写保护、视觉设计师的生图限制静默解除而界面一切正常——回滚旧版前
// 先从 .eas-backup 取回那份存档。
import { guardedHandle } from '../ipcGuard'
import { app } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

import type { AgentRole } from '../../shared/types'
import { patchRoleParameters, type RolePatchResult } from '../../shared/roleParameterPatch.ts'
import { strictRelayRoleRoster,strictTextRoleRoster } from './strictRelayRoleRoster.ts'
import { readRoleRoster, writeRoleRoster } from './roleRosterSnapshot.ts'
import { BUILTIN_ROLES } from './builtinRoles.ts'
import { sanitizeRoles } from './rolesSchema'
import { setRoleNameLookup } from '../git/collabBoard'

// 内置角色数组本体搬去了 builtinRoles.ts（electron-free，供 builtinRoles.test.ts 裸跑）；
// 这里继续 re-export，别处 import { BUILTIN_ROLES } from './roles' 不用改。
export { BUILTIN_ROLES }

const file = (): string => path.join(applicationHome(), '.eas', 'roles.json')

/** Normal registry reads still persist newly added factory roles, keeping backups and ordering. */
function load(): AgentRole[] {
  const { roles, needsWriteback } = readRoleRoster(file())
  if (needsWriteback) {
    try { save(roles) } catch { /* Keep using the in-memory roster; retry on a normal load. */ }
  }
  return roles
}

/** Diagnostics must never migrate the user's old roster or create a backup. */
export function readRolesSnapshot(): AgentRole[] { return readRoleRoster(file()).roles }

export const readTextRolesForPlan=()=>strictTextRoleRoster(file())
export function readRelayRolesForBinding(): AgentRole[] { return strictRelayRoleRoster(file()) }

/** 写盘在 roleRosterSnapshot.ts 的 writeRoleRoster（原子写、留备份、权限不变；2026-12-13 起，`atomicStores.test.ts` 钉着这里不许自己写） */
function save(roles: AgentRole[]): void {
  writeRoleRoster(file(), roles)
}

/** 主进程里要读角色卡的地方用（协作面板 P2b：交活后叫谁 handoffTo）。每次现读，含用户自建角色 */
export function loadRoles(): AgentRole[] {
  return load()
}

export function registerRoleHandlers(): void {
  // 协同板要显示角色名，而 collabBoard.ts 只兜得住内置角色（它 import 的是 builtinRoles）。
  // 把「含用户自建角色」的查询装进去，自建角色在板上才不会退回裸 id。
  // 每次现查而不是快照一份：角色可以在运行期改名/新增（roles:save）。
  setRoleNameLookup(() => Object.fromEntries(load().map((r) => [r.id, r.name])))

  guardedHandle('roles:list', () => load())

  /**
   * 把某个角色的契约落成文件，返回路径。
   *
   * Claude 有 --append-system-prompt-file，用文件比把整段契约塞进命令行强：
   * 命令行里那样会变成一条又长又难读的命令，而且契约里的换行/引号都要转义。
   * （Codex 没有对应的文件参数，那边只能内联，所以会压成单行。）
   */
  guardedHandle('roles:contractFile', (_e, roleId: string): string | null => {
    const role = load().find((r) => r.id === roleId)
    if (!role?.contract.trim()) return null
    try {
      const dir = path.join(app.getPath('userData'), 'role-prompts')
      fs.mkdirSync(dir, { recursive: true })
      // 文件名只用 id，且 id 已被 sanitize 过；再挡一层路径穿越
      const f = path.join(dir, role.id.replace(/[^\w-]/g, '_') + '.txt')
      fs.writeFileSync(f, role.contract)
      return f
    } catch {
      return null
    }
  })

  // Same guarded store as role management. Read, compare and write without yielding:
  // only this role's contract and this CLI's defaults may change.
  guardedHandle('roles:patchParameters', (_e, patch: unknown): RolePatchResult => {
    const roles = load(), result = patchRoleParameters(roles, patch)
    if (!result.ok || result.roles === roles) return result
    try { invalidateSendGlobals(); save(result.roles); return result }
    catch { return { ok: false, reason: 'write' } }
  })

  guardedHandle('roles:save', (_e, roles: unknown) => {
    const clean = sanitizeRoles({ roles })
    if (!clean.length) return { ok: false, error: '没有有效角色，拒绝写入' }
    try {
      invalidateSendGlobals()
      save(clean)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    return { ok: true, roles: clean }
  })

  /** 恢复内置角色：用户自建的保留，同 id 的内置项覆盖回原样 */
  guardedHandle('roles:reset', () => {
    const cur = load()
    const builtinIds = new Set(BUILTIN_ROLES.map((r) => r.id))
    const mine = cur.filter((r) => !builtinIds.has(r.id))
    const next = [...BUILTIN_ROLES.map((r) => ({ ...r, builtin: true })), ...mine]
    try {
      invalidateSendGlobals()
      save(next)
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    return { ok: true, roles: next }
  })
}
