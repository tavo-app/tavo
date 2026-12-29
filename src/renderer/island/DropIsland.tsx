import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useT } from './i18n.ts'
import { type DropTargets, type DropView, type DropVoice } from '../../shared/islandDrop.ts'
import { Dango, DangoFrameArt } from '../src/ui/mascot/Dango'
import { SwapText } from '../src/ui/motion/SwapText'
import { projectCountLabel } from './islandCount.ts'
import { GROW_DELAY_MS, MORPH_MS, type Size } from './shellMorph.ts'
import { DropPicker, refusedText } from './DropPicker.tsx'
import { DropBubble } from './DropBubble.tsx'
import { screenOf } from './dropList.ts'
import { useSpokenText } from './useSpokenText.ts'
import './drop.css'

const PICK_W = 600
/** 选对话那一屏的高：上下边距 14 + 文件行 50 + 左右两列 264；松手后多一行搜索框 42（drop.css 里同样的数） */
const PICK_H = 328
const FIND_H = 42
const PEEK_W = 382
const PEEK_H = 40
const BUB_W = 500
const BUB_TOP = 10
/** 气泡右上角的 × 伸出去一点，命中区要把它包进来 */
const BUB_PAD = 8
/** 停在项目上多久换过去；停在翻页键上多久翻一页、之后多久接着翻 */
const HOLD_PROJ_MS = 220
const HOLD_PAGE_MS = 450
const AGAIN_PAGE_MS = 900
/** 选中之后亮一下再收：让人看见选的是哪个 */
const PICKED_MS = 260

type DragAt = { phase: 'enter' | 'over' | 'leave' | 'drop'; x?: number; y?: number }

