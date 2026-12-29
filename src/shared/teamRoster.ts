// 团队花名册：这个项目派过哪些批次、每批有谁、各自的任务是什么。
//
// **状态在磁盘，不在上下文。** 这是错误矩阵 E-11 / E-12 的兜底：
//   · E-11 主 agent 上下文被压缩，忘了自己在带团队 —— 方案里这一条的兜底栏原本是空的
//   · E-12 app 重启 / 崩溃 —— 内存里的 sessions Map 全没了
//
// 没有这份记录时，一批 agent 跑完、进程被回收之后，主 agent 就**完全不知道派过活**：
// `team_status` 只看得见还活着的会话，回答不了「我刚才让谁去做什么了」。
// 用户这边同样，重启一次就断片。
//
// 它**不是**当前状态的真相 —— 谁还活着、烧了多少，那些读 sessions Map（进程层）。
// 这里记的是**意图**：派了什么、给谁、什么时候。意图不会因为进程没了就失效，
// 恰恰相反，进程没了之后它才是唯一还在的东西。
//
// 纯函数、不引 electron/fs，node --test 直接跑。

import { leadOf, validOrigin, type DispatchLead, type DispatchOrigin } from './shelfCrew.ts'
import { quoted } from './taskQuote.ts'

export interface RosterAgent {
  role: string
  /** 派给它的任务原文。**留着才能重派** —— 方案里「重派是一条命令」靠的就是这个 */
  task: string
  /** 起它时用的 CLI；重派时优先用同一个。换手（改 CLI）后由 patchAgent 改写 */
  cli?: string
  /** 起它时指定的模型（没指定 = CLI 默认，不写） */
  model?: string
  /** 隔离的成员**实际**在哪棵工作树（相对项目根）：按卡建的是 `.worktrees/<roleId>-<id>`，小组工作树是
   *  `.worktrees/<批次>-<role>`（判定见 shared/teamPlacement.ts）。只在树真的建出来之后记 —— 排队中的成员还没有树 */
  worktree?: string
  /** 那棵树的分支（`eas/<roleId>/<id>` 或 `eas-team/<批次>-<role>`）。两种树命名不同，记下来才不用靠命名去猜 */
  branch?: string
  /** 派活参数里写了 `isolation:'worktree'`。**排队成员（after）被叫起时要原样带上** —— 不记的话宿主替上级重派时
   *  隔离就丢了，写码成员直接落进主工作区（套了独立分支角色卡的不靠它，卡自己说了算） */
  isolation?: 'worktree'
  /** 套的角色卡 id（`AgentRole.id`）。重派时要原样带上 —— 不然重派出来的 agent 会丢掉契约与能力边界；
   *  `recentSummary()` 也会把它带出来（`role[roleId]`），不是只写不读 */
  roleId?: string
  /** 切给它的预算（美元，P2b）：自己的单次预算 + 能下派时的下派额度。它往下派时自动放行只认这个数 */
  budgetUsd?: number
  /** 等同一批里这些人的交付被验收后再开工（P2b）。pending = 还没起；起了之后 patchAgent 把 pending 清掉 */
  after?: string[]
  pending?: boolean
  /** 等着开工、但再也不会开工了：等的人被停掉、队伍解散、上级另起了一张卡。压过 pending */
  dropped?: boolean
  /** 验收标准（起它时要带进简报与账本） */
  accept?: string
}

export interface RosterBatch {
  /** Stable shelf owner, derived from the authenticated calling pane before dispatch. */
  origin?: DispatchOrigin
  id: string
  at: number
  goal: string
  /** 谁派的这一批（发起会话的 agentSessionId）。终端里调的没有。
   *  会话号每次启动从 1 数、花名册跨重启留着，所以同号不等于同一段对话：拿它认人的地方要再核派出时刻（见 teamTriggers 的 since） */
  parentId?: string
  agents: RosterAgent[]
  /** 这一批的宿主计价（美元，P2b）：用户在批次确认卡上点头的那个数，或自动放行时算的数 */
  budgetUsd?: number
  /** 成员在已批预算内自动派的（没弹确认卡，D7）。一棵树自动放行次数按它数 */
  auto?: boolean
  /** 不是编排者自己派的：handoff = 交活被验收后按角色卡 handoffTo 自动叫的人（这批不再往下自动触发，链深 ≤1）；
   *  after = 依赖满足后起的；user = 用户在面板上亲手加的（拖专家卡 / 从模板开始，P3）。面板上都并回同一上级的原批 */
  via?: 'handoff' | 'after' | 'user'
  /** 成员自己往下派的：派这一批的那位在哪一批、叫什么。这种批次没有 origin，协作页靠它认得出归哪段对话、列在谁下面
   *  （parentId 是会话号，重启后从 1 重数，认不准） */
  under?: DispatchLead
}

