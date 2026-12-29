// 画布迷你浏览器：用 Electron <webview>（Chromium 内核、独立进程、有完整导航能力）。
// 关键：webview 是 DOM 元素(OOPIF)，会跟随画布的 CSS transform 缩放平移——这正是相对
// WebContentsView(原生叠加层、不跟 transform)的决定性优势。iframe 太弱(X-Frame-Options 挡站、无 chrome)。
// 需主进程 webPreferences.webviewTag:true。<webview> 用命令式创建(避开 React/TS 的自定义元素类型坑，
// 且部分属性必须在 attach 前 setAttribute)。

import { addressOf } from './webAddress.ts'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { canvasColor, PAINT_READY_SCRIPT, PROBE_SCRIPT, REVEAL_FALLBACK_MS, type SchemeProbe } from './guestCanvas'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { ChevronLeftIcon, ChevronRightIcon, RefreshIcon, CloseIcon, GlobeIcon, MinusIcon, PlusIcon, StarIcon } from '../../ui/Icons'
import { DBLCLICK_MS } from '../canvas/dblClickMaximize'
import './web.css'
import {clampContent,CONTENT_MIN,CONTENT_MAX} from '../canvas/zoomMath'
import {FavoritesPanel} from './FavoritesPanel'
import {useT} from '../../i18n'
import {parseFavoriteRoute} from '../../../../shared/browserFavorites'
import { isCommitEnter } from '../../ui/imeEnter.ts'
import { attachWebLifecycle, getSnapshot, dropSnapshot } from './webBudgetRuntime'
import { focusedRecently } from './webLifecycle'
import { PopExit } from '../../ui/PopExit'
import { BROWSER_PARTITION, isFileUrl, toFileUrl, type LocalNotice } from '../../../../shared/localPageUrl.ts'
import { nodeUrlOf, inPageUrlOf, needsRebuild, isCrossKind, filePathOf, localNoticeAction } from './localNav.ts'
import { LocalPageBar } from './LocalPageBar'
import { PasswordKey } from './PasswordKey'
import { createProbeGate, hostOfAddr } from './passwordKeyModel.ts'
/** 页面停下后再问一次有没有密码框的间隔：前端渲染的登录框常在 load 之后才出来 */
const PW_REPROBE_MS = 1200

/** 本机 ↔ 网页切换的后退栈最多记几层 */
const CROSS_BACK_MAX = 20

// <webview> 元素最小接口（只列我们用到的方法）
interface WebviewEl extends HTMLElement {
  loadURL(url: string): Promise<void>
  getURL(): string
  getWebContentsId(): number
  reload(): void
  stop(): void
  goBack(): void
  goForward(): void
  canGoBack(): boolean
  canGoForward(): boolean
  openDevTools(): void
  /** 显示比例。**不是 CSS 缩放** —— 它让页面按新比例重新排版，字不糊、命中不错位 */
  setZoomFactor(f: number): void
  executeJavaScript(code: string): Promise<unknown>
  /** 正在出声（视频 / 音乐）：这种网页不休眠 */
  isCurrentlyAudible(): boolean
}

// 「10 分钟内聚焦过不休眠」「离屏截图 60 秒内不重拍」这两个常量与登记 / 离屏回收 / 截图那一整段，2026-12-01 抽到 webLifecycle.ts，
// 与重查看器（features/preview/useViewerBudget.ts）共用一份（文件预览适配器 Task 8，裁定 P11）。

/* 离开视口多久就把 webview 拆掉（连同它的 Chromium 进程）：按本机档位现取（perfBudgets().webIdleKillMs，
   低档 60 秒、标准 / 高 120 秒）。两分钟是原来的权衡：平移画布扫过去、切个视图再回来都远不到这个数，
   而真正「摆在画布角落很久不看」的书签节点会被回收掉；低档也不低于 60 秒（评审团：再短就是来回重载）。
   同时活着的网页节点有软上限（webBudget.ts）：满了先让 60 秒以上没看到的休眠，腾不出就暂时超出，内存严重紧张才等名额。 */

