// 「开始并交给我的 agent / 交给我的 agent / 导入批注」的流程（纯编排，所有副作用经 deps 注入；node --test 直接测）。
// **只填不发**（规格 §三.7）：写入只有三种——deps.openNew（新对话：addAgentNode / openAgentPane 只带 draft）、deps.append（draftTargets 追加），
// 失败时把文字交回调用方供「复制」。这个文件与它的依赖闭包不得出现任何发送入口（handoffNoSend.test.ts 扫源码钉着）。
import type { HarnessId } from '../../../../../shared/types.ts'
import type { PickRequest, PickAnswer } from './handoffPick.ts'
import { isTerminal, type Task, type TaskMe } from '../../../../../shared/roomTasks.ts'
import type { HandoffBinding, BindingKind } from './handoffBindings.ts'
import { buildHandoffText, type HandoffMode } from './handoffText.ts'
import { canGoReview } from './goReviewModel.ts'
import { groupForImport, unresolvedComments } from './taskDetailModel.ts'
import type { TaskErrorLike } from './tasksModel.ts'

export type { HandoffMode } from './handoffText.ts'
export interface HandoffOpts {
  mode: HandoffMode
  /** import：所选评论 id */
  entries?: string[]
  /** 缺省 = 有可用绑定就追加，没有就弹项目选择器 */
  target?: { kind: 'bound' } | { kind: 'new'; frameId: string } | { kind: 'leaf'; leafId: string }
  /** 2b 注入：按 git remote 匹配出的项目 id（2a 里不传） */
  preselect?: (task: Task) => string | null
  /** 默认 true：切空间 + 平移 + 聚焦 + 提示条；2b 自己整屏进入时传 false */
  reveal?: boolean
  /** 后台重新填入时不弹选择器；需要重新选择则按取消结束。 */
  noPick?: true
}
export type HandoffResult =
  | { ok: true; leafId: string; frameId: string | null; spaceId: string; truncated: number; skipped: number; appended: boolean; busy: boolean }
  | { ok: false; reason: 'no-project' | 'not-assignee' | 'read-only' | 'terminal' | 'start-failed' | 'not-ready' | 'cancelled' | 'empty' | 'busy' | 'error' | 'not-reviewer' | 'no-agent'; text?: string; error?: TaskErrorLike }

/** 选择器里的一项：一个项目（团队空间里的项目不列） */
export interface HandoffProject { spaceId: string; spaceName: string; projectId: string; name: string; frameId: string | null }

export interface HandoffDeps {
  /** 我在这个团队空间里的房间级身份 + 角色此刻能不能写任务（canWriteTasks：不是「仅查看」、房间没关）；不是团队空间 / 找不到我 → null。
   *  能不能写在流程里再校验一次——2b 等调用方不经界面也绕不过去 */
  me(spaceId: string): { id: string; role: TaskMe['role']; canWrite: boolean } | null
  task(spaceId: string, taskId: string): Task | null
  roomName(spaceId: string): string
  cardTitle(spaceId: string, cardId: string): string | null
  /** 发 start；成功返回最新任务 */
  start(spaceId: string, taskId: string): Promise<{ ok: true; task?: Task } | { ok: false; error: TaskErrorLike }>
  candidates(): HandoffProject[]
  /** 预选顺序的后两档：上次在选择器里选的项目、进入团队空间前最后用过的普通空间的当前项目 */
  lastPicked(): string | null
  lastPlainProject(): string | null
  rememberPicked(projectId: string): void
  /** 本机绑定；实现要先按 frameId + nodeId 找回节点当前的 leafId（重启后 leafId 会变，见 handoffBindings.resolveBinding）再返回 */
  binding(kind: BindingKind, spaceId: string, taskId: string): HandoffBinding | null
  bind(kind: BindingKind, spaceId: string, taskId: string, b: HandoffBinding): void
  /** 这条对话（leaf）还在不在 */
  leafAlive(leafId: string): boolean
  /** 弹项目选择器；取消 → null。text 供选择器里的「复制文字」 */
  pick(req: PickRequest): Promise<PickAnswer | null>
  /** 在所选项目新建一条本地对话并预填 draft（只填不发，不带任何自动发送的首条消息）；失败 → null */
  openNew(p: HandoffProject, draft: string, cli: HarnessId): Promise<{ leafId: string; frameId: string | null; nodeId: string | null } | null>
  defaultAgent(kind: BindingKind): Promise<HarnessId | null>
  rememberAgent(kind: BindingKind, cli: HarnessId): void
  /** 追加进已有对话（切过去后最多等 2 秒输入框登记）；没等到 → null */
  append(b: HandoffBinding, text: string): Promise<{ busy: boolean } | null>
  /** 切空间 + 平移 + 聚焦输入框 + 底部提示条 */
  reveal(b: HandoffBinding, info: { projectName: string; appended: boolean; busy: boolean; truncated: number; skipped: number; spaceId: string; taskId: string }): void
  markImported(spaceId: string, taskId: string, entryIds: string[]): void
  now(): number
}

