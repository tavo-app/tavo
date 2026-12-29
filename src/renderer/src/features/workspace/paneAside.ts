// 面板层附属槽（2026-11-28，工作栏跟随对话改版 Task 2）。
//
// `PaneLayer` 在所有面板与分隔条之后放一个 `.pane-asides` 容器；`PaneView` 给自己 portal 一个 `.pane-aside`，
// 对话的附属件（右侧工作栏）住在这个槽里。槽与 pane **同一个盒子**：left / top / 尺寸 / 缩放 / 显隐
// 都由 `canvasBox()` 这一份纯函数出，pane 与槽各调一次——平移、冻结时的层 FLIP、镜头滑行都由
// `.pane-layer` 的同一个 transform 带走，附属件不用量、不用写，零每帧 JS。
//
// 槽排在所有 pane 之后，所以它里面的东西压得住相邻对话（`.pane` 带 transform 自成层叠上下文，
// 做 pane 的子元素会被 DOM 顺序靠后的右邻对话盖住）；又仍在 `.pane-layer` 里，所以在画布工具条、
// 标记层、右侧抽屉之下，和对话一样。护栏全文见 docs/architecture/03b「工作栏附属槽」。
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react'
import type { CanvasPlacement } from './PaneView'
import { FLIP_MS, MAX_FLIP_ANIM_ID } from './flip.ts'
import { motionTokens } from '../canvas/bornMotion.ts'

/** 最大化时槽的层级：比最大化的 pane（`PaneView` 内联 200）高一层。写在 TS 里，不进 CSS 的 z-index 表。 */
export const ASIDE_Z_MAXIMIZED = 201
/**
 * 附属件的面板开着时槽的层级（2026-11-30 Ruling 19）：平时 pane 与槽都是 z auto、按 DOM 顺序叠，右边对话的窄轨（槽排在后面）
 * 会画在左边对话展开的面板上。抬一层只压过其它 z auto 的 pane / 槽：`.pane-layer` 平时不自成层叠上下文（只有镜头滑行挂
 * transform 时才是，那时这一层只在层内比），标记层 / 团队卡片（15）、画布工具条（20+）、抽屉（45）、最大化的 pane / 槽
 * （200 / 201）、成员浮窗（400，浮窗时槽本来就 display:none）都仍在它上面。同样写在 TS 里，不进 CSS 的 z-index 表。
 */
export const ASIDE_Z_OPEN = 1
/**
 * Bot 分屏里面板开着时槽的层级：分屏贴着窗口右缘，「更多」的边签（`.wk-edge`，29）正好落在分类那一列上，字叠字、点击也被它接走。
 * 压过边签，仍在助理团子（44）与抽屉（45）之下；面板收起就还原，标题栏的「更多」一直在。
 */
export const ASIDE_Z_SPLIT_OPEN = 30

/**
 * pane 与槽共用的画布盒子：位置、模块单位尺寸、等比缩放（原点左上角）、显隐。
 * `place` 缺省（被视口裁掉 / 空间外 / 折叠）或 `hidden` → `display:none`，节点保留；
 * `concealed`（被别人最大化藏起）→ `visibility:hidden`，几何保留（03b「2026-09-09 最大化恢复补充」）。
 */
export function canvasBox(place: CanvasPlacement | undefined, hidden: boolean): CSSProperties {
  return {
    display: hidden || !place ? 'none' : undefined,
    visibility: place?.concealed ? 'hidden' : undefined,
    left: place?.left,
    top: place?.top,
    width: place?.w,
    height: place?.h,
    transform: !place || place.maximized ? undefined : `scale(${place.scale})`,
    transformOrigin: '0 0'
  }
}

