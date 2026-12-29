// 团队任务的渲染层纯逻辑：视角 / 权限、成员任务窗口的投影、todo 列表排序、留痕分组、截止提示、状态胶囊的「待办」计数。
// 零 react / electron / DOM，node --test 直接测。协议与权限判断的唯一来源是 shared/roomTasks.ts（taskPerms 等），这里不重复定义。
import {
  HOST_TASK_ID, TASK_LIMITS, alive, awaitingReply, canEditEntry, canWithdrawEntry, isTerminal, pendingOf,
  type CloseReason, type Task, type TaskEntry, type TaskError
} from '../../../../../shared/roomTasks.ts'
import { HOST_REMOTE_ID, HOST_SELF_ID, teamViewOf, type MemberColor, type MemberRole, type MemberNameKey, type TeamView } from '../teamViewModel.ts'
import { isTeamSpace, type Space } from '../../../../../shared/spaces.ts'
import { compareDue, dueInstant, dueOfDate, formatDue, localDayNumber, parseDue, wallOf } from '../../../../../shared/taskDue.ts'
import type { RoomStatus } from '../../../../../shared/roomStatus.ts'

/** 团队面板成员 id（renderer 内部：房主在房主机上是 host:self、在成员机上是 host:remote，D77）→ 房间级身份（任务里存的是它） */
export const taskIdOfMemberId = (id: string): string => (id === HOST_SELF_ID || id === HOST_REMOTE_ID ? HOST_TASK_ID : id)

export interface TaskMember {
  /** 房间级身份：'host' | peerId */
  id: string
  name: string
  nameKey?: MemberNameKey
  role: MemberRole
  online: boolean
  you: boolean
  color: MemberColor
}
export function taskMembersOf(view: TeamView | null): TaskMember[] {
  if (!view) return []
  return view.members.map((m) => ({
    id: taskIdOfMemberId(m.id), name: m.name, ...(m.nameKey ? { nameKey: m.nameKey } : {}),
    role: m.role, online: m.online, you: m.you, color: m.color
  }))
}

export interface TaskPerspective {
  me: string; role: MemberRole; online: boolean; closed: boolean; gone: boolean
  /** 房主任务协议能力位（2a）；缺省 = 1（第一批房主：没有锚点 / 确认 / 观众评论） */
  caps?: number
}
/** 我在这个团队空间里的任务视角。null = 不是团队空间 / 找不到我。gone = 被移出 / 房间关闭（在途任务按「房间关闭」只读展示，D11） */
export function taskPerspectiveOf(view: TeamView | null, snap: { gone: boolean }): TaskPerspective | null {
  if (!view) return null
  const me = view.members.find((m) => m.you)
  if (!me) return null
  const closed = view.statusKey === 'closed'
  const gone = view.statusKey === 'revoked' || snap.gone
  const online = view.side === 'host' ? !closed : view.statusKey === 'online'
  return { me: taskIdOfMemberId(me.id), role: view.side === 'host' ? 'host' : view.myRole, online, closed: closed || gone, gone, ...(view.taskCaps !== undefined ? { caps: view.taskCaps } : {}) }
}
/** 房主与「可编辑」成员能派活 / 接活 / 评论；房间关了 / 被移出 → 全只读 */
export const canWriteTasks = (p: TaskPerspective | null): boolean => !!p && p.role !== 'viewer' && !p.closed
/** 能写且房主在线（参与者的写请求要房主在线；房主离线时所有任务操作置灰，§三.8） */
export const canWriteTasksNow = (p: TaskPerspective | null): boolean => canWriteTasks(p) && !!p && p.online
/** 2a 功能（锚点 / 多方确认 / 观众评论框）要房主 taskCaps ≥ 2；旧房主会静默丢锚点、拒观众评论（规格 §二.4） */
export const hasTasks2a = (p: TaskPerspective | null): boolean => !!p && (p.caps ?? 1) >= 2
/** v3 enhancement controls must stay hidden/disabled until the host advertises all v3 features. */
export const hasTasksV3 = (p: TaskPerspective | null): boolean => !!p && (p.caps ?? 1) >= 3
/** 评论框显示与否：房间还在；「仅查看」要房主支持 2a（可编辑成员照第一批，旧房主下也有评论框，只是没有锚点） */
export const showCommentBox = (p: TaskPerspective | null): boolean => !!p && !p.closed && (p.role !== 'viewer' || hasTasks2a(p))
/** 现在能发评论 / 点确认：评论框可见 + 房主在线（离线置灰、不排队，§四.3.2） */
export const canCommentNow = (p: TaskPerspective | null): boolean => showCommentBox(p) && !!p && p.online
/** 时间线评论的「编辑 / 撤回」：作者（任何角色，含「仅查看」）改 / 撤自己的、房主能撤任何人的（shared 同源）；
 *  可点 = 现在能评论（canCommentNow：在线 + 观众要房主支持 2a）。不用 canWriteTasksNow——那会让观众发出评论后改不了也撤不回（规格 C2） */
