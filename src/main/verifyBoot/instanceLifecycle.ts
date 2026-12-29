// 验收 / 试用实例「自己负责死」（2026-11-03）。
//
// 事故（用户：「软件任务里经常开了实例之后不杀，吃满电脑资源」）：验收脚本 / agent 起的 Electron 实例脱离父进程，父脚本被工具超时杀掉、崩溃、
// 对话压缩或会话结束时，脚本的 finally 根本不会执行，实例变成 ppid=1 的孤儿一直跑（实测同时留了 5 个，最长 3 小时 51 分）。
// 收尾靠脚本和提示词都不可靠，所以改成实例自己负责：
//   · 验收实例：记下启动时的父进程，父进程没了（或被 launchd 认领）就自己退出；另有最长存活（默认 40 分钟）兜底。
//   · 试用实例（用户授权了前台）：不跟随父进程——agent 的命令结束后它得留着给用户用——只靠到期自动关（默认 60 分钟）。
//   · 只对「没打包 + 被脚本 / agent 驱动」的实例启用：正式包和用户自己 `npm run dev` 完全不受影响。
import { isHarnessInstance } from './verifyQuiet.ts'

export const DEFAULT_VERIFY_MAX_MINUTES = 40
export const DEFAULT_TRIAL_MAX_MINUTES = 60
const MAX_MINUTES = 240

export interface LifecyclePlan {
  enabled: boolean
  purpose?: 'verify' | 'trial'
  /** 要跟随的父进程 pid；null = 不跟随（试用，或一启动父进程就是 launchd） */
  trackParentPid?: number | null
  expiresAt?: number
}
export interface PlanInput {
  env: NodeJS.ProcessEnv
  packaged: boolean
  argv: readonly string[]
  ppid: number
  now: number
  foregroundGranted: boolean
}

export function planLifecycle(i: PlanInput): LifecyclePlan {
  if (!isHarnessInstance(i.env, i.packaged, i.argv)) return { enabled: false }
  const trial = i.env.EAS_VERIFY_FOREGROUND === '1' && i.foregroundGranted
  const fallback = trial ? DEFAULT_TRIAL_MAX_MINUTES : DEFAULT_VERIFY_MAX_MINUTES
  const raw = Number(i.env.EAS_INSTANCE_MAX_MINUTES)
  const minutes = Number.isFinite(raw) && i.env.EAS_INSTANCE_MAX_MINUTES !== '' ? Math.min(MAX_MINUTES, Math.max(1, raw)) : fallback
  return { enabled: true, purpose: trial ? 'trial' : 'verify', trackParentPid: trial || i.ppid <= 1 ? null : i.ppid, expiresAt: i.now + minutes * 60_000 }
}

/** kill(pid, 0) 探活：成功 = 活着；ESRCH = 没了；EPERM = 活着但不是我们的（算活着） */
export function parentAlive(pid: number, kill: (pid: number, sig: 0) => unknown = process.kill): boolean {
  try { kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

export interface TickerDeps {
  plan: LifecyclePlan
  now: () => number
  parentAlive: (pid: number) => boolean
  currentPpid: () => number
  quit: (why: string) => void
}
/** 每隔几秒调一次 tick：父进程没了 / 被 launchd 认领 / 到期就退出（只退一次） */
export function createLifecycleTicker(d: TickerDeps): { tick: () => void } {
  let done = false
  const go = (why: string): void => { if (!done) { done = true; d.quit(why) } }
  return {
    tick() {
      if (done || !d.plan.enabled) return
      const p = d.plan.trackParentPid
      if (p && (d.currentPpid() <= 1 || !d.parentAlive(p))) return go('父进程已不在（验收实例不留孤儿）')
      if (d.plan.expiresAt !== undefined && d.now() >= d.plan.expiresAt) go('到达最长存活时间')
    }
  }
}
