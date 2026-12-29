import { visibleTasks, taskDisplayEnd } from './taskVisibility'
// 甘特图：横轴时间，纵轴按项目分组、组内按终端分行（Task 18 改造，见下方
// 「按终端分行」大注释）。同一个终端在同一时刻本不该有两条任务重叠（采集器
// 保证），万一历史数据有坏数据导致重叠，仍然在那一行内上下堆叠而不是拿半透明
// 盖住——叠住的标题读不出来，非 hover 不可，而这张图的价值就在于扫一眼知道
// 当时在干什么。
//
// 按终端分行（Task 18 改造）：原来"一行一个项目、同项目任务混在一行里堆叠"上线
// 一段时间后用户改主意——多个终端的任务堆在同一行，扫一眼分不清哪条是哪个终端
// 干的，要的是当初设计三选项里的另一个：一个终端一行。改造的核心决策记在这里，
// 分散在各处的注释只补充各自局部的"为什么"：
//
// 1. 分组键必须是 (runId, ptyId) 复合键，不能只用 ptyId——主进程 pty.ts 的
//    ptyId 是每次启动都从 1 重新自增的小整数，两次运行之间必然会撞号；runId
//    是主进程随机生成、每次启动必换的，两者一起才能唯一标识"跨越一次运行始终
//    的那一个终端"。旧数据没有 runId 字段——跟 shared/types.ts GanttTask.runId
//    注释里同一个道理："旧数据没有这个字段→必然来自更早的运行→天然判定不
//    一致"，这里分到独立的 'legacy' 桶，不强行兼容（那类数据会在 7 天保留期
//    内自然老化掉）。见 terminalKey()。
// 2. 终端叫什么名字：先认画布节点名（跟节点标题栏一致，见 sessionName.ts），再从 tabs 里查——复用 BoardStage.tsx
//    "一个终端一行"卡片已经在用的同一个信源（tab.title，shell OSC 写的、agent
//    干活时会同步写入当前任务，比让用户另外取名更新鲜）。但直接照搬 BoardStage
//    的 `t.title || 终端 N` 在这里不够用：新开终端的默认标题就是项目名（见
//    tabsSlice.ts openTerminal），同一项目下好几个终端如果都还没被 OSC 或用户
//    改过名，每一行都写一遍项目名——分组头已经写了项目名，子行再写一遍等于
//    没有区分度。所以这里在"标题存在"之外多加一条："标题得是用户手动改的，
//    或者内容跟项目名不一样"才采信，否则退回序号。见 terminalLabel()。
// 3. 已关闭的终端 / 重启前的会话：那段历史真实发生过，仍然占一行。现场查不到
//    （重启后 leaf 全部重建，旧 leafId 失效）时先用记录里的 nodeId 找节点、再用
//    记录时拍下的 label，都没有才落到序号兜底，不是把它从图上抹掉。
// 4. 行数会随终端数翻倍，两条对策：①子行只在"当前时间窗口内有活动"时才出现
//    （复用 byProject 本来就有的视窗过滤，从"项目级"下沉到"终端级"，逻辑
//    对称）；②项目只要终端数 >1 就给一个可折叠的分组头，折叠态把该项目全部
//    终端的任务合并画回一行（数学上等于改造前的样子），展开/折叠都不额外占
//    行高预算，纯粹是"要不要看到按终端拆开的细节"。终端数=1 的项目完全不
//    显示分组头/折叠按钮——没有第二个终端可比较，加一层"分组"只会多一行
//    空对比的标题。
// 5. 编号("终端 N")的 N 来自 groupsByProject——用**全量**任务(不看当前时间
//    窗口)按"这个终端最早一条任务的时间"稳定排出来，不会因为拖动/缩放时间轴、
//    临时看不见某个终端而重新洗牌编号。
//
// 导航带（GanttNavigator.tsx）故意不跟着改：它是横跨 7 天保留期的全局密度概览，
// 计算只依赖 tasks+now，从没按项目/终端分过组，这次改造没有理由让它知道"终端"
// 这个概念——细节见该文件的密度桶注释。
//
// 时间跨度（Task 6 新增）：主区默认看最近 24 小时，可切 3 天；底部导航带画完整
// 7 天全景（对齐主进程 gantt.ts 的保留期），拖取景框选看哪一段。「丝滑」那几条
// 硬要求（transform 不改 left/width、拖拽中不 setState、取景框跟手无延迟等）
// 的实现细节写在 GanttNavigator.tsx 顶部，这里只用它暴露的几个回调。
//
// 双向绑定（Task 7 新增）：主区空白处（不是条上）也能直接拖着平移，取景框会
// 实时同步跟着动——两个入口共用同一个 viewStart，beginDrag/previewDrag/endDrag/
// commitView 这几个函数两边都在用，没有另起一套。取景框侧的同步走命令式 ref
// （GanttNavigator 暴露的 previewFrame/resetFrame），理由和取景框自己拖自己时
// 直接改 DOM 是同一个——拖拽中不能 setState。
//
// 连续缩放（Task 17 新增）：⌃+滚轮 / 触控板双指捏合，span 从两档预设变成
// [MIN_SPAN, MAX_SPAN] 区间内连续可调，以光标为锚（缩放前后光标下的时间点屏幕
// 位置不变）。手感上是"拖拽"和"缩放"两件事共享同一套硬要求——transform 不碰
// left/width、连续手势中不 setState、松手/静默后再提交一次——但缩放没有
// mousedown/mouseup 这种明确的"手势边界"，wheel 事件是连续打进来的一串，只能靠
// "静默一段时间"倒推"松手了"（ZOOM_COMMIT_IDLE_MS）。两套状态机分开写
// （dragging vs zooming，dragBaseRef vs zoomSessionRef），原因和 GanttNavigator
// 里"取景框拖自己 vs 主区拖拽同步过来"故意不共用一套的理由一样：手势的触发/收尾
// 信号本质不同，硬揉成一套反而让"这次该不该清某个 ref"变得含糊。
//
// 缩放不该打断"跟随实时"（复审修复）：commitZoom 提交时不能无条件把 viewStart
// 写成具体数字——那等于缩放一下就把"贴住 now"的直播视图静默冻结成死值，没有
// 任何提示，用户毫无察觉地不再看到新任务。changeSpan（点预设按钮）从 Task 6
// 起就用 `if (prev===null) return prev` 保留了这条，缩放这条路径当初漏掉了。
// 修法见 commitZoom 内部注释，结论：手势开始时若贴着 now（wasLive），且
// ①结果的右边缘精确贴着 now（缩小方向靠 clampViewStart 天然成立）或
// ②光标指向的时间点本身离 now 足够近（放大方向没有 clamp 帮忙，只能看光标
// 本身指向的点够不够"新"，不能看结果的时间差——那个差值是跨度的函数,大跨度
// 下几像素的锚点误差换算出来能有几十分钟），才保持 null；手动定位过的历史
// 视图（viewStart 已经是具体值）缩放不会被巧合拉回直播。
//
// 人工日程（2026-11-25）：用户自己排的「打算做的事」，和记录同轴同看。数据、计算、组件都在 plans/ 下，
// 这个文件只装配。三条要记住的：
// · **有日程（且没切到「只看记录」）时间轴才含未来**（futureOn）；否则 plans/timeAxis.ts 的每个函数都和
//   加日程之前逐值一致 —— 没用过日程的人不该感觉到任何变化。
// · 日程画在每个项目的第一行：单行项目叠在记录上方；多会话项目展开时用原来空着的项目标题行，不多占高度。
// · 日程的拖动 / 拉伸 / 画新走 plans/planDrag.ts，同样守「手势中不 setState」；拖动中（planBusy）停轮询，编辑浮层开着照常刷新。
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useStore } from '../../store'
import type { CanvasFrame, TermTab } from '../../store'
import { PLAN_LIMITS, type GanttPlan } from '../../../../shared/ganttPlan'
import type { GanttClearRange, GanttTask } from '../../../../shared/types'
import type { GanttJumpMode, GanttViewMode } from '../../store/uiSlice'
import { attachBlurGuard } from '../../blurGuard'
// collectLeaves：只读，判断某个 leaf 还在不在（isLeafAlive 等）。
// 不改这个文件——按纪律只碰 features/gantt/ 下的文件，这里纯粹是读别处已有的
// 布局树遍历工具，跟 BoardStage.tsx 取终端名用的是同一个函数、同一种读法。
import { collectLeaves } from '../../layout'
import { groupName } from './sessionName'
import { ChevronRightIcon, PlusIcon, TrashIcon } from '../../ui/Icons'
import { GanttNavigator, DRAG_MOVE_THRESHOLD_PX, type GanttNavigatorHandle } from './GanttNavigator'
import { GanttJumpMenu } from './GanttJumpMenu'
import { GanttMoreMenu } from './GanttMoreMenu'
import { dragBar, drawBar, type Point } from './plans/planDrag'
import { PlanEditor, type CommitHow, type PlanPatch } from './plans/PlanEditor'
import { PlanHover, usePlanText } from './plans/PlanHover'
import { PlanLanes } from './plans/PlanLanes'
import type { SaveOpts } from './plans/planSync'
import { usePlans } from './plans/usePlans'
import { defaultRange, keepOnChart, layoutPlans, nudgePlan, rangeAt, resolveProject, stepOf, visiblePlans, type DragMode, type NewRange, type Range } from './plans/planModel'
import {
  DAY_MS, FUTURE_MAX_MS, PANORAMA_MS, SPAN_2W, axisTicks, clampStart, dayLabel, dayTickEvery, isDayStart, maxSpan, mmdd, nearLiveStart, offChart, panoramaOf,
  resolveView, type Panorama
} from './plans/timeAxis'
import type { Phase } from './phases'
import { TrackName } from './TrackName'
import { trackRows, type TrackRow } from './trackRows'
import { useBoardTree } from '../board/useBoardTree.ts'
import { useChatLook } from '../board/useChatLook.tsx'
import { useKeptSet } from '../board/keptSet.ts'
import { nestCards, type BoardChat } from '../board/boardTree.ts'
import { ChatDrawer, closeBoardWins, useBoardWins, useClickAway } from '../board/ChatDrawer'
import { TodoDock } from '../board/TodoDock'
import { beginBoardDrag, cancelBoardDrag, type DropTarget } from '../board/boardDrag.ts'
import { chatDrag, todoDrag, type DragCtx } from '../board/dragSpecs.ts'
import { openChat, placeTodo, todoText, type DockTodo } from '../board/boardActions.ts'
import { useOnElement } from '../../ui/effects.ts'
import { commitMarks, type CommitMark } from './commitMarks'
import type { GitCommit } from '../../../../shared/types'
import { fmtDur, groupPhases } from './phases'
import { useLang, useT, t as tt } from '../../i18n.ts'
import { spaceOfProject } from '../../../../shared/spaces.ts'
import { spaceName } from '../../store/spacesSlice'
import { useGanttScope, scopeSpaceIds } from '../spaces/scope.ts'
import { useSpaceTally } from '../spaces/StatusCapsule'
import { SpacePickMenu } from '../spaces/SpacePickMenu'
import { getLang } from '../../i18n.ts'
import { HOVER_LEAVE_MS } from '../../ui/hoverTiming'
import '../spaces/spaces.css'
import './gantt.css'
import './plans/plans.css'
import '../board/board.css'
import './track.css'
import { PopExit } from '../../ui/PopExit'

/** 主区跨度预设：24 小时 / 3 天两个快捷跳转按钮（时间轴含未来时再多一个「2 周」，
 *  见 plans/timeAxis.ts maxSpan）。连续缩放（⌃+滚轮/双指捏合）
 *  上线后这两个按钮不再是"唯二两档"，是这段连续区间里的两个常用书签——点一下
 *  直接跳过去，不用滚半天。导航带那 7 天全景不在这个列表里——全景固定不可切，
 *  只有主区看多宽是可切的。 */
const SPAN_OPTIONS: { key: string; labelKey: 'gantt.span.24h' | 'gantt.span.3d' | 'gantt.span.2w'; ms: number }[] = [
  { key: '24h', labelKey: 'gantt.span.24h', ms: DAY_MS },
  { key: '3d', labelKey: 'gantt.span.3d', ms: 3 * DAY_MS },
  { key: '2w', labelKey: 'gantt.span.2w', ms: SPAN_2W }
]

/** 画哪一层。存 localStorage；范围里一条日程都没有时一律当 'all'（分段这时不显示，不能把人关在空图里） */
type GanttLayer = 'all' | 'plans' | 'records'
const LAYER_OPTIONS: { key: GanttLayer; labelKey: 'gantt.layer.all' | 'gantt.layer.plans' | 'gantt.layer.records'; tipKey: 'gantt.layer.allTip' | 'gantt.layer.plansTip' | 'gantt.layer.recordsTip' }[] = [
  { key: 'all', labelKey: 'gantt.layer.all', tipKey: 'gantt.layer.allTip' },
  { key: 'plans', labelKey: 'gantt.layer.plans', tipKey: 'gantt.layer.plansTip' },
  { key: 'records', labelKey: 'gantt.layer.records', tipKey: 'gantt.layer.recordsTip' }
]
const LAYER_KEY = 'gantt-layer'

/** 正在编辑 / 新建的那条（工作副本）。浮层钉在 rect 那儿，不跟着条跑 */
interface Editing {
  plan: GanttPlan
  isNew: boolean
  /** 编辑前的样子：撤销、取消都回到它 */
  before: GanttPlan | null
  /** 打开那一刻条的位置（相对 .gantt）。null = 新建的那条还没画出来，等这一帧画完再量 */
  rect: { left: number; top: number; width: number; height: number } | null
  /** 为了看得见草稿临时挪的窗口。**只在编辑期间生效**：取消就回到原来的窗口，真建了才落进 viewStart */
  viewStart?: number
  /** 上一次没存上、连内容摆回来的。keepFocus = 那时人已经在别处打字了，别把焦点抢过来 */
  failed?: { keepFocus: boolean }
}

const NO_TASKS: GanttTask[] = []
const NO_PLANS: GanttPlan[] = []

const rectIn = (el: Element, root: Element | null): NonNullable<Editing['rect']> => {
  const r = el.getBoundingClientRect()
  const o = root?.getBoundingClientRect()
  return { left: r.left - (o?.left ?? 0), top: r.top - (o?.top ?? 0), width: r.width, height: r.height }
}

/** 编辑前后是不是一样（一样就不存、不提示） */
const samePlan = (a: GanttPlan, b: GanttPlan): boolean =>
  a.title === b.title && (a.note ?? '') === (b.note ?? '') && a.projectId === b.projectId &&
  a.startAt === b.startAt && a.endAt === b.endAt && a.allDay === b.allDay && a.doneAt === b.doneAt

/** 主区的三种看法（2026-08-27 新增）。「会话」是一直以来的样子，放第一个也是默认。 */
const VIEW_OPTIONS: {
  key: GanttViewMode
  labelKey: 'gantt.view.session' | 'gantt.view.project' | 'gantt.view.milestone'
  tipKey: 'gantt.view.sessionTip' | 'gantt.view.projectTip' | 'gantt.view.milestoneTip'
}[] = [
  { key: 'session', labelKey: 'gantt.view.session', tipKey: 'gantt.view.sessionTip' },
  { key: 'project', labelKey: 'gantt.view.project', tipKey: 'gantt.view.projectTip' },
  { key: 'milestone', labelKey: 'gantt.view.milestone', tipKey: 'gantt.view.milestoneTip' }
] as const

/** 连续缩放的两端硬边界：最细一小时一屏，最粗跟"3 天"预设看齐——用户要求就是
 *  "最大 3 天，最小一小时"，没有再往外扩到导航带 7 天全景的必要（那本来就是
 *  全景专用，不是给主区当第三档）。上限在 plans/timeAxis.ts 的 maxSpan：
 *  时间轴含未来（有日程）时放宽到 2 周，否则仍是 3 天。 */
const MIN_SPAN = 60 * 60 * 1000

/** wheel 事件不像 mousedown/mouseup 那样有天然的"手势结束"信号——触控板捏合会
 *  连续打进来一长串事件，只能靠"静默了一段时间"倒推"这次缩放松手了"。每个 tick
 *  都会重置这个计时器（debounce 而不是节流），静默超过这个时长才真正提交一次
 *  state。150ms 这个量级跟本文件后面 hover 浮层的 POP_HIDE_DELAY 一样，都是
 *  "扛得住手势里的自然停顿、又不会让提交肉眼可感知地滞后"的经验值——两处场景
 *  不同，没有共用同一个常量的必要，但取值思路是一回事。 */
const ZOOM_COMMIT_IDLE_MS = 150

