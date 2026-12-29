// 代发路由（纯函数，设计 §3.5）：目标节点的快照 + 主进程会话事实 → 走队列 / 拉起 / 拒绝。
// 「立即投还是排队」不在这里分：队列自己判（session.ts enqueueAssistant），这里只说「目标现在是什么状态」好让卡上写。
import type { SendReason, TargetNow, TargetSnapshot } from '../../shared/assistantSend.ts'

export type { TargetSnapshot }
export interface LiveFacts { alive: boolean; busy: boolean; card: boolean }
export type SendRoute =
  | { kind: 'queue'; sessionId: string; now: TargetNow }
  | { kind: 'resume'; cli: string; resumeId?: string; now: 'notStarted' | 'ended' }
  | { kind: 'refuse'; reason: SendReason }

export function nowOf(snap: TargetSnapshot | null, live: LiveFacts | null): TargetNow {
  if (!snap || !snap.exists) return 'gone'
  if (snap.sessionId && live?.alive) return live.card ? 'card' : live.busy ? 'running' : 'idle'
  return snap.resumeId ? 'ended' : 'notStarted'
}

export function routeSend(i: { snap: TargetSnapshot | null; live: LiveFacts | null; cliAvailable(cli: string): boolean; expectSessionId?: string; expectResumeId?: string }): SendRoute {
  const { snap, live } = i
  if (!snap || !snap.exists) return { kind: 'refuse', reason: 'target-gone' }
  if (snap.owner) return { kind: 'refuse', reason: 'not-yours' }
  // 点发送时才带 expectSessionId（摆卡时记下的）；没带这个键就不比（只想看现在该走哪条）
  if ('expectSessionId' in i && snap.sessionId !== i.expectSessionId) return { kind: 'refuse', reason: 'target-changed' }
  // 没有活会话时「换了段」看 resumeId：摆卡时接着的历史和点发送时不一样 = 用户在节点里点了新对话 / 接上了别的历史（审查 I3）
  if (!snap.sessionId && 'expectResumeId' in i && snap.resumeId !== i.expectResumeId) return { kind: 'refuse', reason: 'target-changed' }
  if (snap.sessionId && live?.alive) return { kind: 'queue', sessionId: snap.sessionId, now: nowOf(snap, live) as TargetNow }
  if (snap.hasRole || snap.hasWorktree || snap.hasPlugins) return { kind: 'refuse', reason: 'needs-open' }
  if (!snap.cli || !i.cliAvailable(snap.cli)) return { kind: 'refuse', reason: 'cli-missing' }
  // resumeId 只有签发它的 harness 认得（2026-09-04 事故）：对不上就当全新会话起
  const resumeId = snap.resumeId && snap.resumeCli === snap.cli ? snap.resumeId : undefined
  return resumeId ? { kind: 'resume', cli: snap.cli, resumeId, now: 'ended' } : { kind: 'resume', cli: snap.cli, now: 'notStarted' }
}
