// 收成一颗点 / 从点长回来（2026-11-26 第三批，方案页动效表「收成一颗点 350 / 350」：整块朝刘海左侧缩成点）。
//
// 照方案 demo 的样子（setMini）：点右耳那颗「收成一颗点」，整块外壳朝刘海左边那颗点移过去、缩到 6%、淡到点那么黑（350 缓出），
// 那颗点再从略大落定（240 缓出）；恢复反过来，外壳从那颗点的位置放大、淡回来。
// 和 demo 不同的第二处（2026-11-27 原生宿主真鼠标录屏逐帧量出来的）：demo 缩完淡到全透明、点从 0.3 弹开，
// 交接是在同一页里瞬间完成的；真岛上缩完要等主进程换形态，原生宿主那一来一回 0.1 秒上下，淡没了就空 5 帧，
// 所以缩完停成一小块七成黑的、等点来替；恢复时窗口还是点那么大，就先停在点上、等窗口长回来再长（不然前半段被裁掉）。
// 和 demo 不同的一处：demo 先把列表收起再缩，这里**不先收起** —— 收起会松开「展开着不让主进程收走」的那一下
// （Island.tsx 的 hold），主窗口在前台时岛会当场退场，缩到一半就没了；直接从展开的样子整块缩过去。
//
// 缩是在**原窗口里**演的，演完才告诉主进程换形态：窗口还是展开时的大小，那颗点将来的位置也在窗口里（比外壳的半宽近）。
// 主进程换形态 → 渲染层报回点的尺寸 → 主进程把窗口挪到刘海左边：这之间窗口还是旧尺寸的那一两帧，
// 由 island.css「收成点的交接」按窗口宽度把点摆在它将来的位置（媒体查询和窗口改尺寸同一帧生效，不用等 JS）。
// 恢复时窗口还是点那么大的那一两帧，同一段 CSS 把外壳挪到点上。点的位置和主进程摆窗口同一个公式（shared/islandMini.ts）。
// 减弱动态效果：直接换，不演。
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { MINI_WINDOW, miniDotCenterX } from '../../shared/islandMini.ts'
import { EASE_OUT, MED_MS, SLOW_MS } from './motionPlan.ts'
import { MORPH_SLACK_MS } from './shellMorph.ts'

/** 点的中心离窗口上沿 = 半个点窗口（.isl-root.mini 内边距 4 + 点 18 的一半），外壳上沿和它对齐 */
const DOT_CY = MINI_WINDOW / 2
/** 缩到多小（demo 同值） */
const DOT_SCALE = 0.06
/** 缩完、换形态的消息发出去之后这么久还没换过来（主进程没接，极少）：把外壳放回原样，别让它缩没了挂着 */
const MINI_GIVE_UP_MS = 1500

const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** 外壳缩成点时的终点：中心挪到那颗点上（外壳按中线居中、上沿和点的窗口对齐），缩到 6%。
 *  轴心钉在中心（ORIGIN，关键帧里两头都写）：外壳在 CSS 里的轴心是上沿（进场「从上沿垂下来」、按下时「顶边不动」要的），
 *  按上沿缩的话位移就算错了 —— 第一次就是这样，整块被推出窗口上沿，连拍里缩到一半就看不见了 */
function dotTransform(shell: HTMLElement, dx: number): Keyframe {
  return { transform: `translate(${dx}px, ${DOT_CY - shell.offsetHeight / 2}px) scale(${DOT_SCALE})`, transformOrigin: ORIGIN }
}
const ORIGIN = '50% 50%'
const UNTOUCHED: Keyframe = { transform: 'none', transformOrigin: ORIGIN }
/** 缩成点那一刻（也是从点长回来的起点）外壳有多黑：和那颗点自己的黑底（island.css .isl-mini 0.72）差不多。
 *  **不淡到 0**（2026-11-27 原生宿主真鼠标录屏逐帧量出来的）：缩完才发「换形态」，原生宿主上那一来一回要 0.1 秒上下，
 *  淡到 0 的话中间 5 帧什么都没有；停成一小块七成黑的，点出来时直接替掉它，交接要多久都不会空 */