/**
 * 槽的样式 = `canvasBox()` + 槽自己的几项：看板 / 成员浮窗时不显示（附属件只属于画布上的对话；
 * 分屏没有 placement，`canvasBox` 本来就给 none——三种视图里槽都挂着、只是藏起，切视图不重建）、
 * 永不吃指针（附属件自己决定哪块可点）、最大化时压在最大化的 pane 上面，
 * 再把模块单位尺寸与缩放交给附属件的 CSS（`--aside-w` / `--aside-h` / `--aside-s`）。
 * `composerClear`（Ruling 12）：对话输入区顶到 pane 底的布局像素（agentChat/composerClearance.ts 由 ResizeObserver 报上来），
 * 只在最大化时写成 `--aside-composer`——工作栏面板最大化时据此停在输入区上方，不压发送 / 麦克风。
 * `open`（Ruling 19）：附属件报上来的「面板开着」（含退场动画那一段）→ 抬一层 `ASIDE_Z_OPEN`，压得住右邻对话的窄轨。
 * `underModal`（2026-11-30 Task 8 修补轮 I-2）：对话里开着自己的模态框（执行清单「查看详情」）→ 最大化时不写 201，
 * 槽落到 pane（200）之下，模态框、遮罩和 × 都不被自己的工作栏盖住。平时不管它：模态框是 pane 里 `inset: 0` 的绝对定位，
 * 槽在对话外侧，本来就不重叠，面板开着的那一层（Ruling 19）照旧保留。
 */
export function asideStyle(place: CanvasPlacement | undefined, hidden: boolean, composerClear: number | null = null, open = false, underModal = false, splitBox?: CSSProperties): CSSProperties {
  // Only the Bot split slot gets this box: exactly the untransformed pane rect, never the workspace.
  if (splitBox) return { ...splitBox, pointerEvents: 'none', overflow: 'hidden', containerType: 'inline-size', ...(open ? { zIndex: ASIDE_Z_SPLIT_OPEN } : {}),
    '--aside-s': '1', '--aside-composer': composerClear === null ? undefined : composerClear + 'px' } as CSSProperties
  return {
    ...canvasBox(place, hidden || !!place?.board || !!place?.floating),
    pointerEvents: 'none',
    zIndex: place?.maximized ? (underModal ? undefined : ASIDE_Z_MAXIMIZED) : open ? ASIDE_Z_OPEN : undefined,
    '--aside-w': place ? `${place.w}px` : undefined,
    '--aside-h': place ? `${place.h}px` : undefined,
    '--aside-s': place ? (place.maximized ? '1' : String(place.scale)) : undefined,
    '--aside-composer': place?.maximized && composerClear !== null ? `${composerClear}px` : undefined
  } as CSSProperties
}

/** 槽的最大化淡入动画 id（验收脚本 `verifyWorkbarFollow.mjs` 的 max-flip 按它读淡入时钟）。 */
export const ASIDE_FADE_ID = 'pane-aside-max'
/** 找不到 pane 的 FLIP 时（被裁掉的对话直接最大化、几何没变所以 FLIP 不播…）：`FLIP_MS` 之后再多等这几帧就淡入。 */
export const ASIDE_FADE_SLACK_MS = 100
/** 找到了 FLIP 也留一道保险：它的 `finished` 总会兑现（放完或被取消），万一没有，过了 `FLIP_MS` + 这么久也露出来——槽绝不能一直藏着。 */
export const ASIDE_FADE_SAFETY_MS = 1500

/**
 * 最大化 / 还原那一刻起：槽停在透明（一条只管淡入的动画，暂停在第 0 帧——WAAPI 的值，不碰内联样式），
 * **等 pane 的 FLIP 真放完**（`findFlip()` 找到的那条动画的 `finished`）再从头播放淡入（`--dur-fast` / `--ease-out`）。
 * 不能从提交那一刻按 `FLIP_MS` 算：`useMaximizeFlip` 遇到贵帧会把 FLIP 推迟最多 4 帧才 `play()`，
 * 2026-11-30 实测 CPU 降速 ×10 时 FLIP 晚了 25ms，按固定时长算的淡入在对话还没落位时就露出 3 帧（Ruling 8）。
 * 当下找不到 FLIP 就下一帧再找一次（只一次，不轮询）；还是没有 = 这次没有 FLIP，`FLIP_MS + ASIDE_FADE_SLACK_MS` 后淡入。
 * FLIP 被取消（再次翻转 / pane 卸载）也淡入；返回的清理函数取消这一切（再次翻转 / 卸载时由 hook 调）。只播一次。
 */
