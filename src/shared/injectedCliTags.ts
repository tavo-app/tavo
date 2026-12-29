// CLI 自己往会话 transcript 里写的内部记账消息（后台任务通知、钩子回显、斜杠命令展开…）——
// 从来不是人打的话，只是 Claude Code（以及同类 CLI）自己跟自己说的簿记。
// 正常情况下不会被显示：实时事件流（claudeEvents.ts）结构上接不住纯文本的 user 消息，
// `session.ts` 的「对话导航」扫描器也早就在过滤。但只要有任何一条路径把它当成真实用户消息
// 存进了 Turn（2026-11-07 实测抓到：Monitor 超时通知的 `<task-notification>` 整段原样进了
// agent-history），用户看到的就是一截认不出的 XML，还会被当成「我自己说的话」。
//
// 这里只做一件事：判定「这段文本整体就是 CLI 注入的」。判到了，显示层（splitUserText）
// 把它当空白处理——不是部分遮挡，是整条都不该冒充一句人话。
const INJECTED_TAG_RE =
  /^<(command-name|command-message|command-args|local-command|system-reminder|task-notification|bash-input|bash-stdout|bash-stderr|user-prompt|session-start)/

export function isInjectedCliText(text: string): boolean {
  return INJECTED_TAG_RE.test(text.trim())
}
