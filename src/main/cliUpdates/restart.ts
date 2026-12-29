/** 「重启生效」的请求多久之内算数。退出前可能有确认框（没存的草稿），用户在那里取消后，
 *  过了这段时间再退出就是普通退出，不再自动起来。 */
export const RELAUNCH_WINDOW_MS = 2 * 60_000

/** 确认退出那一刻：要不要登记「退出后再起来」。requestedAt = 0 表示没人点过重启。 */
export function relaunchDue(requestedAt: number, now: number, windowMs: number = RELAUNCH_WINDOW_MS): boolean {
  return requestedAt > 0 && now >= requestedAt && now - requestedAt <= windowMs
}
