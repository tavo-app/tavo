// Frame 尺寸的两条下限。**零依赖，可单测** —— 摘出来就是为了这个：
// `layout.ts` 通过 `store/shared` 拖进了半个应用（gantt collector 之类），
// 进不了 `node --test`，而这两个数字错了是用户一眼能看见的事故。

export const FRAME_MIN = { w: 344, h: 120 }

export const EMPTY_FRAME_MIN = { w: 380, h: 264 }

/** 单个 Frame 自带的宽度下限（`frame.minW`）最多认到多宽：存档被改坏也撑不出一块巨幅 Frame */
const MIN_W_CAP = 2000

/** 这个 Frame 的最小尺寸。空的按引导算，有内容的按老规矩。
 *  `minW`（可选）：这一个 Frame 自己要的宽度下限，比默认大才生效 —— 目前只有首启的起步 Frame 带
 *  （`landStarter` 写 `STARTER_FRAME_W`：英文标题「Starter project」在默认宽度里会被截成「Starter proj…」；
 *  任务 10 复核 m6，那时标题栏里还多一颗隐着的协作胶囊）。别的 Frame 没有它，规则不变。 */
export function frameMinSize(isEmpty: boolean, minW?: unknown): { w: number; h: number } {
  const base = isEmpty ? EMPTY_FRAME_MIN : FRAME_MIN
  const own = typeof minW === 'number' && Number.isFinite(minW) && minW > base.w && minW <= MIN_W_CAP ? minW : 0
  return own ? { w: own, h: base.h } : base
}
