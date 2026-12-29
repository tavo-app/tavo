// kbPolicy.mjs（src/main/wiki/policy.ts 的照抄版，给 Claude 写守卫用）的手写类型声明，供 policyParity.test.ts 过 typecheck。
// 签名与 policy.ts 的 decideForRoots / resolveForPolicy 一致；改 .mjs 的导出要跟着改这里。
import type { PolicyFs, PolicyOpts, PolicyResult, PolicyRoot } from '../../src/main/wiki/policy.ts'
export declare function decideForRoots(roots: readonly PolicyRoot[], absPath: string, op: string, fs: PolicyFs, opts?: PolicyOpts): PolicyResult
export declare function resolveForPolicy(absPath: string, io: { realpath(p: string): string; isSymlink(p: string): boolean }): string | null
export declare function nodePolicyFs(): PolicyFs
