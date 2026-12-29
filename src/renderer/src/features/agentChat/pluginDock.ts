// 对 shared/types 与 layout 只 import type：node --test 加载不了 store 链。
import type { PluginInfo } from '../../../../shared/types'
import type { DockState } from '../../layout'
import { userPanels } from '../../../../shared/pluginPanelSurface.ts'

/** PluginInfo 的子集（只取判断要用的字段，测试里不必造整份清单） */
type DockPlugin = { enabled?: boolean; system?: boolean; panels?: readonly { id: string; hidden?: boolean; autoOpen?: boolean }[] }

/** 要停靠的面板 id（P2：有用户面板就停靠，不再要求 focus；系统插件不停靠——执行清单另有固定页签，Task 14）。
 *  选面板与「旁开」一致（autoOpenPanel.ts openPanelAt）：autoOpen 的优先，否则第一个用户面板。不停靠返回 null */
export function dockPanelOf(plugin: DockPlugin | undefined): string | null {
  if (!plugin || plugin.enabled === false || plugin.system) return null
  const panels = userPanels(plugin.panels)
  return (panels.find((p) => p.autoOpen) ?? panels[0])?.id ?? null
}

/** 侧面板的一个页签（一个插件一个）。iconDataUrl：插件图标（plugins:list 解码好的 data URL），供展示端使用 */
export interface DockTab { id: string; name: string; panelId: string; broken: boolean; brandColor?: string; iconDataUrl?: string }

/** 页签 = 已接插件里有用户面板、没关、没移到画布的（按接入顺序）；停用的也出页签但 broken（标红 + 从对话移除）；缺失的不出页签（只在徽标上标红）。
 *  移走的不区分「画布上节点还在」与「节点已被关掉」两种——都不出页签，只有徽标区分（控制方裁决 2，所以没有 movedOnCanvas 参数）。 */
export function dockTabsOf(infos: readonly PluginInfo[], pluginIds: readonly string[], dock: DockState | undefined): DockTab[] {
  const tabs: DockTab[] = []
  for (const id of pluginIds) {
    const info = infos.find((p) => p.id === id)
    if (!info) continue
    // 停用的插件 dockPanelOf 返回 null；页签仍要出（broken），所以按「假如启用」选面板
    const panelId = dockPanelOf({ ...info, enabled: true })
    if (!panelId) continue
    if (dock?.closed.includes(id) || dock?.moved.includes(id)) continue
    tabs.push({ id, name: info.displayName, panelId, broken: info.enabled === false, ...(info.brandColor ? { brandColor: info.brandColor } : {}), ...(info.iconDataUrl ? { iconDataUrl: info.iconDataUrl } : {}) })
  }
  return tabs
}

/** 侧面板出现（范围裁决 7）：接着 ≥1 个「有用户面板、已启用、非 system」的插件——页签全关也可从聊天重新打开 */
export function sidePanelPresent(infos: readonly PluginInfo[], pluginIds: readonly string[]): boolean {
  return pluginIds.some((id) => dockPanelOf(infos.find((p) => p.id === id)) !== null)
}

/** 单页切换的一段 */
export interface DockSegment { id: string; label: string; title: string }

/** 单页切换：对话 | （清单）| 各页签。label 可能被 CSS 截断，title 永远是全名 */
export function segmentsOf(tabs: readonly DockTab[], labels: { chat: string; plan?: string }): DockSegment[] {
  return [
    { id: 'chat', label: labels.chat, title: labels.chat },
    ...(labels.plan ? [{ id: 'plan', label: labels.plan, title: labels.plan }] : []),
    ...tabs.map((t) => ({ id: t.id, label: t.name, title: t.name }))
  ]
}
