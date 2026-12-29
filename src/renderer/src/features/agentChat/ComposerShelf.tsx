import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useT } from '../../i18n.ts'
import { shelfEdges, shelfHiddenCount, shelfNextScrollLeft, shelfWheelDelta, type SegChild, type SegMetrics } from './shelfScroll.ts'
import './composerShelf.css'

function metricsOf(el: HTMLElement): SegMetrics {
  return { scrollLeft: el.scrollLeft, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }
}
function childrenOf(el: HTMLElement): SegChild[] {
  // offsetLeft 是相对滚动容器的布局位置（未经滚动），正好对得上 scrollLeft；
  // 别用 getBoundingClientRect——那个是屏幕坐标，画布缩放后还要再除一次比例
  return [...el.children].map((k) => ({ left: (k as HTMLElement).offsetLeft, width: (k as HTMLElement).offsetWidth }))
}

export function ComposerShelf({ plugins, files, empty }: {
  /** 插件徽标（`PluginBadgeBar`，它没东西时自己返回 null） */
  plugins?: ReactNode
  /** 文件附件芯片（`AttachmentChips`，同上） */
  files?: ReactNode
  /** 空会话态的输入区（左右留白与那边对齐） */
  empty?: boolean
}): JSX.Element {
  const tr = useT()
  const root = useRef<HTMLDivElement>(null)
  // 文案在 effect 里用，放 ref 免得 effect 跟着语言重挂
  const trRef = useRef(tr)
  trRef.current = tr

  /** 量一遍、把结果写进 data-* 与那个数字里。**不碰 React state** —— 见文件头那段为什么 */
  const paint = useCallback(() => {
    const host = root.current
    if (!host) return
    let any = false
    for (const wrap of host.querySelectorAll<HTMLElement>('.ac-shelf-seg-wrap')) {
      const seg = wrap.querySelector<HTMLElement>('.ac-shelf-seg')
      const btn = wrap.querySelector<HTMLElement>('.ac-shelf-count')
      if (!seg) continue
      // 空不空由 DOM 说了算：传进来的 <PluginBadgeBar/> / <AttachmentChips/> 元素本身永远「真」，
      // 它们没东西时返回 null，只有渲染完才知道这一段是不是空的
      const has = seg.children.length > 0
      wrap.dataset.empty = has ? '0' : '1'
      if (has) any = true
      const m = metricsOf(seg)
      const e = shelfEdges(m)
      seg.dataset.l = e.left ? '1' : '0'
      seg.dataset.r = e.right ? '1' : '0'
      const hidden = shelfHiddenCount(childrenOf(seg), m)
      wrap.dataset.over = hidden > 0 ? '1' : '0'
      if (btn) {
        const n = String(hidden)
        if (btn.textContent !== n) btn.textContent = n // 只有数字，不写字
        const say = trRef.current('chat.shelf.hidden', { n: hidden })
        btn.setAttribute('aria-label', say)
        btn.setAttribute('data-tip', say)
      }
    }
    // 两段都空：整条不占地方（输入框位置一点不动，和以前没附件时一样）
    host.dataset.empty = any ? '0' : '1'
    // 两段都有东西时才画中间那道竖线
    const sep = host.querySelector<HTMLElement>('.ac-shelf-sep')
    const segs = [...host.querySelectorAll<HTMLElement>('.ac-shelf-seg-wrap')]
    if (sep) sep.dataset.hidden = segs.length === 2 && segs.every((w) => w.dataset.empty === '0') ? '0' : '1'
  }, [])

  // 每次渲染后量一次：加 / 删一枚芯片时容器尺寸不一定变（本来就溢出），ResizeObserver 收不到
  useLayoutEffect(paint)
  useEffect(() => {
    const host = root.current
    if (!host) return
    const ro = new ResizeObserver(paint)
    ro.observe(host)
    const offs: (() => void)[] = [() => ro.disconnect()]
    for (const seg of host.querySelectorAll<HTMLElement>('.ac-shelf-seg')) {
      ro.observe(seg)
      const onScroll = (): void => paint()
      // React 的 onWheel 挂在根节点上、是 passive 的，preventDefault 不生效 —— 必须自己挂一个非 passive 的
      const onWheel = (ev: WheelEvent): void => {
        const d = shelfWheelDelta(ev, metricsOf(seg))
        if (d === null) return // 没溢出 / 已到尽头：原样还给页面，别把消息列表卡住
        ev.preventDefault()
        seg.scrollLeft += d
      }
      seg.addEventListener('scroll', onScroll, { passive: true })
      seg.addEventListener('wheel', onWheel, { passive: false })
      offs.push(() => { seg.removeEventListener('scroll', onScroll); seg.removeEventListener('wheel', onWheel) })
    }
    return () => { for (const off of offs) off() }
  }, [paint])

  /** 点那个数字：往后滚一屏，到尽头回开头 */
  const onCount = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    const seg = e.currentTarget.closest('.ac-shelf-seg-wrap')?.querySelector<HTMLElement>('.ac-shelf-seg')
    if (seg) seg.scrollTo({ left: shelfNextScrollLeft(metricsOf(seg)), behavior: 'smooth' })
  }, [])

  // 结构固定、永远全渲染：显隐一律只改 data-*（同插件侧面板那条铁律——条件渲染会把后面的兄弟当成换了元素而卸载重挂，
  // 2026-11-19 真机就是这么把两段打进 #185 死循环的）
  const seg = (kind: 'plugins' | 'files', content: ReactNode): JSX.Element => (
    <div className="ac-shelf-seg-wrap" data-shelf-seg={kind} data-empty="1" data-over="0">
      <div className="ac-shelf-seg" data-l="0" data-r="0">{content}</div>
      <button type="button" className="ui-btn ui-btn--sm ac-shelf-count" data-shelf-count={kind}
        // 不让输入框失焦（同芯片的 × / 可插入芯片）：光标位置还在，点完还能接着打字
        onMouseDown={(e) => e.preventDefault()} onClick={onCount}>0</button>
    </div>
  )
  return (
    <div ref={root} className={`ac-shelf${empty ? ' in-empty' : ''}`} data-shelf="1" data-empty="1">
      {seg('plugins', plugins)}
      <i className="ac-shelf-sep" aria-hidden="true" data-hidden="1" />
      {seg('files', files)}
    </div>
  )
}
