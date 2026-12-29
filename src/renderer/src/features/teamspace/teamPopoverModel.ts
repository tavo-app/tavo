// 团队面板 / 批准弹窗 / 加入弹窗的纯逻辑：菜单项、名额圆、提示行、状态行、确认框文案键、错误码映射、复制状态机、加入阶段。
// 纯函数，无 react / electron / DOM；只给 i18n 键（文案在 dict/teamspace.*.ts），node --test 直接跑。
import type { teamspaceZh } from '../../../../shared/i18n/dict/teamspace.zh.ts'
import type { RoomErrorCode, RoomStatus } from '../../../../shared/roomStatus.ts'
import type { Space } from '../../../../shared/spaces.ts'
import type { MemberRole, MemberView, TeamView } from './teamViewModel.ts'

export type TeamKey = keyof typeof teamspaceZh

/** 权限的界面叫法：房主 / 可编辑 / 仅查看（代码里仍是 host / collab / viewer） */
export const ROLE_LABEL_KEY: Record<MemberRole, TeamKey> = {
  host: 'teamspace.role.host',
  collab: 'teamspace.role.collab',
  viewer: 'teamspace.role.viewer'
}

/** 视图失效（被移出 / 房间关闭）：一切管理动作都收起来 */
export const isGone = (v: TeamView): boolean => v.statusKey === 'revoked' || v.statusKey === 'closed'

/** 房主能不能管这一行：只有房主视角、房间没关、对方不是房主 */
export function canManage(v: TeamView, m: MemberView): boolean {
  return v.side === 'host' && !isGone(v) && m.role !== 'host' && !m.you
}

export type RoleMenuItem =
  | { kind: 'role'; role: 'collab' | 'viewer'; labelKey: TeamKey; checked: boolean }
  | { kind: 'sep' }
  | { kind: 'revoke'; labelKey: TeamKey }

/** 成员行右侧的权限下拉：房主对参与者 = [可编辑 / 仅查看 / 分隔 / 移出团队…]；房主行、参与者视角 → 没有菜单（空数组） */
export function roleMenuItems(v: TeamView, m: MemberView): RoleMenuItem[] {
  if (!canManage(v, m)) return []
  return [
    { kind: 'role', role: 'collab', labelKey: ROLE_LABEL_KEY.collab, checked: m.role === 'collab' },
    { kind: 'role', role: 'viewer', labelKey: ROLE_LABEL_KEY.viewer, checked: m.role === 'viewer' },
    { kind: 'sep' },
    { kind: 'revoke', labelKey: 'teamspace.menu.revoke' }
  ]
}

export type HeadMenuItem = { kind: 'close' | 'leave'; labelKey: TeamKey }
/** 头部「⋯」：房主 = 关闭团队…；参与者 = 退出团队…（已失效的参与者只剩「移除空间」，走提示行，不进这里） */
export function headMenuItems(v: TeamView): HeadMenuItem[] {
  if (v.side === 'host') return v.statusKey === 'closed' ? [] : [{ kind: 'close', labelKey: 'teamspace.menu.close' }]
  return isGone(v) ? [] : [{ kind: 'leave', labelKey: 'teamspace.menu.leave' }]
}

/** 剩余名额虚线圆：只在房主视角、房间可用时画；0 个就不画那一行 */
export function freeSlotCircles(v: TeamView): number[] {
  if (v.side !== 'host' || isGone(v)) return []
  return Array.from({ length: Math.max(0, Math.floor(v.freeSlots)) }, (_, i) => i)
}

/** 邀请链接行：只有房主、房间没关 */
export const showInviteRow = (v: TeamView): boolean => v.side === 'host' && !isGone(v)

export type NoteAction = 'settings' | 'remove' | null
export interface NoteRow { key: TeamKey; action: NoteAction }
/** 面板顶部的提示行（每次最多一条）：隧道未开 → 去设置；被移出 / 关闭 → 移除空间；房主离线 → 只提示（自动重连）。
 *  视图为空（状态里没有这间房）**不一定是没了**：读盘失败（store-unreadable）、新建空间后房间还没建好、状态还没拉到，
 *  都会短暂地找不到 —— 这时只给一条软提示，不给「移除空间」。只有确定没了（本机刚退出成功 left）才给移除。 */
