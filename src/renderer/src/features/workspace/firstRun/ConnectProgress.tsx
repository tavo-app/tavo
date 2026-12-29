// 连 AI 屏 A 的子状态：正在装 / 去登录 / 没装上（首启 C 期任务 5；设计稿 docs/superpowers/specs/2026-11-25-首次启动引导-design.md 4.2「A 的子状态」）。
//
// **在同一块首启面板里换内容，不再叠第二层弹窗。** 原来点「安装 / 登录」会在面板上再叠一层 CliSetupPanel 的灯箱，
// 安装中还能缩成右下角胶囊 —— 那个胶囊在首启模态外面，键盘和读屏够不到（复核 T4-m1）。
//
// **状态机只有一份**：步骤、快照恢复、唯一槽位、按 taskId 取消、autoStart 都在任务 4 的共享件里
// （shared/cliSetupFlow.ts 归约 ＋ agentChat/useCliSetupFlow.ts 订阅与动作），这里只管「这一步在面板里长什么样」。
// 别在这里另存步骤、另订阅 onInstall、另调 startInstall —— 两份迟早一边修了一边没修（用户被补丁摞补丁坑过）。
//
// 分工（Shell 的头 / 中 / 页脚各由谁画）：
//   · 中间那块（.fr-main）= 本组件 ConnectProgress（状态机挂在它身上，回三张卡时卸载）；
//   · 标题 = AgentOnboarding 按 onPhase 报上来的子状态取 progressTitleKey，Shell 用 SwapText 换；子状态变了 Shell 播换内容过渡（`sub`）；
//   · 页脚 = ConnectProgressFoot（同文件），「取消安装」经 cancelRef 调回这里（要等主进程真停下来再回三张卡）。
//   「装好提醒我」「登录好了」两条提醒挂在常驻的 AgentOnboarding —— 本组件会卸载，挂在这里就听不到了。
//
// 03b「CLI 安装引导边界补充」照守：唯一安装槽位与按 window / taskId 取消（都在 hook 里）、`done` 只表示安装验证通过、
// 关面板（先进去看看）不杀安装、**装完必须明确点登录**（去登录那一屏只摆一颗「打开浏览器登录」，点了才挂 CliLoginPanel 起登录进程）。
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import type { AgentKind, CliAuthStatus } from '../../../../../shared/types'
import type { SetupStep } from '../../../../../shared/cliSetupFlow'
import { installFeedback } from '../../../../../shared/cliInstallFeedback'
import { installActivity } from '../../../../../shared/cliInstallActivity'
import { useCliSetupFlow } from '../../agentChat/useCliSetupFlow'
import { CliLoginPanel } from '../../agentChat/CliLoginPanel'
import { CliBrandIcon } from '../../../ui/CliBrandIcon'
import { ChevronDownIcon } from '../../../ui/Icons'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { RollingNumber } from '../../../ui/motion/RollingNumber'
import { SwapText } from '../../../ui/motion/SwapText'
import { SmoothWidth } from '../../../ui/motion/SmoothWidth'
import { nextUntriedOption } from '../../../../../shared/cliInstallPolicy'
import { useT } from '../../../i18n.ts'

/** 点了「打开浏览器登录」后这么久没回音，第 3 层露出「换一家试试」（设计稿 4.2） */
export const LOGIN_SLOW_MS = 60_000

/** 面板里看得见的三种子状态（确认屏不出现：在首启里点「安装」那一下就是确认，hook 的 autoStart 直接开装） */
export type ProgressPhase = 'installing' | 'login' | 'failed'
type Fold = 'log' | 'other' | 'why'

export function progressTitleKey(phase: ProgressPhase): 'settings.onboarding.installingTitle' | 'settings.onboarding.loginTitle' | 'settings.onboarding.failedTitle' {
  return phase === 'installing' ? 'settings.onboarding.installingTitle' : phase === 'login' ? 'settings.onboarding.loginTitle' : 'settings.onboarding.failedTitle'
}

const phaseOf = (step: SetupStep): ProgressPhase =>
  step.k === 'failed' ? 'failed' : step.k === 'login' || step.k === 'ready' ? 'login' : 'installing'

