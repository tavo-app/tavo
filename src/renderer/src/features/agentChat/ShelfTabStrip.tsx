// 工作栏连体页签条：资产页与插件页共用（计划层取法 1），两处的形状、键盘、关闭一模一样。
// 这里只画页签与选中形状；页由调用方渲染，用 tabDomId / panelDomId 和 role="tab" 配对。
// 几何全在 shelfTabGeometry.ts 里算。这里只在内容变化那一刻（绘制前的副作用 / 轨道的 ResizeObserver）量页签外壳的
// computed width——小数的布局值，不受 transform / 画布缩放影响——然后往选中形状的五个 <i> 写内联 transform，
// 滑动交给 shelfTabStrip.css 的过渡。不跟随 rAF。横向滚动容器只在用户拖调面板大小时变宽变窄（面板滑行是 transform，
// 不触发观察器），它的尺寸变化只走轻路径：补两端渐隐、必要时把选中页签滚回视野，不重新量页签、不重摆形状。
// 关页签 / 选中多出 ⋯ / 键盘挪位时，其余页签的补位与关掉那个的退场幽灵只在完整 sync 里播（shelfTabMotion.ts，WAAPI）。
// 拖拽换位的状态机在 shelfTabDrag.ts：这里给它量法、同步选中 / 写回顺序（flushSync，下一次 sync 直接到位）与摆形状，
// 每次 sync 先让它核对拖拽还成不成立，按键 / 点击 / 关闭之前先让它把没放完的落下收掉。
import { useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { CloseIcon, PlusIcon } from '../../ui/Icons'
import { focusSoon } from './focusSoon.ts'
import { prefersReduced, readSwapTokens } from './shelfPageSwap'
import {
  edgeFade,
  metricsValid,
  revealScrollLeft,
  sameOrder,
  shapeParts,
  stripKeyAction,
  stripTransition,
  tabSlots,
  type StripMetrics,
  type StripModel,
  type TabSlot
} from './shelfTabGeometry'
import { useTabDrag } from './shelfTabDrag'
import { holdStripWidth, playShift, playShifts, playTabGhost } from './shelfTabMotion'
import { useBeforePaint } from './useBeforePaint'
import './shelfTabStrip.css'

export interface ShelfTab {
  id: string
  label: string
  /** 固定页签（「目录」）：不能拖、不能关；固定页签必须排在最前 */
  fixed?: boolean
  /** 关闭钮的读屏名；有它（且页签条有 onClose）才出 × */
  closeLabel?: string
  /** 只在这个页签被选中时画在它里面的附加钮（插件页签的 ⋯） */
  more?: ReactNode
  /**
   * 铺到 role="tab" 的按钮上（data-shelf-dir / data-shelf-plugin-tab / data-cs-back…；值为 undefined 的不出）。
   * 先铺：type / role / id / aria-controls / aria-selected / tabIndex / data-label / aria-keyshortcuts 由页签条写在后面，这里写了也盖不掉
   */
  attrs?: Readonly<Record<string, string | undefined>>
  /** 它那一页此刻没挂在 DOM 里（资产页只挂当前页与退场中的旧页）：不写 aria-controls，免得指向不存在的 id */
  noPanel?: boolean
}
/** 页签条末尾的「+」：点了做什么由各页自己定（网页开空页签、终端直接再起一个…） */
export interface ShelfTabAdd {
  label: string
  /** 开满了：为什么现在不能再开（提示换成这句，点了没反应） */
  full?: string
  run(): void
}
export interface ShelfTabStripProps {
  /** 哪一条（'assets' | 'plugins'），写在 data-cs-strip 上给真机脚本认 */
  name: string
  /** tablist 的读屏名 */
  label: string
  /** tab / tabpanel 配对用的 id 前缀（调用方 useId） */
  idBase: string
  tabs: readonly ShelfTab[]
  selected: string
  onSelect(id: string): void
  onClose?(id: string): void
  /** 新顺序（含固定页签的全部 id）；不传 = 不能换位 */
  onReorder?(ids: string[]): void
  /** 给了才有「+」：紧跟最后一个页签，页签挤满时停在右端、页签在它左边滚 */
  add?: ShelfTabAdd
}

/** [A-Za-z0-9_-] 以外的每个字符换成 _ + 它的十六进制码（资产页签的 id 是 JSON 串，带引号和方括号） */
const safe = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, (c) => '_' + c.charCodeAt(0).toString(16))
/** role="tab" 按钮与它那一页 role="tabpanel" 的 DOM id（页由调用方渲染，用同一对函数配对） */
export function tabDomId(idBase: string, id: string): string {
  return `${idBase}-tab-${safe(id)}`
}
export function panelDomId(idBase: string, id: string): string {
  return `${idBase}-panel-${safe(id)}`
}