/** 对花名册的一次改动。**只经主进程串行应用**（main/teamRosterStore.ts）：
 *  派活和换手都会写这份文件，渲染层各自「读 → 改 → 整份写回」时两次写会互相覆盖。 */
export type RosterOp =
  | { kind: 'addBatch'; batch: RosterBatch }
  /** dropped：到点该开工却没起成。只有主进程发，parseRosterOp 不认 */
  | { kind: 'patchAgent'; batchId: string; role: string; patch: { cli?: string; model?: string; pending?: false; dropped?: true } }
  /** 还在等着开工的这几位不会再开工了（只动 pending 的行；已经开工的归停会话那条路管）。**只有主进程发**（teamTriggers.ts 的 dropWaiting），
   *  parseRosterOp 不认：点过的头要一起清，光改文件清不掉 */
  | { kind: 'dropWaiting'; batchId: string; roles: string[] }
  /** 上级换了会话号：Bot 的对话关掉、下一次会话接手（main/agentChat/botCrewHandover.ts 的 adopt）。**只有主进程发**，parseRosterOp 不认。
   *  since / botId：会话号每次启动从 1 数、花名册却跨重启留着，只看号会改到上一次启动里别人的批次。
   *  conversationId：接手的可能是另一段对话，归属跟着走，它的协作页才看得见这支队伍 */
  | { kind: 'reparent'; from: string; to: string; since: number; botId: string; conversationId: string }

export interface Roster {
  v: 1
  batches: RosterBatch[]
}

/** 最多留几批。够回答「最近这阵子派过什么」，又不会让文件无限长。
 *  超出的丢最旧的 —— 老批次的产出还在 .plans/<role>/ 下，丢的只是索引。 */
export const MAX_BATCHES = 16

export const EMPTY_ROSTER: Roster = { v: 1, batches: [] }

/** 派工时的角色名规则（features/team/batchSpec.ts 的 ROLE_RE ＋ ROLE_MAX 合成一条） */
export const ROLE_NAME_RE = /^[a-z][a-z0-9-]{0,23}$/

const SHORT = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v && v.length <= max ? v : undefined
/** 代号（哪家 CLI、模型、角色卡）：一行里的一个词。带换行、不可见字符、引号的不是代号，丢掉 —— 它们会进宿主回给 AI 的报错（「role_id「…」不存在」）。
 *  **不限成纯字母数字**：插件岗位是 `plugin:eas:video-studio:director`，模型有 `openrouter/x:free`、`opus[1m]`，角色卡的编号用户自己能写 */
const CODE = (v: unknown, max: number): string | undefined => {
  const s = SHORT(v, max)
  return s && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}「」『』"'`]/u.test(s) ? s : undefined
}
const USD = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 && v <= 1000 ? Math.round(v * 100) / 100 : undefined)

/** 一行成员 → 认得的字段；不是对象 / 名字不合规 / 没有任务 = null。**读文件和收改动走同一道**：
 *  花名册在项目里谁都能写，名字和「等谁」会原样进宿主说给上级的话（「等 X 验收后开工」「X 失败了」），
 *  塞一段话进来就是替宿主说话；`after` 不是数组时读它的地方会抛，那份交付记了账却永远送不到上级手里 */
