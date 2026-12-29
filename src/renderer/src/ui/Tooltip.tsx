import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TOOLTIP_DELAY_MS } from './hoverTiming'
import { tipAbove, TIP_EDGE, TIP_GAP, TIP_ONE_LINE } from './tipPlacement'

// 全局自定义 tooltip：接管所有 [data-tip] 元素的悬浮提示，替代原生 title。
// 固定定位 + portal 到 body → 不被玻璃面板的 overflow:hidden / backdrop-filter 裁切。
// 两个可选属性（2026-11-02，设置页说明收进「?」，组件见 ui/HelpTip.tsx）：
//   data-tip-pin   点一下立刻出现并固定住（鼠标移开不收），再点它 / 点别处 / 按任意键 / 窗口失焦收起——触屏没有悬停也能看（15a 信息分层 L2）
//   data-tip-prose 段落式说明：左对齐、宽一点（默认居中只适合一两个词的名字提示）
interface TipState {
  text: string
  x: number
  /** 触发器的上下沿 */
  top: number
  bottom: number
  above: boolean
  prose: boolean
}

const DELAY = TOOLTIP_DELAY_MS
const EXIT_MS = 200

export function Tooltip(): JSX.Element | null {
  const [tip, setTip] = useState<TipState | null>(null)
  const [leaving, setLeaving] = useState(false)
  const tipRef = useRef<TipState | null>(null)
  const timer = useRef<number | null>(null)
  const exitTimer = useRef<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  /** 被点住的 [data-tip-pin] 元素：它在时，移开 / 失去焦点都不收 */
  const pinned = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const clearTimer = (): void => {
      if (timer.current) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
    }
    const hide = (): void => {
      pinned.current = null
      clearTimer()
      if (!tipRef.current || exitTimer.current !== null) return
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        tipRef.current = null
        setTip(null)
        return
      }
      setLeaving(true)
      exitTimer.current = window.setTimeout(() => {
        exitTimer.current = null
        tipRef.current = null
        setTip(null)
        setLeaving(false)
      }, EXIT_MS)
    }
    const show = (el: HTMLElement, now = false): void => {
      if (!el.getAttribute('data-tip')?.trim()) return
      clearTimer()
      const reveal = (): void => {
        // 等待期间 data-tip 可能被拿掉（触发器点开了弹层、不想再挡着它）：以此刻的属性为准
        const text = el.getAttribute('data-tip')
        if (!text || !text.trim()) return
        if (exitTimer.current !== null) {
          window.clearTimeout(exitTimer.current)
          exitTimer.current = null
        }
        const r = el.getBoundingClientRect()
        const next = {
          text,
          x: r.left + r.width / 2,
          top: r.top,
          bottom: r.bottom,
          above: tipAbove(r, TIP_ONE_LINE, window.innerHeight), // 先按一行估，画出来再按真实高度判一次
          prose: el.hasAttribute('data-tip-prose')
        }
        tipRef.current = next
        setLeaving(false)
        setTip(next)
      }
      if (now) reveal()
      else timer.current = window.setTimeout(reveal, DELAY)
    }
    /** 点 / 回车空格激活 [data-tip-pin]：没点住就立刻出现并点住，已点住就收起 */
    const togglePin = (el: HTMLElement): void => {
      if (pinned.current === el) {
        hide()
        return
      }
      show(el, true)
      pinned.current = el
    }
    const pinTarget = (e: Event): HTMLElement | null =>
      ((e.target as HTMLElement)?.closest?.('[data-tip-pin]') as HTMLElement | null) ?? null
    const onOver = (e: PointerEvent): void => {
      if (pinned.current) return
      const el = (e.target as HTMLElement)?.closest?.('[data-tip]') as HTMLElement | null
      if (el) show(el)
      else hide()
    }
    const onOut = (e: PointerEvent): void => {
      if (pinned.current) return
      const from = (e.target as HTMLElement)?.closest?.('[data-tip]')
      const to = (e.relatedTarget as HTMLElement)?.closest?.('[data-tip]')
      if (from && from !== to) hide()
    }
    const onFocusIn = (e: FocusEvent): void => {
      if (pinned.current) return
      const el = (e.target as HTMLElement)?.closest?.('[data-tip]') as HTMLElement | null
      if (el) show(el)
    }
    const onFocusOut = (e: FocusEvent): void => {
      if (pinned.current) return
      const from = (e.target as HTMLElement)?.closest?.('[data-tip]')
      const to = (e.relatedTarget as HTMLElement | null)?.closest?.('[data-tip]')
      if (from && from !== to) hide()
    }
    const onPointerDown = (e: PointerEvent): void => {
      const el = pinTarget(e)
      if (el) togglePin(el)
      else hide()
    }
    // 键盘激活（回车 / 空格）的 click 没有 pointerdown：detail 为 0 时按点住处理；鼠标点击已在 pointerdown 里处理过
    const onClick = (e: MouseEvent): void => {
      if (e.detail !== 0) return
      const el = pinTarget(e)
      if (el) togglePin(el)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      // 在点住的「?」上按回车 / 空格：交给随后的 click 去切换，这里不先收（否则收了又被 click 打开）
      // ime-allow: 按钮的键盘激活，不是文本输入
      if (pinned.current && e.target === pinned.current && (e.key === 'Enter' || e.key === ' ')) return
      // 点住的说明开着时，Esc 只收起说明，不再往下传——否则同一个 Esc 会把背后的设置面板 / 弹窗一起关掉
      // （它们也在 window 捕获阶段听 Esc；本监听在应用启动时注册，排在它们前面）。只是悬停出现的说明不拦，行为同以前
      if (e.key === 'Escape' && pinned.current && !e.isComposing) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      hide()
    }
    document.addEventListener('pointerover', onOver, true)
    document.addEventListener('pointerout', onOut, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onClick, true)
    // 键盘触发（回车 / 空格点开弹层）同样收起；Esc 收起点住的说明。挂 window 捕获：要排在设置面板等的 Esc 关闭之前（见 onKeyDown）
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    window.addEventListener('blur', hide)
    return () => {
      clearTimer()
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current)
      document.removeEventListener('pointerover', onOver, true)
      document.removeEventListener('pointerout', onOut, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      window.removeEventListener('blur', hide)
    }
  }, [])

  // 贴边收拢：居中锚点会让靠窗口边缘的元素（如标题栏最右的设置）把 tooltip 顶出视口。
  // 在绘制前量一次、用 margin 推回来——改 left 会触发第二次布局，margin 不会。
  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el || !tip) return
    el.style.marginLeft = '0px'
    const r = el.getBoundingClientRect()
    const above = tipAbove(tip, r.height, window.innerHeight)
    if (above !== tip.above) {
      setTip({ ...tip, above }) // 换边重画，重画后这里会再量一次左右
      return
    }
    const M = TIP_EDGE
    const dx =
      r.right > window.innerWidth - M
        ? window.innerWidth - M - r.right
        : r.left < M
          ? M - r.left
          : 0
    if (dx) el.style.marginLeft = `${dx}px`
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div
      ref={boxRef}
      className={`app-tooltip${tip.above ? ' above' : ''}${leaving ? ' leaving' : ''}${tip.prose ? ' prose' : ''}`}
      style={{ left: tip.x, top: tip.above ? tip.top - TIP_GAP : tip.bottom + TIP_GAP }}
    >
      {tip.text}
    </div>,
    document.body
  )
}
