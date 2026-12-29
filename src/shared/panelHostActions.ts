import type { SplitWant } from './splitView.ts'
// 插件面板的两个宿主动作（2026-09-29，发布台插件 P1；用户同意「宿主加面板写剪贴板接口：纯文本、限长、需点击触发」）：
//   panel/clipboard.write —— 面板在沙箱 iframe 里拿不到剪贴板，一键复制标题 / 正文要宿主代写；
//   panel/reveal          —— 在访达里定位素材文件（上传要用户自己拖，插件只帮找到文件）。
// 这里只放纯判定（零依赖、node --test 裸测）；闸门在渲染层（PluginPanel：本地插件 + 焦点在面板 + 真实点击），
// 真正的写剪贴板 / showItemInFolder 在主进程（pluginHost，路径另过 guardPath）。
// ⚠️ 不给这两个动作开「批量」「定时」口子：每次都要用户点一下，这是它们安全的全部理由。

/** 剪贴板上限：64KB（UTF-8 字节）。一条帖子最长的平台（Reddit 正文 40000 字符）也放得下 */
export const PANEL_CLIPBOARD_MAX_BYTES = 64 * 1024

export type ActionCheck<T> = { ok: true; value: T } | { ok: false; error: string }

export function clipboardTextOf(params: unknown): ActionCheck<string> {
  const text = (params as { text?: unknown } | null)?.text
  if (typeof text !== 'string') return { ok: false, error: '只能复制纯文本' }
  if (!text) return { ok: false, error: '没有要复制的内容' }
  if (new TextEncoder().encode(text).length > PANEL_CLIPBOARD_MAX_BYTES) return { ok: false, error: '内容超过 64KB，不能一次复制' }
  return { ok: true, value: text }
}

export function revealPathOf(params: unknown): ActionCheck<string> {
  const p = (params as { path?: unknown } | null)?.path
  if (typeof p !== 'string' || !p) return { ok: false, error: '缺少文件路径' }
  if (p.length > 4096) return { ok: false, error: '路径过长' }
  if (!p.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(p)) return { ok: false, error: '只接受绝对路径' }
  return { ok: true, value: p }
}

export const HOST_ACTION_REMOTE_ERROR = '远程插件不能使用剪贴板和访达定位'
export const HOST_ACTION_GESTURE_ERROR = '需要在面板里点击按钮触发'

/** 渲染层闸门：本地插件 + 焦点在这个面板 iframe + 浏览器认定的真实点击（transient user activation） */
export function hostActionAllowed(s: { remote: boolean | null; focused: boolean; activated: boolean }): { ok: true } | { ok: false; error: string } {
  if (s.remote !== false) return { ok: false, error: HOST_ACTION_REMOTE_ERROR }
  if (!s.focused || !s.activated) return { ok: false, error: HOST_ACTION_GESTURE_ERROR }
  return { ok: true }
}

