
/** 服务器名 → 免点的工具名 */
export const FREE_TOOLS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'eas-term': Object.freeze([
    'card_info', 'card_list', 'card_choose', 'card_confirm', 'card_form', 'card_slider', 'card_team',
    'canvas_get_state', 'canvas_list_frames', 'canvas_latest_snapshot', 'browser_routes', 'plugin_list', 'plugin_check',
    'team_status', 'merge_preflight', 'repo_impact'
  ]),
  'bizone-canvas': Object.freeze([
    'list_models', 'get_workspace_overview', 'get_project_info', 'list_projects', 'list_nodes', 'get_node', 'list_connections',
    'list_groups', 'get_group', 'get_generation_status', 'get_generation_request', 'get_user_billing_tier'
  ])
})

/** MCP 工具名怎么拆（P2g：多了 goose / Droid / Cline 的 `<服务器>__<工具>`） */
export type McpSplit = 'server_tool' | 'mcp__server__tool' | 'server__tool'

/** 一次请示里认出来的工具身份（P2g 任务 3，`translator.ts` 的 `toolIdentityOf` 按声明解读出来的）。都没有 = 名字不明。
 *  · `name`：它自己写的完整工具名（按名拒、按名推 kind 都用它）；`split`：这个名字里 MCP 工具怎么拆（声明说了才有）
 *  · `mcp`：结构化给出的服务器 + 工具（Kiro、Gemini），只来自声明的 `askToolFrom.mcp: { server, tool }` */
export interface ToolIdentity {
  name?: string
  split?: McpSplit
  mcp?: { server: string; tool: string }
}

/** 这次请示的是不是免点的工具：`'any'` 不论从哪发来；`'desk'` 只在电脑前亲手发的那一轮 —— 笔纵没开着时，看一眼也会在后台把它打开
 *  （`bizoneRuntime.ts` 的 ensureRunning），别处发来的不许替用户开应用。
 *  新写法 `freeToolOf(身份, attached)`：结构化的 `mcp` 优先，否则按 `split` 拆 `name`；旧写法 `freeToolOf(name, form, attached)` 是它的薄包装。
 *  `form`：这家请示时怎么带工具名（没声明 = 不认）；`attached`：这段对话现在接着的服务器名，没接的同名不是我们的 */
export function freeToolOf(id: ToolIdentity, attached: readonly string[]): 'any' | 'desk' | undefined
export function freeToolOf(name: unknown, form: McpSplit | undefined, attached: readonly string[]): 'any' | 'desk' | undefined
export function freeToolOf(a: unknown, b: unknown, c?: readonly string[]): 'any' | 'desk' | undefined {
  // 第二个参数是数组 = 新写法（旧写法的 form 永远不是数组）
  if (Array.isArray(b)) return identityFree(a as ToolIdentity, b as readonly string[])
  return nameFree(a, b as McpSplit | undefined, c ?? [])
}

function identityFree(id: ToolIdentity, attached: readonly string[]): 'any' | 'desk' | undefined {
  if (!id || typeof id !== 'object') return undefined
  const m = id.mcp
  if (m) {
    // 结构化身份：服务器要是这段对话真接着的、(服务器, 工具) 要在名单里一字不差
    if (typeof m.server !== 'string' || typeof m.tool !== 'string') return undefined
    const ok = attached.includes(m.server) && Object.hasOwn(FREE_TOOLS, m.server) && FREE_TOOLS[m.server].includes(m.tool)
    return ok ? (m.server === 'bizone-canvas' ? 'desk' : 'any') : undefined
  }
  return nameFree(id.name, id.split, attached)
}

function nameFree(name: unknown, form: McpSplit | undefined, attached: readonly string[]): 'any' | 'desk' | undefined {
  if (typeof name !== 'string') return undefined
  let server: string | undefined
  if (form === 'server__tool') {
    // `<服务器>__<工具>`（goose / Droid / Cline）：第一个 `__` 拆开，之后整段都是工具名
    const cut = name.indexOf('__')
    if (cut <= 0) return undefined
    const s = name.slice(0, cut)
    const tool = name.slice(cut + 2)
    if (attached.includes(s) && Object.hasOwn(FREE_TOOLS, s) && FREE_TOOLS[s].includes(tool)) server = s
  } else if (form === 'server_tool') {
    server = attached.find((s) => Object.hasOwn(FREE_TOOLS, s) && FREE_TOOLS[s].some((t) => name === `${s}_${t}`))
  } else if (form === 'mcp__server__tool') {
    // `mcp__<服务器>__<工具>`：前缀之后第一个 `__` 拆开（服务器名里不会有连续下划线，对方生成名字时把它们压成一个）。
    // 服务器要是这段对话真接着的、(服务器, 工具) 要在名单里一字不差
    if (!name.startsWith('mcp__')) return undefined
    const rest = name.slice('mcp__'.length)
    const cut = rest.indexOf('__')
    if (cut <= 0) return undefined
    const s = rest.slice(0, cut)
    const tool = rest.slice(cut + 2)
    if (attached.includes(s) && Object.hasOwn(FREE_TOOLS, s) && FREE_TOOLS[s].includes(tool)) server = s
  }
  if (!server) return undefined
  return server === 'bizone-canvas' ? 'desk' : 'any'
}
