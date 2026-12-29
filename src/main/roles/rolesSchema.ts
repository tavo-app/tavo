// 角色存档的清洗与 v1 → v2 迁移。**零 electron 依赖**，`roles.ts` 调它，测试裸跑。
//
// 逐条规范化：坏的那条丢掉而不是整份失败（同 canvasSlice 的 sanitizeCanvas 的思路）。
// 这文件用户和外部工具都能改，一条坏数据不该让整个角色系统失效。
// 认不认得 agent 名字用存取名单 `isKnownAgentId`（静态、不看开关与 release，P2b 任务 6）：按开关清洗会让开关一关，
// roles.json 里按新 agent 写的 kind / fallback / model / effort 被清掉、再存盘就永久没了（评审 M4）。
import type { AgentRole, HarnessId, RoleCaps, RoleRaw } from '../../shared/types'
import { CLAUDE_WRITE_TOOLS, IMAGE_MCP_PATTERNS } from '../../shared/roleBinding.ts' // 带 .ts：本文件要在 node --test 下裸跑
import { BUILTIN_AGENT_IDS, isBuiltinAgentId, isKnownAgentId } from '../../shared/agentIds.ts'

export const ROLES_FILE_VERSION = 2

function str(v: unknown, dflt = ''): string {
  return typeof v === 'string' ? v : dflt
}
/** 按 agent 分键的取值（model / effort）。内置三家的键照旧按固定顺序在前（只有内置三家时输出逐字节同从前），
 *  声明表里的 ACP agent 跟在后面、按原文顺序；认不出的键丢掉。 */
function strMap(v: unknown): Partial<Record<HarnessId, string>> {
  const o = (v ?? {}) as Record<string, unknown>
  const out: Partial<Record<HarnessId, string>> = {}
  const keep = (k: HarnessId): void => {
    if (typeof o[k] === 'string' && o[k]) out[k] = o[k] as string
  }
  for (const k of BUILTIN_AGENT_IDS) keep(k)
  for (const k of Object.keys(o)) if (!isBuiltinAgentId(k) && isKnownAgentId(k)) keep(k)
  return out
}
/** 全是非空字符串才收；否则整条当没有（安全边界上不做「部分接受」） */
function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || !v.length) return undefined
  return v.every((x) => typeof x === 'string' && x) ? (v as string[]) : undefined
}

/** `raw` 逃生口专用：条目被 `bindRole`（roleBinding.ts）原样拼进 CLI 参数列表——
 *  一个 `-` 开头的条目不是「一个要 deny 的名字」，是一个新的 flag：`raw.claude.deny`
 *  里混进一条 `--foo` 会变成 `--disallowedTools Bash --foo`，被 CLI 解析成我们没打算
 *  传的选项。这里丢弃这类条目；过滤完空了就当没给这条，跟 strList 的「不部分接受」
 *  同一个理由——静默变成半份限制比明确报错更危险。 */
function strListNoFlags(v: unknown): string[] | undefined {
  const l = strList(v)
  if (!l) return undefined
  const filtered = l.filter((x) => !x.startsWith('-'))
  return filtered.length ? filtered : undefined
}

/** v1 的 `tools` → v2 的 `caps` + `raw`。规则见 spec 6.6。 */
export function migrateToolsV1(tools: { allow?: unknown; deny?: unknown; denyServers?: unknown } | undefined): {
  caps?: RoleCaps
  raw?: RoleRaw
  droppedAllow: string[]
} {
  const deny = new Set(strList(tools?.deny) ?? [])
  const caps: RoleCaps = {}
  if (deny.has('Write') && deny.has('Edit')) {
    caps.write = false
    for (const t of CLAUDE_WRITE_TOOLS) deny.delete(t)
  }
  if (deny.has('Bash')) {
    caps.shell = false
    deny.delete('Bash')
  }
  const imagePrefixed = IMAGE_MCP_PATTERNS.map((p) => `mcp__${p}`)
  if (imagePrefixed.every((p) => deny.has(p))) {
    caps.imageGen = false
    for (const p of imagePrefixed) deny.delete(p)
  }
  const denyTools = [...deny].filter((d) => d.startsWith('mcp__')).map((d) => d.slice('mcp__'.length))
  for (const d of denyTools) deny.delete(`mcp__${d}`)
  const denyServers = strList(tools?.denyServers)
  if (denyServers || denyTools.length) {
    caps.mcp = { ...(denyServers ? { denyServers } : {}), ...(denyTools.length ? { denyTools } : {}) }
  }
  const leftover = [...deny]
  return {
    caps: Object.keys(caps).length ? caps : undefined,
    raw: leftover.length ? { claude: { deny: leftover } } : undefined,
    droppedAllow: strList(tools?.allow) ?? []
  }
}