const KEY_MAX = 120
/** panel/split.open（2026-10-02 发布台分屏）：把发布页放进画布上的分屏子 Frame。闸门同上（真实点击），这里只做内容判定 */
export function splitRequestOf(params: unknown, manifestPanels: readonly string[]): ActionCheck<{ title: string; max: number; cells: SplitWant[]; published: string[] }> {
  const p = (params ?? {}) as Record<string, unknown>
  const title = typeof p.title === 'string' ? p.title.slice(0, 80) : ''
  if (!title) return { ok: false, error: '缺少分屏标题' }
  const raw = Array.isArray(p.cells) ? p.cells.slice(0, 6) : []
  if (!raw.length) return { ok: false, error: '没有要放进分屏的页面' }
  const cells: SplitWant[] = []
  for (const c of raw as Array<Record<string, unknown>>) {
    // key 由插件定、分屏内唯一（发布台用「批次:平台」，UUID + 平台 id 约 50 字）。超长拒绝而不是截断：截断会让两个不同的 key 撞成同一格
    const key = typeof c?.key === 'string' ? c.key : ''
    if (key.length > KEY_MAX) return { ok: false, error: '分屏格子 key 过长' }
    const url = typeof c?.url === 'string' ? c.url : ''
    const comp = (c?.companion ?? {}) as { panelId?: unknown; props?: unknown }
    if (!key || !/^https?:\/\//.test(url) || url.length > 2048) return { ok: false, error: '只能放 http(s) 页面' }
    if (typeof comp.panelId !== 'string' || !manifestPanels.includes(comp.panelId)) return { ok: false, error: '头条面板不在插件清单里' }
    const props = comp.props && typeof comp.props === 'object' && !Array.isArray(comp.props) ? (comp.props as Record<string, unknown>) : {}
    if (JSON.stringify(props).length > 2048) return { ok: false, error: '头条参数过大' }
    cells.push({ key, url, companion: { panelId: comp.panelId, props } })
  }
  const max = Math.max(1, Math.min(6, Math.floor(Number(p.max)) || 6))
  const published = Array.isArray(p.published) ? p.published.filter((x): x is string => typeof x === 'string' && x.length <= KEY_MAX).slice(0, 64) : []
  return { ok: true, value: { title, max, cells, published } }
}

/** panel/chat.open（2026-10-05 视频导演台上线）：面板里点「开始」→ 在面板所在的 Frame 新开一个**接好这个插件**的 AI 对话。
 *  插件工具只在建对话时按 pluginId 接进会话，普通对话看不见它们——面板的空态若只写「去 AI 对话里说」，用户照做就会走错路。
 *  闸门同上（本地插件 + 焦点 + 真实点击）；预填 defaultPrompt 只当草稿，不自动发送。这里只判插件能不能开对话。 */
export const CHAT_OPEN_PLUGIN_ERROR = '这个插件没有可接进对话的工具'
export const CHAT_OPEN_FRAME_ERROR = '没有可开对话的项目 Frame'
export function chatOpenAllowed(plugin: { enabled?: boolean; cli?: string; mcp?: unknown } | undefined): { ok: true } | { ok: false; error: string } {
  if (!plugin || plugin.enabled === false || plugin.cli !== 'eas' || !plugin.mcp) return { ok: false, error: CHAT_OPEN_PLUGIN_ERROR }
  return { ok: true }
}

// ── panel/chat.send（2026-11-02，自媒体助手面板 ↔ AI 闭环）──────────────────────────────
// 面板里点「采纳 / 进入下一阶段」这类用户决定，宿主把一条消息自动发给面板绑定的那个对话，AI 接着干这一阶段的活。
// 为什么可以自动发（ui/message 的 chip 要用户再按一次发送）：这条消息只由**用户此刻真手点的那一下**触发（渲染层闸门：本地插件 +
// 焦点在本面板 + 真实点击 + 清单声明 permissions.chatSend），并且在对话里显示成「【面板操作 · 插件名】」开头的一条用户消息，看得见、可追溯。
// 这里只放纯判定（零依赖、node --test 裸测）；定位对话、入队、回退成 chip 在 PluginPanel。
// ⚠️ 不给它开「批量」「定时」口子：每次都要用户点一下，限长、限频是为了防脚本刷屏 / 夹带。

export const CHAT_SEND_MAX_CHARS = 4000
/** 同一个面板两次发送的最小间隔：挡连点和脚本循环 */
export const CHAT_SEND_MIN_GAP_MS = 1200
export const CHAT_SEND_PREFIX = '面板操作'

/** 控制符（保留换行 / 制表）、双向控制符、零宽字符：这些能让一条消息「看起来」不是它真正的样子。
 *  用码点区间而不是正则里的 \\uXXXX 转义：U+2028 / 2029 写成真字符会让正则字面量报错（Edit 工具会把转义转成真字符，见 03b） */
const CHAT_SEND_INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x7f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff]
]
function stripInvisible(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0) as number
    if (!CHAT_SEND_INVISIBLE_RANGES.some(([a, b]) => c >= a && c <= b)) out += ch
  }
  return out
}
/** 伪造宿主 / 面板操作标记：把方括号拆成全角间隔，保留字面内容但不再是标记 */
function defuseMarkers(s: string): string {
  return s.replace(/[\[【]\s*(宿主|面板操作)/g, '（$1').replace(/(宿主[^\]】\n]{0,40})[\]】]/g, '$1）')
}

export function chatSendTextOf(params: unknown): ActionCheck<string> {
  const raw = (params as { text?: unknown } | null)?.text
  if (typeof raw !== 'string') return { ok: false, error: '只能发送纯文本' }
  const text = defuseMarkers(stripInvisible(raw)).replace(/\r\n?/g, '\n').trim()
  if (!text) return { ok: false, error: '没有要发送的内容' }
  if (text.length > CHAT_SEND_MAX_CHARS) return { ok: false, error: `内容超过 ${CHAT_SEND_MAX_CHARS} 字，不能一次发送` }
  return { ok: true, value: text }
}

/** 真正发进对话的那一条：宿主自己加前缀，插件名也清洗（它是插件清单里的自由文本） */
export function chatSendFinalText(pluginTitle: string, body: string): string {
  const title = defuseMarkers(stripInvisible(pluginTitle)).replace(/[\n\r【】\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '插件'
  return `【${CHAT_SEND_PREFIX} · ${title}】\n${body}`
}

/** lastAt 为 0 = 这个面板还没发过 */
export function chatSendGapOk(lastAt: number, now: number): boolean {
  return lastAt <= 0 || now - lastAt >= CHAT_SEND_MIN_GAP_MS
}

export const CHAT_SEND_NO_PERMISSION_ERROR = '这个插件没有往对话发消息的权限'
export const CHAT_SEND_TOO_FAST_ERROR = '操作太快了，稍等一下再点'
