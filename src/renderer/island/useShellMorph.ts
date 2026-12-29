// 外壳宽高过渡里碰 DOM 的那一半（2026-11-26 灵动岛第三批）。纯计算和「为什么先撑后收」见 shellMorph.ts。
//
// 每次提交之后（layout effect，画出来之前）比一次：外壳现在看得见的尺寸 ≠ 内容的自然尺寸，就把外壳钉在旧尺寸、
// 再过渡到新尺寸；根节点在过渡期间占「包络」，ResizeObserver 只在开头（撑大）和结尾（收回）各报一次。
//
// **别每次提交都去量**：岛每 200~250ms 收一次状态推送、秒表每秒走一次，组件一直在重渲染；量自然尺寸要先撤掉过渡的
// 内联尺寸，一撤，正在播的过渡就被掐断、直接跳到终点。所以过渡进行中只在「影响尺寸的输入」（sig）变了才重量；
// 收尾时再量一次，万一 sig 漏了什么，从当前尺寸再补一段过渡，而不是一帧跳过去。
//
// **空闲时也别白量**（发版前审查 R8）：量要读 getComputedStyle（强制一次布局）。空闲时每次提交都量，是为了两件事 ——
// 一是 sig 之外的东西改了尺寸（秒表 9:59 → 10:00 变宽、某一行文字变了）也要有过渡；二是 natural 要一直是「现在看得见的尺寸」，
// 下一段过渡才从对的地方起步。这两件都只在 DOM 真变了时才会发生，所以空闲时先比两样不触发布局的签名：
// sig ＋ 根节点的 outerHTML（序列化不排版；文字、类名、行内样式、结构有任何变化都会反映出来），都没变就直接返回。
// 签名漏不了 DOM 引起的尺寸变化；漏得了的只有不经过 DOM 的（字体晚到、窗口宽度触发的媒体查询），岛上都碰不到。
//
// 过渡期间外壳加 .morphing（见 island.css）：外壳改成竖排 flex、内容区按新尺寸的宽度排好并居中，
// 让外壳的边缘一点点把它露出来 —— 内容区跟着动画宽度一帧帧重排的话，正文会一帧帧换行。折叠条跟着外壳伸缩。
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { MORPH_MS, MORPH_SLACK_MS, planMorph, sameSize, type Size } from './shellMorph.ts'

function sizeOf(el: HTMLElement): Size {
  const cs = getComputedStyle(el)
  return { w: parseFloat(cs.width) || 0, h: parseFloat(cs.height) || 0 }
}

export interface MorphState {
  shell: HTMLElement | null
  /** 上一次量到的自然尺寸（空闲时 = 外壳现在的尺寸） */
  natural: Size | null
  sig: string
  /** 上一次量的时候根节点空闲（没有过渡的内联尺寸）的 outerHTML：空闲时和 sig 一起比，都没变就不量 */
  dom: string
  running: boolean
  timer: number
  pending: Set<string>
  onEnd: ((e: TransitionEvent) => void) | null
}

export function newMorphState(): MorphState {
  return { shell: null, natural: null, sig: '', dom: '', running: false, timer: 0, pending: new Set(), onEnd: null }
}

function clearInline(shell: HTMLElement, root: HTMLElement): void {
  shell.classList.remove('morphing')
  shell.style.removeProperty('transition')
  shell.style.removeProperty('width')
  shell.style.removeProperty('height')
  root.style.removeProperty('width')
  root.style.removeProperty('height')
  const body = shell.querySelector<HTMLElement>(':scope > .isl-body')
  body?.style.removeProperty('width')
}

/**
 * @param rootRef 岛的 .isl-root（窗口尺寸跟它走）
 * @param reportedRef 上一次报给主进程的尺寸（= 窗口现在多大）
 * @param sig 影响外壳尺寸的输入拼成的串（形态、看的哪一条、展开没、条数、左耳文字……）
 * @param enabled 关掉时一律直接到位（减弱动态效果、退场中）
 */
export function useShellMorph(rootRef: RefObject<HTMLDivElement | null>, reportedRef: RefObject<Size | null>, sig: string, enabled: boolean): void {
  const ref = useRef<MorphState>(newMorphState())

  useLayoutEffect(() => () => {
    const s = ref.current
    window.clearTimeout(s.timer)
    if (s.shell && s.onEnd) s.shell.removeEventListener('transitionend', s.onEnd)
  }, [])

  useLayoutEffect(() => {
    morphStep(ref.current, rootRef.current, sig, enabled, reportedRef)
  })
}

