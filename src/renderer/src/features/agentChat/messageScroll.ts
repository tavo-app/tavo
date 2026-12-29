/** Layout changes are not user intent. Remember the previous position rather than
 * interpreting newly increased scrollHeight as a request to stop following. */
export const SHIFT_GRACE_MS = 400

export function createMessageScroll(el: { scrollTop: number; scrollHeight: number; clientHeight: number }, now: () => number = Date.now) {
  let following = true
  let previousTop = el.scrollTop
  /** 窗口起点前移（顶上旧轮次被摘掉）之后的这段时间里，位置的下调是浏览器滚动锚定造成的，不是用户往上滑 */
  let shiftUntil = 0
  /** 正从底部跳去别处（jumpAway），还没走远 */
  let leaving = false
  /** 停掉跟随以后，内容有没有超出过一屏 */
  let overflowed = false
  return {
    layout() {
      // 点开一步（pause）撑出了一屏、又收了回去：内容整个看得见，没有「往上翻」可言，恢复跟随；
      // 不然没有滚动事件来恢复，「回到最新」一直挂着、后来的内容也不跟（2026-12-24 截图）。还没撑出去时不算，刚点的东西不能被顶走
      if (!following) {
        if (el.scrollHeight > el.clientHeight + 1) overflowed = true
        else if (overflowed) { following = true; leaving = false }
      }
      if (following) overflowed = false
      if (following) el.scrollTop = el.scrollHeight
      previousTop = el.scrollTop
      return following
    },
    scroll() {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      if (leaving) {
        // 正从底部跳去别处：头几帧离底还不到 80，按平常的判法会当成「还在底部」恢复跟随，紧接着一次布局就把画面拽回底部
        // （点提问刻度没反应，2026-12-22 真机量到）。走远了、或自己又往下滑到底，才回到平常的判法
        if (!near) leaving = false
        else if (el.scrollTop > previousTop + 1) { leaving = false; following = true }
      } else if (el.scrollTop < previousTop - 1) {
        if (following && now() < shiftUntil) el.scrollTop = el.scrollHeight
        else following = near
      } else if (near) following = true
      previousTop = el.scrollTop
      return following
    },
    pause() { following = false },
    /** 要平滑跳去另一处（提问刻度 / 跳到某一问）：放弃跟随，而且滚动头几帧离底还近时也不恢复 */
    jumpAway() { following = false; leaving = true },
    /** 列表在窗口起点前移时调用：接下来一小段时间里仍在跟随的话，位置下调不当成用户往上滑 */
    expectShift() { shiftUntil = now() + SHIFT_GRACE_MS },
    /** 现在是不是「贴底跟随」：纯变量，不读 DOM、不触发布局（换档保位置靠它先筛掉绝大多数贴底的列表，见 readingAnchor.ts） */
    isFollowing() { return following },
    latest() { following = true; leaving = false; el.scrollTop = el.scrollHeight; previousTop = el.scrollTop }
  }
}
