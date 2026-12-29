import { invalidateSendGlobals, sendGlobalsGeneration, onSendGlobalsInvalidated, beginSendGlobalsEdit, finishSendGlobalsEdit, dropSendGlobalsEdits, sendGlobalsPending } from '../agentChat/roomSendGlobals.ts'
import { createRoomSendIntents } from './roomSendIntents.ts'
import { roomSendSource } from './roomSendSource.ts'
import { isHostTaskSelection } from '../../shared/roomSend.ts'
import { roomSendTarget, prepareRoomSendStart, invalidateRoomSendConfig, retireRoomSendTargets } from '../agentChat/session.ts'
import { createReviewAdoption } from './reviewAdoption.ts'
import { readWithRoomExposure, reviewDraftEvent } from './reviewDraftEvents.ts'
import { createRoomScopeRegistry, createPaneQueryBroker } from './agentScope.ts'
import { sessionRoomIdentity, setRoomLifecycleSink, markRoomScopeDirty, markRoomTaskExposure, emitRoomReviewDraft } from '../agentChat/session.ts'
import { isPaneRef, isScopeSelection, type HostScopeStamp, type BoundTaskReadResult } from '../../shared/roomAgent.ts'
import { createAgentRead, prepareBoundTask, type CurrentBoundTask } from './agentRead.ts'
import { createReadReceipts, createReceiptClock } from './readReceipts.ts'
import type { ReviewDraftResult, ReviewEvidenceResult } from '../../shared/roomReviewDraft.ts'
import { validCardId } from '../../shared/roomCards.ts'
import { createReviewDrafts, type ReviewFacts } from './reviewDrafts.ts'
import { performance } from 'node:perf_hooks'
import { loadSpaces } from '../projects/spaces.ts'
import { hostTeamSpaceCount, TEAM_SPACE_HOST_LIMIT } from '../../shared/spaces.ts'
import { getPrefs } from '../prefs'
// 团队房间的主进程壳：只做 electron 接线（IPC 注册、窗口广播、系统通知、userData 路径）。
// 房主侧按空间的多房间状态在 roomHost.ts，参与者侧在 roomPeer.ts，纯校验 / 视图在 roomIpc.ts——都不 import electron，可直接测。
// 房间依赖手机功能与隧道已开（room:create / room:invite 检查，不自动开）；/room/* 经 phone/server.ts 的 hooks.room 进来。
// **绝不日志 / 返回 token、邀请 secret、tokenHash**——状态视图一律走 roomIpc 的白名单拼装。
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, dialog, Notification, shell, webContents } from 'electron'

import { guardedHandle, guardedOn } from '../ipcGuard'
import { mainWindow } from '../island/island'
import type { PhoneState } from '../phone/pairing'
import type { RoomStatus } from '../../shared/roomStatus'
import { translate, type I18nKey } from '../../shared/i18n/index'
import { currentLangValue, tm } from '../../shared/i18n/current'
import type { RoomReq, RoomRes } from './roomRoutes'
import type { HubTarget } from './peerSession'
import { buildStatus, parseSpaceId, parseTaskLinkArgs } from './roomIpc'
import { resolveTaskLink } from './taskLinks'
import { exportFileName, renderWorkRecord, runWorkRecordExport } from './tasksExport'
import { assembleTeamState } from './roomAssistantState'
import type { TeamStateInput } from '../assistant/teamRead'
import { createTeamProfile } from './teamProfile'
import { createRoomHost } from './roomHost'
import { readProjectRef, fetchProjectRef } from './projectRef'
import { loadProjects } from '../projects/projects'
import { workingCopyReady } from '../git/workingCopyGate.ts'
import { createRoomPeers } from './roomPeer'
import { aliveSpaceIds } from './layoutAlive'
import { loadLayout, saveLayout, putPositions, pruneSpace, reconcileLayout, type LayoutMap, type Pos } from './cardLayoutStore'
import { notifyJoinRequest, notifyTaskNotice } from './teamNotify'
import type { Card } from '../../shared/roomCards'

export interface RoomCtx {
  getPhoneState(): PhoneState
  getIdentity(): { tunnelId: string; identity: { pin: string } }
  tunnelOnline(): boolean
  /** 隧道服务器地址（与手机隧道客户端同一份常量 + 验收 CA 覆盖） */
  hub(): HubTarget
}

let ctx: RoomCtx | null = null
const roomDir = (): string => path.join(app.getPath('userData'), 'room')
const log = (m: string): void => console.log(m)

let refreshReviewDraftStatus: (() => void) | undefined
function broadcast(channel: string, payload?: unknown): void {
  if (channel === 'room:changed') roomScopes?.refreshRooms()
  if (channel === 'room:changed' || channel === 'room:tasksChanged') scopeCleanup(() => refreshReviewDraftStatus?.())
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  }
}

