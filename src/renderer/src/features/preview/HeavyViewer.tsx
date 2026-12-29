// 重查看器宿主（文件预览适配器 Task 7）：3D（glb / gltf / fbx / obj / stl）与 PDF 都在这里打开。FilePreview 按 isHeavyPreview 把它们交过来。
//
// 一次「打开」：问闸（viewer:probe，只 stat）→ 下载闸（窗口内共享的 viewerDepStore；没装就给「下载查看器」）→ 领一次性票据
// （viewer:openTicket）→ 命令式建一个 <webview>：**partition = VIEWER_PARTITION**（裁定 T4-5：easview 只装在这个内存分区上，
// 不设分区就落进默认 session，页面一片空白、连 load 事件都没有）、src = viewerSrc(票据, 底色)、不开弹窗。webview 由主进程
// will-attach-webview 照常加固（这里不碰）。**每次加载都重新领票**（首次 / 重试 / 重新打开 / 静默重开 / 刷新号变了 / 回收后重建）：
// 票据一次性，对 guest 调重载只会拿用过的票据 404。领票只在建 webview 的那个 effect 里，不缓存。
// 拆 webview（离屏回收 / 卸载 / 换文件 / 换票重开）时经 viewer:release 放掉这张票开出的会话（终审 B1；主进程只认领票的那个窗口），
//   领到时已经拆了的票当场放掉，不留给 32 个的 LRU 慢慢挤。
// 恢复位置（终审 B1）：查看器报上来的页码（PDF）/ 视角（3D）记在本组件内存里（viewerBridge.rememberView，不写盘），
//   同一个组件里的下一次打开就绪后补发（restoreCommands → goto / view）：离屏回收后回来、换票重开、重试都回到原处。
//   查看器自动取景也会报一次视角，那次不记：用户没转过时文件改大了，重开要重新取景，不能拿旧镜头看（模型会出框）。
//
// 通信（计划层取法 6；webview 加固后 guest 里没有任何往宿主发消息的接口）：
//   查看器 → 宿主：webview 的 console-message，parseGuestMessage 逐字段校验后才派发（查看器页可能被恶意文件打穿，报上来的都当不可信）；
//   宿主 → 查看器：wv.executeJavaScript(commandScript(cmd))，命令先校验成只含已知字段的 JSON。控件全在外层 React（ViewerTools）。
//
// 可见性由宿主自己判（Task 5 / 6 实测：visibility:hidden / 离屏的 webview 里 guest 照样报 visible，但 rAF 一次都不跑，3D 页就绪要 rAF）：
//   看得见 = IntersectionObserver 说在视口里 + 本窗口文档 visibilityState 可见 + checkVisibility({ visibilityProperty, contentVisibilityAuto })
//   （画板有节点最大化时，整层 .canvas-world.hidden-by-max 和别的节点的内联样式都是 visibility:hidden，低倍缩放 LOD 是 content-visibility，
//   IO 都看不出来；Task 7 评审 Important 1）。visibility 变了不发事件，所以打开中每 VISIBILITY_POLL_MS 重算一次，就绪后就不再算。
//   120 秒就绪计时（计划层取法 21，readyClock.ts）只在看得见、且 webview 真建着时走，看不见就停表记余量；到点那一刻再问一次，看不见绝不报超时。
// 文件被改写（changed）与还没就绪时的 missing（会话被 LRU 挤掉、或开页那一刻文件正被写）先静默重新领票重开一次（shouldReopen），
//   再失败才显示（changed → 「文件已更改」+ 重新打开）。
// 下载闸的「已装好」不死记（终审 B2）：点重试、或页面里没有 __fp（包没了 / 换坏了）时 dep.recheck() 让共享状态回到 checking 再问一次主进程。
//
// 生命周期（Task 8，计划层取法 13）：画板节点带 budgetKey，进网页节点那套预算（useViewerBudget → features/web 共用的那份）——
//   离屏够久（低档 60 秒、标准 / 高 120 秒）且不受保护（isViewerProtected：活跃 / 最大化 / 10 分钟内聚焦过）就拆掉 webview、进程回收，
//   节点上盖 .fp-cover（离开视口时截的图，没有就是文件名 + 图标）；回来重新领票重建，重新就绪才淡出。问闸 / 下载闸 / 出错时没有 guest，不登记、不占名额。
//   没选中时盖透明遮罩 .fp-shield（同网页节点 .web-shield）：滚轮归画布平移、点一下选中；查看器不活跃时本来就不画（active 命令）。
// 像素比（Task 8）：guest 合成出来的分辨率 = 它自己的 devicePixelRatio（宿主 × 祖先的 CSS zoom，祖先的 transform 不算）。「最大化不糊」靠 canvas.css
//   让最大化的重查看器用 transform、不用 zoom 抵消画布缩放（guest 像素比 = 宿主的）；这里再按 viewerDpr 告诉查看器画布该用几倍——画布缩小时少画，
//   放大时不白画。dom-ready 时发一次，宿主像素比（窗口挪屏）/ 最大化 / 画布落定缩放变了再发（同值不重发）。
//   主题变了 → 发 theme；最大化后的捏合比例（zoom 属性）变了 → 发 zoomBy(新 / 旧)，CSS 那侧对重查看器不再乘捏合比例（canvas.css，同网页节点），否则会缩两次。
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { VIEWER_PARTITION } from '../../../../shared/filePreview.ts'
import { baseName } from '../../../../shared/baseName.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { Notice } from '../../ui/Notice'
import { CubeIcon, FileIcon } from '../../ui/Icons'
import { DBLCLICK_MS } from '../canvas/dblClickMaximize'
import { useViewerDep } from './viewerDepStore.ts'
import { heavyReducer, messageOf, retryableOf, shouldReopen, type HeavyPhase, type HeavyViewerKind } from './heavyPhase.ts'
import { commandScript, forgetView, parseGuestMessage, rememberView, restoreCommands, toHex6, viewerDpr, viewerSrc, type GuestEvent, type ViewerCommand, type ViewMemory } from './viewerBridge.ts'
import { createReadyClock, readyTimeoutMs, VISIBILITY_POLL_MS } from './readyClock.ts'
import { isViewerProtected, viewerShield } from './budgetKey.ts'
import { useViewerBudget } from './useViewerBudget'
import { PreviewUnavailable } from './PreviewUnavailable'
import { ViewerGate } from './ViewerGate'
import { ViewerTools } from './ViewerTools'