/** 缩放提交时判断"结果是否仍贴着 now"要用两条互补的判据（见 commitZoom），
 *  这个是第一条——clampViewStart 保证 nextT1（=nextT0+nextSpan）永远
 *  <= panoramaEnd(=now)，"贴着"就是这个不等式几乎取等。这条判据只在"缩小"
 *  方向真正管用：往外缩且锚点没顶在最右侧时，多出来的部分想往"未来"那边长，
 *  被 clamp 精确砍在 panoramaEnd（(panoramaEnd-span)+span，同一个值先减后加，
 *  理论零误差），跟锚点具体在哪儿无关——这里留一点余量纯粹防御 IEEE 双精度在
 *  极端输入下的舍入，1 秒相对 MIN_SPAN(1 小时) 是 1/3600，不会把"明显没贴住
 *  now"的情况误判成贴住。 */
const LIVE_EDGE_EPSILON_MS = 1000

/** 第二条判据——"放大"方向没有 clamp 帮忙，nextT1 离 now 多远纯粹取决于光标
 *  离右边缘差几像素，换算成毫秒后跟当前跨度成正比：跨度越大，同样几像素的
 *  偏差换算出的时间差越大。改用"光标指向的时间点（tCursor）离 now 多近"
 *  （手势最后一次 tick 里算出来的，存在 session.current 里）来判断——只问
 *  这一个点本身够不够"新"，不看结果的时间差。多近算近，用 nextSpan 的固定
 *  比例（NEAR_LIVE_FRACTION）而不是一个写死的绝对时长：
 *
 *  第一版写死 30 分钟，真机测下来不够用——光标已经贴在"正在跑"那条任务上
 *  （肉眼看就是贴着最右边）都只有 f≈0.997，(1-f)*24h≈4 分钟，看起来该稳稳
 *  过关；但换一个跨度更大的场景（比如已经缩小到 3 天档）同样的"贴着某条最近
 *  任务"的像素级精度，换算出的时间差可以到几个小时，绝对量的窗口没法两头
 *  兼顾。改成跨度的固定比例（10%——时间轴最右十分之一算"贴近 now"）之后就
 *  是跟跨度脱钩的相对判据：不管当前放大到多细，"光标落在最近这一段"这件事
 *  在视觉上永远对应同一块屏幕区域，用户"随手" (casual) 落在那儿的概率是稳定
 *  的，不会因为跨度不同而忽紧忽松。NEAR_LIVE_MIN_MS 给一个绝对下限——
 *  MIN_SPAN(1 小时) 的 10% 只有 6 分钟，对最细的档位来说太苛刻，下限保底到
 *  半小时（这个值本身没有更精确的依据，两害相权：错判成"该冻结却保持了
 *  live"的代价（多跟随一会儿，用户自己再拖走就是）比反过来（该 live 却
 *  冻结、且没有任何提示，是这次复审揪出来的那个 Critical）小得多，宁可放
 *  宽）。
 *
 *  这条判据换来一个代价，记在这里省得以后被当成新 bug 重新排查一遍：nearLiveEdge
 *  命中但 f 没有精确等于 1 时，提交后画面会有一次小幅"回正"——因为 viewStart
 *  归 null 之后，下一帧渲染用的是 `now - nextSpan`（null 分支的公式），不是
 *  手势里锚点算出来的 nextT0，两者相差 (1-f)*nextSpan。真机量过：锚点落在
 *  "12 分钟前"这条任务上（f≈0.9917）、放大到 15.25 小时，这个回正量实测
 *  7.3px（对着约 950px 宽的时间轴，不到 1%）。跟"停在锚点算出来的 nextT0、
 *  但不再跟随 now"（这次复审要修的那个问题）比，回正这几像素肉眼很难察觉，
 *  换来的是缩放完之后画面仍然真的在往前走——这笔账划算，没有再进一步花精力
 *  消除它（要消除得让 null 分支的公式也认锚点，等于又长出一套新逻辑，
 *  对几像素的视觉差价不值当）。 */
const NEAR_LIVE_FRACTION = 0.1
const NEAR_LIVE_MIN_MS = MIN_SPAN / 2

/** 刻度密度分级候选——单位统一是"整分钟/整小时"，不会出现 10:37 这种断头值。
 *  挑法（见下面 pickTickStepMs）：从最细的候选开始试，选第一个能让"跨度/步长"
 *  落在 10 以内的。为什么这样就能同时保住下限（不会挑出个数量只有 2、3 根的
 *  步长）：相邻候选的比值最大是 2×（10min→15min 是 1.5×，其余都是 2×），而
 *  目标区间 [4,10] 的比值上限是 10÷4=2.5×——比任何相邻候选的跳档幅度都宽，
 *  两档候选各自"合适"的跨度区间必然有重叠，不会漏出"两边都不合适"的空当。
 *  这个证明只在实际会用到的 [MIN_SPAN, MAX_SPAN] 区间内成立；表头 1min/5min
 *  两档细到当前 1 小时下限用不上，留着是给以后万一调低 MIN_SPAN 兜底，不是
 *  当前就会命中的分支。 */
const TICK_STEP_LADDER = [
  60 * 1000, // 1 分钟
  5 * 60 * 1000, // 5 分钟
  10 * 60 * 1000, // 10 分钟
  15 * 60 * 1000, // 15 分钟
  30 * 60 * 1000, // 30 分钟
  60 * 60 * 1000, // 1 小时
  2 * 60 * 60 * 1000, // 2 小时
  3 * 60 * 60 * 1000, // 3 小时
  6 * 60 * 60 * 1000, // 6 小时
  12 * 60 * 60 * 1000, // 12 小时
  24 * 60 * 60 * 1000 // 24 小时——MAX_SPAN=3 天时永远轮不到（12 小时档已经够用），
  // 纯粹是兜底，见上面大注释
]

function pickTickStepMs(span: number): number {
  for (const step of TICK_STEP_LADDER) {
    if (span / step <= 10) return step
  }
  return TICK_STEP_LADDER[TICK_STEP_LADDER.length - 1]
}

const MIN_BAR_PX = 3
/** 条内放得下 10 个字大约需要这么宽；不够就把标签移到条右边 */
const LABEL_INSIDE_MIN_PX = 86
/** hover 浮层跟条的间距、跟视口边缘的最小间距——数值沿用 useMenuAnchor
 *  （CanvasContextMenu.tsx）的 8px，两处视觉语言保持一致 */
const POP_GAP = 8
const POP_MARGIN = 8
/** 浮层加了内部滚动之后，鼠标要能从条移到浮层上（拖滚动条/滚滚轮），中间隔着
 *  POP_GAP 那段无接触区——onMouseLeave 不能立刻清空 hover，否则鼠标还没走到
 *  浮层就已经判定"离开"，浮层先一步消失，永远够不着。给"离开"一段宽限期，
 *  期内如果重新进入（条或浮层本身）就撤销这次隐藏；宽限期内没人接住才真的清空。 */
const POP_HIDE_DELAY = HOVER_LEAVE_MS

const two = (n: number): string => String(n).padStart(2, '0')
const hhmm = (t: number): string => {
  const d = new Date(t)
  return two(d.getHours()) + ':' + two(d.getMinutes())
}
const dur = (ms: number): string => {
  const s = Math.round(ms / 1000)
  if (s < 60) return tt('gantt.unit.sec', { n: s })
  const m = Math.round(s / 60)
  return m < 60 ? tt('gantt.unit.min', { n: m }) : tt('gantt.unit.hour', { n: (m / 60).toFixed(1) })
}

/** 贴住 now（viewStart===null）时 rangeLabel 要把 span 转成人话——Task 17
 *  连续缩放上线后 span 可以是任意值，不再只有 24h/3d 两个预设，不能再用
 *  「非此即彼」的三元硬猜（复审揪出的 bug：贴住 now 缩放到比如 18.5 小时，
 *  旧代码会把 span!==DAY_MS 一律读成"3 天"，标题说瞎话）。
 *  24h/3d 两个精确值保留原来的措辞——跟预设按钮的文案对得上，按钮高亮和
 *  标题文案用同一套词，不会出现"24 小时"按钮亮着、标题却说"1 天"这种读着
 *  别扭的不一致。其余值用"X 小时 Y 分钟"兜底，分钟取整——跟 hhmm() 的精度
 *  一致，不谎报比这更细的假精度。 */
