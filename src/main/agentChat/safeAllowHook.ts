// 三样不碰文件的调用精确放行（首启 B 期任务 6）：读随包指引（Read）、设本轮目标、执行清单工具。
// 免得权限审批开着时每次都弹卡。PreToolUse allow，排在已有钩子（写守卫 / 知识库守卫 / 卡片放行）之后；纯函数，不碰文件。
// 脚本 resources/agent-hooks/eas-safe-allow.mjs 里的工具名正则与本 matcher 是同一份（safeAllowHook.test.ts 钉住）。
// Read 只在脚本里判路径（命令行第一个参数是随包指引目录）；Grep / Glob 不放行，照样会问。
export const SAFE_ALLOW_MATCHER = '^(Read|mcp__eas-term__set_turn_goal|mcp__execution-plan__(plan_create|plan_get|plan_list|plan_archive|step_update))$'

export const BOT_CREW_ALLOW_MATCHER = '^mcp__eas-term__(team_(send|status)|memory_(note|recall|read))$'

/** botCommand：只有项目 Bot 的会话才给（收活两个工具的放行钩子命令）；不给时与原来一字不差 */
export function withSafeAllowHook(settings: Record<string, unknown>, command: string, botCommand?: string): Record<string, unknown> {
  const hooks = { ...((settings.hooks as Record<string, unknown[]> | undefined) ?? {}) }
  hooks.PreToolUse = [
    ...(hooks.PreToolUse ?? []),
    { matcher: SAFE_ALLOW_MATCHER, hooks: [{ type: 'command', command }] },
    ...(botCommand ? [{ matcher: BOT_CREW_ALLOW_MATCHER, hooks: [{ type: 'command', command: botCommand }] }] : [])
  ]
  return { ...settings, hooks }
}
