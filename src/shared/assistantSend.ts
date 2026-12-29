// 个人助理「代发」卡在主进程与渲染层之间的线上形状（设计 §2.3 §3.6）。状态只在主进程（sendCard.ts），渲染层只画。
export type SendCardState = 'awaiting' | 'queued' | 'sent' | 'declined' | 'expired' | 'cancelled' | 'voided'
export type SendReason =
  | 'user' | 'target-changed' | 'target-gone' | 'refused' | 'dropped' | 'cli-missing' | 'needs-open' | 'start-failed' | 'not-yours'
  | 'user-message' | 'superseded' | 'new-chat'
export type TargetNow = 'idle' | 'running' | 'approval' | 'card' | 'notStarted' | 'ended' | 'gone'

export interface SendCardView {
  id: string
  state: SendCardState
  reason?: SendReason
  /** 目标对话名（主进程已清洗截断） */
  name: string
  /** 改不了的身份：项目 · Frame · CLI · 节点短 id */
  where: { project?: string; frame?: string; cli?: string; node: string }
  /** 此刻（实时刷新） */
  now: TargetNow
  /** 上次活动距今（分钟），不知道就不给 */
  idleMinutes?: number
  text: string
  expiresAt: number
  settledAt?: number
}

export const SEND_CARD_TTL_MS = 600_000
export const isTerminalState = (s: SendCardState): boolean => s === 'sent' || s === 'declined' || s === 'expired' || s === 'cancelled' || s === 'voided'

/** 渲染层 assistantTarget 查询的返回：这个节点此刻在画布上是什么样（路由与「点发送再核」都读它） */
export interface TargetSnapshot {
  exists: boolean
  owner?: string
  sessionId?: string; cli?: string; resumeId?: string; resumeCli?: string
  hasRole: boolean; hasWorktree: boolean; hasPlugins: boolean
  lastAt?: number
}
