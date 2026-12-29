// 四个 schedule_* MCP 工具的执行体：**在主进程执行**，不经渲染层（任务的存储与调度本来就在主进程，绕一圈没有意义）。
// 零 electron：时间、id、文件、会话归属全部注入，所以能在单测里跑完整个流程。
//
// 安全边界（方案「四个 MCP 工具」与「防止任务自己改自己」）：
//   · **AI 只能建草稿**：schedule_create 返回 state:'draft'，模型没有任何「启用」的参数；真正启用只由人在界面上点。
//   · 改了时间 / 权限档 / CLI / 提示词 / 联网 / 限额 / 补跑策略 → 退回 draft，要人重新启用（updateTask 里判）。
//   · 调用者身份只认租约里带下来的 `agentSessionId` / `teamRole`（mcpBridge 解析好传进来），**工具参数里的身份一律不信**。
//   · 定时运行起来的会话（owner:'schedule'）和团队成员**不能**调这些工具——bounds.ts 已经在 CLI 层摘了，这里再拦一道。
//   · 执行永远读权威记录（schedules.json 里的 prompt），**不读**任务文件夹里的 prompt.md / task.json——那两份只是给人看的镜像，
//     被手改或被 AI 改了都不影响下一次运行（方案里「hash 对不上就暂停」要防的注入路径，在这里根本不存在）。
//   · 删除不物理删产出：任务文件夹整体移进 `.trash/`。

import { describeWhen, formatInTz, nextFires, validateTask, type ScheduleTask } from '../../shared/schedule.ts'
import { addDraft, hashOf, removeTask, updateTask, type ScheduleStateFile } from './state.ts'
import { permAllowed } from './bounds.ts'

export interface ToolCtx {
  agentSessionId?: string
  teamRole?: string
  project?: string
}

export interface ToolResult {
  content: { type: 'text'; text: string }[]
  isError?: true
}

export interface ToolDeps {
  now(): number
  newId(): string
  defaultTz(): string
  state(): ScheduleStateFile
  commit(next: ScheduleStateFile): void
  taskDir(task: Pick<ScheduleTask, 'id' | 'name'>): string
  /** 这个会话是不是定时运行起来的（owner:'schedule'） */
  isScheduleRun(sessionId: string | undefined): boolean
  /** 任务正在运行时，删除要先停掉它 */
  stopTaskRuns(taskId: string): void
  fs: {
    mkdirp(dir: string): void
    writeFile(file: string, text: string): void
    exists(p: string): boolean
    move(from: string, to: string): void
  }
}

const ok = (obj: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }] })
const fail = (msg: string): ToolResult => ({ isError: true, content: [{ type: 'text', text: msg }] })

const EDITABLE = ['name', 'when', 'tz', 'catchUp', 'cli', 'model', 'effort', 'perm', 'network', 'limits', 'notify', 'prompt'] as const

function nextRuns(task: ScheduleTask, now: number): string[] {
  return nextFires(task, now, 3).map((t) => `${formatInTz(t, task.tz)}（${task.tz}）`)
}

/** 任务文件夹里给人看的镜像：只读提示，执行不读它们 */
function writeMirror(task: ScheduleTask, deps: Pick<ToolDeps, 'taskDir' | 'fs'>): void {
  const dir = deps.taskDir(task)
  deps.fs.mkdirp(dir)
  deps.fs.writeFile(`${dir}/prompt.md`, task.prompt + '\n')
  deps.fs.writeFile(`${dir}/task.json`, JSON.stringify({
    _说明: '这是给人看的镜像，修改它不会改变任务的实际运行；要改任务请在对话里让 AI 调 schedule_update，或在定时任务面板里改。', // i18n-allow: 落盘的镜像说明
    ...task, defHash: hashOf(task)
  }, null, 2) + '\n')
  deps.fs.writeFile(`${dir}/README.md`, `# ${task.name}\n\n- 时间：${describeWhen(task.when, 'zh')}（${task.tz}）\n- CLI：${task.cli}　权限：${task.perm === 'observe' ? '只看不改' : '只改任务文件夹'}\n- 状态：${task.state}\n\n结果在 \`runs/<时间>/result.md\`。这些文件是镜像，执行以应用内的记录为准。\n`) // i18n-allow: 落盘的镜像
}

function lastRunOf(state: ScheduleStateFile, taskId: string): { at: number; outcome?: string } | null {
  let best: { at: number; outcome?: string } | null = null
  for (const [k, v] of Object.entries(state.ledger.done)) {
    if (v.kind !== 'ran' || !k.startsWith(taskId + '@')) continue
    if (!best || v.at > best.at) best = { at: v.at, outcome: v.outcome }
  }
  return best
}