/** <webview> 上用到的方法（命令式创建，避开 JSX 自定义元素的类型坑，同 WebView.tsx） */
interface ViewerWebview extends HTMLElement {
  executeJavaScript(code: string): Promise<unknown>
  getWebContentsId(): number
}

/** 读不出舞台底色时的兜底（暗色主题的 --bg）。 */
const FALLBACK_BG = '0d0d0d'
const PROBING: HeavyPhase = { k: 'probing' }

export type HeavyViewerProps = {
  path: string
  viewer: HeavyViewerKind
  /** 选中 / 最大化 / 灯箱与预览框里为 true：工具条只在这时出来；不活跃时盖遮罩、查看器不接指针（3D 不画） */
  active: boolean
  maximized?: boolean
  /** 最大化后的捏合比例：变了就按比值发 zoomBy */
  zoom?: number
  /** 文件被改写后的刷新号：变了就重新领票重开 */
  revision?: number
  /** 画板节点才有（viewerBudgetKey）：进网页节点内存预算；灯箱 / 预览框没有，恒活着 */
  budgetKey?: string
}

export function HeavyViewer({ path, viewer, active, maximized, zoom, revision, budgetKey }: HeavyViewerProps): JSX.Element {
  const tr = useT()
  const noteId = useId()
  const [phase, dispatch] = useReducer(heavyReducer, PROBING)
  const dep = useViewerDep(viewer)
  const depRef = useRef(dep)
  depRef.current = dep
  const rootRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const wvRef = useRef<ViewerWebview | null>(null)
  const domReadyRef = useRef(false)
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const activeRef = useRef(active)
  activeRef.current = active
  const maximizedRef = useRef(!!maximized)
  maximizedRef.current = !!maximized
  /** 这一轮打开已经静默重开过一次（就绪后清零）。 */
  const reopenUsed = useRef(false)
  /** 查看器最后报上来的页码 / 视角（只在内存里）：下一次打开就绪后补发，回到原处（终审 B1） */
  const viewMem = useRef<ViewMemory>({})
  const [loadSeq, setLoadSeq] = useState(0)
  const [page, setPage] = useState<{ current: number; total: number } | null>(null)
  const [missing, setMissing] = useState(0)
  /** webview 的 focus 事件（点进查看器操作过）：10 分钟内聚焦过的不休眠 */
  const lastFocusedAt = useRef(0)
  /** 当前 guest 的 webContents id（dom-ready 后才有），离屏截图用 */
  const guestIdRef = useRef(-1)
  /** 被预算拆过、还没重新就绪：盖封面 */
  const [covered, setCovered] = useState(false)

  // 生命周期：只有走到「打开 / 就绪」（要建 webview）才登记进预算
  const phaseLive = phase.k === 'loading' || phase.k === 'ready'
  const budget = useViewerBudget({
    key: phaseLive ? budgetKey : undefined,
    host: rootRef,
    isProtected: () => isViewerProtected({ active: activeRef.current, maximized: maximizedRef.current, lastFocusedAt: lastFocusedAt.current, now: Date.now() }),
    guestId: () => (phaseRef.current.k === 'ready' ? guestIdRef.current : -1),
    wake: active || !!maximized
  })
  const live = phaseLive && budget.live

  /** 发一条命令给查看器；webview 还没 dom-ready（executeJavaScript 会抛）或已经拆了就不发。 */
  const send = useCallback((cmd: ViewerCommand): void => {
    const wv = wvRef.current
    if (!wv || !domReadyRef.current) return
    try {
      wv.executeJavaScript(commandScript(cmd)).catch(() => {})
    } catch {
      // 不合法的命令（比如算出来的倍数越界）commandScript 当场抛，不发
    }
  }, [])
  /** 工具条按钮。「复位」= 回到自动取景，用户之前摆的视角不再记着 */
  const onTool = useCallback((cmd: ViewerCommand): void => {
    if (cmd.type === 'reset') viewMem.current = forgetView(viewMem.current)
    send(cmd)
  }, [send])

  // 查看器画布的像素比（viewerDpr）：宿主像素比 × .fp-root 的累计 CSS zoom × min(1, 叠起来的 transform 缩放)。transform 缩放 =
  // 画布落定缩放（在画布世界里才乘；落定 = 手势停 160 毫秒后，连续缩放不会每帧都叫 PDF 重画）× .fp-root 自己的 transform（最大化时
  // canvas.css 用 scale(--max-counter) 抵消画布缩放，叠起来 1:1）。不量 getBoundingClientRect：最大化的展开动画途中量到的是过渡值。
  // 同值不重发；dom-ready 时强制发（新 guest）。
  const canvasScale = useStore((s) => s.canvasCommittedScale)
  const canvasScaleRef = useRef(canvasScale)
  canvasScaleRef.current = canvasScale
  const sentDpr = useRef(0)
  const pushDpr = useCallback((force = false): void => {
    const el = rootRef.current
    if (!el || !domReadyRef.current) return
    const cssZoom = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1
    const t = getComputedStyle(el).transform
    const own = t && t !== 'none' ? new DOMMatrixReadOnly(t).a : 1
    const v = viewerDpr(window.devicePixelRatio || 1, cssZoom, (el.closest('.canvas-world') ? canvasScaleRef.current : 1) * own)
    if (!force && v === sentDpr.current) return
    sentDpr.current = v
    send({ type: 'dpr', value: v })
  }, [send])

  const stage = useCallback((): string => {
    const root = rootRef.current
    return (root && toHex6(getComputedStyle(root).getPropertyValue('--fp-stage'))) || FALLBACK_BG
  }, [])

  const reload = useCallback((): void => {
    dispatch({ t: 'reload' })
    setLoadSeq((n) => n + 1)
  }, [])

  const onGuest = (ev: GuestEvent): void => {
    if (ev.t === 'error' && shouldReopen(phaseRef.current, ev.code, reopenUsed.current)) {
      reopenUsed.current = true
      reload()
      return
    }
    viewMem.current = rememberView(viewMem.current, ev)
    if (ev.t === 'state' && ev.state === 'ready') {
      reopenUsed.current = false
      // 静默重开 / 重试后回到上次的页码或视角（第一次打开没记忆，什么都不发）
      for (const c of restoreCommands(viewMem.current, viewer)) send(c)
    }
    if (ev.t === 'page') setPage({ current: ev.current, total: ev.total })
    else if (ev.t === 'textures') setMissing(ev.missing)
    dispatch({ t: 'guest', ev })
  }
  const onGuestRef = useRef(onGuest)
  onGuestRef.current = onGuest

  // 1. 问闸（只 stat，不读内容）。IPC 本身失败 → 当作打不开（unknown + 重试）
  useEffect(() => {
    if (phase.k !== 'probing') return
    let alive = true
    window.api.viewer.probe(path).then(
      (probe) => { if (alive) dispatch({ t: 'probe', probe }) },
      () => { if (alive) dispatch({ t: 'timeout' }) }
    )
    return () => { alive = false }
  }, [phase.k, path])

  // 2. 下载闸：进 gate 那一刻把窗口内这个包的当前状态立刻派发一次（别的节点可能已经下好 / 正在下），之后跟着变
  useEffect(() => {
    if (phase.k === 'gate') dispatch({ t: 'dep', state: dep.state })
  }, [phase.k, dep.state])

  // 3. 打开：每次（live 变真——包括预算回收后重建 / loadSeq 变）都先领一张新票据，再建 webview。loading → ready 不重建。
  //    这一轮领到的票只存在局部变量 held 里，cleanup（拆 / 换票重开 / 卸载）时经 viewer:release 放掉它开出的会话
  useEffect(() => {
    if (!live) return
    const host = hostRef.current
    if (!host) return
    let alive = true
    let wv: ViewerWebview | null = null
    let held: string | null = null
    domReadyRef.current = false
    guestIdRef.current = -1
    setPage(null)
    setMissing(0)
    const onConsole = (e: Event): void => {
      const ev = parseGuestMessage((e as unknown as { message?: unknown }).message)
      if (ev && alive) onGuestRef.current(ev)
    }
    const onFail = (e: Event): void => {
      const f = e as unknown as { errorCode?: number; isMainFrame?: boolean }
      if (alive && f.isMainFrame !== false && f.errorCode !== -3) dispatch({ t: 'crashed' })
    }
    const onGone = (): void => { if (alive) dispatch({ t: 'crashed' }) }
    const onFocus = (): void => { lastFocusedAt.current = Date.now() }
    const onDomReady = (): void => {
      if (!alive || !wv) return
      domReadyRef.current = true
      try { guestIdRef.current = wv.getWebContentsId() } catch { guestIdRef.current = -1 }
      // viewer.js 是页面末尾的同步脚本：dom-ready 时它要么已经装好 __fp，要么根本没取到（包没了 / 票据作废，页面是空的）——
      // 后者当场报 unknown，不让用户干等 120 秒；顺手让下载闸重新问一次包还在不在（终审 B2），重试时就能直接给「下载查看器」
      wv.executeJavaScript('!!window.__fp').then((has) => {
        if (alive && has !== true) {
          depRef.current.recheck()
          onGuestRef.current({ t: 'error', code: 'unknown' })
        }
      }, () => {})
      send({ type: 'active', value: activeRef.current })
      pushDpr(true)
    }
    window.api.viewer.openTicket(path, viewer).then(
      (t) => {
        if (alive) dispatch({ t: 'ticket', ticket: t })
        if (!t.ok) return
        // 领到时已经拆了（换票重开 / 卸载得比 IPC 快）：这张票没人用，当场放掉
        if (!alive) { window.api.viewer.release(t.ticket).catch(() => {}); return }
        held = t.ticket
        wv = document.createElement('webview') as ViewerWebview
        wv.className = 'fp-frame'
        wv.setAttribute('partition', VIEWER_PARTITION)
        wv.setAttribute('src', viewerSrc(t.ticket, stage()))
        wv.addEventListener('console-message', onConsole)
        wv.addEventListener('did-fail-load', onFail)
        wv.addEventListener('render-process-gone', onGone)
        wv.addEventListener('dom-ready', onDomReady)
        wv.addEventListener('focus', onFocus)
        wvRef.current = wv
        host.appendChild(wv)
      },
      () => { if (alive) dispatch({ t: 'crashed' }) }
    )
    return () => {
      alive = false
      domReadyRef.current = false
      guestIdRef.current = -1
      if (wv) {
        wv.removeEventListener('console-message', onConsole)
        wv.removeEventListener('did-fail-load', onFail)
        wv.removeEventListener('render-process-gone', onGone)
        wv.removeEventListener('dom-ready', onDomReady)
        wv.removeEventListener('focus', onFocus)
        wv.remove()
      }
      if (wvRef.current === wv) wvRef.current = null
      // 放掉这张票开出的会话（没开页就作废票）；主进程只认领票的那个窗口，失败不影响拆
      if (held) window.api.viewer.release(held).catch(() => {})
    }
  }, [live, loadSeq, path, viewer, send, stage, pushDpr])

  // 预算拆掉了 webview（离屏够久 / 名额满了）：盖封面；就绪着的回到「打开中」，重建后重新等就绪（就绪计时照常管着）
  useEffect(() => {
    if (!budget.sleeps) return
    setCovered(true)
    if (phaseRef.current.k === 'ready') dispatch({ t: 'reload' })
  }, [budget.sleeps])
  // 重新就绪（或出错 / 回到问闸）就揭开：就绪时淡出，出错时让出错块露出来
  useEffect(() => {
    if (phase.k !== 'loading') setCovered(false)
  }, [phase.k])
  // 封面截图趁看得见时截（就绪且不活跃——刚放上 / 重建好，或用户刚取消选中、看到的就是停下来的样子）：查看器按需出帧，
  // 离屏后 capturePage 等不到帧（真机：看得见时回 4.6 KB 的图，出屏后回空），离开视口那一刻再截就晚了。等半秒让最后一帧上屏
  const { snapshot } = budget
  useEffect(() => {
    if (phase.k !== 'ready' || active || !budget.live) return
    const t = window.setTimeout(snapshot, 500)
    return () => window.clearTimeout(t)
  }, [phase.k, active, budget.live, snapshot])

  // 4. 就绪计时（每次加载一只新表，readyClock.ts）：只在宿主看得见它、且 webview 真建着时走（等预算名额 / 被回收时不算），
  //    看不见停表记余量，到点再问一次、看不见绝不报超时。
  //    看得见 = 在视口里（IO：画板平移、后台空间）+ 本窗口文档可见 + checkVisibility——画板有节点最大化时别的节点是 visibility:hidden
  //    （.canvas-world.hidden-by-max 与节点内联样式，经 useHidingHolder 滞后生效）、低倍缩放 LOD 是 content-visibility，IO 都看不出来，
  //    而且变了不发事件：打开中每 VISIBILITY_POLL_MS 重算一次（就绪 / 出错就停），不订阅画板 store
  const loading = phase.k === 'loading' && budget.live
  useEffect(() => {
    const el = rootRef.current
    if (!loading || !el) return
    let inView = false
    const seen = (): boolean =>
      inView && document.visibilityState === 'visible' && (el.checkVisibility?.({ visibilityProperty: true, contentVisibilityAuto: true }) ?? true)
    const clock = createReadyClock({ total: readyTimeoutMs(), isVisible: seen, onTimeout: () => dispatch({ t: 'timeout' }) })
    const update = (): void => clock.setVisible(seen())
    const io = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting)
      update()
    })
    io.observe(el)
    document.addEventListener('visibilitychange', update)
    const poll = window.setInterval(update, VISIBILITY_POLL_MS)
    return () => {
      clock.stop()
      io.disconnect()
      document.removeEventListener('visibilitychange', update)
      window.clearInterval(poll)
    }
  }, [loading, loadSeq])

  // 活跃与否（选中 / 最大化 / 灯箱）
  useEffect(() => { send({ type: 'active', value: active }) }, [active, send])

  // 刚变成活跃（画板上点了一下选中）的那 DBLCLICK_MS 里遮罩不撤：双击最大化的第二下要落在宿主 DOM 上，
  // 遮罩一撤第二下就进了 webview（宿主看不见）。同 WebView 的 holdShield；代价：选中后 450 毫秒内点查看器会被遮罩吃掉一次
  const [holdShield, setHoldShield] = useState(false)
  const prevActive = useRef(active)
  useEffect(() => {
    const was = prevActive.current
    prevActive.current = active
    if (was || !active) return
    setHoldShield(true)
    const t = window.setTimeout(() => setHoldShield(false), DBLCLICK_MS + 50)
    return () => window.clearTimeout(t)
  }, [active])

  // 主题：根元素的 data-theme 变了，或跟随系统时系统明暗变了 → 新舞台底色
  useEffect(() => {
    const push = (): void => send({ type: 'theme', bg: stage() })
    const mo = new MutationObserver(push)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', push)
    return () => {
      mo.disconnect()
      mq.removeEventListener('change', push)
    }
  }, [send, stage])

  // 像素比：宿主像素比（窗口挪到另一块屏）变了 → 重算有效像素比
  useEffect(() => {
    let mq: MediaQueryList | null = null
    const onChange = (): void => {
      pushDpr()
      arm()
    }
    const arm = (): void => {
      mq?.removeEventListener('change', onChange)
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      mq.addEventListener('change', onChange)
    }
    arm()
    return () => mq?.removeEventListener('change', onChange)
  }, [pushDpr])
  // 最大化（CSS zoom 变成 --max-counter）/ 画布落定缩放变了 → 重算有效像素比（同值不发）
  useEffect(() => { pushDpr() }, [maximized, canvasScale, pushDpr])

  // 最大化后的捏合比例 → zoomBy(新 / 旧)（3D 拉近 / PDF 放大）；CSS 那侧不再乘这个比例
  const prevZoom = useRef(zoom)
  useEffect(() => {
    const prev = prevZoom.current
    prevZoom.current = zoom
    if (!maximized || prev === undefined || zoom === undefined || prev === zoom || !(prev > 0) || !(zoom > 0)) return
    send({ type: 'zoomBy', factor: Math.min(4, Math.max(0.25, zoom / prev)) })
  }, [zoom, maximized, send])

  // 文件刷新号变了：开着就换票重开（不重问闸、记下的页码 / 视角就绪后补发），出错了或预览不了（文件不存在 / 太大 / 不支持，
  // 文件刚被改写了）就从头再来、重新问闸。
  // 终审 B4：画板节点对重查看器不再用外层 key={revision} 整个重挂（CanvasFileNode），刷新只走这里一套；
  // 复审 I-1：预览不了的块没有重试钮，不在这里接上就只能关掉节点重开
  const prevRevision = useRef(revision)
  useEffect(() => {
    if (prevRevision.current === revision) return
    prevRevision.current = revision
    const k = phaseRef.current.k
    if (k === 'loading' || k === 'ready') reload()
    else if (k === 'error' || k === 'unavailable') dispatch({ t: 'retry' })
  }, [revision, reload])

  const onRetry = (): void => {
    reopenUsed.current = false
    dep.recheck() // 「已装好」不死记：包被删了 / 换坏了时，回到问闸后闸上给「下载查看器」（终审 B2）
    dispatch({ t: 'retry' })
  }

  const msg = messageOf(phase, viewer)
  const text = msg ? tr(msg.key, msg.vars) : tr('viewer.preview.opening')
  const retry = retryableOf(phase)
  const failed = phase.k === 'unavailable' || phase.k === 'error'
  const Icon = viewer === 'model' ? CubeIcon : FileIcon
  return (
    <div ref={rootRef} className="fp-root" data-viewer={viewer} data-state={phase.k}>
      {/* data-wheel-x：横着滑归查看器自己，罩子和封面盖着时也一样（同 WebView 的 .web-body，canvas/wheelAxis.ts） */}
      <div className="fp-heavy" data-wheel-x>
        <div ref={hostRef} className="fp-host" />
        {failed ? (
          <PreviewUnavailable
            path={path}
            message={text}
            retry={retry === 'load' || retry === 'reopen' ? { label: tr(retry === 'reopen' ? 'viewer.preview.reopen' : 'viewer.preview.retry'), onClick: onRetry } : undefined}
          />
        ) : (
          <ViewerGate path={path} viewer={viewer} dep={phase.k === 'gate' ? phase.dep : null} text={text} onDownload={dep.download} onCancel={dep.cancel} />
        )}
        {/* 回收后的封面（画板节点才有）：盖在进行中块之上、遮罩之下，不收指针；重新就绪才淡出 */}
        {budgetKey && (
          <div className="fp-cover" data-shown={covered && phase.k === 'loading' ? 'true' : 'false'} aria-hidden="true">
            {budget.cover ? <img src={budget.cover} alt="" draggable={false} /> : (
              <>
                <span className="fp-gate-icon"><Icon size={28} /></span>
                <div className="fp-gate-name">{baseName(path)}</div>
              </>
            )}
          </div>
        )}
        {viewerShield({ webview: live, active, holding: holdShield }) && <div className="fp-shield" />}
        {/* 打开中就挂上（data-shown=false，就绪时才淡入）；出错 / 预览不了时不挂，块里只剩那几颗该有的按钮 */}
        {phaseLive && <ViewerTools viewer={viewer} shown={active && phase.k === 'ready'} page={page} onCommand={onTool} />}
        <MotionDisclosure open={phase.k === 'ready' && missing > 0} id={noteId} className="fp-note">
          <Notice tone="muted">{tr('viewer.preview.texturesMissing', { n: missing })}</Notice>
        </MotionDisclosure>
      </div>
    </div>
  )
}