const MOVE_KEYS = 'Alt+ArrowLeft Alt+ArrowRight'
/** 读屏的快捷键说明：能换位的写 Alt+← / →，能关的再写 Delete（× 不进 Tab 键序，键盘只能靠它关；Backspace 同样能关，标准键名写一个就够） */
function keyShortcuts(move: boolean, close: boolean): string | undefined {
  return [move ? MOVE_KEYS : '', close ? 'Delete' : ''].filter(Boolean).join(' ') || undefined
}
/** 选中形状的五段，顺序与 shapeParts 的 left / mid / right / footL / footR 对应 */
const PARTS = ['l', 'm', 'r', 'fl', 'fr'] as const

/** 轨道里 data-tab-id 等于 id 的页签外壳（选中形状那层没有 data-tab-id） */
function shellOf(track: HTMLElement, id: string): HTMLElement | null {
  for (const el of Array.from(track.children)) if (el instanceof HTMLElement && el.dataset.tabId === id) return el
  return null
}
function focusTab(track: HTMLElement, id: string): void {
  shellOf(track, id)?.querySelector<HTMLElement>('[role="tab"]')?.focus({ preventScroll: true })
}
/** 小数的布局宽（外壳与 ⋯ 外壳都没有 padding / border，全局 border-box）。整数取整会随位置的小数部分在 n / n+1 间跳，
    关页签 / 换位后 stripTransition 的 0.5px 判定就误判成「尺寸变了、直接到位」 */
function layoutWidth(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).width) || 0
}
/** 最前面连着的固定页签有几个 */
function fixedOf(tabs: readonly ShelfTab[]): number {
  let n = 0
  while (n < tabs.length && tabs[n].fixed) n++
  return n
}
/** 出不出 ×：不是固定页签、调用方给了读屏名、页签条有 onClose */
function closableOf(t: ShelfTab, onClose: ShelfTabStripProps['onClose']): boolean {
  return !t.fixed && !!t.closeLabel && !!onClose
}
/** 把选中形状的五段摆到槽位上（只写内联 transform；滑不滑由 data-anim 决定） */
function placeParts(sel: HTMLElement, slot: TabSlot, r: number): void {
  const t = shapeParts(slot, r)
  const parts = [t.left, t.mid, t.right, t.footL, t.footR]
  Array.from(sel.children).forEach((el, i) => {
    if (el instanceof HTMLElement) el.style.transform = parts[i] ?? ''
  })
}

