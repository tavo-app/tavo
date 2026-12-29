// 团队空间与「空间列表」之间的纯逻辑：删除前要做哪个房间操作、参与者空间对账（建 / 绑）、关闭团队后变回普通空间、
// 新建团队空间时 room.create 失败要不要回滚、标题栏头像叠在状态没到时的占位视图。
// 纯函数，无 react / electron / DOM；store（spacesSlice）与组件调用它们，node --test 直接跑。
import { isTeamSpace, nameProblem, type Space } from '../../../../shared/spaces.ts'
import type { RoomErrorCode } from '../../../../shared/roomStatus.ts'
import { HOST_SELF_ID, type TeamView } from './teamViewModel.ts'

/** 删除团队空间前必须先成功的那一个房间操作：房主 = 关闭自己的房间（按空间 id）；参与者 = 退出对方房间（按 team.key = 房主 tunnelId）。
 *  普通空间、没有 key 的参与者空间（没有可退的房间）→ null（直接删）。 */
export function planDeleteTeamSpace(space: Space | undefined | null): { call: 'close' | 'leave'; arg: string } | null {
  if (!isTeamSpace(space)) return null
  if (space.team.role === 'host') return { call: 'close', arg: space.id }
  return space.team.key ? { call: 'leave', arg: space.team.key } : null
}

/** 房间操作的结果能不能接着删空间：成功，或 no-room（本来就没有开着的房间） */
export const roomOpAllowsDelete = (res: { ok: boolean; error?: RoomErrorCode | string } | null | undefined): boolean =>
  !!res && (res.ok || res.error === 'no-room')

/** 关闭团队后：空间本身保留、变回普通空间 —— 去掉 kind / team，其余字段（名字、颜色、默认视图…）原样 */
export function convertTeamToPlain(space: Space): Space {
  const { kind: _k, team: _t, ...rest } = space
  return rest
}

/** 新建团队空间：先建空间再 room.create；失败（或抛异常 = null）一律回滚刚建的空间。
 *  主进程的 room:create 隧道关着也照样建房（tunnel-off 只在 room:invite 返回；面板按 hosts[].tunnelOnline=false 提示「去设置」），
 *  所以 create 现在不会回 tunnel-off；这一支只是保留下来的映射（留空间、不回滚）。 */
export function teamCreateOutcome(res: { ok: boolean; error?: RoomErrorCode | string } | null | undefined): 'ok' | 'tunnel-off' | 'rollback' {
  if (res?.ok) return 'ok'
  if (res?.error === 'tunnel-off') return 'tunnel-off'
  return 'rollback'
}

// ── 参与者空间对账 ─────────────────────────────────────────────
// **这是唯一会因为远端房间而「创建空间」的路径**（Review Focus 2）。只在两处调用：
// ① room:joined 事件（主进程只在用户自己发起的 room:join 被批准后发一次）；② 应用启动时 loadSpaces 之后拉一次状态对账。
// 轮询 / room:changed 永远不调它。
export type PeerJoined = { tunnelId: string; hostName: string; spaceId?: string }
export type PeerAction = { create: { tunnelId: string; name: string } } | { bind: { tunnelId: string; spaceId: string } }

const isPeerSpace = (s: Space): boolean => isTeamSpace(s) && s.team.role === 'peer'

/** 名字撞了就加「 2 / 3 …」，与新建空间同一个查重口径（nameProblem） */
export function uniqueSpaceName(taken: readonly Space[], base: string): string {
  const b = base.trim()
  if (!nameProblem(taken, null, b)) return b
  for (let n = 2; ; n++) {
    const c = `${b} ${n}`
    if (!nameProblem(taken, null, c)) return c
  }
}

/** 已加入的房间 → 要做的动作：
 *  · 已绑定（spaceId 指向一个还在的参与者空间）→ 无动作；
 *  · 有 team.key === tunnelId 的参与者空间（取第一个，不重复建）→ bind；
 *  · 都没有 → create（名字 = 房主那边的房间名，空了用 fallbackName；撞名加序号）。
 *  同一 tunnelId 只处理一次。 */
export function reconcilePeerSpaces(spaces: readonly Space[], joined: readonly PeerJoined[], opts: { fallbackName: string } = { fallbackName: 'Team' }): PeerAction[] {
  const out: PeerAction[] = []
  const seen = new Set<string>()
  // 本批里要新建的空间也参与查重，免得两个同名房间建出同名空间
  const taken: Space[] = [...spaces]
  for (const j of joined) {
    if (!j || typeof j.tunnelId !== 'string' || !j.tunnelId || seen.has(j.tunnelId)) continue
    seen.add(j.tunnelId)
    if (j.spaceId && spaces.some((s) => s.id === j.spaceId && isPeerSpace(s))) continue
    const ex = spaces.find((s) => isPeerSpace(s) && s.team?.key === j.tunnelId)
    if (ex) { out.push({ bind: { tunnelId: j.tunnelId, spaceId: ex.id } }); continue }
    const name = uniqueSpaceName(taken, (typeof j.hostName === 'string' ? j.hostName : '').trim() || opts.fallbackName)
    taken.push({ id: `pending:${j.tunnelId}`, name })
    out.push({ create: { tunnelId: j.tunnelId, name } })
  }
  return out
}

/** 对账入口（store 只调它）：启动时空间表没读出来（loadSpaces 吞掉了 spaces.list 的失败、手里只有默认单空间），
 *  这时任何「建空间」都会把 [默认, 参与者…] 写回 spaces.json、覆盖掉用户真实的空间表 —— 一律跳过，只记日志 */
export function planPeerSync(spaces: readonly Space[], joined: readonly PeerJoined[], loadedOk: boolean, opts: { fallbackName: string }): { skip: 'load-failed' } | { actions: PeerAction[] } {
  if (!loadedOk) return { skip: 'load-failed' }
  return { actions: reconcilePeerSpaces(spaces, joined, opts) }
}

/** 把对账动作落到空间列表：create 按顺序用 newIds 里的 id 建 peer 空间；返回新列表与要调 room.bindSpace 的清单（含新建的） */
export function applyPeerActions(spaces: readonly Space[], actions: readonly PeerAction[], newIds: readonly string[]): { spaces: Space[]; binds: Array<{ tunnelId: string; spaceId: string }> } {
  const list = [...spaces]
  const binds: Array<{ tunnelId: string; spaceId: string }> = []
  let i = 0
  for (const a of actions) {
    if ('bind' in a) { binds.push(a.bind); continue }
    const id = newIds[i++]
    if (!id) break
    list.push({ id, name: a.create.name, kind: 'team', team: { role: 'peer', key: a.create.tunnelId } })
    binds.push({ tunnelId: a.create.tunnelId, spaceId: id })
  }
  return { spaces: list, binds }
}

/** 标题栏头像叠在房间状态还没到 / 暂时找不到房间时的占位：只有自己一个头像（点开面板会显示对应提示） */
export function placeholderTeamView(space: Space, selfName: string): TeamView {
  const host = isTeamSpace(space) && space.team.role === 'host'
  return {
    spaceId: space.id, spaceName: space.name, side: host ? 'host' : 'peer', myRole: host ? 'host' : 'viewer',
    members: [{ id: HOST_SELF_ID, name: selfName, role: host ? 'host' : 'viewer', online: false, you: true, color: host ? 'amber' : 'blue', seen: 'teamspace.seen.offline' }],
    freeSlots: 0, pending: null, statusKey: 'online', onlineCount: 0
  }
}
