// room:status 的返回形状（主进程 buildStatus 产出，preload / 渲染层使用）。只有类型，不含任何秘密字段。
export interface RoomPeerView { id: string; name: string; role: 'viewer' | 'collab'; online: boolean }
/** 房主侧一个团队空间的房间（含已关闭、尚未重启清掉的） */
export interface RoomHostView {
  spaceId: string
  room: { name: string; createdAt: number; closed: boolean }
  peers: Array<RoomPeerView & { joinedAt: number }>
  pending: Array<{ reqId: string; name: string; sas: string; at: number }>
  tunnelOnline: boolean
}
/** 参与者侧已加入的房间；spaceId 为空 = 还没绑到本机空间（渲染层对账） */
export interface RoomJoinedView {
  tunnelId: string; spaceId?: string; roomId?: string; hostName: string; hostNick?: string; peerId: string; joinedAt: number
  state: 'online' | 'offline'; peers: RoomPeerView[]; gone?: 'revoked'
  /** 房主任务协议能力位（/room/events 的 taskCaps）；还没收到 / 旧房主 → 缺省，界面按 1 处理（隐藏 2a 功能） */
  taskCaps?: number
}
export interface RoomStatus {
  hosts: RoomHostView[]
  joined: RoomJoinedView[]
  /** 正在等房主批准的加入（按房主 tunnelId 区分，已拿到安全码） */
  joining: Array<{ tunnelId: string; sas: string }>
  /** 最近一次加入的结果 */
  lastJoin: { at: number; result: 'approved' | 'rejected' | 'timeout' } | null
}
/** room:* IPC 可能回的全部错误码（新增要同改渲染层的文案映射） */
export type RoomErrorCode =
  | 'bad-args' | 'tunnel-off' | 'store-unreadable' | 'store-error' | 'exists' | 'no-room' | 'closed' | 'stale' | 'full'
  /** 同一台房主电脑（同一 tunnelId）已在一个房间里 / 正在加入（v1 限制：每台房主电脑最多一个房间） */
  | 'already-joined'
  | 'bad-invite' | 'bad-name' | 'host-offline' | 'pin-mismatch' | 'join-failed' | 'timeout' | 'sas-mismatch'
  /** 内测阶段团队空间数量上限（TEAM_SPACE_HOST_LIMIT），room:create 的兜底返回 */
  | 'limit'
export interface RoomIpcResult { ok: boolean; error?: RoomErrorCode }
/** room:join 的返回：成功时带安全码与房主 tunnelId（「不等了」用它 room.leave，不依赖之后的状态刷新） */
export type RoomJoinResult = { ok: true; sas: string; tunnelId: string } | { ok: false; error: RoomErrorCode }

/** room:joinRequest 事件负载：只用来刷新圆点 / 胶囊 / 面板行，**绝不触发弹窗** */
export interface RoomJoinRequestEvent { spaceId: string; reqId: string; name: string; sas: string; at: number }
/** room:joined：仅在用户自己发起的 room:join 被批准后发一次 */
export interface RoomJoinedEvent { tunnelId: string; hostName: string }
/** room:focusSpace：系统通知被点击 */
export interface RoomFocusSpaceEvent { spaceId: string; openTeam: true; /** 任务通知被点：打开该任务 */ openTask?: string }

/** 本机团队称呼 IPC；文件落盘失败不得更新内存或广播。 */
export type RoomProfileSetResult = { ok: true; nick: string } | { ok: false; error: 'bad-args' | 'store-error' }
