// eas-write-guard.mjs 是给 Claude Code 当外部进程跑的独立脚本（不能 import electron），
// 在 TS 世界里被消费的入口是 `isWriteCommand`（writeGuard.test.ts）与按路径模式的几个导出（writeGuardKb.test.ts），
// 而这份 .mjs 本身不经 tsc 编译，需要一份手写的类型声明让测试文件过 typecheck。
// **改 .mjs 里这些导出的签名，这份声明要跟着改**——两者没有自动同步机制。
export declare function isWriteCommand(cmd: string): boolean

export interface KbGuardRoot { root: string; perm: 'read' | 'write'; name?: string }
export declare const KB_ROOTS_FLAG: '--kb-roots='
export declare function encodeKbRoots(roots: readonly KbGuardRoot[]): string
export declare function parseKbRootsArg(argv: readonly string[]): { mode: 'none' } | { mode: 'broken' } | { mode: 'kb'; roots: KbGuardRoot[] }
export declare function bashWriteTargets(cmd: string, cwd: string | null): { targets: string[]; unknownCwds: (string | null)[]; unknownTexts: string[]; unknownWide: boolean }
export declare function kbDecision(
  payload: { tool_name?: string; tool_input?: Record<string, unknown>; cwd?: string },
  roots: readonly KbGuardRoot[] | null,
  opts?: {
    fs?: { real(p: string): string; isSymlink(p: string): boolean }
    caseInsensitive?: boolean
    /** kbPolicy.mjs 模块（main() 里动态 import）；不给 = 加载失败，写类 fail closed */
    policy?: typeof import('./kbPolicy.mjs')
  }
): string | null
