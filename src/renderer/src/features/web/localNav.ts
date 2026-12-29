// 画布浏览器里本机网页（eas-page:）的地址判定（任务 6b · 首启 0 期安全批）。不 import React / store，`node --test` 裸跑。
//
// 主进程在挂载时把 `file://…` 换成 `eas-page://<页面根>/<路径>`（main/web/localPageSession.ts）。渲染层这边守三件事：
//   1. 节点里**始终记 `file://…`**：guest 报来的地址一律过 toFileUrl；about:blank 不记（会把节点原来的网址盖掉）。
//   2. 本机网页的同文档跳转只认 `#` 与 `?` 变化：同源 pushState 能把地址改成别的文件，记下来重建时就打开了别的页面。
//   3. 目标或当前是本机网页时**拆掉 guest 重建**，不对它 loadURL / 改 src：宿主发起的导航绕过 will-navigate，
//      主进程记的「正在进的根」可能停在别的根上（被 abort 时不清）；重建则重新走 will-attach-webview 算根、换会话。
import { isFileUrl, toFileUrl, type LocalNotice } from '../../../../shared/localPageUrl.ts'

/** 去掉 ? 与 # 之后的部分 */
export const docOf = (u: string): string => u.replace(/[?#][\s\S]*$/, '')

/** guest 报来的地址 → 节点里记的地址；null = 不记 */
export function nodeUrlOf(guestUrl: string | undefined): string | null {
  const u = toFileUrl(guestUrl ?? '')
  return !u || /^about:blank/i.test(u) ? null : u
}

/** 同文档跳转的地址；本机网页路径变了（pushState 成别的文件）给 null */
export function inPageUrlOf(guestUrl: string | undefined, current: string): string | null {
  const u = nodeUrlOf(guestUrl)
  if (!u) return null
  if (isFileUrl(u) && docOf(u) !== docOf(current)) return null
  return u
}

/** 地址栏 / 收藏 / 后退 去 next：目标或当前（节点记的 prev 或 guest 实际的地址）是本机网页就要重建 guest */
export function needsRebuild(next: string, prev: string, guestUrl: string): boolean {
  return isFileUrl(next) || isFileUrl(prev) || isFileUrl(guestUrl) || /^eas-page:/i.test(guestUrl)
}

/** 本机 ↔ 网页的切换（压进 crossBack，让后退钮能回去）。空 / 收藏夹首页不算 */
export function isCrossKind(next: string, prev: string): boolean {
  if (!prev || /^eas-favorites:/i.test(prev)) return false
  return isFileUrl(next) !== isFileUrl(prev)
}

/** 宽松解码：合法的 %XX 串按 UTF-8 解，解不出的与裸 % 原样留 */
function decodeLoose(s: string): string {
  return s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => { try { return decodeURIComponent(run) } catch { return run } })
}

/** `file://` → 本机路径（「用系统浏览器打开」交给 fs.openPath）。Windows 盘符转反斜杠、UNC 成 `\\srv\share\…` */
export function filePathOf(fileUrl: string): string | null {
  const m = /^file:\/\/([^/?#]*)([^?#]*)/i.exec(fileUrl)
  if (!m) return null
  const host = m[1]
  const p = decodeLoose(m[2] || '/')
  if (host && host.toLowerCase() !== 'localhost') return '\\\\' + host + p.replace(/\//g, '\\')
  if (/^\/[a-z]:/i.test(p)) return p.slice(1).replace(/\//g, '\\')
  return p
}

/** 本机网页提示条（LocalPageBar）上那颗主按钮做什么（任务 7）：
 *  net → 允许联网（重建进联网会话）；nav → 在本节点打开（go）；window 网页 → 主进程开受控小窗（不顶掉当前页）；
 *  window 本机文件 → 新节点；window 空白 / 别的 → 用系统浏览器打开这一页（打印 / 导出常这样开窗）；
 *  google（网页节点走到 Google 登录 / 拦截页）→ 用系统浏览器打开主进程记下的网址（openGoogle） */
export function localNoticeAction(n: LocalNotice): 'allowNet' | 'go' | 'openWindow' | 'newNode' | 'openInBrowser' | 'openGoogle' {
  if (n.kind === 'net') return 'allowNet'
  if (n.kind === 'nav') return 'go'
  if (n.kind === 'google') return 'openGoogle'
  if (/^https?:/i.test(n.url)) return 'openWindow'
  if (isFileUrl(n.url)) return 'newNode'
  return 'openInBrowser'
}

/** 提示条出现或内容变了之后多久按钮才响应：出条时机由页面控制，条一插进来页面就被往下推，主按钮正好落在刚才页面顶部的位置 */
export const BAR_ARM_MS = 800
/** 按钮此刻响不响应（按时间戳判；shownAt = 这一条内容开始显示的时刻） */
export function barArmed(shownAt: number, now: number): boolean {
  return now - shownAt >= BAR_ARM_MS
}
/** 提示内容的身份：变了就重新计时 */
export function noticeKey(n: LocalNotice): string {
  if (n.kind === 'net') return 'net\0' + n.host
  if (n.kind === 'google') return 'google\0' + n.via + '\0' + n.url
  return n.kind + '\0' + n.url
}
/** 条上显示的网址：网页只显示 origin ＋ 路径（没有 userinfo、查询串、片段）；本机文件 / 空白原样。长的交给 CSS 省略 */
export function noticeDisplayUrl(url: string): string {
  if (!/^https?:/i.test(url)) return url
  try { const u = new URL(url); return u.origin + u.pathname } catch { return url }
}