const DOT_OPACITY = 0.7
// 透明度单独一段、曲线写在关键帧上（整段 linear）：和位移缩放共用一条缓出的话，展开的列表前 80ms 就淡没了，
// 看着是「消失」而不是「缩进那颗点」（第三批连拍看出来的）。缩：先不透明地缩过去，后 45% 才淡到点那么黑；恢复：前 30% 就淡回来
const FADE_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.55, easing: 'cubic-bezier(0.4, 0, 1, 1)' }, { opacity: DOT_OPACITY }]
const FADE_IN: Keyframe[] = [{ opacity: DOT_OPACITY, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }, { opacity: 1, offset: 0.3 }, { opacity: 1 }]
/** 窗口还是点那么大（不超过这么宽）：和 island.css「收成点的交接」那两条媒体查询同一个界 */
const DOT_WINDOW_MAX = 40
/** 从点长回来时，最多等窗口长回来这么久（主进程没挪窗口，极少）：到点照样长 */
const WAIT_WINDOW_MS = 600

/**
 * @param mini 主进程下发的形态（st.mini）
 * @param notchW 刘海宽（没刘海是 0）
 * @returns dotDx：点的中心相对外壳中线的偏移（给 island.css 的交接用，写成 --isl-dot-dx）；shrink：点「收成一颗点」时调
 */
export function useMiniMorph(rootRef: RefObject<HTMLDivElement | null>, mini: boolean, notchW: number): { dotDx: number; shrink: () => void } {
  const dotDx = miniDotCenterX(notchW)
  const busy = useRef(false)
  const was = useRef(mini)

  // 换形态之后：收成点 → 点落定；恢复 → 外壳从那颗点放大回来（它是新挂上的，自己的进场「从上沿垂下来」这次不播）
  useLayoutEffect(() => {
    const before = was.current
    was.current = mini
    if (before === mini || reduced()) return
    const root = rootRef.current
    if (mini) {
      // 从略大落定，不从很小弹开：外壳缩成的那一小块（26 宽上下）已经在这儿了，点从比它略大收进 18，接得上；
      // 从 0.3 弹开的话那一小块先被换成一颗 5px 的小点再弹大，录屏里看着是闪了一下
      root?.querySelector('.isl-mini')?.animate([{ transform: 'scale(1.3)' }, { transform: 'none' }], { duration: MED_MS, easing: EASE_OUT })
      return
    }
    const shell = root?.querySelector<HTMLElement>(':scope > .isl-shell')
    if (!shell) return
    for (const a of shell.getAnimations()) if (a instanceof CSSAnimation) a.cancel()
    const grow = (): void => {
      shell.animate([dotTransform(shell, dotDx), UNTOUCHED], { duration: SLOW_MS, easing: EASE_OUT })
      shell.animate(FADE_IN, { duration: SLOW_MS })
    }
    if (window.innerWidth > DOT_WINDOW_MAX) { grow(); return }
    // 窗口还是点那么大：外壳先停在点的样子，等窗口长回来再长。直接长的话，缓出最快的前半段全被点那么大的窗口裁掉 ——
    // 原生宿主上换形态 → 报尺寸 → 挪窗口要 0.1 秒上下，窗口长回来时外壳已经长到一半（2026-11-27 录屏逐帧量到的）。
    // resize 和 island.css 那条按窗口宽度的媒体查询同一帧生效，从这以后外壳的起点正好还在点上。
    // 收到 resize 后再等两帧才起步：原生宿主上按新尺寸排的第一帧（整块列表重排）要 50ms 上下才画出来，
    // 动画在那之前就开始走的话，屏幕上第一帧看得见的外壳已经长到五六成（同一天复测录屏，只等 resize 的第一版就是这样）
    const pose: Keyframe = { ...dotTransform(shell, dotDx), opacity: DOT_OPACITY }
    const hold = shell.animate([pose, pose], { duration: WAIT_WINDOW_MS * 2, fill: 'forwards' })
    let timer = 0
    let frame = 0
    const stopWaiting = (): void => {
      window.removeEventListener('resize', onResize)
      window.clearTimeout(timer)
    }
    const start = (): void => {
      stopWaiting()
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          frame = 0
          hold.cancel()
          grow()
        })
      })
    }
    const onResize = (): void => { if (window.innerWidth > DOT_WINDOW_MAX) start() }
    window.addEventListener('resize', onResize)
    timer = window.setTimeout(start, WAIT_WINDOW_MS)
    // 还没等到就要重来（又收成点了 / 刘海宽变了）：别把外壳留在点的样子上
    return () => {
      stopWaiting()
      cancelAnimationFrame(frame)
      hold.cancel()
    }
  }, [mini, rootRef, dotDx])

  // 卸载时清掉收点的兜底与放回原样两个定时器
  // （不在下一次收点前清上一次的：上一次的「放回原样」还得照常跑，不然它 fill: forwards 的动画会一直把外壳压成点）
  const disposers = useRef(new Set<() => void>())
  useLayoutEffect(() => {
    const all = disposers.current
    return () => { for (const d of all) d(); all.clear() }
  }, [])

  const shrink = (): void => {
    if (busy.current) return
    const send = (): void => window.island.action({ type: 'mini', key: '' })
    const shell = rootRef.current?.querySelector<HTMLElement>(':scope > .isl-shell')
    if (!shell || reduced()) { send(); return }
    busy.current = true
    disposers.current.add(shrinkShell(shell, dotDx, () => {
      busy.current = false
      send()
    }))
  }

  return { dotDx, shrink }
}

