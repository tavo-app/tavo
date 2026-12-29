// 编排模板（协作面板 P2b T30）：岗位与先后顺序事先写好，编排者按模板派一批 —— 依赖写死在模板里，不靠模型记。
//
// team_spawn 带 `template` 时以模板为底：agents 里同名 role 的 task / accept / cli / model 覆盖模板占位，
// 模板里没有的 role 追加在后面。模板 task 里的 {goal} 换成这一批的目标。
// 内置三个：research / code（P2）与 video（P3 T35，导演是视频导演台的插件岗位，没装导演台时派会被拒并说明原因）。
//
// **代码改动模板只放开发工程师**：开发工程师的角色卡写了 handoffTo（交活被验收后自动叫测试工程师 + 集成工程师），
// 模板里再写「测试工程师等开发工程师」就会派出两份。依赖关系只写一处。
//
// 纯函数，node --test 直接跑。

export interface TemplateAgent { role: string; role_id: string; task: string; after?: string[] }
export interface TeamTemplate { id: string; agents: TemplateAgent[]; /** 自建模板的名字（P3）；内置的没有，界面用词典 */ name?: string }

export const TEAM_TEMPLATES: readonly TeamTemplate[] = [
  {
    id: 'research',
    agents: [
      { role: 'scout-a', role_id: 'scout', task: '围绕「{goal}」做第一路调研：先摸清现状与已有方案，给出至少两个方向的取舍' }, // i18n-allow: 发给 AI 的原文
      { role: 'scout-b', role_id: 'scout', task: '围绕「{goal}」做第二路调研：找外部做法与反例，和第一路互补、别重复' }, // i18n-allow: 发给 AI 的原文
      { role: 'writer', role_id: 'writer', task: '把两路调研的结论写成一份报告：结论先行、分歧显式写出、每条带出处', after: ['scout-a', 'scout-b'] } // i18n-allow: 发给 AI 的原文
    ]
  },
  {
    id: 'code',
    agents: [
      { role: 'builder', role_id: 'builder', task: '实现「{goal}」：在自己的工作树里改，构建通过并亲眼验证效果；交付时列出改了哪些文件、怎么验的' } // i18n-allow: 发给 AI 的原文
    ]
  },
  {
    // 导演 = 视频导演台声明的插件岗位（plugin:<插件 id>:<岗位 id>）；起会话时自带导演台
    id: 'video',
    agents: [
      { role: 'writer', role_id: 'writer', task: '为「{goal}」写短视频脚本：开场钩子、分镜文案、每镜时长与节奏；交付时给出脚本文件路径' }, // i18n-allow: 发给 AI 的原文
      { role: 'director', role_id: 'plugin:eas:video-studio:director', task: '按文案策划交付的脚本，用视频导演台把「{goal}」做成短视频：建项目、排版动效、过闸门后本地导出；交付时给出成片路径', after: ['writer'] } // i18n-allow: 发给 AI 的原文
    ]
  }
]

/** 写进 team_spawn 参数说明的那一行（≤80 字）。改模板要同步改这里 */
export const TEMPLATE_HINT = 'research：两个架构师→文案策划；code：开发工程师（交活后自动叫测试工程师与集成工程师）；video：文案策划→导演（需装视频导演台）' // i18n-allow: MCP 参数说明

/** 模板 + agents 覆盖 → 最终的 agents（交给 checkBatch 校验）。模板不认识返回 error。AI 只用内置的（参数说明是静态的） */
export function expandTemplate(templateId: unknown, goal: string, agents: unknown): { ok: true; agents: Record<string, unknown>[] } | { ok: false; error: string } {
  const t = TEAM_TEMPLATES.find((x) => x.id === templateId)
  if (!t) return { ok: false, error: `没有叫「${String(templateId)}」的模板。可用：${TEAM_TEMPLATES.map((x) => x.id).join(' / ')}` }
  return expandTemplateObj(t, goal, agents)
}