export const kindOf = (mode: HandoffMode): BindingKind => mode === 'review' ? 'review' : 'work'

/** 预选：2b 匹配 → 上次选的 → 最后的普通空间项目 → 第一个可用；预选的项目已不存在就顺延 */
export function preselectProject(c: readonly HandoffProject[], order: ReadonlyArray<string | null | undefined>): string | null {
  for (const id of order) if (id && c.some((p) => p.projectId === id)) return id
  return c[0]?.projectId ?? null
}

/** 流程里任何一个 dep 抛错都不往外抛：
 *  已经「开始」了（start 成功）→ not-ready（界面说「已开始，但没能填进对话」，按钮已变成「交给我的 agent」可重试）；
 *  还没开始 → error（什么都没做）。两种都尽量带上已经拼好的文字供「复制」。 */
export async function runHandoff(deps: HandoffDeps, spaceId: string, taskId: string, opts: HandoffOpts): Promise<HandoffResult> {
  const seen: Seen = { started: false, text: undefined }
  try {
    return await runInner(deps, spaceId, taskId, opts, seen)
  } catch {
    return { ok: false, reason: seen.started ? 'not-ready' : 'error', ...(seen.text !== undefined ? { text: seen.text } : {}) }
  }
}
interface Seen { started: boolean; text: string | undefined }

