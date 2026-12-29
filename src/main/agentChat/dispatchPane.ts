// 把一件事交给另一段对话去做：检查、建独立分支、备好背景，把记录接到真的会话 / 存档 / 附件上（spec 2026-12-21-dispatch-to-chat-design.md）。
// 起会话的仍是渲染层开的后台窗格（走普通对话那条路），这里不起进程。
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { currentRun, isSwitchCli } from '../../shared/agentRuns.ts'
import { HAS_SANDBOX } from '../../shared/agentIds.ts'
import { sandboxFor } from '../../shared/agentSwitch.ts'
import { isSafeAttachKey, splitAttachmentPayload } from '../../shared/attachments.ts'
import { capSandbox, DISPATCH_FILES_MAX, DISPATCH_MAX_OPEN, dispatchRefusal, dispatchTitle, isDispatchKey, isOpen, roleAtStart, type DispatchInput, type DispatchReason, type DispatchResult, type DispatchTask } from '../../shared/dispatchTask.ts'
import { currentLangValue } from '../../shared/i18n/current.ts'
import { roleNameIn } from '../../shared/roleMentions.ts'
import { branchFromGitFiles } from '../../shared/roleDocs.ts'
import { newShortId, roleWorktreeBranch, roleWorktreeName } from '../../shared/roleWorktree.ts'
import type { StartParamsChecked } from '../assistant/startParams.ts'
import { getAttachmentService } from '../attachments/runtime.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { readHistoryForHandoff, readHistoryRuns } from '../chatHistory/agentRunsStore.ts'
import { awaitingCardOf } from '../cardPause.ts'
import { guardedHandle } from '../ipcGuard.ts'
import { getPrefs } from '../prefs.ts'
import { loadRoles } from '../roles/roles.ts'
import { addWorktree, dropFreshWorktree, treeChanges, treeHead } from '../teamWorktreeOps.ts'
import { createDispatchTasks, type DispatchTasks } from './dispatchTasks.ts'
import { buildHandoff, buildRecord, carriesHandoff } from './handoffPack.ts'
import { codexSandboxOfResume } from './hostResumeOwner.ts'
import type { Live } from './sessionLive.ts'
import { handoffRecordName, targetProblem } from './handoffTarget.ts'

let made: DispatchTasks | null = null
const tasks = (): DispatchTasks => (made ??= createDispatchTasks({
  file: () => path.join(app.getPath('userData'), 'dispatch-tasks.json'),
  changed: (from) => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('dispatch:changed', from) },
  log: (line) => console.warn('[dispatch]', line)
}))

/** 每段普通对话此刻那个会话：查原对话的沙箱与续接 id、判对方是不是已经没了。弱引用，不拖着停掉的会话不放 */
const liveByKey = new Map<string, WeakRef<Live>>()
const liveOf = (key: string): Live | undefined => {
  const l = liveByKey.get(key)?.deref()
  return l && !l.killing && (l.rec.alive || l.starting) ? l : undefined
}

const awaiting = (key: string): boolean => { const l = liveByKey.get(key)?.deref(); return !!l && awaitingCardOf(l.rec.id) !== undefined }

/** 对方每次起会话都压在交出去那一刻定的权限和角色里：应用重启、关掉再开，都不能悄悄换成全局默认的那一档 */
export function dispatchParams(key: string | undefined, p: StartParamsChecked): StartParamsChecked {
  const t = isDispatchKey(key) ? tasks().byChild(key) : undefined
  if (!t) return p
  const held = roleAtStart(t, p)
  return t.sandbox ? { ...held, sandbox: capSandbox(p.sandbox, t.sandbox) } : held
}

export function linkDispatch(live: Live, key: string, readIfFile: (p: string) => string | null): void {
  liveByKey.set(key, new WeakRef(live))
  live.switched = tasks().link(key, live.switched, {
    dead: () => !!live.killing,
    settled: (t) => {
      const box = live.rec.sandbox
      if (t.sandbox && box && box !== t.sandbox && live.rec.cli === t.cli) tasks().put({ ...t, sandbox: box }) // 用户在那段对话里亲手换过档
      if (!t.worktree?.base) return
      void treeChanges(t.cwd, t.worktree.relPath, t.worktree.base).then((files) => {
        const now = tasks().get(t.id), changed = files.slice(0, DISPATCH_FILES_MAX)
        if (now && changed.join('\n') !== (now.changed ?? []).join('\n')) tasks().put({ ...now, changed })
      }).catch(() => undefined) // 只是少一句「改了几个文件」
    },
    build: (t, maxChars) => {
      const src = readHistoryForHandoff(t.from)
      return src && buildHandoff({
        turns: src.turns, handoff: { mode: 'full', sinceSeq: 0, state: 'pending' }, beforeSeq: t.at, from: t.fromCli, id: t.child, cwd: live.rec.cwd, branch: branchFromGitFiles(live.rec.cwd, readIfFile),
        summaryNodes: src.summaryNodes, askFirst: live.rec.askFirst, recordPath: t.record, maxChars, solo: { ownBranch: !!t.worktree }
      })
    }
  })
}

