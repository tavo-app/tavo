// 会话标题（2026-11-01，分屏向 Codex 看齐一期 1a）。
//
// 为什么要有它：新建对话的标签标题是**项目名**（store/tabsSlice.openAgentPane 的 `title: project?.name`），
// 同一个项目开 5 个对话，标签上是 5 个一模一样的名字；真正的对话内容只在 AgentChatView 的视图局部状态里
// （历史条上用 `restored.turns[0].text.slice(0, 50)`）。侧栏要像 Codex 那样列出有意义的标题，就得有一份
// 「这个对话在聊什么」的纯函数口径：用户自己起的名 > 第一条用户消息的第一行 > 兜底「新对话」。
//
// 2026-11-19：从第一条消息算标题 / 摘要的那几个纯函数挪进了 shared/chatTitle.ts（手机的列表在主进程拼，要用同一份口径），
// 这里原样转出，渲染层的引用方不用动。只属于界面的（自定义名优先、摘要条上的开始时间）还留在这里。
export { CHAT_TITLE_MAX, chatTitleFrom, isCardReply, titleSourceText, chatSummaryFrom } from '../../../../shared/chatTitle.ts'

/** 显示用标题：用户自己起的名（全空白不算）> 会话标题 > 兜底 */
export function sessionTitle(opts: { customTitle?: string | undefined; chatTitle?: string | null | undefined; fallback: string }): string {
  const custom = opts.customTitle?.trim()
  if (custom) return custom
  return opts.chatTitle || opts.fallback
}

/** 摘要条上的「开始时间」：今年内 `MM-DD HH:mm`，跨年带年份；本地时区，24 小时制，不随界面语言变（两种语言读起来都一样） */
export function formatStart(ts: number, now: number = Date.now()): string {
  const d = new Date(ts)
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const md = `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}-${md}`
}