/** 任务通知 → 系统通知（窗口在前台时 notifyTaskNotice 自己跳过）。房主与参与者两条来源共用 */
function taskNote(n: Parameters<typeof notifyTaskNotice>[0]['n']): void {
  const trace = process.env.EAS_VERIFY === '1' && !app.isPackaged ? (m: string) => console.log('[team/notify] ' + m) : undefined
  if (getPrefs().focusMode) { trace?.('focus-mode silent task space=' + n.spaceId); return } // 专注模式：团队任务通知同样不弹（状态面板里照样有这一行）
  if (!Notification.isSupported()) { trace?.('unsupported task space=' + n.spaceId); return }
  notifyTaskNotice({ trace, n, notificationCtor: Notification, win: mainWindow() ?? undefined, send: broadcast, t: (k, p) => tm(k as I18nKey, p) })
}

// 固定应用私有路径；不接收任意路径，首次使用时惰性读取。
let roomScopes: ReturnType<typeof createRoomScopeRegistry> | undefined
const profile = createTeamProfile({ file: () => path.join(app.getPath('userData'), 'team-profile.json'), changed: () => broadcast('room:changed') })

// 模块作用域里只建一次：路由的全局加入限流按 host 内部唯一的 hooks 对象记账
const host = createRoomHost({
  dir: roomDir,
  hostNick: () => profile.get().nick || null,
  epoch: crypto.randomUUID(),
  now: () => Date.now(),
  tunnelId: () => ctx!.getIdentity().tunnelId,
  pin: () => ctx!.getIdentity().identity.pin,
  tunnelEnabled: () => { const st = ctx!.getPhoneState(); return st.enabled && st.tunnel.enabled },
  tunnelOnline: () => ctx!.tunnelOnline(),
  broadcast,
  onJoinRequest: (r) => {
    // 验收用痕迹（同 phone/index.ts 的 [phone/push]）：verify-team-space.mjs 数 A 的 stdout 里这几行
    const trace = process.env.EAS_VERIFY === '1' && !app.isPackaged ? (m: string) => console.log('[team/notify] ' + m) : undefined
    // 加入申请不受专注模式静默：它 120 秒就过期，专注把通知压住的话用户根本来不及察觉（2026-11-24 评审）
    if (!Notification.isSupported()) { trace?.('unsupported space=' + r.spaceId); return }
    notifyJoinRequest({
      trace,
      spaceId: r.spaceId, spaceName: r.spaceName, peerName: r.name,
      notificationCtor: Notification,
      // 必须是主窗口：灵动岛窗口几乎总在，getAllWindows().find 会拿到它（见 island.ts mainWindow 的说明）
      win: mainWindow() ?? undefined,
      send: broadcast,
      t: (k, p) => tm(k as I18nKey, p)
    })
  },
  onTaskNotice: taskNote,
  log
})

const peers = createRoomPeers({ dir: roomDir, hub: () => ctx!.hub(), now: () => Date.now(), broadcast, log, onTaskNotice: taskNote })

// Lazy sources preserve whenReady registration order; no module-top cross-module setter calls.
const scopeQueries = createPaneQueryBroker({ send: (wcId, query) => {
  const wc = webContents.fromId(wcId)
  if (!wc || wc.isDestroyed()) return false
  wc.send('room:scopeQuery', query); return true
} })
function scopeRoom(spaceId: string): { identity: string; localActor: string; online: boolean } | null {
  if (!ctx) return null
  const r = host.rooms().find((r) => r.spaceId === spaceId)
  if (r) return r.closed ? null : { identity: JSON.stringify(['host', r.roomId, r.epoch, r.peers.filter((p) => !p.revoked).map((p) => [p.id, p.role]).sort()]), localActor: 'host', online: ctx.tunnelOnline() }
  const j = peers.entries().find((j) => j.spaceId === spaceId)
  const incarnation = peers.scopeIdentity(spaceId)
  // Approved peer joins do not carry roomId; the private live-entry incarnation is authoritative.
  if (!j || j.gone || incarnation === null || !j.peers.some((p) => p.id === j.peerId)) return null
  return { identity: JSON.stringify(['peer', incarnation, j.tunnelId, j.roomId, j.peerId, j.joinedAt, j.peers.map((p) => [p.id, p.role]).sort()]), localActor: j.peerId, online: j.state === 'online' }
}
const readReceipts = createReadReceipts({ now: createReceiptClock({ monotonicNow: () => performance.now(), wallNow: () => Date.now() }), random: () => crypto.randomBytes(32).toString('hex') })
/** Private lifecycle consumers are isolated individually; a new observer must never
 * preempt receipt or draft authority cleanup. Diagnostics contain no observer contents. */
