// 「插入」选择器的「模块」视图：把一个 Frame 里已有的模块按类型归组，供用户快速定位。
// **纯函数，不碰 store / React / i18n** —— 标题里要用到的东西（叶子的面板类型、对话摘要、
// 组件名、插件名、类型的叫法）全部由调用方通过 deps 递进来，所以能直接用 node --test 钉住。
//
// 归组口径和 mcpHandler.describeNode（canvas_get_state 给 AI 看的那份）保持一致：
// leaf 节点查不到面板时按终端算；组件节点看 component.type；其余看 pane.kind。
import { matchesPickerKind } from '../../../../shared/pickerKinds.ts'
import { previewOf } from '../../../../shared/filePreview.ts'

export type ModuleGroupId = 'agent' | 'terminal' | 'doc' | 'code' | 'media' | 'web' | 'panel' | 'other'

/** 组的先后。AI 对话放最前 —— 这个视图最常见的用途就是「刚才那个对话跑哪去了」。 */
export const MODULE_GROUP_ORDER: readonly ModuleGroupId[] = ['agent', 'terminal', 'doc', 'code', 'media', 'web', 'panel', 'other']

export interface ModulePaneLike { kind: string; filePath?: string | null; url?: string | null; title?: string }
export interface ModuleNodeLike {
  id: string
  name?: string
  leafId?: string
  pane?: ModulePaneLike
  component?: { type: string; props?: Record<string, unknown> }
}

export interface ModuleRow {
  nodeId: string
  /** 面板 / 组件类型，决定行首图标（agent / terminal / code / image / web / component:<type> …） */
  kind: string
  title: string
  /** 标题后面的小灰字：手动起过名的模块，把自动标题（对话摘要 / 文件名）补在后面 */
  hint?: string
  filePath?: string
  pluginId?: string
}

export interface ModuleGroup { group: ModuleGroupId; rows: ModuleRow[] }

export interface ModuleDeps {
  paneOfLeaf: (leafId: string) => ModulePaneLike | undefined
  /** 这段对话的标题（最新摘要，没有就是第一句话）；还没说过话返回 undefined */
  chatTitle: (leafId: string) => string | undefined
  componentName: (type: string) => string | undefined
  pluginName: (pluginId: string) => string | undefined
  kindLabel: (kind: string) => string
  untitledFile: string
}

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? ''

/** 网页节点的自动标题，和节点头部（CanvasFileNode.webLabel）同一套先后：页面标题 → 本地文件名 / 主机名 → 「网页」 */
function webTitle(pane: ModulePaneLike, fallback: string): string {
  if (pane.title) return pane.title
  if (!pane.url) return fallback
  try {
    const u = new URL(pane.url)
    return u.protocol === 'file:' ? (baseName(decodeURIComponent(u.pathname)) || pane.url) : u.hostname
  } catch {
    return pane.url
  }
}

function describe(node: ModuleNodeLike, deps: ModuleDeps): { group: ModuleGroupId; row: ModuleRow } {
  const named = node.name?.trim() || undefined
  // auto = 没起名时显示的标题；informative = 这个自动标题是不是真带信息（不是退回的类型名），起了名时才值得补成小字
  const make = (group: ModuleGroupId, kind: string, auto: string, informative: boolean, extra: Partial<ModuleRow> = {}): { group: ModuleGroupId; row: ModuleRow } => ({
    group,
    row: { nodeId: node.id, kind, title: named ?? auto, ...(named && informative && auto !== named ? { hint: auto } : {}), ...extra }
  })

  if (node.component) {
    const type = node.component.type
    const pluginId = type === 'plugin-panel' && typeof node.component.props?.pluginId === 'string' ? node.component.props.pluginId : undefined
    const plugin = pluginId ? deps.pluginName(pluginId) : undefined
    return make('panel', 'component:' + type, plugin ?? deps.componentName(type) ?? type, !!plugin, pluginId ? { pluginId } : {})
  }

  const pane = node.leafId ? deps.paneOfLeaf(node.leafId) : node.pane
  if (node.leafId && (!pane || pane.kind === 'terminal')) return make('terminal', 'terminal', deps.kindLabel('terminal'), false)
  if (!pane) return make('other', 'unknown', deps.kindLabel('unknown'), false)

  if (pane.kind === 'agent') {
    const chat = node.leafId ? deps.chatTitle(node.leafId) : undefined
    return make('agent', 'agent', chat ?? deps.kindLabel('agent'), !!chat)
  }
  if (pane.kind === 'web') return make('web', 'web', webTitle(pane, deps.kindLabel('web')), !!(pane.title || pane.url))
  if (pane.kind === 'code' || pane.kind === 'image') {
    const filePath = pane.filePath ?? undefined
    const file = filePath ? baseName(filePath) : ''
    // PDF 先判（2026-12-01 起新放的 PDF 住 image pane）：仍归「文档」，和这个选择器「文档」筛选的口径一致
    const group: ModuleGroupId =
      filePath && previewOf(filePath).viewer === 'pdf'
        ? 'doc'
        : pane.kind === 'image' || (filePath && matchesPickerKind(filePath, 'media')) ? 'media' : filePath && matchesPickerKind(filePath, 'docs') ? 'doc' : 'code'
    return make(group, pane.kind, file || deps.untitledFile, !!file, filePath ? { filePath } : {})
  }
  return make('other', pane.kind, deps.kindLabel(pane.kind), false)
}

/** 一个 Frame 的模块 → 按类型归好组的列表。组按 MODULE_GROUP_ORDER 排，空组不出现；组内保持 Frame 里原来的先后。 */
export function listFrameModules(nodes: readonly ModuleNodeLike[], deps: ModuleDeps): ModuleGroup[] {
  const buckets = new Map<ModuleGroupId, ModuleRow[]>()
  for (const node of nodes) {
    const { group, row } = describe(node, deps)
    const list = buckets.get(group)
    if (list) list.push(row)
    else buckets.set(group, [row])
  }
  return MODULE_GROUP_ORDER.filter((g) => buckets.has(g)).map((g) => ({ group: g, rows: buckets.get(g)! }))
}