/** 每次提交之后跑一次（useShellMorph 不带依赖的 layout effect）：要不要量、要不要起一段过渡。导出给单测 */
export function morphStep(s: MorphState, root: HTMLElement | null, sig: string, enabled: boolean, reportedRef: RefObject<Size | null>): void {
  const shell = root?.querySelector<HTMLElement>(':scope > .isl-shell') ?? null
  // 收成点那一支没有外壳；换了一个外壳元素就从它的自然尺寸重新记，不过渡
  if (!root || !shell) { stop(s); s.shell = null; s.natural = null; s.dom = ''; return }
  if (s.shell !== shell) { stop(s); s.shell = shell; s.natural = sizeOf(shell); s.sig = sig; s.dom = root.outerHTML; return }
  if (s.running && sig === s.sig) return // 过渡进行中、尺寸输入没变：别去碰它
  if (!s.running && sig === s.sig && root.outerHTML === s.dom) return // 空闲、输入和 DOM 都没变：尺寸不会变，别强制布局
  s.sig = sig
  // 现在看得见的尺寸：空闲时就是上一次的自然尺寸（这一帧的新内容还没画出来，外壳已经按新内容排好了）；
  // 过渡到一半就是插值到一半的那一格（计算样式给的是当前动画值）
  const cur = s.running ? sizeOf(shell) : s.natural ?? sizeOf(shell)
  stop(s)
  clearInline(shell, root)
  s.dom = root.outerHTML
  const nat = sizeOf(shell)
  s.natural = nat
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const plan = enabled && !reduced ? planMorph(cur, nat, reportedRef.current) : null
  if (!plan) return // 内联已撤：外壳是自然尺寸、根节点回到 fit-content
  start(s, root, shell, plan, reportedRef)
}

function stop(s: MorphState): void {
  window.clearTimeout(s.timer)
  if (s.shell && s.onEnd) s.shell.removeEventListener('transitionend', s.onEnd)
  s.onEnd = null
  s.running = false
}

function start(s: MorphState, root: HTMLElement, shell: HTMLElement, plan: NonNullable<ReturnType<typeof planMorph>>, reportedRef: RefObject<Size | null>): void {
  // 内容区按新尺寸的宽度排好（量的是自然布局下的宽度），过渡期间不跟着外壳一帧帧重排
  const body = shell.querySelector<HTMLElement>(':scope > .isl-body')
  const bodyW = body ? sizeOf(body).w : 0
  root.style.width = plan.envelope.w + 'px'
  root.style.height = plan.envelope.h + 'px'
  shell.classList.add('morphing')
  if (body) body.style.width = bodyW + 'px'
  shell.style.transition = 'none'
  shell.style.width = plan.from.w + 'px'
  shell.style.height = plan.from.h + 'px'
  void shell.offsetWidth // 让起点先生效，下面改终点才会过渡
  const t = `${MORPH_MS}ms var(--ease-out) ${plan.delayMs}ms`
  shell.style.transition = `width ${t}, height ${t}`
  shell.style.width = plan.to.w + 'px'
  shell.style.height = plan.to.h + 'px'
  s.running = true
  s.pending = new Set([...(plan.width ? ['width'] : []), ...(plan.height ? ['height'] : [])])
  const finish = (): void => {
    if (!s.running || s.shell !== shell) return
    stop(s)
    clearInline(shell, root)
    s.dom = root.outerHTML
    // 收尾再量一次：sig 漏掉的变化在这里补一段过渡，不让它一帧跳过去
    const nat = sizeOf(shell)
    const target = s.natural
    s.natural = nat
    if (target && !sameSize(nat, target)) {
      const again = planMorph(target, nat, reportedRef.current)
      if (again) start(s, root, shell, again, reportedRef)
    }
  }
  s.onEnd = (e: TransitionEvent): void => {
    if (e.target !== shell) return
    s.pending.delete(e.propertyName)
    if (!s.pending.size) finish()
  }
  shell.addEventListener('transitionend', s.onEnd)
  // 兜底只管「transitionend 丢了」，到点就收尾、把新尺寸报回去。唯一的例外是过渡被人**暂停**着（动效验收的抓帧工具
  // 定住逐帧推进、开发者工具的动画面板）：再等一轮，别按墙上时间把它从中间掐掉。
  // 「在跑」不算例外：窗口不可见时动画时间线不走，过渡一直是 running、transitionend 永远不来，等下去窗口就一直撑着
  const backstop = (): void => {
    if (!s.running || s.shell !== shell) return
    const held = shell.getAnimations().some((a) => a.playState === 'paused')
    if (held) s.timer = window.setTimeout(backstop, MORPH_SLACK_MS)
    else finish()
  }
  s.timer = window.setTimeout(backstop, MORPH_MS + plan.delayMs + MORPH_SLACK_MS)
}
