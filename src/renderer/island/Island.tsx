// 灵动岛的三个形态：折叠条 / 通知卡 / 运行列表。
//
// 三态共用**同一个黑块外壳**：展开是它长高，不是它下面又浮出一张卡片。
// 一开始做成了「顶上一条 + 下面一张卡」，中间还留了道透明缝想让刘海透出来，
// 结果缝里露的是壁纸，整体断成几截。形态的连贯靠的就是这一个外壳。
//
// 渐进式披露的分工：折叠态只回答「要不要管」，展开态才回答「管什么」。
// 每一层只说上一层没说过的——顶行已经写了「3 个项目」，列表里就不再重复总数。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { IslandNotice, IslandState } from '../../shared/types'
import { answerFirstLine, isBackgroundNotice, islandBarLabel, noticeGroupTitle, noticeStatusText, taskIdOfNotice } from '../../shared/noticeLabel'
import { Dango } from '../src/ui/mascot/Dango'
import { useT } from './i18n.ts'
import type { T } from '../../shared/i18n/index.ts'
import { projectCountLabel } from './islandCount.ts'
import { createHitReporter, modeAfterTap } from './islandTap.ts'
import { viewKeyOf, type Size } from './shellMorph.ts'
import { useShellMorph } from './useShellMorph.ts'
import { MotionStage } from './MotionStage.tsx'
import { fkGroup, fkNotice, fkRun } from './motionPlan.ts'
import { flashThenGo } from './motionDom.ts'
import { useArrivals } from './useArrivals.ts'
import { useMiniMorph } from './useMiniMorph.ts'
import { goalLine } from '../../shared/turnGoal'
import { agentDisplayName } from '../../shared/agentDisplayName.ts'
import { CliBrandIcon } from '../src/ui/CliBrandIcon'
import { StatusDangoView } from '../src/features/status/StatusDangoView'
import { FileIcon } from '../src/ui/Icons'
import { DROP_OFF, VOICE_IDLE, type DropOp, type DropTargets, type DropView, type DropVoice } from '../../shared/islandDrop.ts'
import { DropIsland } from './DropIsland.tsx'
// 数字逐位滚动、一句话换说法时交叉淡化：主窗口共用的那两个件（前端质感排查 P1），只带它们自己的样式。
// **别顺手接 useBackgroundVisuals**：岛是不抢焦点的面板、永远没有焦点，接了「没焦点就停动画」这里一个都不会播
import { RollingNumber } from '../src/ui/motion/RollingNumber'
import { SwapText } from '../src/ui/motion/SwapText'
// 最终回答按 Markdown 渲染，和对话里那份是**同一个渲染器**（2026-11-15）。
// markdown.ts 为此只引零依赖叶子：岛是独立窗口、独立 bundle，既没有 store 也没有主窗口的 i18n。
import { renderMarkdown } from '../src/features/editor/markdown'

type Mode = 'collapsed' | 'notice' | 'list'

/** 「回答结束」类通知的停留时长。审批类不会走这个定时器——
 *  agent 正阻塞着等人，自动收走等于把任务弄丢。 */
const AUTO_HIDE_MS = 8000
/** 鼠标移开之后至少再留这么久。**不是接着跑完剩下的那几十毫秒** ——
 *  读完抬手的那一下不该让卡片当场消失，像被你赶走。 */
const RESUME_FLOOR_MS = 1200
/** 兜底：不管鼠标在不在，一条通知最多挂这么久。
 *
 *  **没有这道闸就不敢做悬停暂停。** 岛是 `focusable:false` 的非激活面板，
 *  mouseleave 是会丢的（窗口被主进程重摆、鼠标从屏幕上边缘划出去、原生宿主换了一帧）。
 *  丢一次就等于把通知卡永久钉在屏幕顶上，而它还是 screen-saver 层级、盖全屏应用。 */
const HOLD_CAP_MS = 60_000

declare global {
  interface Window {
    island: {
      lang: 'zh' | 'en'
      onLangChange: (cb: (lang: 'zh' | 'en') => void) => () => void
      onState: (cb: (s: IslandState) => void) => () => void
      ready: () => void
      reportSize: (w: number, h: number) => void
      /** 岛在窗口里占的那块（视口坐标，左上角原点）：原生宿主按它切点穿；Electron 岛是空操作 */
      reportHit?: (x: number, y: number, w: number, h: number) => void
      hold: (v: boolean, pointerOnIsland?: boolean) => void
      onCollapse: (cb: () => void) => () => void
      onLeave: (cb: () => void) => () => void
      onEnter: (cb: () => void) => () => void
      action: (a: {
        type: 'focus' | 'dismiss' | 'approve' | 'mini' | 'unmini' | 'openFile'
        key: string
        choice?: number
        /** 审批的版本号：主进程只收和当前这条对得上的（islandHostProtocol 的 allowHostAction） */
        rev?: string
        node?: string
      }) => void
      // 拖文件进岛（2026-12-21）。可选：无头验收桩出来的 window.island 没有这几样
      onDrop?: (cb: (v: DropView) => void) => () => void
      onTargets?: (cb: (t: DropTargets) => void) => () => void
      onVoice?: (cb: (v: DropVoice) => void) => () => void
      /** 原生宿主报的「拖到哪了」（视口坐标） */
      onDrag?: (cb: (e: { phase: 'enter' | 'over' | 'leave' | 'drop'; x?: number; y?: number }) => void) => () => void
      drop?: (op: DropOp) => void
      wantKey?: (on: boolean) => void
      /** Electron 岛自己收拖放；原生宿主上是 null */
      dropFiles?: ((phase: 'over' | 'leave' | 'drop', files: File[]) => void) | null
    }
  }
}

/** 向左滑多远松手算「不打扰」 */
const SWIPE_COMMIT = 56

const MOON = (
  <svg className="isl-moon-ic" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13 9.5A5.5 5.5 0 016.5 3a5.5 5.5 0 106.5 6.5z" /></svg>
)

/** 审批点完「已发送」停多久再翻下一条 / 收起：= 余韵 700ms（--dur-slow × 2，和状态面板的按压环同一个数） */
const SENT_HOLD_MS = 700

/** 「已发送」前面那个对勾：一笔描出来（见 island.css .isl-check） */
const CHECK = (
  <svg className="isl-check" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
)

/** 详情卡左上角「返回列表」的箭头 */
const CHEV_LEFT = (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5" /></svg>
)

