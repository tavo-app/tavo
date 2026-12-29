import { constrainPaneWidths, minimumTreeWidth } from '../../paneSizing'
// 全局「活内容层」：所有 tab 的所有 leaf 都渲染在这一个容器里，永不换父。
// 无限画布不断连的地基（实现规划 §5-A）：
//   · split 模式：仅激活 tab 的 leaf 按 computeLayout 显示，其余 display:none（保挂载）。
//   · canvas 模式：被某 Frame 节点引用的 leaf 按「世界坐标 × 视口」像素定位，浮在装饰层之上；
//     未引用 / 折叠 Frame 内的 leaf 隐藏。空白处 pointer-events 穿透给底层画布（见 canvas.css）。
//   · board 模式：卡片里留一个空的 `.board-slot`，这里**实测**它的屏幕坐标把终端浮上去。
//     为什么不让看板自己渲染终端：那样切一次视图就换一次父容器，xterm 重挂载，
//     滚动缓冲和正在跑的会话全丢 —— 三种视图共用一个 PaneView 实例正是为了避免这个。
// 无论怎么切模式，PaneView 的父容器与 key(=leaf.id) 都不变 → React 走 update 而非 remount，
// xterm 实例与滚动缓冲全程保留。

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { watchChildren } from '../diagnostics/flickerRecorder'
import { useStore } from '../../store'
import { visibleFrameIds } from '../../../../shared/spaces.ts'
import { computeLayout, collectLeaves, LeafRect, DividerRect, Rect } from '../../layout'
import { PaneView, CanvasPlacement } from './PaneView'
import { liveMaximizedNode } from '../../store/canvas/selectors'
import { useHidingHolder } from './useFlip.ts'
import { getGlideCull, subscribeGlideCull } from '../canvas/cameraGlide'
import { intersectsAny, pickGlideExtras } from '../../store/canvas/glidePlan'
import { floatSlotRect, useMemberFloat } from '../team/memberFloatState'
import { useAssistantTab } from '../assistant/assistantUi.ts'
import { usePaneLayoutVp } from './usePaneLayoutVp'
import { useStagedReveal } from './paneReveal.ts'
import { slotRect } from './slotRect.ts'
import { useChatTitles } from '../agentChat/chatTitles.ts'
import { nodeAutoName } from './nodeTitle.ts'

const HIDDEN_RECT: Rect = { x: 0, y: 0, w: 0, h: 0 }

/** 视口裁剪的余量（屏幕像素）。平移一帧最多挪几十像素，600 足够让节点
 *  在露头之前就准备好；给太大又白白多渲染几个。
 *
 *  **这个裁剪省的是内存，不只是绘制。** 同一份画布（30 个终端）实测对照：
 *    不裁：平移 6 秒 rss 536 → 668 MB，一路爬
 *    裁了：全程稳定在 378 MB
 *  终端用的是 CanvasAddon，每个 4 张 canvas；可见的终端在画布平移时每帧
 *  都要重新分配后备存储、重传纹理，内存就这么累积起来。 */
const VIEW_MARGIN = 600