/** 提示行的 Notice 语气（2026-11-04 卡片审计 批 1）：本机已退出 / 暂时读不到只是状态 → muted；隧道未开 / 被移出 / 关闭 / 房主离线要人留意 → warn */
export const noteToneOf = (key: TeamKey): 'warn' | 'muted' =>
  key === 'teamspace.note.gone' || key === 'teamspace.note.missing' ? 'muted' : 'warn'

export function noteOf(v: TeamView | null, ctx: { loaded: boolean; left?: boolean } = { loaded: true }): NoteRow | null {
  if (!v) {
    if (!ctx.loaded) return null
    return ctx.left ? { key: 'teamspace.note.gone', action: 'remove' } : { key: 'teamspace.note.missing', action: null }
  }
  switch (v.statusKey) {
    case 'tunnel-off': return { key: 'teamspace.note.tunnelOff', action: 'settings' }
    case 'revoked': return { key: 'teamspace.note.revoked', action: 'remove' }
    // 房主自己关掉的房间：空间仍是团队空间（Task 8 的删除流程会先关房再删），这里只给移除空间
    case 'closed': return { key: 'teamspace.note.closed', action: 'remove' }
    case 'host-offline': return { key: 'teamspace.note.hostOffline', action: null }
    default: return null
  }
}

/** 头部状态行：「3 人在线 · 你是房主」/ 隧道未开启 / 房主离线 / 已失效 */
export function statusLineOf(v: TeamView | null): { key: TeamKey; params?: Record<string, number> } {
  if (!v || isGone(v)) return { key: 'teamspace.line.gone' }
  if (v.statusKey === 'tunnel-off') return { key: 'teamspace.line.tunnelOff' }
  if (v.statusKey === 'host-offline') return { key: 'teamspace.line.hostOffline' }
  return { key: v.side === 'host' ? 'teamspace.line.onlineHost' : 'teamspace.line.onlinePeer', params: { n: v.onlineCount } }
}

/** 头像叠：最多 max 个实心头像 + 「+N」；有待批时多一个虚线「？」（只在房主侧，teamViewOf 已保证） */
export function stackOf(v: TeamView, max = 3): { shown: MemberView[]; more: number; ask: boolean } {
  const shown = v.members.slice(0, max)
  return { shown, more: v.members.length - shown.length, ask: !!v.pending }
}

// ── 确认框（所有破坏性操作）────────────────────────────────────
export type ConfirmKind = 'revoke' | 'close' | 'leave' | 'remove'
export interface ConfirmText { titleKey: TeamKey; msgKey: TeamKey; okKey: TeamKey }
const CONFIRM: Record<ConfirmKind, ConfirmText> = {
  revoke: { titleKey: 'teamspace.confirm.revokeTitle', msgKey: 'teamspace.confirm.revokeMsg', okKey: 'teamspace.confirm.revokeOk' },
  close: { titleKey: 'teamspace.confirm.closeTitle', msgKey: 'teamspace.confirm.closeMsg', okKey: 'teamspace.confirm.closeOk' },
  leave: { titleKey: 'teamspace.confirm.leaveTitle', msgKey: 'teamspace.confirm.leaveMsg', okKey: 'teamspace.confirm.leaveOk' },
  remove: { titleKey: 'teamspace.confirm.removeTitle', msgKey: 'teamspace.confirm.removeMsg', okKey: 'teamspace.confirm.removeOk' }
}
export const confirmTextOf = (k: ConfirmKind): ConfirmText => CONFIRM[k]

