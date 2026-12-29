// 本机网页的两种网址互转（任务 6 · 首启 0 期安全批）。
//
// 画布上打开的本机 HTML 在节点数据里**始终记 `file://…`**（用户看到、复制、收藏的都是它）；
// 真正装进 webview 的是 `eas-page://<host>/<绝对路径>` —— 主进程的协议处理器只给这个页面
// 根目录里的文件（main/web/localPage.ts、main/web/localPageSession.ts）。两边只靠这里互转。
//
// **纯字符串拼接，不过 `new URL()`**：`file:///a/100%.html` 这种裸 `%` 的文件名，URL 解析
// 器会原样留着但别的地方一解码就抛；拼接能保证「转过去再转回来」逐字节一样（单测钉着）。
// Windows UNC（`file://srv/share/x`）的 host 放进路径第一段 `~unc`，eas-page 的 host 位
// 要留给「这是哪个页面根」。零 import：主进程与渲染层共用。

export const LOCAL_PAGE_SCHEME = 'eas-page'
/** 助理文件预览的分区（任务 8）：main/index.ts、main/web/localPage.ts、renderer/features/assistant/AssistantFiles.tsx 都引用这一个，别处不许再写字面量 */
export const ASSISTANT_FILE_PARTITION = 'assistant-file'
/** 助理文件预览的 eas-page host（固定）：挂载时 `file://…/assistant/files/x.html` → `eas-page://a-files/…/assistant/files/x.html`。
 *  画布本机网页的 host 都是 `p-<哈希>`，两边撞不上；而且两边各在自己的会话里、各有自己的协议处理器 */
export const ASSISTANT_FILE_HOST = 'a-files'
/** 网页节点（内置浏览器）的会话分区：main/index.ts 与 renderer/features/web/WebView.tsx 都引用这一个，别处不许再写字面量 */
export const BROWSER_PARTITION = 'persist:browser'
const PREFIX = LOCAL_PAGE_SCHEME + '://'
const UNC = '/~unc/'

/** 本机网页的提示（任务 7，main/web/localPageNet.ts 的提示盒子、渲染层的 LocalPageBar 共用）：
 *  net = 想联网被拦（host 是它想连的主机）；nav = 想跳去别处被拦；window = 想开新窗被拦（url 是 http(s) / file: / about:blank）；
 *  google = 网页节点（persist:browser）走到 Google 登录页 / 拦截页（via page = 本页，popup = 它开的弹窗），url 是去系统浏览器打开的网址（main/web/googleSignin.ts）。 */
export type LocalNotice = { kind: 'net'; host: string } | { kind: 'nav'; url: string } | { kind: 'window'; url: string }
  | { kind: 'google'; via: 'page' | 'popup'; url: string }

export function isFileUrl(u: string): boolean {
  return /^file:/i.test(u)
}

/** `file:///a/b%20c.html?q#h` → `eas-page://<host>/a/b%20c.html?q#h`；`file://srv/share/x` → `eas-page://<host>/~unc/srv/share/x`。
 *  不是 `file://` 开头的给 null。`file://localhost/` 当本机。 */
export function toLocalPageUrl(fileUrl: string, host: string): string | null {
  const m = /^file:\/\/([^/?#]*)(.*)$/is.exec(fileUrl)
  if (!m) return null
  const fileHost = m[1]
  let rest = m[2]
  if (!rest.startsWith('/')) rest = '/' + rest
  if (fileHost && fileHost.toLowerCase() !== 'localhost') return PREFIX + host + UNC + fileHost + (rest === '/' ? '' : rest)
  return PREFIX + host + rest
}

/** 反向：`eas-page://<host>/a/b.html` → `file:///a/b.html`；不是 eas-page: 原样返回。 */
export function toFileUrl(url: string): string {
  if (url.slice(0, PREFIX.length).toLowerCase() !== PREFIX) return url
  const after = url.slice(PREFIX.length)
  const slash = after.search(/[/?#]/)
  let rest = slash < 0 ? '/' : after.slice(slash)
  if (!rest.startsWith('/')) rest = '/' + rest
  if (rest.startsWith(UNC)) return 'file://' + rest.slice(UNC.length)
  return 'file://' + rest
}
