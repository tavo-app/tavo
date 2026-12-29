// 非默认 session 的网页权限：默认拒绝（2026-10-11，渲染层爆炸半径收口 B）。
//
// 为什么：Electron 的 session 不设 setPermissionRequestHandler 时**一律放行** —— 画布浏览器节点
// （persist:browser，OAuth 弹窗与它共用）、汇报预览（report-preview）、页面观察窗（live-page-*）
// 里的任何网页都能静默拿到定位、通知、摄像头麦克风、读剪贴板、打开外部协议（拉起本机任意 app）。
// 主窗口的默认 session 早就有自己的 handler（只放 media/fullscreen，index.ts createWindow），不归这里管。
//
// 放行名单只给产品确实用得到的：
//   fullscreen               —— 网页里视频的全屏按钮（拒了表现成「点了没反应」，见 index.ts 主窗口那段注释）
//   clipboard-sanitized-write —— 网页里「复制」按钮（navigator.clipboard.writeText）；只写不读
//   storage-access / top-level-storage-access —— 嵌入式登录（第三方 iframe 取自己 cookie），
//                              作用域仍在本 partition 内，不跨到主应用
// 其余（geolocation / notifications / media / clipboard-read / openExternal / midi / hid / serial /
// usb / idle-detection / pointerLock / keyboardLock / window-management …）一律拒。
// 页面观察窗只渲染本机 loopback 页面并截图，不需要任何权限，名单为空。
// local（2026-11-25，本机网页 eas-page:，localPageSession.ts）只放全屏与写剪贴板：本机 HTML 里的视频全屏、「复制」按钮；
//   不放 storage-access —— 它的两个会话不嵌第三方登录，放了只是多一道能被利用的口子。
//
// 零 electron：session 由调用方传入，单测用假对象。

// main（2026-12-22，主窗口的默认 session，index.ts createWindow 用它判）：media（语音输入的 getUserMedia）、fullscreen、
//   clipboard-sanitized-write。Electron 42 起 navigator.clipboard.writeText 也要过权限 handler；原来只放前两样，
//   渲染层所有「复制」按钮（纯文本气泡的复制、复制路径 / 命令…）都被静默拒掉。只放写，读剪贴板仍走主进程 IPC。
export type PermissionProfile = 'browser' | 'local' | 'none' | 'main'

const ALLOW: Record<PermissionProfile, ReadonlySet<string>> = {
  main: new Set(['media', 'fullscreen', 'clipboard-sanitized-write']),
  browser: new Set(['fullscreen', 'clipboard-sanitized-write', 'storage-access', 'top-level-storage-access']),
  local: new Set(['fullscreen', 'clipboard-sanitized-write']),
  none: new Set()
}

export function permissionAllowed(profile: PermissionProfile, permission: string): boolean {
  return ALLOW[profile].has(permission)
}

interface PermissionSession {
  setPermissionRequestHandler(handler: ((wc: unknown, permission: string, callback: (granted: boolean) => void, details: unknown) => void) | null): void
  setPermissionCheckHandler(handler: ((wc: unknown, permission: string, origin: string, details: unknown) => boolean) | null): void
}

const hardened = new WeakMap<object, PermissionProfile>()

/** 给一个 session 装上默认拒绝的请求 + 检查两个 handler。同一 session 只装一次（重复调用不覆盖第一次的档位）。
 *  检查 handler 也要装：`navigator.permissions.query` 与部分同步判定走它，不装就是默认放行。 */
export function hardenSessionPermissions(sess: PermissionSession, profile: PermissionProfile): PermissionProfile {
  const prev = hardened.get(sess as object)
  if (prev) return prev
  sess.setPermissionRequestHandler((_wc, permission, callback) => callback(permissionAllowed(profile, permission)))
  sess.setPermissionCheckHandler((_wc, permission) => permissionAllowed(profile, permission))
  hardened.set(sess as object, profile)
  return profile
}
