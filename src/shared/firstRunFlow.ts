
import { BUILTIN_AGENT_IDS, type BuiltinAgentId } from './agentIds.ts'

// 首启只探测内置三家：P2b 放宽 AgentId 时这里不跟着放宽。
export type FirstRunAgentId = BuiltinAgentId
/** true = 已就绪；false = 查过、没就绪；没有这个键 = 还没查完 */
export type Readiness = Partial<Record<FirstRunAgentId, boolean>>
/** 确认键转圈最多等这么久再判 */
export const JUDGE_WAIT_MS = 1500

export type FirstRunNext = { k: 'land-chat'; cli: FirstRunAgentId } | { k: 'land-frame' } | { k: 'connect' }

const ALL: FirstRunAgentId[] = [...BUILTIN_AGENT_IDS]

/** 已知就绪 0 家 → connect；恰 1 家且三家都查完 → land-chat；其余（≥2 家，或 1 家但还有没查完的）→ land-frame */
export function judgeFirstRun(r: Readiness): FirstRunNext {
  const ready = ALL.filter((a) => r[a] === true)
  if (ready.length === 0) return { k: 'connect' }
  const allChecked = ALL.every((a) => r[a] !== undefined)
  if (ready.length === 1 && allChecked) return { k: 'land-chat', cli: ready[0] }
  return { k: 'land-frame' }
}

export type LandTrigger =
  | { k: 'judged'; next: FirstRunNext }
  | { k: 'connected'; cli: FirstRunAgentId }
  | { k: 'use-card'; cli: FirstRunAgentId }
  | { k: 'look-around' }
export type Landing = { k: 'chat'; cli: FirstRunAgentId } | { k: 'frame' } | { k: 'none' }

/** flow !== 'started' → none；connected / use-card → chat；look-around → frame；judged：land-chat → chat、land-frame → frame、connect → none（留在 A） */
export function landingFor(flow: 'started' | 'done' | undefined, t: LandTrigger): Landing {
  if (flow !== 'started') return { k: 'none' }
  switch (t.k) {
    case 'connected':
    case 'use-card':
      return { k: 'chat', cli: t.cli }
    case 'look-around':
      return { k: 'frame' }
    case 'judged':
      if (t.next.k === 'land-chat') return { k: 'chat', cli: t.next.cli }
      if (t.next.k === 'land-frame') return { k: 'frame' }
      return { k: 'none' }
  }
}

export type CanvasDiskState = 'missing' | 'ok' | 'corrupt'

/** started 的人启动、loadCanvas 之后：画布读坏或已有起步项目的 Frame → markDone（坏档原样留着，不落地不存盘）；否则 judge */
export function restartAction(o: {
  flow: 'started' | 'done' | undefined
  canvas: CanvasDiskState
  hasStarterFrame: boolean
}): 'judge' | 'markDone' | 'nothing' {
  if (o.flow !== 'started') return 'nothing'
  if (o.canvas === 'corrupt' || o.hasStarterFrame) return 'markDone'
  return 'judge'
}

/** A 屏还要不要按老判断弹：flow === 'done' 一律当已跳过 */
export function onboardingDismissed(o: { flow: 'started' | 'done' | undefined; dismissedKey: boolean }): boolean {
  return o.flow === 'done' || o.dismissedKey
}
