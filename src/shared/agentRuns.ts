// 「这段对话由哪几家 agent 先后接手」（同一对话中途更换 agent，spec 2026-12-21-agent-switch-design.md 第 4 节）。
//
// 存在对话存档的 `agentRuns` 字段里，**没换过的对话没有这个字段**。顶层 resumeId / resumeCli / accountId 仍表示当前这家。
// 只由主进程写；渲染层拿来画分隔线、认当前是谁。纯函数，不引 electron / react。

import { SWITCH_CLIS, type SwitchCli } from './agentIds.ts'
export { SWITCH_CLIS, type SwitchCli }
export const isSwitchCli = (v: unknown): v is SwitchCli => (SWITCH_CLIS as readonly unknown[]).includes(v)

export interface AgentRun {
  cli: SwitchCli
  /** null = 默认账号 */
  accountId: string | null
  /** 这家自己的会话 id；还没报回来时为 null */
  resumeId: string | null
  model: string | null
  /** 起会话时的沙箱（只有 Codex 有），换回来时照它恢复 */
  sandbox: string | null
  /** 从哪条消息起归它（含） */
  fromSeq: number
  /** 到哪条为止（不含）；null = 当前这家 */
  toSeq: number | null
}
export interface HandoffState {
  /** full = 整段交接；delta = 续接它自己的会话，只补它不在时的部分 */
  mode: 'full' | 'delta'
  /** 从哪条起要补（含）；full 恒为 0 */
  sinceSeq: number
  state: 'pending' | 'delivered'
}
export interface AgentRuns {
  /** 每换一次加一 */
  epoch: number
  runs: AgentRun[]
  handoff?: HandoffState
}

/** 一段对话最多留多少条接手记录：防存档无限长。超了丢最早的 */
export const MAX_RUNS = 64

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v && v.length <= max ? v : null)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function runOf(v: unknown): AgentRun | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  if (!isSwitchCli(r.cli) || !num(r.fromSeq) || !(r.toSeq === null || num(r.toSeq))) return null
  return {
    cli: r.cli, accountId: text(r.accountId, 200), resumeId: text(r.resumeId, 2048), model: text(r.model, 200),
    sandbox: text(r.sandbox, 64), fromSeq: r.fromSeq, toSeq: r.toSeq as number | null
  }
}

/** 读存档：形状不对（含「当前这家」不是恰好最后一条）一律当没有 */
export function normalizeAgentRuns(v: unknown): AgentRuns | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!num(o.epoch) || !Array.isArray(o.runs) || !o.runs.length) return null
  const runs = o.runs.map(runOf)
  if (runs.some((r) => !r)) return null
  const list = runs as AgentRun[]
  if (list.some((r, i) => (r.toSeq === null) !== (i === list.length - 1))) return null
  const h = o.handoff as Record<string, unknown> | undefined
  const handoff = h && typeof h === 'object' && (h.mode === 'full' || h.mode === 'delta') && num(h.sinceSeq) && (h.state === 'pending' || h.state === 'delivered')
    ? { mode: h.mode, sinceSeq: h.sinceSeq, state: h.state } as HandoffState : undefined
  return { epoch: o.epoch, runs: list, ...(handoff ? { handoff } : {}) }
}

export const currentRun = (r: AgentRuns): AgentRun => r.runs[r.runs.length - 1]

/** 存档顶层记的当前身份（没换过的对话只有这一组） */
export interface CurrentIdentity { cli: SwitchCli; accountId: string | null; resumeId: string | null; model: string | null; sandbox: string | null }
export interface SwitchTarget {
  cli: SwitchCli; accountId: string | null; model: string | null; sandbox: string | null
  /** 从这条消息起归它：触发切换的那条用户消息的 seq */
  fromSeq: number
  /** 它以前那个会话还接得上（会话文件在盘上）才为真；由主进程查了告诉这里 */
  canResume: (run: AgentRun) => boolean
}