// ── 错误码 → 文案 ────────────────────────────────────────────
export type ErrAction = 'retry' | 'none'
export interface ErrInfo { key: TeamKey; action: ErrAction }
/** room:* 的全部错误码。Record 让 tsc 在 RoomErrorCode 新增成员时直接报错；测试再按字面量清单逐个核对。 */
export const ROOM_ERROR_INFO: Record<RoomErrorCode, ErrInfo> = {
  'bad-args': { key: 'teamspace.err.badArgs', action: 'none' },
  'tunnel-off': { key: 'teamspace.err.tunnelOff', action: 'none' },
  'store-unreadable': { key: 'teamspace.err.storeUnreadable', action: 'retry' },
  'store-error': { key: 'teamspace.err.storeError', action: 'retry' },
  exists: { key: 'teamspace.err.exists', action: 'none' },
  'no-room': { key: 'teamspace.err.noRoom', action: 'none' },
  closed: { key: 'teamspace.err.closed', action: 'none' },
  stale: { key: 'teamspace.err.stale', action: 'none' },
  full: { key: 'teamspace.err.full', action: 'none' },
  'already-joined': { key: 'teamspace.err.alreadyJoined', action: 'none' },
  'bad-invite': { key: 'teamspace.err.badInvite', action: 'none' },
  'bad-name': { key: 'teamspace.err.badName', action: 'none' },
  'host-offline': { key: 'teamspace.err.hostOffline', action: 'retry' },
  'pin-mismatch': { key: 'teamspace.err.pinMismatch', action: 'none' },
  'join-failed': { key: 'teamspace.err.joinFailed', action: 'retry' },
  timeout: { key: 'teamspace.err.timeout', action: 'retry' },
  'sas-mismatch': { key: 'teamspace.err.sasMismatch', action: 'none' },
  limit: { key: 'teamspace.new.limitHint', action: 'none' }
}
export const UNKNOWN_ERROR: ErrInfo = { key: 'teamspace.err.unknown', action: 'retry' }
/** 主进程回的错误码 → 一句人话；未知码 / 抛异常走兜底，界面上绝不露原始码 */
export function errorInfo(code: string | undefined | null): ErrInfo {
  return code && Object.prototype.hasOwnProperty.call(ROOM_ERROR_INFO, code) ? ROOM_ERROR_INFO[code as RoomErrorCode] : UNKNOWN_ERROR
}
/** 批准 / 拒绝失败：stale / closed 一律「这一单已失效」，其余照常映射（full = 房间已满） */
export function approveErrorKey(code: string | undefined | null): TeamKey {
  return code === 'stale' || code === 'closed' ? 'teamspace.approve.gone' : errorInfo(code).key
}

// ── 批准弹窗：钉住打开时的 reqId ──────────────────────────────
export type ApproveState = { kind: 'live'; req: { reqId: string; name: string; sas: string; at: number } } | { kind: 'gone' }
/** 钉住的那一单还在待批里 → live；不在了（过期 / 别处处理 / 房间关了）→ gone（弹窗就地显示「已失效」，不自动关、不换单） */
export function approveStateOf(st: RoomStatus | null, spaceId: string, reqId: string): ApproveState {
  const h = st?.hosts.find((x) => x.spaceId === spaceId)
  const req = h && !h.room.closed ? h.pending.find((p) => p.reqId === reqId) : undefined
  return req ? { kind: 'live', req } : { kind: 'gone' }
}

/** 安全码 6 位拆成 3 + 3 两组瓦片 */
export function sasGroups(sas: string): [string[], string[]] {
  const c = Array.from(String(sas ?? ''))
  return [c.slice(0, 3), c.slice(3, 6)]
}

// ── 邀请链接复制：idle → busy → copied（1.8 秒后 ready）/ clipFail（剪贴板写不进，留着链接让人手动选）/ error ──
export const COPIED_MS = 1800
export type CopyState =
  | { s: 'idle' }
  | { s: 'busy' }
  | { s: 'copied'; url: string }
  | { s: 'ready'; url: string }
  | { s: 'clipFail'; url: string }
  | { s: 'error'; code: string | undefined }
export type CopyEvent =
  | { e: 'start' }
  | { e: 'inviteFail'; code: string | undefined }
  /** 邀请已生成，ok = 剪贴板写入是否成功 */
  | { e: 'clip'; url: string; ok: boolean }
  | { e: 'expire' }
  /** 有人加入 / 房间变了：单次邀请作废，回到初始 */
  | { e: 'reset' }
  /** 面板关闭 / 卸载：链接（邀请密钥）不留在内存状态里 */
  | { e: 'close' }
