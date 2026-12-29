// 悬停提示放在触发器的下面还是上面（纯函数，Tooltip.tsx 用）。
/** 提示与触发器的间隔、与窗口边的最小留白 */
export const TIP_GAP = 8
export const TIP_EDGE = 8
/** 一行名字提示的高度：还没画出来、量不到时先按它估 */
export const TIP_ONE_LINE = 28

/** 默认在下面；下面放不下、而上面更宽敞才翻上去。「?」的说明有好几行，画出来要按真实高度再判一次，
 *  否则触发器靠近窗口底边时（对话输入框下面那一行就是）后几句会被窗口裁掉 */
export function tipAbove(anchor: { top: number; bottom: number }, height: number, viewport: number): boolean {
  const below = viewport - anchor.bottom
  return below < height + TIP_GAP + TIP_EDGE && anchor.top > below
}
