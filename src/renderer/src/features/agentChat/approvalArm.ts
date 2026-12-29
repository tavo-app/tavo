// 审批卡点击保护（首启 B 期任务 4）：新卡**可见**之后 APPROVAL_ARM_MS 内，鼠标点、键盘回车 / 空格都不算。
//
// 为什么要：卡片是 AI 那边推过来的，出现时机不由用户定。用户正在打字、正要点别处时一张卡插进来，手上那一下
// 就落在「允许」上了；排队时答完一张，下一张紧接着出现在同一个位置，连点两下等于替第二张也做了决定。
// 做法照 LocalPageBar（features/web/localNav.ts 的 barArmed）：按时间戳判，视觉上淡显（aria-disabled）。
// **不用** teamConfirmModel.okIntent：那个只拦键盘，鼠标随时能点。
//
// 「可见那一刻」：页面不可见（document.hidden）或窗口没焦点时出现的卡，不起算——用户根本没看到它；
// 等 visibilitychange / focus 让它可见了才开始数。approvalId 变了（换了一张卡）重新起算。
// 换卡的那一帧（新卡已经画出来、effect 还没跑）也不能点：计时器记着自己在为哪张卡计时，问别的卡一律「没到时间」。
// 新卡常来自手机批掉 / 超时 / 乱序答掉上一张——那时上一张早过了 600ms，只按时间戳判会让这一帧的点击直接生效。
import { useEffect, useMemo, useReducer } from 'react'

export const APPROVAL_ARM_MS = 600

/** shownAt = 卡片**可见**那一刻（窗口没焦点 / 页面不可见时出现的卡，等可见再起算）；鼠标与键盘都过这一道 */
export function approvalArmed(shownAt: number | null, now: number): boolean {
  if (shownAt === null) return false
  const dt = now - shownAt
  return dt >= APPROVAL_ARM_MS
}

export interface VisibleDoc { hidden: boolean; hasFocus(): boolean }

export function approvalVisibleNow(doc: VisibleDoc): boolean {
  return !doc.hidden && doc.hasFocus()
}

export interface ApprovalArm {
  /** 这张卡（approvalId）的起算时刻。**计时器记着它在为哪张卡计时**：问的不是那张（换卡后 effect 还没跑的那一帧），
   *  一律回 null = 没到时间。所以换卡在渲染期就生效，不依赖 effect 什么时候跑 */
  shownAt(approvalId: string): number | null
  armed(approvalId: string): boolean
  /** 换了一张卡：此刻可见就从现在起算，否则等可见 */
  reset(approvalId: string): void
  /** visibilitychange / focus 时调：还没起算且此刻可见 → 从现在起算 */
  visibilityChanged(): void
  dispose(): void
}

/** 不依赖 React 的计时器（测试用假时钟驱动）。到点时调 onChange，让界面把淡显的按钮画成可点 */
export function createApprovalArm(env: { now: () => number; isVisible: () => boolean; onChange: () => void }): ApprovalArm {
  let forId: string | null = null
  let shownAt: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => { if (timer !== undefined) { clearTimeout(timer); timer = undefined } }
  const start = (): void => {
    shownAt = env.now()
    stop()
    timer = setTimeout(() => { timer = undefined; env.onChange() }, APPROVAL_ARM_MS)
  }
  const at = (id: string): number | null => (id === forId ? shownAt : null)
  return {
    shownAt: at,
    armed: (id) => approvalArmed(at(id), env.now()),
    reset(id) {
      stop()
      forId = id
      shownAt = null
      if (env.isVisible()) start()
    },
    visibilityChanged() {
      if (shownAt === null && env.isVisible()) { start(); env.onChange() }
    },
    dispose: stop
  }
}

/** 卡片里用：approvalId 变了就重置；监听 visibilitychange / focus 补上「可见那一刻」 */
export function useApprovalArm(approvalId: string): ApprovalArm {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const arm = useMemo(() => createApprovalArm({ now: () => Date.now(), isVisible: () => approvalVisibleNow(document), onChange: bump }), [])
  useEffect(() => {
    arm.reset(approvalId)
    bump()
    const onVis = (): void => arm.visibilityChanged()
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
      arm.dispose()
    }
  }, [arm, approvalId])
  return arm
}