/** 按模板对象展开（内置与自建共用） */
export function expandTemplateObj(t: TeamTemplate, goal: string, agents: unknown): { ok: true; agents: Record<string, unknown>[] } {
  const given = Array.isArray(agents) ? (agents.filter((a) => a && typeof a === 'object') as Record<string, unknown>[]) : []
  const byRole = new Map(given.map((a) => [String(a.role ?? ''), a]))
  const out: Record<string, unknown>[] = t.agents.map((a) => {
    const over = byRole.get(a.role) ?? {}
    return { role: a.role, role_id: a.role_id, task: a.task.replaceAll('{goal}', goal), ...(a.after ? { after: a.after } : {}), ...over }
  })
  for (const a of given) if (!t.agents.some((x) => x.role === a.role)) out.push(a)
  return { ok: true, agents: out }
}

// ── 自建模板（P3 T36）：存在 ~/.eas/team-templates.json，只在界面里用 ──────────────────────

export const USER_TEMPLATES_MAX = 20
const ROLE_RE = /^[a-z][a-z0-9-]{0,23}$/

const cleanStr = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** 读到的 JSON → 能用的自建模板。坏的整个丢掉（不猜）：人数 1–6、角色名合法不重复、after 只指同模板里的人且无环、至少一人不等别人 */
export function sanitizeUserTemplates(raw: unknown): TeamTemplate[] {
  const list = Array.isArray((raw as { templates?: unknown })?.templates) ? (raw as { templates: unknown[] }).templates : []
  const out: TeamTemplate[] = []
  for (const it of list) {
    const o = (it ?? {}) as Record<string, unknown>
    const id = cleanStr(o.id, 40)
    const name = cleanStr(o.name, 40)
    if (!/^u-[a-z0-9-]{1,36}$/.test(id) || !name || out.some((t) => t.id === id)) continue
    const agents: TemplateAgent[] = []
    let bad = false
    for (const a0 of Array.isArray(o.agents) ? o.agents : []) {
      const a = (a0 ?? {}) as Record<string, unknown>
      const role = cleanStr(a.role, 24), roleId = cleanStr(a.role_id, 80), task = cleanStr(a.task, 500)
      if (!ROLE_RE.test(role) || !task || agents.some((x) => x.role === role)) { bad = true; break }
      const after = Array.isArray(a.after) ? [...new Set(a.after.filter((x): x is string => typeof x === 'string'))] : []
      agents.push({ role, role_id: roleId, task, ...(after.length ? { after } : {}) })
    }
    if (bad || !agents.length || agents.length > 6) continue
    const names = new Set(agents.map((a) => a.role))
    if (agents.some((a) => (a.after ?? []).some((r) => !names.has(r) || r === a.role))) continue
    if (agents.every((a) => a.after?.length) || cyclic(agents)) continue
    out.push({ id, name, agents })
    if (out.length >= USER_TEMPLATES_MAX) break
  }
  return out
}

function cyclic(agents: readonly TemplateAgent[]): boolean {
  const deps = new Map(agents.map((a) => [a.role, a.after ?? []]))
  const st = new Map<string, number>()
  const visit = (r: string): boolean => {
    if (st.get(r) === 2) return false
    if (st.get(r) === 1) return true
    st.set(r, 1)
    for (const d of deps.get(r) ?? []) if (visit(d)) return true
    st.set(r, 2)
    return false
  }
  return agents.some((a) => visit(a.role))
}

/** 从一批派活存成模板：任务里的目标原文换成 {goal} 占位（换不到就原样留着） */
export function templateFromBatch(id: string, name: string, goal: string, agents: readonly { role: string; roleId?: string; task: string; after?: string[] }[]): TeamTemplate {
  const g = goal.trim()
  return {
    id, name,
    agents: agents.map((a) => ({ role: a.role, role_id: a.roleId ?? '', task: g ? a.task.split(g).join('{goal}') : a.task, ...(a.after?.length ? { after: a.after } : {}) }))
  }
}
