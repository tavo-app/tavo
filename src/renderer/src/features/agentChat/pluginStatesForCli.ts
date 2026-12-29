// 界面上那份插件状态按 agent 补实话（P2c-2 任务 9，纯函数）。
// 新加的 agent（ACP）只有名单内的 16 个插件可用（shared/acpPlugins.ts 的 pluginUsableByAgent），名单外的接不上（P2b 任务 3b / P2e，主进程 session.ts 的 pluginScopeOf）。主进程会报「接不了」，
// 可空态还没有会话、会话刚起来时第一份状态也还没到——这两段时间界面手里是空的，照原样画就是「正常」的绿徽标。
// 空态（AgentChatView）、对话工具栏（ChatToolbar）、侧面板的 ⋯ 菜单（经 DockActivityContext）都先过它。
// 判据是 pluginUsableByAgent（@ 里的插件行、主进程「就地接上」的闸门也用它；中途接另外看 ATTACH_VERIFIED_CLIS），别在别处按 agent id 另判。
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { pluginUsableByAgent } from '../../../../shared/acpPlugins.ts'
import { isBuiltinAgentId } from '../../../../shared/agentIds.ts'
import type { ChatPluginState } from '../../../../shared/chatPlugin.ts'

/** 插件那几句话说的是哪家：平时就是选中的那家（原样返回）。会话还活着、钉着的那家却不在名单里了（实验开关关掉、目录里去掉），界面的 selected 会落到别家，
 *  可在跑的仍是钉着的那家——照它判接不接得了、点它的名，不然会说成「Claude Code 的对话接不了插件」。
 *  **名单还没读回来（clis 是 null）也先按钉着的那家**：重启 / 换布局后 selected 要等名单，等的这段时间面板已经能点了，不判就把话发给接不了的那家。
 *  只有还没会话、用户又亲手改选过别家的时候听 selected（改选不写回 pane） */
export function pluginAgentOf(o: { clis: readonly { id: string }[] | null; selected: { id: string; displayName: string } | null; pinned?: string; live: boolean }): { id: string; displayName: string } | undefined {
  const { clis, selected, pinned, live } = o
  if (pinned && pinned !== selected?.id && (clis ? live && !clis.some((c) => c.id === pinned) : live || !selected)) return { id: pinned, displayName: agentDisplayName(pinned) }
  return selected ?? undefined
}

/** 接得上插件的（内置三家）、还没选定 agent、一个插件都没接：**原样返回同一个引用**——徽标条与工具栏拿它当 useMemo 依赖，换引用就是每次都重算 */
export function pluginStatesForCli(cliId: string | undefined, pluginIds: readonly string[], states: readonly ChatPluginState[]): readonly ChatPluginState[] {
  if (!cliId || !pluginIds.length || isBuiltinAgentId(cliId)) return states // 内置三家；新 agent 进了 ATTACH_VERIFIED_CLIS 也照样逐个按名单判
  return pluginIds.flatMap((id): ChatPluginState[] => {
    const had = states.find((s) => s.id === id)
    // 名单内的新 agent 插件：状态照主进程报的；还没报过（空态 / 首份状态未到）也照原样——不补一条，和内置三家一样当「正常」，
    // 不然 docked 面板在这段时间会把 chat.send 拒掉
    if (pluginUsableByAgent(cliId, id)) return had ? [had] : []
    // 名单外：已卸载 / 已停用（用户先要处理的是那个）与主进程已经报过的「接不了」照留；「正常」与没报过的改成「接不了」，专线也去掉（什么都没接上，谈不上专线）
    return [had && had.status !== 'selected' ? had : { id, name: had?.name ?? id, status: 'unsupported', note: '' }]
  })
}
