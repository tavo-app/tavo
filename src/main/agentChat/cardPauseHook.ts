// 把「征询卡结果送达后结束本轮」的 PostToolUse 钩子并进 Claude 会话级 settings（纯函数，不碰文件）；
// 也放「自动模式放行卡片工具」的 PreToolUse allow 钩子（spec 6.5，见文件末尾 withCardAllowHook）。
// matcher 精确到 eas-term 的四个征询卡工具：别的 MCP 服务器起同名工具不触发，展示卡（info / list）不触发。
export const CARD_PAUSE_MATCHER = '^mcp__eas-term__card_(choose|confirm|form|slider|team)$'

export function withCardPauseHook(settings: Record<string, unknown>, command: string): Record<string, unknown> {
  const hooks = { ...((settings.hooks as Record<string, unknown[]> | undefined) ?? {}) }
  hooks.PostToolUse = [...(hooks.PostToolUse ?? []), { matcher: CARD_PAUSE_MATCHER, hooks: [{ type: 'command', command }] }]
  return { ...settings, hooks }
}

/** 自动模式放行卡片工具（spec 6.5）：六个卡片工具（含展示卡）精确匹配，PreToolUse 回 allow。排在已有 PreToolUse（写守卫 / 知识库守卫）之后 */
export const CARD_ALLOW_MATCHER = '^mcp__eas-term__card_(info|list|choose|confirm|form|slider|team)$'
/** 助理代发工具（第 3 份）：它只摆一张需要人点的确认卡、不直接发，自动模式也放行。脚本里的正则与它一字不差（见 cardPauseHook.test.ts） */
export const ASSISTANT_SEND_ALLOW_MATCHER = '^mcp__eas-term__assistant_chat_send$'
export function withCardAllowHook(settings: Record<string, unknown>, command: string): Record<string, unknown> {
  const hooks = { ...((settings.hooks as Record<string, unknown[]> | undefined) ?? {}) }
  hooks.PreToolUse = [...(hooks.PreToolUse ?? []), { matcher: CARD_ALLOW_MATCHER, hooks: [{ type: 'command', command }] }, { matcher: ASSISTANT_SEND_ALLOW_MATCHER, hooks: [{ type: 'command', command }] }]
  return { ...settings, hooks }
}