function sanitizeCaps(v: unknown): RoleCaps | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, unknown>
  const caps: RoleCaps = {}
  if (o.requireLocalReadOnly === true) { caps.requireLocalReadOnly = true; caps.write = false }
  if (o.write === false) caps.write = false
  if (o.shell === false) caps.shell = false
  if (o.imageGen === false) caps.imageGen = false
  const m = (o.mcp ?? {}) as Record<string, unknown>
  const denyServers = strList(m.denyServers)
  const denyTools = strList(m.denyTools)
  if (denyServers || denyTools) caps.mcp = { ...(denyServers ? { denyServers } : {}), ...(denyTools ? { denyTools } : {}) }
  return Object.keys(caps).length ? caps : undefined
}

/** 逃生口只有内置三家各自的形状（`RoleRaw` 只有这三个键，ACP agent 没有 raw 可言，任务 7「raw 不适用」），
 *  所以这里按形状逐家取、不查名单；别的键（含声明表里的 ACP id）照旧丢——安全边界上不原样保留看不懂的内容。 */
function sanitizeRaw(v: unknown): RoleRaw | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const o = v as Record<string, Record<string, unknown> | undefined>
  const raw: RoleRaw = {}
  const cd = strListNoFlags(o.claude?.deny)
  const xd = strListNoFlags(o.codex?.disable)
  const od = strListNoFlags(o.omp?.removeTools)
  if (cd) raw.claude = { deny: cd }
  if (xd) raw.codex = { disable: xd }
  if (od) raw.omp = { removeTools: od }
  return Object.keys(raw).length ? raw : undefined
}

/** 角色卡上认识的字段。**不认识的原样保留**（见 sanitizeRoles 末尾）——
 *  新版加的字段（when / fallback / kind:'omp' 这类）被旧版读一遍再写回就没了，
 *  这一版起至少不再由我们自己丢掉以后版本的字段。`tools` 是 v1 遗留，迁移后不再写回。 */
const KNOWN_ROLE_KEYS = new Set([
  'id', 'name', 'desc', 'group', 'color', 'kind', 'when', 'fallback', 'model', 'effort',
  'contract', 'caps', 'raw', 'isolation', 'builtin', 'tools', 'delegates', 'handoffTo', 'budgetUsd', 'face',
  // 插件岗位的来源标记：列在这里 = 不当未知字段原样带出，又没有输出它的逻辑 → 存盘时丢掉（只在渲染层现取现合）
  'plugin'
])
export const ROLE_WHEN_MAX = 120
export const ROLE_DELEGATES_MAX = 4
export const ROLE_HANDOFF_MAX = 2
export const ROLE_BUDGET_MAX = 20
/** 头像预设 id 的写法（小写字母开头，字母 / 数字 / 连字符，最长 32） */
const ROLE_FACE_ID = /^[a-z][a-z0-9-]{0,31}$/

/** 角色 id 列表：只收合法 id、去重、去掉自己（自己派自己 = 无限递归），截到上限 */
function roleIdList(v: unknown, self: string, max: number): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) if (typeof x === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(x) && x !== self && !out.includes(x)) out.push(x)
  return out.slice(0, max)
}

