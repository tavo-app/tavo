export type OnboardingStep =
  /** 还没装：按钮进安装方式 */
  | 'install'
  /** 装了但没登录，或读不到登录状态（读不到也按「去登录」处理：下一步动作一样，而说成「读不到」用户也不知道该干嘛） */
  | 'login'
  /** 已经能用：按钮就是出口 */
  | 'use'
  /** 没有可用的安装方式（数据里一个 option 都没有） */
  | 'none'

export interface OnboardingCardState {
  /** 图标原色 = true，置灰 = false */
  ready: boolean
  step: OnboardingStep
}

/** claude / codex 这类外部 CLI。`loggedIn` 为 null = 读不到（不是「没登录」，但下一步动作相同）。 */
export function cliCardState(input: { installed: boolean; loggedIn: boolean | null; hasInstallOption: boolean }): OnboardingCardState {
  if (!input.installed) return { ready: false, step: input.hasInstallOption ? 'install' : 'none' }
  if (input.loggedIn === true) return { ready: true, step: 'use' }
  return { ready: false, step: 'login' }
}

/** D5（设计稿第 2 节硬指标 3，首启 C 期任务 3）：**能直接走的那颗才亮** —— 只有「直接使用」是实底主按钮，
 *  其余（安装 / 登录 / 配置 / 没有方式）一律次级。三张卡并列、不分主次；两家都就绪时两颗都亮，算一组。 */
export function cardButtonVariant(step: OnboardingStep): 'primary' | 'secondary' {
  return step === 'use' ? 'primary' : 'secondary'
}

/** 随包的原生 Harness：不用装，只差「选服务商 → 登录 → 挑模型」。配好了跟另外两张一样是「直接使用」。 */
export function harnessCardReady(viewKind: string): boolean {
  return viewKind === 'ready'
}

/**
 * 这一页现在该不该显示。
 *
 * `alreadyOpened` 是关键的一位：**「已经有一个能用就不打扰」只在决定要不要弹的那一刻判一次**。
 * 原来每次渲染都判，于是用户在这一页里把登录走完的瞬间整页消失 —— 他既看不到「好了」，
 * 也不知道接下来该干嘛。打开过之后就留着，让那张卡变原色 + 「直接使用」，由他点着出去。
 */
export function shouldShowOnboarding(input: {
  dismissed: boolean
  /** 安装方式清单读回来了没有 */
  planReady: boolean
  /** 每个 CLI 和随包 Harness 的状态都查回来了（少一个就下结论会闪一下） */
  allChecked: boolean
  /** 至少有一个已经能用 */
  anyReady: boolean
  /** 这一页此前已经弹出来过 */
  alreadyOpened: boolean
  /** 本次运行里已经判过一次「有一家可用」：之后登录态抖动（窗口 focus 重查、令牌过期）不许再把这一页弹出来 */
  readySeen: boolean
}): boolean {
  if (input.dismissed || !input.planReady || !input.allChecked) return false
  if (input.alreadyOpened) return true
  if (input.readySeen) return false
  return !input.anyReady
}
