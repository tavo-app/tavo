// 同一段对话中途换 agent：把判断与顺序（switchAgent.ts）接到真的会话表、存档、附件、账号上。
// 会话表与队列归 session.ts，经 SwitchHost 交进来；session.ts 里只留调用（它有行数上限）。
import type { WebContents } from 'electron'
import type { AgentChatStartResult } from '../../shared/agentChat.ts'
import type { Turn } from '../../shared/chatReduce.ts'
import type { StartParamsChecked } from '../assistant/startParams.ts'
import type { Live } from './sessionLive.ts'
import type { UserQueue } from './userQueue.ts'
import { currentRun, ensureContext, delivered as deliveredRuns, fallBackToFull, lastRunOf, nextRuns, withResumeId, type AgentRuns, type CurrentIdentity, type SwitchCli } from '../../shared/agentRuns.ts'
import { HAS_SANDBOX } from '../../shared/agentIds.ts'
import { sandboxFor, type SwitchReason, type SwitchResult } from '../../shared/agentSwitch.ts'
import { branchFromGitFiles } from '../../shared/roleDocs.ts'
import { isSafeAttachKey } from '../../shared/attachments.ts'
import { tm } from '../../shared/i18n/current.ts'
import { safeHistoryKey } from '../chatHistory/agentHistoryKey.ts'
import { readHistoryForHandoff, readHistoryRuns, updateHistoryRuns } from '../chatHistory/agentRunsStore.ts'
import { getAttachmentService } from '../attachments/runtime.ts'
import { getPrefs } from '../prefs.ts'
import { getAdapter } from './adapters/index.ts'
import { parseSendDisplay } from './chatView.ts'
import { dispatchParams, linkDispatch } from './dispatchPane.ts'
import { buildHandoff, buildRecord } from './handoffPack.ts'
import { handoffRecordName, targetProblem } from './handoffTarget.ts'
import { codexSandboxOfResume, ownerOfResume } from './hostResumeOwner.ts'
import { chatViews } from './sessionStores.ts'
import { createLiveHandoff, runSwitch, sessionMoved } from './switchAgent.ts'

/** session.ts 交进来的会话表操作 */
export interface SwitchHost {
  sessions: Map<string, Live>
  queues: Map<string, UserQueue>
  queueOf(id: string): UserQueue
  publishQueue(l: Live): void
  scheduleRelease(l: Live): void
  turnInFlight(l: Live): boolean
  awaitsUser(l: Live): boolean
  crewOut(l: Live): boolean
  readIfFile(p: string): string | null
  launch(sender: WebContents, params: StartParamsChecked, switching: SwitchStart): AgentChatStartResult
  stop(id: string): void
  log(line: string): void
}

