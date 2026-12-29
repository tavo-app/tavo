// 一个「批次」的校验。批次是这套系统的一等公民：**确认的单位、计费的单位、叫停的单位**。
//
// 校验放在纯函数里而不是散在 MCP handler 中，是因为它要挡的是一个跑飞的 agent：
// 它可能一次要开 20 个 agent、可能把 task 写成空字符串、可能角色重名。
// 这些都要在**弹窗之前**挡掉 —— 让用户看到一张荒唐的清单本身就是一种伤害。
//
// 纯函数、不引 electron/react，node --test 直接跑。
import { isKnownAgentId, UNATTENDED_AGENT_IDS, type BuiltinAgentId } from '../../../../shared/agentIds.ts'

/** 一批最多几个 agent。
 *
 *  定 6 而不是更多：CCteam 的默认角色表也就 4–6 个，再多的话
 *  ① 那张确认清单一屏放不下、人不会认真看，② 并行烧的额度不是线性增长而是同时爆发。
 *  真需要更多，分两批 —— 那样每批都会重新确认一次，正是我们要的。 */
export const MAX_AGENTS = 6
/** 角色名长度上限。它要显示在面板一行里，还要当目录名 */
export const ROLE_MAX = 24

export interface AgentSpec {
  /** kebab-case，同时是 .plans/ 下的目录名和面板上的一行 */
  role: string
  /** 派给它的任务，一句话。会作为首条消息的一部分投递过去 */
  task: string
  /** 需要的 CLI 能力。运行时按它匹配可用 CLI —— **不绑 CLI 名字**，
   *  绑了的话那个 CLI 没装就整批起不来（见方案「CLI 兼容」一节） */
  needs?: string[]
  /** 有得选时的偏好，软的 */
  prefer?: string[]
  /** 隔离方式。**只有写码的角色才该要 `worktree`**。
   *
   *  并发写同一个仓库是**静默覆盖**（A 读、B 读、A 写、B 写，A 的改动消失且没人报错，
   *  不是 git 冲突那种至少会吵一声的情况）——方案 E-07，这是第三期唯一的硬障碍。
   *  worktree 让每人一棵独立工作树，改坏了整个删掉，主工作区一个字没动。
   *
   *  **默认 none**：隔离要一份磁盘、一条分支、收活时还要合，只读角色白拿这些代价。 */
  isolation?: 'worktree' | 'none'
  /** 套哪张角色卡（`AgentRole.id`）。填了就把那张卡的契约 / 能力边界 / 默认模型套到这个 agent 上。
   *  MCP 入参叫 `role_id`（与 `estimate_tokens` 同风格），内部叫 `roleId`。 */
  roleId?: string
  /** 显式指定这个成员用哪家（claude / codex / omp）。**是请求不是保证**：那家没装或没登录时
   *  按 teamCli.ts 的顺序退到能用的，批次确认卡上写明为什么换了 */
  // 团队成员的 cli 只认无人值守名单（= 内置三家，teamCli 的退让顺序只排这三家）：P2b 放宽 AgentId 时这里不跟着放宽。
  cli?: BuiltinAgentId
  /** 指定模型。只在实际选中的 CLI 正是 `cli` 时生效（模型名换一家就不认识了）；没指定 = 角色卡 / CLI 默认 */
  model?: string
  /** 验收标准（P2）：上级验收交付时对照的那几条。进简报与消息账本的 assign；没写 = 上级按 task 自己判 */
  accept?: string
  /** 等同一批里哪些人的交付**被验收后**再开工（role 名，P2b）。等的期间不起进程、不占名额，花名册里记成待开工 */
  after?: string[]
}

export interface BatchSpec {
  /** 这一批要达成什么，一句话。用户靠它判断值不值得开工 */
  goal: string
  agents: AgentSpec[]
  /** AI 自己的用量预估（token）。**允许没有**，也不保证准 ——
   *  面板会同时显示真实累计，估不准不要紧，看得见就行 */
  estimateTokens?: number
}

