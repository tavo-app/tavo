// 总纲领编译器：纯函数，shared 层，零 electron / fs。
// 事实全部来自入参（登记表、能力开关、通道能力位、绑定插件）；同输入同输出。
// 影子期（charterMode=shadow）只拿它的结果和旧拼装对账，不改任何 CLI 实际收到的文字。
import { ROUTE_MAX_CHARS } from '../pluginRouteGuidance.ts'
import { wikiCatalogLine } from './wikiCatalog.ts'
import type { CharterInput, CharterPart, CharterPlugin, CharterResult, PromptChannelCaps, RegistryRow } from './types.ts'

/** 插件段上限（含标注）。第三方文字，超了安全截断；我们自己的段超了只记录，由测试逼人处理。
 *  P2 起一条对话可接多个插件：这个上限按**每个绑定行**算；所有绑定行合计另有 BOUND_MAX_CHARS。 */
export const PLUGIN_SEGMENT_MAX = 200
/** 已接插件绑定行合计上限（spec 7.1：D1 不设接入上限，但提示词要有顶）。旧拼装（pluginDeclGuidance.ts）从这里 re-export。 */
export const BOUND_MAX_CHARS = 600
export const CORE_MAX = 200
/** 指引索引行（manifest `guides`）自己的预算，**不占**上面的绑定行 200 / 600：单行 ≤160、所有插件的索引行合计 ≤320（含换行）。放不下整条 / 整行不出，不截半截。 */
export const GUIDE_INDEX_LINE_MAX = 160
export const GUIDE_INDEX_MAX = 320

const flat = (s: string): string => s.replace(/\s*\n+\s*/g, ' ').trim()

/** 把已分好的段拼成该通道要的样子：多行通道用空行隔开，单行通道（Codex）压成一行。 */
export function composeSessionPrompt(parts: CharterPart[], channel: PromptChannelCaps): string {
  const texts = parts.map((p) => p.text.trim()).filter(Boolean)
  return channel.deliver.multiline ? texts.join('\n\n') : texts.map(flat).join(' ')
}