export function copyStep(st: CopyState, ev: CopyEvent): CopyState {
  switch (ev.e) {
    // 生成中再点不重复发请求
    case 'start': return st.s === 'busy' ? st : { s: 'busy' }
    // 结果只在 busy 时收：面板关掉 / reset 之后迟到的回包丢掉
    case 'inviteFail': return st.s === 'busy' ? { s: 'error', code: ev.code } : st
    case 'clip': return st.s === 'busy' ? (ev.ok ? { s: 'copied', url: ev.url } : { s: 'clipFail', url: ev.url }) : st
    // 「已复制」1.8 秒后回到按钮原样，但链接留着（ready）：再点只重新复制同一条，不再生成新邀请
    case 'expire': return st.s === 'copied' ? { s: 'ready', url: st.url } : st
    case 'reset':
    case 'close': return { s: 'idle' }
  }
}
/** 剪贴板失败时的兜底：**只在 clipFail 状态**返回链接，让界面放进只读输入框给人手动复制。
 *  这是登记过的例外（Task 7 评审 I3）：链接含邀请密钥，用户刚点了复制，摆出来与进剪贴板同等暴露；
 *  其余任何状态都不进 DOM，也绝不放进 title / aria-label / data-* / console。 */
export const clipFallbackUrl = (st: CopyState): string | null => (st.s === 'clipFail' ? st.url : null)
/** 当前已生成的链接（再点复制时直接用它） */
export const inviteUrlOf = (st: CopyState): string | null => (st.s === 'copied' || st.s === 'clipFail' || st.s === 'ready' ? st.url : null)
/** 链接已经生成过 → 小字改成「24 小时有效 · 单次使用」 */
export const inviteMade = (st: CopyState): boolean => inviteUrlOf(st) !== null

// ── 加入弹窗 ────────────────────────────────────────────────
export type JoinPhase =
  | { p: 'waiting' }
  | { p: 'done'; result: 'approved' | 'rejected' | 'timeout' }
/** 已经拿到安全码之后（tunnelId 来自 room:join 的返回）：joining 里还有这间 → 等待中；没有了且 lastJoin 是本次之后的 → 结果；
 *  都没有（状态还没刷新到）→ 仍按等待显示。startedAt 用本机时钟，留 1 秒余量（主进程同机同钟）。 */
export function joinPhaseOf(st: RoomStatus | null, tunnelId: string, startedAt: number): JoinPhase {
  if (st?.joining.some((x) => x.tunnelId === tunnelId)) return { p: 'waiting' }
  const lj = st?.lastJoin
  if (lj && lj.at >= startedAt - 1000) return { p: 'done', result: lj.result }
  return { p: 'waiting' }
}

// ── 新成员入场动效：渲染时认出、再保留 FRESH_MS（期间的重渲染不截断动画） ──
export const FRESH_MS = 1000
/** ids 里不在 seen 中的（保持顺序、去重） */
export function newIdsOf(seen: ReadonlySet<string>, ids: readonly string[]): string[] {
  const out: string[] = []
  for (const id of ids) if (!seen.has(id) && !out.includes(id)) out.push(id)
  return out
}

// ── 键盘：菜单 / 单选组的 roving 焦点 ───────────────────────────
export type RovingAxis = 'vertical' | 'horizontal' | 'both'
/** 方向键 / Home / End → 新下标（循环）；不是导航键返回 null。cur = -1（还没焦点）时 下 → 0、上 → 末尾 */
export function rovingIndex(cur: number, n: number, key: string, axis: RovingAxis = 'vertical'): number | null {
  if (n <= 0) return null
  const next = (axis !== 'horizontal' && key === 'ArrowDown') || (axis !== 'vertical' && key === 'ArrowRight')
  const prev = (axis !== 'horizontal' && key === 'ArrowUp') || (axis !== 'vertical' && key === 'ArrowLeft')
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  if (next) return cur < 0 ? 0 : (cur + 1) % n
  if (prev) return cur < 0 ? n - 1 : (cur - 1 + n) % n
  return null
}
export const JOIN_RESULT_KEY: Record<'approved' | 'rejected' | 'timeout', TeamKey> = {
  approved: 'teamspace.join.approved',
  rejected: 'teamspace.join.rejected',
  timeout: 'teamspace.join.timeout'
}

/** 参与者侧这间房的键（= 房主的 tunnelId）：退出团队用。先按空间绑定找，再按 team.key */
export function peerRoomKey(space: Space | undefined, st: RoomStatus | null): string | null {
  if (!space || !st || space.team?.role !== 'peer') return null
  const j = st.joined.find((x) => x.spaceId === space.id) ?? (space.team.key ? st.joined.find((x) => x.tunnelId === space.team!.key) : undefined)
  return j?.tunnelId ?? space.team.key ?? null
}
