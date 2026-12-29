import { useStore } from '../../store'

/** 输入框「更多」菜单里创作参考要的状态：开没开、怎么切。只在画布模式给（面板只活在画布模式，分屏 / 看板下它有自己的独立视图）。
 *  放在这里而不是 ComposerActions 里，是为了让 ComposerActions 保持不碰全局 store —— composerLight.test 在 node 里直接渲染它，
 *  store 一建就读 localStorage。onTarget：打开前先把这个输入框登记成插入目标，否则词条会插到上一个聚焦过的输入框去。 */
export type ComposerDict = { open: boolean; toggle: () => void }
export function useComposerDict(onTarget: () => void): ComposerDict | undefined {
  const viewMode = useStore((s) => s.viewMode)
  const open = useStore((s) => s.dictOpen)
  const setOpen = useStore((s) => s.setDictOpen)
  if (viewMode !== 'canvas') return undefined
  return { open, toggle: () => { if (!open) onTarget(); setOpen(!open) } }
}