/** 毫秒 → 「2分14秒」。超过一小时才带小时，否则分钟数会被压缩得没法比较 */
function fmtDur(ms: number | undefined, tr: T): string {
  if (!ms || ms < 0) return '—'
  const s = Math.floor(ms / 1000)
  if (s < 60) return tr('island.dur.s', { s })
  const m = Math.floor(s / 60)
  if (m < 60) return tr('island.dur.ms', { m, s: String(s % 60).padStart(2, '0') })
  return tr('island.dur.hm', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') })
}

export function Island(): JSX.Element | null {
  const tr = useT()
  const [st, setSt] = useState<IslandState>({ running: [], notices: [] })
  const [mode, setMode] = useState<Mode>('collapsed')
  /** 当前正在看哪一条通知——记 **id 而不是数组下标**。
   *  队列是按「审批优先、同类新的在前」排序的，新通知会插到前面，
   *  下标会因此指向另一条：你读到一半，内容被换成刚到的那条。 */
  const [viewId, setViewId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  /** 鼠标正在岛上（= 正在读）。为真时不走自动收起的计时。 */
  const [hovering, setHovering] = useState(false)
  const [showFull, setShowFull] = useState(false)
  /** 正在播退场动画（主进程马上要销毁这个窗口） */
  const [leaving, setLeaving] = useState(false)
  /** 已经点过选项、正在等 CLI 响应的那条审批的 id。
   *
   *  **不加这个会替用户多按一次。** 点完选项后卡片不会立刻变（下一帧推送最快 250ms，
   *  stale 判定要 1.5s），按钮还亮着；用户以为没点上再点一次，第二个数字就被写进 pty。
   *  这时 CLI 的对话框已经被第一下消费掉了，第二个数字会落进 agent 的输入并带回车提交——
   *  等于凭空替用户发了一条内容为「1」的指令，或者自动通过了下一个审批框。 */
  const [sentId, setSentId] = useState<string | null>(null)
  /** 审批刚点完、正在给「已发送」反馈的那张卡（2026-11-26 第二批）：那张卡的快照、点的哪个选项、按下点。
   *  反馈停 SENT_HOLD_MS 再翻下一条 / 收起 —— 原来点完当场换掉，「已发送」那行字根本看不见（方案页现状 #3）。
   *  写回本身点下去就发了，停的只是画面；这期间 CLI 可能已经把这条消掉，所以画的是快照。
   *  上面 sentId 的锁照旧：这张卡上所有选项按钮从点下去那一刻起都是 disabled，第二下按不进 pty */
  const [sending, setSending] = useState<{ notice: IslandNotice; choice: number; x: number; y: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  /** 已经自动弹过的通知 id。
   *  **必须是集合，不能只记最后一条。** 只记一条时：A 弹过→用户收起→B 插队弹出→
   *  B 被清掉后队首退回 A，而 ref 里存的是 B，A 就被当成没见过的重新弹一遍——
   *  用户会看到灵动岛自己弹开、显示一条十分钟前读完并手动收起过的旧通知。 */
  const popped = useRef(new Set<string>())
  /** 当前 mode 的镜像。给 effect 读用——把 mode 放进依赖数组会引发下面那个自杀链路。 */
  const modeRef = useRef(mode)
  modeRef.current = mode
  /** 主窗口在不在前台。同样用 ref：它每帧都可能变，进依赖数组会把弹出判断搅乱 */
  const fgRef = useRef(false)
  fgRef.current = !!st.foreground
  /** 「不打扰」：用户让岛先别为它们打扰他（向左滑 / 点月亮）。待处理标记还在，处理了才消失；不计未读、不自动弹、不进队列轮播。 */
  const liveNotices = useMemo(() => st.notices.filter((n) => !n.muted), [st.notices])
  const mutedNotices = useMemo(() => st.notices.filter((n) => n.muted), [st.notices])
  /** 最新的待处理列表，给「已发送」停完之后那一下用（定时器里拿到的闭包是点下去那一刻的旧列表） */
  const liveRef = useRef(liveNotices)
  liveRef.current = liveNotices
  const sentTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(sentTimer.current), [])
  /** 专注模式下用户点了小体型：恢复体型并展开列表；收回折叠态后又缩回去 */
  const [peek, setPeek] = useState(false)
  const focusRef = useRef(false)
  focusRef.current = !!st.focus
  useEffect(() => { if (!st.focus || mode === 'collapsed') setPeek(false) }, [st.focus, mode])

  /** 收到过第一帧状态没有。没收到之前画的是占位，第一帧到了直接到位、不演宽窄过渡（否则空闲的岛一出来先宽后窄） */
  const [got, setGot] = useState(false)
  const settled = useRef(false)
  useEffect(() => { if (got) settled.current = true }, [got])
  /** 从投递那一棵换回来的第一帧仍按空闲画（投递收尾就收到那么宽），下一帧再长成平时那条，宽度才有过渡 */
  const [holdRest, setHoldRest] = useState(false)
  useEffect(() => {
    if (!holdRest) return
    const t = window.setTimeout(() => setHoldRest(false), 30)
    return () => window.clearTimeout(t)
  }, [holdRest])

  // ── 拖文件进岛（2026-12-21，DropIsland.tsx）──
  // 订阅要排在下面 ready() 之前：主进程收到 ready 会把这三样一起补发
  const [drop, setDrop] = useState<DropView>(DROP_OFF)
  const [dropTargets, setDropTargets] = useState<DropTargets | null>(null)
  const [dropVoice, setDropVoice] = useState<DropVoice>(VOICE_IDLE)
  /** 岛此刻画的是投递那一棵。阶段回到 off 之后还要留一小段，把外壳收回平时那条 */
  const [dropShown, setDropShown] = useState(false)
  /** 刚从投递那一棵换回来：平时那条不重播「从上沿垂下来」 */
  const [resumed, setResumed] = useState(false)
  const bornAt = useRef(Date.now())
  const dropFrom = useRef<{ start: Size; fresh: boolean }>({ start: { w: 0, h: 0 }, fresh: false })
  /** 平时那条折叠条最近一次的大小 */
  const barRef = useRef<Size | null>(null)
  /** 那一次量的是不是空闲的小条：投递时耳朵上要写字，它太窄，得先放宽 */
  const barRest = useRef(false)
  useEffect(() => {
    const offs = [
      window.island.onDrop?.((v) => {
        setDrop(v)
        if (v.stage === 'off') return
        setDropShown((shown) => {
          if (!shown) {
            const el = rootRef.current?.querySelector<HTMLElement>(':scope > .isl-shell')
            dropFrom.current = { start: el ? { w: el.offsetWidth, h: el.offsetHeight } : { w: 0, h: 0 }, fresh: Date.now() - bornAt.current < 600 }
          }
          return true
        })
        setMode('collapsed')
      }),
      window.island.onTargets?.(setDropTargets),
      window.island.onVoice?.(setDropVoice)
    ]
    return () => { for (const off of offs) off?.() }
  }, [])
  // Electron 岛（Windows、开发实例、原生宿主出错时的退回）：自己收网页的拖放事件。坐标走和原生宿主同一条路（onDrag 的监听者）
  useEffect(() => {
    const send = window.island.dropFiles
    if (!send) return
    let inside = false
    let quiet = 0
    const leave = (): void => { window.clearTimeout(quiet); if (!inside) return; inside = false; send('leave', []); dragAt.current?.({ phase: 'leave' }) }
    const over = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      const st = dropStage.current
      const ok = (st.stage === 'off' || st.stage === 'aware' || st.stage === 'over') && !st.refused
      e.dataTransfer.dropEffect = ok ? 'copy' : 'none'
      if (!ok && !inside) return
      if (!inside) { inside = true; send('over', []) }
      dragAt.current?.({ phase: 'over', x: e.clientX, y: e.clientY })
      // 拖出窗口时 dragleave 可能不来；按住不动浏览器也会一直发 dragover，断了就是走了
      window.clearTimeout(quiet)
      quiet = window.setTimeout(leave, 1200)
    }
    // 岛换成投递那一屏时，光标底下的旧元素没了，浏览器会给它补一个 relatedTarget 为空的 dragleave，紧跟着又是 dragover：
    // 不能当成拖出去了（岛会收一下又弹开），等一小会儿没有新的 dragover 才算
    const out = (e: DragEvent): void => { if (e.relatedTarget || !inside) return; window.clearTimeout(quiet); quiet = window.setTimeout(leave, 120) }
    const drop = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      window.clearTimeout(quiet)
      const { stage: at } = dropStage.current
      if (!inside && at !== 'off' && at !== 'aware' && at !== 'over') return // 手里已经有一批，第二批不接
      inside = false
      send('drop', Array.from(e.dataTransfer.files))
      dragAt.current?.({ phase: 'drop', x: e.clientX, y: e.clientY })
    }
    window.addEventListener('dragenter', over)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', out)
    window.addEventListener('drop', drop)
    return () => { window.clearTimeout(quiet); window.removeEventListener('dragenter', over); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', out); window.removeEventListener('drop', drop) }
  }, [])
  const dropStage = useRef(drop)
  dropStage.current = drop
  const dragAt = useRef<((e: { phase: 'enter' | 'over' | 'leave' | 'drop'; x?: number; y?: number }) => void) | null>(null)

  useEffect(() => {
    const off = window.island.onState((s) => { setSt(s); setGot(true) })
    window.island.ready() // 监听器挂好了才要状态，顺序反了就会丢首帧
    return off
  }, [])

  // 进/退场。窗口的生死由主进程掌握，这里只负责在它销毁窗口之前把动画播完。
  useEffect(() => {
    const offLeave = window.island.onLeave(() => setLeaving(true))
    const offEnter = window.island.onEnter(() => setLeaving(false))
    return () => {
      offLeave()
      offEnter()
    }
  }, [])

  // 秒表自己走，不靠推送刷新：否则秒数跳动的节奏就等于推送节奏，看着像卡住
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // 新通知到达 → 自动展开。
  // 「答完了」是条信息，停 8 秒就收；「等你审批」是 agent 卡在那儿，**不自动收**——
  // 自动收走等于把一个正在阻塞的任务藏起来，用户以为没事了，其实它一直在等。
  // 找**第一条还没弹过的**，而不是只看队首。
  //
  // 只看 notices[0] 是不行的：队列按「审批优先、同类按 at 倒序」排，而同一帧里
  // 多条通知的 at 可能相等（拿不到 transcript 时间时会退化成同一个时间戳），
  // 排序稳定 → 先产生的那条一直占着队首。它早就在「弹过」集合里，
  // 后来的新通知就永远轮不到自动弹出——实测未读数涨到 2 也没弹。
  const pending = liveNotices.find((n) => !popped.current.has(n.id)) ?? null
  const headId = pending?.id ?? null
  const headKind = pending?.kind ?? null
  useEffect(() => {
    if (!headId || popped.current.has(headId)) return
    // 专注模式：审批不自动摊开，也先不记「见过了」——关掉专注（依赖里的 st.focus 变化）后这条还没处理就补弹一次（2026-11-24，D4=A）
    if (focusRef.current && headKind === 'approval') return
    // 先记下「这条见过了」，不管弹不弹。否则等你手动折叠之后，
    // 这条旧通知会被当成新的重新弹出来。
    popped.current.add(headId)
    // **正在读一条通知时不打断。** 你读着 A，后台又完成一个任务——
    // 这时把卡片跳到新那条、还重置计时，等于把人从阅读里踢出去。
    // 新的那条已经进了队列，右上角计数会变成 1/2，翻过去看就行。
    //
    // 只挡 notice 态：list 态没有任何「正在读的内容」，开着运行列表等结果的人
    // 恰恰最需要看到通知弹出来。审批类则一律抢过来——agent 卡着等人。
    if (modeRef.current === 'notice' && headKind !== 'approval') return
    if (headKind !== 'approval') return
    setViewId(headId)
    setMode('notice')
  }, [headId, headKind, st.focus])

  // 自动收起单独成一个 effect，**不能和「决定弹不弹」写在一起**。
  //
  // 合在一起时必然自杀：那个 effect 里 setMode('notice') 会让 mode 变化 →
  // 依赖数组变化 → React 先执行上一轮的 cleanup（clearTimeout 掉刚建的定时器）→
  // 再跑 effect 体时被 popped 守卫提前 return，不再重建。
  // 结果是 8 秒自动收起永远不触发，通知卡永久挂在屏幕顶上（这窗口还是
  // screen-saver 层级、盖全屏应用的）。
  //
  // 依赖只放三个**标量**：mode、viewId、当前这条的 kind。
  // 千万别把 liveNotices 放进来——它每 250ms 就是一个新数组，定时器会被无限重置。
  const curKind =
    mode === 'notice'
      ? (liveNotices.find((x) => x.id === viewId) ?? liveNotices[0])?.kind ?? null
      : null
  // 剩余时长。**换一条通知 / 换形态才清零**，鼠标进出不清 ——
  // 鼠标一移开就重新给满 8 秒，等于每蹭一下都要再等一轮，那不是「暂停」是「续杯」。
  // 这个 effect **必须排在下面的计时 effect 之前**：同一轮里 React 先跑完所有 cleanup
  // （计时那边会把已用掉的时间扣进 leftRef），再按声明顺序跑 effect 体，
  // 所以清零要在计时读它之前发生。
  const leftRef = useRef(AUTO_HIDE_MS)
  useEffect(() => {
    leftRef.current = AUTO_HIDE_MS
    // 换一条通知 / 换形态都从「收着」重新开始，否则下一条会直接以展开态出现
    setShowFull(false)
  }, [mode, viewId])
  useEffect(() => {
    // 审批类不自动收：agent 正阻塞着等人，收走等于把任务藏起来
    if (mode !== 'notice' || !curKind || curKind === 'approval') return
    // 鼠标在岛上 = 人正在读，计时整个停住（连 setTimeout 都不建）
    if (hovering) return
    const startedAt = Date.now()
    const t = setTimeout(() => setMode('collapsed'), Math.max(RESUME_FLOOR_MS, leftRef.current))
    return () => {
      clearTimeout(t)
      leftRef.current = Math.max(0, leftRef.current - (Date.now() - startedAt))
    }
  }, [mode, viewId, curKind, hovering])

  // **事件只管即时响应，实况得自己去问。**
  //
  // `hovering` 来自 `onMouseEnter` / `onMouseLeave`，那是事件驱动的：窗口被主进程重摆、
  // 子树换掉、原生宿主换帧时，leave 会多发、enter 会丢 —— 布尔量就卡在 false，
  // 而 CSS `:hover` 是每次命中测试重算的、始终是实况，两边会劈叉。
  // 真机验收抓到过：鼠标一直没动，第 2.0 秒那一拍 `:hover` 还在、`hovering` 却成了 false，
  // 计时就此恢复，卡片在第 6.55 秒当着人的面收走（22 次采样里只劈叉那一次，不盯着根本发现不了）。
  //
  // 所以在通知卡开着的时候按 400ms 对一次表，以 DOM 为准把 `hovering` 拉回来。
  // 只在 notice 态跑，收起就停；真丢了也还有 HOLD_CAP_MS 兜底。
  useEffect(() => {
    if (mode !== 'notice') return
    const sync = (): void => {
      const on = !!rootRef.current?.matches(':hover')
      setHovering((prev) => (prev === on ? prev : on))
    }
    const t = setInterval(sync, 400)
    return () => clearInterval(t)
  }, [mode])

  // 兜底闸：不跟 hovering 挂钩，mouseleave 丢了也收得回来（见 HOLD_CAP_MS 的注释）
  useEffect(() => {
    if (mode !== 'notice' || !curKind || curKind === 'approval') return
    const t = setTimeout(() => setMode('collapsed'), HOLD_CAP_MS)
    return () => clearTimeout(t)
  }, [mode, viewId, curKind])

  // 通知被处理光了 → 回折叠态，并允许下一轮重新弹。
  // 「已发送」那 700ms 里先别收：CLI 接手往往比反馈快，这条一消失就收的话反馈又看不见了（收尾由 approve 的定时器做）
  useEffect(() => {
    if (liveNotices.length === 0) {
      if (sending) return
      popped.current.clear()
      setViewId(null)
      if (mode === 'notice') setMode('collapsed')
      return
    }
    // 把已经不在队列里的 id 从「弹过」集合里摘掉，否则它会随终端反复完成任务无限增长
    const live = new Set(liveNotices.map((x) => x.id))
    for (const id of [...popped.current]) if (!live.has(id)) popped.current.delete(id)
  }, [liveNotices, mode, sending])

  // 展开着就别让主进程把窗口收走 —— 前台的露面窗口期只有 9 秒，
  // 没这一下的话，正读着的列表会当着你的面消失。
  useEffect(() => {
    // 第二个参数 = 指针是不是真的压在岛上。前台时主进程只认这一条，
    // 否则「悬停暂停」会被窗口策略直接推翻（见 islandVisibility.acceptHold）。
    window.island.hold(mode !== 'collapsed', hovering)
  }, [mode, hovering])

  // 点到岛以外的地方就收起来。岛是 focusable:false 的窗口，自己收不到 blur，
  // 由主进程在别的窗口拿到焦点时通知（见 island.ts 的 browser-window-focus）
  useEffect(() => window.island.onCollapse(() => setMode('collapsed')), [])


  const unread = liveNotices.length
  const projectCount = new Set(st.running.map((r) => r.project)).size
  // 刘海尺寸由主进程量好下发。w=0 = 这块屏没有刘海 → 不贴顶，也不留中间那段
  const notchW = st.notch?.w ?? 0
  const barH = st.notch?.h ? st.notch.h : 30
  const pinned = notchW > 0

  const focus = (key: string): void => {
    window.island.action({ type: 'focus', key })
    setMode('collapsed')
  }

  const going = useRef(false)
  const goFrom = (el: Element | null, key: string): void => {
    if (going.current) return
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!(el instanceof HTMLElement) || reduced || leaving) {
      focus(key)
      return
    }
    going.current = true
    flashThenGo(el, () => {
      going.current = false
      focus(key)
    })
  }

  /** 不打扰：只让岛别再为这条冒出来，待处理标记留着（主窗口 silenceNotice，处理了才清）。最后一条且没有在跑的就收起 */
  const mute = (n: IslandNotice): void => {
    window.island.action({ type: 'dismiss', key: n.id })
    if (liveNotices.length <= 1 && st.running.length === 0 && mutedNotices.length === 0) setMode('collapsed')
  }
  /** 向左滑一行 = 不打扰。指针移动超过 8px 才算拖（之前的点击照常），滑过 SWIPE_COMMIT 松手才生效，否则弹回 */
  const swipe = useRef<{ id: string; x: number; dx: number; active: boolean } | null>(null)
  const justSwiped = useRef(false)
  /** dx = 屏幕上显示的位移（过线后加阻尼）；armed = 已经过线、松手就生效（第二批：过线提示） */
  const [swipeDx, setSwipeDx] = useState<{ id: string; dx: number; armed: boolean } | null>(null)
  const swipeProps = (n: IslandNotice): React.HTMLAttributes<HTMLDivElement> => ({
    onPointerDown: (e) => { swipe.current = { id: n.id, x: e.clientX, dx: 0, active: false } },
    onPointerMove: (e) => {
      const sw = swipe.current
      if (!sw || sw.id !== n.id) return
      const delta = e.clientX - sw.x
      if (!sw.active && Math.abs(delta) > 8) { sw.active = true; e.currentTarget.setPointerCapture(e.pointerId) }
      if (sw.active) {
        // sw.dx 记原始位移（松手按它判过没过线）；显示的位移过线之后加阻尼（×0.42），手上能感觉到「到了」
        sw.dx = Math.min(0, delta)
        const shown = sw.dx > -SWIPE_COMMIT ? sw.dx : -SWIPE_COMMIT + (sw.dx + SWIPE_COMMIT) * 0.42
        setSwipeDx({ id: n.id, dx: shown, armed: sw.dx <= -SWIPE_COMMIT })
      }
    },
    onPointerUp: () => {
      const sw = swipe.current
      swipe.current = null
      if (!sw || sw.id !== n.id || !sw.active) return
      setSwipeDx(null)
      justSwiped.current = true
      setTimeout(() => { justSwiped.current = false }, 0)
      if (sw.dx <= -SWIPE_COMMIT) mute(n)
    },
    onPointerCancel: () => { swipe.current = null; setSwipeDx(null) },
    onClickCapture: (e) => { if (justSwiped.current) { e.stopPropagation(); e.preventDefault() } }
  })

  const tapIsland = (): void => {
    // 不用手动清自动收起的定时器：它挂在 mode 上，mode 一变 effect 的 cleanup 就收掉了
    // **一律进列表**，审批也不例外。
    //
    // 从折叠条点开只做「展开」这一件事：一眼看清哪些完成了、哪些还在跑，
    // 不改动任何状态（不清待处理、不把通知标成已读）——那些要等你点进某一条。
    // 原来有审批时会直接摊开那张卡，于是「我只想看看都完成了什么」这个最常见的
    // 动作，会被一张要你做决定的卡片拦住。审批在列表里单独成组放最上面，点它在岛上摊开那张卡。
    setMode(modeAfterTap(mode))
  }

  const waiting = liveNotices.some((n) => n.kind === 'approval')
  const dotCls = waiting ? 'wait' : st.running.length ? 'live' : 'idle'
  // 右耳只留那摞团子和数字（2026-11-26 第一批）：「N 个项目」只在右耳没别的东西时才出现。
  // 原来有待处理时这里还会再写一遍「N 条」，和旁边的数字徽章说的是同一件事，还把整条撑宽，
  // 两只耳朵等宽之后左耳也得陪着宽。
  const count = !liveNotices.length && !mutedNotices.length && st.running.length ? projectCountLabel(tr, projectCount) : ''

  // 混合态（还有在跑的、同时有已完成没看的）是最常见的一种，得同时说清两件事。
  // 只靠右边那个琥珀徽标表达「有 N 条完成」需要用户先学会它的含义，
  // 而折叠条大多数时候是灵动岛唯一露在外面的部分，不该有需要学的东西。
  const runN = st.running.length
  // 「后台运行中」不算完成（2026-09-29）：后台任务还在跑，说「N 完成」就是假话
  const bgN = liveNotices.filter(isBackgroundNotice).length
  const doneN = liveNotices.filter((n) => n.kind === 'done').length - bgN
  const mixed = !waiting && runN > 0 && doneN > 0
  // 折叠条大多数时候是灵动岛唯一露在外面的部分，尤其前台时它就是全部 ——
  // 所以这一句必须自己说清是哪种事，不能只写「待处理」让人再点开确认
  const label = islandBarLabel({ waiting, runN, doneN, bgN }, tr)
  const wasRest = useRef(false)
  const restNow = got && mode === 'collapsed' && !runN && !liveNotices.length
  const rest = leaving ? wasRest.current : restNow || (holdRest && mode === 'collapsed')
  /** 空闲过之后，换回平时那条时里面的字淡进来 */
  const rested = useRef(false)
  useEffect(() => { wasRest.current = rest; if (rest) rested.current = true })
  /** 折叠条左耳那只主团子的状态 */
  const mainState = waiting ? 'wait' : st.running.length ? 'run' : 'done'
  /** 折叠条右耳里有哪几样（和下面 topRow 的条件一致）：变了 MotionStage 才给每一样留副本，走掉的那样原地淡出 */
  const topSig = [mode !== 'collapsed' ? 'todot' : '', liveNotices.length ? 'stack' : '', mutedNotices.length ? 'moon' : '', unread > 0 ? 'unread' : '', count ? 'count' : ''].join('|')

  // 列表的分组（等你的单独成组放最上面，见下面 mode === 'list' 那一支）。在这里算是因为过程动效要拿它拼列表的排法
  const waitingNotices = liveNotices.filter((n) => n.kind === 'approval')
  const doneNotices = liveNotices.filter((n) => n.kind !== 'approval')
  const listEmpty = liveNotices.length === 0 && mutedNotices.length === 0 && st.running.length === 0
  /** 列表的排法：分组标题和每一行的身份（data-fk）按渲染顺序拼起来。**要和下面列表那一支的渲染顺序一模一样**：
   *  它变了，MotionStage 才在改 DOM 之前量一遍行的位置，让行从旧位置滑到新位置（同一屏里的 FLIP） */
  const listSig = [
    ...(listEmpty ? [fkGroup('empty')] : []),
    ...(waitingNotices.length ? [fkGroup('wait'), ...waitingNotices.map((n) => fkNotice(n.id))] : []),
    ...(doneNotices.length ? [fkGroup('done'), ...doneNotices.map((n) => fkNotice(n.id))] : []),
    ...(mutedNotices.length ? [fkGroup('muted'), ...mutedNotices.map((n) => fkNotice(n.id))] : []),
    ...(st.running.length ? [...(liveNotices.length || mutedNotices.length ? [fkGroup('run')] : []), ...st.running.map((r) => fkRun(r.key))] : [])
  ].join('|')

  // ── 外壳宽高过渡（2026-11-26 第三批，用户：「高度或者宽度有改变的时候不要硬切，要有过渡动画」）──────
  // 机制和「先撑后收」见 shellMorph.ts / useShellMorph.ts；换屏、重排、飞行、图标换状态见 MotionStage.tsx。
  // 视图身份按**正在显示的那一条**算：viewId 找不到（那条被处理掉了）时卡片退回队首，那也是换了一屏
  const shownId =
    mode === 'notice' ? (sending?.notice.id ?? (liveNotices.find((x) => x.id === viewId) ?? liveNotices[0])?.id ?? null) : null
  const viewKey = viewKeyOf(mode, shownId)
  /** 上一次报给主进程的尺寸（= 窗口现在多大）：外壳要长得比它大时，先等窗口撑开再起步 */
  const reportedRef = useRef<Size | null>(null)
  // 影响外壳尺寸的输入。过渡进行中只有它变了才重量（见 useShellMorph 开头的说明），漏了也会在收尾时补一段过渡
  const morphSig = [viewKey, showFull ? 1 : 0, liveNotices.length, mutedNotices.length, st.running.length,
    st.focus ? 1 : 0, peek ? 1 : 0, label, notchW, sending ? 1 : 0, rest ? 1 : 0].join('|')
  // **必须排在下面上报尺寸的 effect 前面**：同一次提交里先把根节点撑到包络，上报才会报包络；
  // 反过来的话会先报一次新内容的自然尺寸（窗口先收）、再报包络（又撑开），窗口闪一下
  useShellMorph(rootRef, reportedRef, morphSig, settled.current && !leaving && !dropShown)
  useLayoutEffect(() => {
    if (dropShown || st.mini || mode !== 'collapsed') return
    const el = rootRef.current?.querySelector<HTMLElement>(':scope > .isl-shell')
    const root = rootRef.current
    if (!el || !root) return
    barRest.current = rest
    // 正在过渡：终点就写在行内样式上
    if (el.classList.contains('morphing')) { barRef.current = { w: parseFloat(el.style.width), h: parseFloat(el.style.height) }; return }
    if (root.style.width) return
    // Electron 岛的窗口可能比内容窄（fit-content 被视口夹住）；投递期间窗口更大，收尾要回到它不受夹的宽度，否则交还那一帧会跳
    root.style.width = 'max-content'
    barRef.current = { w: el.offsetWidth, h: el.offsetHeight }
    root.style.removeProperty('width')
  }, [dropShown, st.mini, mode, label, topSig, notchW, rest])
  // 到达动效：新的完成 / 审批到了，团子蹦进摞、摞后亮一圈、下沿扫一道色；审批自己摊开成卡时卡底闪一下（useArrivals.ts）
  useArrivals(rootRef, liveNotices, mode === 'notice' ? shownId : null)
  // 收成一颗点 / 从点长回来：整块朝刘海左边缩成点、再从点长回来（useMiniMorph.ts）。
  // dotStyle 写在三种形态的根节点上，给 island.css「收成点的交接」用
  const { dotDx, shrink: shrinkToDot } = useMiniMorph(rootRef, !!st.mini && !dropShown, notchW)
  const dotStyle = { '--isl-dot-dx': `${dotDx}px` } as React.CSSProperties

  // 把自己的实际尺寸报给主进程，由它摆窗口。窗口大小跟着内容走，
  // 就不用在主进程里维护一份「每种形态多大」的魔法数字表。
  // 外壳在过渡时根节点占的是包络（新旧取大），所以这里报的也是包络，过渡完才报回自然尺寸
  // 原生宿主的窗口固定成最大、不跟着岛挪（2026-11-27，main/island/islandFrame.ts）：岛在窗口里占的这块报给宿主，
  // 鼠标在这块里才接、出了这块就让点击穿过去（Host.swift applyMouse）。Electron 岛的窗口就是岛本身，这一下是空操作。
  // 可选调用：无头验收（motion-check / shoot）桩出来的 window.island 没有它。
  // 取整后和上一次发出的一样就不发（islandTap.createHitReporter）；尺寸上报和下面每次渲染的那一下共用它，谁先量到谁发
  const reportHitRef = useRef<ReturnType<typeof createHitReporter> | null>(null)
  reportHitRef.current ??= createHitReporter((x, y, w, h) => window.island.reportHit?.(x, y, w, h))
  const reportHit = reportHitRef.current
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const report = (): void => {
      const r = el.getBoundingClientRect()
      const w = Math.ceil(r.width), h = Math.ceil(r.height)
      reportedRef.current = { w, h }
      window.island.reportSize(w, h)
      reportHit(r)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => ro.disconnect()
    // st.mini 必须在依赖里：切形态时整棵子树换掉，rootRef 指向的是新节点，
    // 不重新 observe 的话 ResizeObserver 还盯着已经卸载的那个
  }, [mode, st.mini, liveNotices.length, st.running.length, dropShown, rest])
  // 命中区每次渲染后都量一次（不带依赖，发版前审查 R1）：位置变了、尺寸没变时 ResizeObserver 不触发 ——
  // 收成点后刘海宽一变（--isl-dot-dx 跟着变），点挪到新位置，宿主得跟着换接鼠标的那块。
  // 不用记着把每个影响位置的量加进上面的依赖；没变不发（createHitReporter）。排在上报尺寸后面：根节点这时已经是包络
  useLayoutEffect(() => {
    const el = rootRef.current
    if (el) reportHit(el.getBoundingClientRect())
  })

  // ── 指针跟着走的两样（2026-11-26 第二批，方案五「每次交互都有回应」）─────────────────
  // 外壳亮边：--ex/--ey 写在外壳上（亮边只描真实轮廓，见 island.css .isl-edge）；
  // 瓷片聚光：--mx/--my 写在指针下那一块瓷片上（聚光网格，数值与状态面板同一套）。
  // 照主窗口 useEdgeGlow 的写法：**不经过 React、每帧最多写一次** —— mousemove 一秒上百次，逐次 setState 是白费。
  const pointerRaf = useRef(0)
  const pointerAt = useRef<{ x: number; y: number; target: EventTarget | null } | null>(null)
  useEffect(() => () => cancelAnimationFrame(pointerRaf.current), [])
  const trackPointer = (e: React.PointerEvent): void => {
    pointerAt.current = { x: e.clientX, y: e.clientY, target: e.target }
    if (pointerRaf.current) return
    pointerRaf.current = requestAnimationFrame(() => {
      pointerRaf.current = 0
      const p = pointerAt.current
      if (!p) return
      const shellEl = rootRef.current?.querySelector<HTMLElement>('.isl-shell')
      if (shellEl) {
        const r = shellEl.getBoundingClientRect()
        shellEl.style.setProperty('--ex', `${p.x - r.left}px`)
        shellEl.style.setProperty('--ey', `${p.y - r.top}px`)
      }
      const tile = (p.target as HTMLElement | null)?.closest?.('.isl-row') as HTMLElement | null
      if (tile) {
        const r = tile.getBoundingClientRect()
        tile.style.setProperty('--mx', `${p.x - r.left}px`)
        tile.style.setProperty('--my', `${p.y - r.top}px`)
      }
    })
  }
  /** 按压环：一圈亮线从按下点在瓷片的网格上荡开（只动一次，余韵 700ms 播完就撤） */
  const pulseTile = (e: React.PointerEvent): void => {
    const tile = e.button === 0 ? ((e.target as HTMLElement).closest?.('.isl-row') as HTMLElement | null) : null
    if (!tile) return
    const r = tile.getBoundingClientRect()
    tile.style.setProperty('--px', `${e.clientX - r.left}px`)
    tile.style.setProperty('--py', `${e.clientY - r.top}px`)
    tile.removeAttribute('data-pulse')
    void tile.offsetWidth // 重新触发动画
    tile.setAttribute('data-pulse', '')
    window.setTimeout(() => tile.removeAttribute('data-pulse'), 760)
  }
  // 外壳里那两层亮边：一圈环（侧边 → 下圆角 → 下沿）+ 贴顶时上沿两段内凹圆弧，只在悬停时亮
  const edges = (pinnedForm: boolean): JSX.Element => (
    <>
      <i className="isl-edge" aria-hidden="true" />
      {pinnedForm && <i className="isl-edge-arc" aria-hidden="true" />}
    </>
  )

  /** 顶行：三态都在，位置和高度都不变。
   *  贴顶时中间空出刘海那段不放字——刘海要真在那儿，放了也看不见。 */
  // 状态类同时决定配色和 hover 反馈方式（见 island.css 的三段 hover 规则）
  const rowState = waiting ? 'waiting' : st.running.length ? 'working' : 'idle'
  const topRow = (
    <div className={`isl-toprow ${rowState}${rested.current ? ' wake' : ''}`} style={{ height: barH }} onClick={tapIsland}>
      <div className="isl-ear left">
        {/* 状态点换成像素团子（2026-09-28）：颜色类沿用 isl-dot 的绿/琥珀语义，脸表达状态。
            灵动岛本来就在主窗口失焦时显示，所以只按岛自己的可见性暂停（pauseWhenBlurred=false） */}
        <Dango state={mainState} size={24} pauseWhenBlurred={false} className={`isl-dango ${dotCls}`} />
        <span className="isl-earlabel">
          {mixed ? (
            // 混合态不写整句，缩成两个带数字的动态小图标：黄色转圈 = 在跑，绿色对勾 = 完成。
            // 文字退到 aria-label / title（读屏与鼠标悬停仍能读到完整一句）。
            <>
              <span className="isl-stat run" title={tr('island.runningN', { n: runN })} aria-label={tr('island.runningN', { n: runN })} role="img">
                <svg className="isl-stat-ic spin" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <circle cx="8" cy="8" r="5.5" opacity=".25" />
                  <path d="M8 2.5a5.5 5.5 0 015.5 5.5" />
                </svg>
                {/* 数字变了：变了的那几位滚一下（第二批） */}
                <RollingNumber text={String(runN)} />
              </span>
              <span className="isl-stat done" title={tr('island.doneN', { n: doneN })} aria-label={tr('island.doneN', { n: doneN })} role="img">
                {/* key 随数量变：完成数涨了对勾再弹一下，提醒有新的完成；数量不变就静止。
                    key 只挂在对勾上 —— 挂在整个外层上数字会跟着重新挂载，就滚不起来了 */}
                <svg key={doneN} className="isl-stat-ic pop" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.5 8.5l3 3 6-6.5" />
                </svg>
                <RollingNumber text={String(doneN)} />
              </span>
            </>
          ) : (
            // 那句话换说法时旧的淡出、新的进来，不是一帧换掉（第二批）
            <SwapText text={label} />
          )}
        </span>
      </div>
      {pinned ? <div className="isl-gap" style={{ width: notchW }} /> : <span className="isl-spacer" />}
      <div className="isl-ear right">
        {liveNotices.length > 0 && (
          <span className="isl-stack" aria-hidden="true">
            {/* 到达时摞后亮一圈（useArrivals）。data-nid 让新来的那只能被认出来、从折叠条下沿蹦进摞 */}
            <span className="isl-stack-glow" />
            {liveNotices.slice(0, 3).map((n) => (
              <span key={n.id} className="isl-stack-mini" data-nid={n.id}>
                <StatusDangoView state={n.kind === 'approval' ? 'approval' : 'done'} size={24} badge={false} label="" />
              </span>
            ))}
          </span>
        )}
        {mutedNotices.length > 0 && (
          <span className="isl-moon" title={tr('island.muted.title', { n: mutedNotices.length })} aria-label={tr('island.muted.title', { n: mutedNotices.length })} role="img">
            {MOON}<RollingNumber text={String(mutedNotices.length)} />
          </span>
        )}
        {unread > 0 && <span className={`isl-unread${waiting ? ' wait' : ''}`}><RollingNumber text={String(unread)} /></span>}
        {count && <span className="isl-earcount">{count}</span>}
        {/* 展开着才有：右耳最后那颗「收成一颗点」（2026-11-26 第二批）。原来收成点藏在右键里，
            触控板两指一点岛就没了；现在右键只会打开，收成点挪到这里，图标就是收起后的那颗点。
            stopPropagation：不然这一下会冒泡到折叠条上，被当成「点岛 = 打开」 */}
        {mode !== 'collapsed' && (
          <button
            className="isl-todot"
            title={tr('island.miniBtn')}
            aria-label={tr('island.miniBtn')}
            onClick={(e) => { e.stopPropagation(); shrinkToDot() }}
          >
            <i />
          </button>
        )}
      </div>
    </div>
  )

  // ── 拖文件进岛：整棵换掉（用户手里正拿着文件，别的形态都让位）──
  if (dropShown) {
    const full = { w: pinned ? Math.max(382, notchW + 216) : 300, h: barH }
    // 空闲的小条写不下投递时耳朵上的字：投递期间用平时的宽度，收尾再收回小条
    const bar = !barRef.current || (barRest.current && drop.stage !== 'off') ? full : barRef.current
    const { start, fresh } = dropFrom.current
    return (
      <DropIsland view={drop} targets={dropTargets} voice={dropVoice} rootRef={rootRef} bar={bar} start={start.w ? start : barRef.current ?? bar} barH={barH} notchW={notchW} fresh={fresh} leaving={leaving} dragAt={dragAt}
        rootProps={{ style: dotStyle, onMouseEnter: () => setHovering(false), onPointerMove: trackPointer }}
        onClosed={() => { setDropShown(false); setResumed(true); setHoldRest(barRest.current); setDropVoice(VOICE_IDLE) }} />
    )
  }

  // ── 收成一颗点（展开后右耳那颗点按钮；2026-11-26 前是右键）──────────────────
  // 常驻的一条黑块会压住顶部内容。收起后只留摄像头左边一颗呼吸的圆点，
  // **它仍然在跑**：颜色跟着状态走（等审批=琥珀、在跑=绿、闲=灰），
  // 有事的时候呼吸得更明显，点一下就展开回去。
  if (st.mini) {
    const miniCls = waiting ? 'waiting' : st.running.length ? 'working' : 'idle'
    const n = st.running.length + liveNotices.length
    // 收成点时整棵子树换掉，上面那个 isl-root 的 mouseleave 不会再来 ——
    // 这里挂一个「一律不算悬停」，免得 hovering 卡在 true 上把自动收起的计时冻住
    return (
      <div className="isl-root mini" ref={rootRef} style={dotStyle} onMouseEnter={() => setHovering(false)} onMouseLeave={() => setHovering(false)}>
        <button
          className={`isl-mini ${miniCls}`}
          data-tip={tr('island.open')}
          title={n ? tr('island.miniTitle', { n }) : tr('island.open')}
          onClick={() => window.island.action({ type: 'unmini', key: '' })}
        >
          <span className="isl-mini-core" />
          {n > 0 && <span className="isl-mini-n">{n > 9 ? '9+' : n}</span>}
        </button>
      </div>
    )
  }

  // ── 空闲的小条（2026-12-21）：一只安静的团子。没有东西可展开，点哪都是回到 TAVO；
  // 只剩「不打扰」的那几条时照旧点开列表。外壳和平时那条是同一个元素，变宽变窄由 useShellMorph 过渡
  if (rest) {
    const muted = mutedNotices.length
    const go = (): void => { if (muted) setMode('list'); else window.island.action({ type: 'focus', key: '' }) }
    const tip = muted ? tr('island.muted.title', { n: muted }) : tr('island.rest.tip')
    return (
      <div className="isl-root" ref={rootRef} style={dotStyle} onMouseEnter={() => setHovering(false)} onMouseLeave={() => setHovering(false)} onPointerMove={trackPointer}
        onContextMenu={(e) => { e.preventDefault(); go() }}>
        <div className={`isl-shell compact ${pinned ? 'pinned' : 'floating'} ${leaving ? 'leaving' : resumed ? '' : 'entering'}`} onClick={(e) => { if (e.target === e.currentTarget) go() }}>
          {edges(pinned)}
          <button className="isl-compact rest" style={{ height: barH }} title={tip} aria-label={tip} onClick={go}>
            <Dango state="idle" size={24} pauseWhenBlurred={false} className="isl-dango idle" />
            {pinned && <span className="isl-gap" style={{ width: notchW }} />}
            {muted > 0 && <span className="isl-compact-n"><span className="isl-moon">{MOON}<RollingNumber text={String(muted)} /></span></span>}
          </button>
        </div>
      </div>
    )
  }

  // ── 专注模式的小体型（2026-11-24）：只留一只团子 + 待处理数 + 不打扰数，不自动弹；点它才恢复体型、展开列表。
  // 关掉专注（st.focus 变假）立刻回到正常折叠条。窗口大小仍由 reportSize 跟内容走。
  if (st.focus && mode === 'collapsed' && !peek) {
    return (
      <div
        className="isl-root"
        ref={rootRef}
        style={dotStyle}
        // 同 mini：整棵子树被换掉时不会再收到 mouseleave，hovering 不能卡在 true 上
        onMouseEnter={() => setHovering(false)}
        onMouseLeave={() => setHovering(false)}
        onPointerMove={trackPointer}
        // 右键和左键一样是打开（2026-11-26：原来右键直接缩成一颗点，触控板两指一点岛就没了）
        onContextMenu={(e) => { e.preventDefault(); setPeek(true); setMode('list') }}
      >
        <div
          className={`isl-shell compact ${pinned ? 'pinned' : 'floating'} ${leaving ? 'leaving' : 'entering'}`}
          // 上沿两块内凹圆角在外壳的内边距里，不在按钮上：点到它们也是打开
          onClick={(e) => { if (e.target === e.currentTarget) { setPeek(true); setMode('list') } }}
        >
          {edges(pinned)}
          <button
            className={`isl-compact ${rowState}`}
            style={{ height: barH }}
            title={tr('island.focus.tip', { n: liveNotices.length })}
            aria-label={tr('island.focus.tip', { n: liveNotices.length })}
            onClick={() => { setPeek(true); setMode('list') }}
          >
            <Dango state={waiting ? 'wait' : st.running.length ? 'run' : 'done'} size={24} pauseWhenBlurred={false} className={`isl-dango ${dotCls}`} />
            {pinned && <span className="isl-gap" style={{ width: notchW }} />}
            {(unread > 0 || mutedNotices.length > 0) && (
              <span className="isl-compact-n">
                {unread > 0 && <span className={`isl-unread${waiting ? ' wait' : ''}`}><RollingNumber text={String(unread)} /></span>}
                {mutedNotices.length > 0 && <span className="isl-moon">{MOON}<RollingNumber text={String(mutedNotices.length)} /></span>}
              </span>
            )}
          </button>
        </div>
      </div>
    )
  }

  const shell = (children?: JSX.Element | null): JSX.Element => (
    <div
      className="isl-root"
      ref={rootRef}
      style={dotStyle}
      // 把「组件以为鼠标在不在上面」摆到 DOM 上。**这是给验收用的观察口**：
      // 暂停自动收起靠的是这个布尔量，而 CSS `:hover` 是另一套真相，两者劈叉时
      // 外面只能看到「卡片自己收了」，查不下去（2026-11-17 为此空转了好几轮）。
      data-hovering={hovering ? '' : undefined}
      // 鼠标在岛上 = 正在读，自动收起的计时停住（见 RESUME_FLOOR_MS / HOLD_CAP_MS）。
      // 挂在最外层而不是通知卡上：卡片下边缘到外壳之间还有 padding，
      // 挂在卡上的话鼠标走到按钮之间的缝里就算「离开」，计时会一跳一跳地走。
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => { setHovering(false); setShowFull(false) }}
      onPointerMove={trackPointer}
      onContextMenu={(e) => {
        e.preventDefault()
        if (mode === 'collapsed') tapIsland()
      }}
    >
      <div
        className={`isl-shell ${pinned ? 'pinned' : 'floating'} ${leaving ? 'leaving' : resumed ? '' : 'entering'}`}
        // 上沿两块内凹圆角在外壳的左右内边距里，不在折叠条上：点到它们也算点岛（打开），
        // 不能让这两小块黑点下去没反应。只认点在外壳自己身上的，折叠条和内容区的点击各有各的处理
        onClick={(e) => { if (mode === 'collapsed' && e.target === e.currentTarget) tapIsland() }}
      >
        {edges(pinned)}
        {/* 到达时沿下沿扫过的一道光（useArrivals），平时透明 */}
        <i className="isl-sweep" aria-hidden="true" />
        {/* 换屏 / 重排时旧内容的副本放这里淡出（MotionStage）。React 不往里渲染子节点，所以不会去碰那些副本 */}
        {/* 用 div 不用 i：副本里的字会继承 i 的默认斜体 */}
        <div className="isl-ghosts" aria-hidden="true" />
        {topRow}
        <MotionStage viewKey={viewKey} listSig={listSig} mainState={mainState} topSig={topSig} rootRef={rootRef} enabled={!leaving}>{children}</MotionStage>
        {/* 飞行的团子放这里（MotionStage）：原点在外壳上沿中点，压在内容和旧一屏的副本上面。同样 React 不往里渲染 */}
        <div className="isl-flights" aria-hidden="true" />
      </div>
    </div>
  )

  if (mode === 'notice' && (liveNotices.length > 0 || sending)) {
    // 按 id 定位；找不到（你正看的那条已经被处理掉了）就回到队首。
    // 「已发送」反馈期间画的是点下去那一刻的快照（这条可能已经被 CLI 消掉了）
    const curIdx = Math.max(
      0,
      liveNotices.findIndex((x) => x.id === (sending?.notice.id ?? viewId))
    )
    const n: IslandNotice = sending?.notice ?? liveNotices[curIdx]
    const ptyId = taskIdOfNotice(n.id)
    const isApproval = n.kind === 'approval'
    const sendingThis = sending?.notice.id === n.id
    // 能在这儿直接点的条件：认出了选项、不是危险命令、上一次写回也没失效、这条还没点过。
    // 四者缺一就不给按钮——绝不给一个可能按错、或者会被按第二次的按钮。
    // 正在给「已发送」反馈的这一张例外：按钮留着、但全是 disabled，用来演示「点的就是这个、已经发了」
    const sent = sentId === n.id
    const canAct = isApproval && !!n.options?.length && !!n.rev && !n.dangerous && !n.stale && (!sent || sendingThis)
    /** 这一条处理掉之后：还有别的在排队就留在展开态、把视线推到下一条；
     *  停在刚处理完那条上会让人以为没生效。批准和不打扰收尾一致 —— 两处行为不同才是真的费解 */
    const advance = (): void => {
      if (liveNotices.length <= 1) setMode('collapsed')
      else setViewId(liveNotices[(curIdx + 1) % liveNotices.length].id)
    }
    const approve = (choice: number, e: React.MouseEvent<HTMLButtonElement>): void => {
      if (sending) return
      window.island.action({ type: 'approve', key: ptyId, choice, rev: n.rev })
      // 立刻锁住这条，别等下一帧推送——那要 250ms 起步，中间足够点第二下
      setSentId(n.id)
      // 点过的那个按钮从按下点铺开、换成「已发送」，其余按钮立刻锁住：不留「是不是没点上」的空窗。
      // 键盘回车触发时没有指针坐标（detail = 0），就从按钮中间铺
      const r = e.currentTarget.getBoundingClientRect()
      const fromPointer = e.detail > 0
      setSending({ notice: n, choice, x: fromPointer ? e.clientX - r.left : r.width / 2, y: fromPointer ? e.clientY - r.top : r.height / 2 })
      sentTimer.current = window.setTimeout(() => {
        setSending(null)
        // 停完再翻：还有别的在排队就推到下一条，没有了就收起（和「不打扰」的收尾一致）
        const rest = liveRef.current.filter((x) => x.id !== n.id)
        if (rest.length) setViewId(rest[0].id)
        else setMode('collapsed')
      }, SENT_HOLD_MS)
    }
    /** 审批卡上的一个选项按钮。点过的那个铺一层填充、字交叉淡化成「✓ 已发送」 */
    const optionButton = (o: { index: number; label: string }, primary: boolean): JSX.Element => {
      const isSent = sendingThis && sending?.choice === o.index
      return (
        <button
          key={o.index}
          className={`isl-btn opt${primary ? ' primary' : ''}${isSent ? ' sent' : ''}`}
          title={o.label}
          disabled={sendingThis}
          style={isSent ? ({ '--bx': `${sending?.x ?? 0}px`, '--by': `${sending?.y ?? 0}px` } as React.CSSProperties) : undefined}
          onClick={(e) => approve(o.index, e)}
        >
          {isSent && <i className="isl-fill" aria-hidden="true" />}
          <span className="isl-btn-l">
            {isSent && CHECK}
            <SwapText text={isSent ? tr('island.sentBtn') : o.label} />
          </span>
        </button>
      )
    }
    const dismissHere = (): void => {
      window.island.action({ type: 'dismiss', key: n.id })
      advance()
    }
    return shell(
      // 卡片分两个区（2026-11-26 第二批，用户：按钮不要堆在一起，CTA 单独一个区）：
      // 上面 .isl-cmain 是内容 —— 这件事是什么、结论、命令、汇报文件，**这里不出现长得像按钮的东西**；
      // 下面 .isl-cta 是动作区，主按钮独占右侧，其余动作退到左边。
      // key = 视图身份：换了一条就是换了一屏，内容区重新挂载、重新进场（旧的那一屏由 MotionStage 留副本淡出）
      // data-nid：收起时卡头的团子飞回摞里，MotionStage 靠它认出是哪一条
      <div key={viewKey} className={`isl-body detail${isApproval ? ' approval' : ''}`} data-nid={n.id}>
        {/* 审批自己摊开成卡时卡底闪一下（useArrivals，只闪一次） */}
        <i className="isl-flash" aria-hidden="true" />
        <div className="isl-cmain">
        <div className="isl-chd">
          {/* 返回列表（方案 B1）。点折叠条也是回列表，这里给个看得见的入口 */}
          <button className="isl-back" title={tr('island.back')} aria-label={tr('island.back')} onClick={() => setMode('list')}>
            {CHEV_LEFT}
          </button>
          <StatusDangoView state={isApproval ? 'approval' : isBackgroundNotice(n) ? 'running' : 'done'} size={28} label={tr(isApproval ? 'status.icon.approval' : isBackgroundNotice(n) ? 'status.icon.running' : 'status.icon.done')} />
          <div className="isl-ctx">
            {isApproval ? (
              <div className="isl-hero">{n.question || noticeStatusText(n, tr)}</div>
            ) : n.answer ? (
              <div
                className="isl-sumline isl-hero sum"
                // 鼠标在这一行上**真的动了**才展开。**关闭条件挂在整个岛上**（根节点的 onMouseLeave），
                // 不挂这一行 —— 否则鼠标往下移进正文的途中就先「离开」了，展开当场消失。
                // 用 move 不用 enter（2026-11-26 第二批）：标题挪到了卡片最上面，从列表点「详情」换成卡片时，
                // 指针常常正好停在这一行上，enter 会被布局变化直接触发 —— 人还没动，卡片就自己展开了
                onMouseMove={() => { if (!showFull) setShowFull(true) }}
              >
                {showFull ? (
                  <div className="isl-full isl-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(n.answer, '') }} />
                ) : (
                  <div className="isl-sum isl-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(answerFirstLine(n.answer) || n.answer, '') }} />
                )}
              </div>
            ) : n.ask ? (
              // 没拿到回答但知道问了什么：拿问的话当标题，至少知道是哪件事
              <div className="isl-hero sum">{n.ask}</div>
            ) : (
              // 一个字都没读到时说明白为什么，别留一片空白让人以为是坏了
              <div className="isl-nodetail">{tr('island.noAnswer')}</div>
            )}
            {/* 说明行：项目 · 名称 · 跑在哪个 harness · 耗时。模型 / 力度 / 整段会话时长这类元信息收起（方案页三：
                耗时以外的元信息收起）。后台运行中：这一轮的耗时拿不到，换成在跑的任务名 */}
            {/* 点完到 CLI 真正接手之间有几百毫秒空窗：说明行换成「已发送，等它接着跑…」（淡入），配合按钮上的「✓ 已发送」 */}
            {sendingThis ? (
              <div className="isl-sub isl-sub-sent">{tr('island.sent')}</div>
            ) : (
            <div className="isl-sub">
              <b>{n.projectName || n.project}</b>
              {n.term && <><i>·</i><span className="isl-subterm">{n.term}</span></>}
              <i>·</i>
              <Brand id={n.harness} />
              {n.background === undefined ? (
                <span>{isApproval ? tr('island.waitedFor', { dur: fmtDur(n.roundMs ?? now - n.at, tr) }) : fmtDur(n.roundMs, tr)}</span>
              ) : (
                <span className="isl-bgtask" title={n.background}>{n.background || tr('island.bgTaskFallback')}</span>
              )}
            </div>
            )}
          </div>
          {liveNotices.length > 1 && (
            // 计数可点 = 翻到下一条。多条挤在一起时，没有翻页入口的话
            // 后面几条只能等前面的处理完才看得见。
            <button
              className="isl-queue"
              title={tr('island.nextNotice')}
              onClick={() => setViewId(liveNotices[(curIdx + 1) % liveNotices.length].id)}
            >
              <RollingNumber text={String(curIdx + 1)} />/<RollingNumber text={String(liveNotices.length)} /> ›
            </button>
          )}
        </div>

        {isApproval ? (
          <>
            {/* 待执行内容不截断——审批的正是这段字，看不全就没法判断 */}
            {n.body && <div className="isl-cmd">{n.body}</div>}
            {n.dangerous && (
              <div className="isl-warn">{tr('island.warn.destructive')}</div>
            )}
            {n.stale && !n.dangerous && (
              <div className="isl-warn">{tr('island.warn.stale')}</div>
            )}
          </>
        ) : (
          !!n.files?.length && (
            // 汇报文件：带图标的**文字链接**，不做成胶囊 —— 和下面动作区的按钮分得开（2026-11-26 第二批）。
            // 原来要先点文件图标展开、再点一条；现在直接列出来，点一条打开并记为已读
            <div className="isl-files" title={tr('island.filesTitle')}>
              <span className="isl-flabel">{tr('island.filesLabel')}</span>
              {n.files.map((fl) => (
                <button key={fl.nodeId} className="isl-file" title={fl.title} onClick={() => {
                  window.island.action({ type: 'openFile', key: ptyId, node: fl.nodeId })
                  setMode('collapsed')
                }}>
                  <FileIcon size={12} />
                  <span>{fl.title}</span>
                  <i className="isl-filedot" />
                </button>
              ))}
              {!!n.filesMore && <span className="isl-filemore">{tr('island.filesMore', { n: n.filesMore })}</span>}
            </div>
          )
        )}
        </div>

        {/* 动作区：卡片底部单独一条，上沿一根发丝线、底色沉一档。主按钮只在这里出现，而且独占右侧 */}
        <div className="isl-cta">
          {canAct ? (
            <>
              {/* 第一个选项是主按钮（右），其余按原顺序排在左边。仍然**按序号写回**，不按文案猜哪个是「拒绝」 */}
              <span className="isl-cta-rest">
                {n.options!.slice(1).map((o) => optionButton(o, false))}
              </span>
              {optionButton(n.options![0], true)}
            </>
          ) : isApproval ? (
            // 去处理：卡底先闪一下、卡头团子轻弹，停一拍再跳（goFrom）
            <button className="isl-btn primary" onClick={(e) => goFrom(e.currentTarget.closest('.isl-body.detail'), ptyId)}>
              {n.paneKind === 'agent' ? tr('island.goChatApproval') : tr('island.goTerminalApproval')}
            </button>
          ) : (
            <>
              {/* 「不打扰」= 别再为这条冒出来。**不是「处理完了」** —— 终端的待处理标记留着，
                  等你真去那个终端才消（原来这里叫「知道了」，和列表里的月亮是同一个动作，第二批统一叫法） */}
              <button className="isl-btn ghost" title={tr('island.muteTitle')} onClick={dismissHere}>
                {MOON}
                <span>{tr('island.muteAction')}</span>
              </button>
              <button className="isl-btn primary" onClick={(e) => goFrom(e.currentTarget.closest('.isl-body.detail'), ptyId)}>
                {n.paneKind === 'agent' ? tr('island.goChat') : tr('island.goTerminal')}
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  if (mode === 'list') {
    // 等你的、已完成的排在上面：它们是「要你处理」的，在跑的只是余光信息。
    // **等你的单独成组、放最上面**（2026-11-26 第二批，方案 B1）：原来审批行混在「完成了 N 个」底下。
    // 分组（waitingNotices / doneNotices）在上面和 listSig 一起算；**改这里的排法要同步改 listSig**。
    // 每个直接子元素都带 data-fk（行 / 分组标题的身份）：重排时 MotionStage 按它对上前后两次的同一行
    /** 一条待处理。整行 = 「跳回去处理」；**审批行**是在岛上摊开那张审批卡（方案 B1，原来也是跳回终端），
     *  选项就在卡上，不用离开当前的软件。
     *  行尾静止时只有一个值（耗时 / 等审批）+ 一个淡箭头；悬停才换成「详情」和「不打扰」
     *  （2026-11-26 第二批，方案三「一眼看到重点」、I1 = 只留耗时：CLI 标和文件数收进详情卡）。
     *  淡箭头是不靠悬停也进得去的「详情」入口 —— 岛上的悬停不可靠（窗口被重摆就丢 :hover）。 */
    const noticeRow = (n: IslandNotice): JSX.Element => {
      const ptyId = taskIdOfNotice(n.id)
      const appr = n.kind === 'approval'
      const bg = isBackgroundNotice(n)
      const openDetail = (): void => { setViewId(n.id); setMode('notice') }
      const sw = swipeDx?.id === n.id ? swipeDx : null
      return (
        <div
          key={n.id}
          className={`isl-row done${appr ? ' waiting' : ''}${sw ? ' swiping' : ''}${sw?.armed ? ' armed' : ''}`}
          data-nid={n.id}
          data-fk={fkNotice(n.id)}
          style={sw ? ({ '--swx': `${sw.dx}px` } as React.CSSProperties) : undefined}
          {...(appr ? {} : swipeProps(n))}
        >
          <i className="isl-fx" aria-hidden="true" />
          {/* 去处理时行底闪的那一下（goFrom → motionDom.flashThenGo），平时透明 */}
          <i className="isl-flash" aria-hidden="true" />
          {/* 向左滑露出来的提示：过线（松手就生效）时月亮弹一下，字交叉淡化成「松手 · 不打扰」 */}
          {!appr && <span className="isl-rowreveal" aria-hidden="true">{MOON}<SwapText text={sw?.armed ? tr('island.release') : tr('island.muteAction')} /></span>}
          <button className="isl-rowmain" onClick={appr ? openDetail : (e) => goFrom(e.currentTarget.closest('.isl-row'), ptyId)}>
            <StatusDangoView state={appr ? 'approval' : bg ? 'running' : 'done'} size={28} label={tr(appr ? 'status.icon.approval' : bg ? 'status.icon.running' : 'status.icon.done')} />
            <Heading item={n} />
          </button>
          <span className="isl-rt">
            {/* 悬停才出现。「详情」和整行分开两个入口：整行是「跳回去处理」，这里是「先看一眼」。
                「不打扰」只让岛别再为这条冒出来，**待处理标记留着**；审批类不给 —— agent 正卡着等人 */}
            <span className="isl-acts">
              <button className="isl-rowopen" title={tr('island.openDetailTitle')} aria-label={tr('island.openDetailTitle')} onClick={openDetail}>
                {tr('island.openDetail')}
              </button>
              {!appr && (
                <button className="isl-rowmute" title={tr('island.muteTitle')} aria-label={tr('island.muteTitle')} onClick={() => mute(n)}>
                  {MOON}
                </button>
              )}
            </span>
            <span className="isl-rmeta">
              <span className={`isl-rowtime${appr ? ' wait' : ''}`}>{appr ? tr('island.awaitingShort') : bg ? noticeStatusText(n, tr) : fmtDur(n.roundMs, tr)}</span>
              <button className="isl-chev" title={tr('island.openDetailTitle')} aria-label={tr('island.openDetailTitle')} onClick={openDetail}>›</button>
            </span>
          </span>
        </div>
      )
    }
    return shell(
      <div key="list" className="isl-body" onPointerDown={pulseTile}>
        {listEmpty && (
          <div className="isl-empty" data-fk={fkGroup('empty')}>{tr('island.emptyRunning')}</div>
        )}

        {waitingNotices.length > 0 && (
          <>
            {/* 分组标题里的数会滚：一行换了分组，两边的数一个滚上去、一个滚下来 */}
            <div className="isl-grouphd wait" data-fk={fkGroup('wait')}><SwapText text={tr('island.waitingN', { n: waitingNotices.length })} /></div>
            {waitingNotices.map(noticeRow)}
          </>
        )}

        {doneNotices.length > 0 && (
          <>
            <div className="isl-grouphd" data-fk={fkGroup('done')}><SwapText text={noticeGroupTitle(doneNotices, tr)} /></div>
            {doneNotices.map(noticeRow)}
          </>
        )}

        {mutedNotices.length > 0 && (
          <>
            <div className="isl-grouphd muted" data-fk={fkGroup('muted')}>{MOON}<SwapText text={tr('island.muted.title', { n: mutedNotices.length })} /></div>
            {mutedNotices.map((n) => (
              <div key={n.id} className="isl-row done muted" data-nid={n.id} data-fk={fkNotice(n.id)}>
                <i className="isl-fx" aria-hidden="true" />
                <i className="isl-flash" aria-hidden="true" />
                <button className="isl-rowmain" onClick={(e) => goFrom(e.currentTarget.closest('.isl-row'), taskIdOfNotice(n.id))}>
                  <StatusDangoView state={isBackgroundNotice(n) ? 'running' : 'done'} size={28} label={tr(isBackgroundNotice(n) ? 'status.icon.running' : 'status.icon.done')} />
                  <Heading item={n} />
                </button>
                <span className="isl-rt">
                  <span className="isl-rmeta">
                    <span className="isl-rowtime">{isBackgroundNotice(n) ? noticeStatusText(n, tr) : fmtDur(n.roundMs, tr)}</span>
                  </span>
                </span>
              </div>
            ))}
          </>
        )}

        {st.running.length > 0 && (
          <>
            {(liveNotices.length > 0 || mutedNotices.length > 0) && <div className="isl-grouphd" data-fk={fkGroup('run')}><SwapText text={tr('island.stillRunningN', { n: st.running.length })} /></div>}
            {st.running.map((r) => (
              <button key={r.key} className="isl-row" data-fk={fkRun(r.key)} onClick={(e) => goFrom(e.currentTarget, r.key)}>
                <i className="isl-fx" aria-hidden="true" />
                <i className="isl-flash" aria-hidden="true" />
                <StatusDangoView state="running" size={28} label={tr('status.icon.running')} />
                <Heading item={r} />
                <span className="isl-rt">
                  <span className="isl-rmeta">
                    <span className="isl-rowtime">{fmtDur(now - r.startedAt, tr)}</span>
                  </span>
                </span>
              </button>
            ))}
          </>
        )}
      </div>
    )
  }

  return shell(null)
}

function Heading({ item }: { item: Pick<IslandNotice, 'project' | 'projectName' | 'space' | 'term' | 'goal' | 'ask' | 'harness'> }): JSX.Element {
  const project = item.projectName ?? item.project
  const line = goalLine(item)
  return (
    <span className="isl-hd">
      <span className="isl-hd1">
        <span className="isl-proj" title={project}>{project}</span>
        {item.term && <span className="isl-term" title={item.term}>{item.term}</span>}
        {item.space && <span className="isl-space" title={item.space}>{item.space}</span>}
      </span>
      {line && <span className="isl-goal" title={line}>{line}</span>}
    </span>
  )
}

/** 跑在哪个 harness 上：官方 logo（和主窗口 CLI 选择器同一份资源 CliBrandIcon），放在状态 / 计时的左边。
 *  没有 harness 信息就不画。只有图标不带字，名字在悬停提示里。 */
function Brand({ id }: { id?: string }): JSX.Element | null {
  if (!id) return null
  const name = agentDisplayName(id)
  return <span className="isl-brand" title={name} aria-label={name} role="img"><CliBrandIcon cliId={id} size={14} /></span>
}
