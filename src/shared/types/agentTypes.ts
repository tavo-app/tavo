import type { AgentId } from '../agentIds'

// 不跟 AgentId 收：这是「走 CLI 登录、画布节点 / pty 识别靠它穷举的那两家」，omp 不在其中。
/**
 * Eas-Term 适配的 AI CLI。**加新 CLI 只改这一行。**
 *
 * 这个联合原来是字面量散落在 29 处 / 14 个文件里（agent 探测、安装建议、hook、
 * 角色的 model/effort 键、pty 的进程名识别、画布节点持久化、五个渲染层组件…）。
 * 那种形态下加一个 CLI 要手工找齐全部出现点，**漏一处不报错** ——
 * 比如漏了 pty.ts 的 agentOnTty，新 CLI 在终端里跑起来通知系统认不出它，
 * 功能"能用"但一路静默。收成别名之后，漏的地方编译器会直接指出来。
 */
export type AgentKind = 'claude' | 'codex'

/** harness 的标识（= `AgentId` 的别名，名单收拢在 `agentIds.ts`）。**只用于角色卡**（model / effort / raw 按它分键，绑定层按它选列）。
 *  `AgentKind` 仍是 'claude' | 'codex' —— pty 进程识别、探测表、画布节点都靠它穷举，扩它会牵一大片。 */
export type HarnessId = AgentId

/** 角色的能力意图。**只能收紧，不能放开**：值域是 `false`，缺省即允许。
 *  这样「一张空卡 = 运维工程师」在类型上成立，也不会出现角色把 CLI 默认关掉的东西打开。 */
export interface RoleCaps {
  /** Explicit request for a read-only native local execution sandbox. Distinct from disabling edit tools. */
  requireLocalReadOnly?: true
  /** 不许改文件 */
  write?: false
  /** 不许跑命令 */
  shell?: false
  /** 不许生图（红线） */
  imageGen?: false
  mcp?: {
    /** 精确的 MCP server 名 */
    denyServers?: string[]
    /** 工具名或通配（`*image*`），**不带** `mcp__` 前缀；也认精确形状
     *  `<server>__<tool>`（Codex 上会按工具名硬摘，不必牺牲整个 server） */
    denyTools?: string[]
  }
  /** 按路径的能力（知识库，spec §4.6）：`ro` 的库不许改，`rw` 的库可改（列出来是给 Claude 写守卫判软链 / .eas-index 用）。
   *  **只由主进程在起会话时按连接表合进来**（session.ts），渲染层传来的一律被 safeRoleBounds 丢掉；角色卡里不存。
   *  name 只用于拒绝文案（给模型看库名，不给路径）。翻译见 roleBinding.ts 的 paths 分支。
   *  demoted：「严格只读」让这个库把本会话退成了只看不改（kbGuard.ts 的 applyStrictDemotion 打的标，只用来在报告里点名）。 */
  paths?: { root: string; mode: 'ro' | 'rw'; name?: string; demoted?: boolean }[]
}

/** 逃生口：某家独有、意图模型表达不了的原始参数。只在对应 harness 生效。 */
export interface RoleRaw {
  claude?: { deny?: string[] }
  codex?: { disable?: string[] }
  omp?: { removeTools?: string[] }
}

/** Agent 角色：把每次开终端要重复交代的东西固化成一份可执行配置。
 *  注意它不是人设——真正起作用的是模型档位、产出契约、工具边界。 */
export interface AgentRole {
  id: string
  name: string
  /** 一句话说明（抽屉里显示） */
  desc: string
  /** main = 沿项目生命周期的主序列；output = 横切的产出型 */
  group: 'main' | 'output'
  /** 角色色（#rrggbb）。只管头像和色点长什么样，不参与任何能力判断 */
  color: string
  /** 头像用哪张预设脸（预设 id，表在 `renderer/src/ui/mascot/roleFaceShapes.ts`）。只对自建角色有意义：
   *  内置角色的脸跟着角色 id 走、不看这一项；没填或认不出 = 团子。取头像一律走 `ui/mascot/roleFaceOf.ts` */
  face?: string
  /** 用哪个 CLI。auto = 装了哪个用哪个，都装则用上次用的。
   *  **可以是 omp**（2026-10-20 起）—— 但终端里的代理命令条只会起 claude / codex，
   *  那里遇到 omp 当作没钉（现在只剩 canvasSlice 角色开终端那一处；`CanvasAgentBar` 2026-12-15 已删） */
  kind: HarnessId | 'auto'
  /** 什么时候该叫这个专家，一句话（≤120 字）。显示在角色卡详情与专家库的悬停提示里；**不会发给 AI**（AI 认内置角色靠 team_spawn 的 role_id 说明） */
  when?: string
  /** 钉的 CLI 没装 / 没登录时退到哪一家。没填 = 按偏好与上次用的挑（features/team/teamCli.ts） */
  fallback?: HarnessId
  /** 它能往下派哪些角色（角色卡 id，≤4，协作面板 P2b）。没填 = 不能下派。
   *  团队最多三层：编排者直接派的成员按这张清单再派一层，第二层的成员不能再派（teamIdentity.ts 兜底） */
  delegates?: string[]
  /** 它的交付**被验收后**自动叫谁（角色卡 id，≤2）。只触发一层、在已批预算内才自动放行，超了弹确认卡（P2b） */
  handoffTo?: string[]
  /** 单次预算上限（美元，0–20）。派它时按这个数估价、切预算；没填按岗位默认 */
  budgetUsd?: number
  /** 模型 / 思考档位按 harness 各存一套，切 CLI 互不覆盖。omp 的 model 填 selector（`provider/model`），effort 填 thinking 档位 */
  model?: Partial<Record<HarnessId, string>>
  effort?: Partial<Record<HarnessId, string>>
  /** 职责契约：产出什么、落在哪、什么算做完。启动时拼进命令 */
  contract: string
  /** 能力意图，由 `shared/roleBinding.ts` 翻成各家参数 */
  caps?: RoleCaps
  /** 各家独有的原始参数（逃生口） */
  raw?: RoleRaw
  /** 起会话时是否隔离到自己的 worktree。**缺省 none，不推断**（沿用 team_spawn 的纪律：
   *  系统不会替你判断这个角色写不写代码）。写码角色选 worktree，主工作区就不被动。 */
  isolation?: 'worktree' | 'none'
  /** 内置角色：可改可删，删了能一键恢复 */
  builtin?: boolean
  /** 插件岗位（协作面板 P3 T35）：来自哪个插件。只在渲染层现取现合（features/team/pluginRoles.ts），
   *  **从不进 store 的 roles、从不存盘**；有这个字段的卡只读 */
  plugin?: { id: string; name: string }
}