async function runInner(deps: HandoffDeps, spaceId: string, taskId: string, opts: HandoffOpts, seen: Seen): Promise<HandoffResult> {
  const kind = kindOf(opts.mode)
  const before = deps.task(spaceId, taskId)
  if (!before) return { ok: false, reason: 'terminal' }
  if (isTerminal(before.state)) return { ok: false, reason: 'terminal' }
  const reviewAllowed = (task: Task): boolean => {
    const currentMe = deps.me(spaceId)
    return !!currentMe && currentMe.canWrite && currentMe.id === task.assigner && canGoReview(task, currentMe)
  }
  const workFailure = (task: Task | null): { ok: false; reason: 'terminal' | 'not-assignee' | 'read-only' } | null => {
    if (!task || isTerminal(task.state)) return { ok: false, reason: 'terminal' }
    const currentMe = deps.me(spaceId)
    if (!currentMe || currentMe.id !== task.assignee) return { ok: false, reason: 'not-assignee' }
    return currentMe.canWrite ? null : { ok: false, reason: 'read-only' }
  }
  if (opts.mode === 'review') {
    if (!reviewAllowed(before)) return { ok: false, reason: 'not-reviewer' }
  } else {
    const failure = workFailure(before)
    if (failure) return failure
  }
  if (opts.mode === 'start' && before.state !== 'todo') return { ok: false, reason: 'terminal' }

  // ids = 真正写进预填的批注（超过 8000 码点被截掉的不算，不得标「已导入」）；n = 想带的活批注条数（全被截掉也不算「空」）
  const textOf = (t: Task): { text: string; truncated: number; skipped: number; ids: string[]; n: number } => {
    let comments = unresolvedComments(t)
    let skipped = 0
    if (opts.mode === 'import') {
      const want = opts.entries ?? []
      comments = groupForImport(t, want)
      skipped = want.length - comments.length
    }
    const r = buildHandoffText({ mode: opts.mode, task: t, roomName: deps.roomName(spaceId), cardTitle: (id) => deps.cardTitle(spaceId, id), comments, now: deps.now() })
    return { text: r.text, truncated: r.truncated, skipped, ids: r.included, n: r.included.length + r.truncated }
  }
  const draft0 = textOf(before)
  seen.text = draft0.text
  if (opts.mode === 'import' && draft0.n === 0) return { ok: false, reason: 'empty' }

  // ① 先定目标（选择器在任何副作用之前：取消就什么都没发生，任务也不会被「开始」）
  let bound: HandoffBinding | null = null
  let picked: HandoffProject | null = null
  let pickedCli: HarnessId | null = null
  let pickedByUser = false
  const cands = deps.candidates()
  if (opts.target?.kind === 'leaf') {
    const b = deps.binding(kind, spaceId, taskId)
    bound = b && b.leafId === opts.target.leafId && deps.leafAlive(b.leafId) ? b : null // 对话已关 → 回选择器，不向不存在的对话追加
  } else if (opts.target?.kind === 'new') {
    const frameId = opts.target.frameId
    picked = cands.find((p) => p.frameId === frameId) ?? null
    if (!picked) return { ok: false, reason: 'no-project', text: draft0.text }
    pickedCli = await deps.defaultAgent(kind)
    if (!pickedCli) return { ok: false, reason: 'no-agent', text: draft0.text }
  } else {
    const b = deps.binding(kind, spaceId, taskId)
    if (b && deps.leafAlive(b.leafId)) bound = b
  }
  if (!bound && !picked) {
    if (opts.noPick) return { ok: false, reason: 'cancelled' }
    if (cands.length === 0) return { ok: false, reason: 'no-project', text: draft0.text }
    const pre = preselectProject(cands, [opts.preselect?.(before), deps.lastPicked(), deps.lastPlainProject()])
    const answer = await deps.pick({ kind, candidates: cands, preselect: pre, text: draft0.text })
    if (!answer) return { ok: false, reason: 'cancelled' }
    picked = answer.project
    pickedCli = answer.cli
    pickedByUser = true
  }

  // 选择器 / 默认agent探测会跨await；活绑定也复查。不拿等待前的身份、角色或任务做任何写入。
  const current = deps.task(spaceId, taskId)
  if (!current || isTerminal(current.state)) return { ok: false, reason: 'terminal' }
  if (opts.mode === 'review') {
    if (!reviewAllowed(current)) return { ok: false, reason: 'not-reviewer' }
  } else {
    const failure = workFailure(current)
    if (failure) return failure
  }
  if (opts.mode === 'start' && current.state !== 'todo') return { ok: false, reason: 'terminal' }

  // ② 「开始并交给」：先 start，成功后再预填（D1）；失败不预填
  let task = current
  if (opts.mode === 'start') {
    const r = await deps.start(spaceId, taskId)
    if (!r.ok) return { ok: false, reason: 'start-failed', error: r.error }
    seen.started = true
    const after = deps.task(spaceId, taskId)
    const failure = workFailure(after)
    if (failure) return failure
    // IPC成功回复可先于镜像刷新；仍用回复补足旧镜像，但较新镜像（含失效）不能被旧回复覆盖。
    task = r.task && r.task.rev >= after!.rev ? r.task : after!
    const replyFailure = workFailure(task)
    if (replyFailure) return replyFailure
  }
  const d = textOf(task)
  seen.text = d.text
  if (opts.mode === 'import' && d.n === 0) return { ok: false, reason: 'empty' }
  if (pickedByUser) deps.rememberAgent(kind, pickedCli!)

  // ③ 写入：新对话只经 draft；已有对话只经 append。两条路都不发送
  let target: HandoffBinding
  let appended = false
  let busy = false
  let projectName = ''
  if (bound) {
    const r = await deps.append(bound, d.text)
    if (!r) return { ok: false, reason: 'not-ready', text: d.text }
    target = bound; appended = true; busy = r.busy
    projectName = cands.find((p) => p.projectId === bound!.projectId)?.name ?? ''
  } else {
    const p = picked!
    const r = await deps.openNew(p, d.text, pickedCli!)
    if (!r) return { ok: false, reason: 'not-ready', text: d.text }
    target = { spaceId: p.spaceId, projectId: p.projectId, frameId: r.frameId, nodeId: r.nodeId, leafId: r.leafId }
    deps.rememberPicked(p.projectId)
    deps.bind(kind, spaceId, taskId, target)
    projectName = p.name
  }
  // 文字已经写进去了：之后的记账 / 切过去是尽力而为，出错也不能把结果说成「没填进去」
  try { if (opts.mode === 'import') deps.markImported(spaceId, taskId, d.ids) } catch { /* 只影响本机「已导入」芯片 */ }
  try { if (opts.reveal !== false) deps.reveal(target, { projectName, appended, busy, truncated: d.truncated, skipped: d.skipped, spaceId, taskId }) } catch { /* 文字在输入框里，用户自己切过去也能看到 */ }
  return { ok: true, leafId: target.leafId, frameId: target.frameId, spaceId: target.spaceId, truncated: d.truncated, skipped: d.skipped, appended, busy }
}
