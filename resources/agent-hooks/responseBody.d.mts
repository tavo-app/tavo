// responseBody.mjs 的手写类型声明（主进程 approvalRoute.ts 直接转导出它，要过 typecheck）。改 .mjs 的导出要跟着改这里。
export declare const APPROVAL_TIMEOUT_MS: number
export declare const HOOK_FETCH_TIMEOUT_MS: number
export declare const hookResponseBody: (decision: 'allow' | 'deny', reason: string) => string