function roomScopeObserverError(): void { try { log('[room] scope observer failed') } catch { /* Diagnostic failure cannot stop cleanup. */ } }
function scopeCleanup(consume: () => void): void { try { consume() } catch { roomScopeObserverError() } }
function getRoomScopes(): ReturnType<typeof createRoomScopeRegistry> {
  return roomScopes ??= createRoomScopeRegistry({ identity: sessionRoomIdentity, queryPane: scopeQueries.query, room: scopeRoom, changed: markRoomScopeDirty,
    onInvalidated: (oldStamp) => { scopeCleanup(() => readReceipts.dropScope(oldStamp)); scopeCleanup(() => reviewDraftStore.invalidateScope(oldStamp)); scopeCleanup(() => roomSendStore.invalidateScope(oldStamp)) },
    onRetired: (event) => {
      scopeCleanup(() => {
        if (event.kind === 'session') readReceipts.dropSession(event.sessionId)
        else if (event.kind === 'window') readReceipts.dropWindow(event.senderId)
        else readReceipts.dropAll()
      })
      scopeCleanup(() => reviewDraftStore.retire(event))
      scopeCleanup(() => reviewAdoptionStore.retire(event))
      scopeCleanup(() => roomSendStore.retire(event))
      scopeCleanup(() => retireRoomSendTargets(event))
    },
    onObserverError: roomScopeObserverError,
    selectionChanged: (wcId, change) => { const wc = webContents.fromId(wcId); if (wc && !wc.isDestroyed()) wc.send('room:scopeChanged', change) }
  })
}
/** Main-only entrypoint for B2/B3; ctx comes only from CapabilitySessions authentication. */
export const resolveRoomScope: ReturnType<typeof createRoomScopeRegistry>['resolveRoomScope'] = (ctx, purpose) => getRoomScopes().resolveRoomScope(ctx, purpose)
export const checkRoomScope: ReturnType<typeof createRoomScopeRegistry>['checkRoomScope'] = stamp => getRoomScopes().checkRoomScope(stamp)
export const resolvePaneScope: ReturnType<typeof createRoomScopeRegistry>['resolvePaneScope'] = (senderId, pane) => getRoomScopes().resolvePaneScope(senderId, pane)

/** Current main mirror only. A peer never borrows host authority even if a host object exists.
 * Missing/stale/unloaded mirrors fail closed; never fetch pages, archives, cards or local projects. */
function currentBoundTask(scope: HostScopeStamp): CurrentBoundTask {
  if (!ctx) return { ok: false, error: 'offline' }
  let snap: ReturnType<typeof host.tasks>
  let isHost = false
  if (scope.localActor === 'host') {
    const room = host.rooms().find(r => r.spaceId === scope.spaceId && !r.closed)
    if (!room) return { ok: false, error: 'not-found' }
    isHost = true; snap = host.tasks(scope.spaceId)
  } else {
    const entry = peers.entries().find(j => j.spaceId === scope.spaceId && j.peerId === scope.localActor)
    if (!entry || !entry.peers.some(p => p.id === entry.peerId)) return { ok: false, error: 'forbidden' }
    if (entry.gone) return { ok: false, error: 'stale' }
    if (entry.state !== 'online') return { ok: false, error: 'offline' }
    snap = peers.tasks(scope.spaceId)
  }
  if (!snap.ok || snap.gone) return { ok: false, error: 'not-found' }
  if (snap.stale || !snap.synced) return { ok: false, error: 'stale' }
  const task = snap.tasks.find(t => t.id === scope.taskId)
  return task ? { ok: true, task, viewer: { id: scope.localActor, isHost } } : { ok: false, error: 'not-found' }
}
/** Main-only source builder for independently resolved managed OR human pane scope.
 * This synchronous helper grants no authority, issues/checks no receipt, and fabricates no
 * CapabilityContext. Callers keep resolver/recheck and operation permissions in their chain. */
export function readBoundTaskSource(scope: HostScopeStamp): ReturnType<typeof prepareBoundTask> {
  const data = currentBoundTask(scope)
  return data.ok ? prepareBoundTask(data.task, data.viewer) : data
}
const roomSendStore = createRoomSendIntents({
  now: createReceiptClock({ monotonicNow: () => performance.now(), wallNow: () => Date.now() }), random: () => crypto.randomUUID(), resolve: resolvePaneScope,
  check: stamp => getRoomScopes().checkHostScope(stamp),
  source: (stamp, selection) => { const p = readBoundTaskSource(stamp); return p.ok ? roomSendSource(p.source, selection) : p },
  target: (sender, pane, stamp) => roomSendTarget(sender, pane, stamp, getRoomScopes().sessionForPane(stamp), identity => getRoomScopes().bindStartedPane(stamp, identity))
})
export const prepareRoomSend = roomSendStore.prepareRoomSend
export const decideRoomSend = roomSendStore.decideRoomSend
export const readRoomSendState = roomSendStore.readRoomSendState