const PREPARE_MS = 60_000
const START_MS = 120_000
/** 正在准备的也占名额：连点两下不会一起溜过去 */
const preparing = new Map<string, number>()

async function create(raw: unknown): Promise<DispatchResult> {
  const p = raw as Partial<DispatchInput> | null
  const no = (reason: DispatchReason, error?: string): DispatchResult => ({ ok: false, reason, ...(error ? { error } : {}) })
  const from = p && typeof p.from === 'string' ? safeHistoryKey(p.from) : null
  if (!p || !from || typeof p.cwd !== 'string' || !p.cwd || typeof p.message !== 'string' || !p.message.trim() || !isSafeAttachKey(p.attachKey)) return no('history')
  const target = p.cli, message = p.message, cwd = p.cwd, attachKey = p.attachKey
  if (!carriesHandoff(message)) return no('command')
  const src = readHistoryForHandoff(from), live = liveOf(from), before = readHistoryRuns(from)
  if (!src) return no('history')
  const fromCli = live?.rec.cli ?? (before ? currentRun(before).cli : src.resumeCli)
  const refused = dispatchRefusal({ enabled: getPrefs().experimentalAgentSwitch === true, from, fromCli, target, role: !!p.roleId, locked: !!(src.roleLocked || live?.rec.owner || live?.rec.roleId || live?.rec.cloudMachine) })
  if (refused) return no(refused)
  if (!isSwitchCli(fromCli) || !isSwitchCli(target)) return no('kind') // 上一句已经拦了，这里只给类型收窄
  const role = p.roleId ? loadRoles().find((r) => r.id === p.roleId) : undefined
  if (p.roleId && !role) return no('role')
  const busy = (preparing.get(from) ?? 0) + tasks().of(from).filter(isOpen).length
  if (busy >= DISPATCH_MAX_OPEN) return no('full')
  // 不高于原对话此刻的权限；查不到就按只读（同中途换 agent）
  const resumeId = live?.rec.resumeId ?? src.resumeId
  const own = !HAS_SANDBOX[fromCli] ? null : live?.rec.sandbox ?? (before ? currentRun(before).sandbox : null) ?? (resumeId ? codexSandboxOfResume(resumeId, live?.rec.cwd ?? cwd) : null) ?? 'read-only'
  const box = sandboxFor(target, { requested: p.sandbox, from: own, used: null })
  if (!box.ok) return no('readonly')
  // 点了角色时可以是同一家：Codex 交给 Codex 也不高过原对话；只读的角色到了 Codex 就是只读档
  const sandbox = box.sandbox && (role?.caps?.write === false ? 'read-only' : own ? capSandbox(box.sandbox, own) : box.sandbox)
  const account = typeof p.accountId === 'string' && p.accountId !== 'default' ? p.accountId : null

  preparing.set(from, (preparing.get(from) ?? 0) + 1)
  let tree: NonNullable<DispatchTask['worktree']> | undefined
  let late = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const undoTree = async (): Promise<void> => { const t = tree; tree = undefined; if (t) await dropFreshWorktree(cwd, t.relPath, t.branch).catch(() => undefined) }
  const work = async (): Promise<DispatchResult> => {
    const bad = await targetProblem(target, account)
    if (bad) return no(bad)
    const id = newShortId() + newShortId(), child = `dc-${id}`
    if (p.place === 'tree') {
      const relPath = roleWorktreeName(target, id.slice(0, 6)), branch = roleWorktreeBranch(target, id.slice(0, 6))
      if (!relPath || !branch || late) return no('tree')
      const r = await addWorktree(cwd, relPath, branch, typeof p.base === 'string' && /^[\w./-]+$/.test(p.base) && !p.base.startsWith('-') ? p.base : undefined)
      if (r.ok || r.partial) tree = { relPath, branch }
      if (!r.ok) { console.warn('[dispatch] 没开出独立分支：' + r.error); return no('tree') }
      const base = await treeHead(cwd, relPath)
      if (base) tree = { relPath, branch, base }
    }
    // 附件和记录都放进对方自己的暂存目录：它那段对话只放行得到自己那一份
    const files = getAttachmentService(), { paths, rest } = splitAttachmentPayload(message)
    let copied: string[] = []
    if (paths.length) {
      const got = await files.adopt({ key: child, cwd: tree ? path.join(cwd, tree.relPath) : cwd, items: paths.map((path) => ({ path })) })
      if (got.results.length !== paths.length || got.results.some((r) => !r.ok)) return no('files')
      copied = got.results.flatMap((r) => (r.ok ? [r.attachment.path] : []))
    }
    const at = Date.now()
    const record = await files.putRecord(child, handoffRecordName(from), buildRecord({ turns: src.turns, cwd, id: from }))
    if (!record) return no('record')
    if (late) return no('timeout')
    const task: DispatchTask = {
      id, from, child, fromCli, cli: target, accountId: account, title: dispatchTitle(rest || message), at, cwd, ...(tree ? { worktree: tree } : {}),
      ...(sandbox ? { sandbox } : {}), ...(role ? { role: { id: role.id, name: roleNameIn(role, currentLangValue()), ...(role.caps?.write === false ? { readOnly: true } : {}) } } : {}), ...(copied.length ? { files: copied } : {}), record, state: 'starting', handed: false, message: rest || message
    }
    tree = undefined
    tasks().put(task)
    // 窗格没起来（页面重载、窗口关了）：没有人会来报信，到点自己收场
    setTimeout(() => { const t = tasks().get(id); if (t?.state === 'starting' && !liveOf(child)) tasks().put({ ...t, state: 'failed' }) }, START_MS).unref?.()
    return { ok: true, task, message: rest || message }
  }
  try {
    const job = work().catch((e): DispatchResult => no('failed', e instanceof Error ? e.message : String(e))).then(async (r) => { if (!r.ok) await undoTree(); return r })
    return await Promise.race([job, new Promise<DispatchResult>((r) => { timer = setTimeout(() => { late = true; r(no('timeout')) }, PREPARE_MS) })])
  } finally {
    clearTimeout(timer)
    const n = (preparing.get(from) ?? 1) - 1
    if (n > 0) preparing.set(from, n); else preparing.delete(from)
  }
}

