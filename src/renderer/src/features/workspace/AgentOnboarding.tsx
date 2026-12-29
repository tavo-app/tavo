import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../../store'
import { announceCliSetupChanged } from '../agentChat/cliSetupSignal'
import { ConnectProgress, ConnectProgressFoot, progressTitleKey, type ProgressPhase } from './firstRun/ConnectProgress'
import type { InstallPlan, AgentKind, CliAuthState } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { useNativeHarness } from './useNativeHarness'
import { entryPhase } from './firstRun/firstRunCopy'
import { useFirstRunChoicesScreen, type FirstRunDoneOpts, type FirstRunScreenView } from './FirstRunChoices'
import { FirstRunShell, type FirstRunScreen } from './firstRun/FirstRunShell'
import { settleImprove } from '../improve/improveApi'
import { FirstRunV2, type V2After, type V2Go } from './firstRun/FirstRunV2'
import { v2Eligible, type V2View } from '../../../../shared/firstRunV2'
import { LIST_CLIS_TIMEOUT_MS, forgetV2View, recallV2View, v2ReadyInfos, withTimeout } from './firstRun/v2Landing'
import { armGettingStarted } from './firstRun/GettingStarted'
import type { StartupChoice } from '../agentChat/startupParams'
import type { CliInfo } from '../../../../shared/agentChat'
import { AGENT_KINDS, ConnectCards } from './firstRun/ConnectCards'
import { publishPrefs, usePrefsLive, type PrefsSnapshot } from '../../prefsLive'
import { shouldShowFirstRunChoice } from '../../../../shared/firstRunChoice'
import { shouldShowOnboarding } from '../../../../shared/onboardingCard'
import { JUDGE_WAIT_MS, landingFor, onboardingDismissed, restartAction, type Landing, type LandTrigger, type Readiness } from '../../../../shared/firstRunFlow'
import { BUILTIN_AGENT_IDS, type BuiltinAgentId } from '../../../../shared/agentIds'
import { PopExit } from '../../ui/PopExit'
import { holdRootInert } from '../../ui/rootInert'

/** 三家都有结论了（true / false 都算）：判定的等待提前结束 */
const allKnown = (r: Readiness): boolean => r.claude !== undefined && r.codex !== undefined && r.omp !== undefined

/** 重启时「上次已经落过地、只差 done 没写上」/ 画布读坏：只写 done（主进程只在 started 时写）。写不成下次启动再补 */
function markFirstRunDone(): Promise<void> {
  return window.api.prefs.firstRunDone().then(publishPrefs).catch(() => {})
}

const DISMISS_KEY = 'eas.onboarding.dismissed'

/** 首启面板此刻在哪（落地时「上手」入口的飞入起点）；面板不在就没有 */
const panelRect = (): DOMRect | null => document.querySelector('.onb-modal')?.getBoundingClientRect() ?? null

/** 面板本体（首启 C 期任务 1）：一副 Shell 常驻，屏在里面换。
 *  单拎成子组件是因为权限屏的状态（`useFirstRunChoicesScreen`）要等偏好读回来才能初始化（预选只来自 initialChoices(prefs)），
 *  而 AgentOnboarding 的 hook 都在 `if (!prefs …) return null` 之前；它挂上之后到首启层关掉之前一直在，
 *  P → A 换屏时 Shell 不重挂（才有换屏过渡、焦点才能移到新标题），权限屏的状态也不会在确认的半途被卸掉。 */
function FirstRunPanel({ prefs, mode, v2, after, resume, judging, onChoicesDone, connect, trapPaused, returnFocusTo }: {
  prefs: PrefsSnapshot
  mode: 'choices' | 'cli'
  /** 全新安装走首启 v2（小E 开场 → 选方式 → 权限 → 连 AI → 派第一件事，firstRun/FirstRunV2.tsx）；老用户 / 坏档 / 版本号重弹为假，仍是下面的旧权限屏 */
  v2: boolean
  /** v2 权限确认之后交给面板的（就绪几家、连 AI 的内容、落地出口）；确认之前 undefined */
  after?: V2After
  /** 重启续上（任务 6）：直接停在 v2ResumeStep 那一步 */
  resume: boolean
  /** 确认之后的判定中（C 期任务 10）：P 的内容留着、确认键转圈 */
  judging: boolean
  onChoicesDone: (next: PrefsSnapshot, o?: FirstRunDoneOpts) => void | Promise<void>
  connect: FirstRunScreenView | null
  trapPaused: boolean
  returnFocusTo: () => HTMLElement | null
}): JSX.Element | null {
  const choices = useFirstRunChoicesScreen(prefs, onChoicesDone, { v2 })
  // v2 的权限步就是上面这一份状态；确认之后一直留在 v2 面板里（连 AI / 派第一件事两步，任务 5），落地时才关
  if (v2 && mode === 'choices') return <FirstRunV2 choices={choices} after={after} resume={resume} judging={judging} trapPaused={trapPaused} returnFocusTo={returnFocusTo} />
  // store 里 'choices' / 'cli' 两个值对到 Shell 的屏；判定中 store 里仍是 'choices'，Shell 报 'judging'（内容仍是 P）
  const screen: FirstRunScreen = mode === 'choices' ? (judging ? 'judging' : 'choices') : 'connect'
  const view = screen === 'connect' ? connect : choices
  if (!view) return null
  return (
    <FirstRunShell screen={screen} sub={view.sub} title={view.title} headEnd={view.headEnd} foot={view.foot} trapPaused={trapPaused} returnFocusTo={returnFocusTo}>
      {view.main}
    </FirstRunShell>
  )
}

