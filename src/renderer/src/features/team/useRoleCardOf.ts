// 按角色 id 找角色卡，给各处的角色头像用（侧栏会话行、工作栏「协作」页、协作看板）。
// 角色卡 = 存档里的角色 + 插件岗位（插件岗位不进 store，只在渲染层现取现合，见 pluginRoles.ts）。
// 找到之后怎么画头像只有一处规矩：<RoleFace {...roleFaceOf(card)} />（ui/mascot/roleFaceOf.ts）。
import { useMemo } from 'react'
import type { AgentRole } from '../../../../shared/types'
import { useStore } from '../../store'
import { roleCardIndex, usePluginRoles } from './pluginRoles'

/** 一个面板 / 一张列表用一次（别放进每一行里）。返回按 id 查角色卡的函数；查不到 = 没有角色卡，头像是团子脸、团子灰。
 *  `needPlugins`：眼下要找的 id 里有没有插件岗位（`isPluginRoleId`）。没有就不去取插件列表 —— 存档里的角色从 store 就能查到，
 *  取插件列表要主进程扫一遍插件目录，不该让没用到插件岗位的界面白付这一次 */
export function useRoleCardOf(needPlugins: boolean): (roleId: string | undefined | null) => AgentRole | undefined {
  const roles = useStore((s) => s.roles)
  const plugin = usePluginRoles(needPlugins)
  return useMemo(() => {
    const index = roleCardIndex(roles, plugin)
    return (id) => (id ? index.get(id) : undefined)
  }, [roles, plugin])
}