export const entryActsOf = (t: Task, e: TaskEntry, p: TaskPerspective): { edit: boolean; withdraw: boolean } => {
  const now = canCommentNow(p)
  const me = { id: p.me, role: p.role }
  return { edit: now && canEditEntry(t, e, me), withdraw: now && canWithdrawEntry(t, e, me) }
}
/** 列表行「待你确认 k」：我在 pendingOf 里的活评论数；终态 0（每人看到的不同） */
export const pendingForMe = (t: Task, me: string): number =>
  isTerminal(t.state) ? 0 : t.entries.filter((e) => alive(e) && pendingOf(t, e).includes(me)).length
/** 能被派活：不是我自己、不是「仅查看」 */
export const canAssignTo = (p: TaskPerspective | null, m: TaskMember): boolean => canWriteTasks(p) && !!p && m.id !== p.me && m.role !== 'viewer'

/** 这件事现在轮到我处理：接活人 = 待开始 / 刚被退回；派活人 = 待验收 / 接活人在等回复。终态不算 */
export function needsMe(t: Task, me: string): boolean {
  if (isTerminal(t.state)) return false
  if (t.assignee === me) {
    if (t.state === 'todo') return true
    if (t.state !== 'doing') return false
    const last = [...t.entries].reverse().find((e) => e.kind === 'start' || e.kind === 'reject' || e.kind === 'deliver')
    return last?.kind === 'reject'
  }
  if (t.assigner === me) return t.state === 'review' || awaitingReply(t)
  return false
}
/** 「说明」页签该显示什么：看不到（非当事人 / 非房主，D22）/ 房主撤回过 / 派活人没写 / 正文 */
export function briefView(t: Pick<Task, 'brief' | 'briefRedacted'>): 'hidden' | 'redacted' | 'empty' | 'text' {
  if (t.brief === null) return 'hidden'
  if (t.briefRedacted) return 'redacted'
  return t.brief === '' ? 'empty' : 'text'
}

/** 详情页下半部分该显示什么：终态整页只读（留痕）；在途时可写 → 动作区 + 评论；不可写 → 一句说明（仅查看 / 房间已关闭或被移出） */
export function detailAccess(t: Pick<Task, 'state'>, p: TaskPerspective): { actions: boolean; note: 'locked' | 'viewOnly' | 'roomGone' | null } {
  if (isTerminal(t.state)) return { actions: false, note: 'locked' }
  if (canWriteTasks(p)) return { actions: true, note: null }
  return { actions: false, note: p.gone || p.closed ? 'roomGone' : 'viewOnly' }
}

/** 状态胶囊 / 状态面板用：我在这个空间里有几件要处理的事 */
export const needsMeCount = (tasks: readonly Task[], me: string): number => tasks.filter((t) => needsMe(t, me)).length

/** 点「查看」（状态面板 / 通知）该打开谁的窗口：先去验收（我是派活人的待验收任务 → 那位接活人的窗口，滚到第一条待验收），
 *  其次我自己的窗口（待开始 / 刚被退回），再其次被提问的任务所在的窗口；没有需要我处理的 → null */
