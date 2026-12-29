// 起步项目第一个对话的取景（设计稿 4.4）。
// 对话固定 560×640，右边留 22 间距 + 480 宽给成品，镜头按这一整块取景一次，
// 不然成品会掉到视口之外（实测只有 13% 可见）。这是用户点出来的一次，不碰「AI 不抢镜头」。
// 纯函数、零依赖以外只用同目录 fitScale（只缩小不放大、四周留白）。
import { fitScale } from './fitScale.ts'

export const STARTER_CHAT = { w: 560, h: 640 } as const
export const STARTER_ROOM = { gap: 22, w: 480 } as const
/** 起步 Frame 的宽度下限（frame.minW）= 装下那个 560 对话的 Frame 宽（左右各 PAD 16）。
 *  空着时就有这么宽：英文标题「Starter project」不被截断，点三颗按钮里的一颗之后 Frame 宽度也不跳（任务 10 复核 m6） */
export const STARTER_FRAME_W = STARTER_CHAT.w + 2 * 16

/**
 * 取景框 = 节点左上起、宽 node.w + 22 + 480、高 node.h；缩放 = fitScale(取景框, view, scale)；框居中。
 * node 的 x / y 是世界坐标（Frame 内节点要先加 Frame 的 x / y）；返回值就是 setViewport 的参数。
 */
export function starterCamera(
  node: { x: number; y: number; w: number; h: number },
  view: { w: number; h: number },
  scale: number
): { x: number; y: number; scale: number } {
  const box = { w: node.w + STARTER_ROOM.gap + STARTER_ROOM.w, h: node.h }
  const s = fitScale(box, view, scale)
  const vw = Number.isFinite(view.w) && view.w > 0 ? view.w : 0
  const vh = Number.isFinite(view.h) && view.h > 0 ? view.h : 0
  const cx = node.x + box.w / 2
  const cy = node.y + box.h / 2
  return { x: vw / 2 - cx * s, y: vh / 2 - cy * s, scale: s }
}
