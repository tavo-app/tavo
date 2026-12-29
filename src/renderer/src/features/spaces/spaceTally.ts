// 「每个空间现在有几件事在跑 / 在等你」—— 标题栏圆点、状态面板、看板泳道、时间线分组、管理页数字块
// **全部读这一处**，口径不许各算各的（同 machine.ts 的 urgencyCmp 一份定义的道理）。
import type { RoomStatus } from '../../../../shared/roomStatus.ts'
import { teamApprovalRows } from '../teamspace/teamViewModel.ts'
import { liveArtifacts, type PtyArtifact } from '../status/artifacts.ts'
import { locate, statusOf, trackedIds, urgencyCmp, type LocateCtx, type Located, type RawSignals, type TermState } from '../status/machine.ts'
import { collectLeaves } from '../../layout.ts'

export interface StatusRow {
  bot?: {projectId:string;botId:string}
  ptyId: string
  state: TermState
  project: string
  projectId: string | null
  term: string
  spaceId: string
  at: number
  /** 在 attentionPtys 里（响铃 / MCP notify / 完成）。running + attention = 「还在跑但叫了你」 */
  attention: boolean
  /** 子项：AI 放进 Frame、用户还没审阅的汇报文件（只含画布上还在的节点） */
  artifacts: PtyArtifact[]
  /** 缺省 = 'pty'（真实终端行）；'team-approval' = 团队空间的加入申请合成行；'team-task' = 团队空间里轮到你的任务（每个空间一行）；这两种的 ptyId 都不是真终端 */
  kind?: 'pty' | 'team-approval' | 'team-task'
  /** kind==='team-approval' 时的申请号 */
  teamReqId?: string
  /** kind==='team-task' 时轮到你的任务数，以及点「查看」该去哪位成员的窗口（要验收的去接活人的窗口并滚到待验收） */
  teamTaskN?: number
  teamTaskTarget?: { memberId: string; scrollTo: 'review' | null }
  /** 以下四个只对能 locate 到 **agent 叶子**的行填（P2c-1 任务 9：面板标题前的头像、标题后的模型）；真终端行、项目 Bot 行、团队两种合成行一律不填。
   *  行上是哪家 agent / 什么模型只经 chatRowMetaOf 合（paneCli / resumeCli 只是它的兜底），不许在这里拼 */
  leafId?: string
  /** 建面板时钉的 CLI（pane.cli）、续接会话的签发者（pane.resumeCli）、套的角色（pane.roleId）；没有就不落键 */
  paneCli?: string
  resumeCli?: string
  roleId?: string
  /** 只有派过人的项目 Bot 有：名下在等用户的成员（会话号）与还在干活的人数。由 crewFold.foldCrew 填，这些成员不再另占一行 */
  crew?: { waiting: string[]; moving: number }
}

export interface SpaceTally { approval: number; done: number; running: number; waiting: number; worst: TermState | null; waitingDot: TermState | null }

/** 在等用户：审批 / 完成 / 还在跑但叫了你 */
export const isWaiting = (r: StatusRow): boolean => r.attention || r.state !== 'running'
/** 圆点颜色：「还在跑但叫了你」是要你看一眼、不是审批，用 done 的样式 */
export const dotOf = (r: StatusRow): TermState => (r.state === 'running' ? 'done' : r.state)

/** 只对 agent 叶子（含恢复项行落到的 agent 叶子）填 leafId / paneCli / resumeCli / roleId；Bot 对话与真终端返回空对象 */
function agentFieldsOf(loc: Located, ctx: LocateCtx): Pick<StatusRow, 'leafId' | 'paneCli' | 'resumeCli' | 'roleId'> {
  if (loc.bot) return {}
  const tab = ctx.tabs.find((t) => t.id === loc.tabId)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leaf = tab ? collectLeaves(tab.root as any).find((l) => l.id === loc.leafId) : undefined
  if (leaf?.pane.kind !== 'agent') return {}
  const p = leaf.pane as { cli?: string; resumeCli?: string; roleId?: string }
  return { leafId: leaf.id, ...(p.cli ? { paneCli: p.cli } : {}), ...(p.resumeCli ? { resumeCli: p.resumeCli } : {}), ...(p.roleId ? { roleId: p.roleId } : {}) }
}

export function statusRows(raw: RawSignals & { ptyArtifacts?: Record<string, PtyArtifact[]> }, ctx: LocateCtx, spaceOf: (projectId: string | null, frameId?: string) => string): StatusRow[] {
  const ids = trackedIds(raw)
  const out: StatusRow[] = []
  for (const ptyId of ids) {
    // 三态互斥、running 优先（machine.statusOf 的唯一判据）：「还在跑但叫了你」记 running，排最后 ——
    // 与 PendingList 原来的口径一致
    const st = statusOf(ptyId, raw)
    if (!st) continue
    const loc = locate(ptyId, ctx)
    if (!loc) continue
    const t = raw.ptyTiming[ptyId]
    const artifacts = liveArtifacts(raw.ptyArtifacts?.[ptyId], (fid, nid) => !!ctx.frames.find((f) => f.id === fid)?.nodes.some((n) => n.id === nid))
    out.push({ ptyId, ...(loc.bot && {bot:loc.bot}), state: st, project: loc.project, projectId: loc.projectId, term: loc.term, spaceId: spaceOf(loc.projectId, loc.frameId), at: t?.lastDoneAt ?? t?.roundStart ?? 0, attention: raw.attentionPtys.includes(ptyId), artifacts, ...agentFieldsOf(loc, ctx) })
  }
  return out.sort((a, b) => urgencyCmp(a.state, a.at, b.state, b.at))
}