export function needsTarget(tasks: readonly Task[], me: string): { memberId: string; scrollTo: 'review' | null } | null {
  const review = tasks.filter((t) => t.assigner === me && t.state === 'review').sort((a, b) => a.createdAt - b.createdAt)[0]
  if (review) return { memberId: review.assignee, scrollTo: 'review' }
  const mine = tasks.find((t) => t.assignee === me && needsMe(t, me))
  if (mine) return { memberId: me, scrollTo: null }
  const asked = tasks.find((t) => needsMe(t, me))
  return asked ? { memberId: asked.assignee, scrollTo: null } : null
}
/** 状态面板 / 空间按钮 / 胶囊用的「这个团队空间里有几件轮到我」：被移出 / 房间关闭（persp.closed）的不算；没有 → null（调用方不出行） */
export function taskNeedOf(persp: TaskPerspective | null, tasks: readonly Task[]): { n: number; memberId: string; scrollTo: 'review' | null } | null {
  if (!persp || persp.closed) return null
  const target = needsTarget(tasks, persp.me) // 非 null ⇔ 至少一件轮到我
  return target ? { n: needsMeCount(tasks, persp.me), ...target } : null
}
/** 所有团队空间里「轮到我」的汇总（状态面板行 / 空间按钮 / 胶囊 / 画布菜单圆点共用同一条路径，hook 与非 hook 版都调它）。st 为空 = 没有房间信息 → 空 */
export function taskNeedsOf(spaces: readonly Space[], st: RoomStatus | null, snapOf: (spaceId: string) => { tasks: readonly Task[]; gone: boolean }): Array<{ spaceId: string; n: number; memberId: string; scrollTo: 'review' | null }> {
  const out: Array<{ spaceId: string; n: number; memberId: string; scrollTo: 'review' | null }> = []
  if (!st) return out
  for (const sp of spaces) {
    if (!isTeamSpace(sp)) continue
    const snap = snapOf(sp.id)
    const need = taskNeedOf(taskPerspectiveOf(teamViewOf(sp, st, 0, { selfName: '' }), snap), snap.tasks)
    if (need) out.push({ spaceId: sp.id, ...need })
  }
  return out
}
/** 「我的待办 n」：接活人是我的在途任务数（和我自己的窗口列表同口径） */
export const myOpenCount = (tasks: readonly Task[], me: string): number => tasks.filter((t) => t.assignee === me && !isTerminal(t.state)).length