export function startAsideFade(
  el: Pick<Element, 'animate'>,
  findFlip: () => Animation | null,
  t: { hold: number; fast: number; ease: string }
): () => void {
  let anim: Animation
  try {
    anim = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: t.fast, easing: t.ease, id: ASIDE_FADE_ID })
    anim.pause()
  } catch {
    // 装饰动画失败不能把画布带进错误边界（同 bornMotion.ts 的 playBorn）
    return () => {}
  }
  let done = false,
    raf = 0,
    timer: ReturnType<typeof setTimeout> | undefined
  const reveal = (): void => {
    if (done) return
    done = true
    clearTimeout(timer)
    cancelAnimationFrame(raf)
    try {
      anim.play()
    } catch {
      // 同上
    }
  }
  const follow = (flip: Animation): void => {
    clearTimeout(timer)
    timer = setTimeout(reveal, t.hold + ASIDE_FADE_SAFETY_MS)
    flip.finished.then(reveal, reveal)
  }
  timer = setTimeout(reveal, t.hold + ASIDE_FADE_SLACK_MS)
  const flip = findFlip()
  if (flip) follow(flip)
  else
    raf = requestAnimationFrame(() => {
      raf = 0
      if (done) return
      const later = findFlip()
      if (later) follow(later)
    })
  return () => {
    done = true
    clearTimeout(timer)
    cancelAnimationFrame(raf)
    anim.cancel()
  }
}

/** 槽对应的 pane 上那条最大化 FLIP（`useMaximizeFlip` 给的 id；暂停着等贵帧过去的也算）。槽与 pane 同一个 leaf，
 *  pane 是 `.pane-layer` 的直接子节点、槽在 `.pane-layer > .pane-asides` 里——翻转那一刻查一次，不是逐帧。 */
function paneFlipOf(slot: HTMLElement): Animation | null {
  const leaf = slot.dataset.leafAside
  const layer = slot.parentElement?.parentElement
  const pane = leaf && layer ? layer.querySelector<HTMLElement>(':scope > .pane[data-leaf-id="' + CSS.escape(leaf) + '"]') : null
  return pane?.getAnimations().find((a) => a.id === MAX_FLIP_ANIM_ID && a.playState !== 'finished') ?? null
}

/**
 * 最大化 / 还原时槽不套 pane 的 FLIP（还原方向是非等比 `scale(w, h)`，附属件会被压扁）：
 * 翻转那一刻藏起，等 pane 的 FLIP 真放完再用 `--dur-fast` / `--ease-out` 在终点淡入（`startAsideFade`）。
 * 首次挂载不算翻转；减弱动态下不播（即时到位）。
 * 令牌走 bornMotion 的 `motionTokens()`（读一次缓存）：翻转那一帧正是还原的贵帧，别再在这里 getComputedStyle。
 * 同一个组件里 `useMaximizeFlip` 的 layout effect 写在前面、先跑，所以这里通常当场就找得到那条 FLIP。
 */
export function useAsideMaximizeFade(ref: RefObject<HTMLElement | null>, maximized: boolean): void {
  const last = useRef(maximized)
  useLayoutEffect(() => {
    const was = last.current
    last.current = maximized
    const el = ref.current
    if (!el || was === maximized) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const { fast, ease } = motionTokens()
    return startAsideFade(el, () => paneFlipOf(el), { hold: maximized ? FLIP_MS.grow : FLIP_MS.shrink, fast, ease })
  }, [ref, maximized])
}
