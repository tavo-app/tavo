// 关面板 / 移到画布 / 收回到侧面板 / 删画布节点之前的「还在忙」确认（2026-10-19，panelBusy.ts 记的状态）。面板没说自己在忙就直接做，不多弹一个框。
// 「从对话移除」本来就有二次确认（PluginBadgeBar.confirmRemovePlugin），那条只在确认框里加一句忙的说明，不叠第二个框；
// 画布「删除所选」本来有终端汇总确认的，也只在那个框里加一句（selectionActions.deleteSelection）。
// 一次卸掉一批画布面板的（折叠 Frame / 离开画布 / 切空间）走 confirmCanvasLeave；市场抽屉弹窗是模态 <dialog>，确认框盖不上去，它自己在弹窗里出一条确认条。
import { liveStore } from '../../store/liveStore.ts'
import { t } from '../../i18n.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'
import type { CanvasFrame, ViewMode } from '../../store'
import { busyCanvasPanels, panelBusy, panelBusyKey } from './panelBusy.ts'

/** 不直接 import '../../store'：store 的 spacesSlice 要引本文件，直接引就成了运行时 import 环（2026-12-06 拆掉，见 store/liveStore.ts）。
 *  名字沿用 useStore、只用 getState()，下面的调用一个字不改；只在函数运行时取，别在模块顶层取。 */
const useStore = liveStore

export type PanelInterrupt = 'close' | 'move' | 'dockBack'
const BODY: Record<PanelInterrupt, I18nKey> = { close: 'chat.plug.busyCloseBody', move: 'chat.plug.busyMoveBody', dockBack: 'chat.plug.busyDockBackBody' }
const OK: Record<PanelInterrupt, I18nKey> = { close: 'chat.plug.busyCloseOk', move: 'chat.plug.busyMoveOk', dockBack: 'chat.plug.busyDockBackOk' }

/** 面板忙就先确认再 proceed；不忙直接 proceed。name 是插件显示名；action 决定说法与按钮；cancelled：用户取消（含 Esc / 点遮罩）时调 */
export function confirmPanelInterrupt(key: string, name: string, action: PanelInterrupt, tr: T, proceed: () => void, cancelled?: () => void): void {
  const busy = panelBusy(key)
  if (!busy) { proceed(); return }
  const title = busy.label ? tr('chat.plug.busyTitle', { name, label: busy.label }) : tr('chat.plug.busyTitleBare', { name })
  useStore.getState().requestConfirm({
    message: title + '\n' + tr(BODY[action]),
    confirmLabel: tr(OK[action]),
    danger: true,
    onConfirm: proceed,
    ...(cancelled ? { onCancel: cancelled } : {})
  })
}

/** 一次卸掉一批画布面板的动作（2026-10-19 补）：折叠 Frame（那个 Frame 里的）、离开画布去分屏 / 看板 / 甘特、切到别的空间（当前空间里的）。
 *  停靠在对话里的面板不受这三样影响（PaneLayer 里 PaneView 一直挂着，只 hidden），所以只查画布上的插件面板节点 */
export type CanvasLeave = 'collapse' | 'view' | 'space'
const LEAVE_BODY: Record<CanvasLeave, I18nKey> = { collapse: 'chat.plug.busyCollapseBody', view: 'chat.plug.busyViewBody', space: 'chat.plug.busySpaceBody' }
const LEAVE_OK: Record<CanvasLeave, I18nKey> = { collapse: 'chat.plug.busyCollapseOk', view: 'chat.plug.busySwitchOk', space: 'chat.plug.busySwitchOk' }

/** 有报忙的画布面板就先确认再 proceed；没有直接 proceed（不忙时行为与以前逐字一致）。frameIds 只给折叠用。
 *  文案用全局 t（快捷键处理器挂在只跑一次的 effect 里，拿 useT 的话切语言后是旧语言） */
export function confirmCanvasLeave(action: CanvasLeave, proceed: () => void, frameIds?: readonly string[]): void {
  const busy = busyCanvasPanels(useStore.getState().canvas.frames, frameIds)
  if (!busy.length) { proceed(); return }
  const [one] = busy
  const title = busy.length > 1
    ? t('chat.plug.busyMany', { n: busy.length, names: busy.map((b) => t('chat.plug.busyNameItem', { name: b.name })).join(t('chat.plug.busyNameSep')) })
    : one.label ? t('chat.plug.busyTitle', { name: one.name, label: one.label }) : t('chat.plug.busyTitleBare', { name: one.name })
  useStore.getState().requestConfirm({ message: title + '\n' + t(LEAVE_BODY[action]), confirmLabel: t(LEAVE_OK[action]), danger: true, onConfirm: proceed })
}

/** 折叠 / 展开 Frame（标题栏「−」与右键菜单共用）：展开不卸载任何东西，照旧直接做；折叠时里面有报忙的面板先确认。
 *  确认回来再看一眼还没折叠才折（toggle 是翻转，别把这期间已被折叠的又展开） */
export function toggleFrameCollapseConfirmed(frameId: string): void {
  const collapsed = (): boolean | undefined => useStore.getState().canvas.frames.find((f) => f.id === frameId)?.collapsed
  if (collapsed()) { useStore.getState().toggleCollapse(frameId); return }
  // 只在「确认时仍是展开着」才折：期间已被折叠（翻转会展开）或 Frame 已被删（undefined）都不动
  confirmCanvasLeave('collapse', () => { if (collapsed() === false) useStore.getState().toggleCollapse(frameId) }, [frameId])
}

/** 用户切视图（模式菜单、快捷键）：从画布切走时，画布上有报忙的面板先确认；切到画布 / 不在画布时照旧直接切 */
export function setViewModeConfirmed(mode: ViewMode): void {
  const st = useStore.getState()
  if (st.viewMode !== 'canvas' || mode === 'canvas') { st.setViewMode(mode); return }
  confirmCanvasLeave('view', () => useStore.getState().setViewMode(mode))
}

/** 用户切空间（空间菜单、快捷键、点别的空间的项目）：目标是别的空间时，当前空间画布上有报忙的面板先确认；proceed 是整个后续动作 */
export function switchSpaceConfirmed(spaceId: string | null | undefined, proceed: () => void): void {
  if (!spaceId || spaceId === useStore.getState().canvas.activeSpaceId) { proceed(); return }
  confirmCanvasLeave('space', proceed)
}

/** 「从对话移除」确认框里要加的那一句（不忙返回空串） */
export function busyRemoveLine(key: string, tr: T): string {
  const busy = panelBusy(key)
  if (!busy) return ''
  return busy.label ? tr('chat.plug.busyRemove', { label: busy.label }) : tr('chat.plug.busyRemoveBare')
}

/** 画布节点是插件面板时给出它的忙碌键和插件 id（不是插件面板 / 找不到节点给 null）：删除所选、右键删除节点都按它查 */
export function pluginPanelNodeOf(frames: readonly CanvasFrame[], frameId: string, nodeId: string): { key: string; pluginId: string; name: string } | null {
  const node = frames.find((f) => f.id === frameId)?.nodes.find((n) => n.id === nodeId)
  const pluginId = node?.component?.type === 'plugin-panel' ? node.component.props?.pluginId : undefined
  return typeof pluginId === 'string' ? { key: panelBusyKey({ nodeId, pluginId }), pluginId, name: node?.name || pluginId } : null
}
