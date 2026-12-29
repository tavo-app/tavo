// 团队卡片层：画布旁边的独立覆盖层（不在 state.canvas 里 → 不落个人 canvas.json、不进撤销 / MCP / 小地图 / fitAll）。
// 与 CanvasShapeLayer 同一套规矩：useViewportDom 直写 transform（组件不订阅镜头）、不加 will-change、
// pointer-events:none 只让卡片自己 auto、非画布视图或有最大化节点时不渲染。
// 草稿卡 TeamNoteDraft（画布空白处右键放便签）也挂在 .team-card-world 里：与卡片同一坐标系，落点 = 点击点。
import { hostLabelOf } from '../teamViewModel.ts'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../../store'
import { liveMaximizedNode } from '../../../store/canvas/selectors'
import { spaceContentRects } from '../../../store/spacesSlice'
import { fitViewportToRects } from '../../../store/spaces/spaceOps'
import { VP_SCALE_MIN } from '../../../store/canvas/persist'
import { useT } from '../../../i18n.ts'
import { CanvasContextMenu, menuBelow, type CanvasMenuItem, type MenuPoint } from '../../../ui/CanvasContextMenu'
import { useViewportDom } from '../../canvas/viewportDom'
import { useCanvasDrag } from '../../canvas/useResizeDrag.ts'
import { useCanvasWheelPassthrough } from '../../canvas/wheelPassthrough'
import { isTeamSpace } from '../../../../../shared/spaces.ts'
import type { Card } from '../../../../../shared/roomCards.ts'
import { useRoomStatusSnapshot } from '../roomStatusStore.ts'
import { layerNotice, canPublish, canEditCard, canWithdrawCard, effectiveStale, perspectiveOf } from './cardsModel.ts'
import { useTeamCards } from './cardsStore.ts'
import { isMiniScale, CARD_W, estimateCardHeight, type Rect } from './cardLayout.ts'
import { cancelPrune, getPositions, noteCardHeight, protectPositionIds, reconcilePrune, useCardPositions } from './cardPositions.ts'
import { TeamCard } from './TeamCard.tsx'
import { TeamNoteDraft } from './TeamNoteDraft.tsx'
import { teamViewOf } from '../teamViewModel.ts'
import { TASK_WIN_H, TASK_WIN_W, TaskWindowCard, taskWinPosId } from '../tasks/TaskWindowCard.tsx'
import { openTaskWindow } from '../tasks/taskPanelActions.ts'
import { CLICK_MAX_MOVE } from '../tasks/taskPanelClose.ts'
import { useTaskPanelState } from '../tasks/taskPanelStore.ts'
import { taskMembersOf, taskWindows, type TaskWindow } from '../tasks/tasksModel.ts'
import { useTeamTasks } from '../tasks/tasksStore.ts'
import { useNoteDraft } from './noteDraftStore.ts'
import { withdrawCard } from './teamCardOps.ts'
import './teamCards.css'

/** 本会话已做过「首次适应镜头」判定的空间（不论有没有适应，之后都不再动用户的镜头） */
const fitted = new Set<string>()
/** 双击空白插入卡片时调用：用户正看着双击的那一处，这个空间的第一张卡发布后别再做「首次装进视野」——
 *  那一下会挪镜头，卡片虽然落在双击处的世界坐标上，屏幕上却跳走了（verify-team-dblclick 第 3 条实测） */
export const skipFirstFit = (spaceId: string): void => { fitted.add(spaceId) }

const viewSize = (): { w: number; h: number } => {
  const vp = document.querySelector('.canvas-viewport') as HTMLElement | null
  return { w: vp?.clientWidth || window.innerWidth, h: vp?.clientHeight || window.innerHeight }
}

