// 「某家 CLI 配好了 / 关掉了空态授权面板」的全局信号（2026-10-25 起在 AgentChatView 里，首启 C 期任务 4 提出来）。
// 正显示渐进式配置入口的空对话听它重查状态；首启 A 屏在面板里装 / 登录完也要发同一个信号，所以不能再是 AgentChatView 的私有常量。

/** 事件名。监听方：AgentChatView 里「入口列表出现时重查」那个 effect */
export const CLI_SETUP_CHANGED = 'eas:cli-setup-changed'

/** 广播一次「配置变了」。发送方一律走这里，不各自 new Event */
export function announceCliSetupChanged(): void {
  window.dispatchEvent(new Event(CLI_SETUP_CHANGED))
}
