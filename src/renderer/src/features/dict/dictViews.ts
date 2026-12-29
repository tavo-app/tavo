// 创作参考面板的四个视图，以及「哪些要宽浮层」。**纯数据 + 纯函数，零 import**。
//
// 单独一个文件的原因：宿主（CanvasDictBubble）要在 DictView **还没挂载**的时候
// 就知道该开多宽 —— 面板收起时整棵子树被卸载，视图是存在宿主里的。
// 从 DictView.tsx 引会把整个词典 bundle（368KB 内联 SVG）牵进宿主，也没法单测。

export type DictViewId = 'terms' | 'blueprint' | 'design' | 'browser'

/** 词条页里看哪个行业：ui = 通用界面（内置 + 自建词条），其余是行业词包（见 domains/） */
export type DictDomain = 'ui' | 'game' | 'finance'
export const DICT_DOMAINS: readonly DictDomain[] = ['ui', 'game', 'finance']

/** 页签顺序就是这个顺序 */
export const DICT_VIEWS: readonly DictViewId[] = ['terms', 'blueprint', 'design', 'browser']

/**
 * 宿主记忆：浮层收起会把 DictView 整棵子树卸载，视图和「浏览到哪个站」只能存在外面。
 * 不进 localStorage —— 同 dictOpen 的道理，重启后自动停在某个网页上是打扰。
 */
export interface DictMemo {
  view: DictViewId
  /** 浏览器页签当前打开的站；null = 停在收藏夹落地页 */
  browserUrl: string | null
  /** 词条页停在哪个行业；没有 = 通用界面 */
  domain?: DictDomain
}

/** 要放大浮层的视图（选型台与浏览器都要宽，行业词条是左图右词也要宽）。**宿主按它定宽高，别再另开一条放大路径** */
export const isWideView = (v: DictViewId, domain: DictDomain = 'ui'): boolean =>
  v === 'design' || v === 'browser' || (v === 'terms' && domain !== 'ui')

/** 放大后的宽高。行业词条要放得下一整幅画面，比选型台再高一点 */
export const wideSize = (v: DictViewId): { w: number; h: number } => (v === 'terms' ? { w: 800, h: 640 } : { w: 760, h: 540 })
