// 知识库只读在 AI 对话会话上的落地（spec §4.6，Task 11）：把连接表里的库合进角色边界的 caps.paths，
// 以及 Claude 那份 `--settings`（路径 deny 规则 + 按路径模式的写守卫）长什么样。
//
// 纯函数、零 electron（node --test 直接测）；读连接表、写文件、找 node 都在 session.ts。
//
// ★ 零只读库 = 一切照旧：kbPathsFromBases 回 undefined，withKbPaths 原样返回同一个对象，
//   于是 bindRole / 各家 argv / --settings 与改动前逐字相同（kbGuard.test.ts 钉着）。
// ★ 名单走 hook 命令行参数（base64url），不落单独文件：参数写在 main 生成的 `--settings` 里，模型与用户在会话里改不到它
//  （守卫那侧解析失败 fail closed，见 eas-write-guard.mjs 的 parseKbRootsArg）。
import { isBuiltinAgentId } from '../../shared/agentIds.ts'
import { bindRole, type RoleBounds, type KbGuardRoot, type BindingLine, type Enforcement } from '../../shared/roleBinding.ts'
import type { RoleCaps } from '../../shared/types.ts'

/** 与 resources/agent-hooks/eas-write-guard.mjs 的 KB_ROOTS_FLAG 逐字相同（kbGuard.test.ts 交叉核对编解码） */
export const KB_ROOTS_FLAG = '--kb-roots='

export interface KbBaseLike { path: string; perm: 'read' | 'write'; name: string }

/** 连接表 → caps.paths。**至少有一个只读库才返回**（否则 undefined，调用方什么都不加）。
 *  real：库根的真实路径（解开符号链接；拿不到回 null）。和词法路径不同时两种写法都放进去 ——
 *  Claude 的路径规则与 Codex 的包含判断都是按字面比的。 */
export function kbPathsFromBases(bases: readonly KbBaseLike[], real?: (p: string) => string | null, cwd?: string): RoleCaps['paths'] | undefined {
  if (!bases.some((b) => b.perm === 'read')) return undefined
  const out: NonNullable<RoleCaps['paths']> = []
  const seen = new Set<string>()
  const push = (root: string, mode: 'ro' | 'rw', name: string): void => {
    const k = mode + '\0' + root
    if (seen.has(k)) return
    seen.add(k)
    out.push({ root, mode, name })
  }
  for (const b of bases) {
    if (typeof b.path !== 'string' || !b.path) continue
    const mode = b.perm === 'read' ? 'ro' : 'rw'
    push(b.path, mode, b.name)
    let r: string | null = null
    try { r = real ? real(b.path) : null } catch { r = null }
    if (r && r !== b.path) push(r, mode, b.name)
  }
  // 会话目录本身经符号链接落在只读库里（`~/proj -> ~/Vault/sub`）：Codex 的可写根是 cwd 的真实位置、就在库里，
  // 只按字面比会误判成「库不在可写根」。把 cwd 的字面路径也当成该只读库的一个别名放进去 —— Codex 据此退 read-only，
  // Claude 的路径规则与守卫也按这个字面路径拦。拿不到真实路径就不加（字面比较照旧）。
  if (cwd && real) {
    let rc: string | null = null
    try { rc = real(cwd) } catch { rc = null }
    if (rc) {
      for (const b of bases) {
        if (b.perm !== 'read' || typeof b.path !== 'string' || !b.path) continue
        let rr: string | null = null
        try { rr = real(b.path) } catch { rr = null }
        const inside = [b.path, rr].some((root) => !!root && within(rc as string, root))
        const lexInside = [b.path, rr].some((root) => !!root && within(cwd, root))
        if (inside && !lexInside) push(cwd, 'ro', b.name)
      }
    }
  }
  return out
}

/** a 在 b 之内（含相等），纯字面、大小写不敏感（宁严）。 */
function within(a: string, b: string): boolean {
  const k = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const ka = k(a)
  const kb = k(b)
  return ka === kb || ka.startsWith(kb + '/')
}