/**
 * 外壳朝那颗点缩过去，缩完调 done（**只调一次**），返回清定时器的函数（卸载时用）。
 * 两条路都能收尾（发版前审查 R3，照 useShellMorph / motionDom.flashThenGo 的兜底）：动画的 finished，
 * 或者墙上时间到了（SLOW_MS + MORPH_SLACK_MS）—— 窗口不可见时动画时间线不走、finished 永远不来，不能让人点了收成点却一直不收。
 * 只有动画被**暂停**着（动效验收的抓帧工具定住逐帧推进）兜底才接着等，别按墙上时间把它从中间掐掉
 */
export function shrinkShell(shell: HTMLElement, dotDx: number, done: () => void): () => void {
  const a = shell.animate([UNTOUCHED, dotTransform(shell, dotDx)], { duration: SLOW_MS, easing: EASE_OUT, fill: 'forwards' })
  const fade = shell.animate(FADE_OUT, { duration: SLOW_MS, fill: 'forwards' })
  const timers = new Set<number>()
  const later = (fn: () => void, ms: number): void => {
    const id = window.setTimeout(() => { timers.delete(id); fn() }, ms)
    timers.add(id)
  }
  let fired = false
  const finish = (): void => {
    if (fired) return
    fired = true
    done()
    // 正常情况下这时外壳已经被点换掉了。还在（没换过来）就放回原样；被抓帧工具定住着就再等一轮
    const giveUp = (): void => {
      if (!shell.isConnected) return
      if (a.playState === 'paused') { later(giveUp, MINI_GIVE_UP_MS); return }
      a.cancel()
      fade.cancel()
    }
    later(giveUp, MINI_GIVE_UP_MS)
  }
  a.finished.then(finish, finish)
  const backstop = (): void => {
    if (fired) return
    if (a.playState === 'paused') later(backstop, MORPH_SLACK_MS)
    else finish()
  }
  later(backstop, SLOW_MS + MORPH_SLACK_MS)
  return () => {
    for (const id of timers) window.clearTimeout(id)
    timers.clear()
  }
}