export function WebView({
  url: initialUrl,
  frameId,
  nodeId,
  free,
  selected,
  zoom,
  onZoomChange,
  maximized,
  keepAlive,
  onHome,
  onPage,
  shelf,
  openRef
}: {
  url: string | null
  /** 画布 web 节点的归属（用于导航回写 url 持久化 + 链接开新窗时聚焦过去）；分屏无 */
  frameId?: string
  nodeId?: string
  /** true = 自由节点（不属于任何 Frame，knowledge base 拖出来的 .html）：
   *  导航回写/聚焦改走 setFreeNodeUrl/setFreeNodeTitle/focusFreeNode，忽略 frameId */
  free?: boolean
  /** 画布中该节点是否被选中：未选中时盖透明遮罩，双指手势冒泡给画布 pan（不进网页内部滚动） */
  selected?: boolean
  /** 显示比例（最大化后双指捏合调）。**走 webview 自己的 setZoomFactor，不用 CSS 缩放** ——
   *  CSS transform/zoom 作用在宿主元素上，网页内部仍按原尺寸排版再被拉伸，
   *  字会糊、点击命中也会错位。webview 的 zoomFactor 是让页面**按新比例重新排版**。 */
  zoom?: number
  /** Only the maximized owner supplies this; never changes the canvas viewport. */
  onZoomChange?: (value:number)=>void
  /** 节点被最大化：不休眠，休眠中则立刻重建（显式传，不靠有没有 onZoomChange 去猜） */
  maximized?: boolean
  /** 常驻：发布台分屏格这类网页（旁边嵌着依赖它的插件面板），不休眠 */
  keepAlive?: boolean
  /** 宿主自己有收藏夹首页（创作参考面板的浏览器页签）：地址栏那颗「⌂」交给它。
   *  **不传就是画布浏览器今天的样子**（在本组件内部切到收藏夹首页）。
   *  不接管的话会在宿主的收藏夹上面再套一层首页：3D 文件夹网格 + 第二个搜索框 + 全部分类。 */
  onHome?: () => void
  /** 不是画布节点的宿主（对话工作栏的浏览器页）自己记网址和标题：跳转、换标题时告诉它。
   *  webview 的监听只在挂上时接一次，用的是那一刻的函数：它记到哪一页不能中途变（换页就换 key） */
  onPage?: (page: { url?: string; title?: string }) => void
  /** 对话工作栏的浏览器页：收藏分类在窄轨下面的凸起里，所以地址栏不出「⌂」、页面上方不出收藏那一排；「☆」收进地址栏 */
  shelf?: boolean
  /** 宿主从外面（工作栏的收藏列表）让这一页打开一个网址，等于在地址栏里敲 */
  openRef?: Ref<(url: string) => void>
}): JSX.Element {
  const initialRoute = (()=>{try{return parseFavoriteRoute(initialUrl||'')}catch{return null}})()
  const [home,setHome]=useState(!initialUrl||!!initialRoute)
  const [folder,setFolder]=useState(initialRoute?.folder||'')
  const [bookmark,setBookmark]=useState<{name:string;url:string;guestId?:number}|null>(initialRoute?.save?{name:initialRoute.name,url:initialRoute.url}:null)
  const titleRef=useRef('')
  const homeRef=useRef(home)
  homeRef.current=home
  const persist=(url:string):void=>{onPage?.({url});if(free&&nodeId)useStore.getState().setFreeNodeUrl(nodeId,url);else if(frameId&&nodeId)useStore.getState().setNodeUrl(frameId,nodeId,url)}
  const showFolder=(id:string):void=>{setFolder(id);setHome(true);persist('eas-favorites://home'+(id?'?folder='+encodeURIComponent(id):''))}
  // 刚被选中的那 DBLCLICK_MS 里遮罩不撤：未选中模块上的「双击→最大化」第二下要落在宿主 DOM 上，
  // 遮罩一撤第二下就进了 webview（宿主看不见）。代价：选中后 400ms 内点网页内部会被遮罩吃掉一次。
  const [holdShield, setHoldShield] = useState(false)
  const prevSelected = useRef(selected)
  useEffect(() => {
    const was = prevSelected.current
    prevSelected.current = selected
    if (was !== false || selected === false) return
    setHoldShield(true)
    const t = window.setTimeout(() => setHoldShield(false), DBLCLICK_MS + 50)
    return () => window.clearTimeout(t)
  }, [selected])
  const tr = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const wvRef = useRef<WebviewEl | null>(null)
  const [addr, setAddr] = useState(initialUrl ?? '') // 地址栏输入
  const [favicon, setFavicon] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [canBack, setCanBack] = useState(false)
  const [canFwd, setCanFwd] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState<DOMRect | null>(null) // ⋯ 溢出菜单锚点
  /** 最后停留的地址。离屏回收后重建要用它 —— 用 initialUrl 会把人送回节点刚建时那一页 */
  const lastUrlRef = useRef(initialRoute?'':initialUrl ?? '')
  /** 本机网页（file:）与网页之间切换会拆掉 guest 重建（localNav.ts），guest 自己的历史跟着没了：
   *  切换前的地址压在这里，后退钮在 guest 退不了时弹出来再重建一次（弹出那次不再压栈） */
  const [crossBack, setCrossBack] = useState<string[]>([])
  /** 主 effect 里的「拆掉 → 换地址 → 重建」 */
  const rebuildRef = useRef<((u: string) => void) | null>(null)
  /** 本机网页提示条（任务 7）：主进程推来的 / dom-ready 补取的那一条；online = 这个 guest 在联网会话里（⋯ 菜单出「不再允许」） */
  const [notice, setNotice] = useState<LocalNotice | null>(null)
  const [online, setOnline] = useState(false)
  // 这一页（https 顶层、主文档有看得见的密码框）能不能填：决定地址栏里钥匙按钮出不出（阶段 D，主进程判）
  const [pwFillable, setPwFillable] = useState(false)
  /** 当前 guest 的 webContents id（dom-ready 后才有，拆掉时回 -1）：提示条的按钮要用 */
  const guestIdRef = useRef(-1)
  /** 当前页的地址（复制 / 系统浏览器打开 / 收藏用）：过 toFileUrl；本机网页以节点记的为准（同源 pushState 能改 guest 的地址） */
  const currentUrl = (): string => { let u = ''; try { u = toFileUrl(wvRef.current?.getURL() || '') } catch { /* 没 attach */ } ; return isFileUrl(u) ? lastUrlRef.current || u : u }

  // ── 网页节点预算（档位 P2，webBudget.ts）──────────────────────────
  // webview 的三态：none = 没建（离屏拆了 / 休眠了）· pending = 建了、首帧还没画出来 · shown = 画出来了
  const [liveState, setLiveState] = useState<'none' | 'pending' | 'shown'>('none')
  /** 内存严重紧张时腾不出名额，等着（显示「已休眠 · 点一下重新加载」） */
  const [waiting, setWaiting] = useState(false)
  /** 盖在上面的那张截图（离开视口时截的）；没有就退回「图标 + 域名」 */
  const [coverUrl, setCoverUrl] = useState<string | null>(null)
  const budgetKey = useRef(frameId && nodeId ? `${frameId}|${nodeId}` : nodeId ? `free|${nodeId}` : `split|${Math.random().toString(36).slice(2)}`).current
  const lastFocusedAt = useRef(0)
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const maximizedRef = useRef(!!maximized)
  maximizedRef.current = !!maximized
  const keepAliveRef = useRef(!!keepAlive)
  keepAliveRef.current = !!keepAlive
  /** 主 effect 里的 create，给「选中 / 最大化时立刻重建」用 */
  const createRef = useRef<(() => void) | null>(null)
  const isProtected = (): boolean => {
    if (selectedRef.current === true || maximizedRef.current || keepAliveRef.current) return true
    if (focusedRecently(lastFocusedAt.current, Date.now())) return true
    try { return !!wvRef.current?.isCurrentlyAudible() } catch { return false }
  }
  const protectRef = useRef(isProtected)
  protectRef.current = isProtected

  const zoomRef = useRef(zoom ?? 1)
  zoomRef.current = zoom ?? 1

  // 显示比例。**只在真的变了时调** —— setZoomFactor 会触发页面重排，
  // 每次渲染都调一次的话滚动位置会被反复重置。
  useEffect(() => {
    const wv = wvRef.current
    if (!wv) return
    try {
      wv.setZoomFactor(zoom ?? 1)
    } catch {
      /* 页面还没 attach 时会抛，下次 zoom 变化再试 */
    }
  }, [zoom])

  // 菜单外部点击 / Esc 关闭
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let wv: WebviewEl | null = null
    let guestId = -1
    // 新建后到页面画出第一帧之前，元素带 data-pending（web.css 里底透明，不露出写死的白底；见 guestCanvas.ts 的说明）
    let revealTimer: ReturnType<typeof setTimeout> | undefined
    const reveal = (): void => {
      clearTimeout(revealTimer)
      revealTimer = undefined
      wv?.removeAttribute('data-pending')
      if (wv) setLiveState('shown') // 截图封面这时才淡出：首帧之前一直盖着，不露空白
    }
    const onFocusIn = (): void => { lastFocusedAt.current = Date.now() }
    // 钥匙按钮（阶段 D）：页面停下后问主进程「这一页有没有能填的密码框」，前端渲染的登录框晚一点才出来，过一会儿再问一次
    let pwTimer: ReturnType<typeof setTimeout> | undefined
    const pwGate = createProbeGate()
    const probePw = (): void => {
      const gid = guestId
      if (gid < 0) return
      const stamp = pwGate.stamp()
      void window.api.passwordFill.probe(gid).then((r) => { if (guestId === gid && pwGate.isCurrent(stamp)) setPwFillable(r.fillable) }).catch(() => {})
    }
    const probePwSoon = (): void => {
      probePw()
      clearTimeout(pwTimer)
      pwTimer = setTimeout(probePw, PW_REPROBE_MS)
    }

    const syncNav = (): void => {
      if (!wv) return
      try {
        setCanBack(wv.canGoBack())
        setCanFwd(wv.canGoForward())
      } catch {
        /* dom-ready 前调用会抛，忽略 */
      }
    }
    const onStart = (): void => {
      setLoading(true)
      setError(null)
    }
    const onStop = (): void => {
      setLoading(false)
      syncNav()
      probePwSoon()
    }
    /** 主框架换页：上一页的提示立刻收起（复核 M-2）；这一页的在 dom-ready 补取。钥匙按钮同样先收起，停下后再问 */
    const onStartNav = (e: Event): void => {
      const ev = e as unknown as { isMainFrame?: boolean; isInPlace?: boolean }
      if (ev.isMainFrame && !ev.isInPlace) setNotice(null)
      if (ev.isMainFrame && !ev.isInPlace) { setPwFillable(false); pwGate.invalidate(); clearTimeout(pwTimer) }
    }
    const onNav = (e: Event): void => {
      setNotice(null)
      // 节点里记 file://（eas-page: 过 toFileUrl），about:blank 不记
      const url = nodeUrlOf((e as unknown as { url?: string }).url)
      if (url) {
        setAddr(url)
        lastUrlRef.current = url // 离屏回收后重建要从这儿续上
        // 回写节点 url → 随 canvas.json 持久化，重开还原到上次页面
        if(!homeRef.current)persist(url)
      }
      syncNav()
    }
    const onNavInPage = (e: Event): void => {
      const ev = e as unknown as { url?: string; isMainFrame?: boolean }
      // 本机网页只认 # 与 ? 变化：pushState 成别的文件不记（重建时会打开那个文件）
      const url = ev.isMainFrame ? inPageUrlOf(ev.url, lastUrlRef.current) : null
      if (url) {
        setAddr(url)
        lastUrlRef.current = url
      }
      if (ev.isMainFrame) probePwSoon() // 单页应用切到登录路由不会整页换页
    }
    const onFail = (e: Event): void => {
      const ev = e as unknown as { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      if (ev.isMainFrame && ev.errorCode !== -3) {
        setError(ev.errorDescription || tr('web.pageLoadFailed'))
        reveal()
      }
    }
    const onFavicon = (e: Event): void => {
      const favs = (e as unknown as { favicons?: string[] }).favicons
      setFavicon(favs && favs.length ? favs[0] : null)
    }
    const onTitle = (e: Event): void => {
      // 页面标题回写节点(存 pane.title；节点头部手动 name 优先，其次标题)
      const t = (e as unknown as { title?: string }).title
      if(t){titleRef.current=t;onPage?.({title:t})}
      if (t && nodeId) {
        if (free) useStore.getState().setFreeNodeTitle(nodeId, t)
        else if (frameId) useStore.getState().setWebNodeTitle(frameId, nodeId, t)
      }
    }
    const onDomReady = (): void => {
      if (!wv) return
      // Lazy attach/reload may happen after the prop effect; always restore current scale.
      wv.setZoomFactor(zoomRef.current)
      // 页面没设背景的地方透出的是元素背景：按页面实际用的配色方案涂成浏览器默认底色（见 guestCanvas.ts）
      const el = wv
      // 先涂页面底，再等页面画出第一帧内容，最后才揭开（顺序不能反：反了就是先露白底、后改色）。每一步失败都照样往下走
      void el
        .executeJavaScript(PROBE_SCRIPT)
        .then((p) => { if (wv === el) el.style.background = canvasColor(p as SchemeProbe) })
        .catch(() => {})
        .then(() => el.executeJavaScript(PAINT_READY_SCRIPT))
        .catch(() => {})
        .then(() => { if (wv === el) reveal() })
      guestId = wv.getWebContentsId()
      guestIdRef.current = guestId
      // 本机网页提示条补取一次：页首的 CDN 在拿到 guestId 之前就被拦了，那时主进程推来的通知认不出是谁的（did-attach 时拿 id 会抛）。
      // 每次整页导航都会再来一次 dom-ready，拿到的就是这一页的（主进程 did-navigate 时清过）
      const gid = guestId
      void window.api.localPage.state(gid).then((s) => { if (wv === el && guestId === gid) { setNotice(s.notice); setOnline(s.online) } }).catch(() => {})
    }

    const stopRoute=window.api.browser.onRoute(({guestId:id,url})=>{
      if(id!==guestId)return
      try{const route=parseFavoriteRoute(url);if(route){showFolder(route.folder);if(route.save)setBookmark({name:route.name,url:route.url})}}catch(e){setError(String(e))}
    })
    // 主进程推来的提示（已拿到 guestId 之后的：页面后来才发的请求、被拦的跳转 / 开窗、网页节点里拖进来的文件）
    const stopNotice = window.api.localPage.onNotice(({ guestId: id, notice: n }) => { if (id === guestId) setNotice(n) })
    // 懒挂载：节点首次进入视口才创建 webview。离屏的浏览器节点（如恢复一堆书签）不建 Chromium 进程，省内存。
    const create = (): void => {
      if (wv) return
      wv = document.createElement('webview') as unknown as WebviewEl
      wv.className = 'web-frame'
      wv.setAttribute('data-pending', '')
      revealTimer = setTimeout(reveal, REVEAL_FALLBACK_MS)
      wv.setAttribute('partition', BROWSER_PARTITION) // 多浏览器节点共享会话，与主应用隔离
      // 允许 window.open/target=_blank 触达主进程 setWindowOpenHandler（否则被禁、拦不成同 view 导航）
      wv.setAttribute('allowpopups', 'true')
      // **这里不关后台节流**（2026-08-27 改，性能评估 B 项）。
      //
      // 原来设了 `backgroundThrottling=no`，是 a63d27b 修「切后台终端输出堵住」时
      // 顺手加的（那条 commit 写着「画布 webview 同理」）。但理由并不同理：
      // 终端需要它是因为输出靠 rAF 合帧写进 xterm，rAF 一停 agent 的输出就堵在缓冲里；
      // **网页节点没有这个需求** —— 它就是个浏览器，被冻住就冻住，切回来自己会跑。
      //
      // 代价是实打实的：整个 app 切到后台时，画布上每个网页节点都在全速跑自己的
      // JS 和动画（这台机器上实测挂着 10 个）。这和离屏回收是两个维度 ——
      // 那个管「节点滚出视口 120 秒」，这个管「整个窗口不在前台」，
      // 你把软件切走的时候，所有网页节点都还醒着。
      //
      // 去掉之后走 Chromium 默认：**前台可见时不节流**（只有隐藏/被完全遮挡才降速），
      // 所以正常使用没有任何变化，省的是切走之后那段时间。
      // 真有页面必须后台持续刷新（监控看板那类），再单独给它开口子，
      // 而不是让所有网页节点一起陪着醒。
      // 用记下的地址而不是 initialUrl：回收前你可能已经点进了别的页面
      const start = lastUrlRef.current || initialUrl
      if (start && !start.startsWith('eas-favorites:')) wv.setAttribute('src', start)
      host.appendChild(wv)
      wvRef.current = wv
      lc.born()
      setWaiting(false)
      setCoverUrl(getSnapshot(budgetKey)?.url ?? null)
      setLiveState('pending')
      wv.addEventListener('focus', onFocusIn)
      wv.addEventListener('did-start-loading', onStart)
      wv.addEventListener('did-stop-loading', onStop)
      wv.addEventListener('did-start-navigation', onStartNav)
      wv.addEventListener('did-navigate', onNav)
      wv.addEventListener('did-navigate-in-page', onNavInPage)
      wv.addEventListener('did-fail-load', onFail)
      wv.addEventListener('page-favicon-updated', onFavicon)
      wv.addEventListener('page-title-updated', onTitle)
      wv.addEventListener('dom-ready', onDomReady)
    }

    /** 拆掉 webview。回收和组件卸载共用 —— 两处各写一遍，迟早有一处漏拆监听。
     *  keepSlot = 马上就要在原地重建（rebuildRef）：不放名额 —— 放了会叫醒另一个等名额的节点，两边一起建，软上限白设 */
    const destroy = (keepSlot = false): void => {
      if (!wv) return
      clearTimeout(revealTimer)
      revealTimer = undefined
      clearTimeout(pwTimer)
      setPwFillable(false)
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-start-navigation', onStartNav)
      wv.removeEventListener('did-navigate', onNav)
      wv.removeEventListener('did-navigate-in-page', onNavInPage)
      wv.removeEventListener('did-fail-load', onFail)
      wv.removeEventListener('page-favicon-updated', onFavicon)
      wv.removeEventListener('page-title-updated', onTitle)
      wv.removeEventListener('dom-ready', onDomReady)
      wv.removeEventListener('focus', onFocusIn)
      guestId = -1
      guestIdRef.current = -1
      wv.remove()
      wv = null
      wvRef.current = null
      setCoverUrl(getSnapshot(budgetKey)?.url ?? null)
      setLiveState('none')
      setNotice(null) // 提示是这个 guest 的；重建后 dom-ready 再补取新 guest 的
      setOnline(false)
      lc.died(keepSlot) // 名额空出（keepSlot 时不放）：等名额的、看得见的节点会被叫去建
    }

    // 登记进网页节点预算 + 离屏回收 + 离屏截图（共用的那份，webLifecycle.ts）。
    // 离屏回收：**一直观察，不是首次进视口就撒手**——原来 create() 之后立刻 io.disconnect()，一个网页节点只要被看过一次，
    // 它那个 Chromium 进程就活到关软件为止。现在离开视口计时，超过档位给的时长（perfBudgets().webIdleKillMs，低档 60 秒、标准 / 高 120 秒）
    // 没再看、又不受保护（选中 / 最大化 / 常驻 / 10 分钟内聚焦过 / 正在出声）就整个拆掉，进程随之回收；重新滚回来再建一个，
    // 加载 lastUrlRef 记下的地址，重建期间盖着离开视口时截的那张图（首帧前不截）。代价是回来要重新加载一次，所以门槛至少一分钟。
    // sleep = 拆掉（截图在离开视口时已经截了）；create 给「等名额结束」用
    const lc = attachWebLifecycle(host, {
      key: budgetKey,
      isProtected: () => protectRef.current(),
      snapshotGuest: () => (guestId >= 0 && wv && !wv.hasAttribute('data-pending') ? guestId : -1),
      create: () => create(),
      destroy: () => destroy(),
      setWaiting: (w) => setWaiting(w)
    })
    createRef.current = (): void => lc.forceCreate()
    // 本机网页 ↔ 网页 / 本机网页之间 / 允许联网前后：拆掉重建，让主进程在 will-attach-webview 里重新算根、换会话（localNav.ts 头注释）。
    // 名额原地留着（destroy(true)，create 不再问预算）；截图作废 —— 那是换页前的样子，盖上去会先闪一下旧页面（6b 复核）
    rebuildRef.current = (u: string): void => {
      destroy(true)
      dropSnapshot(budgetKey)
      lastUrlRef.current = u
      create()
      setCanBack(false)
      setCanFwd(false)
      setFavicon(null)
    }

    return () => {
      stopRoute()
      stopNotice()
      createRef.current = null
      rebuildRef.current = null
      lc.dispose() // 断开观察、停离屏计时、退登记；名额由下面的 destroy() → lc.died() 放出
      destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 选中（点一下）或最大化时，休眠 / 等名额中的立刻重建：这就是占位上「点一下重新加载」的实现，不另设点击目标（不挡遮罩、平移和双击最大化）
  useEffect(() => {
    if ((selected === true || maximized) && !wvRef.current) createRef.current?.()
  }, [selected, maximized])

  const go = (raw: string): void => {
    try{const route=parseFavoriteRoute(raw);if(route){showFolder(route.folder);if(route.save)setBookmark({name:route.name,url:route.url});return}}catch(e){setError(String(e));return}
    const u = addressOf(raw).url
    if (!u) return
    const wv = wvRef.current
    const prev = lastUrlRef.current
    const guestUrl = currentUrl() // guest 实际在哪（节点记的可能还没跟上）
    if (isCrossKind(u, prev)) setCrossBack((s) => [...s, prev].slice(-CROSS_BACK_MAX))
    lastUrlRef.current=u
    setHome(false)
    setError(null)
    setAddr(u)
    persist(u)
    if(!wv)return
    if (needsRebuild(u, prev, guestUrl)) {
      rebuildRef.current?.(u)
      return
    }
    // dom-ready 前 loadURL 会抛 → 回退到设 src（初始导航同样生效）
    try {
      void wv.loadURL(u).catch(e=>setError(String(e)))
    } catch {
      wv.setAttribute('src', u)
    }
  }

  /** 后退到切换前的那一类页面（本机网页 ↔ 网页）：弹出、重建，**不再压栈** */
  const popCross = (): void => {
    const t = crossBack[crossBack.length - 1]
    if (!t) return
    setCrossBack(crossBack.slice(0, -1))
    lastUrlRef.current = t
    setError(null)
    setAddr(t)
    persist(t)
    if (wvRef.current) rebuildRef.current?.(t)
  }

  /** 用系统打开当前页：本机网页交给系统按文件打开（openExternal 不收 file:）；fs:openPath 自己会挡可执行文件 */
  const openInBrowser = (): void => {
    const u = currentUrl()
    if (isFileUrl(u)) { const p = filePathOf(u); if (p) void window.api.fs.openPath(p) }
    else if (u) void window.api.shell.openExternal(u)
  }

  /** 允许 / 不再允许这个本机网页联网：主进程按已提交的文件记下来，拿回它的网址原地重建（新 guest 挂载时才换会话） */
  const setNet = (on: boolean): void => {
    const gid = guestIdRef.current
    if (gid < 0) return
    void window.api.localPage.allowNet(gid, on).then((r) => { if (r.ok && r.url && wvRef.current) rebuildRef.current?.(r.url) }).catch(() => {})
  }

  /** 提示条主按钮（localNav.localNoticeAction）：只在用户点了之后才放行 / 打开 */
  const onNoticeAction = (): void => {
    const n = notice
    if (!n) return
    setNotice(null)
    const act = localNoticeAction(n)
    const url = n.kind === 'net' ? '' : n.url
    if (act === 'allowNet') setNet(true)
    else if (act === 'go') go(url)
    else if (act === 'openWindow') { const gid = guestIdRef.current; if (gid >= 0) void window.api.localPage.openWindow(gid, url).catch(() => {}) } // 主进程只在和它记下的那条相等时开
    else if (act === 'openGoogle') { const gid = guestIdRef.current; if (gid >= 0) void window.api.localPage.openGoogle(gid, url).catch(() => {}) } // 同上：主进程比对后开它自己记下的完整网址
    else if (act === 'newNode') { if (frameId && !free) useStore.getState().addWebNode(frameId, url, { focus: true }); else go(url) }
    else openInBrowser()
  }

  const saveCurrent = (): void => {const w=wvRef.current;const url=currentUrl();let guestId:number|undefined;try{guestId=w?.getWebContentsId()}catch{};setBookmark({name:titleRef.current,url,guestId})}
  useImperativeHandle(openRef, () => go)

  return (
    <div className={'web-view' + (shelf ? ' is-shelf' : '')}>
      <div className="web-bar">
        {!shelf && <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('web.favoritesHome')} data-tip={tr('web.favorites')} onClick={()=>onHome?onHome():showFolder('')}>⌂</button>}
        {!shelf && <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('web.saveCurrent')} data-tip={tr('web.saveCurrent')} onClick={saveCurrent}>☆</button>}
        <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('web.back')} disabled={home?!folder&&!lastUrlRef.current:!canBack&&!crossBack.length} onClick={() => {if(home){if(folder)showFolder('');else{setHome(false);persist(lastUrlRef.current)}}else if (!canBack && crossBack.length) popCross(); else wvRef.current?.goBack()}}>
          <ChevronLeftIcon size={14} />
        </button>
        <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" data-tip={tr('web.forward')} disabled={home||!canFwd} onClick={() => wvRef.current?.goForward()}>
          <ChevronRightIcon size={14} />
        </button>
        <button
          className="web-nav ui-btn ui-btn--icon ui-btn--sm"
          data-tip={loading ? tr('web.stop') : tr('web.reload')}
          onClick={() => (loading ? wvRef.current?.stop() : wvRef.current?.reload())}
        >
          {loading ? <CloseIcon size={12} /> : <RefreshIcon size={12} />}
        </button>
        <div className="web-addr">
          {favicon ? (
            <img className="web-fav" src={favicon} alt="" onError={() => setFavicon(null)} />
          ) : (
            <GlobeIcon size={12} />
          )}
          <input
            value={home?'eas-favorites://home'+(folder?'?folder='+folder:''):addr}
            spellCheck={false}
            placeholder={tr('web.addrPlaceholder')}
            onChange={(e) => {setHome(false);setAddr(e.target.value)}}
            onKeyDown={(e) => {
              if (isCommitEnter(e)) go((e.target as HTMLInputElement).value)
            }}
          />
          {loading && <span className="web-spin" />}
          {pwFillable && !home && <PasswordKey guestRef={guestIdRef} host={hostOfAddr(addr)} />}
          {shelf && (
            <button type="button" className="web-nav ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('web.saveCurrent')} data-tip={tr('web.saveCurrent')} onClick={saveCurrent}>
              <StarIcon size={14} />
            </button>
          )}
        </div>
        {onZoomChange && <div className="web-zoom" role="group" aria-label={tr('web.zoomGroup')}>
          <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('web.zoomOut')} data-tip={tr('web.zoomOut')} disabled={(zoom ?? 1) <= CONTENT_MIN} onClick={()=>onZoomChange(clampContent((zoom ?? 1)/1.15))}><MinusIcon size={12}/></button>
          <button className="web-nav ui-btn ui-btn--icon ui-btn--sm web-zoom-pct" aria-label={tr('web.zoomReset')} data-tip={tr('web.zoomResetTip')} onClick={()=>onZoomChange(1)}>{Math.round((zoom ?? 1)*100)}%</button>
          <button className="web-nav ui-btn ui-btn--icon ui-btn--sm" aria-label={tr('web.zoomIn')} data-tip={tr('web.zoomIn')} disabled={(zoom ?? 1) >= CONTENT_MAX} onClick={()=>onZoomChange(clampContent((zoom ?? 1)*1.15))}><PlusIcon size={12}/></button>
        </div>}
        <button
          className="web-nav ui-btn ui-btn--icon ui-btn--sm web-more"
          data-tip={tr('web.more')}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}
        >
          ⋯
        </button>
      </div>
      {notice && !home && <LocalPageBar notice={notice} onAction={onNoticeAction} onDismiss={() => setNotice(null)} />}
      {/* data-wheel-x：横着滑归网页自己。平时滚轮进了网页、宿主收不到；罩子多留的那半秒和休眠时会落在这边，不写就被画板拿走（canvas/wheelAxis.ts） */}
      <div className={'web-body'+(home?' favorites-showing':'')} data-wheel-x ref={hostRef}>
        {error && !home && (
          <div className="web-error">
            <div className="web-error-t">{tr('web.cantOpen')}</div>
            <div className="web-error-d">{error}</div>
            <button className="ui-btn ui-btn--primary" onClick={() => wvRef.current?.reload()}>{tr('web.retry')}</button>
          </div>
        )}
        {/* 未选中：透明遮罩盖住 webview，双指手势打在遮罩上 → 冒泡给画布 pan；点击经节点捕获选中。
            选中(true)/分屏(undefined) 不盖，网页正常内部滚动与交互。 */}
        <FavoritesPanel bare={shelf} active={selected!==false} visible={home} folder={folder} onFolder={showFolder} onOpen={go} bookmark={bookmark} onCloseBookmark={()=>setBookmark(null)}/>
        {/* 休眠 / 重建中的封面（档位 P2）：盖在网页之上、遮罩之下，不收点击；首帧画出来后淡出。
            **不把 webview 藏起来**（10d「网页节点首帧之前不露白底」：隐藏会停止出帧，永远等不到首帧） */}
        {!home && !error && (coverUrl || (waiting && liveState === 'none')) && (
          <div className="web-sleep-cover" data-testid="web-sleep-cover" data-state={waiting ? 'waiting' : liveState}>
            {coverUrl ? <img src={coverUrl} alt="" draggable={false} /> : (
              <div className="web-sleep-site">
                {favicon ? <img className="web-fav" src={favicon} alt="" /> : <GlobeIcon size={20} />}
                <span>{(() => { try { return new URL(lastUrlRef.current).hostname } catch { return '' } })()}</span>
              </div>
            )}
            {waiting && <span className="ui-chip web-sleep-label" data-tip={tr('web.sleep.tip')}>{tr('web.sleep.label')}</span>}
          </div>
        )}
        {(selected === false || holdShield) && <div className="web-shield" />}
      </div>
      {menu &&
        createPortal(
          <PopExit><div
            className="context-menu"
            style={{ left: Math.max(8, menu.right - 176), top: menu.bottom + 4 }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => {
                const u = currentUrl()
                if (u) void window.api.clipboard.writeText(u)
                setMenu(null)
              }}
            >
              {tr('web.copyUrl')}
            </button>
            <button
              onClick={() => {
                openInBrowser()
                setMenu(null)
              }}
            >
              {tr('web.openInBrowser')}
            </button>
            {online && (
              <button
                onClick={() => {
                  setNet(false)
                  setMenu(null)
                }}
              >
                {tr('web.local.revokeNet')}
              </button>
            )}
            <div className="menu-sep" />
            <button
              onClick={() => {
                wvRef.current?.openDevTools()
                setMenu(null)
              }}
            >
              {tr('web.devtools')}
            </button>
          </div></PopExit>,
          document.body
        )}
    </div>
  )
}