function rosterAgent(raw: unknown): RosterAgent | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Record<string, unknown>
  if (typeof a.role !== 'string' || !ROLE_NAME_RE.test(a.role) || typeof a.task !== 'string') return null
  const cli = CODE(a.cli, 40), model = CODE(a.model, 120), roleId = CODE(a.roleId, 80), worktree = SHORT(a.worktree, 300)
  const branch = SHORT(a.branch, 200)
  const budgetUsd = USD(a.budgetUsd)
  const after = Array.isArray(a.after) ? a.after.filter((x): x is string => typeof x === 'string' && ROLE_NAME_RE.test(x)).slice(0, 6) : []
  const accept = SHORT(a.accept, 500)
  return { role: a.role, task: a.task, ...(cli ? { cli } : {}), ...(model ? { model } : {}), ...(roleId ? { roleId } : {}), ...(worktree ? { worktree } : {}), ...(branch ? { branch } : {}), ...(a.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}), ...(budgetUsd ? { budgetUsd } : {}), ...(after.length ? { after } : {}), ...(a.dropped === true ? { dropped: true } : a.pending === true ? { pending: true } : {}), ...(accept ? { accept } : {}) }
}

/** 读到的 JSON → 花名册。**任何异常都返回空**：这份文件坏了不该让派活失败，
 *  它是记录不是前提。成员坏了一行只丢那一行 */
export function parseRoster(raw: string | null): Roster {
  if (!raw) return EMPTY_ROSTER
  try {
    const j = JSON.parse(raw) as Partial<Roster>
    if (!Array.isArray(j.batches)) return EMPTY_ROSTER
    const batches = j.batches
      .filter((b): b is RosterBatch => !!b && typeof b.id === 'string' && typeof b.goal === 'string' && Array.isArray(b.agents))
      .map((b) => ({ ...b, agents: b.agents.flatMap((a: unknown) => rosterAgent(a) ?? []) }))
    return { v: 1, batches }
  } catch {
    return EMPTY_ROSTER
  }
}

/** 记一批新的。最新的排在**前面** —— 读的人几乎总是要最近那批。 */
export function addBatch(prev: Roster, batch: RosterBatch): Roster {
  return { v: 1, batches: [batch, ...prev.batches].slice(0, MAX_BATCHES) }
}

/** 渲染层送来的改动 → 能安全应用的形状。不认识 / 字段不对一律 null（不猜） */
export function parseRosterOp(raw: unknown): RosterOp | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (o.kind === 'addBatch') {
    const b = o.batch as Record<string, unknown> | undefined
    if (!b || typeof b.id !== 'string' || typeof b.goal !== 'string' || typeof b.at !== 'number' || !Array.isArray(b.agents)) return null
    const agents: RosterAgent[] = []
    for (const raw of b.agents) {
      const a = rosterAgent(raw)
      if (!a) return null
      agents.push(a)
    }
    const parentId = SHORT(b.parentId, 80)
    const budgetUsd = USD(b.budgetUsd)
    const via = b.via === 'handoff' || b.via === 'after' || b.via === 'user' ? b.via : undefined
    const under = leadOf(b.under)
    return { kind: 'addBatch', batch: { id: b.id, at: b.at, goal: b.goal, ...(validOrigin(b.origin)?{origin:{moduleId:b.origin.moduleId,historyKey:b.origin.historyKey}}:{}), ...(parentId ? { parentId } : {}), agents, ...(budgetUsd ? { budgetUsd } : {}), ...(b.auto === true ? { auto: true } : {}), ...(via ? { via } : {}), ...(under ? { under } : {}) } }
  }
  if (o.kind === 'patchAgent') {
    const p = (o.patch ?? {}) as Record<string, unknown>
    if (typeof o.batchId !== 'string' || typeof o.role !== 'string') return null
    const cli = CODE(p.cli, 40), model = CODE(p.model, 120)
    const unpend = p.pending === false
    if (!cli && !model && !unpend) return null
    return { kind: 'patchAgent', batchId: o.batchId, role: o.role, patch: { ...(cli ? { cli } : {}), ...(model ? { model } : {}), ...(unpend ? { pending: false as const } : {}) } }
  }
  return null
}

