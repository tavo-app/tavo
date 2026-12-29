// `/asset` 的 cookie 票（2026-11-13，P1）。**纯逻辑，零 electron、零 fs**，时间由调用方注入。
//
// 为什么要票而不是直接把配对令牌放进 cookie：
//   · `<img src>` **带不了 Authorization 头**，所以图片这条路必须有个「浏览器会自动带上」的凭证；
//   · 但把配对令牌本身塞进 cookie 等于多开一处它的副本 —— 拿到就等于拿到全部权限。
//     票是**另发的随机串**，只认 `/asset`，而且只在内存里（电脑重启就没了，页面下次调 /api 会拿到新的）。
//
// cookie 的属性（实测定下来的，2026-11-13 用真实浏览器 + 自签证书 + 连 IP 验过）：
//   `HttpOnly`（JS 读不到，比放 localStorage 的令牌还严）· `Secure` · `SameSite=Strict` · `Path=/asset`。
//   **Strict 够用**：手机网页版的 `<img>` 是顶层页面发的，实测带得上。
//   沙箱 iframe（插件面板，origin 是 "null"）里的 `<img>` 在 Strict 下**带不上** —— 那条路要票进 URL，
//   不要为了省事把这里放宽成 `SameSite=None`（那等于任何网站都能让你手机去打这个地址）。

/** 票活多久。够一次正常使用；过期了页面下一次 /api 会自动换新的，用户无感 */
export const ASSET_TICKET_TTL_MS = 12 * 60 * 60_000
/** 同时有效的票上限：一台设备正常只占一张，留点余量给多标签页 / 换网重连 */
export const ASSET_TICKET_MAX = 64
/** cookie 的名字 */
export const ASSET_COOKIE = 'eas_asset'

export interface TicketStore {
  /** 票 → 设备 id 与到期时刻 */
  map: Map<string, { deviceId: string; expires: number }>
}

export function newTicketStore(): TicketStore {
  return { map: new Map() }
}

/** 发一张票给这台设备。满了就先清过期的，还满就把最早的挤掉。 */
export function issueTicket(store: TicketStore, deviceId: string, ticket: string, now: number): void {
  sweepTickets(store, now)
  if (store.map.size >= ASSET_TICKET_MAX) {
    const oldest = [...store.map.entries()].sort((a, b) => a[1].expires - b[1].expires)[0]
    if (oldest) store.map.delete(oldest[0])
  }
  store.map.set(ticket, { deviceId, expires: now + ASSET_TICKET_TTL_MS })
}

/** 票对应哪台设备。过期 / 不认识都回 null —— 调用方据此回 401，不区分原因（同 /api 与 /media）。 */
export function deviceOfTicket(store: TicketStore, ticket: string | undefined, now: number): string | null {
  if (!ticket) return null
  const hit = store.map.get(ticket)
  if (!hit) return null
  if (hit.expires <= now) { store.map.delete(ticket); return null }
  return hit.deviceId
}

/** 这台设备的票全作废（解绑 / 撤销设备时调）。 */
export function revokeTicketsFor(store: TicketStore, deviceId: string): void {
  for (const [k, v] of store.map) if (v.deviceId === deviceId) store.map.delete(k)
}

/** 清掉过期的 */
export function sweepTickets(store: TicketStore, now: number): void {
  for (const [k, v] of store.map) if (v.expires <= now) store.map.delete(k)
}

/** 下发用的 `Set-Cookie` 一行。**不写 Domain** —— 不写就只给当前主机，写了反而会扩大到子域 */
export function setCookieLine(ticket: string, secure: boolean): string {
  const parts = [
    `${ASSET_COOKIE}=${ticket}`,
    'Path=/asset',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.floor(ASSET_TICKET_TTL_MS / 1000)}`
  ]
  // 局域网明文口（http）上不能给 Secure，否则浏览器直接丢掉这张 cookie
  if (secure) parts.push('Secure')
  return parts.join('; ')
}

/** 从 Cookie 头里取这张票。只认自己那个名字，不去解析别人的 cookie。 */
export function ticketFromCookie(header: string | string[] | undefined): string | undefined {
  if (!header) return undefined
  const raw = Array.isArray(header) ? header.join('; ') : header
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() !== ASSET_COOKIE) continue
    const v = part.slice(i + 1).trim()
    return /^[A-Za-z0-9_-]{16,128}$/.test(v) ? v : undefined
  }
  return undefined
}
