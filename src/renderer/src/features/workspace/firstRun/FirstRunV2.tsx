// 首启 v2 的面板（任务 4；规格 docs/reports/2026-12-17-首启引导v2-可交互demo.html）：小E 开场 → 展开 → 按 v2Steps 一步一问。
// 只有全新安装走这里（AgentOnboarding 用 shared/firstRunV2.ts 的 v2Eligible 判）；老用户 / 坏档 / 版本号重弹仍是旧的权限屏，不动。
//
// 步骤：
//   · 选方式（ViewStep）只记在本地状态 —— 切 viewMode 是落地那一下的事（任务 6 在 landStarter 里切），这里不碰 store；
//   · 权限步的内容就是旧权限屏那一份（useFirstRunChoicesScreen 由 AgentOnboarding 建、传进来），「继续」= 它的 confirm()，
//     仍是 prefs.firstRunChoose 写盘；
//   · 确认之后（任务 5）**留在这块面板里**，不再换回旧的判定 / 三卡 A 屏：AgentOnboarding 等三家查回来（最多 JUDGE_WAIT_MS），
//     交进 `after`。一家都没就绪 → 多一步「连 AI」（内容是现成的 ConnectCards / ConnectProgress，由 AgentOnboarding 摆）；
//     然后「派它第一件事」（TaskStep）。「开始」把 { view, cli, text, choice } 交给 after.onGo（交接口 V2Go），
//     「先进去看看 / 先不派」交给 after.onLook（落空 Frame）。确认过之后「返回」不再退回权限 / 方式。
//   · 不替用户选：没选时「继续」是 aria-disabled，点了只晃该选的那一块（nudgeTarget）并让小E 说「先选一个」。
//   · Esc / 「稍后再说」打开「跳过确认」（规格 demo 的新行为，取代旧屏的「Esc 不做事」，只在 v2）：跳过 = 已选的存下、没选的用默认、直接落地，
//     这套引导不再自己弹。
// 小E 说话走 guideVoice（跟声音总开关 eas.sound.enabled；被浏览器拦了不等它，流程只看计时器）。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLang, useT } from '../../../i18n.ts'
import { isSoundEnabled } from '../../notify/soundPrefs.ts'
import { isCommitEnter } from '../../../ui/imeEnter'
import { usePopOrigin } from '../../../ui/popOrigin.ts'
import { nudgeTarget, v2CanNext, v2ResumeStep, v2Steps, v2TaskText, type V2State, type V2Step, type V2View } from '../../../../../shared/firstRunV2'
import { recallV2View, rememberV2View } from './v2Landing'
import type { BuiltinAgentId } from '../../../../../shared/agentIds'
import type { CliInfo } from '../../../../../shared/agentChat'
import type { StartupChoice } from '../../agentChat/startupParams'
import type { Mouth } from '../../../ui/mascot/XiaoeAvatar'
import type { FirstRunChoicesView } from '../FirstRunChoices'
import { FirstRunShell } from './FirstRunShell'
import { createGuideVoice, type AudioLike, type GuideKey, type GuideSayResult } from './guideVoice.ts'
import { EXPAND_MS, IntroStage, SAY_AFTER_MS, expandPanel, headRect } from './IntroStage'
import { ViewStep } from './ViewStep'
import { ImproveDetails } from '../../improve/ImproveDetails'
import { setImprove } from '../../improve/improveApi'
import { useStore } from '../../../store'
import { TaskStep, taskAgent, type TaskValue } from './TaskStep'

const SAY_OF: Record<V2Step, GuideKey> = { view: 'view', perm: 'perm', connect: 'connect', task: 'task', plan: 'plan' }
type TKey = Parameters<ReturnType<typeof useT>>[0]
const NOTE_OF: Partial<Record<V2Step, TKey>> = { view: 'settings.guide.view.note', connect: 'settings.guide.conn.p', plan: 'settings.improve.join.lead' }
const TITLE_OF: Record<V2Step, TKey> = { view: 'settings.guide.view.h', perm: 'settings.guide.perm.h', connect: 'settings.guide.conn.h', task: 'settings.guide.task.h', plan: 'settings.improve.join.title' }

/** 「开始」交出去的一份（任务 5 → 任务 6 的交接口）：所选方式、交给哪家、第一句、模型与思考设置（没动过 = undefined，跟随 CLI）。
 *  AgentOnboarding 把整份交给 landStarter（任务 6：先切方式，建好对话后登记一次性首句，对话就绪时按回车那一个发送函数发出）——
 *  所以文本只在这里交出，不往输入框塞、不放全局变量 */
