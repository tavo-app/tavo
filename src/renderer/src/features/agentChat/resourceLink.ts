/** 事件与历史文件都视为不可信；入口处再次验证，不依赖 adapter 已过滤。 */
export function externalResourceUrl(uri: string): string | null {
  try {
    const url = new URL(uri)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}
/** 本机图片链接：CLI 自己看过、但宿主没读进对话的那张图，主进程在执行行上留的入口（main/chatImages/viewedImage.ts）。
 *  只认 `file:`、指向本机、名字是图片的。这里只决定画不画成可点的链接；点了之后放不放行由主进程再判一遍
 *  （chatImages:openViewed：只放行图片名字的普通文件，交给系统的看图程序）——别在渲染层自己去打开它。 */
export function localImageLink(uri: string): boolean {
  try {
    const url = new URL(uri)
    return url.protocol === 'file:' && (!url.hostname || url.hostname === 'localhost') && /\.(png|jpe?g|gif|webp)$/i.test(decodeURIComponent(url.pathname))
  } catch { return false }
}
import type { PluginInfo } from '../../../../shared/types.ts'
import { userPanels } from '../../../../shared/pluginPanelSurface.ts'

/** 只选择本会话已接插件声明过的面板（P2：任何一个已接插件）；不把工具返回的任意 URI 当作可执行页面。 */
export function resourcePanel(uri: string, pluginIds: readonly string[], plugins: PluginInfo[]) {
  if (!uri.startsWith('ui://') || !pluginIds.length) return undefined
  for (const plugin of plugins) {
    if (!pluginIds.includes(plugin.id)) continue
    // 隐藏面板（分屏头条）只供宿主按 panelId 嵌入，不从对话里的资源链接单开
    const panel = userPanels(plugin.panels).find(p => p.entry === uri)
    if (panel) return { plugin, panel }
  }
  return undefined
}