/** 记着「在做」、那边的会话却已经没了（用户关掉了那段对话）：改成停下。摆了卡等用户选的那种，进程也是停的，但活还没完 */
function settle(from: string): DispatchTask[] {
  for (const t of tasks().of(from)) if (t.state === 'running' && !liveOf(t.child) && !awaiting(t.child)) tasks().put({ ...t, state: 'stopped' })
  return tasks().of(from)
}

export const freezeDispatch = (): void => tasks().freeze()

export function registerDispatch(): void {
  guardedHandle('dispatch:create', (_e, input: unknown) => create(input))
  guardedHandle('dispatch:list', (_e, from: unknown) => { const k = typeof from === 'string' ? safeHistoryKey(from) : null; return k ? settle(k) : [] })
  /** 对方那段对话报：第一条没发成（原话还在它的输入框里） */
  guardedHandle('dispatch:startFailed', (_e, child: unknown, error: unknown) => {
    const t = isDispatchKey(child) ? tasks().byChild(child) : undefined
    if (t && !t.handed && t.state !== 'stopped') tasks().put({ ...t, state: 'failed', ...(typeof error === 'string' && error ? { error: error.slice(0, 500) } : {}) })
  })
  /** 窗格没开成：当这件事没交过 */
  guardedHandle('dispatch:undo', async (_e, id: unknown) => {
    const t = typeof id === 'string' ? tasks().get(id) : undefined
    if (!t || t.handed || liveOf(t.child)) return
    tasks().drop(t.id)
    if (t.worktree) await dropFreshWorktree(t.cwd, t.worktree.relPath, t.worktree.branch).catch(() => undefined)
  })
  /** 重开那段对话要的几样（应用重启后窗格已经没了） */
  guardedHandle('dispatch:reopen', (_e, id: unknown) => {
    const t = typeof id === 'string' ? tasks().get(id) : undefined
    if (!t) return null
    const h = readHistoryForHandoff(t.child), runs = readHistoryRuns(t.child), cur = runs ? currentRun(runs) : null
    return { cli: cur?.cli ?? t.cli, accountId: (cur ? cur.accountId : t.accountId) ?? null, resumeId: cur ? cur.resumeId : h?.resumeId ?? null, ...(t.role ? { roleId: t.role.id } : {}), ...(!t.handed && t.message ? { draft: t.message } : {}) }
  })
}
