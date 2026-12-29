// 输入框上沿插件徽标的视图模型（P2，spec 7.5 / 7.8）：纯函数，组件（PluginBadgeBar.tsx）只负责画。
// 不 import store / window（node --test 直接加载，见 agentPanePersist.ts 文件头），对 layout / shared 只用类型或带 .ts 后缀的纯模块。
import type { ChatPluginState, ChatPluginStatus } from '../../../../shared/chatPlugin'
import type { PluginInfo } from '../../../../shared/types'
import type { DockState } from '../../layout'
import { dockPanelOf } from './pluginDock.ts'
// 工具 → 插件的判定 2026-10-22 挪到 src/shared/pluginTools.ts（主进程整理手机视图也要用），这里转出给原调用方
import { execPluginId, pluginOfTool, runningPluginIds, type ToolOwner } from '../../../../shared/pluginTools.ts'
export { execPluginId, pluginOfTool, runningPluginIds, type ToolOwner }

/** 接到第几个起在徽标条尾部提示「工具较多，回答会变慢、更费 token」（D1） */
export const D1_THRESHOLD = 4
export type BadgeAction = 'open' | 'close' | 'move' | 'dockBack' | 'remove'
export interface PluginBadge {
  id: string
  /** 清单的 displayName（主进程按界面语言给的本地化名）；清单里找不到（已卸载）就是插件 id */
  name: string
  /** 清单的 name（不随语言变）：徽标据此画插件自己的 logo（自家 logo / 品牌 logo），认不出才退回品牌色块 */
  pluginName?: string
  /** Eas-Term 体系的插件及它自带的图标：没指定 logo 的徽标也统一成自家风格（PluginLogo 的 eas） */
  eas?: boolean
  iconDataUrl?: string
  brandColor?: string
  /** 会话没起来时缺失的插件也标 missing（按清单） */
  status: ChatPluginStatus
  /** tab 在侧面板页签里；closed 页签关着（含「移到画布、但画布上那个节点已被关掉」）；moved 在画布上另开着；none 没有可停靠面板（只接工具 / 系统插件） */
  panel: 'tab' | 'closed' | 'moved' | 'none'
  tone: 'ok' | 'run' | 'error'
  faded: boolean
  actions: BadgeAction[]
}

/** movedOnCanvas：画布上确实存在、props.dockOf === 本对话 leafId 的插件面板节点所属插件（Task 13 才有这类节点，之前传空集合）。
 *  dock.moved 里有但画布上没有节点的按「关着」处理（用户在画布上 × 掉了它）。 */
export function pluginBadges(ids: readonly string[], infos: readonly PluginInfo[], statuses: readonly ChatPluginState[],
    dock: DockState | undefined, running: ReadonlySet<string>, movedOnCanvas: ReadonlySet<string>): PluginBadge[] {
  return ids.map((id) => {
    const info = infos.find((p) => p.id === id)
    const reported = statuses.find((s) => s.id === id)?.status
    // 缺失 / 停用以当前清单为准（会话报的可能是旧的，插件之后装回 / 启用了就不再算坏）；撞名 / 配置无效 / 这家 agent 不接插件（unsupported，
    // 第三方 ACP 会话，P2b 任务 3b）/ 角色不接（role，P2e）只有装配知道，照会话报的（与主进程 chatPluginStates 同一口径）
    const status: ChatPluginStatus = !info ? 'missing' : info.enabled === false ? 'disabled'
      : reported === 'conflict' || reported === 'invalid' || reported === 'unsupported' || reported === 'role' ? reported : 'selected'
    const broken = status !== 'selected'
    const hasPanel = !!info && userPanelOf(info)
    const panel: PluginBadge['panel'] = !hasPanel ? 'none'
      : dock?.moved.includes(id) ? (movedOnCanvas.has(id) ? 'moved' : 'closed')
      : dock?.closed.includes(id) ? 'closed' : 'tab'
    // 坏插件（卸载 / 停用 / 没装上）只给移除；「这家 agent 接不了」不是插件坏了：面板在侧面板里照常能用，面板的几项照给（P2c-2 任务 9）
    const actions: BadgeAction[] = broken && status !== 'unsupported' ? ['remove'] : [
      ...(hasPanel ? ['open' as const] : []),
      ...(panel === 'tab' ? ['close' as const] : []),
      ...(hasPanel && panel !== 'moved' ? ['move' as const] : []),
      ...(panel === 'moved' ? ['dockBack' as const] : []),
      'remove' as const
    ]
    return { id, name: info?.displayName ?? id, ...(info?.name ? { pluginName: info.name } : {}), ...(info?.cli === 'eas' ? { eas: true, ...(info.iconDataUrl ? { iconDataUrl: info.iconDataUrl } : {}) } : {}), ...(info?.brandColor ? { brandColor: info.brandColor } : {}), status, panel,
      tone: broken ? 'error' : running.has(id) ? 'run' : 'ok', faded: panel === 'closed', actions }
  })
}
export function barBadges(all: readonly PluginBadge[]): PluginBadge[] { return all.filter((b) => b.panel !== 'tab' || b.status === 'unsupported' || b.status === 'role') }
/** 有没有可停靠的用户面板——停用的也算（为了标红「已停用」时仍知道它原本有面板），所以这里不看 enabled */
function userPanelOf(info: PluginInfo): boolean { return dockPanelOf({ ...info, enabled: true }) !== null }