export function AgentOnboarding(): JSX.Element | null {
  const tr = useT()
  const refreshAgentCli = useStore((s) => s.refreshAgentCli)
  const setFirstRunOpen = useStore((s) => s.setFirstRunOpen)
  const [plan, setPlan] = useState<InstallPlan | null>(null)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1')
  /** 正在给哪个 CLI 走「装 → 登录」。cmd 为空 = 只登录；有 cmd = 点了「安装」，直接开装（C 期任务 3 起不再摊开安装方式列表）。
   *  C 期任务 5 起在面板里换内容（firstRun/ConnectProgress.tsx），不再叠 CliSetupPanel 那层弹窗 */
  const [setup, setSetup] = useState<{ kind: AgentKind; cmd?: string } | null>(null)
  /** 子状态（正在装 / 去登录 / 没装上）：ConnectProgress 报上来，这里据此换标题、Shell 据此播换内容过渡 */
  const [subPhase, setSubPhase] = useState<ProgressPhase>('installing')
  /** 正在等主进程停下（点了取消 / 换装法）：页脚那颗禁用、写「正在停止…」（修订 1） */
  const [subStopping, setSubStopping] = useState(false)
  /** 页脚「取消安装」调回 ConnectProgress（它要等主进程真停下来才回三张卡） */
  const cancelRef = useRef<(() => void) | null>(null)
  /** 点了「先进去看看，装好提醒我」时还在装的那一家：装好了右下角提醒一句。**监听挂在这里**——本组件常驻，ConnectProgress 会卸载 */
  const remindRef = useRef<AgentKind | null>(null)
  const showSpaceToast = useStore((s) => s.showSpaceToast)
  /** 每个 CLI 的真实状态（装没装 / 登没登 / 读不到）。null = 还没查回来 */
  const [auth, setAuth] = useState<Partial<Record<AgentKind, CliAuthState>>>({})
  /** 首启选择：偏好读回来之前（null）什么都不弹 —— 否则会先闪出装 CLI 那一页再被换掉 */
  const prefs = usePrefsLive()
  const [choicesDone, setChoicesDone] = useState(false)
  // 「首启选择」「已经有一个能用就不打扰」「打开过就别把页面抽走」这几条判断都在纯函数里
  // （shared/firstRunChoice.ts、shared/onboardingCard.ts，有单测）。
  const choicesOpen = !!prefs && !choicesDone && shouldShowFirstRunChoice(prefs)
  /** 首启 v2（2026-12-17）：偏好第一次读回来时判一次 —— 弹选择页且是全新安装（v2Eligible）才走 v2。
   *  判完就定住：确认之后偏好里有了版本号，v2Eligible 会变假，但这时面板还在判定中，不能中途换成旧屏 */
  const v2Ref = useRef<boolean | null>(null)
  if (prefs && v2Ref.current === null) v2Ref.current = choicesOpen && v2Eligible(prefs)
  // ── 确认 → 等三家 → v2 面板（首启 v2；任务 8 起 C 期的「判 → 落 / 三卡 A 屏」对新装退役）──────────────
  // 新装的人（firstRunFlow === 'started'）确认后不走老的「要不要弹装 AI 页」判断，也不再走 judgeFirstRun 自动落地 / A 屏：
  // 面板留着转圈、最多等 1.5 秒查三家，交给 v2 面板按就绪名单走（0 家 → 连 AI，否则派第一件事），落地只在它的「开始」/「先看看」那一下。
  // 老用户 / 坏档 / 版本号重弹（没有 started）一切照旧：旧权限屏 → shouldShowOnboarding → A。
  const landStarter = useStore((s) => s.landStarter)
  const undoReady = useStore((s) => s.undoReady)
  const started = prefs?.firstRunFlow === 'started'
  /** 确认后判定中：mode 仍是 'choices'（P 不卸、#root 仍 inert、⌘, 不应声），Shell 报 'judging' */
  const [judging, setJudging] = useState(false)
  /** 正在落地（A 的「直接使用」/ 登录成功 / 先进去看看之后）：哪一家（或空 Frame）。A 上那颗转圈、其余禁用 */
  // 首启只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
  const [landing, setLanding] = useState<null | BuiltinAgentId | 'frame'>(null)
  const landingRef = useRef(false)
  /** 这次运行只判一次（确认那一条和重启那一条共用） */
  const judgedRef = useRef(false)
  /** 这次运行里弹过 P：重启那一条不再判（确认那一条会判） */
  const pShownRef = useRef(false)
  if (choicesOpen) pShownRef.current = true
  const flowRef = useRef(prefs?.firstRunFlow)
  flowRef.current = prefs?.firstRunFlow
  /** 判定在等三家：查回来一家看一眼，全查完就提前结束 */
  const judgeWaitRef = useRef<(() => void) | null>(null)
  /** 能不能探三家（C 期任务 6；设计稿 4.1「挪到确认之后」）：权限屏开着时不查 claude auth status / codex login status / omp ——
   *  偏好还没读回来（不知道是不是新用户）也不查。确认那一下变真、当场并发查（任务 10 的 1.5 秒从这里起算） */
  const probesOn = !!prefs && !choicesOpen
  /** 随包的原生 Harness（omp）。状态、配置面板、聚焦重查都在这个 hook 里，设置页共用同一份。
   *  **「还没查回来」与「查回来是没配好」必须分开** —— 合成一个布尔的话，
   *  它还在路上时 anyReady 先算出 false，引导页会闪一下再消失。
   *  它不走 cliAuth（那套只认 claude / codex，见 preload 的注释），所以另存一份。 */
  const harness = useNativeHarness({ enabled: probesOn })
  /** 登录 shell 的 PATH 合并完之后那次重查只做一次 */
  const pathRecheckedRef = useRef(false)
  /** 这一页已经弹出来过：之后哪怕某个 CLI 变成可用，也别把页面从他眼前抽走（见下面 anyReady 那段） */
  const openedRef = useRef(false)
  /** 本次运行里判过一次「有一家可用」（F7）：之后窗口 focus 重查把登录态查成没登录，也不弹这一页 */
  const readySeenRef = useRef(false)
  /** 点开叠层面板（OmpSetupPanel）的那颗按钮：叠层关掉后 Shell 把焦点还给它 */
  const resumeRef = useRef<HTMLElement | null>(null)
  const ompReady: boolean | undefined = harness.view.k === 'checking' ? undefined : harness.view.k === 'ready'
  // TAVO harness 从「没配好」变成配好了（OmpSetupPanel 叠层里做完）：同样发「配置变了」（C 期任务 5）
  const ompWasRef = useRef(ompReady)
  useEffect(() => {
    if (ompReady === true && ompWasRef.current === false) announceCliSetupChanged()
    ompWasRef.current = ompReady
  }, [ompReady])

  const check = (k: AgentKind): void => {
    void window.api.cliAuth.check(k).then((st) => setAuth((cur) => ({ ...cur, [k]: st })))
  }
  useEffect(() => {
    if (!probesOn) return
    void refreshAgentCli()
    // **并发查，不排队** —— 串行的话两个 CLI 冷启要等两遍
    for (const k of AGENT_KINDS) check(k)
  }, [probesOn, refreshAgentCli])

  // 登录 shell 的 PATH 合并完（main/probeEnv.ts applyLoginShellPath，跑一个交互式 shell，可能晚于上面那次）再查一次，只一次：
  // 装在 volta / asdf / 自定义前缀的 CLI 在那之前探不到，会被误判成没装（设计稿 4.1）
  useEffect(() => {
    if (!probesOn || pathRecheckedRef.current) return
    pathRecheckedRef.current = true
    void window.api.app.loginPathSettled().then(() => {
      void refreshAgentCli()
      for (const k of AGENT_KINDS) check(k)
      harness.refresh()
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probesOn, refreshAgentCli])

  useEffect(() => {
    if ((dismissed && !started) || plan) return
    void window.api.skill.installPlan().then(setPlan)
  }, [dismissed, plan, started])

  // 用户装完之后回到 app：重新探测一次，装上了就自动更新状态。
  // 不轮询——只在窗口重新获得焦点时查，安装期间他会离开窗口去看终端/浏览器登录。
  //
  // **不再限定「两个 CLI 都没有」时才听。** 原来那个条件漏掉了最常见的坏法：
  // 只有其中一个坏了（2026-08-11 实测：claude 的 npm 自更新被 allow-scripts 拦掉、
  // 原生二进制没就位，而 codex 好好的）。那种情况 noCli 是 false，这个监听根本不挂，
  // agentCli.claude 就永久停在 false —— 修好了也读不到，只能重启整个软件。
  // refreshAgentCli 自带 5s 节流，来回切窗口不会打成连发。
  useEffect(() => {
    if (!probesOn) return
    const onFocus = (): void => {
      void refreshAgentCli()
      for (const k of AGENT_KINDS) check(k)
      // 原生 Harness 的聚焦重查在 useNativeHarness 里自带，这里不重复
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [probesOn, refreshAgentCli])

  // 安装到头的全局信号（C 期任务 5）：装好了 → 发「配置变了」（落地对话的横幅据此重查，不然一直「待登录」）、卡片重查；
  // 他点过「先进去看看，装好提醒我」、面板已经不在 → 右下角一句（不展开、不抢焦点）。
  // 挂在这里而不是 ConnectProgress：面板关了它就卸载了，听不到装好那一下
  const trRef = useRef(tr)
  trRef.current = tr
  const planRef = useRef(plan)
  planRef.current = plan
  useEffect(() => window.api.cliAuth.onInstall((s) => {
    if (s.phase === 'failed' || s.phase === 'canceled') { if (remindRef.current === s.cli) remindRef.current = null; return }
    if (s.phase !== 'done') return
    announceCliSetupChanged()
    check(s.cli)
    if (remindRef.current !== s.cli) return
    remindRef.current = null
    showSpaceToast({ text: trRef.current('settings.onboarding.installedToast', { name: planRef.current?.[s.cli].name ?? s.cli }), actions: [] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [showSpaceToast])

  // **每一个都查回来了才判断要不要弹。** 少一个就下结论的话，
  // 会在启动瞬间闪一下引导页然后消失（查得慢的那个刚好是装好的）。
  //
  // **omp 这一项两处都要并进去。** 只并 anyReady 的话，allChecked 会在两个 CLI 查完
  // 的那一刻就为真，而此时 omp 还没回来 → anyReady 暂时是 false → 引导页先弹出来，
  // 等 omp 回来才消失，用户看到的是一次闪烁。
  //
  // choicesOpen 在上面（探三家的 effect 要读它）
  const allChecked = AGENT_KINDS.every((k) => auth[k]) && ompReady !== undefined
  const anyReady = AGENT_KINDS.some((k) => auth[k]?.status?.loggedIn === true) || ompReady === true
  // 只在「查全了」之后记：查一半时 anyReady 的 false 不算数，true 才算（有一家登录就是真的有一家）
  if (anyReady) readySeenRef.current = true
  // 判定的输入：查回来的才有键（没查完 ≠ 没就绪，firstRunFlow.ts 规矩 1）
  const readiness: Readiness = {}
  for (const k of AGENT_KINDS) if (auth[k]) readiness[k] = auth[k]?.status?.loggedIn === true
  if (ompReady !== undefined) readiness.omp = ompReady
  const readinessRef = useRef(readiness)
  readinessRef.current = readiness
  useEffect(() => {
    if (judgeWaitRef.current && allKnown(readiness)) judgeWaitRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, ompReady])
  // started 的人：A 不弹（任务 8 起连 AI 在 v2 面板里）。老用户照旧走 shouldShowOnboarding，「跳过过」= 点过跳过或首启已走完（done）
  const cliOpen = !!prefs && !choicesOpen && !!plan && (!started
    && shouldShowOnboarding({ dismissed: onboardingDismissed({ flow: prefs.firstRunFlow, dismissedKey: dismissed }), planReady: !!plan, allChecked, anyReady, alreadyOpened: openedRef.current, readySeen: readySeenRef.current }))
  /** 首启层开着的是哪一屏（F6，2026-11-26）。**必须在第一个 return 之前算**：下面的 effect 是 hook，不能排在提前 return 后面 */
  // ── 首启 v2 确认之后（任务 5）：不走下面的判定 / 三卡 A 屏，面板留着（v2Live）走「连 AI」「派第一件事」两步，落地时才关 ──
  /** v2 权限确认过、还没落地：首启层一直开着（mode 仍报 'choices'：#root 照旧 inert、⌘, 照旧不应声） */
  const [v2Closed, setV2Closed] = useState(false)
  /** 重启续上（任务 6，Ruling 6）：权限确认过、没落地就退出的，这次运行由下面「重启」那一条开 v2 面板，停在 v2ResumeStep 那一步 */
  const [v2Resume, setV2Resume] = useState(false)
  /** 确认后等三家查回来（最多 JUDGE_WAIT_MS）等完了：之后就绪名单随探测实时变（连 AI 步里登录好了就多一家） */
  const [v2Judged, setV2Judged] = useState(false)
  /** 芯片要 CliInfo（名字、品牌图标、模型能力）：就绪名单一变就重读一次。null = 第一次还没取回 ——
   *  这时不交就绪名单（面板停在判定中），免得只有一家就绪的人先看到一颗空下拉（任务 5 复核 Minor 1，Ruling 8） */
  const [v2Clis, setV2Clis] = useState<CliInfo[] | null>(null)
  const v2Ready: BuiltinAgentId[] | undefined = v2Judged ? BUILTIN_AGENT_IDS.filter((k) => readiness[k] === true) : undefined
  const v2ReadyKey = v2Ready?.join(',')
  useEffect(() => {
    if (v2ReadyKey === undefined) return
    let live = true
    // fresh：刚在连 AI 步里装好的那家，60 秒缓存里还是「没装」
    const list = (): Promise<CliInfo[]> => window.api.agentChat.listClis({ fresh: true })
    // 整条（含重试）有总时限：永不返回时「继续」不能一直转圈，到点同样按就绪名单兜底（任务 8，Ruling 11 Minor 2）
    void withTimeout(list()
      .catch((e) => { console.warn('[firstRun] listClis 失败，重试一次', e); return list() }), LIST_CLIS_TIMEOUT_MS)
      .then((l) => { if (live) setV2Clis(l) })
      .catch((e) => {
        // 重试也失败 / 超时：不卡死 —— 芯片按就绪名单兜底（v2ReadyInfos），「开始」照样走得通
        console.warn('[firstRun] listClis 重试仍失败或超时，芯片按就绪名单兜底', e)
        if (live) setV2Clis((cur) => cur ?? [])
      })
    return () => { live = false }
  }, [v2ReadyKey])
  const v2ReadyIds: BuiltinAgentId[] | undefined = v2Clis === null ? undefined : v2Ready
  // 从偏好推出来，不在 onChoicesDone 里 set：确认时 publishPrefs 先让 choicesOpen 变假并渲染一次，那时 onChoicesDone 还没跑，
  // 靠 set 的话 mode 会掉成 null 一帧 —— 整块 portal 卸掉再挂上，小E 开场从头再来（真机 verify-first-run-v2 --screen=task 量到）。
  // v2Ref 只有全新安装（或重启续上）才为真。续上那一次：就绪名单与芯片信息都到了才出面板（直接停在那一步，不先闪一帧权限步）
  const v2Live = !!prefs && v2Ref.current === true && prefs.firstRunFlow === 'started' && !v2Closed && (!v2Resume || v2ReadyIds !== undefined)
  const mode: null | 'choices' | 'cli' = choicesOpen || judging || v2Live ? 'choices' : cliOpen ? 'cli' : null
  // 首启层开着：报给 store（画布 / 看板 / App 快捷键据此让路，设置面板在选择页不应声），并把 #root 设 inert ——
  // 本层 portal 到 body、不在 #root 里，inert 只让底下的应用 Tab 不进、点不着。按持有者计数（「版本作废」层也挂它）。
  // **不占 fullscreenOverlay、不用 <dialog>.showModal()**：前者被各全屏层「进来记下、出去还回去」改写；
  // 后者把本层提到顶层，CliSetupPanel / OmpSetupPanel 这些另外 portal 到 body 的面板会被盖在下面。
  useEffect(() => {
    setFirstRunOpen(mode)
    const release = mode ? holdRootInert() : undefined
    return () => {
      release?.()
      setFirstRunOpen(null)
    }
  }, [mode, setFirstRunOpen])
  /** omp 的配置面板是从 A 的卡上打开的（见下面那个 effect） */
  const ompFromCardRef = useRef(false)

  const close = (): void => {
    // **跳过一律持久化。** 每次启动都弹同一页是骚扰；
    // 而跳过不是死路 —— 第一次在终端或 AI 对话里选到没装的 CLI 时，
    // 那边的闸门会再问一次（用的是同一套 CliSetupPanel，措辞一致）。
    localStorage.setItem(DISMISS_KEY, '1')
    setDismissed(true)
    ompFromCardRef.current = false
  }

  /** 落到起步项目（store 的 landStarter：建目录 → Frame / 对话 → 存盘 → 写 done）。**成功失败都 close()**：
   *  写 DISMISS_KEY，下次启动 A 不再弹（落不下的人看到的是空画布 ＋ 一句原因，只教双击） */
  // extra（首启 v2，任务 6）：所选方式、第一句、模型选择 —— 原样交给 landStarter（切方式、登记一次性首句）
  const land = async (l: Landing, extra: { view?: V2View; firstText?: string; choice?: StartupChoice } = {}): Promise<void> => {
    if (l.k === 'none') { close(); return }
    // 落地期间（建目录 → Frame / 对话 → 存盘）A 上选中的那颗转圈、其余一律禁用（终审 Minor 5：不许点了没反应）；只落一次
    if (landingRef.current) return
    landingRef.current = true
    setLanding(l.k === 'chat' ? l.cli : 'frame')
    try {
      await landStarter(l.k === 'chat' ? { k: 'chat', cli: l.cli, ...extra } : { k: 'frame', view: extra.view })
    } catch (e) {
      console.error('[firstRun] 落地出错', e)
    } finally {
      setLanding(null)
      close()
    }
  }

  /** 等三家查回来：并发查三家已经在跑（probesOn 一变真就查），最多 JUDGE_WAIT_MS，全查完提前结束（确认那一条与重启续上那一条共用） */
  const waitReadiness = (): Promise<void> => new Promise<void>((resolve) => {
    const done = (): void => {
      window.clearTimeout(t)
      judgeWaitRef.current = null
      resolve()
    }
    const t = window.setTimeout(done, JUDGE_WAIT_MS)
    judgeWaitRef.current = done
    if (allKnown(readinessRef.current)) done()
  })
  /** 权限屏确认（FirstRunChoices 等这个 Promise，期间确认键转圈）。不是 started（老用户重弹 / 偏好坏了）→ 照旧进 A 的老判断 */
  const onChoicesDone = async (next: PrefsSnapshot, o?: FirstRunDoneOpts): Promise<void> => {
    // 首启 v2 的「跳过」：选择已存（没选的是默认），不判、不弹连 AI，直接落到起步项目的空 Frame；这套引导不再自己弹（land 成败都 close）
    if (o?.skip) {
      judgedRef.current = true
      setJudging(true)
      setChoicesDone(true)
      try {
        // 确认前跳过：已经选了方式就照它进（Ruling 2），没选不切；v2 跳过落地后同样出「上手」入口（demo 的 skip 也是 land）
        if (next.firstRunFlow === 'started') {
          const from = panelRect()
          void settleImprove().catch(() => {})
          await land({ k: 'frame' }, { view: recallV2View() })
          if (v2Ref.current) armGettingStarted(from)
        } else close()
      } finally { setV2Closed(true); setJudging(false); forgetV2View() }
      return
    }
    if (next.firstRunFlow !== 'started') { setChoicesDone(true); return }
    // 首启 v2（任务 5；任务 8 起旧的「判 → 自动落地 / 三卡 A 屏」对新装退役）：确认后不判、不自动落地 —— 等三家查回来交给 v2 面板，
    // 由它走「连 AI」/「派第一件事」，落地由它的「开始」/「先看看」触发。started 只来自全新安装的第一次确认（main/prefs.ts startFlow），
    // 与 v2Eligible 同判据，所以这里 v2Ref 本就为真；定一下是防两边判据日后分叉时掉回一个已经不存在的旧屏
    v2Ref.current = true
    judgedRef.current = true
    setJudging(true)
    setChoicesDone(true)
    try { await waitReadiness() } finally { setV2Judged(true); setJudging(false) }
  }

  /** A 屏的出口：先过 landingFor —— none（老用户 / 已 done）就是今天的 close() */
  const exitA = (t: LandTrigger): void => {
    const l = landingFor(flowRef.current, t)
    if (l.k === 'none') { close(); return }
    void land(l)
  }
  /** 在某张卡上登录 / 配好了：started 的人当场落到那家的对话；老用户回 false，照今天留在 A 上 */
  // 首启只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
  const exitConnected = (cli: BuiltinAgentId): boolean => {
    const l = landingFor(flowRef.current, { k: 'connected', cli })
    if (l.k === 'none') return false
    void land(l)
    return true
  }

  // omp 的配置面板（OmpSetupPanel 叠层）是从 A 的卡上打开的、关掉后变 ready = 在那张卡上配好了（connected）
  useEffect(() => {
    if (harness.panel) { if (mode === 'cli') ompFromCardRef.current = true; return }
    if (!ompFromCardRef.current || ompReady !== true) return
    ompFromCardRef.current = false
    exitConnected('omp')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [harness.panel, ompReady, mode])

  // 重启：started 的人上次没走完（没落地就退了 / 落了但 done 没写上）。loadCanvas 跑完（undoReady）判一次：
  // 画布读坏或起步 Frame 已在 → 只写 done；否则同确认那一条（只判一次）
  useEffect(() => {
    if (!prefs || choicesOpen || judgedRef.current || pShownRef.current) return
    if (prefs.firstRunFlow !== 'started' || !undoReady) return
    judgedRef.current = true
    const s = useStore.getState()
    const starter = s.projects.find((p) => p.builtin === 'starter')
    const hasStarterFrame = !!starter && s.canvas.frames.some((f) => f.projectId === starter.id && !f.parentId)
    const act = restartAction({ flow: prefs.firstRunFlow, canvas: s.canvasDiskState, hasStarterFrame })
    if (act === 'markDone') { void markFirstRunDone(); return }
    if (act !== 'judge') return
    // 首启 v2（任务 6，Ruling 6）：确认过、没落地就退出的 —— 不走旧判定 / A 屏，回到 v2 面板续上：等三家查回来，
    // 停在 v2ResumeStep（0 家 → 连 AI，否则派第一件事）；不重新问权限、这里不建起步项目（落地仍只在「开始」/「先看看」那一下）。
    // 等的这段 mode 为 null（面板还没出），画布照常可用
    v2Ref.current = true
    setV2Resume(true)
    void waitReadiness().then(() => setV2Judged(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs, undoReady, choicesOpen])

  // 首启层只有这一个 portal（C 期任务 1）：选择页与装 AI 页是同一副 Shell 里的两屏，换屏不重挂。
  // 原来两屏各自一个 createPortal(<PopExit>…)，P → A 实际是 P 播退场、A 播入场，Shell 每次都是新挂的。
  if (!prefs || !mode) return null
  // 下面几个是普通函数（不是 hook），放在提前 return 之后、旧 A 屏与 v2 连 AI 步共用
  /** 子状态里点「换一家」/ 取消停好了：回三张卡，那一家重查一次 */
  const back = (): void => {
    if (setup) check(setup.kind)
    setSetup(null)
    setSubPhase('installing')
    setSubStopping(false)
  }
  /** 开子状态只走这里：子状态和 setup 同一次批量更新里定（entryPhase），标题不会先按上一回的子状态淡出一次、fr-swap 只播一遍（终审） */
  const openSetup = (kind: AgentKind, cmd?: string): void => {
    setSubPhase(entryPhase(cmd))
    setSubStopping(false)
    setSetup({ kind, cmd })
  }
  /** 先进去看看：关面板**不杀安装**（03b）；还在装就记下那一家，装好了右下角提醒一句。
   *  started 的人落到起步项目的空 Frame（三颗按钮），老用户照旧只关 */
  const lookAround = (keepInstalling: boolean): void => {
    remindRef.current = keepInstalling && setup ? setup.kind : null
    setSetup(null)
    exitA({ k: 'look-around' })
  }
  const phase: ProgressPhase | null = setup ? subPhase : null
  const name = setup && plan ? plan[setup.kind].name : ''

  // ── 首启 v2 的出口（任务 5）：落地成败都关面板（land 里 close()），v2 这一层也随之收起 ──
  // 落地后开「上手」清单（任务 7，firstRun/GettingStarted.tsx）：只有走 v2 的人到这里；面板此刻的位置交给入口当飞入起点
  const landV2 = async (l: Landing, extra?: { view?: V2View; firstText?: string; choice?: StartupChoice }): Promise<void> => {
    if (landingRef.current) return
    const from = panelRect()
    try {
      await land(l, extra)
      armGettingStarted(from)
    } finally { setV2Closed(true); forgetV2View(); void settleImprove().catch(() => {}) } // 没走到共建者那一步就进来的：按不加入记下，不再弹
  }
  /** 「开始」：交接口 V2Go（firstRun/FirstRunV2.tsx）。整份交给 landStarter（任务 6）：先切到所选方式、落那家的对话，
   *  再把第一句登记成一次性首句（对话就绪时按回车那一个发送函数发出，模型选择先生效） */
  const v2Go = (r: V2Go): void => {
    void landV2({ k: 'chat', cli: r.cli }, { view: r.view, firstText: r.text, choice: r.choice })
  }
  /** 「先进去看看」/「先不派」/ 确认后的「跳过」：不派任务，落到起步项目的空 Frame。还在装就记下那一家，装好了右下角提醒（同旧 A 屏）。
   *  方式（Ruling 2 / 7）：面板交来的优先；连 AI 步里 ConnectProgress 自带的那颗手上没有，取选方式时记下的那份 */
  const v2Look = (r: { view?: V2View }): void => {
    remindRef.current = setup && subPhase === 'installing' ? setup.kind : null
    setSetup(null)
    void landV2({ k: 'frame' }, { view: r.view ?? recallV2View() })
  }

  /** 连 AI 的中间那块：旧 A 屏与 v2 连 AI 步共用。v2：登录好了不落地（留在面板里，卡片转「直接使用」，他点「继续」或那颗按钮再往下走） */
  const connectBody = (o: { v2: boolean; onUse: (cli: BuiltinAgentId) => void }): JSX.Element | null => !plan ? null : (
      <>
        {/* 「装 → 登录」在同一块面板里换内容（C 期任务 5，firstRun/ConnectProgress.tsx）：状态机是和 AI 对话那边同一份共享件
            （useCliSetupFlow），不再叠 CliSetupPanel 的弹窗、也就没有够不到的胶囊。带 cmd = 他点的就是「安装」，那一下就是确认，直接开装。
            key = 哪一家：换一家就是新的一份状态机。 */}
        {setup ? (
          <ConnectProgress
            key={setup.kind}
            cli={setup.kind}
            name={name}
            cmd={setup.cmd ?? ''}
            from={setup.cmd ? 'install' : 'login'}
            onPhase={(ph, stopping) => { setSubPhase(ph); setSubStopping(stopping) }}
            cancelRef={cancelRef}
            onBack={back}
            onLookAround={o.v2 ? () => v2Look({}) : lookAround}
            onLoggedIn={() => {
              // 浏览器登录完回来：发「配置变了」；他人不在这个窗口上时补一条系统通知。
              // started 的人 = 选了这一家，当场落到起步项目里它的对话（C 期任务 10）；老用户照旧回三张卡
              announceCliSetupChanged()
              if (!document.hasFocus()) { try { new Notification(tr('settings.onboarding.loginDoneNotice', { name })) } catch { /* 没有通知权限就算了 */ } }
              // v2：留在面板里，回三张卡（那一家重查，转「直接使用」）
              if (o.v2 || !exitConnected(setup.kind)) back()
            }}
          />
        ) : (
          // 三张卡 ＋ 第 3 层「都没有账号？」（firstRun/ConnectCards.tsx，C 期任务 3）：只有「直接使用」那颗是实底。
          // 点「安装」直接装第一条（官方脚本）。「直接使用」= 选了这一家（use-card）：旧屏 started 的人落到它的对话，老用户照旧关掉；v2 带着它进任务步。
          <ConnectCards
            plan={plan}
            auth={auth}
            harness={harness}
            resumeRef={resumeRef}
            onUse={o.onUse}
            onInstall={(kind, cmd) => openSetup(kind, cmd)}
            onLogin={(kind) => openSetup(kind)}
            landing={landing}
          />
        )}

        {/* 原生 Harness 的配置面板就是 AI 对话里那个 OmpSetupPanel（z-index 高于本页），不另做一套；设计稿 4.2：这一处仍是叠层 */}
        {harness.panel}
      </>
  )

  /** v2 权限确认之后交给面板的一份（确认之前 undefined） */
  const after: V2After | undefined = v2Live ? {
    readyIds: v2ReadyIds,
    clis: v2ReadyInfos(v2ReadyIds ?? [], v2Clis ?? []),
    landing: !!landing,
    askPlan: prefs.telemetry && !prefs.improvementAsked,
    connect: plan ? {
      title: phase ? tr(progressTitleKey(phase), { name }) : undefined,
      sub: phase ?? 'cards',
      render: (onUse) => connectBody({ v2: true, onUse }),
      // 页脚这颗「先进去看看」同样走 v2Look（带所选方式、收起 v2 层），不走旧 A 屏的 lookAround（Ruling 7）
      extra: phase ? <ConnectProgressFoot v2 phase={phase} stopping={subStopping} locked={!!landing} onBack={back} onCancel={() => cancelRef.current?.()} onLookAround={() => v2Look({})} /> : null
    } : null,
    onGo: v2Go,
    onLook: v2Look
  } : undefined

  const panel = (connect: FirstRunScreenView | null): JSX.Element => createPortal(
    <PopExit><div className="onb-mask">
      <FirstRunPanel
        prefs={prefs}
        mode={mode}
        v2={!!v2Ref.current}
        after={after}
        resume={v2Resume}
        judging={judging || (v2Judged && v2Clis === null)}
        onChoicesDone={onChoicesDone}
        connect={connect}
        trapPaused={!!harness.panel}
        returnFocusTo={() => (resumeRef.current?.isConnected ? resumeRef.current : null)}
      />
    </div></PopExit>,
    document.body
  )
  if (mode === 'choices' || !plan) return panel(null) // cliOpen 已经保证了 plan，`!plan` 只为让类型收窄
  openedRef.current = true

  return panel({
    title: phase ? tr(progressTitleKey(phase), { name }) : tr('settings.onboarding.title'),
    sub: phase ?? 'cards',
    main: <>{connectBody({ v2: false, onUse: (cli) => exitA({ k: 'use-card', cli }) })}</>,
    // 页脚（Shell 的 .fr-foot.onb-actions）：左 = 退路「先进去看看」（started 的人落到起步项目的空 Frame，老用户只关）
    foot: phase ? (
      <ConnectProgressFoot phase={phase} stopping={subStopping} locked={!!landing} onBack={back} onCancel={() => cancelRef.current?.()} onLookAround={lookAround} />
    ) : (
      <button className="onb-ghost ui-btn" disabled={!!landing} onClick={() => exitA({ k: 'look-around' })}>
        {tr('settings.onboarding.lookAround')}
      </button>
    )
  })
}
