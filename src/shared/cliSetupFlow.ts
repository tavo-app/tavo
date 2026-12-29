// 「装 → 登录」这条首次设置链路的状态归约（纯函数）。
//
// 原来写在 CliSetupPanel.tsx 的 CliSetupDialog 里（一个 effect 里的 apply + 几处 setStep）。
// 首启 C 期起首启 A 屏也要在面板里装 / 登录，必须和现有弹窗共用**同一份**规则，不另写一份 ——
// 两份迟早一边修了一边没修（用户被「重复逻辑、补丁摞补丁」坑过）。订阅与动作在
// renderer/src/features/agentChat/useCliSetupFlow.ts；这里只管「状态 + 事件 → 新状态」。
import type { AgentKind, CliAuthStatus, InstallState } from './types'

export type SetupStep =
  /** 还没动手，摆着命令等用户点「开始安装」。**命令必须看得见** */
  | { k: 'confirm' }
  | { k: 'installing'; state: InstallState }
  /** stopped = 用户自己停掉的（主进程 phase=canceled）。**看 phase，不比对错误原文**：原文随主进程语言变，
   *  原来只认中文那句，英文界面下取消被说成「安装未完成」（C 期任务 5，复核 T4-c2） */
  | { k: 'failed'; error: string; output: string[]; stopped?: true }
  /** 装好了，接着登录 —— 同一条链路，不让用户再点一次 */
  | { k: 'login' }
  | { k: 'ready'; status: CliAuthStatus | null }

export type SetupEvent =
  /** 点了开始安装：先摆「正在准备…」，不等主进程第一条推送。哪一家只信 setupNext 的 cli 参数（复核 T4-m3：事件里不再另带一份） */
  | { t: 'begin'; now: number; preparing: string }
  /** 主进程推来的安装状态（或从快照恢复的那一份）。别家的状态忽略 */
  | { t: 'install-state'; s: InstallState; fallbackError: string }
  /** startInstall 没起来（被拒 / 抛错） */
  | { t: 'start-failed'; error: string }
  | { t: 'login-done'; status: CliAuthStatus | null }

/** 安装状态到了头（失败 / 取消 / 装好）：弹窗要从胶囊还原、关掉小游戏 */
export function installSettled(s: InstallState): boolean {
  return s.phase === 'failed' || s.phase === 'done' || s.phase === 'canceled'
}

export function setupNext(step: SetupStep, cli: AgentKind, e: SetupEvent): SetupStep {
  switch (e.t) {
    case 'begin':
      return { k: 'installing', state: { cli, phase: 'running', step: e.preparing, startedAt: e.now, updatedAt: e.now } }
    case 'install-state': {
      const s = e.s
      if (s.cli !== cli) return step
      // 主进程只在「没有停止原因」（用户点了取消）时报 canceled；超时这类带原因的停止报 failed（cliAuth/install.ts requestStop）
      if (s.phase === 'canceled') return { k: 'failed', error: s.error || e.fallbackError, output: s.output ?? [], stopped: true }
      if (s.phase === 'failed') return { k: 'failed', error: s.error || e.fallbackError, output: s.output ?? [] }
      if (s.phase === 'done') return { k: 'login' }
      return { k: 'installing', state: s }
    }
    case 'start-failed':
      return { k: 'failed', error: e.error, output: [] }
    case 'login-done':
      return { k: 'ready', status: e.status }
  }
}

/** 弹窗整体：步骤 ＋ 是不是缩成了右下角的胶囊。
 *  **最小化是状态机里的一个明确状态**（首启 C 期任务 4，复核 T1-I2）：叠在首启面板上时，
 *  面板据此只在弹窗真展开时暂停自己的焦点陷阱，缩成胶囊后陷阱照常工作。 */
export type SetupFlow = { step: SetupStep; minimized: boolean }
export type FlowEvent = SetupEvent | { t: 'minimize' } | { t: 'restore' }

export function initialFlow(from: 'install' | 'login'): SetupFlow {
  return { step: from === 'login' ? { k: 'login' } : { k: 'confirm' }, minimized: false }
}

export function flowNext(f: SetupFlow, cli: AgentKind, e: FlowEvent): SetupFlow {
  if (e.t === 'minimize') return f.minimized ? f : { ...f, minimized: true }
  if (e.t === 'restore') return f.minimized ? { ...f, minimized: false } : f
  const step = setupNext(f.step, cli, e)
  // 到头了就从胶囊还原：失败要给他看输出、装好要接着登录（别家的状态不算）
  const minimized = e.t === 'install-state' && e.s.cli === cli && installSettled(e.s) ? false : f.minimized
  return step === f.step && minimized === f.minimized ? f : { step, minimized }
}
