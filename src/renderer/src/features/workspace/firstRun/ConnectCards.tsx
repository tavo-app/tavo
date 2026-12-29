import { useEffect, useState, type MouseEvent, type MutableRefObject } from 'react'
import type { InstallPlan, AgentInstallInfo, AgentKind, CliAuthState } from '../../../../../shared/types'
import { cardButtonVariant, cliCardState, harnessCardReady, type OnboardingStep } from '../../../../../shared/onboardingCard'
import { nativeHarnessAction } from '../../../../../shared/nativeHarness'
import type { BuiltinAgentId } from '../../../../../shared/agentIds'
import { CliBrandIcon } from '../../../ui/CliBrandIcon'
import { Dango, type DangoState } from '../../../ui/mascot/Dango'
import { ChevronDownIcon } from '../../../ui/Icons'
import { MotionDisclosure } from '../../../ui/motion/MotionDisclosure'
import { DUR_MED_MS } from '../../../ui/motion/durations'
import { useT } from '../../../i18n.ts'
import { harnessActionRun, harnessActionText, type NativeHarnessHandle } from '../useNativeHarness'

/** 展示顺序。**不用 Object.keys(plan)** —— 那样顺序跟着对象字面量走，
 *  将来重排 installPlan 的字段会静默改变界面顺序。这里显式定死（AgentOnboarding 的并发探测也用这一份）。 */
export const AGENT_KINDS: AgentKind[] = ['claude', 'codex']

/** 厂商行 = 用什么登录（设计稿 4.2 A 屏） */
const VENDOR_KEY = {
  claude: 'settings.onboarding.vendorClaude',
  codex: 'settings.onboarding.vendorCodex'
} as const satisfies Record<AgentKind, string>

/** 三张卡的按钮同一副类名，实底 / 次级只看这张卡卡在哪一步 */
const btnClass = (step: OnboardingStep): string => `onb-btn ui-btn ui-btn--lg ui-btn--${cardButtonVariant(step)}`