/** 这家以前接手过、账号也相同的最近一条 */
export function lastRunOf(r: AgentRuns | null, cli: SwitchCli, accountId: string | null): AgentRun | null {
  for (let i = (r?.runs.length ?? 0) - 1; i >= 0; i--) {
    const x = r!.runs[i]
    if (x.cli === cli && x.accountId === accountId) return x
  }
  return null
}

/** 换一次之后的接手记录。目标就是当前这家时返回 null（没什么可换） */
export function nextRuns(prev: AgentRuns | null, now: CurrentIdentity, t: SwitchTarget): AgentRuns | null {
  const base: AgentRuns = prev
    // 顶层身份是主进程随时更新的，以它为准补进当前这条
    ? { ...prev, runs: [...prev.runs.slice(0, -1), { ...currentRun(prev), resumeId: now.resumeId ?? currentRun(prev).resumeId, model: now.model ?? currentRun(prev).model }] }
    : { epoch: 0, runs: [{ ...now, fromSeq: 0, toSeq: null }] }
  const cur = currentRun(base)
  if (cur.cli === t.cli) return null
  const back = lastRunOf(base, t.cli, t.accountId)
  const resumable = !!back?.resumeId && t.canResume(back)
  const model = t.model ?? back?.model ?? null
  // 走的时候自己那份交接还没送到：它的会话里缺一段，而缺哪段没有地方记 → 丢掉续接 id，下次换回它走整段交接
  const left = { ...cur, toSeq: t.fromSeq, ...(base.handoff?.state === 'pending' ? { resumeId: null } : {}) }
  const runs = [
    ...base.runs.slice(0, -1),
    left,
    { cli: t.cli, accountId: t.accountId, resumeId: resumable ? back!.resumeId : null, model, sandbox: t.sandbox, fromSeq: t.fromSeq, toSeq: null }
  ].slice(-MAX_RUNS)
  return {
    epoch: base.epoch + 1, runs,
    handoff: resumable ? { mode: 'delta', sinceSeq: back!.toSeq ?? 0, state: 'pending' } : { mode: 'full', sinceSeq: 0, state: 'pending' }
  }
}

export function withResumeId(r: AgentRuns, cli: string, resumeId: string): AgentRuns {
  const cur = currentRun(r)
  return cur.cli === cli && cur.resumeId !== resumeId ? { ...r, runs: [...r.runs.slice(0, -1), { ...cur, resumeId }] } : r
}
export function delivered(r: AgentRuns): AgentRuns {
  return r.handoff?.state === 'pending' ? { ...r, handoff: { ...r.handoff, state: 'delivered' } } : r
}
/** 续接后发现接不上：丢掉旧会话 id，改成整段交接 */
export function fallBackToFull(r: AgentRuns): AgentRuns {
  return { ...r, runs: [...r.runs.slice(0, -1), { ...currentRun(r), resumeId: null }], handoff: { mode: 'full', sinceSeq: 0, state: 'pending' } }
}

/** 起会话前：它自己的会话已经不在盘上（被那家清理了、id 没存下来）→ 改成整段交接，别拿着空会话接着答 */
export function ensureContext(r: AgentRuns, onDisk: (run: AgentRun) => boolean): AgentRuns {
  const cur = currentRun(r)
  if (cur.resumeId ? onDisk(cur) : r.handoff?.mode === 'full' && r.handoff.state === 'pending') return r
  return fallBackToFull(r)
}

export interface HandoffDivider { fromSeq: number; from: SwitchCli; to: SwitchCli; epochIndex: number }
/** 分隔线：由接手记录推出来，不单独存（不会出现「换了没有线」或「有线没换」） */
export function handoffDividers(r: AgentRuns | null): HandoffDivider[] {
  if (!r) return []
  return r.runs.slice(1).map((x, i) => ({ fromSeq: x.fromSeq, from: r.runs[i].cli, to: x.cli, epochIndex: i + 1 }))
}