/** 把 caps.paths 合进角色边界。paths 为 undefined 时**原样返回同一个引用**（零只读库 = 字节级不变）。 */
export function withKbPaths(bounds: RoleBounds | undefined, paths: RoleCaps['paths'] | undefined): RoleBounds | undefined {
  if (!paths || !paths.length) return bounds
  return { ...(bounds ?? {}), caps: { ...(bounds?.caps ?? {}), paths } }
}

/** 守卫名单的 argv 形状：`--kb-roots=<base64url(JSON)>`（字符集 [A-Za-z0-9_-]，不怕 shell 引号）。 */
export function kbGuardArg(roots: readonly KbGuardRoot[]): string {
  return KB_ROOTS_FLAG + Buffer.from(JSON.stringify(roots), 'utf8').toString('base64url')
}

/** 按路径模式要拦的工具：Bash 之外，内置写工具也过守卫（路径 deny 规则之外的第二道：软链、相对路径、.eas-index 由 decide 判） */
export const KB_GUARD_MATCHER = 'Bash|Write|Edit|MultiEdit|NotebookEdit'

/** Claude 那份 `--settings` 的内容（按路径模式）。guardCommand = 已拼好引号的 `"node" "eas-write-guard.mjs"`。 */
export function kbSettingsObject(guardCommand: string, kb: { pathDeny: readonly string[]; kbRoots: readonly KbGuardRoot[] }): Record<string, unknown> {
  return {
    permissions: { deny: [...kb.pathDeny] },
    hooks: {
      PreToolUse: [
        {
          matcher: KB_GUARD_MATCHER,
          hooks: [{ type: 'command', command: `${guardCommand} "${kbGuardArg(kb.kbRoots)}"` }]
        }
      ]
    }
  }
}

// ── Claude `--settings` 的决策与内容（从 session.ts 抽出来，纯函数，好让「零只读库 = 逐字不变」有真钉子）──

export interface KbClaudeGuard { pathDeny: string[]; kbRoots: KbGuardRoot[] }

/** 老的 write:false 写守卫那份 `--settings`（与 be0127a9 时 session.ts 里的字面量逐字相同，kbGuard.test.ts 的金样钉着）。 */
export function plainGuardSettingsObject(guardCommand: string): Record<string, unknown> {
  return {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash',
          hooks: [{ type: 'command', command: guardCommand }]
        }
      ]
    }
  }
}

/** 这次 Claude 会话附哪种 `--settings`：
 *  · writeGuard —— 老的 write:false 守卫（caps.write=false 且 shell 没禁；凡写皆拦，比按路径更严，有它就不叠按路径模式）；
 *  · kb —— 有只读库（caps.paths 里有 ro）时按路径模式；
 *  · none —— 都不附。非 Claude 恒 none。bounds 传合并过 caps.paths 的那份（合并不改 write / shell）。 */
export function guardSettingsPlan(cli: string, bounds: RoleBounds | undefined): { kind: 'none' } | { kind: 'writeGuard' } | { kind: 'kb'; guard: KbClaudeGuard } {
  if (cli !== 'claude') return { kind: 'none' }
  if (bounds?.caps?.write === false && bounds?.caps?.shell !== false) return { kind: 'writeGuard' }
  const c = bindRole(bounds, 'claude', { claudeWriteGuard: true }).claude
  if (!c.kbRoots.some((r) => r.perm === 'read')) return { kind: 'none' }
  return { kind: 'kb', guard: { pathDeny: c.pathDeny, kbRoots: c.kbRoots } }
}