export type V2Go = { view: V2View; cli: BuiltinAgentId; text: string; choice?: StartupChoice }
/** 连 AI 步的内容：装 / 登录的状态都在常驻的 AgentOnboarding 里（ConnectCards / ConnectProgress、装好提醒、OmpSetupPanel 叠层），这里只摆 */
export type V2Connect = {
  /** 装 / 登录途中的标题（「正在装 Claude Code」这类）；三张卡时不给，用 conn.h */
  title?: string
  /** 子状态（cards / installing / login / failed）：变了 Shell 播换内容过渡 */
  sub: string
  /** 中间那块；onUse = 在某张卡上点了「直接使用」（他选了这一家） */
  render: (onUse: (cli: BuiltinAgentId) => void) => ReactNode
  /** 装 / 登录途中底栏多的那一颗（取消安装 / 换一家） */
  extra: ReactNode
}
/** 权限确认之后 AgentOnboarding 交进来的（确认之前是 undefined） */
export type V2After = {
  /** 已就绪的几家（内置三家）。undefined = 还在等探测（确认后最多 JUDGE_WAIT_MS） */
  readyIds?: BuiltinAgentId[]
  /** listClis 的结果（芯片要 CliInfo：名字、品牌图标、模型能力） */
  clis: CliInfo[]
  connect: V2Connect | null
  /** 正在落到起步项目：按钮一律转圈 / 禁用 */
  landing: boolean
  /** 最后要不要问改进计划：匿名统计开着、还没问过 */
  askPlan: boolean
  onGo: (r: V2Go) => void
  /** 「先进去看看」/「先不派」/ 确认之后的「跳过」：不派任务，落到起步项目的空 Frame */
  onLook: (r: { view?: V2View }) => void
}