const boundTaskReader = createAgentRead({ resolve: resolveRoomScope, checkScope: checkRoomScope, current: currentBoundTask, receipts: readReceipts })
/** Main-only consumers; no IPC/network/catalog entry in B2. */
export const readBoundTask: typeof boundTaskReader.readBoundTask = ctx => readWithRoomExposure({
  identity: () => ctx ? sessionRoomIdentity(ctx.agentSessionId!) : null,
  read: () => boundTaskReader.readBoundTask(ctx),
  check: result => boundTaskReader.checkBoundTaskResult(result),
  mark: markRoomTaskExposure
})
export const checkBoundReceipt = boundTaskReader.checkBoundReceipt

/** Canonical main task and actual current room role, never a ctx role or presumed collab.
 * This facade is private: it adds no task locator/body or membership endpoint. */
function currentReviewFacts(scope: HostScopeStamp): ReviewFacts {
  if (!scopeRoom(scope.spaceId)?.online) return { ok: false, error: 'offline' }
  const data = currentBoundTask(scope)
  if (!data.ok) return data
  let role: 'host' | 'collab' | 'viewer'
  if (data.viewer.isHost) role = 'host' // currentBoundTask already verified the actual local host room.
  else {
    const entry = peers.entries().find(j => j.spaceId === scope.spaceId && j.peerId === scope.localActor && !j.gone)
    const member = entry?.peers.find(p => p.id === entry.peerId)
    if (!member) return { ok: false, error: 'forbidden' }
    role = member.role
  }
  const prepared = readBoundTaskSource(scope)
  return prepared.ok ? { ok: true, task: data.task, me: { id: scope.localActor, role }, source: prepared.source } : prepared
}
const reviewDraftStore = createReviewDrafts({
  changed: change => emitRoomReviewDraft(change.sessionId, reviewDraftEvent(change)),
  identity: sessionRoomIdentity,
  resolveRoomScope: (ctx, purpose) => resolveRoomScope(ctx, purpose),
  resolvePaneScope: (senderId, pane) => resolvePaneScope(senderId, pane),
  checkScope: stamp => checkRoomScope(stamp),
  current: currentReviewFacts,
  checkBoundReceipt: (ctx, receipt) => checkBoundReceipt(ctx, receipt),
  random: () => crypto.randomUUID(), now: () => Date.now(),
  openEvidence: async (scope, ref): Promise<ReviewEvidenceResult> => {
    const data = currentBoundTask(scope)
    if (!data.ok) return data
    const prepared = readBoundTaskSource(scope)
    if (!prepared.ok) return prepared
    const base = prepared.source.base
    const refs = ref.from === 'brief' ? (!base.briefRedacted && base.brief !== null ? base.refs : []) : (!base.delivery?.redacted ? base.delivery?.refs : [])
    const target = refs?.[ref.index]
    if (!target) return { ok: false, error: 'not-found' }
    if (target.kind === 'card') {
      if (!validCardId(target.cardId)) return { ok: false, error: 'not-found' }
      // Existing main mirror, IDs ONLY. Never read/expand card body or accept model cardId.
      const cards = data.viewer.isHost ? host.cards(scope.spaceId) : peers.cards(scope.spaceId)
      if (!cards.ok || cards.stale || !cards.synced || !cards.cards.some(c => c.id === target.cardId)) return { ok: false, error: 'not-found' }
      return { ok: true, cardTarget: { kind: 'card', spaceId: scope.spaceId, cardId: target.cardId } }
    }
    if (target.kind !== 'link') return { ok: false, error: 'bad-input' }
    const resolved = resolveTaskLink(data.task, ref)
    if (!resolved.ok) return { ok: false, error: 'not-found' }
    try { await shell.openExternal(resolved.url); return { ok: true } } catch { return { ok: false, error: 'not-found' } }
  }
})
// Installed only after store construction: early room broadcasts cannot hit a TDZ.
refreshReviewDraftStatus = reviewDraftStore.refresh
// Main-only C1 interfaces. C2 supplies the independent shelf/event IPC, C3 the original dialog.
export const resolveReviewDraftScope = reviewDraftStore.resolveReviewDraftScope
export const checkReviewDraftScope = reviewDraftStore.checkReviewDraftScope
/** MAIN-only result permit; not a locator, receipt API, IPC or serialized field. */
export function checkRoomAgentResult(result: BoundTaskReadResult | ReviewDraftResult) {
  return result.ok && 'task' in result ? boundTaskReader.checkBoundTaskResult(result) : reviewDraftStore.checkLocalReviewDraftResult(result as ReviewDraftResult)
}
export const canCreateReviewDraft = reviewDraftStore.canCreateReviewDraft
export const createLocalReviewDraft = reviewDraftStore.createLocalReviewDraft
export const readLocalReviewDraft = reviewDraftStore.readLocalReviewDraft
export const listReviewDrafts = reviewDraftStore.listReviewDrafts
export const actLocalReviewDraft = reviewDraftStore.actLocalReviewDraft
export const prepareReviewAdoption = reviewDraftStore.prepareReviewAdoption
export const openReviewEvidence = reviewDraftStore.openReviewEvidence

