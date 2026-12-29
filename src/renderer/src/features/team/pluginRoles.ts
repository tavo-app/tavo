// 插件岗位（协作面板 P3 T35）：插件清单里声明的 teamRoles，在协作这一侧当成只读的角色卡用。
//
// **不并进 store 的 roles**：那份会被存盘（角色管理里改的就是它），插件岗位并进去就会被当成用户自建角色写进 roles.json，
// 插件卸了还留着一张死卡。所以只在用到的地方现取现合（专家库、加下级、批次确认卡、team_spawn）。
// id 记成 `plugin:<插件 id>:<岗位 id>`（插件 id 自己带冒号，如 eas:video-studio，按最后一个冒号拆）。
// 派这个岗位的成员起会话时自带这个插件（pluginIds），CLI 用岗位写的那家（没写照常挑）。

import { useEffect, useState } from 'react'
import type { AgentRole, PluginInfo } from '../../../../shared/types'

const PREFIX = 'plugin:'

export const pluginRoleId = (pluginId: string, roleId: string): string => `${PREFIX}${pluginId}:${roleId}`

export const isPluginRoleId = (id: string | undefined): id is string => !!id && id.startsWith(PREFIX)

export function parsePluginRoleId(id: string): { pluginId: string; roleId: string } | null {
  if (!isPluginRoleId(id)) return null
  const rest = id.slice(PREFIX.length)
  const i = rest.lastIndexOf(':')
  return i > 0 && i < rest.length - 1 ? { pluginId: rest.slice(0, i), roleId: rest.slice(i + 1) } : null
}

/** 装着且启用的插件里声明的岗位 → 只读角色卡（plugin 字段标出来自哪个插件，编辑器与存盘都不认它） */
export function rolesFromPlugins(infos: readonly PluginInfo[]): AgentRole[] {
  return infos
    .filter((p) => p.enabled !== false && p.teamRoles?.length)
    .flatMap((p) => p.teamRoles!.map((r): AgentRole => ({
      id: pluginRoleId(p.id, r.id),
      name: r.name,
      desc: r.desc ?? '',
      when: r.when,
      group: 'output',
      color: p.brandColor ?? '#94a3b8',
      kind: r.cli ?? 'auto',
      contract: '',
      plugin: { id: p.id, name: p.displayName }
    })))
}

/** 存档里的角色 + 插件岗位，并成一张按 id 查的表（各处的角色头像按它找角色卡，见 useRoleCardOf.ts）。
 *  同一个 id 两边都有时认存档里的：插件岗位的 id 带 plugin: 前缀，正常不会撞，撞了也不让插件顶掉用户自己的角色 */
export function roleCardIndex(roles: readonly AgentRole[], pluginRoles: readonly AgentRole[]): Map<string, AgentRole> {
  return new Map([...pluginRoles, ...roles].map((r) => [r.id, r]))
}

const NO_ROLES: AgentRole[] = []

/** 现取插件列表里的岗位；插件装卸 / 启停时跟着变。
 *  `enabled` 为假时**不取**：不向主进程要插件列表、不挂监听，返回同一个空数组。给「多数时候用不着」的使用处用 ——
 *  侧栏、工作栏、协作看板按 id 找角色卡画头像，只有真出现了插件岗位才需要这份列表；
 *  主进程每答一次都要扫一遍插件目录、读图标，侧栏又是常驻的（每切一次项目就多一次）。专家库这类一直要列出来的地方不传，照旧 */
export function usePluginRoles(enabled = true): AgentRole[] {
  const [roles, setRoles] = useState<AgentRole[]>(NO_ROLES)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const load = (): void => { void window.api.plugins.list().then((l) => { if (live) setRoles(rolesFromPlugins(l)) }).catch(() => undefined) }
    load()
    const off = window.api.plugins.onChanged(load)
    return () => { live = false; off() }
  }, [enabled])
  return enabled ? roles : NO_ROLES
}

/** team_spawn 里用（非组件）：现取一次 */
export async function loadPluginRoles(): Promise<AgentRole[]> {
  return rolesFromPlugins(await window.api.plugins.list().catch(() => [] as PluginInfo[]))
}
