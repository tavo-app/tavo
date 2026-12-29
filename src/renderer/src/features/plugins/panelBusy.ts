// 插件面板「我在忙」（2026-10-19）：面板发通知 `eas/panel.busy { busy, label? }`，宿主记在这里；
// 关闭面板 / 移到画布 / 收回 / 从对话移除 / 关掉或删除画布上的面板节点、折叠 Frame / 从画布切走 / 切空间（busyCanvasPanels）、
// 关市场抽屉弹窗之前查它，忙就先确认——这些动作都会卸载面板 iframe，
// 面板里正在跑的事会被打断（视频导演台在面板里渲染导出，关掉就白跑了）。宿主自己看不见面板内部，只能靠面板说。
// 只在渲染层、不落盘：面板卸载 / 进程退出 / 换会话即清（PluginPanel 负责）。纯模块，不 import store / React，node --test 直接测。
// 握手能力位 `experimental.eas.panelBusy`（appsProtocol.initializeResult）：面板据此判断宿主认不认这条通知。

export const PANEL_BUSY_NOTIFICATION = 'eas/panel.busy'
/** label 是第三方插件写的、会摆进宿主确认框的字：只收纯文本，限长 */
export const PANEL_BUSY_LABEL_MAX = 40

export interface PanelBusy { label?: string }

/** 解析面板发来的参数：busy 必须是布尔，否则整条不认（返回 null）。label 去控制 / 不可见字符、合并空白、按码点截断 */
export function panelBusyOf(params: unknown): { busy: boolean; label?: string } | null {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null
  const p = params as { busy?: unknown; label?: unknown }
  if (typeof p.busy !== 'boolean') return null
  if (!p.busy) return { busy: false }
  const raw = typeof p.label === 'string' ? p.label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim() : ''
  const chars = [...raw]
  const label = chars.length > PANEL_BUSY_LABEL_MAX ? chars.slice(0, PANEL_BUSY_LABEL_MAX - 1).join('') + '…' : raw
  return label ? { busy: true, label } : { busy: true }
}

/** 停靠在对话侧面板里的面板按「对话 leafId + 插件」认（页签和徽标菜单只知道这两样），画布上的面板节点按节点 id 认；
 *  两样都没有的（插件市场抽屉的弹窗）按插件认，别都落到同一个 `node:` 上互相覆盖（关弹窗时 PluginDrawerPopup 按它查，在弹窗里出确认条） */
export function panelBusyKey(where: { dockLeafId?: string; nodeId?: string; pluginId: string }): string {
  return where.dockLeafId ? `dock:${where.dockLeafId}:${where.pluginId}` : where.nodeId ? `node:${where.nodeId}` : `popup:${where.pluginId}`
}

const busy = new Map<string, PanelBusy>()

export function setPanelBusy(key: string, value: PanelBusy | null): void {
  if (value) busy.set(key, value)
  else busy.delete(key)
}

export function panelBusy(key: string): PanelBusy | undefined {
  return busy.get(key)
}

/** 画布节点的最小形状（只取判断要用的字段；不 import store 类型链，node --test 直接测） */
type BusyScanFrame = { id: string; nodes: readonly { id: string; name?: string; component?: { type: string; props?: Record<string, unknown> } }[] }

/** 画布上正在报忙的插件面板节点。忙碌记录只有挂着的面板才有（卸载即清），所以扫全部 Frame 就等于扫「当前挂着的」；
 *  frameIds 给了只看这些 Frame（折叠某个 Frame 用）。名字取节点名（与标题栏一致），没有再退回插件 id */
export function busyCanvasPanels(frames: readonly BusyScanFrame[], frameIds?: readonly string[]): { key: string; name: string; label?: string }[] {
  const out: { key: string; name: string; label?: string }[] = []
  for (const f of frames) {
    if (frameIds && !frameIds.includes(f.id)) continue
    for (const n of f.nodes) {
      const pluginId = n.component?.type === 'plugin-panel' ? n.component.props?.pluginId : undefined
      if (typeof pluginId !== 'string') continue
      const key = panelBusyKey({ nodeId: n.id, pluginId })
      const b = busy.get(key)
      if (b) out.push({ key, name: n.name || pluginId, ...(b.label ? { label: b.label } : {}) })
    }
  }
  return out
}