/** 切换那一次起会话时额外带的东西 */
export interface SwitchStart { runs: AgentRuns; build(message: string, max?: number): string | null; on: { sent(id: string): void; failed(message: string): void } }
/** 位置参数（Codex）那条路还放得下多少字：Windows 整条命令行约 32,000 字符封顶，别处不收紧 */
export function positionalRoom(args: readonly string[], message: string): number | undefined {
  return process.platform === 'win32' ? Math.max(0, 30_000 - args.reduce((n, a) => n + a.length + 3, 0) - message.length * 2) : undefined
}
/** 换过 agent 的会话身上带的东西。first = 切换那一次提前备好的内容；之后（失败重发、应用重启）每次从存档现取 */
function switchedLive(live: Live, key: string, runs: AgentRuns, readIfFile: SwitchHost['readIfFile'], first?: SwitchStart['build']): NonNullable<Live['switched']> {
  let recordPath: string | null = null
  const pending = runs.handoff?.state === 'pending'
  if (pending && !first && live.rec.attachKey) {
    const src = readHistoryForHandoff(key)
    if (src) void getAttachmentService().putRecord(live.rec.attachKey, handoffRecordName(key), buildRecord({ turns: src.turns, cwd: live.rec.cwd, id: key })).then((p) => { recordPath = p }).catch(() => undefined)
  }
  const handoff = pending ? createLiveHandoff({
    build: (message, max) => {
      if (first) { const once = first; first = undefined; return once(message, max) }
      const now = readHistoryRuns(key), src = now?.handoff ? readHistoryForHandoff(key) : null
      if (!now?.handoff || !src) return null
      const last = src.turns[src.turns.length - 1]
      const same = last?.role === 'user' && !!last.text && message.includes(last.text) // 这句自己已经在存档里了：不重复写进交接
      return buildHandoff({ turns: src.turns, handoff: now.handoff, beforeSeq: same ? last.seq ?? Infinity : Infinity, from: (now.runs[now.runs.length - 2] ?? currentRun(now)).cli,
        id: `${key}-${now.epoch}`, cwd: live.rec.cwd, branch: branchFromGitFiles(live.rec.cwd, readIfFile), summaryNodes: src.summaryNodes, askFirst: live.rec.askFirst, recordPath, maxChars: max })
    },
    delivered: () => { updateHistoryRuns(key, (r) => r && deliveredRuns(r)) },
    resumeGone: () => { live.rec = { ...live.rec, resumeId: undefined }; updateHistoryRuns(key, (r) => r && fallBackToFull(r)) }
  }) : null
  return {
    wrap: (message, max) => handoff?.wrap(message, max) ?? message,
    see: (e) => handoff?.see(e),
    pending: () => handoff?.pending() ?? false,
    identity: (id) => {
      // 切换那次：写出去之前存档还归旧的那家，cli 对不上就不写；写接手记录那一刻会把已报回的 id 一起带上
      updateHistoryRuns(key, (r) => {
        const cur = r && currentRun(r)
        if (!r || !cur || cur.cli !== live.rec.cli) return null
        const model = live.rec.model ?? cur.model, sandbox = live.rec.sandbox ?? cur.sandbox
        const next = withResumeId(r, live.rec.cli, id)
        return next === r && model === cur.model && sandbox === cur.sandbox ? null : { ...next, runs: [...next.runs.slice(0, -1), { ...currentRun(next), model, sandbox }] }
      })
    }
  }
}
/** 起会话前以存档为准：换过 agent 的对话，现在归谁、续哪个会话、用哪个账号都看它（手机起会话、历史续接、重启都走这里）。没换过的 runs 为 null，原样返回 */
export function runsAtStart(p: StartParamsChecked, switching?: SwitchStart): { key?: string; runs: AgentRuns | null; params: StartParamsChecked; error?: string } {
  const key = !p.owner && typeof p.historyKey === 'string' ? safeHistoryKey(p.historyKey) ?? undefined : undefined
  if (!switching && locksOf(p).some((k) => changing.has(k))) return { key, runs: null, params: p, error: tm('errCore.chat.switchingNow') }
  let runs = switching ? switching.runs : key ? readHistoryRuns(key) : null
  if (!runs) return { key, runs: null, params: dispatchParams(key, p) }
  const cur = currentRun(runs)
  if (cur.cli !== p.cli) return { key, runs, params: p, error: tm('errCore.chat.switchedAway', { agent: getAdapter(cur.cli)?.displayName ?? cur.cli }) }
  if (!switching && key) {
    const kept = ensureContext(runs, (r) => !!r.resumeId && ownerOfResume(r.resumeId, p.cwd) === r.cli)
    if (kept !== runs && updateHistoryRuns(key, () => kept)) runs = kept
  }
  // 全局设的「完全放开」不自动带给换过来的这家
  return { key, runs, params: { ...p, accountId: cur.accountId ?? undefined, resumeId: currentRun(runs).resumeId ?? undefined, ...(cur.sandbox && p.sandbox === 'danger-full-access' ? { sandbox: cur.sandbox } : {}) } }
}
export function bindRuns(live: Live, from: { key?: string; runs: AgentRuns | null }, readIfFile: SwitchHost['readIfFile'], switching?: SwitchStart): void {
  if (from.runs && from.key) live.switched = switchedLive(live, from.key, from.runs, readIfFile, switching?.build)
  if (from.key) linkDispatch(live, from.key, readIfFile)
  if (switching) live.switchStart = switching.on
}
/** 消息真的写给新进程了（找不到程序时 spawn 不抛错，只是没有 pid） */
export function switchSent(live: Live, pid: number | undefined): void {
  if (!live.switchStart) return
  if (pid === undefined) throw Error(tm('errCore.chat.unknownCli', { cli: live.rec.cli }))
  const s = live.switchStart
  live.switchStart = undefined
  s.sent(live.rec.id)
}
/** 换过来的会话没起成：对话还归旧的那家，一个事件都不往界面推 */
export function switchFailed(live: Live, message: string): void {
  const s = live.switchStart
  live.switchStart = undefined
  s?.failed(message)
}
/** 分隔线点开的「对话记录」：交出去的那份还在就给它（重写会删掉旧的，而新 agent 可能正要读），过了保留期才现写一份 */
export async function handoffRecord(rawKey: unknown, attachKey: unknown, cwd: unknown): Promise<string | null> {
  const key = typeof rawKey === 'string' ? safeHistoryKey(rawKey) : null
  if (!key || !isSafeAttachKey(attachKey) || typeof cwd !== 'string' || !readHistoryRuns(key)) return null
  const src = readHistoryForHandoff(key)
  const files = getAttachmentService(), name = handoffRecordName(key)
  return await files.findRecord(attachKey, name) ?? (src ? files.putRecord(attachKey, name, buildRecord({ turns: src.turns, cwd, id: key })) : null)
}