/** 在途任务排序：需要我处理的排最前，其次按期望时间（早的在前、没填的在后），再按创建时间 */
export function listOrder(tasks: readonly Task[], me: string): Task[] {
  return [...tasks].sort((a, b) =>
    Number(needsMe(b, me)) - Number(needsMe(a, me)) ||
    compareDue(a.due, b.due) ||
    a.createdAt - b.createdAt)
}
const byEndedDesc = (a: Task, b: Task): number => (b.endedAt ?? 0) - (a.endedAt ?? 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
/** 某人窗口里的在途任务（接活人 = 他） */
export const inflightOf = (tasks: readonly Task[], memberId: string, me: string): Task[] => listOrder(tasks.filter((t) => t.assignee === memberId && !isTerminal(t.state)), me)
/** 某人窗口里的留痕（已完成 / 已关闭），按结束时间倒序 */
export const finishedOf = (tasks: readonly Task[], memberId: string): Task[] => tasks.filter((t) => t.assignee === memberId && isTerminal(t.state)).sort(byEndedDesc)
/** 接活人已不在房间里的任务（成员离开 / 被移出，D78）：折成「已离开」一组 */
export const departedTasks = (tasks: readonly Task[], members: readonly TaskMember[]): Task[] => {
  const ids = new Set(members.map((m) => m.id))
  return tasks.filter((t) => !ids.has(t.assignee))
}

export interface TaskWindow {
  memberId: string
  name: string
  nameKey?: MemberNameKey
  color: MemberColor
  you: boolean
  online: boolean
  role: MemberRole
  /** 进行中 = 待开始 + 进行中 */
  doing: number
  review: number
  /** 已完成 = 已完成 + 已关闭（留痕） */
  done: number
  /** 接活人在等回复的任务数 */
  ask: number
  next: Task | null
}
export const TASK_WINDOW_MAX = 4
/** 画布上的成员任务窗口：每位成员一张（最多 4 张，不占卡片上限）；「仅查看」成员只有**有任务历史**时才有（D80）；我自己排第一 */
export function taskWindows(members: readonly TaskMember[], tasks: readonly Task[], me: string): TaskWindow[] {
  const involved = new Set<string>()
  for (const t of tasks) { involved.add(t.assignee); involved.add(t.assigner) }
  const shown = members.filter((m) => m.role !== 'viewer' || involved.has(m.id))
  const ordered = [...shown.filter((m) => m.you), ...shown.filter((m) => !m.you)].slice(0, TASK_WINDOW_MAX)
  return ordered.map((m): TaskWindow => {
    const mine = tasks.filter((t) => t.assignee === m.id)
    const live = mine.filter((t) => !isTerminal(t.state))
    return {
      memberId: m.id, name: m.name, ...(m.nameKey ? { nameKey: m.nameKey } : {}), color: m.color, you: m.you, online: m.online, role: m.role,
      doing: live.filter((t) => t.state === 'todo' || t.state === 'doing').length,
      review: live.filter((t) => t.state === 'review').length,
      done: mine.length - live.length,
      ask: live.filter(awaitingReply).length,
      next: listOrder(live, me)[0] ?? null
    }
  })
}

/** 留痕按完成月份分组（本地时区），月份倒序、组内按结束时间倒序 */
export function groupByMonth(tasks: readonly Task[]): Array<{ key: string; year: number; month: number; tasks: Task[] }> {
  const groups = new Map<string, { key: string; year: number; month: number; tasks: Task[] }>()
  for (const t of [...tasks].sort(byEndedDesc)) {
    const d = new Date(t.endedAt ?? t.updatedAt)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const g = groups.get(key) ?? { key, year: d.getFullYear(), month: d.getMonth() + 1, tasks: [] }
    g.tasks.push(t); groups.set(key, g)
  }
  return [...groups.values()]
}

/** 「加载更早的」按钮：已知还有 → 显示；没问过时，已载入的留痕满了一整批（50）才可能还有 */
export const showLoadEarlier = (terminalLoaded: number, moreKnown: boolean | undefined): boolean =>
  moreKnown === undefined ? terminalLoaded >= TASK_LIMITS.resetTerminal : moreKnown

/** 截止提示的文案键（teamTasks.due.<key>）：overdue「已逾期 n 天」· overdueNow「已逾期」（今天内、时刻已过）· today「今天到期」（纯日期）·
 *  hours / minutes「n 小时 / 分钟后到期」（今天内的带时刻截止）· tomorrow · soon「n 天后」· later「期望 {date}」 */
export type DueHintKey = 'overdue' | 'overdueNow' | 'today' | 'hours' | 'minutes' | 'tomorrow' | 'soon' | 'later'
export interface DueHint { kind: 'overdue' | 'today' | 'tomorrow' | 'soon' | 'later'; key: DueHintKey; days: number; n: number }
/** 截止提示（只提示，不提醒；规格 §三.2）。天数按本地日历日算；今天内的带时刻截止补「剩余小时 / 分钟」（≥1 小时按小时向下取整，不足 1 小时按分钟向上取整、封顶 59）。
 *  纯日期 = 当天 23:59 截止，今天只说「今天到期」。kind 只管颜色（overdue / today / tomorrow 上色）；非法 due → null。tz 只给测试注入 */
export function dueHint(due: string | undefined, now: number, tz?: string): DueHint | null {
  const p = parseDue(due)
  const at = dueInstant(due, tz)
  if (!p || at === null) return null
  const days = localDayNumber(at, tz) - localDayNumber(now, tz)
  if (days < 0) return { kind: 'overdue', key: 'overdue', days, n: -days }
  if (days === 0) {
    if (p.kind === 'date') return { kind: 'today', key: 'today', days, n: 0 }
    const left = at - now
    if (left <= 0) return { kind: 'overdue', key: 'overdueNow', days, n: 0 }
    return left >= 3_600_000 ? { kind: 'today', key: 'hours', days, n: Math.floor(left / 3_600_000) } : { kind: 'today', key: 'minutes', days, n: Math.min(59, Math.ceil(left / 60_000)) }
  }
  if (days === 1) return { kind: 'tomorrow', key: 'tomorrow', days, n: days }
  return days <= 7 ? { kind: 'soon', key: 'soon', days, n: days } : { kind: 'later', key: 'later', days, n: days }
}

/** 截止提示 → 词典键 + 参数（列表行 / 详情共用）：{n} 天数 / 小时 / 分钟，{date} 本地时区的截止时间（formatDue，同年省略年份） */
export function dueHintText(h: DueHint, due: string | undefined, now: number, lang: string, tz?: string): { key: `teamTasks.due.${DueHintKey}`; params: { n: string; date: string } } {
  return { key: `teamTasks.due.${h.key}`, params: { n: String(h.n), date: formatDue(due, now, lang, tz) ?? '' } }
}

export const CLOSE_REASON_KEYS: Record<CloseReason, `teamTasks.close.${CloseReason}`> = {
  declined: 'teamTasks.close.declined', cancelled: 'teamTasks.close.cancelled', abandoned: 'teamTasks.close.abandoned',
  'member-left': 'teamTasks.close.member-left', 'room-closed': 'teamTasks.close.room-closed'
}

/** 错误码 → 词典键。每个 TaskError 都必须有（词典测试逐个核对） */
export type TaskErrorLike = TaskError | 'bad-args' | 'no-room' | 'v3-unsupported' | 'adoption-stale' | 'adoption-unknown' | 'adoption-limit'
export const errorKey = (e: TaskErrorLike): `teamTasks.err.${TaskErrorLike}` => `teamTasks.err.${e}`

/** 时间线上的时间：本地时区、月日 + 时分（中文 / 英文各按自己的习惯） */
export function formatWhen(at: number, lang: string): string {
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at))
}

