// 审批 hook 的响应体与超时 —— **唯一一份**（2026-12-06，降熵第一波第 3 步）。
//
// 原来这里和 src/main/agentChat/approvalRoute.ts 各写一份、靠注释互相钉死「改一处必改另一处」。
// 跨进程只在一个方向上 import 不到：hook 是独立 Node 进程，只能跑 .mjs，引不了 TS；
// 反过来 TS 那侧引 .mjs 没问题（主进程已经这样引 mcp/*.mjs）。所以正本放在这里，approvalRoute.ts 直接转导出，
// 测试断言两边是同一个函数（approvalRoute.test.ts）。类型声明在 responseBody.d.mts。

/** 审批等待的超时上限，也是实际生效的上限；兜底一律是 deny。取值理由见 approvalRoute.ts 里 APPROVAL_TIMEOUT_MS 的注释。 */
export const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000

/**
 * hook 脚本 fetch 的兜底超时：服务端超时 + 10 秒缓冲。正常情况下让服务端自己的超时先触发（那边的 deny reason 更精确），
 * 这边只兜底服务端彻底没反应的更坏情况（TAVO 崩了但端口还占着，连接能建立却永远不回应）。
 */
export const HOOK_FETCH_TIMEOUT_MS = APPROVAL_TIMEOUT_MS + 10_000

/** hook 响应体：Claude Code 认的那个形状（实测确认过）。 */
export const hookResponseBody = (decision, reason) =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: reason
    }
  })
