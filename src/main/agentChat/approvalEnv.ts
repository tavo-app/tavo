
/**
 * @param sessionId 这个会话的 id
 * @param skipApprovalHook 这个会话跳过审批 hook（= 没启用审批）。
 *   **undefined 按「跳过」算**（见下）。
 */
export function approvalEnv(
  sessionId: string,
  skipApprovalHook: boolean | undefined
): Record<string, string> {
  // 只有**明确**要审批（=== false）才打标记。
  //
  // undefined 走哪一支是有讲究的：SessionRecord 里这个字段是可选的，从磁盘恢复的
  // 老会话记录可能没有它。倒过来判（undefined 当成「要审批」）的话，那些老会话
  // 一恢复就又被残留 hook 拦上了 —— 而这正是要修的毛病。
  // 所以缺省一律按「不打标记」处理：放行是安全的默认，拦截不是。
  if (skipApprovalHook !== false) return {}
  return { EAS_AGENT_CHAT_SESSION: sessionId }
}