/** kind / fallback：内置三家 + 声明表里的 ACP agent 原样留；真不认识的当没有（kind 落 auto） */
function harnessOf(v: unknown): HarnessId | undefined {
  return isKnownAgentId(v) ? v : undefined
}

/** 不认识的字段：只收 JSON 能原样写回的值，丢掉原型污染类的键 */
function unknownFields(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(r)) {
    if (KNOWN_ROLE_KEYS.has(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    if (v === undefined || typeof v === 'function') continue
    out[k] = v
  }
  return out
}

/** v1 与 v2 记录都收：有 `caps` 按 v2；否则有 `tools` 就迁移。输出永远是 v2 形状（不带 tools）。 */
export function sanitizeRoles(raw: unknown): AgentRole[] {
  const list = (raw as { roles?: unknown } | null)?.roles
  if (!Array.isArray(list)) return []
  const out: AgentRole[] = []
  const seen = new Set<string>()
  for (const it of list) {
    const r = (it ?? {}) as Record<string, unknown>
    const id = str(r.id).trim()
    const name = str(r.name).trim()
    // 插件岗位（plugin:<插件>:<岗位>）只在渲染层现取现合，从不存盘：混进来的一律丢掉（插件卸了不留死卡）
    if (!id || !name || seen.has(id) || id.startsWith('plugin:')) continue
    seen.add(id)
    const k = str(r.kind, 'auto')
    let caps = sanitizeCaps(r.caps)
    let rawArgs = sanitizeRaw(r.raw)
    if (!caps && !rawArgs && r.tools && typeof r.tools === 'object') {
      const m = migrateToolsV1(r.tools as Record<string, unknown>)
      caps = m.caps
      rawArgs = m.raw
      if (m.droppedAllow.length) console.warn(`[roles] 角色 ${id} 的 tools.allow 已弃用，丢弃：${m.droppedAllow.join(', ')}`)
    }
    const when = str(r.when).trim().slice(0, ROLE_WHEN_MAX)
    const fallback = harnessOf(r.fallback)
    const delegates = roleIdList(r.delegates, id, ROLE_DELEGATES_MAX)
    const handoffTo = roleIdList(r.handoffTo, id, ROLE_HANDOFF_MAX)
    const budgetUsd = typeof r.budgetUsd === 'number' && r.budgetUsd > 0 && r.budgetUsd <= ROLE_BUDGET_MAX ? Math.round(r.budgetUsd * 100) / 100 : undefined
    // 头像只认「写法像预设 id」的短字符串，不核对是不是现有的预设：预设表在界面那一侧，
    // 以后版本加的预设被这一版读写一遍不该丢；认不出的由界面画成团子
    const face = typeof r.face === 'string' && ROLE_FACE_ID.test(r.face) ? r.face : undefined
    out.push({
      ...unknownFields(r),
      id,
      name,
      desc: str(r.desc),
      group: r.group === 'main' ? 'main' : 'output',
      color: str(r.color, '#a3a3a3'),
      kind: harnessOf(k) ?? 'auto',
      ...(when ? { when } : {}),
      // 备选和钉的是同一家没有意义，当没填
      ...(fallback && fallback !== k ? { fallback } : {}),
      // 空数组也留着 = 「明确不让下派 / 不自动叫人」；不写这个字段才按内置默认补（roles.ts reconcileBuiltins）
      ...(Array.isArray(r.delegates) ? { delegates } : {}),
      ...(Array.isArray(r.handoffTo) ? { handoffTo } : {}),
      ...(budgetUsd ? { budgetUsd } : {}),
      ...(face ? { face } : {}),
      model: strMap(r.model),
      effort: strMap(r.effort),
      contract: str(r.contract),
      ...(caps ? { caps } : {}),
      ...(rawArgs ? { raw: rawArgs } : {}),
      ...(r.isolation === 'worktree' ? { isolation: 'worktree' as const } : {}),
      builtin: r.builtin === true
    })
  }
  return out
}
