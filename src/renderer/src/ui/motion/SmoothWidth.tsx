// 宽度过渡（2026-11-27，首启 C 期任务 2 修订 1）：一段行内文字换了长短，外面那一块的宽度跟着过渡，不一帧跳过去。
//   <button …><SmoothWidth><SwapText text={label} /></SmoothWidth></button>
//
// 用户长期规矩「宽高一变就要有过渡」：右对齐的按钮里文字变长 / 变短，按钮左沿会整个跳一下 —— 包一层这个，左沿就是滑过去的。
// · 怎么做：里层按内容自然宽度排（inline-block、不换行），ResizeObserver 量到它变了就把外层的 width 写成那个像素值；
//   外层 `transition: width var(--dur-med) var(--ease-out)`，从旧宽度滑到新宽度。第一次量到之前不写宽度（auto，不播）；第一次由 ResizeObserver 量，不当场量。
// · 外层不裁切：变宽时 SwapText 新文案前 30% 透明，变窄时旧文案在 --dur-fast 里淡出，伸出框的几像素看不出；裁了反而旧文案一起步就少一截。
// · 减弱动态效果：不过渡（rollText.css 里的 media 段）。后台暂停时全局 transition-duration 为 0，直接到位。
// · 截断开关 `truncate`（2026-12-08，P2c-1 任务 5 复核，对话行的模型名用）：放不下时出省略号。默认关，关着时上面每一条都不变。
//   开了以后是「外层不裁切」的唯一例外：外层 max-width: 100% + 裁切 + 省略号，里层改回行内文字（省略号对整块行内块不起作用，
//   会把整串换成「…」）。里层是行内元素时 getComputedStyle 的 width 是 auto，所以这一档改量 offsetWidth——排版宽度、不受 transform
//   影响，但取整到整数 px（最多差半像素），再多给 1px：外层永远不比文字窄，省略号只在真放不下时出（差那半像素，Chrome 会藏掉一个字去放省略号）。
//   ResizeObserver 量不到行内元素，这一档「字体晚到」只靠下一次换内容时那次同步量。换字过渡时旧文案 / 新文案会被外层裁到（默认档不裁就是为这个），
//   截断档接受这个代价；有没有闪要用连拍看（任务 6）。
//   **截断档里只许有纯行内文字**（2026-12-09，P2c-1 任务 7 修正第 2 轮：画布节点 640 宽时超长模型名被裁掉半个「0」、没有省略号）：
//   省略号在截断点之后把行内块整个藏起来，却藏不住行内块里面的绝对定位层。RollingNumber 的每位数字正是这样——行内块里真数字透明，
//   看得见的那排 0–9 画在绝对定位的 ::before 里——截断点落在数字段上时，被藏掉的数字照样画出来、压住省略号、再被外层裁掉半个。
//   所以这一档给里面发 PlainInlineText：RollingNumber 改成原样输出文字，SwapText 只变数字时也整句淡化替换（换字照样有过渡）。
//   往截断档里放别的东西时同理：别放行内块、别放绝对定位的层。
//   **换字那段不画省略号**（2026-12-09，P2c-1 最终修正波；任务 14 真机在横幅里先抓到、先在横幅里局部挡过，这里收进共享件）：
//   省略号是外层自己画的，不跟新字的淡入走——变长时外层宽度还在往宽里长（比新字窄）、新字前 30% 又透明，「…」就满不透明地冒出来；
//   两头都放不下时，新字还透明、旧字在离场层里，右端也只剩一个「…」。所以量到宽度变了（换内容那次同步量，绘制前）就给外层挂
//   `data-swapping`，rollText.css 让这一档这时直接裁；到外层宽度过渡或新字（SwapText 的 ui-swap-in）入场播完摘掉，谁先完算谁
//   （两者同一帧起步、同为 --dur-med，后台暂停时宽度不过渡、入场照播），兜底 4 × DUR_MED_MS。换完放得下就没有省略号，放不下省略号回来。
//   减弱动态效果时宽度不过渡、新字不淡入，没有那几帧，不挂；首次量到不算换字。默认档不挂、不裁。
//   **字变了宽度没变也算换字**（2026-12-09，P2c-1 终审 A-M1）：等宽字体里同长换名（gpt-5.1-codex → gpt-5.2-codex）、中文等宽的状态字
//   （待登录 ↔ 待配置）外层宽度一像素不变，只看宽度就不挂，这一格正被截断时新字透明、旧字在离场层里被裁掉，右端只剩一个「…」。
//   所以同一次同步量里再比一下里层的字（textContent：离场层的旧字画在伪元素里、不进 textContent），变了也挂；这时没有宽度过渡，靠新字入场播完摘。
//   **空串量 0**（同一轮，终审 A-I1）：截断档的「+1px」只给有字的时候；从空串换成有字 / 换回空串（对话行、节点头、分屏头、状态面板、项目菜单的
//   模型格常驻、从空串开始换）宽度从 0 滑出、滑回 0，不留 1px。
// · **离场的旧字贴着外层摆**（2026-12-09，P2c-1 真机矩阵产品问题 1：对话行时间格从「5 分钟」变成空串，旧字第一帧整串跳到行右沿外、往下错开约 9px）：
//   SwapText 直接放在这里时，它的离场层（.ui-swap-out）以外层为定位基准，不再停在「新字本来在行内的位置」。换字那一帧外层还是旧字的宽度、
//   旧字原来正好占满外层，所以贴外层的哪一边都对得上；过渡中旧字该贴外层不动的那一边——外层在宿主里怎么摆由宿主的 text-align 定
//   （对话行时间格右对齐、按钮居中），所以换内容同步量的时候顺手读外层的 text-align / direction，写成 data-align（end / center；起点对齐不写），
//   rollText.css 按它贴同一边或居中。原来贴的是新字的起点：新字比外层窄时（变短、变空）右对齐 / 居中的宿主里旧字被推向右边；新字是空串时里层是
//   没有行盒的空行内块、基线落在底边，静态位置成了这一行的基线，旧字还往下错开一个字高（截断档更糟：外层自己塌成 0 高、裁切，旧字一帧没了）。
//   起点对齐的宿主里有字换有字：外层起点 = 里层起点、外层顶 = 行顶，和原来的静态位置是同一个点。swapOutInPlace.browser.test.mjs 钉着。
// 样式在 rollText.css（和 SwapText / RollingNumber 同一份「状态过渡小件」）。
import { createContext, useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type JSX, type ReactNode, type TransitionEvent } from 'react'
import { DUR_MED_MS } from './durations.ts'
import './rollText.css'