export function TeamCardLayer({ onEdit }: { onEdit?: (card: Card) => void } = {}): JSX.Element | null {
  const t = useT()
  const spaceId = useStore((s) => s.canvas.activeSpaceId)
  const isTeam = useStore((s) => isTeamSpace(s.spaces.find((x) => x.id === spaceId)))
  const viewMode = useStore((s) => s.viewMode)
  const maximized = !!useStore(liveMaximizedNode)
  const mini = useStore((s) => isMiniScale(s.canvas.viewport.scale)) // 只在跨过 0.5 阈值时重渲染
  const layerRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  useViewportDom([worldRef])
  // 缩小精简模式的字号 / 色条按 1/scale 反算，让屏幕上仍是 13px（--z 由这里直写，不让组件订阅镜头）
  const writeZ = (): void => worldRef.current?.style.setProperty('--z', String(useStore.getState().canvas.viewport.scale))
  // 每次渲染后补写一次：层可能是这次才挂上（先缩到 <0.5 再切进团队空间），订阅那边要等下一次镜头变化才写
  useLayoutEffect(() => { if (mini) writeZ() })
  useEffect(() => (mini ? useStore.subscribe(writeZ) : undefined), [mini]) // eslint-disable-line react-hooks/exhaustive-deps
  const st = useRoomStatusSnapshot()
  const perspNow = isTeam ? perspectiveOf(spaceId, st) : null
  // perspectiveOf 每次返回新对象；字段没变就沿用旧引用，TeamCard 的 memo 才不会被它击穿
  const perspRef = useRef<typeof perspNow>(null)
  const sameP = perspRef.current && perspNow && perspRef.current.role === perspNow.role && perspRef.current.authorId === perspNow.authorId &&
    perspRef.current.online === perspNow.online && perspRef.current.closed === perspNow.closed
  perspRef.current = sameP ? perspRef.current : perspNow
  const persp = perspRef.current
  const active = persp !== null && viewMode === 'canvas' && !maximized
  const snap = useTeamCards(persp ? spaceId : null)
  const { cards, ready } = snap
  const stale = effectiveStale(snap, persp)
  const notice = layerNotice(snap, persp)
  const positions = useCardPositions(persp ? spaceId : null)
  // 成员任务窗口卡：任务摘要的按人投影（不占卡片上限；位置存进同一份本机位置文件，位置 id = tw:<成员>）
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  const taskSnap = useTeamTasks(persp ? spaceId : null)
  const panelSt = useTaskPanelState()
  const teamView = useMemo(() => (space && st ? teamViewOf(space, st, Date.now(), { selfName: t('teamspace.self') }) : null), [space, st, t])
  const windowsRaw = useMemo(() => {
    const members = taskMembersOf(teamView)
    return taskWindows(members, taskSnap.tasks, members.find((m) => m.you)?.id ?? '')
  }, [teamView, taskSnap.tasks])
  // teamView 依赖房间状态快照，每次更新都会重算出一份新数组；按内容指纹稳定化：内容没变就沿用同一个数组引用，TaskWindowCard 的 memo 才不被击穿
  const windowsFp = JSON.stringify(windowsRaw)
  const windows = useMemo(() => windowsRaw, [windowsFp])
  const winRects = useMemo((): Rect[] => windows.flatMap((w) => {
    const p = positions.pos[taskWinPosId(w.memberId)]
    return p ? [{ x: p.x, y: p.y, w: TASK_WIN_W, h: TASK_WIN_H }] : []
  }), [windows, positions.pos])
  const draft = useNoteDraft(persp ? spaceId : null)
  const [now, setNow] = useState(() => Date.now())
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<(MenuPoint & { card: Card }) | null>(null)

  useCanvasWheelPassthrough(layerRef, active, () => false)
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id) }, [])

  // 新出现的卡片（非首次载入）加出生动效
  const known = useRef<{ space: string | null; ids: Set<string> | null }>({ space: null, ids: null })
  const bornIds = useRef(new Set<string>())
  if (known.current.space !== spaceId) known.current = { space: spaceId, ids: null }
  if (ready) {
    if (known.current.ids) for (const c of cards) if (!known.current.ids.has(c.id)) bornIds.current.add(c.id)
    known.current.ids = new Set(cards.map((c) => c.id))
  }

  const worldView = (): Rect => {
    const vp = useStore.getState().canvas.viewport
    const sz = viewSize()
    return { x: -vp.x / vp.scale, y: -vp.y / vp.scale, w: sz.w / vp.scale, h: sz.h / vp.scale }
  }

  // 给没有位置的卡片分配空位（避开别的卡片和个人画布内容）
  useEffect(() => {
    if (!active || !persp || !positions.loaded || !ready) return
    positions.place(cards, worldView(), [...spaceContentRects(useStore.getState(), spaceId), ...winRects])
  }, [active, persp !== null, positions.loaded, ready, cards, spaceId])

  // 任务窗口卡的位置 id 不在卡片列表里：声明给位置清理（否则每次清理都会把它们的保存位置当成「已撤回的卡片」删掉，D27），再给没位置的窗口卡分配空位
  useEffect(() => {
    if (!persp) return
    protectPositionIds(spaceId, windows.map((w) => taskWinPosId(w.memberId)))
  }, [persp !== null, spaceId, windows]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active || !persp || !positions.loaded || windows.length === 0) return
    positions.placeBoxes(windows.map((w) => ({ id: taskWinPosId(w.memberId), w: TASK_WIN_W, h: TASK_WIN_H })), worldView(), spaceContentRects(useStore.getState(), spaceId), cards)
  }, [active, persp !== null, positions.loaded, windows, spaceId])

  // 卡片集合变了：去抖清掉已不存在的卡片的保存位置。不可信时（未就绪 / 未同步 / 过期 / 截断 / 出错）不清，也取消已排的清理（空列表不代表卡片没了）
  useEffect(() => {
    if (!persp) return
    reconcilePrune(spaceId, snap, stale)
    return () => cancelPrune(spaceId) // 变得不可信（过期 / 截断 / 出错）或卸载时，把还没到点的旧清理一并取消
  }, [persp !== null, ready, stale, snap.synced, snap.truncated, snap.error, cards, spaceId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 首次进入一个没存过镜头的团队空间：把个人内容 + 卡片一起装进视野（只做一次，之后不动用户的镜头）
  useEffect(() => {
    if (!active || !persp || !ready || !positions.loaded || cards.length === 0 || fitted.has(spaceId)) return
    // 位置在运行时读：没保存位置的卡片是上面 place 那个 effect 在同一次提交里才分配的，渲染闭包里的 pos 还看不到
    const pos = getPositions(spaceId).pos
    if (cards.some((c) => !pos[c.id])) return // 还有没落位的，等 pos 变化后再来
    fitted.add(spaceId) // 真正做出判定才记下，之后不再动用户的镜头
    const s = useStore.getState()
    if (s.canvas.spaceViewports[spaceId]) return
    const rects: Rect[] = [...spaceContentRects(s, spaceId), ...cards.map((c) => ({ x: pos[c.id].x, y: pos[c.id].y, w: CARD_W, h: estimateCardHeight(c) }))]
    const vp = fitViewportToRects(rects, viewSize(), 60, VP_SCALE_MIN, 1)
    if (vp) s.setViewport(vp)
  }, [active, persp !== null, ready, positions.loaded, positions.pos, spaceId, cards])

  // 拖动：走共用画布拖拽（useCanvasDrag：划过插件 iframe 不丢 mouseup、Esc / 失焦收尾）+ rAF 合并；不进 canvasSel、不进撤销
  const beginDrag = useCanvasDrag()
  // 回调给 memo(TeamCard)：引用恒定，需要的最新值放 ref 里读（否则每次渲染都是新函数，memo 白做）
  const live = useRef({ positions, beginDrag, spaceId, persp, onEdit })
  live.current = { positions, beginDrag, spaceId, persp, onEdit }
  const onDragStart = useCallback((e: React.PointerEvent, card: Card): void => {
    const { positions, beginDrag } = live.current
    const p = positions.pos[card.id]
    // 不能 preventDefault：取消 pointerdown 会让浏览器不再派发兼容的 mousemove / mouseup，共用拖拽就收不到了（选字靠 CSS user-select:none 挡）
    if (!p || e.button !== 0) return
    const sx = e.clientX, sy = e.clientY, ox = p.x, oy = p.y
    const last = { x: ox, y: oy, moved: false, raf: 0 }
    const flush = (): void => { last.raf = 0; positions.setLocal(card.id, last.x, last.y) }
    beginDrag(
      (ev) => {
        const k = useStore.getState().canvas.viewport.scale
        last.x = ox + (ev.clientX - sx) / k
        last.y = oy + (ev.clientY - sy) / k
        last.moved = true
        if (!last.raf) last.raf = requestAnimationFrame(flush)
      },
      () => {
        if (last.raf) cancelAnimationFrame(last.raf)
        if (last.moved) positions.commit(card.id, last.x, last.y)
      }
    )
  }, [])
  const onHeight = useCallback((id: string, h: number): void => noteCardHeight(live.current.spaceId, id, h), [])
  // 任务窗口卡的拖动：同一套共用拖拽；位移 < 4px 抬起 = 点击（打开右侧面板），超过才开始移动并落盘位置；Esc / 失焦 / 卸载收尾（没有 mouseup）不算点击
  const onWinDragStart = useCallback((e: React.PointerEvent, win: TaskWindow): void => {
    const { positions, beginDrag } = live.current
    const id = taskWinPosId(win.memberId)
    const p = positions.pos[id]
    if (!p || e.button !== 0) return
    const sx = e.clientX, sy = e.clientY, ox = p.x, oy = p.y
    const last = { x: ox, y: oy, moved: false, raf: 0 }
    const flush = (): void => { last.raf = 0; positions.setLocal(id, last.x, last.y) }
    beginDrag(
      (ev) => {
        if (!last.moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < CLICK_MAX_MOVE) return
        const k = useStore.getState().canvas.viewport.scale
        last.x = ox + (ev.clientX - sx) / k
        last.y = oy + (ev.clientY - sy) / k
        last.moved = true
        if (!last.raf) last.raf = requestAnimationFrame(flush)
      },
      (up) => {
        if (last.raf) cancelAnimationFrame(last.raf)
        if (last.moved) positions.commit(id, last.x, last.y)
        else if (up) openTaskWindow(live.current.spaceId, win.memberId)
      }
    )
  }, [])
  const onWinOpen = useCallback((win: TaskWindow): void => { openTaskWindow(live.current.spaceId, win.memberId) }, [])
  const onWinReview = useCallback((win: TaskWindow): void => { openTaskWindow(live.current.spaceId, win.memberId, { scrollTo: 'review' }) }, [])
  const onMenuCb = useCallback((e: React.MouseEvent, card: Card): void => {
    const { persp: pp, onEdit: oe } = live.current
    if (!pp || !menuItemsFor(pp, card, oe)) return
    const fromBtn = e.type === 'click'
    setMenu({ ...(fromBtn ? menuBelow(e.currentTarget) : { x: e.clientX, y: e.clientY }), card })
  }, [])

  const menuItems = useMemo((): CanvasMenuItem[] => {
    if (!menu || !persp) return []
    const items: CanvasMenuItem[] = []
    if (onEdit && canEditCard(persp, menu.card)) items.push({ label: t('teamCards.menu.edit'), onClick: () => onEdit(menu.card) })
    if (canWithdrawCard(persp, menu.card)) items.push({ label: t('teamCards.menu.withdraw'), danger: true, onClick: () => { void withdrawCard(spaceId, menu.card) } })
    return items
  }, [menu, persp, onEdit, spaceId, t])

  if (!active || !persp) return null
  const hostName = hostLabelOf(st?.joined.find((j) => j.spaceId === spaceId), t)

  return (
    <div ref={layerRef} className="team-card-layer" aria-label={t('teamCards.layer.aria')}>
      <div ref={worldRef} className={`team-card-world${mini ? ' is-mini' : ''}`}>
        {cards.map((c) => {
          const p = positions.pos[c.id]
          if (!p) return null
          return (
            <TeamCard key={c.id} card={c} mini={mini} x={p.x} y={p.y} perspective={persp} hostName={hostName} now={now}
              born={bornIds.current.has(c.id)} selected={selected === c.id}
              onDragStart={onDragStart} onMenu={onMenuCb} onSelect={setSelected} onHeight={onHeight} />
          )
        })}
        {windows.map((w) => {
          const p = positions.pos[taskWinPosId(w.memberId)]
          if (!p) return null
          const linked = panelSt.open && panelSt.spaceId === spaceId && (panelSt.memberId === w.memberId || (panelSt.memberId === null && w.you))
          return <TaskWindowCard key={w.memberId} win={w} mini={mini} x={p.x} y={p.y} linked={linked} onDragStart={onWinDragStart} onOpen={onWinOpen} onOpenReview={onWinReview} />
        })}
        {draft && canPublish(persp) && <TeamNoteDraft key={`${draft.world.x}:${draft.world.y}`} spaceId={spaceId} world={draft.world} perspective={persp} hostName={hostName} />}
      </div>
      {ready && cards.length === 0 && (
        <div className="team-card-empty">{t(canPublish(persp) ? 'teamCards.empty' : 'teamCards.emptyViewer')}</div>
      )}
      {notice && (
        <span className="ui-chip ui-chip--status ui-chip--warn ui-chip--dot team-offline-bar" data-team-notice={notice}>{t(notice === 'offline' ? 'teamCards.offlineBar' : 'teamCards.truncatedBar')}</span>
      )}
      {menu && menuItems.length > 0 && <CanvasContextMenu x={menu.x} y={menu.y} flipY={menu.flipY} items={menuItems} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** 该视角下这张卡有没有可做的菜单动作（没有就不弹空菜单） */
const menuItemsFor = (persp: NonNullable<ReturnType<typeof perspectiveOf>>, card: Card, onEdit?: (c: Card) => void): boolean =>
  canWithdrawCard(persp, card) || (!!onEdit && canEditCard(persp, card))