export type BatchCheck = { ok: true; spec: BatchSpec } | { ok: false; error: string }

const ROLE_RE = /^[a-z][a-z0-9-]*$/

/** 校验一批。**一条不合格就整批拒绝**，不做部分放行 ——
 *  半个团队比没有团队更糟（方案 E-03）。
 *
 *  `opts.knownRoleIds` **可选** —— 纯函数不猜环境：调用方（mcpHandler）手上有角色卡列表就传，
 *  没传就不校验 `roleId` 是否存在，只做格式层面的透传。 */
export function checkBatch(raw: unknown, opts: { knownRoleIds?: readonly string[] } = {}): BatchCheck {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'batch 必须是一个对象' }
  const b = raw as Record<string, unknown>

  const goal = typeof b.goal === 'string' ? b.goal.trim() : ''
  if (!goal) return { ok: false, error: 'goal 必填：这一批要达成什么，一句话。用户靠它决定要不要开工' }
  if (goal.length > 200) return { ok: false, error: 'goal 太长了（上限 200 字），一句话说清就行' }

  if (!Array.isArray(b.agents) || b.agents.length === 0) {
    return { ok: false, error: 'agents 必填：至少一个 agent，每个要有 role 和 task' }
  }
  if (b.agents.length > MAX_AGENTS) {
    return {
      ok: false,
      error: `一批最多 ${MAX_AGENTS} 个 agent（收到 ${b.agents.length} 个）。分两批派 —— 每批都会重新确认一次`
    }
  }

  const agents: AgentSpec[] = []
  const seen = new Set<string>()
  for (const [i, a0] of b.agents.entries()) {
    if (!a0 || typeof a0 !== 'object') return { ok: false, error: `第 ${i + 1} 个 agent 不是对象` }
    const a = a0 as Record<string, unknown>
    const role = typeof a.role === 'string' ? a.role.trim() : ''
    const task = typeof a.task === 'string' ? a.task.trim() : ''
    if (!ROLE_RE.test(role)) {
      return { ok: false, error: `第 ${i + 1} 个的 role「${role}」不合法：小写字母开头，只能用小写字母、数字、连字符` }
    }
    if (role.length > ROLE_MAX) return { ok: false, error: `role「${role}」太长（上限 ${ROLE_MAX}）` }
    // 重名会让两个 agent 写进同一个 .plans/<role>/ 目录，互相盖掉对方的 findings
    if (seen.has(role)) return { ok: false, error: `role「${role}」重复了 —— 同名的两个 agent 会写进同一个目录、互相覆盖` }
    seen.add(role)
    if (!task) return { ok: false, error: `「${role}」没有 task：派活必须说清干什么，否则它开局就得反问` }
    if (task.length > 500) return { ok: false, error: `「${role}」的 task 太长（上限 500 字），细节写进 .plans/，别塞进首条消息` }

    const needs = Array.isArray(a.needs) ? a.needs.map((x) => String(x)).filter(Boolean) : undefined
    const prefer = Array.isArray(a.prefer) ? a.prefer.map((x) => String(x)).filter(Boolean) : undefined
    // 隔离只认严格的 'worktree'，其余（含没写、写错、大小写不同）一律 none。
    // **不猜**：猜错的方向是给只读角色白建一棵工作树，或者更糟 ——
    // 把写码 agent 当成只读放进主工作区，那就是 E-07 那个静默覆盖
    const isolation = a.isolation === 'worktree' ? ('worktree' as const) : undefined
    // role_id 是 MCP 入参（与 estimate_tokens 同风格），roleId 是内部字段，两个都收
    const roleIdRaw = typeof a.role_id === 'string' ? a.role_id : typeof a.roleId === 'string' ? a.roleId : ''
    const roleId = roleIdRaw.trim() || undefined
    if (roleId && opts.knownRoleIds && !opts.knownRoleIds.includes(roleId)) {
      return {
        ok: false,
        error: `「${role}」的 role_id「${roleId}」不存在。可用的角色卡：${opts.knownRoleIds.join(', ')}（不填 = 无角色）`
      }
    }
    // cli 写了就必须在无人值守名单里（= 内置三家，P2b 任务 9）—— 写错不猜成别家（猜错 = 用户以为派给了 Codex，实际跑的是 Claude）。
    // 声明表里的 ACP agent 单独说清「这家第一版不当团队成员」，免得 AI 以为拼错了反复改写法重试
    const cli = typeof a.cli === 'string' && a.cli.trim() ? a.cli.trim() : undefined
    if (cli && !(UNATTENDED_AGENT_IDS as readonly string[]).includes(cli)) {
      const why = isKnownAgentId(cli) ? '这家第一版不当团队成员' : '不认识' // i18n-allow: 回给 AI 的工具结果
      return { ok: false, error: `「${role}」的 cli「${cli}」${why}，只能是 ${UNATTENDED_AGENT_IDS.join(' / ')}（不填 = 按角色卡与本机情况挑）` } // i18n-allow: 回给 AI 的工具结果
    }
    // 模型名会原样进 CLI 参数：「-」开头会被当成另一个 flag，一律拒
    const model = typeof a.model === 'string' && a.model.trim() ? a.model.trim() : undefined
    if (model && (model.length > 120 || model.startsWith('-') || /\s/.test(model))) {
      return { ok: false, error: `「${role}」的 model「${model.slice(0, 40)}」不合法：不能以 - 开头、不能有空白、上限 120 字` }
    }
    const after = Array.isArray(a.after) ? [...new Set(a.after.filter((x): x is string => typeof x === 'string' && ROLE_RE.test(x)))] : []
    if (after.includes(role)) return { ok: false, error: `「${role}」的 after 里写了它自己 —— 自己等自己永远开不了工` }
    const accept = typeof a.accept === 'string' && a.accept.trim() ? a.accept.trim() : undefined
    if (accept && accept.length > 500) return { ok: false, error: `「${role}」的 accept 太长（上限 500 字）：写成几条能对照检查的标准` }
    agents.push({
      role, task, needs, prefer,
      ...(accept ? { accept } : {}),
      ...(after.length ? { after } : {}),
      ...(isolation ? { isolation } : {}),
      ...(roleId ? { roleId } : {}),
      ...(cli ? { cli: cli as AgentSpec['cli'] } : {}),
      ...(model ? { model } : {})
    })
  }

  // after 只能指向同一批里的人，且至少一个人不等别人（不然这批谁也开不了工）
  const names = new Set(agents.map((x) => x.role))
  for (const x of agents) {
    const unknown = (x.after ?? []).filter((r) => !names.has(r))
    if (unknown.length) return { ok: false, error: `「${x.role}」的 after 写了这批里没有的人：${unknown.join('、')}` }
  }
  if (agents.length && agents.every((x) => x.after?.length)) return { ok: false, error: '每个人都在等别人，这批谁也开不了工：至少一个人的 after 要空着' }
  if (hasCycle(agents)) return { ok: false, error: 'after 里有循环等待（A 等 B、B 又等 A），这批开不了工' }
  const est = typeof b.estimateTokens === 'number' && b.estimateTokens > 0 ? b.estimateTokens : undefined
  return { ok: true, spec: { goal, agents, estimateTokens: est } }
}

/** after 有没有循环等待（A 等 B、B 等 A，或更长的环） */
function hasCycle(agents: readonly AgentSpec[]): boolean {
  const deps = new Map(agents.map((a) => [a.role, a.after ?? []]))
  const state = new Map<string, 1 | 2>()
  const visit = (r: string): boolean => {
    if (state.get(r) === 2) return false
    if (state.get(r) === 1) return true
    state.set(r, 1)
    for (const d of deps.get(r) ?? []) if (visit(d)) return true
    state.set(r, 2)
    return false
  }
  return agents.some((a) => visit(a.role))
}
