// 面板层附属槽（2026-11-28，见 features/workspace/paneAside.ts）：PaneView 经这个 context 把自己的 `.pane-aside` 交给对话的附属件（右侧工作栏）。
//  · el = 槽元素，附属件 portal 进去就和对话同一个盒子，跟着画布走、零测量。个人 agent 对话在画布 / 看板 / 分屏三种视图里都有槽
//    （切视图不卸载），只在画布视图里显示，看板 / 分屏 / 成员浮窗 / 被裁掉时槽 display:none；
//    助理 / 团队 / 定时这些带 owner 的对话、PaneLayer 还没挂上容器的第一帧、测试里 = null，附属件不渲染；
//  · setShelfOpen = 附属件回报「面板开着」，PaneView 据此把这个对话钉在活内容、不进低倍 LOD（只在槽还在时算数）。
//  · setComposerClear = 输入区回报「输入区顶 → pane 底」的布局像素（agentChat/composerClearance.ts，ResizeObserver 驱动），
//    PaneView 经 asideStyle 写成槽上的 --aside-composer（只在最大化时），最大化的工作栏面板据此停在输入区上方（Ruling 12）。
//  · setUnderModal = 对话里开着自己的模态框（执行清单「查看详情」，2026-11-30 Task 8 修补轮 I-2）：最大化时槽这段时间
//    不写 201、落到 pane（z 200）之下——模态框连同遮罩、× 永远不被自己的工作栏盖住；没最大化时模态框在 pane 里、槽在外侧，不受影响。
// el 在 leaf 生命期内不换，切视图也不换（portal 目标一换，附属件子树重挂、里面的 iframe 重载）。value 必须稳定（PaneView 用 useMemo 包）。
import { createContext } from 'react'

export type PaneAside = {
  el: HTMLElement | null
  setShelfOpen: (open: boolean) => void
  setComposerClear: (px: number | null) => void
  setUnderModal: (on: boolean) => void
}

export const PaneAsideContext = createContext<PaneAside>({ el: null, setShelfOpen: () => {}, setComposerClear: () => {}, setUnderModal: () => {} })