/** 在 <SmoothWidth truncate> 里面为真：里面只许有纯行内文字（RollingNumber / SwapText 读它，不滚数字）。原因见文件头 */
export const PlainInlineText = createContext(false)

// 量的是排版宽度（CSS px），不是屏幕上的矩形：外面套着 transform: scale() 时（画布上跟着缩放的对话工作栏），
// getBoundingClientRect 量到的是缩放后的宽度，写回 width 就会比内容窄 / 宽一截（2026-11-28）
const natural = (el: HTMLElement): number => Math.ceil(parseFloat(getComputedStyle(el).width) || el.offsetWidth)
/** 截断档：里层是行内文字，offsetWidth 取整最多少半像素，多给 1px 兜住；空串就是 0（不留 1px，见文件头「空串量 0」） */
const naturalInline = (el: HTMLElement): number => (el.offsetWidth ? el.offsetWidth + 1 : 0)
/** 截断档换字那段的兜底：宽度过渡与新字入场都没播到头（元素不在画面里之类）也只裁这么久 */
const SWAP_GUARD_MS = DUR_MED_MS * 4
const reducedMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** 离场的旧字贴外层哪一边（文件头「离场的旧字贴着外层摆」）：按外层（继承自宿主）的 text-align 与 direction 定；两端对齐、未知值都按起点 */
export function swapAnchorOf(textAlign: string, direction: string): 'start' | 'end' | 'center' {
  const a = textAlign.replace(/^-webkit-/, '')
  if (a === 'center') return 'center'
  if (a === 'end') return 'end'
  if (a === 'right') return direction === 'rtl' ? 'start' : 'end'
  if (a === 'left') return direction === 'rtl' ? 'end' : 'start'
  return 'start'
}