export function ConnectCards(p: {
  plan: InstallPlan
  auth: Partial<Record<AgentKind, CliAuthState>>
  harness: NativeHarnessHandle
  // 首启只认内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
  onUse: (cli: BuiltinAgentId) => void
  onInstall: (cli: AgentKind, cmd: string) => void
  onLogin: (cli: AgentKind) => void
  /** 点开叠层面板（CliSetupPanel / OmpSetupPanel）的那颗按钮记在这里：叠层关掉后 Shell 把焦点还给它 */
  resumeRef?: MutableRefObject<HTMLElement | null>
  /** 正在落到起步项目（点了「直接使用」/ 登录成功 / 先进去看看）：落的是哪一家。那家的「直接使用」转圈（aria-busy），
   *  卡上其余按钮一律禁用 —— 落地要建目录、存盘，这一会儿再点别的不该悄悄没反应（终审 Minor 5） */
  landing?: BuiltinAgentId | 'frame' | null
}): JSX.Element {
  const { plan, auth, harness, onUse, onInstall, onLogin, resumeRef } = p
  const locked = !!p.landing
  const tr = useT()
  /** 第 3 层「都没有账号？」展开了没有 */
  const [noAcct, setNoAcct] = useState(false)
  const press = (e: MouseEvent<HTMLElement>): void => {
    if (resumeRef) resumeRef.current = e.currentTarget
  }

  // 展开后把展开体滚进视野（同权限屏）：矮窗口里它长在中间那块下沿之外。等 MotionDisclosure 放完再滚，'nearest' = 看得见就不动
  useEffect(() => {
    if (!noAcct) return
    const id = window.setTimeout(() => {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
      document.getElementById('onb-noacct-body')?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
    }, DUR_MED_MS + 20)
    return () => window.clearTimeout(id)
  }, [noAcct])

  const shell = (o: {
    key: string
    icon: JSX.Element
    name: string
    vendor: string
    /** 装好且登录好 = 可用：图标原色；否则置灰 */
    ready: boolean
    err?: string
    dango: DangoState
    action: JSX.Element | null
  }): JSX.Element => (
    <div className="onb-card" key={o.key}>
      {/* 外层是不动的渐变遮罩（以卡片右下角为圆心，往中心渐隐），里层才是挪动的团子 */}
      <span className="onb-card-dango" aria-hidden="true">
        <span className="onb-card-dango-in"><Dango state={o.dango} size={144} /></span>
      </span>
      <div className="onb-card-head">
        {/* 可用 = 原色，不可用 = 灰（置灰在 CSS 的 .is-off 上）。**颜色不能是唯一信号**：同一件事用 aria-label 说给读屏听 */}
        <span
          className={`onb-card-logo${o.ready ? '' : ' is-off'}`}
          role="img"
          aria-label={tr(o.ready ? 'settings.onboarding.a11yReady' : 'settings.onboarding.a11yNotReady', { name: o.name })}
        >
          {o.icon}
        </span>
        <div className="onb-card-id">
          <div className="onb-card-name">{o.name}</div>
          <div className="onb-card-vendor">{o.vendor}</div>
        </div>
      </div>
      {o.err && <div className="onb-card-err" role="alert">{o.err}</div>}
      {o.action}
    </div>
  )

  const card = (key: AgentKind, info: AgentInstallInfo): JSX.Element => {
    const st = auth[key]
    const installed = !!st?.installed
    // **null 是「读不到」** —— 它和「没登录」的下一步动作相同（去登录），由纯函数统一判（shared/onboardingCard.ts）
    const loggedIn = st?.status ? st.status.loggedIn : null
    const best = info.options[0]
    const { ready, step } = cliCardState({ installed, loggedIn, hasInstallOption: !!best })
    return shell({
      key,
      icon: <CliBrandIcon cliId={key} size={38} radius={0} />,
      name: info.name,
      vendor: tr(VENDOR_KEY[key]),
      ready,
      dango: !installed ? 'bg' : loggedIn === null ? 'idle' : ready ? 'done' : 'wait',
      action: step === 'use' ? (
        // 已经能用：按钮就是出口（落地在任务 10）
        <button type="button" className={btnClass(step)} disabled={locked} aria-busy={p.landing === key} onClick={() => onUse(key)}>
          {tr('settings.onboarding.use')}
        </button>
      ) : step === 'login' ? (
        <button type="button" className={btnClass(step)} disabled={locked} onClick={(e) => { press(e); onLogin(key) }}>
          {tr('settings.onboarding.login')}
        </button>
      ) : (
        // 点「安装」就是直接装第一条（官方脚本）；没有可用方式时禁用
        <button type="button" className={btnClass(step)} disabled={step === 'none' || locked} onClick={(e) => { if (!best) return; press(e); onInstall(key, best.cmd) }}>
          {tr(step === 'none' ? 'settings.onboarding.noOption' : 'settings.onboarding.install')}
        </button>
      )
    })
  }

  /** 随包的原生 Harness：不用装，只差「选服务商 → 登录 → 挑模型」 */
  const nativeCard = (): JSX.Element => {
    const v = harness.view
    const action = nativeHarnessAction(v)
    const ready = harnessCardReady(v.k)
    // 配好了 = 直接使用（实底）；还要配置 / 重查 = 和登录同一类，次级
    const step: OnboardingStep = ready ? 'use' : 'login'
    return shell({
      key: 'native',
      icon: <CliBrandIcon cliId="omp" bundled size={38} radius={0} />,
      name: tr('roles.harness.omp'),
      vendor: tr('settings.onboarding.vendorNative'),
      ready,
      err: harness.openFailed ? tr('settings.nativeHarness.openFail') : undefined,
      dango: v.k === 'missing' ? 'err' : ready ? 'done' : v.k === 'checking' || v.k === 'unreadable' ? 'idle' : 'wait',
      action: ready ? (
        <button type="button" className={btnClass(step)} disabled={locked} aria-busy={p.landing === 'omp'} onClick={() => onUse('omp')}>
          {tr('settings.onboarding.use')}
        </button>
      ) : action === 'none' ? null : (
        <button type="button" className={btnClass(step)} disabled={locked} onClick={(e) => { press(e); harnessActionRun(harness, action) }}>
          {harnessActionText(tr, action)}
        </button>
      )
    })
  }

  return (
    <>
      <div className="onb-cards">
        {/* 遍历 AgentKind，不写死几行 —— 有过一次数据加了、这里忘了改的教训。加下一个 CLI 时这里不用再动 */}
        {AGENT_KINDS.map((k) => card(k, plan[k]))}
        {nativeCard()}
      </div>

      {/* 第 3 层：一行一颗 ghost（设计稿第 2 节「1 行，静止时全收起」），长相与权限屏那一行同一套（.frc-row / .frc-chev） */}
      <div className="frc-row onb-noacct-row-head">
        <button type="button" className="onb-noacct ui-btn ui-btn--ghost ui-btn--sm" disabled={locked} aria-expanded={noAcct} aria-controls="onb-noacct-body" onClick={() => setNoAcct((v) => !v)}>
          {tr('settings.onboarding.noAccount')}
          <ChevronDownIcon size={12} className="frc-chev" aria-hidden="true" />
        </button>
      </div>
      <MotionDisclosure open={noAcct} id="onb-noacct-disc">
        <div id="onb-noacct-body" className="onb-noacct-body">
          <div className="onb-noacct-item">
            <span className="onb-noacct-text">{tr('settings.onboarding.noAccountKey')}</span>
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={locked} onClick={(e) => { press(e); harness.open() }}>
              {tr('settings.onboarding.noAccountGo')}
            </button>
          </div>
          <div className="onb-noacct-item">
            <span className="onb-noacct-text">{tr('settings.onboarding.noAccountLocal')}</span>
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={locked} onClick={(e) => { press(e); harness.open() }}>
              {tr('settings.onboarding.noAccountGo')}
            </button>
          </div>
        </div>
      </MotionDisclosure>
    </>
  )
}
