// 团队空间的系统通知（有人申请加入）。不 import electron：Notification 构造器、窗口、广播、词典全部注入。
// 通知原则（用户定）：窗口在前台就不发（界面上的圆点 / 胶囊已经看得见）；**绝不弹窗、抢焦点、自动切空间**——
// 只有用户点了通知，才把窗口叫到前面并请渲染层切到那个团队空间（room:focusSpace）。
// 通知里不放安全码：核对必须看电脑上的面板，通知可能被同步到别的设备（同 phone/index.ts notifyClaim）。

import type { TaskNoticeEvent } from '../../shared/roomTasks.ts'

export interface BrowserWindowLike { isFocused(): boolean; isDestroyed?(): boolean; show(): void; focus(): void }
export interface NotificationLike { on(e: 'click' | 'close', cb: () => void): void; show(): void }
export type NotificationCtor = new (o: { title: string; body: string }) => NotificationLike

/** 发出去、还没被点 / 关掉的通知。macOS 上通知对象若被 GC，点击回调就收不到了，所以留一个引用直到 click / close */
const alive = new Set<NotificationLike>()
export const aliveNotificationCount = (): number => alive.size

/** 窗口聚焦 → 不发（沿用 notifyClaim 的判据）；没有窗口也发 */
export function shouldNotify(win: { isFocused(): boolean } | undefined): boolean {
  return !win?.isFocused()
}

export function notifyJoinRequest(opts: {
  spaceId: string
  spaceName: string
  peerName: string
  notificationCtor: NotificationCtor
  win: BrowserWindowLike | undefined
  send: (channel: string, payload: unknown) => void
  t: (key: string, params?: Record<string, string>) => string
  /** 验收用（只在 EAS_VERIFY=1 且未打包时由 index.ts 注入）：每次「跳过 / 发出 / 被点」各一行，脚本数行数。只带 spaceId，不带名字与安全码 */
  trace?: (m: string) => void
}): boolean {
  const { spaceId, win, trace } = opts
  if (!shouldNotify(win)) { trace?.('skip focused space=' + spaceId); return false }
  const n = new opts.notificationCtor({
    title: opts.t('errCore.team.joinNotifyTitle'),
    body: opts.t('errCore.team.joinNotifyBody', { name: opts.peerName, space: opts.spaceName })
  })
  n.on('click', () => {
    alive.delete(n)
    trace?.('click space=' + spaceId)
    if (win && !win.isDestroyed?.()) { win.show(); win.focus() }
    opts.send('room:focusSpace', { spaceId, openTeam: true })
  })
  n.on('close', () => { alive.delete(n) })
  alive.add(n)
  n.show()
  trace?.('shown space=' + spaceId)
  return true
}

/** 任务通知（被派活 / 有人评论或提问 / 交付了 / 被退回）。原则同 notifyJoinRequest：窗口在前台就不发，绝不弹窗、抢焦点、自动切空间；
 *  只有用户点了通知，才叫窗口到前面并请渲染层切到那个团队空间并打开该任务（room:focusSpace 带 openTask）。
 *  正文只有对方名字、任务标题、空间名，**绝不放评论 / 说明原文**（通知可能被同步到别的设备）。 */
export function notifyTaskNotice(opts: {
  n: TaskNoticeEvent & { spaceName: string }
  notificationCtor: NotificationCtor
  win: BrowserWindowLike | undefined
  send: (channel: string, payload: unknown) => void
  t: (key: string, params?: Record<string, string>) => string
  trace?: (m: string) => void
}): boolean {
  const { n, win, trace } = opts
  if (!shouldNotify(win)) { trace?.('skip focused task space=' + n.spaceId); return false }
  const titleKey = n.kind === 'assigned' ? 'errCore.team.taskAssignedTitle'
    : n.kind === 'delivered' ? 'errCore.team.taskDeliveredTitle'
      : n.kind === 'rejected' ? 'errCore.team.taskRejectedTitle'
        : n.ask ? 'errCore.team.taskAskedTitle' : 'errCore.team.taskCommentedTitle'
  const note = new opts.notificationCtor({
    title: opts.t(titleKey),
    body: opts.t(n.batch !== undefined ? 'errCore.team.taskBatchNotifyBody' : 'errCore.team.taskNotifyBody', { name: n.fromName, title: n.title, space: n.spaceName, ...(n.batch !== undefined ? { n: String(n.batch) } : {}) })
  })
  note.on('click', () => {
    alive.delete(note)
    trace?.('click task space=' + n.spaceId)
    if (win && !win.isDestroyed?.()) { try { win.show(); win.focus() } catch { /* 窗口刚好没了 */ } }
    opts.send('room:focusSpace', { spaceId: n.spaceId, openTeam: true, openTask: n.task })
  })
  note.on('close', () => { alive.delete(note) })
  alive.add(note)
  note.show()
  trace?.('shown task space=' + n.spaceId + ' kind=' + n.kind)
  return true
}