export function SmoothWidth({ children, truncate = false }: { children: ReactNode; truncate?: boolean }): JSX.Element {
  const inner = useRef<HTMLSpanElement>(null)
  const outer = useRef<HTMLSpanElement>(null)
  const [w, setW] = useState<number | null>(null)
  const [anchor, setAnchor] = useState<'start' | 'end' | 'center'>('start')
  const measureOf = truncate ? naturalInline : natural
  // 截断档换字那段（文件头「换字那段不画省略号」）：为真时外层挂 data-swapping、直接裁
  const [swapping, setSwapping] = useState(false)
  const guard = useRef<number | undefined>(undefined)
  /** 截断档上次量到时里层的字（首次量到前是 null）：字变了而宽度没变也算换字（文件头「字变了宽度没变也算换字」） */
  const shown = useRef<string | null>(null)
  const swapDone = (): void => { window.clearTimeout(guard.current); setSwapping(false) }
  useEffect(() => () => window.clearTimeout(guard.current), [])
  const mounted = useRef(false)
  // 内容换了就同步量一次（layout effect 在绘制前、setState 当场重渲染）：文字一换，宽度过渡和换字在同一帧起步。
  // 只靠 ResizeObserver 会晚一帧——先画出「新字 ＋ 旧宽度」，过渡才起（连拍里抓到过左沿先蹦一下）。
  // 刚挂上那次不在这里量：没有旧宽度可过渡，而当场量会逼整页提前重排一遍（切视图时几十个一起挂，2026-12-22），交给下面的 ResizeObserver
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    if (!mounted.current) {
      mounted.current = true
      if (truncate) shown.current = el.textContent
      return
    }
    const nw = measureOf(el)
    // w 是这次渲染时的宽度：量到的不一样 = 宽度这就要开始过渡（首次量到 w 还是 null，不算）；字变了宽度没变同样算（首次量到不算）
    let textChanged = false
    if (truncate) {
      const text = el.textContent
      textChanged = shown.current !== null && shown.current !== text
      shown.current = text
    }
    if (truncate && ((w !== null && w !== nw) || textChanged) && !reducedMotion()) {
      setSwapping(true)
      window.clearTimeout(guard.current)
      guard.current = window.setTimeout(() => setSwapping(false), SWAP_GUARD_MS)
    }
    setW((p) => (p === nw ? p : nw))
    // 离场层贴哪一边：换字那次渲染就在这里读到，和离场层同一帧画出来（宿主的 text-align 一般不变，变了也是下一次渲染跟上）
    if (outer.current) {
      const cs = getComputedStyle(outer.current)
      const a = swapAnchorOf(cs.textAlign, cs.direction)
      setAnchor((p) => (p === a ? p : a))
    }
    // 只跟内容走：自己 setW / setSwapping 引起的重渲染里 children 还是同一个，不用再量
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [children, truncate])
  // 第一次的宽度、字体晚到这类不经过渲染的变化，由 ResizeObserver 量（排完版、绘制前回调，不额外重排；外面的缩放不改排版宽度，不用管）。
  // 截断档里层是行内元素、它量不到，改看外层，只要第一次。空的内容量不出变化、它不回调：两帧后还没有宽度就是 0（以后才能从 0 滑出来）
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const ro = new ResizeObserver(() => { if (truncate) ro.disconnect(); setW(measureOf(el)) })
    ro.observe(truncate ? outer.current ?? el : el)
    let raf = el.textContent ? 0 : requestAnimationFrame(() => { raf = requestAnimationFrame(() => setW((p) => p ?? 0)) })
    return () => { ro.disconnect(); cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [truncate])
  // 外层宽度过渡播完（只认外层自己的 width），或新字入场播完（冒泡上来的 ui-swap-in；离场层是 ui-swap-out）
  const onEnd = truncate && swapping ? {
    onTransitionEnd: (e: TransitionEvent<HTMLSpanElement>) => { if (e.target === e.currentTarget && e.propertyName === 'width') swapDone() },
    onAnimationEnd: (e: AnimationEvent<HTMLSpanElement>) => { if (e.animationName === 'ui-swap-in') swapDone() }
  } : {}
  return (
    <span ref={outer} className="ui-smooth-w" style={w === null ? undefined : { width: w }} {...(truncate ? { 'data-truncate': '' } : {})}
      {...(truncate && swapping ? { 'data-swapping': '' } : {})} {...(anchor === 'start' ? {} : { 'data-align': anchor })} {...onEnd}>
      <span ref={inner} className="ui-smooth-w-in">{truncate ? <PlainInlineText.Provider value>{children}</PlainInlineText.Provider> : children}</span>
    </span>
  )
}
