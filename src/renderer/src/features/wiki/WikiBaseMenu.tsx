// 知识库标签条的弹窗容器（设置弹窗 / 添加弹窗）与权限分段。
//
// 弹窗 **portal 到 body、fixed 定位**：抽屉里的容器自己有滚动 / 裁剪，弹窗当子元素会被裁掉。
// 设置弹窗按当前标签左对齐、添加弹窗右对齐「+」；下面放不下就往上翻，尺寸变了重新放；
// Esc（焦点还给锚点）/ 点外面 / 锚点所在容器滚动 / 窗口缩放都会收起。弹窗里可能正在输入 / 等报价，所以**不随窗口失焦收起**。
// 抽屉「点外面收起」的豁免名单里有 `.wkb-pop`（CanvasWikiDrawer），所以点弹窗不会把抽屉关掉。
// （原来的 ··· 菜单已随行列表一起删了：2026-10-15 改成标签条 + 设置弹窗。）
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { WikiBasePerm } from '../../../../shared/wikiBases.ts'
import { useT } from '../../i18n.ts'
import { isImeComposing } from '../../ui/imeEnter'
import { placeMenu, shouldCloseOnScroll } from './wikiBasesModel.ts'
import './wikiBases.css'
import { PopExit } from '../../ui/PopExit'

export function WikiBaseMenu({ anchor, onClose, children, label, placeOn, align = 'end' }: {
  /** 焦点回到哪、哪里算「点在里面」 */
  anchor: RefObject<HTMLElement>
  onClose(): void
  children: ReactNode
  label?: string
  /** 按哪个元素的位置摆（缺省 = anchor）：设置弹窗按整个标签摆、焦点还给齿轮 */
  placeOn?: RefObject<HTMLElement>
  align?: 'start' | 'end'
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  // 量一次不够：弹窗里内容会变（强度折叠展开、确认文案、报价出来），尺寸一变就按新尺寸重新放（含是否往上翻）
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const place = (): void => {
      const a = (placeOn ?? anchor).current
      if (!a) return
      const r = a.getBoundingClientRect()
      const next = placeMenu(r, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight, align)
      setPos((p) => (p && p.left === next.left && p.top === next.top && p.up === next.up ? p : next))
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(place)
    ro.observe(el)
    return () => ro.disconnect()
  }, [anchor, placeOn, align])

  useEffect(() => {
    const close = (): void => closeRef.current()
    const inside = (t: EventTarget | null): boolean => !!t && (!!ref.current?.contains(t as Node) || !!anchor.current?.contains(t as Node))
    const onDown = (e: MouseEvent): void => { if (!inside(e.target)) close() }
    // 只有锚点跟着动才收（文档滚、或滚的容器包着锚点——标签条横向滚就是）；画布上终端 / 对话自己往下滚不收，
    // 否则弹窗会在人伸手去点时自己关掉，「断开连接」点到一半的确认也会被清掉
    const onScroll = (e: Event): void => {
      const t = e.target as Node | null
      const isDocument = !t || t === document || t === document.documentElement || t === document.body || (t as unknown) === window
      const close1 = shouldCloseOnScroll({
        isDocument,
        containsAnchor: !isDocument && !!anchor.current && typeof (t as Node).contains === 'function' && (t as Node).contains(anchor.current),
        insideMenu: !isDocument && !!ref.current?.contains(t)
      })
      if (close1) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isImeComposing(e)) return
      e.stopPropagation()
      close()
      anchor.current?.focus()
    }
    document.addEventListener('mousedown', onDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
    }
  }, [anchor])

  return createPortal(
    <PopExit><div
      ref={ref}
      className="wkb-pop"
      role="dialog"
      aria-label={label}
      data-up={pos?.up || undefined}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </div></PopExit>,
    document.body
  )
}

/** 权限分段「只读 / 可改」（radiogroup）：点选，或 ←→↑↓ 切换（焦点跟着走） */
export function PermSegment({ value, disabled, onChange, className = '' }: { value: WikiBasePerm; disabled?: boolean; onChange(p: WikiBasePerm): void; className?: string }): JSX.Element {
  const tr = useT()
  const refs = useRef<Record<WikiBasePerm, HTMLButtonElement | null>>({ read: null, write: null })
  const onKey = (e: React.KeyboardEvent): void => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || disabled) return
    e.preventDefault()
    const next: WikiBasePerm = value === 'read' ? 'write' : 'read'
    onChange(next)
    refs.current[next]?.focus()
  }
  return (
    <span className={`wkb-perm ${className}`.trim()} role="radiogroup" aria-label={tr('wikiBases.perm.aria')} onKeyDown={onKey}>
      {(['read', 'write'] as const).map((p) => (
        <button
          key={p} ref={(el) => { refs.current[p] = el }} type="button" role="radio" aria-checked={value === p} data-perm={p}
          tabIndex={value === p ? 0 : -1} className={value === p ? 'on' : ''} disabled={disabled}
          data-tip={tr(p === 'read' ? 'wikiBases.perm.readTip' : 'wikiBases.perm.writeTip')}
          onClick={() => onChange(p)}
        >{tr(p === 'read' ? 'wikiBases.perm.read' : 'wikiBases.perm.write')}</button>
      ))}
    </span>
  )
}