export function ConnectProgress(p: {
  cli: AgentKind
  name: string
  /** 点「安装」时那条命令（installPlan 的第一条，官方脚本）；只登录时为空串 */
  cmd: string
  from: 'install' | 'login'
  /** 「换一家」/ 取消后回三张卡 */
  onBack: () => void
  /** 先进去看看。keepInstalling = 安装还在跑（装好要提醒一句） */
  onLookAround: (keepInstalling: boolean) => void
  onLoggedIn: (status: CliAuthStatus) => void
  /** 子状态变了报给 AgentOnboarding（它据此换标题、Shell 据此播换内容过渡） */
  onPhase?: (phase: ProgressPhase, stopping: boolean) => void
  /** 页脚「取消安装」经这里调回来：要等主进程真停下来（canceled）才回三张卡 */
  cancelRef?: MutableRefObject<(() => void) | null>
}): JSX.Element {
  const { cli, name, cmd, from, onLoggedIn } = p
  const tr = useT()
  const flow = useCliSetupFlow({ cli, from, installCmd: cmd, autoStart: from === 'install' })
  const { step } = flow
  /** 此刻在跑（或最后跑的）是哪条命令：「看安装过程」第一行就是它的原文 */
  const [curCmd, setCurCmd] = useState(cmd)
  /** 这一轮试过的命令（修订 1）：「用 {via} 再试」只挑还没试过的，免得在两条之间来回跳 */
  const [tried, setTried] = useState<string[]>(() => (cmd ? [cmd] : []))
  /** 开装只走这里：记下这条、显示它的原文、交给共享状态机 */
  const run = (c: string): void => {
    setCurCmd(c)
    setTried((t) => (t.includes(c) ? t : [...t, c]))
    flow.begin(c)
  }
  /** 第 3 层同一时刻至多展开一个 */
  const [fold, setFold] = useState<Fold | null>(null)
  /** 请主进程停下之后要做什么：回三张卡，或换一条命令接着装（唯一槽位：旧的真停了才能开新的） */
  const [afterStop, setAfterStop] = useState<null | 'back' | { cmd: string }>(null)
  const [loginOpen, setLoginOpen] = useState(false)
  const [slow, setSlow] = useState(false)
  const [now, setNow] = useState(Date.now())
  const backRef = useRef(p.onBack)
  backRef.current = p.onBack

  /** 快照读回来、决定要不要重新开装之前（见下面 kicked 那段）：上一次留下的「没装上」不当真 */
  const [fresh, setFresh] = useState(true)
  // 停下之后：用户停掉的（stopped）照 afterStop 走；停的途中照旧显示「正在装」，不闪一下「没装上」
  const settling = afterStop !== null && step.k === 'failed' && step.stopped
  const stale = fresh && from === 'install' && step.k === 'failed'
  const phase: ProgressPhase = settling || stale ? 'installing' : phaseOf(step)
  const onPhaseRef = useRef(p.onPhase)
  onPhaseRef.current = p.onPhase
  // layout effect：父层换标题在这一帧画出来之前完成，标题和内容不会错一帧。第二个参数 = 正在等主进程停下（页脚那颗禁用、写「正在停止…」）
  useLayoutEffect(() => { onPhaseRef.current?.(phase, afterStop !== null) }, [phase, afterStop])
  useEffect(() => { setFold(null) }, [phase])

  useEffect(() => {
    if (!(step.k === 'failed' && step.stopped) || afterStop === null) return
    if (afterStop === 'back') { backRef.current(); return }
    setAfterStop(null)
    run(afterStop.cmd)
    // run / flow.begin 每次渲染新建（任务 4 担忧）：只看步骤变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, afterStop])

  // 主进程拒了这次取消（不是这个窗口发起的任务）：canceled 不会来了，别一直「正在停止…」
  useEffect(() => {
    if (flow.actionError) setAfterStop(null)
  }, [flow.actionError])

  // 从别处接上的任务（快照恢复 / 设置页起的那次）：显示它自己在跑的命令，并算作这一轮试过
  useEffect(() => {
    const live = step.k === 'installing' ? step.state.cmd : undefined
    if (live && live !== curCmd) {
      setCurCmd(live)
      setTried((t) => (t.includes(live) ? t : [...t, live]))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  // 快照里是上一次「没装上 / 已取消」（主进程留着最后一份状态），hook 会照原样恢复并停掉 autoStart。
  // 但在首启里他刚点的就是「安装」—— 那一下就是确认，直接重新装，不把上一次的失败端到他面前
  const kicked = useRef(false)
  useEffect(() => {
    if (!flow.hydrated || kicked.current) return
    kicked.current = true
    if (from === 'install' && step.k === 'failed' && cmd) run(cmd)
    setFresh(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow.hydrated])

  useEffect(() => {
    if (step.k !== 'installing') return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [step.k])

  useEffect(() => {
    if (!loginOpen) return
    const id = window.setTimeout(() => setSlow(true), LOGIN_SLOW_MS)
    return () => window.clearTimeout(id)
  }, [loginOpen])

  const stop = (then: 'back' | { cmd: string }): void => {
    // 还没真开装（快照还没读回来）：没有要停的，直接走
    if (step.k !== 'installing') {
      if (then === 'back') p.onBack()
      else run(then.cmd)
      return
    }
    setAfterStop(then)
    flow.showError('')
    flow.cancel()
  }
  // 页脚「取消安装」调回来的入口：提交后再挂，不在渲染里改 ref（修订 1）
  useLayoutEffect(() => {
    if (p.cancelRef) p.cancelRef.current = () => stop('back')
  })

  const toggle = (f: Fold): void => setFold((cur) => (cur === f ? null : f))
  const foldBtn = (f: Fold, label: string): JSX.Element => (
    <button type="button" className="fr-sub-toggle ui-btn ui-btn--ghost ui-btn--sm" aria-expanded={fold === f} aria-controls={`fr-sub-${f}`} onClick={() => toggle(f)}>
      {label}
      <ChevronDownIcon size={12} className="frc-chev" aria-hidden="true" />
    </button>
  )
  const others = flow.options.filter((o) => o.cmd !== curCmd)
  const icon = <span className="fr-sub-logo" aria-hidden="true"><CliBrandIcon cliId={cli} size={32} radius={0} /></span>
  const err = flow.actionError ? <p className="fr-sub-err" role="alert">{flow.actionError}</p> : null

  if (phase === 'installing') {
    const state = step.k === 'installing' ? step.state : null
    const secs = state ? Math.max(0, Math.floor((now - (state.startedAt ?? now)) / 1000)) : 0
    // 安装器自己最后打出来的那行字（主进程原样透传）；还没有就说在哪个阶段。数字不编百分比
    const stepLine = state ? (state.step || installActivity(state, now).stage) : tr('chat.cliSetup.preparing')
    return (
      <div className="fr-sub">
        <div className="fr-sub-head">
          {icon}
          <div className="fr-sub-prog">
            <div className="ac-setup-bar" role="progressbar" aria-label={tr('chat.cliSetup.installingAria')}>
              <span className="ac-setup-bar-run" />
            </div>
            <div className="fr-sub-line"><RollingNumber text={tr('settings.onboarding.installingFor', { n: secs })} /></div>
            <div className="fr-sub-step"><SwapText text={stepLine} /></div>
          </div>
        </div>
        {err}
        <div className="frc-row fr-sub-row">
          {foldBtn('log', tr('settings.onboarding.showInstall'))}
          {others.length > 0 && foldBtn('other', tr('settings.onboarding.installOther'))}
        </div>
        <MotionDisclosure open={fold === 'log'} id="fr-sub-log-disc">
          <div id="fr-sub-log" className="fr-sub-body">
            <div className="fr-sub-cmd">{curCmd}</div>
            {!!state?.output?.length && <pre className="fr-sub-out">{state.output.join('\n')}</pre>}
          </div>
        </MotionDisclosure>
        <MotionDisclosure open={fold === 'other'} id="fr-sub-other-disc">
          <div id="fr-sub-other" className="fr-sub-body">
            {others.map((o) => (
              <div className="onb-noacct-item" key={o.cmd}>
                <span className="fr-sub-cmd">{o.cmd}</span>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => stop({ cmd: o.cmd })}>{o.via}</button>
              </div>
            ))}
          </div>
        </MotionDisclosure>
      </div>
    )
  }

  if (phase === 'login') {
    return (
      <div className="fr-sub">
        <div className="fr-sub-head">
          {icon}
          <div className="fr-sub-prog">
            {loginOpen ? (
              <CliLoginPanel
                cli={cli}
                displayName={name}
                bare
                autoOpen
                onCancel={p.onBack}
                onDone={(status) => {
                  flow.loginDone(status)
                  onLoggedIn(status)
                }}
              />
            ) : (
              <div className="fr-sub-act">
                <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" disabled={!flow.hydrated} onClick={() => setLoginOpen(true)}>
                  {tr('settings.onboarding.openLogin')}
                </button>
              </div>
            )}
            <div className="fr-sub-line">{tr('settings.onboarding.loginBack')}</div>
          </div>
        </div>
        {err}
        {slow && (
          <div className="frc-row fr-sub-row">
            <button type="button" className="fr-sub-toggle ui-btn ui-btn--ghost ui-btn--sm" onClick={p.onBack}>{tr('settings.onboarding.loginSlowTry')}</button>
          </div>
        )}
      </div>
    )
  }

  // 没装上：一句原因 ＋「用 {via} 再试」—— 按顺序挑这一轮还没试过的那条装法（修订 1：原来在两条之间来回跳）；
  // 都试过了就不出这颗，只剩页脚的「换一家」「先进去看看」
  const failed = step.k === 'failed' ? step : { error: '', output: [] as string[] }
  const fb = installFeedback(failed.error, failed.output)
  const next = nextUntriedOption(flow.options, tried)
  return (
    <div className="fr-sub">
      <div className="fr-sub-head">
        {icon}
        <div className="fr-sub-prog">
          <div className="fr-sub-line">{fb.title}</div>
          {next && (
            <div className="fr-sub-act">
              <button type="button" className="ui-btn ui-btn--primary ui-btn--lg" disabled={!flow.hydrated} onClick={() => run(next.cmd)}>
                {tr('settings.onboarding.retryWith', { via: next.via })}
              </button>
            </div>
          )}
        </div>
      </div>
      {err}
      <div className="frc-row fr-sub-row">{foldBtn('why', tr('settings.onboarding.showWhy'))}</div>
      <MotionDisclosure open={fold === 'why'} id="fr-sub-why-disc">
        <div id="fr-sub-why" className="fr-sub-body">
          <div className="fr-sub-text">{fb.advice}</div>
          <pre className="fr-sub-out">{[failed.error, ...failed.output].filter(Boolean).join('\n')}</pre>
        </div>
      </MotionDisclosure>
    </div>
  )
}

/** 子状态的页脚（Shell 的 .fr-foot.onb-actions）。左 = 退路「先进去看看」，右 = 次级动作；没有实底 */
export function ConnectProgressFoot({ phase, stopping, locked = false, v2 = false, onBack, onLookAround, onCancel }: {
  phase: ProgressPhase
  /** 点了取消（或换装法）、主进程还没报 canceled：那颗禁用、字换成「正在停止…」（修订 1） */
  stopping: boolean
  /** 登录成功、正在落到起步项目（终审 Minor 5）：页脚一律禁用，不许点了没反应 */
  locked?: boolean
  /** 首启 v2 的连 AI 步（任务 5）：页脚由 Shell 的 v2 底栏排（小E · 占位 · 这一颗 · 先进去看看 · 继续），这里只交右边那颗次级动作；
   *  「先进去看看」是底栏的次要按钮（装着的时候点它 = 装好提醒我），不在这里重复 */
  v2?: boolean
  onBack: () => void
  onLookAround: (keepInstalling: boolean) => void
  onCancel: () => void
}): JSX.Element {
  const tr = useT()
  if (v2) {
    return phase === 'installing' ? (
      <button type="button" className="ui-btn ui-btn--secondary ui-btn--lg" data-v2="sub" disabled={stopping || locked} onClick={onCancel}>
        <SmoothWidth><SwapText text={tr(stopping ? 'settings.onboarding.stopping' : 'settings.onboarding.cancelInstall')} /></SmoothWidth>
      </button>
    ) : (
      <button type="button" className="ui-btn ui-btn--secondary ui-btn--lg" data-v2="sub" disabled={locked} onClick={onBack}>{tr('settings.onboarding.pickAnother')}</button>
    )
  }
  if (phase === 'installing') {
    return (
      <>
        <button type="button" className="onb-ghost ui-btn" disabled={locked} onClick={() => onLookAround(true)}>{tr('settings.onboarding.lookAroundNotify')}</button>
        <span className="onb-spacer" />
        <button type="button" className="ui-btn ui-btn--secondary" disabled={stopping || locked} onClick={onCancel}>
          <SmoothWidth><SwapText text={tr(stopping ? 'settings.onboarding.stopping' : 'settings.onboarding.cancelInstall')} /></SmoothWidth>
        </button>
      </>
    )
  }
  if (phase === 'login') {
    return (
      <>
        <span className="onb-spacer" />
        <button type="button" className="ui-btn ui-btn--secondary" disabled={locked} onClick={onBack}>{tr('settings.onboarding.pickAnother')}</button>
      </>
    )
  }
  return (
    <>
      <button type="button" className="onb-ghost ui-btn" disabled={locked} onClick={() => onLookAround(false)}>{tr('settings.onboarding.lookAround')}</button>
      <span className="onb-spacer" />
      <button type="button" className="ui-btn ui-btn--secondary" disabled={locked} onClick={onBack}>{tr('settings.onboarding.pickAnother')}</button>
    </>
  )
}