const SWITCH_TIMEOUT_MS = 90_000
/** 正在换的窗格 / 对话。旧对话没起会话时没有 Live 可以上锁，全靠它：换到一半，手机或别处不能再给同一段对话起一个 */
const changing = new Map<string, { wcId: number; abort(): void }>()
/** 窗口重载 / 关闭：这个窗口里换到一半的都作罢。不叫停的话会在没人看着的页面里起出新 agent，那段对话还会被锁到超时 */
export function abortSwitchesOf(wcId: number): void { for (const c of [...changing.values()]) if (c.wcId === wcId) c.abort() }
const locksOf = (p: { agentLeafId?: unknown; historyKey?: unknown }): string[] =>
  [typeof p.agentLeafId === 'string' && p.agentLeafId ? 'leaf:' + p.agentLeafId : '', typeof p.historyKey === 'string' && p.historyKey ? 'key:' + p.historyKey : ''].filter(Boolean)
/** 同一段对话换给另一家 agent（agentChat:switchAgent）。判断与顺序在 switchAgent.ts，这里只把会话表、存档、附件接给它 */
export function switchPaneAgent(h: SwitchHost, sender: WebContents, oldId: unknown, raw: unknown): Promise<SwitchResult> {
  const { sessions, queues: userQueues, queueOf, publishQueue, scheduleRelease, turnInFlight, awaitsUser, readIfFile } = h
  const p = raw as StartParamsChecked | null
  const key = p && typeof p.historyKey === 'string' ? safeHistoryKey(p.historyKey) : null
  const old = typeof oldId === 'string' && oldId ? sessions.get(oldId) : undefined
  const refuse = (reason: SwitchReason): Promise<SwitchResult> => Promise.resolve({ ok: false, reason })
  if (!p || !key || typeof p.cwd !== 'string' || typeof p.message !== 'string' || !p.message.trim()) return refuse('history')
  if (oldId && (!old || old.wcId !== sender.id || old.rec.agentLeafId !== p.agentLeafId)) return refuse('closed')
  // 没带旧会话却还有一个活着的占着这个窗格：别起出两个
  if (!old && [...sessions.values()].some((l) => l.wcId === sender.id && !!p.agentLeafId && l.rec.agentLeafId === p.agentLeafId)) return refuse('switching')
  const locks = locksOf(p)
  if (locks.some((k) => changing.has(k))) return refuse('switching')
  const target = p.cli
  const before = readHistoryRuns(key)
  const cliNow = (): string => old?.rec.cli ?? (before ? currentRun(before).cli : readHistoryForHandoff(key)?.resumeCli ?? '')
  const from = cliNow()
  const account = typeof p.accountId === 'string' && p.accountId !== 'default' ? p.accountId : null
  type Plan = { runs: AgentRuns; params: StartParamsChecked; append: Turn; build: SwitchStart['build'] }
  let stop = (): void => {}
  for (const k of locks) changing.set(k, { wcId: sender.id, abort: () => stop() })
  return runSwitch<Plan>({
    timeoutMs: SWITCH_TIMEOUT_MS,
    facts: () => ({
      enabled: getPrefs().experimentalAgentSwitch === true || !!before, cli: from, target,
      owned: !!(p.owner || old?.rec.owner), role: !!(p.roleId || p.personalRoleHistoryKey || old?.rec.roleId || old?.personalRoleNativeId), cloud: !!(p.cloudMachine || old?.rec.cloudMachine),
      live: !old ? null : {
        switching: !!old.switching, turn: turnInFlight(old) || !!old.stoppingProc || !!old.cardPausing || !!old.selfTurn,
        waiting: awaitsUser(old), background: (old.bgTaskCount ?? 0) > 0, crewOut: h.crewOut(old)
      }
    }),
    lock: (abort) => { if (old) old.switching = { abort }; stop = abort },
    unlock: () => { if (old) { old.switching = undefined; if (sessions.get(old.rec.id) === old) { publishQueue(old); scheduleRelease(old) } } },
    available: () => targetProblem(target, account),
    prepare: async () => {
      const src = readHistoryForHandoff(key)
      if (!src || src.roleLocked) return src ? 'role' : 'history'
      const now: CurrentIdentity = { cli: from as SwitchCli, accountId: (old ? old.rec.accountId : src.accountId) ?? null, resumeId: (old ? old.rec.resumeId : src.resumeId) ?? null,
        model: (old ? old.rec.model : src.model) ?? null, sandbox: old?.rec.sandbox ?? (before ? currentRun(before).sandbox : null) }
      // 没换过的对话存档里没有沙箱这一项，又没有活着的会话可问：查它自己的会话记录；还查不到就按只读，宁可不换也不悄悄放宽
      if (HAS_SANDBOX[now.cli] && !now.sandbox) now.sandbox = (now.resumeId ? codexSandboxOfResume(now.resumeId, p.cwd) : null) ?? 'read-only'
      const used = lastRunOf(before, target as SwitchCli, account)
      const box = sandboxFor(target as SwitchCli, { requested: p.sandbox, from: now.sandbox, used })
      if (!box.ok) return 'readonly'
      const shown = parseSendDisplay(p.display)
      const fromSeq = shown?.seq ?? Date.now()
      const runs = nextRuns(before, now, { cli: target as SwitchCli, accountId: account, model: p.model ?? null, sandbox: box.sandbox ?? null, fromSeq,
        canResume: (r) => !!r.resumeId && ownerOfResume(r.resumeId, p.cwd) === r.cli })
      if (!runs?.handoff) return 'same'
      const recordPath = isSafeAttachKey(p.attachKey) ? await getAttachmentService().putRecord(p.attachKey, handoffRecordName(key), buildRecord({ turns: src.turns, cwd: p.cwd, id: key })) : null
      if (!recordPath) return 'record'
      const tails = new Map((old ? chatViews.view(old.rec.id)?.turns ?? [] : []).flatMap((t) => t.execs).flatMap((e) => (e.output && !e.roomTaskPrivate ? [[e.execId, e.output] as const] : [])))
      const handoff = runs.handoff
      return {
        runs, params: { ...p, model: currentRun(runs).model ?? undefined, sandbox: box.sandbox, resumeId: undefined, historyKey: key },
        append: { role: 'user', text: shown?.text ?? p.message, execs: [], seq: fromSeq },
        build: (_message, maxChars) => buildHandoff({ turns: src.turns, handoff, beforeSeq: fromSeq, from: from as SwitchCli, id: `${key}-${runs.epoch}`, cwd: p.cwd,
          branch: branchFromGitFiles(p.cwd, readIfFile), summaryNodes: src.summaryNodes, askFirst: p.askFirst, recordPath, tails, maxChars })
      }
    },
    startNew: (plan, on) => {
      try { return h.launch(sender, plan.params, { runs: plan.runs, build: plan.build, on }) } catch (e) {
        for (const l of [...sessions.values()]) if (l.switchStart === on) { l.switchStart = undefined; h.stop(l.rec.id) } // 起到一半抛错：登记了的那个不留
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    },
    commit: (plan, id) => {
      const rec = sessions.get(id)?.rec
      return updateHistoryRuns(key, () => (rec?.resumeId ? withResumeId(plan.runs, target, rec.resumeId) : plan.runs), plan.append)
    },
    handOver: (id) => {
      const next = sessions.get(id)
      if (!old || !next) return
      // 排着的话按原顺序转过去。从失败卡片换的：刚失败、放回队首的那条就是这次重发的，不发两遍（拼法可能不同，不能只比文字）
      const q = userQueues.get(old.rec.id), failed = (p as { resend?: unknown }).resend === true ? q?.failed() ?? null : null
      const paused = !!q?.view(false).paused
      const waiting = q?.clear() ?? []
      for (const [i, { id: entryId, ...e }] of waiting.entries()) {
        if (e.explicit) e.explicit.fail()
        else if (entryId !== failed && !(i === 0 && e.payload === p.message)) queueOf(id).add(e)
      }
      if (paused && queueOf(id).size()) queueOf(id).pause() // 原来就停着等用户点「继续」的，换过来照样等
      old.switching = undefined
      sessionMoved(old.rec.id, id)
      h.stop(old.rec.id)
      if (waiting.length) { publishQueue(next); scheduleRelease(next) }
      h.log(`换 agent：${from} → ${target}（${old.rec.id} → ${id}）`)
    },
    drop: (id) => { const l = sessions.get(id); if (l) { l.switchStart = undefined; h.stop(id) } }
  }).finally(() => { for (const k of locks) changing.delete(k) })
}