export function PaneLayer(): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  // 面板层附属槽的容器（paneAside.ts）：始终渲染在所有面板与分隔条之后，挂上后交给画布 / 看板 / 分屏三条分支的 PaneView
  // 去 portal 自己的槽（助理窗格不给）。三条分支都给是为了切视图时槽不卸载：PaneView 同 key 同位置跨视图不重挂，
  // 槽跟着它一直在，画布以外的视图里由 canvasBox 给 display:none（看板 placement 带 board、分屏没有 placement）
  const [asideHost, setAsideHost] = useState<HTMLDivElement | null>(null)
  const tabs = useStore((s) => s.tabs)
  const activeTabId = useStore((s) => s.activeTabId)
  const viewMode = useStore((s) => s.viewMode)
  // 不订阅整个 canvas（镜头每帧都换新对象）：只要 frames / 当前空间，镜头走下面的「排版镜头」
  const canvasFrames = useStore((s) => s.canvas.frames)
  const activeSpaceId = useStore((s) => s.canvas.activeSpaceId)
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const setSplitRatio = useStore((s) => s.setSplitRatio)
  // 走 liveMaximizedNode 而不是直接读 —— 它指向的节点可能已经被关掉了，
  // 那时候直接读会让下面的 `maximizedNode && !isMax` 把**所有**节点都隐藏掉
  const maximizedNode = useStore(liveMaximizedNode)
  const hidingHolder = useHidingHolder(maximizedNode ?? null)
  // 镜头滑行期间额外放出来的世界区域 + 上限（只在滑行开始 / 结束各变一次）
  const glideCull = useSyncExternalStore(subscribeGlideCull, getGlideCull)
  const memberFloat = useMemberFloat()
  // 排版镜头（paneLayoutVp.ts，P3）：镜头在动时停在冻结那一刻，.pane-layer 整体挂 flipTransform 跟上画面；
  // 解冻 / 漂出裁剪余量一半才重排。滑行中（glideCull 非空）、有节点最大化、成员浮窗或个人助理面板开着时一律按实时镜头排
  // ——滑行自己在这一层挂反向 FLIP，最大化、浮窗、助理对话的面板按屏幕坐标摆，不能跟着层 transform 走
  // （助理对话的槽位量法还用 layer.getBoundingClientRect()，层带 transform 会量偏；合并 feat/assistant-v2 时补的）。
  const assistantPanelOpen = useStore((s) => s.assistantOpen)
  const freezeOk = viewMode === 'canvas' && !maximizedNode && !memberFloat && !assistantPanelOpen
  const layoutVp = usePaneLayoutVp(containerRef, freezeOk && !glideCull)
  // 右侧开着哪几扇对话窗：槽位是跟着它长出来的，变了要重新去找、重新观察（见下面 measure effect 的依赖）
  const boardWins = useStore((s) => s.boardWins)
  /** 看板与时间线都用右侧对话窗（board/ChatDrawer）*/
  const drawerView = viewMode === 'board' || viewMode === 'gantt'

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null

  const [splitWidth, setSplitWidth] = useState(0)
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el || viewMode !== 'split') return
    const measure = (): void => setSplitWidth(el.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [viewMode])
  const virtualWidth = activeTab && viewMode === 'split'
    ? Math.max(splitWidth, minimumTreeWidth(activeTab.root)) : splitWidth
  useLayoutEffect(() => {
    if (containerRef.current) containerRef.current.scrollLeft = 0
  }, [viewMode, activeTabId])

  // 只对激活 tab 计算分屏布局（其余 tab 的 leaf 一律隐藏）
  const { leaves, dividers } = useMemo(() => {
    const leaves: LeafRect[] = []
    const dividers: DividerRect[] = []
    if (activeTab) {
      const root = viewMode === 'split' && splitWidth > 0 ? constrainPaneWidths(activeTab.root, virtualWidth) : activeTab.root
      computeLayout(root, { x: 0, y: 0, w: splitWidth > 0 && viewMode === 'split' ? virtualWidth / splitWidth : 1, h: 1 }, leaves, dividers)
    }
    return { leaves, dividers }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.root, splitWidth, virtualWidth, viewMode])

  const rectByLeaf = useMemo(() => {
    const m = new Map<string, Rect>()
    leaves.forEach((lr) => m.set(lr.leaf.id, lr.rect))
    return m
  }, [leaves])

  // leafId → 节点没被手动命名时节点头显示的名字（nodeTitle.ts 的 nodeAutoName，P2c-1 任务 7）：AI 对话 = 标签自定义名 → 对话标题 → 标签标题
  //（与侧栏会话行同一个先后；标签在没改过名时是项目名，不再拿它当对话节点的名字），别的面板 = 标签标题（两个模式看到同一个名字）。
  // 手动名（n.name）与它分开传，PaneView 显示 name ?? autoName，看得出名字是不是用户起的（改名框从显示的名字起步，见 nodeTitle.ts 文件头）。
  // 先算成字符串指纹再建表（同 useStatus 的 rowsKey 做法）：拖节点 / 换标签引用、别的对话标题变了但这些名字没变时，表还是同一张，
  // 下面那张视口裁剪的大 memo 不跟着重算、所有 placement 不换新对象
  const chatTitles = useChatTitles()
  const autoNameKey = useMemo(() => JSON.stringify(tabs.flatMap((t) => collectLeaves(t.root).map((l) =>
    [l.id, nodeAutoName({ kind: l.pane.kind, tabTitle: t.title, customTitle: t.customTitle, chatTitle: chatTitles.get(l.id) })]))), [tabs, chatTitles])
  const autoNameByLeaf = useMemo(() => new Map<string, string>(JSON.parse(autoNameKey) as [string, string][]), [autoNameKey])

  // canvas 模式：每个被 Frame 节点引用的 leaf → 屏幕像素 placement（世界坐标 × 视口）
  const canvasByLeaf = useMemo(() => {
    const m = new Map<string, CanvasPlacement>()
    if (viewMode !== 'canvas') return m
    const vp = layoutVp
    // 空间外的 Frame：跟折叠一样不给 placement → 终端隐藏但不卸载（完成信号来自 TerminalView/AgentChatView，卸载会丢通知）
    const vis = visibleFrameIds(canvasFrames, projects, spaces, activeSpaceId)
    // 有节点最大化时：该节点铺满画布视口（1:1 字号，沉浸式），其余终端一律隐藏
    const vpEl = document.querySelector('.canvas-viewport') as HTMLElement | null
    const cw = vpEl?.clientWidth ?? window.innerWidth
    const ch = vpEl?.clientHeight ?? window.innerHeight
    // 镜头滑行期间（canvas/cameraGlide.ts）额外放出的候选：视口外、但在滑行区域里
    const extras: { id: string; x: number; y: number; w: number; h: number; place: CanvasPlacement }[] = []
    canvasFrames.forEach((f) => {
      if (!vis.has(f.id)) return
      if (f.collapsed && !(hidingHolder && hidingHolder.frameId === f.id)) return
      f.nodes.forEach((n) => {
        if (!n.leafId) return
        const isMax = !!maximizedNode && maximizedNode.frameId === f.id && maximizedNode.nodeId === n.id
        // 用滞后的 holder：还原后这一句还会再拦 260ms，等收回动画放完再放它们出来
        const concealed = !!hidingHolder && !(hidingHolder.frameId === f.id && hidingHolder.nodeId === n.id)
        if (isMax) {
          m.set(n.leafId, {
            left: 0,
            top: 0,
            // PaneView 用 w*scale 算像素宽高：最大化走 1:1，所以直接给视口尺寸
            w: cw,
            h: ch,
            scale: 1,
            maximized: true,
            frameId: f.id,
            nodeId: n.id,
            nodeX: n.x,
            nodeY: n.y,
            name: n.name, autoName: autoNameByLeaf.get(n.leafId)
          })
          return
        }
        // **视口裁剪**：画布世界可以很大（实测 4700x7100），而视口里通常只有几个节点。
        // 不裁的话 30 个终端全在渲染 —— 实测 120 个 xterm canvas、renderer 413MB、
        // GPU 130MB，而当时视口里一个节点都没有。
        // 留一圈余量：平移时节点要提前备好，等露头才开始渲染会看到白块。
        const left = vp.x + (f.x + n.x) * vp.scale
        const top = vp.y + (f.y + n.y) * vp.scale
        const w = n.w * vp.scale
        const h = n.h * vp.scale
        const outside =
          left + w < -VIEW_MARGIN || left > cw + VIEW_MARGIN || top + h < -VIEW_MARGIN || top > ch + VIEW_MARGIN
        const box = { x: f.x + n.x, y: f.y + n.y, w: n.w, h: n.h }
        // 镜头滑行中：起点那屏和沿途要经过的地方也得在场，否则 Frame 边框滑过去、里面的终端 / 对话却是空的。
        // 先收进候选，循环完按离镜头路径的距离封顶（每个终端 4 张 GPU canvas，不能无上限地叫醒）。
        // 滑完裁剪区清空，这里再按终点收回去。
        if (outside && !(glideCull && intersectsAny(glideCull.rects, box))) return
        const place: CanvasPlacement = {
          concealed,
          left,
          top,
          w: n.w,
          h: n.h,
          scale: vp.scale,
          frameId: f.id,
          nodeId: n.id,
          nodeX: n.x,
          nodeY: n.y,
          name: n.name, autoName: autoNameByLeaf.get(n.leafId)
        }
        if (outside) extras.push({ id: n.leafId, ...box, place })
        else m.set(n.leafId, place)
      })
    })
    if (extras.length && glideCull) {
      const keep = pickGlideExtras(extras, glideCull.path, glideCull.cap)
      for (const e of extras) if (keep.has(e.id)) m.set(e.id, e.place)
    }
    return m
    // committedScale 从依赖里去掉了（2026-08-30 改真缩放）：这个 memo 里算的
    // left/top/w/h 全部来自 `canvas.viewport.scale`，从来没读过 committedScale。
    // 它当初在这儿是为了「缩放落定时强制重算一次」，而真缩放之后没有落定这一步了。
    // `canvas` 本身已经涵盖 viewport 的变化。
  }, [viewMode, canvasFrames, activeSpaceId, layoutVp, projects, spaces, autoNameByLeaf, maximizedNode, hidingHolder, glideCull])
  // 切空间 / 切回画布时一拍放出一个（paneReveal.ts）；放完就是 canvasByLeaf 本身
  const revealed = useStagedReveal(canvasByLeaf, viewMode + '|' + activeSpaceId)

  // 成员对话浮窗（协作面板 P3 T37）：画布模式下，量浮窗外壳里的槽位，把那个成员的对话窗格浮上去。
  // 做法同下面 board 模式（实测槽位坐标、不换父容器），但量的是排版尺寸（floatSlotRect）；外壳是 portal 在 body 上，挂载时机可能晚于这里，再补一帧量
  const [floatRect, setFloatRect] = useState<CanvasPlacement | null>(null)
  useLayoutEffect(() => {
    if (!memberFloat || viewMode !== 'canvas') { setFloatRect(null); return }
    const measure = (): void => {
      const layer = containerRef.current
      const slot = document.querySelector<HTMLElement>('.tm-float-slot')
      const r = slot && floatSlotRect(slot)
      if (!layer || !r) return
      const b = layer.getBoundingClientRect()
      setFloatRect({ left: r.left - b.left, top: r.top - b.top, w: r.w, h: r.h, scale: 1, board: true, floating: true, frameId: '', nodeId: '', nodeX: 0, nodeY: 0 })
    }
    measure()
    const raf = requestAnimationFrame(measure)
    window.addEventListener('resize', measure)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', measure) }
  }, [memberFloat, viewMode])

  // 个人助理对话（owner:'assistant' 的窗格，没有画布节点）：画布 / 分屏下量助理面板里的 `.asst-slot`，把对话窗格浮上去。
  // 做法同上面的成员浮窗：实测槽位坐标、不换父容器（PaneView 的父容器与 key 不变 → 不重挂载、会话与滚动不丢）。
  // 面板是从右侧滑进来的，滑动期间槽位坐标在变：打开后逐帧量，直到槽位稳定；之后靠 ResizeObserver / resize 兜底。
  const assistantOpen = useStore((s) => s.assistantOpen)
  const assistantTab = useAssistantTab()
  const assistantLeafId = useMemo(() => {
    for (const t of tabs) for (const leaf of collectLeaves(t.root)) if (leaf.pane.kind === 'agent' && leaf.pane.owner === 'assistant') return leaf.id
    return null
  }, [tabs])
  const [assistantRect, setAssistantRect] = useState<CanvasPlacement | null>(null)
  useLayoutEffect(() => {
    if (!assistantOpen || !assistantLeafId || assistantTab !== 'chat' || (viewMode !== 'canvas' && viewMode !== 'split')) { setAssistantRect((r) => (r ? null : r)); return }
    let raf = 0
    // 面板滑入有一段动画（时长随设置 / 减弱动效变化）：不按固定时长量，而是「一直量到槽位连续 12 帧不动」，硬上限 3 秒
    let stable = 0
    let last = ''
    let giveUp = performance.now() + 3000
    const measure = (): string => {
      const layer = containerRef.current
      const slot = document.querySelector<HTMLElement>('.asst-slot')
      if (!layer || !slot) { setAssistantRect((r) => (r ? null : r)); return '' }
      const b = layer.getBoundingClientRect(), r = slot.getBoundingClientRect()
      if (r.width < 8 || r.height < 8) { setAssistantRect((x) => (x ? null : x)); return '' }
      const next: CanvasPlacement = { left: r.left - b.left, top: r.top - b.top, w: r.width, h: r.height, scale: 1, board: true, floating: true, frameId: '', nodeId: '', nodeX: 0, nodeY: 0 }
      setAssistantRect((prev) => (prev && prev.left === next.left && prev.top === next.top && prev.w === next.w && prev.h === next.h ? prev : next))
      return `${next.left}|${next.top}|${next.w}|${next.h}`
    }
    const tick = (): void => {
      const key = measure()
      stable = key && key === last ? stable + 1 : 0
      last = key
      if (stable < 12 && performance.now() < giveUp) raf = requestAnimationFrame(tick)
    }
    tick()
    const onResize = (): void => { stable = 0; giveUp = performance.now() + 500; cancelAnimationFrame(raf); tick() }
    window.addEventListener('resize', onResize)
    const slot = document.querySelector<HTMLElement>('.asst-slot')
    const ro = slot ? new ResizeObserver(onResize) : null
    if (slot) ro?.observe(slot)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); ro?.disconnect() }
  }, [assistantOpen, assistantLeafId, assistantTab, viewMode])

  // 看板 / 时间线：量右侧对话窗里那个空槽位（board/ChatDrawer 的 .board-slot），把真窗格浮到它上面，不换父容器、不重挂载。
  // 量的是**排版位置**（slotRect.ts）：窗打开时外壳带着滑入动画，getBoundingClientRect 量到的是动画中途的坐标。
  const [boardByLeaf, setBoardByLeaf] = useState<Map<string, CanvasPlacement>>(new Map())
  useLayoutEffect(() => {
    if (!drawerView) {
      setBoardByLeaf((m) => (m.size ? new Map() : m))
      return
    }
    let raf = 0
    const measure = (): void => {
      raf = 0
      const layer = containerRef.current
      if (!layer) return
      const base = slotRect(layer)
      const next = new Map<string, CanvasPlacement>()
      document.querySelectorAll<HTMLElement>('.board-slot').forEach((el) => {
        const leafId = el.dataset.leaf
        if (!leafId) return
        const r = slotRect(el)
        if (r.w < 8 || r.h < 8) return
        // **frameId/nodeId 要填真的**：agent 控制条（角色/模型/思考档位）拿这两个去 store 里查那个画布节点的配置，
        // 填空串的话控制条全部回落默认值、改了也存不回去
        const f = canvasFrames.find((x) => x.nodes.some((n) => n.leafId === leafId))
        const n = f?.nodes.find((x) => x.leafId === leafId)
        next.set(leafId, { left: r.left - base.left, top: r.top - base.top, w: r.w, h: r.h, scale: 1, board: true, frameId: f?.id ?? '', nodeId: n?.id ?? '', nodeX: 0, nodeY: 0 })
      })
      // 位置没变就别 setState：换一个 Map 整层都跟着重渲染
      setBoardByLeaf((prev) => {
        const same = prev.size === next.size && [...next].every(([k, v]) => {
          const o = prev.get(k)
          return !!o && o.left === v.left && o.top === v.top && o.w === v.w && o.h === v.h && o.nodeId === v.nodeId && o.frameId === v.frameId
        })
        return same ? prev : next
      })
    }
    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    measure()
    // 盯槽位本身：开始观察的那一刻必然回调一次，同步那次没量准这里会补上；之后铺满 / 并排 / 拉窗口大小都走它
    const ro = new ResizeObserver(schedule)
    document.querySelectorAll<HTMLElement>('.board-slot').forEach((el) => ro.observe(el))
    window.addEventListener('resize', schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('resize', schedule)
    }
    // boardWins 必须在依赖里：槽位元素随它增删，不重跑就没人去量新槽位，整个窗格会一直 hidden（2026-08 实测 12 次点开 11 次空白）
  }, [drawerView, canvasFrames, boardWins])

  // 所有 tab 的所有 leaf，按 leafId 稳定排序 → React 子元素顺序稳定，绝不重挂载
  const allLeaves = useMemo(() => {
    const arr = tabs.flatMap((t) =>
      collectLeaves(t.root).map((leaf) => ({
        leaf,
        tabId: t.id,
        activeLeafId: t.activeLeafId
      }))
    )
    arr.sort((a, b) => a.leaf.id.localeCompare(b.leaf.id))
    return arr
  }, [tabs])

  const splitActive = viewMode === 'split' && !!activeTab

  const startDrag = (divider: DividerRect, e: React.MouseEvent): void => {
    e.preventDefault()
    const container = containerRef.current
    if (!container || !activeTab) return
    const cRect = container.getBoundingClientRect()
    const isRow = divider.dir === 'row'

    const onMove = (ev: MouseEvent): void => {
      const regionStart = isRow
        ? cRect.left - container.scrollLeft + divider.region.x * container.clientWidth
        : cRect.top + divider.region.y * cRect.height
      const regionSize = isRow
        ? divider.region.w * container.clientWidth
        : divider.region.h * cRect.height
      if (regionSize <= 0) return
      const pos = (isRow ? ev.clientX : ev.clientY) - regionStart
      const ratio = Math.min(0.9, Math.max(0.1, pos / regionSize))
      setSplitRatio(activeTab.id, divider.splitId, ratio)
    }
    const onUp = (): void => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.body.classList.remove(isRow ? 'dragging-col' : 'dragging-row')
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.body.classList.add(isRow ? 'dragging-col' : 'dragging-row')
  }

  // 闪烁黑匣子：活内容层的直接子级（每个面板）被卸载/重挂时记一笔（flickerRecorder.ts）
  useEffect(() => {
    const el = document.querySelector('.pane-layer')
    return el ? watchChildren(el, 'pane-layer') : undefined
  }, [])

  return (
    <div
      ref={containerRef}
      className={`pane-layer${viewMode === 'canvas' ? ' canvas-mode' : ''}${drawerView ? ' board-mode' : ''}${splitActive ? ' split-mode' : ''}`}
    >
      {splitActive && <div aria-hidden="true" style={{width: virtualWidth, height: 1, pointerEvents: 'none'}} />}
      {allLeaves.map(({ leaf, tabId, activeLeafId }) => {
        // 助理对话窗格：任何视图下都只认助理面板的槽位（面板没开 / 在记忆页 / 看板与甘特 = 隐藏，不挂画布节点、不进分屏布局）
        if (leaf.id === assistantLeafId) {
          return <PaneView key={leaf.id} tabId={tabId} leaf={leaf} rect={HIDDEN_RECT} canvasRect={assistantRect ?? undefined} isActive={false} hidden={!assistantRect} />
        }
        if (drawerView) {
          const bp = boardByLeaf.get(leaf.id)
          return (
            <PaneView
              key={leaf.id}
              tabId={tabId}
              leaf={leaf}
              rect={HIDDEN_RECT}
              canvasRect={bp}
              isActive={false}
              hidden={!bp}
              asideHost={asideHost}
            />
          )
        }
        if (viewMode === 'canvas') {
          const cp = memberFloat && floatRect && leaf.id === memberFloat.leafId ? floatRect : revealed.get(leaf.id)
          return (
            <PaneView
              key={leaf.id}
              tabId={tabId}
              leaf={leaf}
              rect={HIDDEN_RECT}
              canvasRect={cp}
              isActive={false}
              hidden={!cp}
              asideHost={asideHost}
            />
          )
        }
        const rect = rectByLeaf.get(leaf.id)
        const visible = splitActive && tabId === activeTabId && !!rect
        return (
          <PaneView
            key={leaf.id}
            tabId={tabId}
            leaf={leaf}
            rect={rect ?? HIDDEN_RECT}
            isActive={visible && activeLeafId === leaf.id}
            hidden={!visible}
            asideHost={asideHost}
          />
        )
      })}
      {splitActive &&
        dividers.map((d) => (
          <div
            key={d.splitId}
            className={`divider ${d.dir === 'row' ? 'divider-v' : 'divider-h'}`}
            style={
              d.dir === 'row'
                ? {
                    left: `calc(${d.pos.x * 100}% - 3px)`,
                    top: `${d.pos.y * 100}%`,
                    height: `${d.pos.h * 100}%`
                  }
                : {
                    top: `calc(${d.pos.y * 100}% - 3px)`,
                    left: `${d.pos.x * 100}%`,
                    width: `${d.pos.w * 100}%`
                  }
            }
            onMouseDown={(e) => startDrag(d, e)}
          />
        ))}
      {/* 附属槽容器：**永远是 .pane-layer 最后一个子节点、任何视图都渲染**——排在所有面板之后，槽里的东西才压得住相邻对话；
          不随视图挂卸，槽的 portal 目标才不会换（03b「工作栏附属槽」） */}
      <div ref={setAsideHost} className="pane-asides" />
    </div>
  )
}