/** 删任务：先停掉在跑的，再摘记录，文件夹整体移进 `.trash/`（不物理删产出）。工具与界面共用这一份 */
export function deleteTaskAndFiles(id: string, deps: Pick<ToolDeps, 'state' | 'commit' | 'taskDir' | 'stopTaskRuns' | 'fs' | 'now'>): { ok: true; moved: boolean } | { ok: false } {
  const task = deps.state().tasks.find((t) => t.id === id)
  if (!task) return { ok: false }
  deps.stopTaskRuns(id)
  const { state: next } = removeTask(deps.state(), id)
  deps.commit(next)
  const dir = deps.taskDir(task)
  let moved = false
  try {
    if (deps.fs.exists(dir)) {
      const root = dir.replace(/[\\/][^\\/]+$/, '')
      const trash = `${root}/.trash`
      deps.fs.mkdirp(trash)
      deps.fs.move(dir, `${trash}/${dir.split(/[\\/]/).pop()}-${deps.now()}`)
      moved = true
    }
  } catch { /* 移动失败不影响删除任务本身 */ }
  return { ok: true, moved }
}

/** 用户在个人助理的提醒卡上改时间（v2 V4，不是模型的工具，经 schedule:setWhen IPC 来）：只改 when，过和 schedule_update 同一道校验；
 *  改了时间按 updateTask 的规矩退回草稿，要人再点「启用」。失败只回错误码，人话在界面词典里（这里的校验文字是写给 AI 的中文） */
export function setTaskWhen(id: string, when: unknown, deps: Pick<ToolDeps, 'state' | 'commit' | 'now' | 'taskDir' | 'fs'>): { ok: true; state: ScheduleTask['state'] } | { ok: false; code: 'not-found' | 'invalid' } {
  const state = deps.state()
  const old = state.tasks.find((t) => t.id === id)
  if (!old) return { ok: false, code: 'not-found' }
  const merged: Record<string, unknown> = {}
  for (const k of EDITABLE) merged[k] = old[k]
  merged.when = when
  const v = validateTask(merged, { id: old.id, now: deps.now(), defaultTz: old.tz })
  if (!v.ok) return { ok: false, code: 'invalid' }
  const r = updateTask(state, id, v.task)
  if (!r.ok) return { ok: false, code: 'not-found' }
  deps.commit(r.state)
  try { writeMirror(r.task, deps) } catch { /* 镜像写失败不影响任务本身 */ }
  return { ok: true, state: r.task.state }
}

/** 用户在任务详情里改「提醒」档（IPC schedule:setNotify，不是模型的工具）：只改 notify，过同一道校验；notify 不在敏感字段里，
 *  所以已启用的任务不会退回草稿（updateTask 保留 enabledAt / state，也保留用户点开的 brief） */
export function setTaskNotify(id: string, notify: unknown, deps: Pick<ToolDeps, 'state' | 'commit' | 'now' | 'taskDir' | 'fs'>): { ok: true } | { ok: false; code: 'not-found' | 'invalid' } {
  const state = deps.state()
  const old = state.tasks.find((t) => t.id === id)
  if (!old) return { ok: false, code: 'not-found' }
  const merged: Record<string, unknown> = {}
  for (const k of EDITABLE) merged[k] = old[k]
  merged.notify = notify
  const v = validateTask(merged, { id: old.id, now: deps.now(), defaultTz: old.tz })
  if (!v.ok) return { ok: false, code: 'invalid' }
  const r = updateTask(state, id, v.task)
  if (!r.ok) return { ok: false, code: 'not-found' }
  deps.commit(r.state)
  try { writeMirror(r.task, deps) } catch { /* 镜像写失败不影响任务本身 */ }
  return { ok: true }
}

