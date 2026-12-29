// 切「对话字号」时保住读到的位置（2026-10-08 验收抓到）。
//
// Chromium 自带的滚动锚定（overflow-anchor）在「锚点节点或它的祖先的 margin / padding 变了」的那一次布局里会被压制；
// 而换档恰恰改了段落、列表、标题的外边距（它们跟着 --ac-fs），原生锚定于是整个失效 —— 读到一半换档，正在看的那段被甩出视口。
// 实测：滚到 1200px 处读，切到「大」后原来在视口顶边的那段掉到 245px 以下（视口只有 230px），直接看不见；对话越长偏得越多。
// 所以换档时自己做一次：写变量**之前**记下视口顶边落在哪一块里，写完再把这一块挪回原处。
//
// 不管的：贴底跟随的列表（messageScroll 的 layout() 会在内容变高后重新钉到底）、藏起来的窗格（高度 0）、本来就在顶部的。
// 纯逻辑，不依赖真实 DOM（读布局的几个方法都从参数进来），单测见 readingAnchor.test.ts；真实布局下的效果由 scripts/verify-chat-size.mjs 量。

export interface Box {
  readonly top: number
  readonly bottom: number
  readonly height: number
  readonly width: number
}

export interface ReadingEl {
  readonly children: ArrayLike<ReadingEl>
  getBoundingClientRect(): Box
}

export interface ReadingScroller extends ReadingEl {
  readonly clientHeight: number
  readonly offsetWidth: number
  readonly scrollHeight: number
  scrollTop: number
  scrollTo(options: { top: number; behavior: 'instant' }): void
}

export type StyleOf = (el: ReadingEl) => { display: string; position: string }

const domStyle: StyleOf = (el) => getComputedStyle(el as unknown as Element)

/** 离底部这么近就算「贴底」，交给 messageScroll 的跟随逻辑（与它同一个判据，别单独改） */
const NEAR_BOTTOM_PX = 80
/** 往里钻的层数上限：对话里 轮次 > 回复正文 > 块 > 列表项 > 段落，到不了这么深，防的是意外的无限结构 */
const MAX_DEPTH = 12

/**
 * 视口顶边那一点在锚点块里的位置，换档后应当落在哪（屏幕像素）。
 * inner > 0：块的顶边已经滚到视口上方，那一段是「读过去的部分」，字号变几倍它就变几倍；
 * inner ≤ 0：块还没滚到视口顶边（隔着一段间隙），间隙是版面不是文字，保持原样。
 */
export function anchorShift(inner: number, ratio: number): number {
  return inner > 0 ? inner * ratio : inner
}

export interface Anchor {
  node: ReadingEl
  /** 视口顶边减去块顶边（屏幕像素）：> 0 表示块的上半截已经滚过去了 */
  inner: number
}

/**
 * 找视口顶边落在哪一块里：从滚动区往下钻，每一层取「第一个底边在视口顶边以下」的子元素，
 * 钻到块不超过半屏、或没有可钻的子元素为止。吸顶 / 固定 / 绝对定位 / 不显示的子元素跳过（它们的位置不随正文流动）。
 */
export function pickAnchor(scroller: ReadingScroller, styleOf: StyleOf = domStyle): Anchor | null {
  const top = scroller.getBoundingClientRect().top
  let node: ReadingEl = scroller
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    let next: ReadingEl | null = null
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]
      // 先看位置再看样式：视口上方成百个轮次不用每个都去取样式
      if (child.getBoundingClientRect().bottom <= top + 1) continue
      const style = styleOf(child)
      if (style.display === 'none' || style.position === 'sticky' || style.position === 'fixed' || style.position === 'absolute') continue
      next = child
      break
    }
    if (!next) break
    node = next
    if (node.getBoundingClientRect().height <= scroller.clientHeight / 2) break
  }
  if (node === scroller) return null
  return { node, inner: top - node.getBoundingClientRect().top }
}

/**
 * 换档**之前**调用：记下现场，返回「换档之后调用」的还原函数（参数是 新倍率 / 旧倍率）；不需要还原时返回 undefined。
 * 还原时要强制一次布局读新位置 —— 换档本来就要重排，只是从下一帧提前到了这里，总成本不变。
 */
export function keepReadingPosition(scroller: ReadingScroller, styleOf: StyleOf = domStyle): ((ratio: number) => void) | undefined {
  if (scroller.clientHeight === 0 || scroller.scrollTop <= 1) return undefined
  if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM_PX) return undefined
  const anchor = pickAnchor(scroller, styleOf)
  if (!anchor) return undefined
  return (ratio) => {
    const box = scroller.getBoundingClientRect()
    const want = box.top - anchorShift(anchor.inner, ratio)
    const delta = anchor.node.getBoundingClientRect().top - want
    if (Math.abs(delta) < 0.5) return
    // 画布缩放时 getBoundingClientRect 量到的是屏幕像素，scrollTop 是元素自己的像素：差一个缩放系数
    const zoom = scroller.offsetWidth > 0 ? box.width / scroller.offsetWidth : 1
    scroller.scrollTo({ top: scroller.scrollTop + delta / (zoom || 1), behavior: 'instant' })
  }
}