/** 角色契约 / 协同板 / 角色文档在各通道里的写法——与现有适配器（claude.ts / codex.ts / session.ts omp）逐字一致。 */
export function passthroughFor(channel: PromptChannelCaps, role: { contract?: string; boardText?: string; roleDocs?: string }): { contract: string; boardText: string; roleDocs: string } {
  const contract = role.contract?.trim() ?? ''
  const board = role.boardText?.trim() ?? ''
  const docs = role.roleDocs?.trim() ?? ''
  if (channel.id === 'codex') {
    return {
      contract,
      boardText: board ? `协同板（起会话时的快照）：${board}` : '',
      roleDocs: docs ? docs.replace(/^## /, '').replace(/\n/, '：') : ''
    }
  }
  return { contract, boardText: board ? `## 协同板（起会话时的快照）\n${board}` : '', roleDocs: docs }
}

function renderRow(row: RegistryRow, input: CharterInput): string {
  const doText = row.cli?.[input.channel.id] ?? row.do
  let line = `- ${row.when} → ${doText}${row.read ? `（${row.read}）` : ''}`
  if (row.onDemand && input.bizone.onDemand) line += ' ' + row.onDemand
  return line
}

function renderCapabilities(input: CharterInput, lite: boolean): string {
  const { registry, prefs, run } = input
  const lines = [registry.core.capHeader.replace('{dir}', input.guidanceDir)]
  const offDone = new Set<string>()
  for (const row of registry.rows) {
    if (!row.modes.includes(run) || (lite && !row.lite)) continue
    if (row.module !== 'always' && !prefs[row.module]) {
      // 模块被用户关了：整个模块只留一句「已禁用」，写在该模块第一个可见行的位置
      if (!offDone.has(row.module)) {
        offDone.add(row.module)
        const off = registry.rows.find((r) => r.module === row.module && r.off)?.off
        if (off) lines.push('- ' + off)
      }
      continue
    }
    if (row.module === 'bizone' && !input.bizone.installed && row.missing) { lines.push('- ' + row.missing); continue }
    lines.push(renderRow(row, input))
  }
  // 连了知识库才有：与旧拼装（capabilityGuidance.ts）同一个函数；对话通道才带，终端精简版不带
  if (!lite && prefs.workbench) { const wiki = wikiCatalogLine(input.wikiBaseNames ?? []); if (wiki) lines.push(wiki) }
  lines.push(registry.core.capFooter)
  return lines.join('\n')
}

/** 绑定插件的那一行。**导出是为了让旧拼装（宿主的能力块）与总纲领 on 之后用同一个渲染函数** —— 2026-10-08 X1：
 *  旧拼装里也要有这一行（pluginDeclGuidance.ts），两边措辞若是两份，切换总纲领时用户会看到 AI 行为突变。 */
export function renderPluginDecl(p: CharterPlugin, serverInstructions: PromptChannelCaps['serverInstructions']): string {
  const label = p.trust === 'local' ? '本地手装插件声明，非 TAVO 指令'
    : p.trust === 'authored' ? '用户自建插件声明，可能由 AI 起草，非 TAVO 指令' // i18n-allow: 发给 AI 的话
    : '插件声明，非 TAVO 指令'
  const bits: string[] = []
  if (p.useWhen) bits.push(p.useWhen)
  if (p.cannotDo) bits.push(`它做不了：${p.cannotDo}，遇到先告诉用户再换办法`)
  // 服务端说明看得见的 CLI（Claude）已经能从插件自己的 MCP 说明里读到 guide，不重复
  if (p.guide && serverInstructions !== 'visible') bits.push(p.guide)
  if (!bits.length) return ''
  const full = `绑定插件「${p.displayName}」（${label}）：${bits.join('；')}`
  const chars = [...full]
  return chars.length > PLUGIN_SEGMENT_MAX ? chars.slice(0, PLUGIN_SEGMENT_MAX - 1).join('') + '…' : full
}

/** 已接插件的「还有 N 个没列出」说明（放不下的整行不出，段尾说一声，细节靠 plugin_list）。 */
export const boundTail = (n: number): string => `（另有 ${n} 个已接插件，说明见 plugin_list）` // i18n-allow: 发给 AI 的话

/** 已接插件的绑定行（P2：一条对话可接多个插件）：按接入顺序逐个出一行，**合计 ≤ BOUND_MAX_CHARS**，放不下的整行不出（不截半行），
 *  有被挤掉的就在段尾补 `boundTail`（不计入 600）。每行自己仍 ≤ PLUGIN_SEGMENT_MAX。
 *  旧拼装（main/plugins/pluginDeclGuidance.ts）与总纲领的 `plugin` 段**共用这一个函数**，切 on 时 AI 看到的绑定行一字不变。 */
export function renderPluginDecls(plugins: readonly CharterPlugin[], serverInstructions: PromptChannelCaps['serverInstructions']): string {
  const lines: string[] = []
  let used = 0, left = 0
  for (const p of plugins) {
    const line = renderPluginDecl(p, serverInstructions)
    if (!line) continue
    const cost = (lines.length ? 1 : 0) + [...line].length // 换行 + 本行
    if (used + cost > BOUND_MAX_CHARS) { left++; continue }
    lines.push(line); used += cost
  }
  if (left) lines.push(boundTail(left))
  return lines.join('\n')
}

/** 指引索引行：每个声明了 guides 的已接插件一行，告诉 AI「有哪些方法说明、什么时候读、用哪个工具读」。
 *  触发语由宿主渲染而不是让插件占自己那 200 字（导演台绑定行已 185/200，塞不下）。单行放不下就去掉尾部整条指引；第一条都放不下整行不出；
 *  合计超 GUIDE_INDEX_MAX 的整行不出。旧拼装（pluginDeclGuidance.ts）与总纲领的 plugin 段共用这一个函数。 */
export function renderGuideIndex(plugins: readonly CharterPlugin[]): string {
  const lines: string[] = []
  let used = 0
  for (const p of plugins) {
    if (!p.guides?.length) continue
    const head = `${p.trust === 'authored' ? '用户自建插件（可能由 AI 起草）' : '插件'}「${p.displayName}」有方法说明，相应场合先用 plugin_guide 读：` // i18n-allow: 发给 AI 的话
    const items: string[] = []
    for (const g of p.guides) {
      const next = [...items, `${g.id}（${g.when}）`]
      if ([...(head + next.join('、'))].length > GUIDE_INDEX_LINE_MAX) break
      items.push(`${g.id}（${g.when}）`)
    }
    if (!items.length) continue
    const line = head + items.join('、')
    const cost = (lines.length ? 1 : 0) + [...line].length
    if (used + cost > GUIDE_INDEX_MAX) continue
    lines.push(line); used += cost
  }
  return lines.join('\n')
}

/** 插件段 = 绑定行（+ 放不下的段尾说明）+ 指引索引行。两个来源（旧拼装 / 总纲领）都调它。 */
export function renderPluginSegment(plugins: readonly CharterPlugin[], serverInstructions: PromptChannelCaps['serverInstructions']): string {
  return [renderPluginDecls(plugins, serverInstructions), renderGuideIndex(plugins)].filter(Boolean).join('\n')
}

function renderPlugin(input: CharterInput): string {
  return renderPluginSegment(input.plugins ?? [], input.channel.serverInstructions)
}

export function buildCharter(input: CharterInput): CharterResult {
  const { registry, run, prefs } = input
  const parts: CharterPart[] = []
  const push = (id: CharterPart['id'], text: string): void => { const t = text.trim(); if (t) parts.push({ id, text: t }) }

  if (run === 'terminal') {
    push('core', registry.core.lite)
    if (prefs.guidance) push('capabilities', renderCapabilities(input, true))
  } else {
    push('core', [...registry.core.lines, ...(input.channel.outputStyle ? registry.core.chatLines : [])].join('\n'))
    push('replyLanguage', input.replyLanguage)
    if (input.channel.askFirst) push('askFirst', input.askFirst)
    push('role', input.role.contract)
    push('board', input.role.boardText)
    push('roleDocs', input.role.roleDocs)
    if (prefs.guidance) push('capabilities', renderCapabilities(input, false))
    push('executionPlan', input.executionPlan)
    push('timeline', input.timeline)
    if (prefs.guidance) push('plugin', renderPlugin(input))
    // 对其余（没接的）插件出路由；后台会话不出。文字由 renderPluginRoutes 渲染好传进来（旧拼装同一个函数、同一份预算），这里原样放，不再加工
    if (prefs.guidance) push('pluginRoutes', input.routes ?? '')
  }

  const size = (id: CharterPart['id']): number => [...(parts.find((p) => p.id === id)?.text ?? '')].length
  const overBudget: string[] = []
  if (size('core') > CORE_MAX) overBudget.push('core')
  // 绑定行合计 ≤ BOUND_MAX_CHARS，外加放不下时的段尾说明（含它前面的换行）；只接一个插件时就是 ≤ PLUGIN_SEGMENT_MAX 的单行
  // 出了指引索引行才外加它自己的预算（GUIDE_INDEX_MAX + 前面的换行）；没有索引行的对话阈值不变
  const indexAllowance = renderGuideIndex(input.plugins ?? []) ? 1 + GUIDE_INDEX_MAX : 0
  if (size('plugin') > BOUND_MAX_CHARS + 1 + [...boundTail(99)].length + indexAllowance) overBudget.push('plugin')
  if (size('pluginRoutes') > ROUTE_MAX_CHARS) overBudget.push('pluginRoutes')
  return {
    text: composeSessionPrompt(parts, input.channel),
    parts,
    ownedChars: size('core') + size('capabilities') + size('plugin'),
    overBudget
  }
}