const formatSpan = (ms: number): string => {
  if (ms === DAY_MS) return tt('gantt.span.24h')
  if (ms === 3 * DAY_MS) return tt('gantt.span.3d')
  if (ms === SPAN_2W) return tt('gantt.span.2w')
  const totalMin = Math.round(ms / 60000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return tt('gantt.unit.min', { n: m })
  if (m === 0) return tt('gantt.unit.hour', { n: h })
  return tt('gantt.unit.hourMin', { h, m })
}

/** 容错隔离（2026-08-08 新需求）第二道防线：主进程 gantt.ts 的 valid() 只校验
 *  字段类型（是不是字符串/数字），不校验数值是否有意义——startAt 是 NaN、
 *  ±Infinity、或者 endAt 早于 startAt 这类"类型对但数值离谱"的记录能穿透那层
 *  校验直达这里。分行(layer)、时间换算(pct)、导航带的密度桶全是这些数字的
 *  纯算术，NaN/Infinity 混进去不会真的抛异常炸整个视图（JS 算术对这些值是
 *  "安静地"产出更多 NaN/Infinity，React 也不会因为一个无效的 CSS 值
 *  如"NaN%"而崩溃），但会画出脱离视觉意义的东西（一根不知道飘去哪儿的条、
 *  导航带被一条脏数据点亮整条 7 天）。逐条挡在这里，比事后再去分析"为什么
 *  这根条长得这么怪"划算。
 *
 *  挡掉的记录不删除——删不删是用户自己的决定（"清空全部/清空这段"），渲染层
 *  没资格替他做主，这里只是这一次不把它画出来。真正在数据里作恶的记录，
 *  用户仍然可以通过"清空全部"把它连同其他记录一起清掉（这条兜底路径不依赖
 *  这里的过滤——见 clearAll，它操作的是范围内的 tasks：多空间时只含范围内项目的记录，单空间/全部空间时是未过滤的全量）。 */
function isSaneTask(t: GanttTask): boolean {
  if (!Number.isFinite(t.startAt)) return false
  if (t.endAt !== null && !Number.isFinite(t.endAt)) return false
  if (t.endAt !== null && t.endAt < t.startAt) return false
  return true
}

/** 同一行内把重叠的任务分到不同层 —— 贪心：能放下就放，放不下开新层 */
function layerTasks(tasks: GanttTask[], now: number): GanttTask[][] {
  const rows: GanttTask[][] = []
  for (const t of [...tasks].sort((a, b) => a.startAt - b.startAt)) {
    const end = taskDisplayEnd(t, now)
    const row = rows.find((r) => taskDisplayEnd(r[r.length - 1], now) <= t.startAt)
    if (row) row.push(t)
    else rows.push([t])
  }
  return rows
}

/** 一个会话跨越它整个生命周期的分组键——见文件顶部大注释第 1 条。分号(':')
 *  不会出现在 ptyId 里（终端是主进程 nextId 生成的纯数字串，AI 对话是 `ac-N`），
 *  用它做分隔符不会跟真实值混淆。
 *
 *  **kind 必须进键**：终端的 ptyId 是 `3` 这样的小整数，理论上不会跟 `ac-3` 撞，
 *  但两套 id 空间各自独立生成、谁也不认识谁，靠"看起来不会撞"来保证唯一性
 *  迟早出事——把种类写进键，撞车这件事从结构上就不可能。 */
function terminalKey(t: GanttTask): string {
  return (t.runId ?? 'legacy') + ':' + (t.kind ?? 'terminal') + ':' + t.ptyId
}

/** 一个终端名下的全部任务（不看当前时间窗口）。leafId 在组内任意一条任务上
 *  取都一样——同一个 ptyId 从创建到销毁只会绑定同一个 leaf（见 tabsSlice.ts
 *  openTerminal/splitLeaf/setPaneKind：ptyId 和 leafId 总是一起诞生），
 *  collector.ts 传给 noteRunning 的 ctx.leafId 对同一个 ptyId 不会变。 */
interface TermGroup {
  key: string
  leafId: string
  tasks: GanttTask[]
  /** 组内最早一条任务的 startAt——给同项目下的终端排序编号用，见文件顶部
   *  大注释第 5 条：算的是全量，不随当前时间窗口变化而重新洗牌。 */
  firstStart: number
}

/** 视窗过滤后的终端组：view 是落在当前 [t0,t1] 内、真正要画的那部分任务；
 *  ordinal 是"终端 N"里的 N，来自 groupsByProject 的全量顺序，不是 view 内的
 *  顺序（否则同一个终端会因为拖动时间轴、暂时没有任务落入视窗而被重新编号）。 */
interface VisibleGroup extends TermGroup {
  view: GanttTask[]
  ordinal: number
}

/** 跳转模式选择（Task 22 新增）：右键轨道在终端/画布/看板三个模式间选一个跳过去，
 *  左键点条跳到"上次右键选过的那个模式"（ganttJumpMode，默认看板——跟这个功能
 *  上线前的老行为一致；「看板」2026-12-23 起是就地在右侧打开）。下面两个函数是三种模式各自的
 *  "能不能跳"判断，GanttStage 组件里的 jump()（左键）和 GanttJumpMenu（右键）
 *  两条路径共用同一套判断，不要各自猜一遍口径。 */

/** leafId 对应的终端是否还活着（还在 tabs 树里）。三种跳转模式的可达性判断都从
 *  这一个函数出发——leaf 整个关了时：右侧对话窗开不出来（liveLeaves 会把它滤掉）、分屏根本找不到对应的 tab、画布节点哪怕留着死引用也不该被当成
 *  "还在"（终端面板自己的关闭按钮——PaneView.tsx——只 closeLeaf 不联动
 *  removeNode，画布上会留一个 leafId 指向空处的孤儿节点；只有走"画布删节点"/
 *  "Frame 整个删掉"这两条路径才会把 leafId 和画布节点一起收掉，见
 *  canvasSlice.ts 的 removeFrame、CanvasStage.tsx 键盘 Delete 那两处）。
 *  统一在这一个函数里判"活不活"，不让三个模式各自猜一遍。 */
function isLeafAlive(tabs: TermTab[], leafId: string): boolean {
  return tabs.some((t) => collectLeaves(t.root).some((l) => l.id === leafId))
}

/** leafId → 它在画布上对应的 (frameId, nodeId)，没有就是这个终端不在画布上
 *  （用户没拖过去、或者拖过去之后又单独删了那个节点）。只查 frames——自由节点
 *  (freeNodes) 是知识库文件拖拽专用的只读预览，从不带 leafId（见 canvasSlice.ts
 *  addFreeFileNode 的签名——只收 pane，不收 leafId），终端不可能出现在那里，
 *  不必多查一遍。 */
function findCanvasNodeByLeaf(
  frames: CanvasFrame[],
  leafId: string
): { frameId: string; nodeId: string } | null {
  for (const f of frames) {
    const n = f.nodes.find((x) => x.leafId === leafId)
    if (n) return { frameId: f.id, nodeId: n.id }
  }
  return null
}

export function GanttStage(): JSX.Element {
  const tr = useT()
  const allProjects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const activeSpaceId = useStore((s) => s.canvas.activeSpaceId)
  const [scope, setScope] = useGanttScope()
  const scopeIds = useMemo(() => scopeSpaceIds(scope, spaces, activeSpaceId), [scope, spaces, activeSpaceId])
  const projects = useMemo(
    () => allProjects.filter((p) => scopeIds.includes(spaceOfProject(p, spaces))),
    [allProjects, scopeIds, spaces]
  )
  /** 范围内的项目 id；范围是全部空间时为 null（清空不带项目参数 = 原行为） */
  const multiSpace = spaces.length > 1
  // 单空间时也为 null：行为与改动前完全一致（含指向已删项目的孤儿记录照样计数、照样能清）
  const scopedProjectIds = scope.kind === 'all' || !multiSpace ? null : projects.map((p) => p.id)
  const scopeLabel =
    scope.kind === 'all'
      ? tr('spaces.gantt.allSpacesLabel')
      : scopeIds.map((id) => spaceName(spaces.find((s) => s.id === id)!)).join(getLang() === 'en' ? ', ' : '、')
  const pickRef = useRef<HTMLButtonElement>(null)
  const [pickOpen, setPickOpen] = useState(false)
  const [foldedSpaces, setFoldedSpaces] = useState<Set<string>>(new Set())
  const spaceTally = useSpaceTally()
  /** 里程碑模式：每个项目的 git 提交，按 projectId 索引。没仓库 / 读失败 = 空数组，那一行就没菱形。 */
  const [commitsByProject, setCommitsByProject] = useState<Map<string, GitCommit[]>>(new Map())
  const setViewMode = useStore((s) => s.setViewMode)
  const openBoardWin = useStore((s) => s.openBoardWin)
  // 三种跳转模式各自要用的 store 能力（Task 22 新增）——setActiveLeaf 切到分屏
  // 并选中对应 leaf；focusCanvasNode 复用画布自己"平移到某节点居中"的实现
  // （canvasSlice.ts，MCP 的 canvas_focus_node 工具背后也是它），不重新发明
  // 一套定位数学。canvasFrames 只读，用来判断某个 leafId 有没有对应的画布节点。
  const setActiveLeaf = useStore((s) => s.setActiveLeaf)
  const focusCanvasNode = useStore((s) => s.focusCanvasNode)
  const canvasFrames = useStore((s) => s.canvas.frames)
  const ganttJumpMode = useStore((s) => s.ganttJumpMode)
  const setGanttJumpMode = useStore((s) => s.setGanttJumpMode)
  // 主区画什么：会话 / 项目 / 里程碑（2026-08-27 新增）。存 localStorage，
  // 默认 'session' —— 老用户切过去看不出区别。
  const ganttViewMode = useStore((s) => s.ganttViewMode)
  const setGanttViewMode = useStore((s) => s.setGanttViewMode)
  const requestConfirm = useStore((s) => s.requestConfirm)
  // 取终端名用（titleByLeaf）。跟 BoardStage.tsx 订阅同一个字段——那边已经证明
  // 了这个订阅的刷新频率可接受（tabsSlice.setTabTitle 标题没变就原样返回，不
  // 造新数组，OSC 高频刷屏不会导致这里跟着高频重渲染）。
  const tabs = useStore((s) => s.tabs)
  const [showAborted, setShowAborted] = useState(() => {
    try { return localStorage.getItem('gantt-show-aborted') === 'true' } catch { return false }
  })
  const [allTasks, setTasks] = useState<GanttTask[]>([])
  // 下游（safeTasks / inViewCount / 清空计数 / 导航条）一律用范围内的任务；
  // setTasks 的调用点不动——它们写回的是主进程返回的全量列表。
  const tasks = useMemo(
    () => (scopedProjectIds ? allTasks.filter((t) => scopedProjectIds.includes(t.projectId)) : allTasks),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allTasks, scopedProjectIds?.join('\n')]
  )
  const [now, setNow] = useState(() => Date.now())
  /** 哪些项目的"按终端分行"分组被用户折叠了（见文件顶部大注释第 4 条）。
   *  纯本地 UI 状态，不落盘——跟 hover/dragging 这些其他瞬时状态同等待遇，
   *  切走视图再切回来会回到"全部展开"（默认态就是这次改造要交付的东西，
   *  折叠是用户自己按需收起，不该悄悄变成下次打开时的默认）。 */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const toggleGroup = (projectId: string): void => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }
  /** 右键菜单（Task 22 新增）：记录当前打开菜单的是哪一条任务——要用它的 leafId
   *  判断三个模式各自能不能跳、点击后具体跳到哪个终端。null = 没开。
   *  跟 hover 是两套独立状态：右键打开菜单那一刻会顺手清掉 hover（见下面
   *  .gantt-bar 的 onContextMenu），两者不会同时非空，但没必要为此揉成一个
   *  状态，各自管各自的生命周期更简单。 */
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; task: GanttTask } | null>(null)
  /** 跳转失败时的提示（leaf 已关闭 / 记住的默认模式在这条终端上够不着）。
   *  写法照抄 FileTree.tsx/SidebarGit.tsx 的 toast：本地状态 + 定时器自动清空，
   *  guard（`t === msg` 才清）防止旧定时器把后来居上的新提示误清掉。 */
  const [toast, setToast] = useState<string | null>(null)
  const showToast = (msg: string): void => {
    setToast(msg)
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600)
  }
  /** top/bottom 是条的 getBoundingClientRect()，不是单个 y——下边缘要判断
   *  "翻到条上方"，得同时知道条的上下沿，光一个点不够表达翻转。 */
  // t / ph 二选一（不会同时有）：t = 悬在一条记录上，ph = 悬在一个阶段条上。
  // 没做成判别联合是因为定位字段(x/top/bottom)三处共用，联合会让每个读取点
  // 都要先窄化一次，读起来比 `hover.t &&` 更啰嗦。
  const [hover, setHover] = useState<{
    t?: GanttTask
    ph?: Phase
    /** 里程碑模式的一枚 commit */
    c?: CommitMark
    /** 悬在一条日程上。存 id 不存对象：打勾之后浮层里的状态要跟着变 */
    planId?: string
    x: number
    top: number
    bottom: number
  } | null>(null)
  // 浮层实测尺寸后夹回可视区、必要时翻到条上方；量出真实位置前用 visibility
  // 盖住，避免"先在错误位置画一帧再跳过去"。popRef 量尺寸，popPos 是算出来的
  // 最终位置（null = 还没量完）。这套技巧和 useMenuAnchor 是同一个配方，但没有
  // 直接调那个 hook——原因见下面 useLayoutEffect 前的注释。
  const popRef = useRef<HTMLDivElement>(null)
  const [popPos, setPopPos] = useState<{ x: number; y: number } | null>(null)
  // 隐藏浮层走"宽限期定时器"而不是立刻清空——配合浮层新增的 onMouseEnter/
  // onMouseLeave（见下方 JSX），让鼠标能穿过 POP_GAP 那段间隙真正移到浮层上。
  // timer 只操心"要不要真的清空 hover"，跟下面算 popPos 的 useLayoutEffect
  // 完全不碰面：显示仍然是 hover 一变就同步重算位置，没有引入任何延迟，
  // 延迟只加在"清空"这一侧，Part 1 验证过的"无先飞出去再跳回来"结论不受影响。
  const hideTimerRef = useRef<number | null>(null)
  const cancelHide = (): void => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }
  /** 拖完日程松手的地方：条换了行、重新挂载，浏览器会补一次 mouseenter，鼠标没动悬停卡就凭空弹出来 */
  const releasedAt = useRef<Point>(null)
  /** 悬停浮层的唯一入口。正在编辑 / 拖日程时不出：会盖住编辑浮层，而且等于在手势里重画整张图 */
  const showHover = (h: Omit<NonNullable<typeof hover>, 'x' | 'top' | 'bottom'>, e: React.MouseEvent<HTMLElement>): void => {
    if (editing || planBusy !== null) return
    const r = releasedAt.current
    if (r && r.x === e.clientX && r.y === e.clientY) return
    releasedAt.current = null
    cancelHide()
    const box = e.currentTarget.getBoundingClientRect()
    setHover({ ...h, x: e.clientX, top: box.top, bottom: box.bottom })
  }
  const scheduleHide = (): void => {
    cancelHide()
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      setHover(null)
    }, POP_HIDE_DELAY)
  }
  useEffect(() => {
    // 组件卸载（切走视图）时别让宽限期 timer 之后再摸一个已经不在的 hover
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    }
  }, [])

  /** 取景框左边缘（毫秒时间戳）。null = 贴住右端、跟随 now；一旦拖过就固定成
   *  具体值，不再自动跟随——否则往回看历史时窗口会自己漂走。
   *  真正画的窗口由 resolveView 换算（下面的 view），这两个是没换算过的原值。 */
  const [viewStart, setViewStart] = useState<number | null>(null)
  const [spanWanted, setSpan] = useState<number>(DAY_MS)
  /** 是否正在拖取景框。只在拖拽"开始/结束"这两个离散时刻才 setState，
   *  拖拽过程中的每一帧绝不经过这里——那是 GanttNavigator 直接改 DOM 的事。 */
  const [dragging, setDragging] = useState(false)
  /** 是否正在走"⌃+滚轮/双指缩放"这条手势。语义上跟 dragging 是同一类信号
   *  （"正被 transform 预览接管，此刻的 span/viewStart 还没提交，画面显示的是
   *  临时态"），但特意用独立的 state，不复用 dragging——拖拽由 mouseup 这个明确
   *  事件收尾，缩放靠"静默一段时间"倒推"松手了"，两条状态机的驱动方式不同。
   *  唯一需要"两者其一为真"的地方（GanttNavigator 要不要关掉取景框的 CSS
   *  过渡）在调用处用 `dragging || zooming` 合流，不需要让 GanttNavigator
   *  认识第二个概念。 */
  const [zooming, setZooming] = useState(false)

  // ── 人工日程的状态 ──
  const lang = useLang()
  const planStore = usePlans()
  const activeProjectId = useStore((s) => s.activeProjectId)
  const planText = usePlanText()
  const [layerWanted, setLayerWanted] = useState<GanttLayer>(() => {
    try { const v = localStorage.getItem(LAYER_KEY); return v === 'plans' || v === 'records' ? v : 'all' } catch { return 'all' }
  })
  const [editing, setEditing] = useState<Editing | null>(null)
  /** 正在拖的那条日程的 id（画新的 = 'draw'）。只在开始和结束各 setState 一次，过程全在 planDrag.ts 里直接写 DOM */
  const [planBusy, setPlanBusy] = useState<string | null>(null)
  const planDragCleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => planDragCleanup.current?.(), [])
  const newPlanRef = useRef<HTMLButtonElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const editAnchorRef = useRef<HTMLDivElement>(null)
  /** 时间轴的实际宽度：短日程的标题放条里还是条外、分几行，都要按它算 */
  const axisRef = useRef<HTMLDivElement>(null)
  const [axisW, setAxisW] = useState(900)

  // 主区里"跟着时间轴走"的那部分（顶部刻度 + 每行的 lanes）的容器。拖拽/缩放预览
  // 期间直接对着里面匹配到的节点改 transform，不碰 React state——见 previewDrag
  // 和下面的缩放 wheel 监听器。
  const plotRef = useRef<HTMLDivElement>(null)
  /** .gantt-scroll 本身的 ref——⌃+滚轮/双指缩放要用原生 wheel 监听器
   *  + passive:false 才能拦住浏览器默认的页面缩放（React 合成事件那层 wheel
   *  默认走 passive，onWheel prop 里调 preventDefault 不生效，CanvasStage.tsx
   *  的画布缩放已经踩过这个坑，做法照抄）。挂在 .gantt-scroll 而不是更内层的
   *  plotRef（.gantt-grid），是因为空白处拖拽平移（handleStageMouseDown）也是
   *  挂在 .gantt-scroll 上——两种手势的命中区域保持一致，行尾之后的空白同样能
   *  滚轮缩放，不是只有条和刻度能响应。 */
  const scrollRef = useRef<HTMLDivElement>(null)
  const dragBaseRef = useRef<{ t0: number; widthPx: number; els: HTMLElement[] } | null>(null)
  /** 一次"⌃+滚轮/双指缩放"手势的运行态。base 是手势开始那一刻的快照——固定不变，
   *  锚点数学要靠它换算"相对手势起点的屏幕位移"（跟 previewDrag 用 dragBaseRef.t0
   *  而不是"上一帧"做基准是同一个道理）。current 是每个 wheel tick 累积出来的
   *  "如果现在提交，会提交成什么"——分开存两份，是因为算这一 tick 该定到哪个新
   *  时间点，用的是"最新累积结果"（current），但换算成屏幕上的 transform，用的是
   *  "相对固定起点的偏移"（base）；揉成一份会让连续多次缩放（一次 pinch 里几十个
   *  tick）的锚点计算错位。 */
  const zoomSessionRef = useRef<{
    base: {
      t0: number
      span: number
      leftPx: number
      widthPx: number
      els: HTMLElement[]
      pano: Panorama
      now: number
      futureOn: boolean
      /** 手势开始那一刻 viewStart 是不是 null（贴住 now、跟随实时）——commitZoom
       *  要不要把结果写回 null 得看这个，不能凭"这一刻算出来的 t1 恰好等于 now"
       *  就反推"应该 live"：拖过取景框之后（viewStart 已经是具体值）如果缩放
       *  凑巧也落在 t1===now，不该被这个巧合拉回 live——用户手动定位的视图，
       *  缩放不该替他做主"恢复跟随"。见 commitZoom 里 stillLive 的注释。 */
      wasLive: boolean
    }
    /** tCursor：最新这一 tick 里光标指向的时间点（= cur.t0 + f*cur.span，onWheel
     *  里已经算过一次，这里存一份供 commitZoom 判断 nearLiveEdge 用，
     *  见 NEAR_LIVE_FRACTION 顶上的注释）。 */
    current: { t0: number; span: number; tCursor: number }
  } | null>(null)
  /** 缩放手势"松手"的静默计时器——见 ZOOM_COMMIT_IDLE_MS 的注释。 */
  const zoomTimerRef = useRef<number | null>(null)
  // 导航带的命令式句柄（Task 7 新增）：主区拖拽/缩放时用它同步挪取景框、复位
  // 取景框，全程绕开 React state——细节见 GanttNavigator.tsx 里
  // GanttNavigatorHandle 的注释。
  const navRef = useRef<GanttNavigatorHandle>(null)
  /** 主区拖拽会话的收尾函数，供组件卸载时兜底摘监听器——跟 GanttNavigator 里同名
   *  机制对称（万一拖拽中途整个视图被切走，不能让 window 上残留的监听器继续摸一个
   *  已经卸载的组件）。 */
  const stageDragCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => stageDragCleanupRef.current?.(), [])
  // 缩放静默计时器的兜底同理：万一计时器还没触发就卸载了整个视图，别让它之后
  // 再摸一个已经不在的组件。
  useEffect(
    () => () => {
      if (zoomTimerRef.current !== null) window.clearTimeout(zoomTimerRef.current)
    },
    []
  )

  // 进来读一次，之后每 20 秒刷一次（有任务在跑时右端要跟着长）。
  // 拖拽/缩放中跳过这次刷新：既不给"手势进行中不 setState"的规则开口子，也避免
  // 轮询数据和预览 transform 用的是两套不同基准、同一帧里打架（表现为轻微跳动）。
  // 缩放同样要挡：它的锚点数学假定 now（进而 panoramaStart/End）在整个手势期间
  // 不变——手势通常远短于 20 秒，命中窗口很窄，但挡上不费事，比事后排查"缩放中
  // 突然轻微跳了一下"划算。
  // 日程正在拖时同样停（planBusy）：拖动直接写条的样式，轮询一重渲染就把它写回去了。编辑浮层开着照常刷新。
  const gestureOn = dragging || zooming || planBusy !== null
  useEffect(() => {
    let alive = true
    const pull = (): void => {
      if (gestureOn) return
      void window.api.gantt.list().then((l) => {
        if (alive) setTasks(l)
      })
      setNow(Date.now())
    }
    pull()
    const id = window.setInterval(pull, 20000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [gestureOn])

  // ── 日程：范围里的那些（归属先认项目 id、再按路径接回），正在编辑的用工作副本顶替 ──
  // 图上画不出来的（7 天以前、90 天以后）不算在内：日程永不自动删，不剔掉的话，几个月前排过一条
  // 就会让时间轴永远伸着一截空的未来，而用户在图上又看不到、删不掉那一条。
  const plans = useMemo(() => {
    const inScope = new Set(projects.map((p) => p.id))
    const out: GanttPlan[] = []
    for (const raw of planStore.plans) {
      const plan = editing?.plan.id === raw.id ? editing.plan : raw
      const pid = resolveProject(plan, allProjects)
      if (!pid || !inScope.has(pid) || (plan === raw && offChart(plan, now))) continue
      out.push(pid === plan.projectId ? plan : { ...plan, projectId: pid })
    }
    // 没存上、连内容摆回来的那一瞬，乐观加进列表的那条可能还没撤掉：别画两份
    if (editing?.isNew && inScope.has(editing.plan.projectId) && !out.some((p) => p.id === editing.plan.id)) out.push(editing.plan)
    return out
  }, [planStore.plans, editing, projects, allProjects, now])
  const hasPlans = plans.length > 0
  // 只看记录时新建：编辑期间先照「都看」画（不然看不到草稿），真建了才改掉用户的选择
  const layer: GanttLayer = !hasPlans || (editing?.isNew && layerWanted === 'records') ? 'all' : layerWanted
  const showPlans = layer !== 'records'
  const showRecords = layer !== 'plans'
  /** 时间轴要不要含未来。**假的时候下面每一个量都和加日程之前一样**（plans/timeAxis.ts） */
  const futureOn = showPlans && hasPlans
  const lastPlanEnd = useMemo(() => (futureOn ? plans.reduce((m, p) => Math.max(m, p.endAt), -Infinity) : null), [futureOn, plans])
  const pano = useMemo(() => panoramaOf(now, futureOn, lastPlanEnd), [now, futureOn, lastPlanEnd])

  // 取景框位置换算主区时间窗：viewStart 为 null 时跟随 now；一旦有具体值就固定住，
  // t1 不再跟 now 走（不然回看历史时窗口会自己往前漂）。
  const viewAt = editing?.viewStart ?? viewStart
  const view = resolveView({ viewStart: viewAt, span: spanWanted, now, futureOn, pano })
  const { t0, t1, span, live } = view
  // 「停在未来时关掉日程 → 回到跟随」是推导出来的，旧的 viewStart 还留着：now 走过它之后会被当成「停在历史」，
  // 画面就悄悄不动了。推导成立就把它收成真的 null，原来停的位置先记着：切回「都看」、撤销删除之后还停在那儿
  const parked = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (live && viewStart !== null) {
      parked.current = viewStart
      setViewStart(null)
    } else if (futureOn && parked.current !== null) {
      const v = parked.current
      parked.current = null
      setViewStart((cur) => cur ?? v)
    }
  }, [live, viewStart, futureOn])
  /** 用户自己动窗口（拖、缩放、切跨度、回到现在）都走这里：编辑期间临时挪的那个让位 */
  const moveView = (v: number | null): void => {
    parked.current = null
    setViewStart(v)
    setEditing((e) => (e?.viewStart === undefined ? e : { ...e, viewStart: undefined }))
  }
  // 只有画日程才用得上宽度：没有日程的人拖窗口大小时，不该多一次整图重渲染
  useEffect(() => {
    const el = axisRef.current
    if (!el || !hasPlans) return
    const measure = (): void => setAxisW((w) => (Math.abs(w - el.clientWidth) < 1 ? w : el.clientWidth))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasPlans])

  // 挪到这里（原来紧贴 return 之前）：下面 clearRange 的确认文案要用它，
  // 声明顺序早于第一个使用点，不依赖"函数体延迟执行"这个虽然安全但绕一圈的事实。
  // 含未来时不能说「最近 24 小时」——窗口右边是还没发生的。
  const rangeLabel =
    live && !futureOn
      ? tr('gantt.rangeLatest', { span: formatSpan(span) })
      : `${mmdd(t0)} ${hhmm(t0)} – ${mmdd(t1)} ${hhmm(t1)}`

  // 渲染安全的子集——geometry（分行/分层/时间映射）和导航带的密度桶都从这里取数，
  // 不直接碰 tasks。见 isSaneTask 顶部注释。
  const safeTasks = useMemo(() => visibleTasks(tasks.filter(isSaneTask), showAborted), [tasks, showAborted])

  // 全量分组（不看当前时间窗口）：项目 → 按终端(runId+ptyId)分的组，只在
  // safeTasks 变化时重算，拖动/缩放时间轴不会碰它。用它取"这个终端最早一条
  // 任务是什么时候"做稳定排序编号，以及任一条任务的 leafId 拿去查终端名——
  // 两者都不该随当前看的是哪一段时间窗口而改变（见文件顶部大注释第 5 条）。
  const groupsByProject = useMemo(() => {
    // 项目 -> (终端键 -> 组) 两层 Map，不拼接分隔符字符串当复合键——终端键
    // 本身已经带冒号（terminalKey 的 runId:ptyId），项目 id 是随机 uuid，
    // 两者硬拼在一起还得挑一个保证两边都不会出现的分隔符，不如老实嵌套一层
    // Map，省掉这道"选分隔符"的麻烦（也是这次顺手修正：早先直接拼接用单个
    // 空格当分隔符的写法在写入时被观察到会产生非法字节，不值得为了省一层
    // Map 冒这个险）。
    const byProjectRaw = new Map<string, Map<string, TermGroup>>()
    for (const t of safeTasks) {
      let terms = byProjectRaw.get(t.projectId)
      if (!terms) {
        terms = new Map()
        byProjectRaw.set(t.projectId, terms)
      }
      const tk = terminalKey(t)
      const g = terms.get(tk)
      if (!g) {
        terms.set(tk, { key: tk, leafId: t.leafId, tasks: [t], firstStart: t.startAt })
      } else {
        if (t.startAt < g.firstStart) g.firstStart = t.startAt
        g.tasks.push(t)
      }
    }
    const m = new Map<string, TermGroup[]>()
    for (const [projectId, terms] of byProjectRaw) {
      m.set(projectId, [...terms.values()].sort((a, b) => a.firstStart - b.firstStart))
    }
    return m
  }, [safeTasks])

  // 视窗过滤：从全量分组里筛出"当前 [t0,t1] 内有任务"的终端组，且只保留组内
  // 落在窗口内的那部分任务（view）。两条 continue 的口径跟改造前的 byProject
  // 一模一样，只是从"项目级"下沉到"终端级"——整条都在窗口左边/右边的任务
  // 不计入这个终端这一刻要不要出现在图上。
  const byProject = useMemo(() => {
    const m = new Map<string, VisibleGroup[]>()
    for (const [projectId, groups] of groupsByProject) {
      const visible: VisibleGroup[] = []
      groups.forEach((g, i) => {
        const view = g.tasks.filter((t) => (taskDisplayEnd(t, now)) >= t0 && t.startAt <= t1)
        if (view.length) visible.push({ ...g, view, ordinal: i + 1 })
      })
      if (visible.length) m.set(projectId, visible)
    }
    return m
  }, [groupsByProject, t0, t1, now])

  /** 终端 / AI 对话子行的显示名——见文件顶部大注释第 2、3 条，取名顺序在 sessionName.ts：
   *  画布节点名（跟节点标题栏同一个名字）→ 有区分度的标签标题 → 记录时拍下的名字。
   *  都没有才退回「终端 N / AI 对话 N」（N 见 VisibleGroup.ordinal），不显示裸 ptyId。 */
  const terminalLabel = (g: VisibleGroup, projectName: string): string => {
    const name = groupName(g.tasks, canvasFrames, tabs, projectName)
    if (name) return name
    // 兜底名要说清是哪种会话。**不能一律叫「终端 N」** —— AI 对话那几行
    // 挂着终端的名字，等于告诉用户这些活是他在终端里敲的。
    // 序号各自独立（ordinal 来自同项目下的分组顺序），所以两种可以同号，不冲突。
    return tr(g.tasks[0]?.kind === 'agent' ? 'gantt.label.chatN' : 'gantt.label.terminalN', { n: g.ordinal })
  }

  // 「清空这段」按的是范围内的 tasks（单空间/全部空间 = 全量原始记录；不是 safeTasks）——数值离谱到被 isSaneTask
  // 挡掉的记录，理应也能被这个按钮连带清掉，不然它们就成了唯一只能靠「清空
  // 全部」才够得着的孤儿数据。判据跟 byProject 上面两个 continue 条件互为镜像
  // （那边是"跳过不在窗口内的"，这里是"选中在窗口内的"），须保持口径一致——
  // 否则会出现"确认框写清空 3 条，实际清掉的条数对不上"这种体验裂缝。
  const inViewCount = useMemo(
    () => tasks.filter((t) => (t.endAt ?? now) >= t0 && t.startAt <= t1).length,
    [tasks, t0, t1, now]
  )

  /** 刻度密度按当前跨度连续自适应——span 现在可以是任意值（⌃+滚轮/双指缩放），
   *  不再是只有两档，选步长的算法见 pickTickStepMs 顶部注释。 */
  const tickStepMs = pickTickStepMs(span)

  // 含未来时按本地零点对齐、零点写日期（不然「00:00」看不出是哪天）；不含未来时沿用旧算法
  const ticks = useMemo(() => axisTicks(t0, t1, tickStepMs, futureOn), [t0, t1, tickStepMs, futureOn])

  const pct = (t: number): number => ((t - t0) / span) * 100

  /** 三个模式各自的"跳"——只管跳，不管能不能跳（能不能跳是调用方的事：左键走
   *  jump() 的判断，右键菜单走 GanttJumpMenu 的 alive/hasCanvasNode 两个
   *  prop，两处场景不同——前者跳不了要提示，后者跳不了要把菜单项灰掉——不能
   *  共用同一套"跳不跳得动"的分支）。 */
  /** 就地在右侧打开，不离开时间线。再点一次收起 */
  const jumpToBoard = (leafId: string): void => {
    if (wins.includes(leafId)) closeBoardWins(leafId)
    else openBoardWin(leafId)
  }
  const jumpToSplit = (leafId: string): void => {
    const tab = tabs.find((t) => collectLeaves(t.root).some((l) => l.id === leafId))
    if (!tab) return // 正常不会走到——调用方已经用 isLeafAlive 判过，这里是防御
    const st = useStore.getState()
    // 跨空间：先切空间；再切项目——否则跨项目跳过去侧栏和标签栏停在原项目
    st.ensureSpaceForProject(tab.projectId)
    setViewMode('split')
    if (tab.projectId) st.setActiveProject(tab.projectId)
    setActiveLeaf(tab.id, leafId)
  }
  const jumpToCanvas = (leafId: string): void => {
    const hit = findCanvasNodeByLeaf(canvasFrames, leafId)
    if (!hit) return
    setViewMode('canvas')
    // CanvasStage 是按 viewMode 条件挂载的（App.tsx），这一刻 .canvas-viewport
    // 还没出现在 DOM 里——focusCanvasNode 内部量视口尺寸量不到会退到
    // window.innerWidth/innerHeight 兜底，算出来的居中点不准（标题栏之类的
    // 边距算在 window 尺寸里，但不属于画布视口）。等一帧再定位，让 React 先把
    // CanvasStage 提交上树：跟 TerminalTodoPanel.tsx「状态切出新内容后 rAF 里
    // 再摸 DOM」是同一个套路。这个 rAF 回调只捕获了 focusCanvasNode（store
    // action，稳定引用）和两个基本类型字符串，GanttStage 这时候八成已经卸载
    // 也没关系——不依赖它的生命周期，不需要额外的卸载清理。
    requestAnimationFrame(() => focusCanvasNode(hit.frameId, hit.nodeId))
  }
  const JUMP_FNS: Record<GanttJumpMode, (leafId: string) => void> = {
    board: jumpToBoard,
    split: jumpToSplit,
    canvas: jumpToCanvas
  }

  /** 左键点条：跳到"上次右键选过的那个模式"（ganttJumpMode，默认看板）。
   *  跳不动时给提示，不静默失败也不硬跳——leaf 整个关了，三个模式都没意义
   *  （右侧的窗开不出来，用户只会
   *  觉得"点了跟没点一样"，不知道发生了什么）；记住的默认模式恰好是画布、但这
   *  条任务的终端没在画布上，同理不能不吭声地啥都不做。 */
  const jump = (t: GanttTask, chat?: BoardChat): void => {
    // 记录里的窗格早关了、对话还在（重启过，或成员没开窗格）：按这一行认到的那段开
    if (chat && ganttJumpMode === 'board') { openRow(chat); return }
    if (!isLeafAlive(tabs, t.leafId)) {
      showToast(tr('gantt.toast.leafClosed'))
      return
    }
    if (ganttJumpMode === 'canvas' && !findCanvasNodeByLeaf(canvasFrames, t.leafId)) {
      showToast(tr('gantt.toast.notOnCanvas'))
      return
    }
    JUMP_FNS[ganttJumpMode](t.leafId)
  }

  // 用户自行删除错误数据（2026-08-08 新需求）——三个入口共用的收尾：main 进程
  // 删完直接回传最新列表（已经带好 aborted 标记，见 gantt.ts 的 withAbortedFlag），
  // 拿到就地 setTasks，不必等 20 秒轮询——"删除要立刻反映在图上"。顺带清掉 hover：
  // 被删的那条如果正好是当前 hover 的条，浮层还留着旧数据、指向的条却已经从
  // DOM 里消失了，会变成一个悬空的"幽灵浮层"。
  const removeTask = (t: GanttTask): void => {
    requestConfirm({
      message: tr('gantt.confirm.removeOne', {
        time: hhmm(t.startAt),
        prompt: `${t.prompt.slice(0, 40)}${t.prompt.length > 40 ? '…' : ''}`
      }),
      confirmLabel: tr('gantt.confirm.removeOneBtn'),
      onConfirm: () => {
        void window.api.gantt.remove(t.id).then((list) => {
          setTasks(list)
          setHover(null)
        })
      }
    })
  }

  const clearRange = (): void => {
    if (!inViewCount) return
    const range: GanttClearRange = { from: t0, to: t1 }
    requestConfirm({
      message:
        tr('gantt.confirm.clearRange', { range: rangeLabel, n: inViewCount }) +
        (scopedProjectIds && multiSpace
          ? '\n' + tr('spaces.gantt.clearScoped', { spaces: scopeLabel, range: rangeLabel, n: inViewCount }) + tr('spaces.gantt.untouched')
          : '') +
        (hasPlans ? '\n' + tr('gantt.clearKeepsPlans') : ''),
      confirmLabel: tr('gantt.clearRange'),
      onConfirm: () => {
        void window.api.gantt.clear(range, scopedProjectIds ?? undefined).then((list) => {
          setTasks(list)
          setHover(null)
        })
      }
    })
  }

  const clearAll = (): void => {
    if (!tasks.length) return
    requestConfirm({
      message:
        tr('gantt.confirm.clearAll', { n: tasks.length }) +
        (scopedProjectIds && multiSpace
          ? '\n' + tr('spaces.gantt.clearAllScoped', { spaces: scopeLabel, n: tasks.length }) + tr('spaces.gantt.untouched')
          : '') +
        (hasPlans ? '\n' + tr('gantt.clearKeepsPlans') : ''),
      confirmLabel: tr('gantt.clearAll'),
      onConfirm: () => {
        void window.api.gantt.clear(undefined, scopedProjectIds ?? undefined).then((list) => {
          setTasks(list)
          setHover(null)
        })
      }
    })
  }

  /** 全量阶段（不看时间窗口）——理由同 groupsByProject：切段的结果不该随
   *  「你现在看的是哪一段时间」而变。窗口只决定画不画，不决定怎么分段。
   *  拿 safeTasks 而不是 tasks：数值离谱的记录会把段的起止拉到荒谬的位置。 */
  const phasesByProject = useMemo(() => groupPhases(safeTasks, now), [safeTasks, now])

  /** 视窗过滤后的阶段。口径跟 byProject 的两条 continue 完全一致
   *  （整段在窗口左边/右边的不画），保持一致是为了让三种模式下
   *  「这个项目这一刻出不出现在图上」的答案相同。 */
  const visiblePhases = useMemo(() => {
    const m = new Map<string, Phase[]>()
    for (const [projectId, list] of phasesByProject) {
      const view = list.filter((ph) => ph.endAt >= t0 && ph.startAt <= t1)
      if (view.length) m.set(projectId, view)
    }
    return m
  }, [phasesByProject, t0, t1])

  /** 每个项目在窗口里的日程，摆好行 */
  const planRows = useMemo(() => {
    const m = new Map<string, ReturnType<typeof layoutPlans>>()
    if (!showPlans) return m
    const by = new Map<string, GanttPlan[]>()
    for (const p of visiblePlans(plans, t0, t1)) {
      const list = by.get(p.projectId)
      if (list) list.push(p)
      else by.set(p.projectId, [p])
    }
    for (const [pid, list] of by) m.set(pid, layoutPlans(list, { t0, span, laneW: axisW }))
    return m
  }, [plans, showPlans, t0, t1, span, axisW])

  const phaseMode = ganttViewMode !== 'session'
  // ── 会话模式：对话在左、轨道在右（trackRows.ts）；右侧对话窗、待办条和看板共用（features/board）──
  const { chats, byKey, pathOf } = useBoardTree(), look = useChatLook(), wins = useBoardWins(), clickAway = useClickAway()
  const [openKeys, setOpenKeys] = useKeptSet('eas.board.kids')
  const [showQuiet, setShowQuiet] = useState(false)
  useOnElement(rootRef, () => cancelBoardDrag)
  const tracksOf = (p: { id: string }): TrackRow<VisibleGroup>[] =>
    showRecords ? trackRows(byProject.get(p.id) ?? [], nestCards(chats.filter((c) => c.projectId === p.id), byKey), openKeys) : []
  const openRow = (c: BoardChat): void => { if (c.leafId && wins.includes(c.leafId)) closeBoardWins(c.leafId); else void openChat(c) }
  const active = projects.filter((p) => planRows.has(p.id) || (showRecords && (phaseMode ? visiblePhases.has(p.id) : tracksOf(p).length > 0)))
  /** 这段时间没动静的项目先不占地方；要往里排日程、丢待办时再摊开 */
  const quiet = phaseMode ? 0 : projects.length - active.length
  const rows = showQuiet && quiet ? projects : active
  const grouped = scope.kind !== 'current' && multiSpace
  const orderedRows = grouped
    ? scopeIds.flatMap((sid) => rows.filter((p) => spaceOfProject(p, spaces) === sid))
    : rows
  const toggleSpaceFold = (sid: string): void =>
    setFoldedSpaces((prev) => {
      const next = new Set(prev)
      if (next.has(sid)) next.delete(sid)
      else next.add(sid)
      return next
    })

  // 里程碑模式才拉提交（别的模式用不上，白跑 git）。按行里的项目集合触发，
  // 不按每次渲染——rows 是每次新算的数组，直接进依赖会无限重拉。
  // 只有日程、没有记录的行不拉：它们不画记录行，拉回来也没地方画。
  const rowKey = rows.filter((p) => visiblePhases.has(p.id)).map((p) => p.id + '\n' + p.path).join('\x1f')
  useEffect(() => {
    if (ganttViewMode !== 'milestone' || !rowKey) return
    let live = true
    const entries = rowKey.split('\x1f').map((x) => x.split('\n') as [string, string])
    void Promise.all(
      entries.map(async ([id, path]) => {
        // 400 条足够盖住一个月的跨度；再多就是在读整个仓库史了
        const list = await window.api.git.log(path, 400).catch(() => [] as GitCommit[])
        return [id, list] as const
      })
    ).then((pairs) => {
      if (live) setCommitsByProject(new Map(pairs))
    })
    return () => {
      live = false
    }
  }, [ganttViewMode, rowKey])

  // 提交视图后（拖拽松手 / 点导航带跳转 / 切跨度），把预览阶段留下的临时 transform
  // 清掉。用 layout 版本的 effect：赶在浏览器绘制前，跟"React 已经按新 t0 重排好
  // 的真实条位置"合成到同一帧，不会先闪一下旧位置再跳到新位置。
  useLayoutEffect(() => {
    const root = plotRef.current
    if (!root) return
    const els = root.querySelectorAll<HTMLElement>('.gantt-axis, .gantt-lanes')
    els.forEach((el) => {
      el.style.transform = ''
    })
    // span 也要在依赖里：2 周跨度时左缘被夹在全景起点，缩放前后 t0 一样，只靠 t0 会先带着旧 transform 画一帧
  }, [t0, span])

  useLayoutEffect(() => {
    if (!hover) {
      setPopPos(null) // 下次 hover 出现前不留旧坐标，重新从"隐藏"起步
      return
    }
    const el = popRef.current
    if (!el) return
    const w = el.offsetWidth
    // h 这里已经是封顶后的高度——JSX 里 style.maxHeight 按 window.innerHeight -
    // 2*POP_MARGIN 算，且在测量前那一帧就生效（不是量完再加），所以 h 永远
    // <= innerHeight - 2*POP_MARGIN。这一点是下面"两边都放不下"兜底分支不会
    // 溢出视口的数学保证：翻到上方时 y = max(POP_MARGIN, top-GAP-h)，最坏情况
    // y = POP_MARGIN，则 y+h <= POP_MARGIN + (innerHeight-2*POP_MARGIN) =
    // innerHeight-POP_MARGIN，底边恰好卡在边距内，不会二次溢出。
    const h = el.offsetHeight
    // 优先展开到条下方；下方放不下就翻到条上方，让浮层始终贴着条，而不是飘去
    // 屏幕上一个"不出界但离条很远"的地方。两边都放不下（内容本身比整个视口
    // 还高）时兜底夹回视口内——上面的 max-height 已经保证这种情况下 h 有限，
    // 剩下超出可视高度的部分交给 .gantt-pop 的 overflow-y:auto 内部滚动读完，
    // 不会出现"夹回去了但内容还是拖出视口"的二次溢出。
    const fitsBelow = hover.bottom + POP_GAP + h <= window.innerHeight - POP_MARGIN
    const y = fitsBelow ? hover.bottom + POP_GAP : Math.max(POP_MARGIN, hover.top - POP_GAP - h)
    const x = Math.max(POP_MARGIN, Math.min(hover.x, window.innerWidth - w - POP_MARGIN))
    setPopPos({ x, y })
  }, [hover])

  const beginDrag = (): void => {
    // 万一有一个"⌃+滚轮/双指缩放"手势还没静默提交（罕见——两种手势通常来自不同
    // 输入设备/手指，理论上才会撞在一起），鼠标拖拽这个更"实打实"的手势（按钮
    // 真被按下了）应该赢：丢弃那个还没提交的缩放预览，不能让它事后用一份过时的
    // 快照悄悄覆盖掉拖拽刚提交的结果。
    cancelZoomSession()
    // 拖拽平移开始前把浮层立刻清空，不走宽限期——浮层的 top/bottom 是进入那一刻
    // 条的位置快照，拖拽期间条会被 transform 整体挪走，浮层如果还在宽限期里挂着，
    // 会变成一个悬在半空、跟内容脱节的"幽灵浮层"。
    cancelHide()
    setHover(null)
    const root = plotRef.current
    if (!root) return
    const axis = root.querySelector<HTMLElement>('.gantt-axis')
    const els = Array.from(root.querySelectorAll<HTMLElement>('.gantt-axis, .gantt-lanes'))
    dragBaseRef.current = { t0, widthPx: axis?.getBoundingClientRect().width ?? 0, els }
    setDragging(true)
  }

  /** 拖拽中的预览：把"刻度 + 各行的条"当一整块刚性图层平移，不重算任何一根条的
   *  left/width。方向推导：取景框往右拖 = 用户想看更晚的时间，新窗口的 t0 变大；
   *  相对当前这帧已经画好的旧位置，"更晚的内容"应该往左移（像内容在时间轴上被
   *  卷走），所以用 -deltaMs 换算成像素。 */
  const previewDrag = (candidateViewStart: number): void => {
    const base = dragBaseRef.current
    if (!base || base.widthPx <= 0) return
    const deltaMs = candidateViewStart - base.t0
    const deltaPx = -(deltaMs / span) * base.widthPx
    for (const el of base.els) el.style.transform = `translateX(${deltaPx}px)`
  }

  /** 拖拽会话收尾的公共部分：清掉预览用的基准、退出"正在拖拽"状态（恢复
   *  transition、恢复 20 秒轮询），并且清掉预览阶段可能留下的临时 transform。
   *  commitView 那条路径本可以指望"t0 变了"去触发下面按 [t0] 的 useLayoutEffect
   *  顺带清掉，但纯点击（位移没过阈值，直接走 endDrag、不改 viewStart）时 t0
   *  不变，那个 effect 不会重新跑——而只要 mousemove 哪怕只触发过一次，
   *  previewDrag 就已经在 .gantt-axis/.gantt-lanes 上写过 transform
   *  （导航带 1px 位移换算到主区是好几 px，不是可以忽略的量），不主动清会在
   *  主区留下一条松手后再也清不掉的偏移。这里直接清一次，比等 t0 变更稳妥；
   *  commitView 路径重复清一次是幂等操作，不会有副作用。 */
  const endDrag = (): void => {
    dragBaseRef.current = null
    setDragging(false)
    const root = plotRef.current
    if (root) {
      root.querySelectorAll<HTMLElement>('.gantt-axis, .gantt-lanes').forEach((el) => {
        el.style.transform = ''
      })
    }
  }

  const commitView = (finalViewStart: number): void => {
    endDrag()
    moveView(clampStart(finalViewStart, pano, span))
  }

  /** 主区空白处拖拽平移（Task 7 新增）：跟拖导航带取景框是同一个 viewStart、
   *  双向绑定的另一个入口，全程复用 beginDrag/previewDrag/endDrag/commitView——
   *  这几个函数已经把"缓存基准 t0/宽度""按候选 viewStart 换算 transform""收尾复位"
   *  "提交"这几件事做完了，这里只需要把"鼠标位移"换算成"候选 viewStart"接进去，
   *  再多一步把结果同步给取景框。
   *
   *  方向感照"拖地图"来，不是"拖滚动条"：往右拖 = 内容跟手往右走 = 左边露出更早
   *  之前卷进来的时间，所以候选 viewStart 要往回退（减号）。这个换算刚好是
   *  previewDrag 内部换算的逆运算——把这里算出的 latest 喂回 previewDrag，两次
   *  换算首尾相消，主区在整个拖拽过程中会跟鼠标位移严格 1:1（可以代数验证：
   *  previewDrag 的 deltaPx = -(candidateViewStart - base.t0)/span*base.widthPx，
   *  代入这里的 candidateViewStart = base.t0 - (deltaPx/base.widthPx)*span，
   *  化简后 deltaPx 原样冒出来），不是"大致跟手"，是精确跟手。
   *
   *  是否在 .gantt-bar 上按下决定要不要启动这次拖拽：选了"不启动"而不是"启动但
   *  过阈值才吃掉点击"——完全不用碰 .gantt-bar 自己的 onClick/hover，零风险；
   *  空白处（坐标轴一整条、行与行之间、没被条盖住的区域、空状态提示）本来就有
   *  足够大的可拖拽面积，不需要靠"抢"条上的按下事件换更大的命中区。这样"点条
   *  跳回终端"完全不受影响，因为拖拽逻辑压根不会在条上启动。
   *
   *  .gantt-group-toggle（Task 18 新增：多终端项目的分组折叠按钮）同一个道理
   *  排除在外——它也有自己的 onClick，不排除的话点一下会先被当成"位移未过
   *  阈值的拖拽"处理一遍：虽然最终 endDrag() 不会阻止 onClick 照常触发，
   *  但会在中途多打一轮 beginDrag/dragBaseRef 的读写，没必要让点一个折叠
   *  按钮牵扯上时间轴拖拽的状态机。 */
  const handleStageMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return // 只处理左键拖拽
    // 落在条上/分组折叠按钮上：交给它们自己的 onClick，不抢这次按下事件
    // .gantt-dia（里程碑菱形）也挂着 onClick 跳转，跟 .gantt-bar 同一个道理：
    // 在它上面按下不启动拖拽，否则拖一点点就把这次点击吃掉了。
    // .gantt-band 不在列 —— 它只有 hover 没有点击，压在整段上面，
    // 把它排除掉会让里程碑模式几乎没地方能起拖。
    // [data-key]（左边的对话）在列：它自己能拖去右侧的窗里。
    // .gantt-plan-lane（整条日程行）在列：日程条自己要拖，行里的空白按住拖是画一条新日程。
    if ((e.target as HTMLElement).closest('.gantt-bar, .gantt-group-toggle, .gantt-dia, .gantt-plan-lane, [data-key]')) return
    e.preventDefault() // 防止拖拽时选中项目名文字
    beginDrag()
    const base = dragBaseRef.current
    if (!base || base.widthPx <= 0) {
      endDrag() // 量不到宽度（比如这一帧还没铺满）：撤回刚设的 dragging，安全放弃
      return
    }

    const startClientX = e.clientX
    let moved = false
    let latest = base.t0
    let rafId: number | null = null
    let detachBlur = (): void => {}

    const onMove = (ev: MouseEvent): void => {
      const deltaPx = ev.clientX - startClientX
      if (!moved && Math.abs(deltaPx) > DRAG_MOVE_THRESHOLD_PX) moved = true
      const deltaMs = -(deltaPx / base.widthPx) * span
      latest = clampStart(base.t0 + deltaMs, pano, span)
      // 被拖的这一侧（主区自己）跟手无延迟：不等 rAF，每次 mousemove 直接写。
      previewDrag(latest)
      // 另一侧（导航带取景框）rAF 节流到每帧最多一次。
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null
          navRef.current?.previewFrame(latest)
        })
      }
    }

    const detach = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', finish)
      detachBlur()
      if (rafId !== null) cancelAnimationFrame(rafId)
      stageDragCleanupRef.current = null
    }
    const finish = (): void => {
      detach()
      if (moved) {
        commitView(latest)
        return
      }
      // 未过阈值：两侧都要显式复位，不能指望"没变就自动纠正"——viewStart 没变时
      // 两次渲染算出的 transform 字符串逐字节相同，React 的 style diff 判定"没变"
      // 会跳过重新写 DOM，手动写的偏移不会被这个机制自动清掉（这条坑在取景框
      // 拖自己那条路径上踩过一次，见 GanttNavigator.tsx 里 finish() 的注释）。
      endDrag()
      navRef.current?.resetFrame()
    }

    stageDragCleanupRef.current = detach
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', finish)
    // 拖拽中真失焦：当场收尾；hide/show 抖动引起的假 blur 由 attachBlurGuard
    // 过滤掉（见 src/renderer/src/blurGuard.ts 注释），不会误伤正在进行的拖拽
    detachBlur = attachBlurGuard(finish)
  }

  /** 切跨度：右边缘保持不动（用户通常关心的是"往前看多久"）。贴住 now 的情况
   *  天然满足（t1 = now，跟 span 无关）；固定在历史某点时，要把 viewStart
   *  往回退，抵消 span 变化对 t1 的影响。 */
  const changeSpan = (nextSpan: number): void => {
    // 理由同 beginDrag 顶部那句：预设按钮的点击应该以"这一下"为准,不能被一个
    // 还没静默提交的缩放手势事后覆盖。
    cancelZoomSession()
    moveView(live ? null : clampStart(t1 - nextSpan, pano, nextSpan))
    setSpan(nextSpan)
  }

  /** 缩放手势要放弃时的公共收尾：清计时器、清运行态、把可能已经画上去的预览
   *  transform/宽度摆回手势开始前的样子，不提交任何 state。用 previewZoom(base.t0,
   *  base.span) 而不是 navRef.resetFrame()——后者只复位取景框的 transform，缩放
   *  预览还额外写过取景框的 width 内联样式，resetFrame 不认得那部分；直接用
   *  base 的原始快照重画一次，transform 和 width 一次性都归位，不用另外扩一个
   *  只清 width 的方法。 */
  const cancelZoomSession = (): void => {
    if (zoomTimerRef.current !== null) {
      window.clearTimeout(zoomTimerRef.current)
      zoomTimerRef.current = null
    }
    const session = zoomSessionRef.current
    if (!session) return
    zoomSessionRef.current = null
    for (const el of session.base.els) el.style.transform = ''
    navRef.current?.previewZoom(session.base.t0, session.base.span)
    setZooming(false)
  }

  /** ⌃+滚轮 / 触控板双指捏合缩放时间跨度。原生 wheel 监听器 + passive:false
   *  的理由见 scrollRef 声明处的注释。挂在 [t0, span, pano, now, futureOn, dragging,
   *  planBusy, live] 上——这几个值只在"两次手势之间"的正常渲染里变化
   *  （手势进行中我们刻意不 setState，见下方 onWheel 内部），所以监听器不会在
   *  一次连续手势中途被摘掉重挂，只会在手势与手势之间刷新成最新的基准值，跟
   *  "每次开始新手势都要用最新状态"这个需求正好对上。live（跟随现在）单独列进来
   *  （不是靠 t0 联带触发)：正常情况下它变了 t0 几乎总是跟着变，但
   *  存在一个巧合边界——viewStart 从 null 变成某个具体值、又恰好等于
   *  "此刻 now 换算出的 t0"，这种情况下 t0 数值不变，只靠 t0 当依赖会让下面
   *  onWheel 闭包里读到的 live 是过期的，新手势的 wasLive 判断可能
   *  用错快照。直接把它摆进依赖数组，不去赌这个巧合不会发生。 */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    // 手势静默超过 ZOOM_COMMIT_IDLE_MS 才真正提交——定义在 onWheel 闭包内部
    // （而不是跟 cancelZoomSession 一样挂在组件顶层),是因为它唯一的调用点就是
    // 下面这个 setTimeout,不需要暴露给组件里其它地方,也就不需要操心"要不要把它
    // 塞进某个 useEffect 的依赖数组"这类问题——它摸的 zoomSessionRef/zoomTimerRef
    // 是 ref、setSpan/setViewStart/setZooming 是 setState 函数,两者在 React 里
    // 都是"跨渲染保持同一个引用"的东西,天然不会有闭包过期的风险。
    const commitZoom = (): void => {
      const session = zoomSessionRef.current
      zoomSessionRef.current = null
      zoomTimerRef.current = null
      setZooming(false)
      if (!session) return
      // 内容侧（.gantt-axis/.gantt-lanes）的预览 transform 不在这里清——提交
      // 必然让 t0 变化（span 变了,t0=t1-span 这个式子里 span 本身就是被减数,
      // 必然跟着动),下面按 [t0] 的 useLayoutEffect 会接管清理,不重复做。
      setSpan(session.current.span)

      // 复审揪出的 Critical bug：这里原来无条件 setViewStart(具体数字)，等于
      // 缩放这一下就把"贴住 now、跟随实时"的状态永久冻结成一个死值——用户在
      // 直播视图上随手滚一下就静默停止跟踪，没有任何提示，唯一恢复方式是切走
      // 视图再切回来（组件卸载重挂载）。changeSpan（点 24h/3d 预设按钮）从
      // Task 6 起就明确保留了这一条（`if (prev === null) return prev`），
      // 缩放这条路径漏掉了同一件事,不是有意为之的设计差异。
      //
      // 判据是两条 OR 起来（各自的道理见 LIVE_EDGE_EPSILON_MS / NEAR_LIVE_FRACTION
      // 顶上的注释，这里只留结论）：
      //   ① clampBound——结果的右边缘 nextT1 精确贴着 panoramaEnd(=now)。
      //      这条只在"缩小"方向天然成立（clampViewStart 把想探到"未来"的部分
      //      砍掉了，跟锚点在哪儿无关），"放大"方向几乎不可能精确命中。
      //   ② nearLiveEdge——光标指向的时间点（tCursor）离 now 足够近（结果
      //      跨度 nextSpan 的 10%，至少半个 MIN_SPAN）。这条专门补"放大"方向：
      //      锚点贴着最右侧缩放时，nextT1 离 now 的差距是跨度的函数（差几像素
      //      在大跨度下换算成分钟甚至小时级的缺口），用结果的时间差做判据会
      //      时紧时松，改用"光标本身指向的点够不够新"、且门槛跟着跨度走，
      //      才能在任意缩放层级下都对应同一块屏幕区域。
      // 两条都要求 AND 上 wasLive（手势开始时 viewStart 是不是已经是 null）——
      // 否则会出另一种错：用户已经拖动取景框手动定位到某段历史（viewStart 是
      // 具体值），这时候如果缩放凑巧也让结果落在 now 附近，不该被这个巧合
      // "悄悄拉回直播"，那是在替用户做他没做过的决定。wasLive 是手势开始那
      // 一刻的快照（session.base 里），不是缩放中途会变的东西，用它做门槛正确。
      //
      // 都不满足时（比如锚点在时间轴中段，缩放进了一段明确的历史切片）冻结
      // 才是对的——用户缩放进了一段过去，视图不该在他松手后悄悄自己往前滑走。
      //
      // 含未来时（futureOn）换一条判据：跟随位置不再是右边缘而是「现在落在 65% 处」，
      // 右边缘本来就远在未来，上面两条都不适用。看结果偏离跟随位置多少，偏得少才继续算跟随
      // （偏得多还硬收回去，松手时画面会明显往回跳）。
      const { t0: nextT0, span: nextSpan, tCursor } = session.current
      const nextT1 = nextT0 + nextSpan
      const { pano: basePano, now: baseNow } = session.base
      const clampBound = nextT1 >= basePano.end - LIVE_EDGE_EPSILON_MS
      const nearLiveWindow = Math.max(NEAR_LIVE_MIN_MS, nextSpan * NEAR_LIVE_FRACTION)
      const nearLiveEdge = basePano.end - tCursor <= nearLiveWindow
      const stillLive = session.base.wasLive &&
        (session.base.futureOn ? nearLiveStart(nextT0, baseNow, nextSpan, basePano) : clampBound || nearLiveEdge)
      moveView(stillLive ? null : nextT0)
    }

    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return // 不是缩放（双指滑动/普通滚轮）：交给浏览器原生垂直滚动
      e.preventDefault() // 挡掉浏览器自己的页面缩放/后退前进手势
      if (dragging || planBusy !== null) return // 鼠标拖拽平移 / 拖日程进行中：这一格滚轮让路，不跟它抢

      let session = zoomSessionRef.current
      if (!session) {
        // 新手势的第一个 tick：量一次基准几何、缓存要一起变换的元素。
        const axisEl = plotRef.current?.querySelector<HTMLElement>('.gantt-axis')
        if (!plotRef.current || !axisEl) return
        const rect = axisEl.getBoundingClientRect()
        if (rect.width <= 0) return // 量不到宽度（比如这一帧还没铺满）：这次先放弃
        const els = Array.from(
          plotRef.current.querySelectorAll<HTMLElement>('.gantt-axis, .gantt-lanes')
        )
        // 手势开始前把浮层清空，理由同 beginDrag：条会在静止的光标下面缩放/滑动，
        // 挂着的浮层会变成一个跟内容脱节的"幽灵浮层"。
        cancelHide()
        setHover(null)
        session = {
          base: {
            t0,
            span,
            leftPx: rect.left,
            widthPx: rect.width,
            els,
            pano,
            now,
            futureOn,
            wasLive: live
          },
          // tCursor 这里随便填一个合法值就行——本次 tick 走到下面会立刻按
          // 真实公式重算并覆盖，这个初值不会被读到任何计算里。
          current: { t0, span, tCursor: t0 }
        }
        zoomSessionRef.current = session
        setZooming(true)
      }

      const { base } = session
      const cur = session.current

      // deltaMode：0=像素（Chromium 常态）、1=行、2=页——同 CanvasStage.tsx
      // 150-172 行那段缩放手柄，不折算的话行/页模式下步长会小得动不了。
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1)
      // **鼠标滚轮和触控板必须分开处理**——原因和数值全部照抄 CanvasStage.tsx
      // 那段注释，这里不重复整套推导：Windows 鼠标滚轮一格就是 100~120，按触控板
      // 那套 `1-dy*0.01` 的连续小量公式会直接把 factor 拉到 0 或负数，表现成
      // "轻轻一滚，一步到底"。判据是单次跨度 ≥40（触控板再快也是连续小步）。
      const byWheel = Math.abs(dy) >= 40
      const factor = byWheel
        ? dy > 0
          ? 1 / 1.12 // 滚轮：每格固定 ±12%，跟 dy 具体是 100 还是 120 无关
          : 1.12
        : Math.exp(-dy * 0.01) // 触控板：小量下手感连续，且永远为正
      // factor 是"画面放大倍率"的语言（>1=放大）；span 是"看多久"，跟放大倍率
      // 成反比——放大即看得更细即 span 变小，所以是除不是乘。
      const nextSpan = Math.min(maxSpan(base.futureOn), Math.max(MIN_SPAN, cur.span / factor))

      // 锚点：光标在（不会变的）基准几何里的相对位置，据此换算出光标当前指向的
      // 时间点，缩放后要让同一个时间点仍然落在这个相对位置上。夹到 [0,1] 防御
      // 光标碰巧落在轴外（比如行名列、纵向滚动条）时的越界外推。
      const f = Math.min(1, Math.max(0, (e.clientX - base.leftPx) / base.widthPx))
      const tCursor = cur.t0 + f * cur.span
      const rawT0 = tCursor - f * nextSpan
      const nextT0 = clampStart(rawT0, base.pano, nextSpan)

      // tCursor 也存进去——commitZoom 要用它判断"光标指向的这个时间点离 now
      // 够不够近"（见 NEAR_LIVE_FRACTION 的注释），不是这里算完就扔。
      session.current = { t0: nextT0, span: nextSpan, tCursor }

      // 内容预览：把 .gantt-axis/.gantt-lanes 当一整块刚性图层做"绕锚点缩放"——
      // 数学上等价于先按锚点位移再整体缩放，具体推导见 GanttStage 顶部这次改动
      // 的设计记录（task-17 报告）；这里只留结论：k 是相对手势起点的累计缩放倍率，
      // txPx 是配套的位移，两者一起用能保证锚点时间在缩放前后屏幕位置不变。
      const k = base.span / nextSpan
      const txPx = ((base.t0 - nextT0) / nextSpan) * base.widthPx
      for (const node of base.els) {
        node.style.transform = `translateX(${txPx}px) scaleX(${k})`
      }
      // 导航带取景框同步：宽度和位置都要跟着连续变，不能等提交才跳一下。
      navRef.current?.previewZoom(nextT0, nextSpan)

      if (zoomTimerRef.current !== null) window.clearTimeout(zoomTimerRef.current)
      zoomTimerRef.current = window.setTimeout(() => {
        zoomTimerRef.current = null
        commitZoom()
      }, ZOOM_COMMIT_IDLE_MS)
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [t0, span, pano, now, futureOn, dragging, planBusy, live])

  // ── 日程的操作（数据在 planStore，拖动在 plans/planDrag.ts，这里只接线）──────────

  const barOf = (id: string): HTMLElement | null =>
    plotRef.current?.querySelector<HTMLElement>(`[data-plan-id="${CSS.escape(id)}"]`) ?? null
  /** 这次提交画完之后焦点放到哪条上：条可能换了行（React 重新挂载）、浮层可能刚摘掉，焦点会掉到 body。
   *  没有这条就放到「新建日程」。焦点在别处就不抢（force 除外）。
   *  用 layout effect 不用 rAF：连按方向键时下一下按键可能赶在 rAF 前面，落到 body 上就没人接了 */
  const focusNext = useRef<{ id: string; force: boolean } | null>(null)
  useLayoutEffect(() => {
    const f = focusNext.current
    if (!f) return
    focusNext.current = null
    if (!f.force && document.activeElement !== document.body && document.activeElement !== null) return
    ;(barOf(f.id) ?? newPlanRef.current)?.focus({ preventScroll: true })
  })
  const focusOn = (id: string, force = false): void => { focusNext.current = { id, force } }
  /** 是键盘按下的吗。鼠标点的就别把焦点塞到条上：接着误按一下 Delete 就删了它 */
  const byKeyboard = (): boolean => document.activeElement?.matches(':focus-visible') === true
  /** 写盘回执到的时候：界面还在不在、是不是又开了另一条 */
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  const editingNow = useRef(editing)
  editingNow.current = editing
  const closeHover = (): void => { cancelHide(); setHover(null) }

  const changeLayer = (next: GanttLayer): void => {
    closeHover()
    setLayerWanted(next)
    try { localStorage.setItem(LAYER_KEY, next) } catch { /* 只影响下次打开 */ }
  }

  const openEditor = (plan: GanttPlan, el: HTMLElement): void => {
    closeHover()
    setEditing({ plan, isNew: false, before: plan, rect: rectIn(el, rootRef.current) })
  }

  /** 新建：先画出一条草稿，再开编辑。草稿不落盘，取消就没了 */
  const startNew = (projectId: string, r: NewRange): void => {
    const project = allProjects.find((p) => p.id === projectId)
    if (!project || planStore.broken) return
    closeHover()
    parked.current = null // 就在眼前这个窗口里建，别一含未来就跳回以前停的地方
    // 草稿不在眼前的窗口里（停在历史、或排得很远）：把窗口挪到看得见它。按「已经含未来」的窗口判断 ——
    // 第一条日程画出来的这一帧，时间轴正好从「只有过去」变成「含未来」
    const pano2 = panoramaOf(now, true, Math.max(lastPlanEnd ?? -Infinity, r.endAt))
    const v = resolveView({ viewStart: live ? null : viewAt, span: spanWanted, now, futureOn: true, pano: pano2 })
    const hidden = r.endAt <= v.t0 || r.startAt >= v.t1 - v.span * 0.02
    setEditing({
      plan: { id: `gp-${crypto.randomUUID()}`, projectId, projectPath: project.path, title: '', ...r, createdAt: 0, updatedAt: 0 },
      isNew: true,
      before: null,
      rect: null,
      ...(hidden ? { viewStart: clampStart(r.startAt - v.span * 0.4, pano2, v.span) } : {})
    })
  }
  // 草稿画出来之后才量得到它在哪（浮层钉在那个位置）
  useLayoutEffect(() => {
    if (!editing || editing.rect) return
    const el = barOf(editing.plan.id) ?? newPlanRef.current
    if (el) setEditing((e) => (e && !e.rect ? { ...e, rect: rectIn(el, rootRef.current) } : e))
  })

  const newPlan = (): void => {
    const pid = projects.some((p) => p.id === activeProjectId) ? activeProjectId : projects[0]?.id
    if (pid) startNew(pid, defaultRange(Date.now(), span))
  }

  const previewEdit = (patch: PlanPatch): void => setEditing((e) => {
    if (!e) return e
    const { allDay, ...rest } = patch
    const plan: GanttPlan = { ...e.plan, ...rest }
    if (allDay === true) plan.allDay = true
    else if (allDay === false) delete plan.allDay
    return { ...e, plan }
  })
  /** 落盘都走这里：路径快照顺手换成项目现在的路径（项目改过名 / 搬过家，移除再加回时靠它接上）；
   *  存下了但图上画不出来的（90 天以后、7 天以前），提示里说明白，别让人以为没存上 */
  const savePlan = (p: GanttPlan, opts: SaveOpts & { toast: string }): Promise<boolean> => {
    const path = allProjects.find((x) => x.id === p.projectId)?.path
    const off = offChart(p, now)
    const note = off ? tr(off === 'far' ? 'gantt.plan.toast.far' : 'gantt.plan.toast.old', { n: (off === 'far' ? FUTURE_MAX_MS : PANORAMA_MS) / DAY_MS }) : ''
    // 按提示条上的「撤销」之后焦点会掉到 body：放回那条上（撤销新建就没有这条了，放到「新建日程」）
    const o = { ...opts, undone: () => { opts.undone?.(); if (byKeyboard()) focusOn(p.id, true) } }
    return planStore.save(path ? { ...p, projectPath: path } : p, note ? { ...o, toast: `${opts.toast} · ${note}` } : o)
  }
  /** 待办拖到时间线上：指着哪天几点就排到那儿。时间轴还不含未来（一条日程都没有）时指不到以后，排到下一个整点 */
  const scheduleTodo = (x: number, y: number, d: DockTodo): DropTarget | null => {
    const lanes = document.elementFromPoint(x, y)?.closest<HTMLElement>('.gantt-lanes[data-project]'), project = projects.find((p) => p.id === lanes?.dataset.project)
    if (!lanes || !project || planStore.broken) return null
    const box = lanes.getBoundingClientRect()
    const r = futureOn ? rangeAt(t0 + ((x - box.left) / box.width) * span, span) : defaultRange(now, span)
    const left = Math.max(0, pct(r.startAt)), right = Math.min(100, pct(r.endAt))
    return {
      ...(futureOn && right > left ? { zone: { left: box.left + (left / 100) * box.width, top: box.top + 6, width: Math.max(((right - left) / 100) * box.width, 12), height: 24 } } : { el: lanes.closest('.gantt-row') }),
      say: tr('gantt.track.schedule', { range: planText(r).range }),
      run: () => {
        const title = todoText(d.item).split('\n')[0].slice(0, PLAN_LIMITS.title), note = d.item.title.trim() ? d.item.body?.trim() : ''
        if (layerWanted === 'records') changeLayer('all')
        void savePlan({ id: `gp-${crypto.randomUUID()}`, projectId: project.id, projectPath: project.path, title, ...(note ? { note } : {}), ...r, createdAt: 0, updatedAt: 0 },
          { toast: tr('gantt.plan.toast.created', { title }), before: null, undone: () => placeTodo(d, false) }).then((ok) => {
            if (!ok) return
            placeTodo(d, true)
            if (!futureOn) moveView(null) // 第一条日程才让时间轴长出未来：回到现在，看得见刚排的
          })
      }
    }
  }
  const dragCtx: DragCtx = { chats, pathOf, scrollers: () => [scrollRef.current], extra: (x, y, { todo }) => (todo ? scheduleTodo(x, y, todo) : null) }
  /** 标题被清空：新建当没建；改已有的保留原标题（别的改动照存） */
  const withTitle = (p: GanttPlan, before: GanttPlan | null): GanttPlan => (p.title ? p : { ...p, title: before?.title ?? '' })
  const commitEdit = (edited: GanttPlan, how: CommitHow): void => {
    const e = editing
    setEditing(null)
    if (!e) return
    focusOn(e.plan.id, how === 'tab') // Tab 走出来的强制放：浏览器会从条接着往后走，不会甩到页面开头
    const p = withTitle(edited, e.before)
    if (!p.title || (e.before && samePlan(p, e.before))) return
    const was = { viewStart, layer: layerWanted }
    if (e.viewStart !== undefined) setViewStart(e.viewStart)
    if (e.isNew && layerWanted === 'records') changeLayer('all')
    void savePlan(p, {
      ...(e.before
        ? { toast: tr('gantt.plan.toast.saved', { title: p.title }), before: e.before }
        : { toast: tr('gantt.plan.toast.created', { title: p.title }), before: null }),
      // 没存上：窗口和图层退回原样，写的内容摆回来，别让一段备注就这么没了。
      // 界面已经切走、或又开了另一条：摆不回来，失败就靠提示上的「重试」
      putBack: () => {
        if (gone.current) return false
        if (e.viewStart !== undefined) setViewStart((v) => (v === e.viewStart ? was.viewStart : v))
        if (e.isNew && was.layer === 'records') changeLayer('records')
        if (editingNow.current) return false
        const at = document.activeElement
        setEditing({ ...e, plan: p, failed: { keepFocus: !!at && at !== document.body && !rootRef.current?.contains(at) } })
        return true
      }
    })
  }
  const cancelEdit = (): void => {
    const e = editing
    setEditing(null)
    if (e) focusOn(e.plan.id)
  }

  const setDone = (plan: GanttPlan, before: GanttPlan): void => {
    const { doneAt, ...rest } = plan
    const next: GanttPlan = doneAt === undefined ? { ...plan, doneAt: Date.now() } : rest
    void savePlan(next, {
      toast: tr(doneAt === undefined ? 'gantt.plan.toast.done' : 'gantt.plan.toast.undone', { title: plan.title }),
      before
    })
  }
  const removePlan = (plan: GanttPlan, byKey: boolean): void => {
    planDragCleanup.current?.() // 按住了还没拖动就按 Delete：不收掉的话松手会打开一条已经删了的
    closeHover()
    setEditing(null)
    if (byKey) { // 焦点交给相邻的一条，能接着按
      const bars = [...(plotRef.current?.querySelectorAll<HTMLElement>('[data-plan-id]') ?? [])]
      const i = bars.findIndex((b) => b.dataset.planId === plan.id)
      focusOn((bars[i + 1] ?? bars[i - 1])?.dataset.planId ?? '')
    }
    void planStore.remove(plan, {
      toast: (batch) => batch.length > 1 ? tr('gantt.plan.toast.deletedN', { n: batch.length }) : tr('gantt.plan.toast.deleted', { title: plan.title }),
      undone: () => { if (byKeyboard()) focusOn(plan.id, true) }
    })
  }
  /** merge：键盘连按合并成一次撤销 */
  const movePlan = (plan: GanttPlan, r: Range, merge?: string): void => {
    const next: GanttPlan = { ...plan, ...r }
    void savePlan(next, { toast: tr('gantt.plan.toast.moved', { title: plan.title, range: planText(next).range }), before: plan, ...(merge ? { merge } : {}) })
    focusOn(plan.id)
  }

  const tipText = (r: Range & { allDay?: true }): string => { const x = planText(r); return `${x.range} · ${x.dur}` }
  /** 拖日程的开始和结束 */
  const planDragging = (id: string) => (on: boolean, at?: Point): void => {
    setPlanBusy(on ? id : null)
    if (!on) releasedAt.current = at ?? null
  }
  const onPlanBarDown = (e: React.MouseEvent<HTMLElement>, plan: GanttPlan, mode: DragMode): void => {
    e.preventDefault() // 别选中文字；焦点自己放
    const bar = e.currentTarget
    bar.focus({ preventScroll: true })
    cancelZoomSession()
    closeHover()
    if (planStore.broken) return
    planDragCleanup.current?.()
    planDragCleanup.current = dragBar({
      startX: e.clientX,
      plan,
      mode,
      bar,
      view: { t0, span },
      bands: () => plotRef.current?.querySelectorAll<HTMLElement>(`.gantt-proj[data-project="${CSS.escape(plan.projectId)}"]`) ?? [],
      text: (r) => tipText({ ...r, ...(plan.allDay ? { allDay: true as const } : {}) }),
      limit: (r) => keepOnChart(plan, r, now, stepOf(plan, span)),
      onActive: planDragging(plan.id),
      onClick: () => openEditor(plan, bar),
      onCommit: (r) => movePlan(plan, r)
    })
  }
  const onPlanLaneDown = (e: React.MouseEvent<HTMLElement>, projectId: string): void => {
    if (e.button !== 0) return
    e.preventDefault()
    cancelZoomSession()
    closeHover()
    if (planStore.broken) return
    planDragCleanup.current?.()
    planDragCleanup.current = drawBar({
      startX: e.clientX,
      lane: e.currentTarget,
      view: { t0, span },
      label: tr('gantt.plan.untitled'),
      text: tipText,
      onActive: planDragging('draw'),
      onCommit: (r) => startNew(projectId, r)
    })
  }
  const onPlanKey = (e: React.KeyboardEvent<HTMLElement>, plan: GanttPlan): void => {
    if (planStore.broken || editing || planBusy !== null) return
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (dir && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      const r = keepOnChart(plan, nudgePlan(plan, dir, e.shiftKey, span), now, stepOf(plan, span))
      if (r.startAt === plan.startAt && r.endAt === plan.endAt) return
      movePlan(plan, r, `key:${plan.id}`)
      // 挪出眼前的窗口了：窗口跟过去，不然条和焦点一起没了
      if (r.endAt <= t0 || r.startAt >= t1) moveView(clampStart(r.startAt - span * 0.4, pano, span))
    } else if (e.key === 'Enter' || e.key === ' ') {  // ime-allow: 日程条（role=button）的键盘激活，焦点不在文本输入框
      e.preventDefault()
      openEditor(plan, e.currentTarget)
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removePlan(plan, true)
    }
  }
  /** 双击项目行的空白：在那个时间建一条。条、日程、菱形上的双击不算 */
  const handleStageDoubleClick = (e: React.MouseEvent): void => {
    const target = e.target as HTMLElement
    if (target.closest('.gantt-bar, .gantt-plan, .gantt-dia')) return
    const lanes = target.closest<HTMLElement>('.gantt-lanes[data-project]')
    const pid = lanes?.dataset.project
    if (!lanes || !pid) return
    const r = lanes.getBoundingClientRect()
    if (r.width > 0) startNew(pid, rangeAt(t0 + ((e.clientX - r.left) / r.width) * span, span))
  }

  // ── 画 ──────────────────────────────────────────────────────────────────

  const nowPct = pct(now)
  const nowIn = futureOn && now >= t0 && now <= t1
  const hoverPlan = hover?.planId ? plans.find((p) => p.id === hover.planId) : undefined
  /** 时段要投到记录行上的那条：拖着的 > 悬停的 > 正在编辑的 */
  const projPlan = showPlans ? plans.find((p) => p.id === (planBusy ?? hover?.planId ?? editing?.plan.id)) : undefined

  /** 一行的底：刻度线；含未来时再加未来那半边的底色、「现在」线、悬停日程的时段投影 */
  const renderBackdrop = (projectId: string): JSX.Element => {
    const l = projPlan ? Math.max(0, pct(projPlan.startAt)) : 0
    const r = projPlan ? Math.min(100, pct(projPlan.endAt)) : 0
    return (
      <>
        {ticks.map((t) => (
          <div key={t} className="gantt-vline" style={{ left: pct(t) + '%' }} />
        ))}
        {futureOn && now < t1 && <div className="gantt-future" style={{ left: Math.max(0, nowPct) + '%' }} />}
        {nowIn && <div className="gantt-now" style={{ left: nowPct + '%' }} />}
        {projPlan?.projectId === projectId && r > l && (
          <div className="gantt-proj" data-project={projectId} style={{ left: l + '%', width: r - l + '%' }} />
        )}
      </>
    )
  }
  const renderPlanLanes = (projectId: string): JSX.Element | null => {
    const rows = planRows.get(projectId)
    return rows ? (
      <PlanLanes
        rows={rows}
        projectId={projectId}
        now={now}
        activeId={editing?.plan.id ?? null}
        draftId={editing?.isNew ? editing.plan.id : null}
        onBarDown={onPlanBarDown}
        onLaneDown={onPlanLaneDown}
        onHover={(plan, e) => showHover({ planId: plan.id }, e)}
        onLeave={scheduleHide}
        onKey={onPlanKey}
      />
    ) : null
  }

  /** 一行里"刻度网格 + 分层的条"那一整块。改造前只有一处调用点（每项目一行），
   *  现在要在三处复用同样的渲染：单终端项目的整行、多终端项目折叠态的合并行、
   *  展开态每条终端子行——抽出来是因为三份字面复制的 JSX 会让"改一处漏两处"
   *  从抽象风险变成具体会发生的事。喂给它的任务集合不同，渲染逻辑完全一样，
   *  逐条任务的定位/配色/hover/点击跳转都不变。
   *  withPlans：这是不是项目的第一行 —— 日程只画在第一行里、记录上方。 */
  const renderLanes = (projectId: string, rowTasks: GanttTask[], withPlans = true, chat?: BoardChat): JSX.Element => {
    const layers = layerTasks(rowTasks, now)
    const planLanes = withPlans ? renderPlanLanes(projectId) : null
    return (
      <div className={`gantt-lanes${!planLanes && layers.length === 0 ? ' is-bare' : ''}`} data-project={projectId}>
        {renderBackdrop(projectId)}
        {planLanes}
        {layers.map((ln, li) => (
          <div className="gantt-lane" key={li}>
            {/* 凹轨：从这段对话第一次动到最后一次停，中间空着的也看得出是同一段 */}
            {!withPlans && (() => {
              const l = Math.max(pct(Math.min(...ln.map((t) => t.startAt))), 0), r = Math.min(pct(Math.max(...ln.map((t) => taskDisplayEnd(t, now)))), 100)
              return <i className="gantt-groove" style={{ left: l + '%', width: `max(${MIN_BAR_PX}px, ${r - l}%)` }} />
            })()}
            {ln.map((t) => {
              const s = Math.max(t.startAt, t0)
              const e = Math.min(taskDisplayEnd(t, now), t1)
              const left = pct(s)
              const w = Math.max(pct(e) - left, 0)
              const state = t.aborted ? 'aborted' : t.endAt === null ? 'running' : 'done'
              const wide = (w / 100) * 900 > LABEL_INSIDE_MIN_PX
              const label = t.prompt.slice(0, 10)
              return (
                <div
                  key={t.id}
                  className={`gantt-bar ${state}${wide ? ' wide' : ''}`}
                  style={{ left: left + '%', width: `max(${MIN_BAR_PX}px, ${w}%)` }}
                  onMouseEnter={(ev) => showHover({ t }, ev)}
                  onMouseLeave={scheduleHide}
                  data-keep-open=""
                  onClick={() => jump(t, chat)}
                  onContextMenu={(ev) => {
                    ev.preventDefault()
                    ev.stopPropagation()
                    // 右键即将开菜单：hover 浮层立刻清掉，不走宽限期——理由同
                    // beginDrag 顶部那句，菜单和浮层不能同时占着同一块视觉区域
                    // 打架（右键这条任务时，它自己的 hover 浮层很可能正开着）。
                    cancelHide()
                    setHover(null)
                    setCtxMenu({ x: ev.clientX, y: ev.clientY, task: t })
                  }}
                >
                  {state === 'aborted' && (
                    <svg
                      className="gantt-abort-ico"
                      viewBox="0 0 24 24"
                      width="10"
                      height="10"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                    >
                      <path d="M12 8v5M12 16.5v.5" />
                      <circle cx="12" cy="12" r="9" />
                    </svg>
                  )}
                  <span className="gantt-bar-label">{label}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    )
  }

  /** 阶段条（项目模式）。一根条 = 一个工作阶段，标签写「N 条 · 时长」。
   *  不复用 renderLanes：那个按 GanttTask 定位、配色按 running/aborted 分，
   *  阶段的三种状态（在跑 / 有强杀 / 正常）跟它对不上，硬塞进去要在里面
   *  拉两条并行分支，不如各画各的。 */
  const renderPhaseLanes = (projectId: string, phases: Phase[]): JSX.Element => (
    <div className="gantt-lanes" data-project={projectId}>
      {renderBackdrop(projectId)}
      {renderPlanLanes(projectId)}
      {phases.length > 0 && <div className="gantt-lane">
        {phases.map((ph) => {
          const s0 = Math.max(ph.startAt, t0)
          const e0 = Math.min(ph.endAt, t1)
          const left = pct(s0)
          const w = Math.max(pct(e0) - left, 0)
          const state = ph.running ? 'running' : ph.hasAborted ? 'aborted' : 'done'
          const wide = (w / 100) * 900 > LABEL_INSIDE_MIN_PX
          return (
            <div
              key={ph.id}
              className={`gantt-bar phase ${state}${wide ? ' wide' : ''}`}
              style={{ left: left + '%', width: `max(${MIN_BAR_PX}px, ${w}%)` }}
              onMouseEnter={(ev) => showHover({ ph }, ev)}
              onMouseLeave={scheduleHide}
              // 一个阶段对应十几条记录，跳哪一条？**跳段内最后一条** ——
              // 最接近「从上次停下的地方接着干」。
              data-keep-open=""
              onClick={() => jump(ph.tasks[ph.tasks.length - 1])}
            >
              <span className="gantt-bar-label">
                {tr('gantt.phaseCount', { n: ph.tasks.length })} · {fmtDur(ph.endAt - ph.startAt)}
              </span>
            </div>
          )
        })}
      </div>}
    </div>
  )

  /** 里程碑（里程碑模式）：阶段画成淡带，**每个 commit 插一枚菱形**，打了 tag 的大一号。
   *
   *  2026-09-05 之前是每次发送/返回各插一枚——但回复内容从来没存过（终端输出不落盘，
   *  AI 对话的 Turn 没时间戳），那些菱形只有时间点没有意义。commit 天然是「功能落地」
   *  的时间点，还自带 subject。**版本号不是每个项目都有**：按纯 commit 画，有 tag 才加粗，
   *  没仓库的项目这一行就只有淡带、没菱形，如实空着。判断层在 commitMarks.ts。 */
  const renderMilestoneLanes = (projectId: string, phases: Phase[]): JSX.Element => (
    <div className="gantt-lanes" data-project={projectId}>
      {renderBackdrop(projectId)}
      {renderPlanLanes(projectId)}
      {phases.length > 0 && <div className="gantt-lane">
        {phases.map((ph) => {
          const left = pct(Math.max(ph.startAt, t0))
          const w = Math.max(pct(Math.min(ph.endAt, t1)) - left, 0)
          return (
            <div
              key={ph.id}
              className="gantt-band"
              style={{ left: left + '%', width: `max(${MIN_BAR_PX}px, ${w}%)` }}
              onMouseEnter={(ev) => showHover({ ph }, ev)}
              onMouseLeave={scheduleHide}
            />
          )
        })}
        {commitMarks(commitsByProject.get(projectId) ?? [], t0, t1).map((c) => (
          <div
            key={c.hash}
            className={`gantt-dia commit${c.isVersion ? ' version' : ''}`}
            style={{ left: pct(c.at) + '%' }}
            title={c.tags.length ? c.tags.join(' · ') : undefined}
            onMouseEnter={(ev) => showHover({ c }, ev)}
            onMouseLeave={scheduleHide}
          />
        ))}
      </div>}
    </div>
  )

  /** 一行画什么，三种模式在这里分岔。项目模式和里程碑模式都是「一个项目一行」，
   *  不再有终端子行和折叠头 —— 阶段本来就是把终端和 AI 对话合流之后的结果，
   *  再按终端拆开等于把刚合起来的又拆散。 */
  const renderPhaseRow = (projectId: string): JSX.Element => {
    const phases = showRecords ? visiblePhases.get(projectId) ?? [] : []
    return ganttViewMode === 'milestone'
      ? renderMilestoneLanes(projectId, phases)
      : renderPhaseLanes(projectId, phases)
  }

  return (
    <div className="gantt" ref={rootRef} data-view={ganttViewMode} data-board-stage="" data-wins={wins.length || undefined} {...clickAway}>
     <div className="board-main">
      <div className="gantt-head">
        <div className="gantt-title">
          {rangeLabel} ·{' '}
          {ganttViewMode === 'session'
            ? tr('gantt.title.session')
            : ganttViewMode === 'project'
              ? tr('gantt.title.project')
              : tr('gantt.title.milestone')}
          {futureOn && ' · ' + tr('gantt.titlePlans')}
        </div>
        {futureOn && !live && (
          <button type="button" className="ui-btn ui-btn--sm" data-gantt-now onClick={() => moveView(null)}>{tr('gantt.backToNow')}</button>
        )}
        <button
          ref={newPlanRef}
          type="button"
          className="ui-btn ui-btn--sm"
          data-gantt-new-plan
          data-tip={projects.length ? tr('gantt.plan.newTip') : tr('gantt.plan.newNoProject')}
          disabled={!projects.length || planStore.broken}
          onClick={newPlan}
        >
          <PlusIcon size={12} />
          {tr('gantt.plan.new')}
        </button>
      </div>
      <div className="gantt-tools">
        {/* 主区画什么。跟跨度切换用同一套 .gantt-span-toggle 外观 ——
            它们都是「同一张图的不同看法」，长得一样才不会被当成两类东西。 */}
        {multiSpace && (
          <div className="sp-seg">
            <button className={scope.kind === 'current' ? 'on' : ''} onClick={() => setScope({ kind: 'current' })}>{tr('spaces.thisSpace')}</button>
            <button className={scope.kind === 'all' ? 'on' : ''} onClick={() => setScope({ kind: 'all' })}>{tr('spaces.allSpaces')}</button>
            <button ref={pickRef} className={scope.kind === 'pick' ? 'on' : ''} onClick={() => setPickOpen((v) => !v)}>{tr('spaces.pickSpaces')}</button>
          </div>
        )}
        {multiSpace && pickOpen && createPortal(
          <PopExit><SpacePickMenu anchor={pickRef} selected={scopeIds} onChange={(ids) => setScope({ kind: 'pick', ids })} onClose={() => setPickOpen(false)} /></PopExit>,
          document.body
        )}
        <div className="gantt-span-toggle">
          {VIEW_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              className={ganttViewMode === opt.key ? 'active' : ''}
              data-tip={tr(opt.tipKey)}
              onClick={() => setGanttViewMode(opt.key)}
            >
              {tr(opt.labelKey)}
            </button>
          ))}
        </div>
        <div className="gantt-span-toggle">
          {SPAN_OPTIONS.filter((opt) => opt.ms <= maxSpan(futureOn)).map((opt) => (
            <button
              key={opt.key}
              className={span === opt.ms ? 'active' : ''}
              onClick={() => changeSpan(opt.ms)}
            >
              {tr(opt.labelKey)}
            </button>
          ))}
        </div>
        {/* 有日程才有得选。两个小样（虚线框 / 实心块）就是图例，不另放一行说明 */}
        {hasPlans && (
          <div className="gantt-span-toggle" role="group" aria-label={tr('gantt.layer.label')} data-gantt-layer>
            {LAYER_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                className={layer === opt.key ? 'active' : ''}
                data-value={opt.key}
                aria-pressed={layer === opt.key}
                data-tip={tr(opt.tipKey)}
                onClick={() => changeLayer(opt.key)}
              >
                {opt.key !== 'all' && <i className={`gantt-layer-mark ${opt.key}`} aria-hidden="true" />}
                {tr(opt.labelKey)}
              </button>
            ))}
          </div>
        )}
        <span className="gantt-tools-grow" />
        {/* 用户自行删除错误数据（2026-08-08 新需求）：批量清理的两个入口，2026-11-25 收进「⋯」。
            「清空这段」复用当前已经在看的时间窗——不用另外造一个选日期的
            UI，用户拖导航带选到想清的那段，点一下就是清那段。 */}
        <GanttMoreMenu
          showAborted={showAborted}
          onShowAborted={(enabled) => {
            setShowAborted(enabled)
            setHover(null)
            setCtxMenu(null)
            try { localStorage.setItem('gantt-show-aborted', String(enabled)) } catch { /* session-only fallback */ }
          }}
          inViewCount={inViewCount}
          totalCount={tasks.length}
          onClearRange={clearRange}
          onClearAll={clearAll}
        />
      </div>
      <div
        className={`gantt-scroll${dragging ? ' dragging' : ''}${zooming ? ' zooming' : ''}`}
        ref={scrollRef}
        onMouseDown={handleStageMouseDown}
        onDoubleClick={handleStageDoubleClick}
      >
        <div className={`gantt-grid${span > 3 * DAY_MS ? ' is-long' : ''}`} ref={plotRef}>
          <div className="gantt-axis" ref={axisRef}>
            {ticks.map((t, i) => {
              const day = futureOn && isDayStart(t)
              if (futureOn && tickStepMs >= DAY_MS && i % dayTickEvery(span, axisW) !== 0) return null
              // 「现在」的胶囊压在刻度行上：离它太近的刻度让位；标签伸出右缘会被裁掉半截，也不写
              if (nowIn && (Math.abs(pct(t) - nowPct) / 100) * axisW < (day ? 66 : 50)) return null
              if (futureOn && (pct(t) / 100) * axisW > axisW - (day ? 32 : 18)) return null
              return (
                <div key={t} className={`gantt-tick${day ? ' day' : ''}`} style={{ left: pct(t) + '%' }}>
                  <span>{day ? dayLabel(t, lang) : hhmm(t)}</span>
                </div>
              )
            })}
            {nowIn && <div className="gantt-now-pill" style={{ left: nowPct + '%' }}>{tr('gantt.now', { time: hhmm(now) })}</div>}
          </div>
          {rows.length === 0 && (
            <div className="gantt-empty">
              {tr(layer === 'plans' ? 'gantt.plan.empty' : futureOn ? 'gantt.emptyBoth' : 'gantt.empty')}
            </div>
          )}
          {orderedRows.map((p, idx) => {
            const sid = grouped ? spaceOfProject(p, spaces) : ''
            const first = grouped && (idx === 0 || spaceOfProject(orderedRows[idx - 1], spaces) !== sid)
            const folded = grouped && foldedSpaces.has(sid)
            let head: JSX.Element | null = null
            if (first) {
              const space = spaces.find((s) => s.id === sid)!
              const count = orderedRows.filter((q) => spaceOfProject(q, spaces) === sid).length
              const running = spaceTally.get(sid)?.running ?? 0
              head = (
                <div className="gantt-space-row" key={'sp-' + sid} role="button" tabIndex={0}
                  onClick={() => toggleSpaceFold(sid)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return  // ime-allow: 行（role=button）的键盘激活，焦点不在文本输入框
                    e.preventDefault()
                    toggleSpaceFold(sid)
                  }}>
                  <span>{folded ? '▸' : '▾'}</span>
                  <i className="sp-swatch" style={{ background: space.color ?? 'var(--t-3)' }} />
                  <b>{spaceName(space)}</b>
                  <span>· {tr('spaces.gantt.groupMeta', { n: count })}{running ? ' · ' + tr('spaces.gantt.groupRunning', { n: running }) : ''}</span>
                </div>
              )
            }
            if (folded) return head
            const row = ((): JSX.Element => {
            // 阶段模式：一个项目就一行，直接返回，不进下面那套「按终端分行 +
            // 折叠头」的逻辑（那是会话模式独有的）
            if (phaseMode) {
              return (
                <div className="gantt-row" key={p.id}>
                  <div className="gantt-rowname" title={p.name}>
                    {p.name}
                  </div>
                  {renderPhaseRow(p.id)}
                </div>
              )
            }
            const tracks = tracksOf(p)
            const isCollapsed = collapsedGroups.has(p.id)
            return (
              <div className="gantt-group" key={p.id}>
                <div className="gantt-row gantt-group-hd">
                  <div
                    className="gantt-rowname gantt-group-toggle"
                    data-drop="project"
                    data-project={p.id}
                    aria-expanded={!isCollapsed}
                    title={tr('gantt.groupToggleTip', { name: p.name, n: tracks.length, action: tr(isCollapsed ? 'gantt.action.expand' : 'gantt.action.collapse') })}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleGroup(p.id)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return  // ime-allow: 行（role=button）的键盘激活，焦点不在文本输入框
                      e.preventDefault()
                      toggleGroup(p.id)
                    }}
                  >
                    <ChevronRightIcon size={12} className="board-chev" />
                    <span className="gantt-group-name">{p.name}</span>
                  </div>
                  {/* 折叠态：把这个项目全部终端的任务合并回一行——数学上等于
                      改造前"一项目一行"的老样子，折叠只是临时切回旧行为，
                      不丢信息（条还在，只是不再按终端分开摆）。这一行的
                      高度跟"只显示标题不显示条"是同一个高度预算，合并画条
                      纯粹是多出来的免费信息量，不占额外空间。 */}
                  {/* 展开态这一行原来是空的：日程就画在这儿，不多占高度。时间轴含未来时没有日程也画上底，
                      「现在」线和未来底色才上下连得起来。 */}
                  {renderLanes(p.id, isCollapsed ? (byProject.get(p.id) ?? []).flatMap((g) => g.view) : [])}
                </div>
                {!isCollapsed &&
                  tracks.map((r) => (
                    <div className="gantt-row gantt-subrow" key={r.key}>
                      <TrackName row={r} title={r.chat?.title ?? terminalLabel(r.groups[0], p.name)} look={look} opened={!!r.chat?.leafId && wins.includes(r.chat.leafId)}
                        onOpen={() => (r.chat ? openRow(r.chat) : jump(r.tasks[r.tasks.length - 1]))}
                        onGrab={(e, c) => { const src = e.currentTarget; beginBoardDrag(e, () => chatDrag(c, dragCtx, src)) }}
                        onKids={() => setOpenKeys(r.key)} />
                      {renderLanes(p.id, r.tasks, false, r.chat)}
                    </div>
                  ))}
              </div>
            )
            })()
            return head ? <Fragment key={p.id}>{head}{row}</Fragment> : row
          })}
          {quiet > 0 && <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm gantt-quiet" data-keep-open="" aria-expanded={showQuiet} onClick={() => setShowQuiet(!showQuiet)}>
            {showQuiet ? tr('gantt.track.quietHide') : tr('board.quiet.show', { n: quiet })}
          </button>}
        </div>
      </div>
      <GanttNavigator
        ref={navRef}
        tasks={showRecords ? safeTasks : NO_TASKS}
        plans={futureOn ? plans : NO_PLANS}
        now={now}
        pano={pano}
        futureOn={futureOn}
        span={span}
        t0={t0}
        dragging={dragging || zooming}
        onDragStart={beginDrag}
        onDragPreview={previewDrag}
        onCommit={commitView}
        onDragEnd={endDrag}
      />
      {!phaseMode && <TodoDock spaceIds={new Set(scopeIds)} onGrab={(e, d) => beginBoardDrag(e, () => todoDrag(d, dragCtx))} />}
     </div>
      {!wins.length && <div className="board-open" data-drop="open">{tr('board.drag.openHere')}</div>}
      <ChatDrawer chats={chats} pathOf={pathOf} onGrab={(e, c) => { const src = e.currentTarget; beginBoardDrag(e, () => chatDrag(c, dragCtx, src)) }} />
      {hover && (!hover.planId || hoverPlan) && (
        <div
          ref={popRef}
          className="gantt-pop"
          style={{
            transform: popPos ? `translate(${popPos.x}px, ${popPos.y}px)` : undefined,
            visibility: popPos ? 'visible' : 'hidden',
            // 内容比整个视口还高的极端情况兜底：这个上限要在测量宽高的这一帧就生效
            // （不能等 popPos 算完才加），否则下面 useLayoutEffect 量出来的
            // offsetHeight 还是没封顶的"虚高"，翻转判断会拿着假数据算错方向——
            // 具体的边界数学见下面 useLayoutEffect 里 `const h = ...` 那段注释。
            // 按 window.innerHeight 现算，静态 CSS 写不出这个值，所以放在内联样式
            // 而不是 gantt.css。
            maxHeight: Math.max(0, window.innerHeight - POP_MARGIN * 2) + 'px'
          }}
          onMouseEnter={cancelHide}
          onMouseLeave={scheduleHide}
        >
          {hoverPlan && (
            <PlanHover
              plan={hoverPlan}
              readOnly={planStore.broken}
              tasks={safeTasks}
              now={now}
              onToggleDone={() => setDone(hoverPlan, hoverPlan)}
              onRemove={() => removePlan(hoverPlan, false)}
            />
          )}
          {hover.c && (
            <>
              <div className="gantt-pop-time">
                {hhmm(hover.c.at)}
                {hover.c.tags.length > 0 && <span className="gantt-pop-tag">{hover.c.tags.join(' · ')}</span>}
              </div>
              <div className="gantt-pop-text">{hover.c.subject}</div>
              <div className="gantt-pop-meta">
                {tr('gantt.commitMeta', { author: hover.c.author, files: hover.c.files, hash: hover.c.hash.slice(0, 7) })}
              </div>
            </>
          )}
          {hover.t && (
          <>
          <div className="gantt-pop-hd">
            <div className="gantt-pop-time">
              {hhmm(hover.t.startAt)} → {hover.t.endAt ? hhmm(hover.t.endAt) : tr('gantt.running')}
              {hover.t.endAt && (
                <span className="gantt-pop-dur">{dur(hover.t.endAt - hover.t.startAt)}</span>
              )}
            </div>
            {/* 用户自行删除错误数据（2026-08-08 新需求）：单条删除入口。
                stopPropagation 不是必须的（.gantt-pop 自己没有 onClick），
                留着是防这块以后长出新的点击行为时被这颗按钮误连带触发。 */}
            <button
              className="gantt-pop-del ui-btn ui-btn--icon ui-btn--sm"
              data-tip={tr('gantt.deleteRecordTip')}
              onClick={(e) => {
                e.stopPropagation()
                // 回调里再判一次：hover.t 现在是可选字段（阶段浮层不带它），
                // 外层的 `hover.t &&` narrow 不进这个闭包
                if (hover.t) removeTask(hover.t)
              }}
            >
              <TrashIcon size={12} />
            </button>
          </div>
          {hover.t.aborted && <div className="gantt-pop-abort">{tr('gantt.abortedNote')}</div>}
          <div className="gantt-pop-text">{hover.t.prompt}</div>
          {/* follow 是可选字段，主进程 valid() 不校验它的形状——磁盘上被写坏成
              非数组（比如一个字符串）时，原来的 `?.map` 会在这条记录被 hover 到
              的那一刻抛 TypeError（字符串没有 .map），把整个甘特图炸崩。
              Array.isArray 挡形状，String(f) 挡数组里混进非字符串项（比如
              一个对象——直接当 React 子节点渲染会抛"Objects are not valid as
              a React child"）。 */}
          {Array.isArray(hover.t.follow) &&
            hover.t.follow.map((f, i) => (
              <div className="gantt-pop-follow" key={i}>
                {tr('gantt.followUp', { text: typeof f === 'string' ? f : String(f) })}
              </div>
            ))}
          </>
          )}
          {/* 阶段浮层：没有「删除这条」按钮 —— 一个阶段是十几条记录的聚合，
              一颗按钮删掉一片，误触代价太大。要删就切回会话模式逐条删。 */}
          {hover.ph && (
            <>
              <div className="gantt-pop-hd">
                <div className="gantt-pop-time">
                  {hhmm(hover.ph.startAt)} → {hover.ph.running ? tr('gantt.running') : hhmm(hover.ph.endAt)}
                  <span className="gantt-pop-dur">
                    {fmtDur(hover.ph.endAt - hover.ph.startAt)}
                  </span>
                </div>
              </div>
              {hover.ph.hasAborted && (
                <div className="gantt-pop-abort">
                  {tr('gantt.phaseAbortedNote')}
                </div>
              )}
              <div className="gantt-pop-sum">
                {(() => {
                  const ts = hover.ph.tasks
                  const a = ts.filter((t) => t.kind === 'agent').length
                  const parts: string[] = []
                  if (ts.length - a) parts.push(tr('gantt.sum.terminal', { n: ts.length - a }))
                  if (a) parts.push(tr('gantt.sum.chat', { n: a }))
                  return parts.join(' · ')
                })()}
              </div>
              {/* 段内头三条，让人认出这段在干什么。全列会把浮层撑到一屏高 —— 
                  .gantt-pop 有 maxHeight 兜底，但要滚动才看得完等于没用。 */}
              {hover.ph.tasks.slice(0, 3).map((t) => (
                <div className="gantt-pop-item" key={t.id}>
                  <span className="gantt-pop-item-t">{hhmm(t.startAt)}</span>
                  {t.prompt.slice(0, 40)}
                </div>
              ))}
              {hover.ph.tasks.length > 3 && (
                <div className="gantt-pop-more">{tr('gantt.more', { n: hover.ph.tasks.length - 3 })}</div>
              )}
            </>
          )}
        </div>
      )}
      {ctxMenu && (
        // key={task.id}：右键 A 的菜单开着时直接右键 B，ctxMenu 会从 {..A} 直接
        // 变成 {..B}（不经过 null），React 默认只会给同一个组件实例传新
        // props——但 GanttJumpMenu 的 useMenuAnchor 依赖"每次打开都从 pos=null
        // 全新起步"才能不闪烁地定位（见该组件顶部注释），key 变了强制卸载重装，
        // 保证不会沿用上一条任务量出来的旧坐标。
        <GanttJumpMenu
          key={ctxMenu.task.id}
          x={ctxMenu.x}
          y={ctxMenu.y}
          alive={isLeafAlive(tabs, ctxMenu.task.leafId)}
          hasCanvasNode={!!findCanvasNodeByLeaf(canvasFrames, ctxMenu.task.leafId)}
          current={ganttJumpMode}
          onPick={(mode) => {
            setGanttJumpMode(mode)
            JUMP_FNS[mode](ctxMenu.task.leafId)
          }}
          onClose={() => setCtxMenu(null)}
        />
      )}
      {editing?.rect && <div ref={editAnchorRef} className="gantt-plan-anchor" aria-hidden="true" style={editing.rect} />}
      {editing?.rect && (
        <PlanEditor
          key={editing.plan.id}
          plan={editing.plan}
          isNew={editing.isNew}
          failed={editing.failed !== undefined}
          keepFocus={editing.failed?.keepFocus === true}
          anchor={editAnchorRef}
          projects={projects}
          onPreview={previewEdit}
          onCommit={commitEdit}
          onCancel={cancelEdit}
          onRemove={() => removePlan(editing.before ?? editing.plan, byKeyboard())}
          onToggleDone={(p) => {
            setEditing(null)
            focusOn(p.id)
            setDone(withTitle(p, editing.before), editing.before ?? p)
          }}
        />
      )}
      {toast && <div className="gantt-toast">{toast}</div>}
    </div>
  )
}
