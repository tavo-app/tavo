// 手机上看这段对话的「进度」（2026-12-23）：执行清单 + 协作成员，和电脑右侧那两页同一份数据，只读。零 electron。
// 清单只问「读卡」和「历史」两样：电脑自己读卡时会顺手把做完的清单收尾，手机看一眼不能触发那一步。
// 协作只给角色、状态、用时、做到第几步；任务原文、交付正文不下发（要看就点进成员那段对话）。
import type { SessionBrief } from '../../shared/agentChat.ts'
import type { AssetResult, AssetScope } from '../../shared/assetTransfer.ts'
import { crewLane, laneRef, type CrewTrace, type CrewTraceRef } from '../../shared/crewTimeline.ts'
import { actWords, toolServer, wordsText } from '../../shared/execWords.ts'
import type { TraceStep } from '../../shared/execTrace.ts'
import type { T } from '../../shared/i18n/index.ts'
import { crewStatus, scopedCrew, type CrewArchive, type CrewStatus } from '../../shared/shelfCrew.ts'
import { cardRead, type CardDeps } from '../executionPlan/executionPlanCardHost.ts'
import { chatScopeArgs, type ChatAssetsDeps } from './chatAssets.ts'

type Res = { code: number; body: unknown }
const UNAVAILABLE: Res = { code: 503, body: { error: 'unavailable' } }
const s = (v: unknown): string => (typeof v === 'string' ? v : '')

export interface ChatPlanDeps extends Pick<ChatAssetsDeps, 'scope'> {
  cards: Pick<CardDeps, 'resolve' | 'request'>
  /** 这段对话开在哪个窗口（归属校验要它）；没有会话在跑 = -1 */
  sender(sessionId: string | undefined, nodeId: string): number
}
export async function chatPlan(args: Record<string, unknown>, d: ChatPlanDeps): Promise<Res> {
  const a = chatScopeArgs(args)
  if (!a) return { code: 400, body: { error: 'bad-args' } }
  const scope = await d.scope(a)
  if (!scope) return { code: 404, body: { error: 'not-in-frame' } }
  const input = { senderId: d.sender(a.sessionId, scope.moduleId), ...(a.sessionId ? { sessionId: a.sessionId } : { nodeId: scope.moduleId }) }
  const [now, raw] = await Promise.all([
    cardRead(input, d.cards),
    (async () => d.cards.request('host/card-history', d.cards.resolve(input), { offset: 0 }))().catch(() => null)
  ])
  if (now.kind === 'unavailable') return UNAVAILABLE
  const page = raw as { items?: { title?: unknown; status?: unknown; done?: unknown; total?: unknown }[]; next?: unknown } | null
  const past = (Array.isArray(page?.items) ? page.items : []).map((p) => ({ title: s(p.title), status: s(p.status), done: Number(p.done) || 0, total: Number(p.total) || 0 }))
  return { code: 200, body: { data: {
    ...(now.kind === 'active' ? { now: { title: now.card.title, steps: now.card.steps.map(({ title, status }) => ({ title, status })) } } : {}),
    past, more: page?.next !== null && page?.next !== undefined
  } } }
}

export interface PhoneCrewMember {
  role: string; state: CrewStatus
  /** 他那段对话的会话号，还在才有：点进去接着看 */
  sid?: string
  used?: number; progress?: { step: number; total: number }; under?: string
  /** 最近几步，旧的在前 */
  steps: { text: string; state: TraceStep['state'] }[]
}
export interface ChatCrewDeps extends Pick<ChatAssetsDeps, 'scope'> {
  crew(s: AssetScope): Promise<AssetResult<CrewArchive>>
  briefs(sessionId: string | undefined, nodeId: string): readonly SessionBrief[]
  /** 项目目录 */
  cwd(projectId: string): string
  trace(refs: CrewTraceRef[]): readonly CrewTrace[]
  t: T
  now?: () => number
}
const BATCHES = 8, MEMBERS = 32, STEPS = 12
/** 电脑这次启动的时刻：更早派的、写着在等的人不会再起了（同电脑页面拿窗口打开的时刻） */
const SINCE = Date.now()

export async function chatCrew(args: Record<string, unknown>, d: ChatCrewDeps): Promise<Res> {
  const a = chatScopeArgs(args)
  if (!a) return { code: 400, body: { error: 'bad-args' } }
  const scope = await d.scope(a)
  if (!scope) return { code: 404, body: { error: 'not-in-frame' } }
  const r = await d.crew(scope)
  if (!r.ok && r.reason === 'unavailable') return UNAVAILABLE
  const archive = r.ok ? r.value : { batches: [], receipts: [] }
  const now = (d.now ?? Date.now)()
  const all = scopedCrew(scope, archive.batches, null, d.briefs(a.sessionId, scope.moduleId), d.cwd(scope.projectId), a.sessionId ?? null, archive.receipts, SINCE, now)
  const batches = all.slice(0, BATCHES).map((b) => {
    const roles = b.roles.slice(0, MEMBERS), traces = d.trace(roles.map((x) => laneRef(b, x)))
    return {
      id: b.id, at: b.at, goal: b.goal.slice(0, 200),
      members: roles.map((x, i): PhoneCrewMember => {
        const lane = crewLane(b, x, traces[i], now), progress = (x.live?.teamTask ?? x.receipt)?.progress
        return {
          role: x.role, state: crewStatus(x),
          ...(x.live ? { sid: x.live.id } : {}), ...(lane.used !== undefined ? { used: Math.max(0, lane.used) } : {}),
          ...(progress ? { progress: { step: progress.step, total: progress.total } } : {}), ...(x.under ? { under: x.under } : {}),
          steps: lane.steps.slice(-STEPS).map((q) => ({ text: wordsText(actWords(q, d.t, toolServer(q.tool))), state: q.state }))
        }
      })
    }
  })
  return { code: 200, body: { data: { batches } } }
}
