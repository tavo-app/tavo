// 到达动效（2026-11-26 灵动岛第三批「过程动效」，方案页动效表「完成到达」「审批到达」）。
//
// 一件事到了（新的完成 / 新的审批），岛上原来是一帧就多出来一只团子、数字一换。现在：
//   · 摞里那只新的迷你团子从折叠条下沿蹦进来（350，弹性）；
//   · 摞后面亮一圈（700，完成绿 / 审批橙）；
//   · 外壳下沿扫一道同色的光（700，只走下沿）；
//   · 审批自己摊开成卡时，卡底再闪一次橙（700）—— 卡是下一次提交才挂上的，所以按「到达时刻」在卡片挂载时补播。
// 数字逐位滚动是 RollingNumber 自己做的，不在这里。
//
// 全用 WAAPI 一次性播：岛每 200~250ms 收一次推送就重渲染一次，靠类名 / 属性触发的 CSS 动画会被下一次渲染摘掉类名掐断。
// 第一次拿到状态（岛刚出现）不播：那时整块外壳正在从上沿垂下来，再叠一层到达动效就乱了。
import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { IslandNotice } from '../../shared/types'
import { EASE_OUT, SLOW_MS as HOP_MS, SPRING, TRAIL_MS } from './motionPlan.ts'
/** 审批卡挂载时，到达过去多久以内还算「刚到」（自动摊开要等下一次提交，通常几十毫秒） */
const FRESH_CARD_MS = 1500

const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const toneOf = (fresh: IslandNotice[]): string => (fresh.some((n) => n.kind === 'approval') ? 'var(--sem-orange)' : 'var(--sem-ok)')

function glow(el: Element | null, color: string): void {
  if (!(el instanceof HTMLElement)) return
  el.style.setProperty('--gc', color)
  el.animate([{ opacity: 0 }, { opacity: 0.5, offset: 0.35 }, { opacity: 0 }], { duration: TRAIL_MS, easing: EASE_OUT })
}

function sweep(el: Element | null, color: string): void {
  if (!(el instanceof HTMLElement)) return
  el.style.setProperty('--sc', color)
  // --isl-sx 是注册过的百分比属性（island.css 的 @property），WAAPI 能直接插值它
  el.animate(
    [{ '--isl-sx': '-20%', opacity: 0 } as Keyframe, { opacity: 1, offset: 0.18 }, { '--isl-sx': '120%', opacity: 0 } as Keyframe],
    { duration: TRAIL_MS, easing: EASE_OUT }
  )
}

/**
 * @param rootRef 岛的 .isl-root
 * @param live 待处理（不含不打扰的）通知，顺序同队列
 * @param shownId 详情卡正在显示的那一条（不在详情时为 null）
 */
export function useArrivals(rootRef: RefObject<HTMLDivElement | null>, live: IslandNotice[], shownId: string | null): void {
  const prev = useRef<Set<string> | null>(null)
  /** 每条通知是什么时候到的（给审批卡挂载时补闪那一下用） */
  const arrivedAt = useRef(new Map<string, number>())

  useLayoutEffect(() => {
    const ids = new Set(live.map((n) => n.id))
    const before = prev.current
    prev.current = ids
    for (const id of [...arrivedAt.current.keys()]) if (!ids.has(id)) arrivedAt.current.delete(id)
    if (!before) return // 第一次拿到状态：不播
    const fresh = live.filter((n) => !before.has(n.id))
    if (!fresh.length || reduced()) return
    const now = Date.now()
    for (const n of fresh) arrivedAt.current.set(n.id, now)
    const root = rootRef.current
    if (!root) return
    const color = toneOf(fresh)
    for (const n of fresh) {
      const mini = root.querySelector(`.isl-stack-mini[data-nid="${CSS.escape(n.id)}"]`)
      // 从折叠条下沿蹦进摞：先在下面、缩着，弹过头再落稳
      mini?.animate(
        [{ transform: 'translateY(12px) scale(.55)', opacity: 0 }, { transform: 'translateY(-3px) scale(1.12)', opacity: 1, offset: 0.62 }, { transform: 'none', opacity: 1 }],
        { duration: HOP_MS, easing: SPRING }
      )
    }
    glow(root.querySelector('.isl-stack-glow'), color)
    sweep(root.querySelector(':scope > .isl-shell > .isl-sweep'), color)
  }, [live, rootRef])

  // 审批自己摊开成卡：卡是到达之后的下一次提交才挂上的，在它挂上时按到达时刻补闪一下卡底
  useLayoutEffect(() => {
    if (!shownId || reduced()) return
    const t = arrivedAt.current.get(shownId)
    if (!t || Date.now() - t > FRESH_CARD_MS) return
    arrivedAt.current.delete(shownId) // 只闪一次：翻页回来不再闪
    // 只认外壳的直接子元素：换屏时旧一屏的副本（MotionStage）也带着 .isl-body 类名，而且排在前面
    const flash = rootRef.current?.querySelector(':scope > .isl-shell > .isl-body.detail > .isl-flash')
    flash?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.18 }, { opacity: 0 }], { duration: TRAIL_MS, easing: EASE_OUT })
  }, [shownId, rootRef])
}