/** MAIN-only frozen-attempt owner. Scope invalidation may allow read-only reconciliation,
 * never another actor/window/logical epoch or a replacement room incarnation. */
const adoptionOwnerRooms = new WeakMap<import('../../shared/roomAgent.ts').ScopeStamp, string>()
function adoptionOwner(scope: import('../../shared/roomAgent.ts').ScopeStamp, senderId: number): boolean {
  const identity = sessionRoomIdentity(scope.sessionId)
  if (!identity || identity.senderId !== senderId || scope.senderId !== senderId || identity.sessionEpoch !== scope.sessionEpoch || identity.agentLeafId !== scope.agentLeafId || identity.agentNodeId !== scope.agentNodeId) return false
  const room = scopeRoom(scope.spaceId)
  if (!room || room.localActor !== scope.localActor) return false
  const incarnation = scope.localActor === 'host'
    ? host.rooms().filter(r => r.spaceId === scope.spaceId && !r.closed).map(r => [r.roomId, r.epoch])
    : peers.entries().filter(j => j.spaceId === scope.spaceId && !j.gone && j.peerId === scope.localActor).map(j => [peers.scopeIdentity(scope.spaceId), j.tunnelId, j.roomId, j.peerId, j.joinedAt])
  const key = JSON.stringify(incarnation)
  const original = adoptionOwnerRooms.get(scope)
  if (original !== undefined) return key === original
  adoptionOwnerRooms.set(scope, key); return true
}
const reviewAdoptionStore = createReviewAdoption({
  prepare: (senderId, draftId) => prepareReviewAdoption(senderId, draftId),
  check: prepared => {
    if (prepared.scope.localActor !== 'host' && (peers.entries().find(j => j.spaceId === prepared.scope.spaceId && j.peerId === prepared.scope.localActor)?.taskCaps ?? 1) < 3) return { ok: false, error: 'forbidden' }
    return reviewDraftStore.checkReviewAdoption(prepared)
  },
  owner: adoptionOwner,
  stale: prepared => reviewDraftStore.invalidateReviewAdoption(prepared),
  send: (scope, msg) => scope.localActor === 'host' ? host.taskReviewAdoption(scope.spaceId, msg) : peers.taskReviewAdoption(scope.spaceId, msg),
  lookup: (scope, ref) => scope.localActor === 'host' ? host.taskAttempt(scope.spaceId, ref) : peers.taskAttempt(scope.spaceId, ref)
})

// 本机卡片位置侧文件（只存位置不存内容），500ms 去抖落盘，退出前 flush
const layoutFile = (): string => path.join(app.getPath('userData'), 'teamspace-layout.json')
let layout: LayoutMap | null = null
let layoutTimer: NodeJS.Timeout | null = null
const getLayout = (): LayoutMap => (layout ??= loadLayout(layoutFile()))
function flushLayout(): void {
  if (layoutTimer) { clearTimeout(layoutTimer); layoutTimer = null }
  if (layout === null) return
  try { saveLayout(layoutFile(), layout) } catch (e) { log('[room] 位置文件落盘失败：' + (e instanceof Error ? e.message : 'unknown')) }
}
function scheduleSaveLayout(): void {
  if (layoutTimer) clearTimeout(layoutTimer)
  layoutTimer = setTimeout(flushLayout, 500)
}
const isPosMap = (v: unknown): v is Record<string, Pos> => !!v && typeof v === 'object' && !Array.isArray(v)
/** 房间状态变化后对账：位置只留给仍存在的房主房间 / 未失效的参与者条目 */
function reconcileLayoutNow(): void {
  const alive = aliveSpaceIds({ rooms: host.rooms(), unreadable: host.unreadableSpaceIds(), joined: peers.entries(), peersLoaded: peers.loaded() })
  if (!alive) return
  const next = reconcileLayout(getLayout(), alive)
  if (next !== layout) { layout = next; scheduleSaveLayout() }
}
const hostHas = (spaceId: unknown): boolean => typeof spaceId === 'string' && host.rooms().some((r) => r.spaceId === spaceId && !r.closed)

/** 给 phone/index.ts 的 hooks.room 用（同一个 host、同一个 hooks 对象） */
export const roomHandle = (req: RoomReq): Promise<RoomRes> => host.handle(req)

/** 启动时恢复已加入的房间轮询（registerRoomHandlers 里调） */
export function startRoomPeers(): void { peers.start() }
export function stopRoomPeers(): void { peers.stop() }

function statusNow(): RoomStatus {
  try { reconcileLayoutNow() } catch (e) { log('[room] 位置对账失败：' + (e instanceof Error ? e.message : 'unknown')) }
  const s = buildStatus({ rooms: host.rooms(), tunnelOnline: ctx!.tunnelOnline(), joined: peers.entries(), now: Date.now() })
  return { ...s, joining: peers.joining(), lastJoin: peers.lastJoin() }
}