const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
const nod = (el: Element | null | undefined): void => {
  if (el && !calm()) el.animate([{ transform: 'none' }, { transform: 'scale(1.16, 0.78)', offset: 0.28 }, { transform: 'scale(0.94, 1.1)', offset: 0.62 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' })
}

/** 走了的那一屏多留 ms 毫秒播退场 */
function useLinger<T extends string>(key: T | null, ms: number): T | null {
  const [gone, setGone] = useState<T | null>(null)
  const was = useRef(key)
  useLayoutEffect(() => {
    const from = was.current
    was.current = key
    if (from === key || !from) return
    setGone(from)
    const t = window.setTimeout(() => setGone(null), ms)
    return () => window.clearTimeout(t)
  }, [key, ms])
  return gone === key ? null : gone
}

export function DropIsland({ view, targets, voice, rootRef, bar, start, barH, notchW, fresh, leaving, dragAt, rootProps, onClosed }: {
  view: DropView
  targets: DropTargets | null
  voice: DropVoice
  rootRef: React.RefObject<HTMLDivElement>
  /** 平时那条折叠条的宽高（收尾时回到它） */
  bar: Size
  /** 拿起文件那一刻岛有多大 */
  start: Size
  barH: number
  notchW: number
  /** 岛是为这次拖放才出来的：播从上沿垂下来的进场 */
  fresh: boolean
  leaving: boolean
  /** Electron 岛的网页拖放事件从这里递进来 */
  dragAt: React.MutableRefObject<((e: DragAt) => void) | null>
  rootProps: React.HTMLAttributes<HTMLDivElement>
  onClosed: () => void
}): JSX.Element {
  const tr = useT()
  const pinned = notchW > 0
  const { stage } = view
  const over = stage === 'over'
  const dragging = stage === 'aware' || over
  const refusedAfter = stage === 'receipt' && !view.receipt
  const body: 'peek' | 'pick' | 'no' | null = stage === 'aware' ? 'peek' : over || stage === 'held' ? 'pick' : refusedAfter ? 'no' : null
  const bubble: 'bubble' | null = stage === 'compose' || stage === 'sending' || (stage === 'receipt' && !!view.receipt) ? 'bubble' : null

  // ── 外壳宽高 ──
  const pad = pinned ? 0 : 8 // 外接屏形态四角大，里面多留一点
  const w = body === 'pick' ? PICK_W : body ? Math.max(PEEK_W, bar.w) : bar.w
  const h = body === 'pick' ? barH + PICK_H + pad + (stage === 'held' && !view.refused ? FIND_H : 0) : body ? barH + PEEK_H : bar.h
  const [size, setSize] = useState<Size>(start)
  /** 往大里变时晚一点起步：等窗口先撑开（同 shellMorph.ts 的先撑后收） */
  const grow = useRef(0)
  /** 根节点占多大（= 报出去的命中区）：过渡途中取新旧里大的 */
  const [room, setRoom] = useState<Size>(start)
  const shellRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    void shellRef.current?.offsetWidth // 让起点先生效，改终点才会过渡
    setRoom((r) => ({ w: Math.max(r.w, w), h: Math.max(r.h, h) }))
    const box = shellRef.current
    grow.current = box && (w > box.offsetWidth || h > box.offsetHeight) ? GROW_DELAY_MS : 0
    setSize({ w, h })
    const t = window.setTimeout(() => setRoom({ w, h }), calm() ? 0 : MORPH_MS + GROW_DELAY_MS + 30)
    return () => window.clearTimeout(t)
  }, [w, h])

  // 收尾：外壳收回平时那条，再把岛交还
  const closed = useRef(onClosed)
  closed.current = onClosed
  useEffect(() => {
    if (stage !== 'off') return
    const t = window.setTimeout(() => closed.current(), calm() ? 0 : MORPH_MS + 40)
    return () => window.clearTimeout(t)
  }, [stage])

  // ── 在看哪一屏 ──
  const [picked, setPicked] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const screen = useMemo(() => screenOf(targets ?? { projects: [], chats: [] }, picked, page, query), [targets, picked, page, query])
  const openProj = useCallback((id: string): void => { setPicked(id); setPage(0); setQuery('') }, [])
  const pageRef = useRef(screen)
  pageRef.current = screen
  const flip = useCallback((d: number): boolean => {
    const { page: at, pages } = pageRef.current
    const next = Math.min(pages - 1, Math.max(0, at + d))
    if (next === at) return false
    setPage(next)
    return true
  }, [])

  // ── 选中一个 ──
  const spoken = useSpokenText(voice, bubble === 'bubble' && stage !== 'receipt')
  const { land } = spoken
  const from = useRef<DOMRect | null>(null)
  const choosing = useRef(0)
  useEffect(() => () => window.clearTimeout(choosing.current), [])
  const choose = useCallback((id: string, el: HTMLElement | null): void => {
    if (choosing.current) return
    const r = el?.getBoundingClientRect() ?? null
    from.current = r
    if (el && r) {
      el.style.setProperty('--px', '22px')
      el.style.setProperty('--py', `${r.height / 2}px`)
      el.setAttribute('data-pulse', '')
      nod(el.querySelector('.st-dg, .isd-still'))
    }
    choosing.current = window.setTimeout(() => {
      choosing.current = 0
      window.island.drop?.({ op: 'choose', target: id, at: land() })
    }, el && !calm() ? PICKED_MS : 0)
  }, [land])

  // ── 拖着的时候：按坐标找光标压着哪一格 ──
  const [hot, setHot] = useState<string | null>(null)
  const [eye, setEye] = useState(0)
  const hold = useRef<{ key: string | null; timer: number }>({ key: null, timer: 0 })
  const viewRef = useRef(view)
  viewRef.current = view
  const lastAt = useRef<{ x: number; y: number } | null>(null)
  const rest = useCallback((key: string | null): void => {
    if (hold.current.key === key) return
    window.clearTimeout(hold.current.timer)
    hold.current = { key, timer: 0 }
    if (key?.startsWith('proj:')) hold.current.timer = window.setTimeout(() => openProj(key.slice(5)), HOLD_PROJ_MS)
    else if (key?.startsWith('pg:')) {
      const again = (): void => { if (flip(Number(key.slice(3)))) hold.current.timer = window.setTimeout(again, AGAIN_PAGE_MS) }
      hold.current.timer = window.setTimeout(again, HOLD_PAGE_MS)
    }
  }, [flip, openProj])
  const tileAt = (x: number, y: number): HTMLElement | null =>
    viewRef.current.refused ? null : (document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-chat], [data-proj], [data-pg]:not(:disabled)') ?? null)
  const keyOf = (el: HTMLElement | null): string | null =>
    !el ? null : el.dataset.chat ? `chat:${el.dataset.chat}` : el.dataset.proj ? `proj:${el.dataset.proj}` : `pg:${el.dataset.pg}`
  const moved = useCallback((x: number, y: number): void => {
    lastAt.current = { x, y }
    const shell = shellRef.current?.getBoundingClientRect()
    if (shell) {
      shellRef.current?.style.setProperty('--ex', `${x - shell.left}px`)
      shellRef.current?.style.setProperty('--ey', `${y - shell.top}px`)
      setEye(Math.max(-1, Math.min(1, Math.round((x - shell.left - 30) / 160))))
    }
    const el = tileAt(x, y)
    if (el?.dataset.chat) {
      const r = el.getBoundingClientRect()
      el.style.setProperty('--mx', `${x - r.left}px`)
      el.style.setProperty('--my', `${y - r.top}px`)
    }
    const key = keyOf(el)
    setHot(key)
    rest(key)
  }, [rest])
  const left = useCallback((): void => { lastAt.current = null; setHot(null); rest(null) }, [rest])
  const dropped = useCallback((x: number, y: number): void => {
    const el = tileAt(x, y)
    left()
    if (el?.dataset.chat) choose(el.dataset.chat, el)
  }, [choose, left])
  const drag = useRef({ moved, left, dropped })
  drag.current = { moved, left, dropped }
  // 翻了页 / 换了项目，光标没动：底下已经是另一格了，重算一次
  useEffect(() => { const p = lastAt.current; if (p) drag.current.moved(p.x, p.y) }, [screen, stage])

  // 原生宿主：系统拖放由宿主收，坐标发过来；Electron 岛由 Island.tsx 的网页拖放事件递过来
  useEffect(() => {
    const on = (e: DragAt): void => {
      if (e.phase === 'leave') drag.current.left()
      else if (e.phase === 'drop') drag.current.dropped(e.x ?? 0, e.y ?? 0)
      else drag.current.moved(e.x ?? 0, e.y ?? 0)
    }
    dragAt.current = on
    const off = window.island.onDrag?.(on)
    return () => { off?.(); dragAt.current = null }
  }, [dragAt])

  // 项目很多时，停在左列上下沿自动滚
  useEffect(() => {
    if (!over) return
    const t = window.setInterval(() => {
      const p = lastAt.current
      const col = shellRef.current?.querySelector<HTMLElement>('.isd-pcol')
      if (!p || !col || col.scrollHeight <= col.clientHeight) return
      const r = col.getBoundingClientRect()
      if (p.x < r.left || p.x > r.right) return
      const d = p.y > r.bottom - 26 && p.y < r.bottom + 14 ? 5 : p.y < r.top + 20 && p.y > r.top - 4 ? -5 : 0
      if (!d) return
      const was = col.scrollTop
      col.scrollTop += d
      if (col.scrollTop !== was) drag.current.moved(p.x, p.y)
    }, 16)
    return () => window.clearInterval(t)
  }, [over])

  // 文件进岛、落下的那一下，团子点个头
  const dango = useRef<HTMLSpanElement>(null)
  useEffect(() => { if (stage !== 'off') nod(dango.current) }, [stage])

  // ── 键盘 ──
  const keys = stage === 'held' || stage === 'compose' || stage === 'sending'
  useEffect(() => { window.island.wantKey?.(keys) }, [keys])
  useEffect(() => () => window.island.wantKey?.(false), [])
  useEffect(() => {
    if (!keys) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      window.island.drop?.({ op: 'cancel' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys])

  const back = (): void => window.island.drop?.({ op: 'back' })

  // ── 画 ──
  const bodyGone = useLinger(body, 130)
  const bubbleGone = useLinger(bubble, 240)
  const lastBubble = useRef(view)
  if (bubble) lastBubble.current = view
  const [bubH, setBubH] = useState(58)
  const showBubble = bubble ?? bubbleGone
  const label = tr(bubble ? (stage === 'receipt' ? 'island.drop.sent' : stage === 'sending' || spoken.waiting ? 'island.drop.sending' : spoken.listening ? 'island.drop.listening' : 'island.drop.waitSend')
    : refusedAfter ? 'island.drop.refused' : 'island.drop.toWhom')
  const bodyOf = (k: 'peek' | 'pick' | 'no'): JSX.Element =>
    k === 'peek' ? (
      <div className="isd-peek">
        <svg className="isd-up" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 13V3.5M4 7l4-4 4 4" /></svg>
        {tr('island.drop.here')}<small>{tr('island.drop.hereSub')}</small>
      </div>
    ) : k === 'no' ? <div className="isd-peek no" role="alert">{refusedText(view, tr)}</div>
      : <DropPicker view={view} targets={targets} screen={screen} query={query} hot={hot} dragging={dragging} onPick={(id, el) => { if (stage === 'held') choose(id, el) }} onProj={openProj} onPage={flip} onQuery={(q) => { setQuery(q); setPage(0) }} />
  const bodies = [bodyGone, body].filter((k): k is 'peek' | 'pick' | 'no' => !!k)
  const rootW = showBubble ? Math.max(room.w, BUB_W + BUB_PAD * 2) : room.w
  const rootH = showBubble ? Math.max(room.h, barH + BUB_TOP + bubH + BUB_PAD) : room.h

  return (
    <div className="isl-root isd" ref={rootRef} {...rootProps} data-stage={stage} style={{ ...rootProps.style, width: rootW, height: rootH, '--isd-bar': `${barH}px`, '--isd-pick-w': `${PICK_W - 32}px`, '--isd-bub-top': `${barH + BUB_TOP}px` } as React.CSSProperties}>
      <div className="isd-stage">
        <div className={`isl-shell ${pinned ? 'pinned' : 'floating'}${leaving ? ' leaving' : fresh ? ' entering' : ''}${over ? ' over' : ''}`} ref={shellRef} style={{ width: size.w, height: size.h, transitionDelay: `${grow.current}ms` }}
          onClick={() => { if (stage === 'compose') back() }}>
          <i className="isl-edge" aria-hidden="true" />
          {pinned && <i className="isl-edge-arc" aria-hidden="true" />}
          <div className="isl-toprow" style={{ height: barH }}>
            <div className="isl-ear left">
              <span ref={dango} className="isl-dango live">
                {dragging ? <DangoFrameArt state="wait" size={24} frame={{ eyeDx: eye, earOn: true }} /> : <Dango state={stage === 'receipt' && view.receipt ? 'done' : 'run'} size={24} pauseWhenBlurred={false} />}
              </span>
              <span className="isl-earlabel"><SwapText text={label} /></span>
            </div>
            {pinned ? <div className="isl-gap" style={{ width: notchW }} /> : <span className="isl-spacer" />}
            <div className="isl-ear right">{body === 'pick' && targets && <span className="isl-earcount">{projectCountLabel(tr, targets.projects.length)}</span>}</div>
          </div>
          {bodies.map((k) => <div key={k} className={`isd-body${k === body ? '' : ' out'}`} data-kind={k}>{bodyOf(k)}</div>)}
        </div>
      </div>
      {showBubble && (
        <DropBubble key="bubble" view={lastBubble.current} voice={voice} spoken={spoken}
          leaving={bubble ? null : stage === 'off' ? 'up' : 'fade'} from={from.current} onSize={setBubH} onBack={back} />
      )}
    </div>
  )
}