export async function callScheduleTool(name: string, args: unknown, ctx: ToolCtx, deps: ToolDeps): Promise<ToolResult> {
  // 定时运行里的会话和团队成员都不许管理定时任务（防止任务自己改自己 / 悄悄派生任务）
  if (ctx.teamRole || deps.isScheduleRun(ctx.agentSessionId)) return fail('定时运行与团队成员的会话不能管理定时任务。') // i18n-allow: 回给 AI 的工具结果
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
  const now = deps.now()
  const state = deps.state()

  switch (name) {
    case 'schedule_create': {
      const v = validateTask(a, { id: deps.newId(), now, defaultTz: deps.defaultTz(), createdBy: { ...(ctx.agentSessionId ? { agentSessionId: ctx.agentSessionId } : {}), at: now } })
      if (!v.ok) return fail('任务草稿没通过校验：\n- ' + v.errors.join('\n- ')) // i18n-allow: 回给 AI 的工具结果
      const allowed = permAllowed(v.task.cli, v.task.perm)
      if (!allowed.ok) return fail(allowed.reason)
      let next: ScheduleStateFile
      try { next = addDraft(state, v.task) } catch (e) { return fail(e instanceof Error ? e.message : String(e)) }
      deps.commit(next)
      try { writeMirror(v.task, deps) } catch { /* 镜像写失败不影响任务本身 */ }
      return ok({
        id: v.task.id, name: v.task.name, state: 'draft',
        when: describeWhen(v.task.when, 'zh'), tz: v.task.tz, cli: v.task.cli,
        perm: v.task.perm === 'observe' ? '只看不改' : '只改任务文件夹',
        nextRuns: nextRuns(v.task, now),
        note: '这只是草稿，现在不会运行。请把上面的「接下来三次运行时间」告诉用户核对（时区、夏令时最容易出错），并告诉他要在定时任务面板里点「启用」才会按时运行——你不能启用任务，也不能提升权限档。' // i18n-allow: 回给 AI 的工具结果
      })
    }

    case 'schedule_list': {
      return ok({
        tasks: state.tasks.map((t) => ({
          id: t.id, name: t.name, state: t.state, when: describeWhen(t.when, 'zh'), tz: t.tz, cli: t.cli,
          perm: t.perm === 'observe' ? '只看不改' : '只改任务文件夹',
          ...(t.state === 'active' ? { nextRuns: nextRuns(t, now).slice(0, 1) } : {}),
          lastRun: lastRunOf(state, t.id) ?? undefined,
          consecutiveFailures: state.ledger.failStreak[t.id] ?? 0
        }))
      })
    }

    case 'schedule_update': {
      const id = typeof a.id === 'string' ? a.id : ''
      const old = state.tasks.find((t) => t.id === id)
      if (!old) return fail('找不到这个任务，先用 schedule_list 查 id。') // i18n-allow: 回给 AI 的工具结果
      const merged: Record<string, unknown> = {}
      for (const k of EDITABLE) merged[k] = k in a && a[k] !== undefined ? a[k] : old[k]
      if (a.limits && typeof a.limits === 'object') merged.limits = { ...old.limits, ...(a.limits as object) }
      const v = validateTask(merged, { id: old.id, now, defaultTz: old.tz })
      if (!v.ok) return fail('修改没通过校验：\n- ' + v.errors.join('\n- ')) // i18n-allow: 回给 AI 的工具结果
      const allowed = permAllowed(v.task.cli, v.task.perm)
      if (!allowed.ok) return fail(allowed.reason)
      const r = updateTask(state, id, v.task)
      if (!r.ok) return fail(r.error)
      deps.commit(r.state)
      try { writeMirror(r.task, deps) } catch { /* 同上 */ }
      const backToDraft = old.state !== 'draft' && r.task.state === 'draft'
      return ok({
        id, state: r.task.state, when: describeWhen(r.task.when, 'zh'), nextRuns: nextRuns(r.task, now),
        note: backToDraft
          ? '改动涉及时间 / 权限 / CLI / 提示词等，任务已退回草稿，需要用户在面板里重新点「启用」才会继续运行。' // i18n-allow: 回给 AI 的工具结果
          : '已更新。' // i18n-allow: 回给 AI 的工具结果
      })
    }

    case 'schedule_delete': {
      const id = typeof a.id === 'string' ? a.id : ''
      const r = deleteTaskAndFiles(id, deps)
      if (!r.ok) return fail('找不到这个任务，先用 schedule_list 查 id。') // i18n-allow: 回给 AI 的工具结果
      return ok({ id, deleted: true, note: r.moved ? '任务已删除，它的文件夹（含历史产出）被移到了 .trash/，没有物理删除。' : '任务已删除。' }) // i18n-allow: 回给 AI 的工具结果
    }

    default:
      return fail(`未知的定时任务工具：${name}`) // i18n-allow: 回给 AI 的工具结果
  }
}

export const SCHEDULE_TOOL_NAMES = ['schedule_create', 'schedule_list', 'schedule_update', 'schedule_delete'] as const