// 助理读卡片：房主 = 房间卡片；参与者 = 本机副本（掉线时 stale 仍给最后内容，和界面一致）
function assistantCardsOf(spaceId: string): { cards: readonly Card[]; stale: boolean } {
  const r = hostHas(spaceId) ? host.cards(spaceId) : peers.cards(spaceId)
  return r.ok ? { cards: r.cards, stale: r.stale === true } : { cards: [], stale: false }
}

/** 助理 team_read / <team-spaces> 用：主进程房间状态的只读白名单视图（拼装在 roomAssistantState.ts，不含任何令牌 / 邀请 / 路径） */
export function teamStateForAssistant(): TeamStateInput {
  if (!ctx) return { spaces: [] }
  return assembleTeamState({ rooms: host.rooms(), joined: peers.entries(), tunnelOnline: ctx.tunnelOnline(), now: Date.now(), selfName: '我', cardsOf: assistantCardsOf }) // i18n-allow: 发给 AI 的原文
}

const globalEditSenders = new Set<number>()
export function registerRoomHandlers(c: RoomCtx): void {
  ctx = c
  onSendGlobalsInvalidated(() => {
    for (const w of BrowserWindow.getAllWindows()) {
      try { if (!w.isDestroyed()) w.webContents.send('room:sendGlobalsInvalidated') } catch { /* One closing window must not prevent other windows revoking. */ }
    }
  })
  const scopes = getRoomScopes()
  setRoomLifecycleSink({ session: (id, identity) => { scopes.dropSession(id, identity); if (identity) scopeQueries.dropLeaf(identity.senderId, identity.agentLeafId) }, window: (wcId) => { scopes.dropWindow(wcId); scopeQueries.dropWindow(wcId) }, all: () => { scopes.dropAll(); scopeQueries.dropAll() } })
  // Desktop human-only APIs. Ownership comes from the actual sender, never an argument.
  guardedHandle('room:prepareSend', (e, pane: unknown, selection: unknown) => isPaneRef(pane) && isHostTaskSelection(selection) ? prepareRoomSend(e.sender.id, pane, selection) : { ok: false, error: 'bad-input' })
  guardedHandle('room:decideSend', (e, intentId: unknown, decision: unknown) => typeof intentId === 'string' && intentId.length <= 64 && (decision === 'send' || decision === 'cancel') ? decideRoomSend(e.sender.id, intentId, decision) : { ok: false, error: 'bad-input' })
  guardedHandle('room:readSend', (e, intentId: unknown) => typeof intentId === 'string' && intentId.length <= 64 ? readRoomSendState(e.sender.id, intentId) : { ok: false, error: 'bad-input' })
  guardedHandle('room:prepareSendStart', async (e, pane: unknown, params: unknown) => {
    if (!isPaneRef(pane)) return { ok: false, error: 'bad-input' }
    // 这段对话的工作副本可能被自动清理收走了：先放回来，放不回来的话下面校验目录时自己会拒
    const cwd = (params as { cwd?: unknown } | null)?.cwd
    if (typeof cwd === 'string') await workingCopyReady(cwd)
    if (sendGlobalsPending()) return { ok: false, error: 'stale' }
    const generation = sendGlobalsGeneration()
    const result = await resolvePaneScope(e.sender.id, pane)
    if (sendGlobalsPending() || generation !== sendGlobalsGeneration()) return { ok: false, error: 'stale' }
    if (!result.ok) return result
    if (!scopes.checkHostScope(result.stamp).ok) return { ok: false, error: 'stale' }
    return prepareRoomSendStart(e.sender.id, pane, result.stamp, params)
  })
  guardedHandle('room:beginSendGlobalsEdit', e => {
    if (!globalEditSenders.has(e.sender.id)) {
      const id = e.sender.id
      globalEditSenders.add(id)
      e.sender.once('destroyed', () => { globalEditSenders.delete(id); dropSendGlobalsEdits(id) })
    }
    return beginSendGlobalsEdit(e.sender.id)
  })
  guardedHandle('room:finishSendGlobalsEdit', (e, token: unknown) => typeof token === 'string' && token.length <= 64 ? finishSendGlobalsEdit(e.sender.id, token) : { ok: false, error: 'bad-input' })
  guardedHandle('room:invalidateSendGlobals', () => { invalidateSendGlobals(); return { ok: true } })
  guardedHandle('room:invalidateSendConfig', (e, pane: unknown) => { if (!isPaneRef(pane)) return { ok: false, error: 'bad-input' }; invalidateRoomSendConfig(e.sender.id, pane); return { ok: true } })
  guardedHandle('room:listReviewDrafts', (e, sessionId: unknown) => typeof sessionId === 'string' && sessionId.length <= 100 ? listReviewDrafts(e.sender.id, sessionId) : { ok: false, error: 'bad-input' })
  guardedHandle('room:reviewDraftAction', (e, draftId: unknown, action: unknown) => typeof draftId === 'string' && draftId.length <= 64 && (action === 'open' || action === 'discard') ? actLocalReviewDraft(e.sender.id, draftId, action) : { ok: false, error: 'bad-input' })
  guardedHandle('room:reviewDraftEvidence', (e, draftId: unknown, index: unknown) => typeof draftId === 'string' && draftId.length <= 64 && Number.isInteger(index) && (index as number) >= 0 && (index as number) <= 9 ? openReviewEvidence(e.sender.id, draftId, index as number) : { ok: false, error: 'bad-input' })
  guardedHandle('room:scopeSelect', (e, request: unknown, requestId: unknown) => isScopeSelection(request) && typeof requestId === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(requestId) ? scopes.select(e.sender.id, request, requestId) : { ok: false, error: 'bad-input' })
  guardedOn('room:scopeRevoke', (e, pane: unknown) => { if (isPaneRef(pane)) { scopes.revokeForLeaf(e.sender.id, pane.agentLeafId); scopeQueries.dropLeaf(e.sender.id, pane.agentLeafId) } })
  guardedOn('room:scopeReply', (e, reply: unknown) => { scopeQueries.reply(e.sender.id, reply) })
  try { startRoomPeers() } catch (e) { log('[room] 恢复已加入房间失败：' + (e instanceof Error ? e.message : 'unknown')) }
  app.on('will-quit', stopRoomPeers)
  app.on('will-quit', flushLayout)

  guardedHandle('room:status', () => statusNow())
  guardedHandle('room:profileGet', () => profile.get())
  guardedHandle('room:profileSet', (_e, nick: unknown) => profile.set(nick))
  // 房主（第一个参数都是 spaceId，非法 → bad-args）
  // 内测阶段数量上限：渲染层已经拦过一次（spacesSlice.createTeamSpace），这里是兜底 —— 防止绕开 UI 直接调 IPC。
  // 渲染层调用这个 IPC 之前已经把这次要建的那个 space 落盘了（createSpace 先于 room.create），
  // 统计时要把它排除掉，否则「刚建的这 1 个」会把自己算进「已有」，导致第一个团队空间都建不成
  guardedHandle('room:create', (_e, spaceId: unknown, name: unknown) =>
    hostTeamSpaceCount(loadSpaces().filter((s) => s.id !== spaceId)) >= TEAM_SPACE_HOST_LIMIT ? { ok: false, error: 'limit' } : host.create(spaceId, name))
  guardedHandle('room:invite', (_e, spaceId: unknown) => host.invite(spaceId))
  guardedHandle('room:approve', (_e, spaceId: unknown, reqId: unknown, role: unknown) => host.approve(spaceId, reqId, role))
  guardedHandle('room:reject', (_e, spaceId: unknown, reqId: unknown) => host.reject(spaceId, reqId))
  guardedHandle('room:revoke', (_e, spaceId: unknown, peerId: unknown) => host.revoke(spaceId, peerId))
  guardedHandle('room:setRole', (_e, spaceId: unknown, peerId: unknown, role: unknown) => host.setRole(spaceId, peerId, role))
  guardedHandle('room:close', (_e, spaceId: unknown) => host.close(spaceId))
  // 参与者
  guardedHandle('room:join', (_e, url: unknown, myName: unknown) => peers.join(url, myName))
  guardedHandle('room:bindSpace', (_e, tunnelId: unknown, spaceId: unknown) => peers.bindSpace(tunnelId, spaceId))
  guardedHandle('room:leave', (_e, tunnelId: unknown) => peers.leave(tunnelId))
  // 卡片：先看本机是不是该空间的房主，再走参与者
  guardedHandle('room:cards', (_e, spaceId: unknown) => (hostHas(spaceId) ? host.cards(spaceId) : peers.cards(spaceId)))
  guardedHandle('room:cardPublish', (_e, spaceId: unknown, input: unknown) => (hostHas(spaceId) ? host.cardPublish(spaceId, input) : peers.cardPublish(spaceId, input)))
  guardedHandle('room:cardUpdate', (_e, spaceId: unknown, id: unknown, patch: unknown) => (hostHas(spaceId) ? host.cardUpdate(spaceId, id, patch) : peers.cardUpdate(spaceId, id, patch)))
  guardedHandle('room:cardRemove', (_e, spaceId: unknown, id: unknown) => (hostHas(spaceId) ? host.cardRemove(spaceId, id) : peers.cardRemove(spaceId, id)))
  // 任务：同样先看本机是不是该空间的房主，再走参与者；host / peers 校验 v3 / 本机 via，错误 index 原样过 IPC。
  // taskAttempt 仅是 main 内部方法（后续可信采纳核对用），不对 renderer 注册通用查询口。
  guardedHandle('room:tasks', (_e, spaceId: unknown) => (hostHas(spaceId) ? host.tasks(spaceId) : peers.tasks(spaceId)))
  guardedHandle('room:taskOp', async (e, spaceId: unknown, msg: unknown, adoption?: unknown) => {
    if (adoption !== undefined) {
      const result = await reviewAdoptionStore.taskOp(e.sender.id, spaceId, msg, adoption)
      reviewDraftStore.refresh()
      return reviewAdoptionStore.checkResult(result) ? result : { ok: false, error: 'adoption-stale' }
    }
    return hostHas(spaceId) ? host.taskOp(spaceId, msg) : peers.taskOp(spaceId, msg)
  })
  guardedHandle('room:tasksPage', (_e, spaceId: unknown, before: unknown) => (hostHas(spaceId) ? host.tasksPage(spaceId, before) : peers.tasksPage(spaceId, before)))
  // 「去验收」打开交付里的链接：渲染层只给 (空间, 任务, 第几个)，URL 由主进程从本机任务数据里取并再校验一次（https / 无口令 / 无敏感查询键 / 无协作标记）。
  // 不走 shell:openExternal（它连 http 也放行，D89）。同一空间只走一条路径：房主读 host.tasks（全文），参与者只读 peers.tasks 镜像（服务端已按观看者过滤）。
  // 看不到的内容（说明对第三方为 null、被房主撤回）一律 not-found
  guardedHandle('room:taskOpenLink', async (_e, spaceId: unknown, taskId: unknown, where: unknown) => {
    const a = parseTaskLinkArgs(spaceId, taskId, where)
    if (!a) return { ok: false, error: 'bad-args' }
    const snap = hostHas(a.spaceId) ? host.tasks(a.spaceId) : peers.tasks(a.spaceId)
    if (!snap.ok) return { ok: false, error: snap.error }
    const r = resolveTaskLink(snap.tasks.find((t) => t.id === a.taskId), a.where)
    if (!r.ok) return r
    try { await shell.openExternal(r.url); return { ok: true } } catch { return { ok: false, error: 'open-failed' } }
  })
  // 房主关闭房间前导出工作记录（Markdown，用户在系统保存对话框里选位置，渲染层不传路径）。账本随房间删除，所以必须在「关闭」之前；只有房主能导出（账本在他机器上）
  guardedHandle('room:tasksExport', (_e, spaceId: unknown) => {
    const sid = parseSpaceId(spaceId)
    if (sid === null) return { ok: false, error: 'bad-args' }
    const lang = currentLangValue()
    return runWorkRecordExport({
      isHost: () => hostHas(sid),
      tasksAll: () => host.tasksAll(sid),
      render: (all) => renderWorkRecord({ roomName: all.roomName, exportedAt: Date.now(), lang, t: (k, p) => translate(lang, k, p), tasks: all.tasks, skipped: all.skipped }),
      pick: async (roomName) => {
        const win = mainWindow() ?? undefined
        const opts = { defaultPath: path.join(app.getPath('documents'), exportFileName(roomName, translate(lang, 'teamTasks.export.fileTag'), new Date())), filters: [{ name: 'Markdown', extensions: ['md'] }] }
        const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        return r.canceled || !r.filePath ? null : r.filePath
      },
      write: (p, md) => fs.promises.writeFile(p, md, 'utf8'),
      log
    })
  })
  // 项目引用的 git 只读信息（remote / branch / commit）；路径只在主进程里用，不回传
  guardedHandle('room:projectRef', (_e, dir: unknown) => (typeof dir === 'string' && dir.length < 1024 ? readProjectRef(dir) : {}))
  // 项目引用卡片上的「拉取到本地」：在本机项目里找 remote 匹配的那一个，只对它跑 git fetch origin <branch>
  guardedHandle('room:projectRefFetch', (_e, remote: unknown, branch: unknown) =>
    typeof remote === 'string' && typeof branch === 'string' && remote.length < 1024 && branch.length < 256
      ? fetchProjectRef(remote, branch, loadProjects().map((p) => p.path))
      : { ok: false, error: 'bad-input' })
  guardedHandle('room:layoutGet', () => getLayout())
  guardedHandle('room:layoutPut', (_e, spaceId: unknown, pos: unknown) => {
    layout = putPositions(getLayout(), String(spaceId), isPosMap(pos) ? pos : {}); scheduleSaveLayout(); return { ok: true }
  })
  guardedHandle('room:layoutPrune', (_e, spaceId: unknown, alive: unknown) => {
    layout = pruneSpace(getLayout(), String(spaceId), Array.isArray(alive) ? alive.filter((x): x is string => typeof x === 'string') : []); scheduleSaveLayout(); return { ok: true }
  })
}