/** 应用一次改动。找不到要改的那一批 / 那个成员就原样返回（花名册是记录不是前提） */
export function applyRosterOp(prev: Roster, op: RosterOp): Roster {
  if (op.kind === 'addBatch') return addBatch(prev, op.batch)
  if (op.kind === 'reparent') {
    const mine = (b: RosterBatch): boolean => b.parentId === op.from && b.at >= op.since && b.origin?.moduleId === op.botId
    return { v: 1, batches: prev.batches.map((b) => (mine(b) ? { ...b, parentId: op.to, origin: { moduleId: op.botId, historyKey: op.conversationId } } : b)) }
  }
  const row = (a: RosterAgent): RosterAgent => {
    if (op.kind === 'patchAgent') {
      if (a.role !== op.role) return a
      const { model, ...rest } = a
      // 换了一家：旧的模型名是上一家的，跟着作废
      return { ...rest, ...(model && (!op.patch.cli || op.patch.cli === a.cli) ? { model } : {}), ...op.patch }
    }
    if (!a.pending || !op.roles.includes(a.role)) return a
    const { pending: _pending, ...rest } = a
    return { ...rest, dropped: true }
  }
  return { v: 1, batches: prev.batches.map((b) => (b.id !== op.batchId ? b : { ...b, agents: b.agents.map(row) })) }
}

/**
 * 这位成员是哪张确认卡上的。等别人验收后开工的人、用户点「重试」起的人，起来时各落进自己的一批，
 * 卡却是原来那张：同一上级、往前最近、写着他要等别人、而且已经轮到过他的。
 * 用户在面板上另加的同名的人不冒充（那张卡上的他还在等着呢）。
 */
export function cardOf(batches: RosterBatch[], batchId: string | undefined, role: string): RosterBatch | undefined {
  const own = batches.find((b) => b.id === batchId)
  if (!own || (own.via !== 'after' && own.via !== 'user')) return own
  return batches
    .filter((b) => b.parentId === own.parentId && b.at < own.at && b.agents.some((a) => a.role === role && a.after?.length && !a.pending && !a.dropped))
    .reduce<RosterBatch | undefined>((last, b) => (last && last.at >= b.at ? last : b), undefined) ?? own
}

/** 这几位开不了工 / 没做成时，同一张卡上谁跟着也开不了工：等他们的，和等「等他们的人」的。只列还没开工的 */
export function waitersOn(card: Pick<RosterBatch, 'agents'>, roles: string[]): string[] {
  const stuck = new Set(roles)
  for (let size = -1; size !== stuck.size; ) {
    size = stuck.size
    for (const a of card.agents) if (a.after?.some((r) => stuck.has(r))) stuck.add(a.role)
  }
  return card.agents.filter((a) => a.pending && a.after?.some((r) => stuck.has(r))).map((a) => a.role)
}

/** 名下还在等着开工的，这次清掉哪些（写了几样就都要满足，什么都不写 = 全部）：batches = 只看这几张卡；role = 还没开工的这一位，连同等他的人；
 *  stale = 已经等不到人的：他等的人没做成、停掉了、会话没了。交付了没验收的、验收过的，都还等得到。在 main/teamTriggers.ts 的 dropWaiting 里挑 */
export interface WaitingPick { batches?: string[]; role?: string; stale?: boolean }

/**
 * 给主 agent 的一句话：这个项目最近派过什么。
 *
 * **只在没有活会话时才有意义** —— 有人在跑的时候，`team_status` 报的实时状态
 * 比这份记录准得多。这句话是给「进程都没了、我不记得派过活」那个场景用的。
 */
export function recentSummary(r: Roster, now: number): string {
  const b = r.batches[0]
  if (!b) return ''
  const mins = Math.max(0, Math.round((now - b.at) / 60000))
  const when = mins < 60 ? `${mins} 分钟前` : mins < 1440 ? `${Math.round(mins / 60)} 小时前` : `${Math.round(mins / 1440)} 天前`
  // 目标和角色卡编号都是从项目里那份文件读来的，谁都能改：目标只出现在引号里，编号不像编号的不写
  const who = b.agents.map((a) => (a.roleId && /^[\w:.-]+$/.test(a.roleId) ? `${a.role}[${a.roleId}]` : a.role)).join('、')
  return (
    `这个项目 ${when}派过一批：${quoted(b.goal, 200) || '（没写目标）'}——${who}。` +
    `进程已经不在了，**产出在 .plans/<role>/findings.md**，要收活就去读那些文件。` +
    (r.batches.length > 1 ? `（更早还有 ${r.batches.length - 1} 批，记录在 .plans/team.json）` : '')
  )
}