export function ShelfTabStrip(p: ShelfTabStripProps): JSX.Element {
  const { name, label, idBase, tabs, selected, onSelect, onClose, onReorder, add } = p
  const scrollerRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const selRef = useRef<HTMLDivElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  /** 「+」上一刻的位置：页签增减时它从那儿滑过来；面板被拖宽拖窄时只跟着记，不滑 */
  const addAt = useRef<number | null>(null)
  /** 观察器回调读的是这一份（每次提交后更新），不是注册那一刻的闭包 */
  const latest = useRef(p)
  /** 上一刻摆好的模型；量不到（display: none / 宽度无效）时清空，下一次直接到位不滑 */
  const prevModel = useRef<StripModel | null>(null)
  /** 上一刻选中页签的槽位、露全时外侧要一起露出的宽度与页签条左内边距：滚动容器尺寸变化的轻路径拿它补视野，不重新量 */
  const placed = useRef<{ slot: TabSlot; reach: number; pad: number } | null>(null)
  /** 等着消失的页签：用页签条自己的 × / Delete / Backspace 关的。调用方可能弹确认框最后没关——页签还在就一直记着 */
  const closing = useRef<string | null>(null)
  /** 刚用 Alt+← / → 挪过的页签与期望的新顺序：React 挪节点会让它失焦，新顺序落地后把焦点还给它（只看一次；调用方没换就作罢） */
  const moving = useRef<{ id: string; order: readonly string[] } | null>(null)
  /** 上一次 sync 时轨道里的页签外壳（id → 元素）：刚被关掉的页签已被 React 摘下，它的元素只在这张表里还留着，给退场幽灵克隆 */
  const shells = useRef<ReadonlyMap<string, HTMLElement>>(new Map())
  /** 拖拽同步选中 / 写回顺序时立起：下一次 sync 直接到位（不滑、不播补位与幽灵），用完即清 */
  const snapNext = useRef(false)

  const order = tabs.map((t) => t.id)
  /** 进 Tab 键序的那一个：选中的；选中的 id 不在页签里（过渡状态）时退给第一个，键盘总进得来 */
  const focusable = order.includes(selected) ? selected : order[0]
  const fixedCount = fixedOf(tabs)
  const canClose = (t: ShelfTab): boolean => closableOf(t, onClose)

  const measure = useCallback((): StripModel | null => {
    const track = trackRef.current
    const corner = selRef.current?.querySelector<HTMLElement>('[data-part="l"]')
    if (!track || !corner || track.offsetWidth === 0) return null
    const base: Record<string, number> = {}
    const extra: Record<string, number> = {}
    for (const el of Array.from(track.children)) {
      if (!(el instanceof HTMLElement) || el.dataset.tabId === undefined) continue
      const more = el.querySelector<HTMLElement>(':scope > .cs-pagetab-more')
      const w = more ? layoutWidth(more) : 0
      base[el.dataset.tabId] = layoutWidth(el) - w
      extra[el.dataset.tabId] = w
    }
    const metrics: StripMetrics = { gap: parseFloat(getComputedStyle(track).columnGap) || 0, r: corner.offsetWidth, base, extra }
    const ids = latest.current.tabs.map((t) => t.id)
    if (!metricsValid(ids, metrics)) return null
    return { order: ids, selected: latest.current.selected, metrics }
  }, [])

  const drag = useTabDrag({
    track: () => trackRef.current,
    scroller: () => scrollerRef.current,
    model: measure,
    fixed: () => fixedCount,
    selectNow: (id) => {
      snapNext.current = true
      flushSync(() => onSelect(id))
      snapNext.current = false
    },
    reorderNow: (ids) => {
      // 被拖的就是选中的那个；React 挪节点可能让它失焦，新顺序落地后照键盘挪位的办法把焦点还给它
      moving.current = { id: latest.current.selected, order: ids }
      snapNext.current = true
      flushSync(() => onReorder?.(ids))
      snapNext.current = false
    },
    placeShape: (slot) => {
      const sel = selRef.current
      const r = prevModel.current?.metrics.r
      if (!sel || r === undefined) return
      sel.removeAttribute('data-anim')
      placeParts(sel, slot, r)
    }
  })

  /** 两端渐隐；值变了才写属性 */
  const fade = useCallback((): void => {
    const s = scrollerRef.current
    if (!s) return
    const f = edgeFade(s.scrollLeft, s.clientWidth, s.scrollWidth)
    if (s.dataset.fade !== f) s.dataset.fade = f
  }, [])

  /** 轻路径（只由滚动容器的尺寸变化触发）：先读后写，用上一刻记下的槽位补视野与渐隐；不量页签、不重摆形状 */
  const settleView = useCallback((): void => {
    const s = scrollerRef.current
    if (!s || s.clientWidth === 0) return
    const left = s.scrollLeft
    const cw = s.clientWidth
    const at = placed.current
    const next = at ? revealScrollLeft(at.slot, at.reach, at.pad, left, cw) : left
    const f = edgeFade(next, cw, s.scrollWidth)
    if (next !== left) s.scrollLeft = next
    if (s.dataset.fade !== f) s.dataset.fade = f
    if (addRef.current?.offsetParent) addAt.current = addRef.current.offsetLeft
  }, [])

  /** 量完把选中形状摆到位（该滑就滑），必要时把选中页签滚进视野；最后善后焦点 */
  const sync = useCallback((): void => {
    const scroller = scrollerRef.current
    const track = trackRef.current
    const sel = selRef.current
    const snap = snapNext.current
    snapNext.current = false
    if (!scroller || !track || !sel) return
    const ids = latest.current.tabs.map((x) => x.id)
    // 拖着 / 落下中：被拖的页签没了、页签集合变了、量不到 → 拖拽先放弃并清掉自己的痕迹，再照常摆
    drag.reconcile(ids)
    // 上一次的外壳表（刚被关掉的页签的元素还在里面）与这一次的；幽灵副本没有 data-tab-id，不进表
    const before = shells.current
    const now = new Map<string, HTMLElement>()
    for (const el of Array.from(track.children)) if (el instanceof HTMLElement && el.dataset.tabId !== undefined) now.set(el.dataset.tabId, el)
    shells.current = now
    const plus = addRef.current
    if (plus) {
      const from = addAt.current
      addAt.current = plus.offsetParent ? plus.offsetLeft : null
      // 选中形状没有上一刻可滑的那几次（第一次摆、刚从藏着回来）「+」也直接到位
      if (!snap && from !== null && addAt.current !== null && from !== addAt.current && prevModel.current && !prefersReduced()) {
        const tokens = readSwapTokens(track)
        holdStripWidth(scroller, playShift(plus, from - addAt.current, tokens), tokens)
      }
    }
    const model = measure()
    const slot = model ? tabSlots(model.order, model.selected, model.metrics).slots[model.selected] : undefined
    if (!model || !slot) {
      sel.removeAttribute('data-ready')
      prevModel.current = null
      placed.current = null
    } else {
      const prev = prevModel.current
      // 拖拽同步提交的那一次当作没有上一刻：直接到位
      const tr = stripTransition(snap ? null : prev, model, prefersReduced())
      // 拖着 / 落下中（上面核对过、拖拽还成立）：选中形状归拖拽——拖着时三段收起，落下时 placeShape 已摆到新槽位；
      // 这时按还没写回的旧顺序重摆，会在落下途中把脚摆回原槽位（任务 11 裁定 9）。armed 不算：拖起时 selectNow 那次同步提交就在 armed，
      // 形状照常摆到被拖的页签上。data-ready / 渐隐 / 视野照常
      const owned = drag.phase() === 'dragging' || drag.phase() === 'dropping'
      if (!owned) {
        if (tr.shape === 'slide') sel.setAttribute('data-anim', '')
        else sel.removeAttribute('data-anim')
        placeParts(sel, slot, model.metrics.r)
      }
      sel.setAttribute('data-ready', '')
      // 摆完形状再播：关页签 / 选中多出 ⋯ / 键盘挪位时其余页签从旧槽位滑过来，关掉的留一份副本在原槽位淡出。
      // 减弱动态 / 尺寸变了时 stripTransition 给的是空表；有事要播才现读令牌。
      // 按下到收尾之间（拖着 / 落下中，外部改了选中 / 页签名 / 字号档）不播：页签的位移归拖拽写的内联 translate，
      // WAAPI 补位叠上去会盖住它、放完又跳回来；页签集合变了的那种上面 reconcile 已经放弃了拖拽，照常播
      if (drag.phase() === 'idle' && (tr.ghosts.length > 0 || Object.keys(tr.shifts).length > 0)) {
        const tokens = readSwapTokens(track)
        playShifts(track, tr.shifts, tokens)
        for (const g of tr.ghosts) {
          const node = before.get(g.id)
          if (node) playTabGhost(track, node, g.slot, tokens, fade)
        }
      }
      const pad = parseFloat(getComputedStyle(scroller).paddingLeft) || 0
      // 露全时连同外侧的整段内边距（脚宽 r + --sp-4）：第一个 / 最后一个页签就滚到头，两端渐隐不会盖住它外侧的脚
      // （只露到脚时还差 --sp-4 没到头，data-fade 停在 both——任务 8 真机 tabs-overflow）
      const reach = Math.max(model.metrics.r, pad)
      // 每次完整 sync 都补视野（已经露全时 revealScrollLeft 返回原值、不写）：选中 / 顺序变了（右边缘连按 Alt+→ 时被挪的页签
      // 不能挪出视野，焦点是带 preventScroll 还回去的），以及只换字号档 / 语言、页签变宽把选中的挤出视野（任务 8 真机 tabs-tier）
      const left = scroller.scrollLeft
      const next = revealScrollLeft(slot, reach, pad, left, scroller.clientWidth)
      if (next !== left) scroller.scrollLeft = next
      fade()
      prevModel.current = model
      placed.current = { slot, reach, pad }
    }

    // 焦点善后（计划层取法 15）：只在焦点原本在页签条里或已经掉到 body 时动；用户已经点了别处就不抢
    const active = document.activeElement
    const ours = !active || active === document.body || track.contains(active)
    const gone = closing.current
    if (gone !== null && !ids.includes(gone)) {
      closing.current = null
      if (ours) focusTab(track, latest.current.selected)
    }
    const moved = moving.current
    if (moved !== null) {
      moving.current = null
      if (ours && sameOrder(ids, moved.order)) focusTab(track, moved.id)
    }
  }, [measure, fade, drag])

  useBeforePaint(() => {
    latest.current = p
  })
  const signature = JSON.stringify([tabs.map((t) => [t.id, t.label]), selected])
  useBeforePaint(() => {
    sync()
  }, [signature, sync])
  // 轨道的宽度随页签宽度变（字号档、语言、⋯ 的宽度、从 display: none 回来）→ 完整 sync；
  // 滚动容器只随面板宽度变 → 轻路径。同一次回调里两者都有就只走完整 sync（渐隐与视野都由它补）
  useBeforePaint(() => {
    const track = trackRef.current
    const scroller = scrollerRef.current
    if (!track || !scroller || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => (entries.some((x) => x.target === track) ? sync() : settleView()))
    ro.observe(track)
    ro.observe(scroller)
    return () => ro.disconnect()
  }, [sync, settleView])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // 拖着时的按键不归页签条（Esc 由拖拽自己在 window 上听；别的键不该把拖到一半的页签放下）
    if (drag.phase() === 'dragging') return
    // 落下没放完就按键：先收尾——它同步写回新顺序、重新提交一次。所以下面的页签、顺序、固定个数、回调一律读收尾之后的
    // latest.current，不读这次渲染闭包里的 tabs / order / fixedCount（按旧顺序算，Alt+← / → 会把错的顺序写回存档、← / → 选错邻居）
    drag.flush()
    const cur = latest.current
    const track = trackRef.current
    const tabEl = e.target instanceof Element ? e.target.closest('[role="tab"]') : null
    if (!track || !tabEl || !track.contains(tabEl)) return
    const id = tabEl.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId
    const tab = cur.tabs.find((t) => t.id === id)
    if (!tab) return
    const ids = cur.tabs.map((t) => t.id)
    const action = stripKeyAction(e, tab.id, ids, fixedOf(cur.tabs), { close: closableOf(tab, cur.onClose), move: !!cur.onReorder && !tab.fixed })
    moving.current = null
    if (!action) return
    e.preventDefault()
    e.stopPropagation()
    if (action.type === 'select') {
      cur.onSelect(action.id)
      focusTab(track, action.id)
    } else if (action.type === 'close') {
      closing.current = action.id
      cur.onClose?.(action.id)
    } else {
      moving.current = { id: tab.id, order: action.order }
      cur.onReorder?.(action.order)
    }
  }

  const strip = (
    <div className="cs-pagetabs" data-cs-strip={name} data-fade="none" ref={scrollerRef} onScroll={fade}>
      <div className="cs-pagetabs-track" role="tablist" aria-label={label} ref={trackRef} onKeyDown={onKeyDown}>
        <div className="cs-pagetabs-sel" aria-hidden="true" ref={selRef}>
          {PARTS.map((part) => (
            <i key={part} data-part={part} />
          ))}
        </div>
        {tabs.map((t) => {
          const on = t.id === selected
          const closable = canClose(t)
          return (
            <div
              key={t.id}
              className={closable ? 'cs-pagetab cs-tab' : 'cs-pagetab'}
              data-tab-id={t.id}
              data-selected={on ? '' : undefined}
              data-fixed={t.fixed ? '' : undefined}
              // 拖拽只从可换位的页签按下开始；其余几个事件只认这次按下的指针，别的页签上收到也无害。
              // lostpointercapture 走 drag.lost：只认外壳自己的（触屏 / 笔时子元素丢隐式捕获冒上来的那一下不是松手）
              onPointerDown={onReorder && !t.fixed ? (e) => drag.down(t.id, e) : undefined}
              onPointerMove={drag.move}
              onPointerUp={drag.up}
              onPointerCancel={drag.up}
              onLostPointerCapture={drag.lost}
            >
              <button
                // 调用方的 attrs 先铺，下面这几项是配对与选中的根据，写在后面、attrs 盖不掉（终审 M6）
                {...t.attrs}
                type="button"
                role="tab"
                id={tabDomId(idBase, t.id)}
                aria-controls={t.noPanel ? undefined : panelDomId(idBase, t.id)}
                aria-selected={on}
                tabIndex={t.id === focusable ? 0 : -1}
                data-label={t.label}
                aria-keyshortcuts={keyShortcuts(!!onReorder && !t.fixed, closable)}
                onClick={() => {
                  // 拖拽手势自己合成的那一下 click：什么都不做（不 flush，落下动画照放）。
                  // flush 只改顺序、不改选中，也不增删页签：下面的 on / t 不受它影响，不用改读 latest
                  if (drag.consumeClick(t.id)) return
                  drag.flush()
                  if (!on) onSelect(t.id)
                }}
              >
                <span className="cs-pagetab-label">{t.label}</span>
              </button>
              {on && t.more ? <span className="cs-pagetab-more">{t.more}</span> : null}
              {closable ? (
                <button
                  type="button"
                  className="cs-pagetab-x"
                  aria-label={t.closeLabel}
                  tabIndex={-1}
                  onClick={() => {
                    // 同上：flush 不增删页签，t.id 仍在
                    drag.flush()
                    closing.current = t.id
                    onClose?.(t.id)
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
  if (!add) return strip
  return (
    <div className="cs-tabrow">
      {strip}
      <button
        ref={addRef}
        type="button"
        className="ui-btn ui-btn--icon ui-btn--ghost cs-tab-add"
        data-cs-add={name}
        aria-label={add.label}
        aria-disabled={add.full ? true : undefined}
        data-tip={add.full ?? add.label}
        onClick={(e) => {
          if (add.full) return
          add.run()
          // 空的新页签本来就开着：再点「+」是回到它，焦点也回去（新开出来的那个，挂上时自己会拿）
          const input = e.currentTarget.closest('.conversation-shelf')?.querySelector<HTMLElement>(`[data-shelf-new="${name}"] input`)
          if (input) focusSoon(input)
        }}
      >
        <PlusIcon size={16} />
      </button>
    </div>
  )
}