export function spaceTally(rows: StatusRow[]): Map<string, SpaceTally> {
  const m = new Map<string, SpaceTally>()
  for (const r of rows) {
    const cur = m.get(r.spaceId) ?? { approval: 0, done: 0, running: 0, waiting: 0, worst: null, waitingDot: null }
    cur[r.state]++
    // rows 已按急到缓排好，第一次见到的就是最急的
    if (cur.worst === null) cur.worst = r.state
    if (isWaiting(r)) {
      cur.waiting++
      const d = dotOf(r)
      if (cur.waitingDot === null || (d === 'approval' && cur.waitingDot !== 'approval')) cur.waitingDot = d
    }
    m.set(r.spaceId, cur)
  }
  // 2026-11-24：「新内容」提醒（原 spaceNotices）整条链路删除 —— 状态机只数对话 / 终端自己的运行 / 完成 / 等你，
  // AI 往画板放了新文件不再算「一件在等你的事」（文件入口是对话底部的「会话文件」与每次回复末尾的「本次产出」）。
  return m
}

/** 标题栏状态胶囊上的三个数字（2026-10-06）：待审批 / 在跑 / 完成。
 *  口径和灵动岛顶栏混合态一致：「还在跑但叫了你」既算在跑也算完成（它两件事都是）。0 的那一个不画。 */
/** Never let one coordinator appear to own the aggregate count of a mixed queue. */
export const capsuleBot=(rows:readonly Pick<StatusRow,'bot'>[])=>rows.length===1?rows[0].bot:undefined
export function capsuleCounts(rows: StatusRow[]): { approval: number; running: number; done: number } {
  return {
    // 团队任务行代表 N 件任务（与状态行「你有 N 件任务要处理」同数）；其他行各算 1 件
    approval: rows.reduce((a, r) => a + (r.state !== 'approval' ? 0 : r.kind === 'team-task' ? (r.teamTaskN ?? 1) : 1), 0),
    running: rows.filter((r) => r.state === 'running').length,
    done: rows.filter((r) => r.state === 'done' || (r.state === 'running' && r.attention)).length
  }
}

/** 房间状态里的待批加入申请 → 合成的状态行（只含 approval；知情类事件不产生行）。过期（>120 秒）自动不出现 */
export function teamStatusRows(st: RoomStatus | null, now: number): StatusRow[] {
  return teamApprovalRows(st, now).map((r) => ({
    ptyId: 'team:' + r.reqId, state: 'approval' as const, project: '', projectId: null, term: r.name, spaceId: r.spaceId, at: r.at,
    attention: true, artifacts: [], kind: 'team-approval' as const, teamReqId: r.reqId
  }))
}

/** 团队空间里「轮到你的任务」→ 状态面板的行（每个空间一行；state 用 approval = 等你处理，所以空间按钮是橙点、胶囊的「待处理」+1）。
 *  口径与窗口卡上的标记同源（tasksModel.needsMe）；点「查看」才打开面板，不弹窗、不自动切空间 */
export function teamTaskRows(needs: ReadonlyArray<{ spaceId: string; n: number; memberId: string; scrollTo: 'review' | null }>, now: number): StatusRow[] {
  return needs.filter((x) => x.n > 0).map((x) => ({
    ptyId: 'team-task:' + x.spaceId, state: 'approval' as const, project: '', projectId: null, term: '', spaceId: x.spaceId, at: now,
    attention: true, artifacts: [], kind: 'team-task' as const, teamTaskN: x.n, teamTaskTarget: { memberId: x.memberId, scrollTo: x.scrollTo }
  }))
}

/** pty 行与团队行合并后按 urgencyCmp 排序；没有团队行时原样返回（引用不变） */
export function mergeTeamRows(pty: StatusRow[], team: StatusRow[]): StatusRow[] {
  if (!team.length) return pty
  return [...pty, ...team].sort((a, b) => urgencyCmp(a.state, a.at, b.state, b.at))
}

/** 点一行该做什么：只有真终端行才 focusTerminal；团队行走审批（切到该空间，由 Task 8 的弹窗接手） */
export function rowAction(r: StatusRow): { type: 'terminal'; ptyId: string } | { type: 'team-review'; spaceId: string; reqId: string } | { type: 'team-task'; spaceId: string; memberId: string | null; scrollTo: 'review' | null } {
  if (r.kind === 'team-task') return { type: 'team-task', spaceId: r.spaceId, memberId: r.teamTaskTarget?.memberId ?? null, scrollTo: r.teamTaskTarget?.scrollTo ?? null }
  if (r.kind === 'team-approval' && r.teamReqId) return { type: 'team-review', spaceId: r.spaceId, reqId: r.teamReqId }
  return { type: 'terminal', ptyId: r.ptyId }
}