/** 任务卡创建日期（纯日期，不带时分）：复用截止时间的格式化（先转成 due 式日期字符串再走同一套 formatDue），
 *  和截止日期的呈现规矩完全一致（同年省略年份等），不用再另写一套日期格式 */
export function formatTimestampDate(ms: number, now: number, lang: string, tz?: string): string {
  const w = wallOf(ms, tz)
  return formatDue(dueOfDate(w.y, w.mo, w.d), now, lang, tz) ?? ''
}

/** 链接旁显示的域名（去 www.）；解析不了就原样 */
export function linkHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

/** 每次用户动作生成一个 msg.id；「重试」要复用同一个（房主按它去重，断线重试不会产生第二条） */
export function newMsgId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return c?.randomUUID ? c.randomUUID() : `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

/** 面板窗口底部「＋ 派活 / ＋ 给他派活」：自己的窗口 → 我能写就行；别人的窗口 → 还要能派给他（不是自己、不是仅查看）；「已离开」伪窗口永远没有 */
export function addTaskMode(p: TaskPerspective | null, owner: TaskMember | undefined, memberId: string, departed: boolean): 'mine' | 'other' | null {
  if (departed || !p || !canWriteTasks(p)) return null
  if (memberId === p.me) return 'mine'
  return owner && canAssignTo(p, owner) ? 'other' : null
}

/** 面板顶部提示条的文案键：房间关了 / 被移出 → 「已关闭或被移出 · 只读」（不能说离线）；参与者看房主离线或最近一次同步已过期 → 「房主离线」；
 *  房主自己的账本读不到（stale）不能说「房主离线」（房主就是我）→ 「任务账本暂时读不到」；否则不显示 */
export function offlineNoteKey(p: TaskPerspective, stale: boolean): 'teamTasks.roomGone' | 'teamTasks.offline' | 'teamTasks.ledgerUnavailable' | null {
  if (p.closed) return 'teamTasks.roomGone'
  if (p.role === 'host') return stale ? 'teamTasks.ledgerUnavailable' : null
  return stale || !p.online ? 'teamTasks.offline' : null
}

/** 面板标题 / 成员行里「 · 你」后缀：我自己的窗口才加；房主侧我的名字本来就是「我」，再加就成了「我 · 你」 */
export function youSuffix(shownName: string, you: boolean, selfName: string, youLabel: string): string {
  return you && shownName !== selfName ? ` · ${youLabel}` : ''
}