export function FirstRunV2({ choices, after, resume, judging, trapPaused, returnFocusTo }: {
  /** 旧权限屏那一份状态（AgentOnboarding 建，挂载期间不丢） */
  choices: FirstRunChoicesView
  /** 权限确认之后的那一半（连 AI / 派第一件事，任务 5） */
  after?: V2After
  /** 重启续上（任务 6，Ruling 6）：权限确认过、没落地就退出的。挂上时 after.readyIds 已到：不放开场，直接停在 v2ResumeStep 那一步，
   *  方式取记下的那份（没记下 = 缺省，任务卡按画布） */
  resume?: boolean
  /** 确认之后的判定中：「继续」转圈 */
  judging: boolean
  trapPaused: boolean
  returnFocusTo: () => HTMLElement | null
}): JSX.Element {
  const tr = useT()
  const lang = useLang()
  /** 续上时挂载那一刻的就绪家数（定步骤；之后再登录好也不收「连 AI」这一步，同下面 needConnect） */
  const resume0 = resume ? after?.readyIds?.length ?? 0 : undefined
  const [phase, setPhase] = useState<'intro' | 'panel'>(resume ? 'panel' : 'intro')
  const [introGone, setIntroGone] = useState(!!resume)
  const [view, setView] = useState<V2View | undefined>(() => (resume ? recallV2View() : undefined))
  const [at, setAt] = useState(() => (resume0 === undefined ? 0 : v2Steps(resume0).indexOf(v2ResumeStep('started', resume0) as V2Step)))
  const [skipOpen, setSkipOpen] = useState(false)
  const [mouth, setMouth] = useState<Mouth>('')
  const [said, setSaid] = useState<{ key: GuideKey; talking: boolean }>({ key: 'intro', talking: false })
  const [task, setTask] = useState<TaskValue>({ own: '' })
  /** 确认后查回来的那一下定住：一家都没就绪 → 多一步「连 AI」。之后在连 AI 步登录好了也不收掉这一步（不然步骤条一缩、当前这步直接跳到任务） */
  const [needConnect, setNeedConnect] = useState<boolean | null>(resume0 === undefined ? null : resume0 === 0)
  const readyIds = after?.readyIds
  // 权限确认之后定住：答完那一下偏好里就成了「问过」，这一步不能当场从步骤条里消失
  const [askPlan, setAskPlan] = useState<boolean | null>(null)
  if (after && askPlan === null) setAskPlan(after.askPlan)
  /** 从哪一步、带着什么走到改进计划那一步的：答完接着做那件事 */
  const [planFrom, setPlanFrom] = useState<{ go: boolean; at: number }>({ go: false, at: 0 })
  const [answering, setAnswering] = useState(false)
  const showToast = useStore((s) => s.showSpaceToast)
  const steps = v2Steps(needConnect ? 0 : 1, askPlan ?? true)
  const step = steps[Math.min(at, steps.length - 1)]
  const readyInfos = (readyIds ?? []).map((id) => after?.clis.find((c) => c.id === id)).filter((c): c is CliInfo => !!c)
  const trs = tr as (key: string) => string
  const figRef = useRef<HTMLSpanElement>(null)
  const fromRef = useRef<DOMRect | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  // ── 小E 说话：一个播放器管到底；被新的一句打断时旧的那句的结束回调不再算数（sayN） ──
  const voiceRef = useRef<ReturnType<typeof createGuideVoice> | null>(null)
  if (!voiceRef.current) {
    voiceRef.current = createGuideVoice({
      makeAudio: (url) => new Audio(url) as unknown as AudioLike,
      soundEnabled: () => isSoundEnabled(),
      now: () => performance.now(),
      setMouth
    })
  }
  useEffect(() => () => voiceRef.current?.stop(), [])
  const sayN = useRef(0)
  const speak = (key: GuideKey): Promise<GuideSayResult> => {
    const n = ++sayN.current
    setSaid({ key, talking: true })
    const quiet = (): void => { if (n === sayN.current) setSaid((s) => ({ ...s, talking: false })) }
    return (voiceRef.current as ReturnType<typeof createGuideVoice>)
      .say(key, lang, { onEnd: quiet, text: tr(`settings.guide.v.${key}`) })
      .then((r) => { if (r === 'blocked') quiet(); return r })
  }
  /** 选好了：气泡回到这一步的台词，不再挂着「先选一个」 */
  const settle = (): void => {
    if (said.key !== 'pick') return
    voiceRef.current?.stop()
    sayN.current++
    setSaid({ key: SAY_OF[step], talking: false })
  }

  // 权限步点了一档：同上
  useEffect(() => {
    if (choices.picked) settle()
    // 只看「点过」这一下
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choices.picked])

  const start = (): void => {
    fromRef.current = headRect(figRef.current)
    voiceRef.current?.stop()
    setPhase('panel')
    window.setTimeout(() => setIntroGone(true), EXPAND_MS)
  }
  // 面板挂上（Shell 在第一帧之前交出本体）：从她头部那块展开
  const onPanel = (el: HTMLDivElement | null): void => {
    panelRef.current = el
    if (el) expandPanel(el, fromRef.current)
  }
  // 展开后、每进一步：SAY_AFTER_MS 后开口
  useEffect(() => {
    if (phase !== 'panel') return
    const t = window.setTimeout(() => void speak(SAY_OF[step]), SAY_AFTER_MS)
    return () => window.clearTimeout(t)
    // 只看换步；换语言不重说
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, step])

  // 确认后查回来了（AgentOnboarding 等完三家）：定下要不要「连 AI」这一步，并从权限步往前走一步（连 AI 或派第一件事）
  useEffect(() => {
    if (!readyIds || needConnect !== null) return
    setNeedConnect(readyIds.length === 0)
    setAt((i) => i + 1)
    // 只看「查回来」那一下
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyIds])

  // ── 能不能继续：权限步的「继续」就是确认，所以按「点过一档、放开已勾确认」算；任务步要「有一件事 ＋ 交给谁」 ──
  const state: V2State = { view, permConfirmed: choices.picked && !choices.needAck, task: task.task, own: task.own, agent: taskAgent(task.agent, readyInfos), ready: readyIds ?? [] }
  const agent = state.agent
  const busy = choices.busy || judging || answering || !!after?.landing
  const canNext = v2CanNext(step, state) && !busy
  /** 确认过了（权限已写盘）：「返回」只在确认之后的几步里退，不再回到权限 / 方式（要改就去设置里改） */
  const confirmed = needConnect !== null
  const canBack = at > 0 && !busy && (!confirmed || step === 'plan' || steps[at - 1] === 'connect')
  const nudge = (): void => {
    if (busy) return
    const sel = step === 'perm' ? (choices.picked && choices.needAck ? '[data-risk-ack]' : '[data-choice="chatPermission"]') : `[data-nudge="${nudgeTarget(step, state)}"]`
    const el = panelRef.current?.querySelector<HTMLElement>(sel)
    if (el) {
      el.removeAttribute('data-shake')
      void el.offsetWidth
      el.setAttribute('data-shake', '')
      el.scrollIntoView({ block: 'nearest', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
    void speak('pick')
  }
  /** 「开始」：把收集到的交出去（交接口 V2Go，见上） */
  const go = (): void => {
    const cli = readyIds?.find((id) => id === agent)
    if (!after || !cli) return
    const v = view ?? 'canvas'
    voiceRef.current?.stop()
    after.onGo({ view: v, cli, text: v2TaskText(v, task.task, task.own, trs), choice: task.choice })
  }
  const goNext = (): void => {
    if (step === 'perm') { void choices.confirm(); return }
    if (step === 'task') { if (askPlan) toPlan(true); else go(); return }
    setAt((i) => Math.min(i + 1, steps.length - 1))
  }
  const toPlan = (goAfter: boolean): void => {
    setPlanFrom({ go: goAfter, at })
    setAt(steps.length - 1)
  }
  /** 改进计划那一步作答：先记下答案，再接着落地。没存上也照样进去，说一声就行 —— 不能因为这一问把人挡在外面 */
  const answerPlan = (yes: boolean): void => {
    setAnswering(true)
    void setImprove(yes)
      .then(() => tr(yes ? 'settings.improve.join.done' : 'settings.improve.join.declined'), () => tr('settings.improve.failed'))
      .then((text) => {
        showToast({ text, actions: [] })
        setAnswering(false)
        if (planFrom.go) go()
        else leave()
      })
  }
  /** 先进去看看 / 先不派：不派任务，改进计划还没问的先问完 */
  const look = (): void => { if (askPlan) toPlan(false); else leave() }
  /** 不派任务直接落地 */
  const leave = (): void => {
    voiceRef.current?.stop()
    after?.onLook({ view })
  }
  /** 连 AI 步在某张卡上点了「直接使用」：他选的就是这一家，带着它到任务步 */
  const pickCard = (cli: BuiltinAgentId): void => {
    setTask((t) => ({ ...t, agent: cli }))
    setAt(steps.indexOf('task'))
  }

  // ── 跳过：已选的存下、没选的用默认（权限预选是标准档），直接落地；权限确认过了就只是「不派任务直接落地」 ──
  const skip = (): void => {
    setSkipOpen(false)
    if (confirmed) { leave(); return }
    voiceRef.current?.stop()
    void choices.confirm({ skip: true })
  }
  // 跳过确认框关掉后焦点还回去（2026-12-18 v2 终审 M1）：打开时记下当时的焦点；关掉时它还在页面里就回它，
  // 不在了 —— 面板阶段回 Shell 的标题 h1（Shell 的 trapPaused 真 → 假那一下走 returnFocusTo，返回 null 就回标题），开场阶段回「开始」
  const skipFromRef = useRef<HTMLElement | null>(null)
  const openSkip = (): void => {
    const a = document.activeElement
    skipFromRef.current = a instanceof HTMLElement && a !== document.body ? a : null
    setSkipOpen(true)
  }
  const takeSkipFrom = (): HTMLElement | null => {
    const el = skipFromRef.current
    skipFromRef.current = null
    return el && el.isConnected ? el : null
  }
  // 交给 Shell：刚关的是跳过框就用记下的那个；不是（别的叠层，如 OmpSetupPanel）照旧走外面给的
  const shellReturnFocus = (): HTMLElement | null => (skipFromRef.current ? takeSkipFrom() : returnFocusTo())
  const skipWasOpenRef = useRef(false)
  useEffect(() => {
    const was = skipWasOpenRef.current
    skipWasOpenRef.current = skipOpen
    if (!was || skipOpen || phase === 'panel') return
    // 开场阶段没有 Shell，自己还
    ;(takeSkipFrom() ?? document.querySelector<HTMLElement>('.fr2-intro-go'))?.focus({ preventScroll: true })
    // phase 只在关框那一下读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skipOpen])

  // Esc 开 / 关「跳过确认」；⌘↩ = 继续。里面的控件自己接住了 Esc（弹层、说明）就不管
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyRef.current = (e) => {
    if (e.defaultPrevented || trapPaused || busy) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (skipOpen) setSkipOpen(false)
      else openSkip()
      return
    }
    if (isCommitEnter(e) && (e.metaKey || e.ctrlKey) && phase === 'panel' && !skipOpen) {
      e.preventDefault()
      if (canNext) goNext()
      else nudge()
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const skipNoRef = useRef<HTMLButtonElement>(null)
  const skipBoxRef = useRef<HTMLDivElement>(null)
  usePopOrigin(skipBoxRef, skipOpen)
  useLayoutEffect(() => {
    if (skipOpen) skipNoRef.current?.focus({ preventScroll: true })
  }, [skipOpen])

  const laterBtn = (
    <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm fr2-later" disabled={busy} onClick={openSkip}>
      {tr('settings.guide.ob.later')}
    </button>
  )

  return (
    <>
      {!introGone && (
        <IntroStage mouth={mouth} leaving={phase === 'panel'} onSay={() => speak('intro')} onStart={start} figRef={figRef} covered={skipOpen} />
      )}
      {phase === 'panel' && (
        <FirstRunShell
          screen={judging ? 'judging' : 'choices'}
          sub={step === 'connect' ? `connect/${after?.connect?.sub ?? ''}` : step}
          title={step === 'connect' && after?.connect?.title ? after.connect.title : tr(TITLE_OF[step])}
          note={choices.notice ? tr(choices.notice) : NOTE_OF[step] && !(step === 'connect' && after?.connect?.title) ? tr(NOTE_OF[step] as TKey) : undefined}
          noteAlert={!!choices.notice}
          headEnd={<span className="fr2-head-end">{choices.headEnd}{step !== 'plan' && laterBtn}</span>}
          steps={steps.map((s) => tr(`settings.guide.step.${s}`))}
          stepAt={at}
          say={{ key: said.key, text: tr(`settings.guide.c.${said.key}`), full: tr(`settings.guide.v.${said.key}`), talking: said.talking, mouth }}
          next={{ label: tr(step === 'task' ? 'settings.guide.task.go' : 'settings.guide.ob.next'), onClick: goNext, busy }}
          nextDisabled={!canNext}
          onNudge={nudge}
          onBack={canBack ? () => setAt((i) => (step === 'plan' ? planFrom.at : Math.max(0, i - 1))) : undefined}
          pair={step === 'plan' ? { no: tr('settings.improve.join.no'), yes: tr('settings.improve.join.yes'), onPick: answerPlan, disabled: busy } : undefined}
          alt={after && (step === 'connect' || step === 'task')
            ? { label: tr(step === 'connect' ? 'settings.guide.conn.look' : 'settings.guide.task.skip'), onClick: look, disabled: busy }
            : undefined}
          extra={step === 'connect' ? after?.connect?.extra : undefined}
          trapPaused={trapPaused || skipOpen}
          returnFocusTo={shellReturnFocus}
          fit={step !== 'view' && step !== 'task'}
          panelRef={onPanel}
        >
          {step === 'view' && <ViewStep value={view} onPick={(v) => { setView(v); rememberV2View(v); settle() }} />}
          {step === 'perm' && <div className="fr2-perm">{choices.main}</div>}
          {/* 连 AI：内容由 AgentOnboarding 摆（三张卡 / 装 / 登录），外面一层是「没连上就点继续」时晃的那一块 */}
          {step === 'connect' && after?.connect && <div className="fr2-conn" data-nudge="options">{after.connect.render(pickCard)}</div>}
          {step === 'plan' && <ImproveDetails kind="join" />}
          {step === 'task' && (
            <TaskStep view={view ?? 'canvas'} ready={readyInfos} value={task} onChange={(v) => { setTask(v); settle() }} />
          )}
        </FirstRunShell>
      )}
      {skipOpen && (
        <div className="fr2-skip" data-pop-scrim="" onMouseDown={() => setSkipOpen(false)}>
          <div
            ref={skipBoxRef}
            className="ui-card fr2-skip-box"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="fr2-skip-h"
            aria-describedby="fr2-skip-p"
            data-pop="panel"
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              // 两颗按钮之间来回（底下的面板这时不接 Tab：Shell 的陷阱暂停了）
              if (e.key !== 'Tab') return
              e.preventDefault()
              const btns = Array.from(e.currentTarget.querySelectorAll('button'))
              const i = btns.indexOf(document.activeElement as HTMLButtonElement)
              btns[(i + (e.shiftKey ? -1 : 1) + btns.length) % btns.length]?.focus()
            }}
          >
            <h3 id="fr2-skip-h" className="fr2-skip-h">{tr('settings.guide.skip.title')}</h3>
            <p id="fr2-skip-p" className="fr2-skip-p">{tr('settings.guide.skip.body')}</p>
            <div className="fr2-skip-acts">
              <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" data-skip="yes" onClick={skip}>{tr('settings.guide.skip.yes')}</button>
              <button type="button" ref={skipNoRef} className="ui-btn ui-btn--primary ui-btn--sm" data-skip="no" onClick={() => setSkipOpen(false)}>{tr('settings.guide.skip.no')}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