// ── 严格只读（spec §2 决定 6，Task 12）──────────────────────────────────────────────
// 连接表里某个只读库勾了「严格只读」：这家 CLI 对它**给不出硬保证**的会话，自动退成只看不改（并入 write:false + shell:false，
// 之后 bindRole 照老路翻译：Claude `--disallowedTools Write Edit NotebookEdit Bash`、Codex `-s read-only`、omp `--tools` 去掉写与 bash）。
// 判据只有一条：该库按本 CLI 翻译出的 `paths` 强度行是不是**全部 hard**。强度本身由 bindRole 给（不在这里另写一份），
// 所以将来 Claude 的路径规则经真实会话验证、那几行变 hard，严格模式就自然不再退 —— 这里不用改。
// 非严格的只读库永不触发；wiki_* 工具自己按库权限判定，与本开关无关（任何时候都硬）。

export interface StrictBaseLike extends KbBaseLike { strict?: boolean }

export interface StrictCtx {
  /** 会话目录（Codex 判库是否落在可写根里要用；不给 = 判不了 = 不算 hard） */
  cwd?: string
  /** 用户选的 Codex 沙箱档（StartOpts.sandbox） */
  codexSandbox?: string
  /** 库根真实路径（同 kbPathsFromBases 的 real） */
  real?: (p: string) => string | null
  /** 测试 / 将来用：改写某一行强度的判读（默认原样用 bindRole 给的档位） */
  classify?: (line: BindingLine, cli: string, base: KbBaseLike) => Enforcement
}

export interface StrictDemotion { demote: boolean; names: string[] }

/** `cli` 按实际的 agent id 传（内置三家或 ACP 声明的 id，P2b 任务 7）：不是内置三家的走 bindRole 的 ACP / 不认识分支，paths 一律 unsupported，
 *  连着严格只读库 = demote；调用方（`session.ts` 的 `startManagedPane`）对第三方据此直接拒起会话，不退成只看不改。 */
export function strictDemotion(bases: readonly StrictBaseLike[], cli: string, bounds: RoleBounds | undefined, ctx: StrictCtx = {}): StrictDemotion {
  const none: StrictDemotion = { demote: false, names: [] }
  // 角色本来就既不能写也不能跑命令：已经是只看，没有可退的。**只对内置三家成立**（P2b 任务 7 主控裁定）：第三方 ACP agent 的
  // write:false / shell:false 只是 TAVO 替它拒「请示过的」改动，它不请示直接动手的拦不住 —— 照样算给不出硬保证，往下走到 demote
  if (isBuiltinAgentId(cli) && bounds?.caps?.write === false && bounds?.caps?.shell === false) return none
  const names: string[] = []
  for (const b of bases) {
    if (b.perm !== 'read' || !b.strict) continue
    const paths = kbPathsFromBases([b], ctx.real, ctx.cwd)
    const merged = withKbPaths(bounds, paths)
    const lines = bindRole(merged, cli, { claudeWriteGuard: true, cwd: ctx.cwd, codexSandbox: ctx.codexSandbox }).report.filter((l) => l.cap === 'paths')
    const level = (l: BindingLine): Enforcement => (ctx.classify ? ctx.classify(l, cli, b) : l.level)
    // 没有任何强度行 = 翻译没给出保护，按「不硬」处理（宁严）
    if (!lines.length || lines.some((l) => level(l) !== 'hard')) names.push(b.name)
  }
  return names.length ? { demote: true, names: [...new Set(names)] } : none
}

/** 把退化结论并进（已合过 caps.paths 的）角色边界：write:false + shell:false，被点名的只读库打 demoted 标。
 *  不退化 → **原样返回同一个引用**（严格模式没触发 = 字节级不变）。 */
export function applyStrictDemotion(bounds: RoleBounds | undefined, d: StrictDemotion): RoleBounds | undefined {
  if (!d.demote) return bounds
  const caps = bounds?.caps ?? {}
  const paths = caps.paths?.map((p) => (p.mode === 'ro' && p.name && d.names.includes(p.name) ? { ...p, demoted: true } : p))
  return { ...(bounds ?? {}), caps: { ...caps, write: false, shell: false, ...(paths ? { paths } : {}) } }
}
