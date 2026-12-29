import { toolTally, type ToolTally } from '../../../../shared/toolTally.ts'
import { replySegments, type SegmentTurn } from './replySegments.ts'
import { actWords, toolServer, wordsText, type Words } from '../../../../shared/execWords.ts'
import { execAction, execTool } from '../../../../shared/execAction.ts'
import type { TraceStep } from '../../../../shared/execTrace.ts'
import type { ExecItem } from './reduce.ts'
import type { T as Tr } from '../../../../shared/i18n/index.ts'
import { t } from '../../i18n.ts'
import { distinctSubjects, execSubjects, type ExecSubject } from '../../../../shared/execSubject.ts'
import { execPluginId } from '../../../../shared/pluginTools.ts'
import { toolTitle } from '../../../../shared/pluginExecLayout.ts'
import { remoteToolOf, toolResultJson } from './remoteTaskOf.ts'
import type { PluginInfo } from '../../../../shared/types'

/** 认插件、给插件那一行取名要的那点清单信息（plugins:list 的 PluginInfo 直接传进来就行；displayName / toolTitles 已按界面语言换好） */
export type RowPlugin = Pick<PluginInfo, 'id' | 'name' | 'mcpServers' | 'displayName' | 'toolTitles' | 'system'>

export function pluginRowLabel(item: ExecItem, plugins?: readonly RowPlugin[]): string | null {
  const info = pluginOf(item, plugins)
  return info ? `${info.displayName} · ${toolTitle(item.tool!.name, info.toolTitles)}` : null
}
function pluginOf(item: Pick<ExecItem, 'tool' | 'label' | 'state'>, plugins?: readonly RowPlugin[]): RowPlugin | undefined {
  if (!plugins?.length || !item.tool) return undefined
  const owners = plugins.filter((p) => !p.system)
  const id = execPluginId(item, owners)
  return id ? owners.find((p) => p.id === id) : undefined
}

/** 这一步用到了谁（画成芯片）：插件按装着的清单认，技能 / 角色 / agent 归 shared/execSubject.ts */
export function itemSubjects(item: ExecItem, plugins?: readonly RowPlugin[]): ExecSubject[] {
  const p = item.roomTaskPrivate ? undefined : pluginOf(item, plugins)
  return p ? [{ kind: 'plugin', id: p.id, name: p.displayName }] : execSubjects(item)
}
export function stepSubjects(s: TraceStep, plugins?: readonly RowPlugin[]): ExecSubject[] {
  const p = s.tool && pluginOf({ label: '', state: s.state, tool: s.tool }, plugins)
  return p ? [{ kind: 'plugin', id: p.id, name: p.displayName }] : s.who ?? []
}
/** 旁边画了芯片，字里就不再写一遍名字 */
export function besideChips(w: Words, who: readonly ExecSubject[]): Words {
  const s = who[0]
  if (s?.kind === 'skill' && w.target === s.name) return { ...w, target: '' }
  return s?.kind === 'plugin' && w.target.startsWith(s.name + ' · ') ? { ...w, target: w.target.slice(s.name.length + 3) } : w
}

/** 宿主自己的云执行工具：Codex / omp 报 `{server:'eas-term', name:'execution_run'}`，Claude 只给全名 `mcp__eas-term__execution_run`（没有 server 字段）。
 *  别的 MCP 服务器起一个同名工具不算（有 server 就必须是 eas-term；全名只认 mcp__eas-term__ 打头）。 */
function ownCloudTool(item: ExecItem): 'execution_run' | 'execution_status' | null {
  const tool = item.tool
  if (!tool) return null
  const bare = tool.server === 'eas-term' ? tool.name : tool.server === undefined ? /^mcp__eas-term__(execution_run|execution_status)$/.exec(tool.name)?.[1] : undefined
  return bare === 'execution_run' || bare === 'execution_status' ? bare : null
}
/** 一次调用写成「动作 + 对象」（明细行分两段画，摘要 / 读屏拼成一句）。各家 agent 走同一套分类（shared/execAction.ts）；
 *  给了插件清单，插件的调用写成「插件名 · 动作名」；云端执行与远程子任务各有自己的说法。私密任务只写动作 */
export function execWords(item: ExecItem, tr: Tr = t, plugins?: readonly RowPlugin[]): Words {
  const only = (target: string): Words => ({ verb: '', target })
  const plugin = pluginRowLabel(item, plugins)
  if (plugin) return only(plugin)
  if (ownCloudTool(item) === 'execution_run') return only(tr(item.state === 'running' ? 'cloud.tool.running' : item.state === 'failed' ? 'cloud.tool.failed' : 'cloud.tool.returned'))
  if (ownCloudTool(item) === 'execution_status') return only(tr('cloud.tool.status'))
  const remote = remoteToolOf(item)
  if (remote === 'remote_task_start') return only(tr(item.state === 'failed' ? 'cloud.task.tool.startFailed' : 'cloud.task.tool.start'))
  if (remote) {
    const title = remoteTaskInfo(item)?.title
    if (remote === 'remote_task_status') return only(title ? tr('cloud.task.tool.status', { title }) : tr('cloud.task.tool.statusAny'))
    return only(title ? tr('cloud.task.tool.cancel', { title }) : tr('cloud.task.tool.cancelAny'))
  }
  const w = actWords(execAction(item), tr, toolServer(execTool(item)))
  return item.roomTaskPrivate ? { verb: w.verb || tr('chat.act.mcp'), target: '' } : w
}
export const execRowLabel = (item: ExecItem, tr: Tr = t, plugins?: readonly RowPlugin[]): string => wordsText(execWords(item, tr, plugins))

/** 这一批工具里最近一次云端执行跑在哪台机器（机器 id，界面按机器库换成显示名），以及它是否刚在那台机器上建了项目文件夹。
 *  只认本应用自己的 workbench 服务器（eas-term）的 execution_run；别的 MCP 服务器起一个同名工具不算。
 *  结果是 execution_run 返回的 JSON（可能包在 MCP 的 content 里）；认不出就当没有，摘要照旧。 */
export interface CloudRunInfo { machine: string; folderCreated?: string }
const MACHINE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/
const resultJson = toolResultJson
/** remote_task_status / remote_task_cancel 的结果里是哪台机器、哪个任务（标题）。status 可能回好几条：机器取最后一条，标题只在恰好一条时给。 */
function remoteTaskInfo(item: ExecItem): { machine: string; title?: string } | null {
  const tool = remoteToolOf(item)
  if ((tool !== 'remote_task_status' && tool !== 'remote_task_cancel') || !item.output) return null
  const r = resultJson(item.output)
  if (!r) return null
  const views = (tool === 'remote_task_status' ? (Array.isArray(r.tasks) ? r.tasks : []) : [r]) as unknown[]
  const valid = views.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && typeof (v as { machine?: unknown }).machine === 'string' && MACHINE_ID.test((v as { machine: string }).machine))
  const last = valid[valid.length - 1]
  if (!last) return null
  const title = valid.length === 1 && typeof last.title === 'string' && last.title ? last.title.slice(0, 80) : undefined
  return { machine: last.machine as string, ...(title ? { title } : {}) }
}
export function cloudRunInfo(item: ExecItem): CloudRunInfo | null {
  if (ownCloudTool(item) !== 'execution_run' || !item.output) return null
  const r = resultJson(item.output)
  if (!r || typeof r.machine !== 'string' || !MACHINE_ID.test(r.machine)) return null
  const f = r.folderCreated
  return { machine: r.machine, ...(typeof f === 'string' && f.length > 0 && f.length <= 512 && !/[\x00-\x1f]/.test(f) ? { folderCreated: f } : {}) }
}
function lastCloudRun(execs: readonly ExecItem[]): CloudRunInfo | null {
  for (let i = execs.length - 1; i >= 0; i--) {
    const c = cloudRunInfo(execs[i])
    // 远程子任务的查看 / 停止：摘要前同样写「在 X 上」（派活那一条画成子任务卡，不进摘要）
    if (!c) { const r = remoteTaskInfo(execs[i]); if (r) return { machine: r.machine }; continue }
    // 建文件夹只在本轮第一次调用的结果里报一次：往前找同一台机器上的那一次
    if (!c.folderCreated) for (let j = i - 1; j >= 0; j--) { const e = cloudRunInfo(execs[j]); if (e?.machine === c.machine && e.folderCreated) return { ...c, folderCreated: e.folderCreated } }
    return c
  }
  return null
}

export interface ToolSummaryLine { text: string; running: boolean; failed: number; /** 云端执行：跑在哪台机器（id） */ machine?: string; /** 本轮首次在那台机器上建了项目文件夹：远端路径 */ folderCreated?: string; /** 用到的技能 / 插件 / 角色 / agent，去过重 */ who?: ExecSubject[] }

/**
 * 工具调用摘要行那一句（2026-10-29，对齐手机端 `tallyText`）：
 * 在跑 = 最后一条在跑的「动作 + 对象」+「…」；跑完 = 按做了什么计数拼一句（数是 shared/toolTally.ts 数的）。
 * 失败数单独给，界面在句尾另标。词条逐个写出来：check-i18n 按字面 tr('键') 核对；英文 n = 1 用单数那条。
 */
export function toolSummaryLine(execs: readonly ExecItem[], tr: Tr, plugins?: readonly RowPlugin[]): ToolSummaryLine | null {
  const line = baseSummaryLine(execs, tr, plugins)
  const cloud = line ? lastCloudRun(execs) : null
  return line && cloud ? { ...line, machine: cloud.machine, ...(cloud.folderCreated ? { folderCreated: cloud.folderCreated } : {}) } : line
}
/** 计数 + 用到了谁 → 一句话。认得出是谁的那几步按「几个技能 / 插件 / 角色 / agent」数，不再算进「工具」 */
export function tallyWho(y: ToolTally, subjects: readonly (readonly ExecSubject[])[], tr: Tr): { text: string; who: ExecSubject[] } {
  const who = distinctSubjects(subjects.flat())
  return { text: tallyText({ ...y, other: y.other - subjects.filter((s) => s.length).length }, tr, who), who }
}
/** 「读取了 2 个文件，跑了 1 次测试」 */
export function tallyText(y: ToolTally, tr: Tr, who: readonly ExecSubject[] = []): string {
  const n = (kind: ExecSubject['kind']): number => who.filter((s) => s.kind === kind).length
  const skill = n('skill'), plugin = n('plugin'), role = n('role'), agent = n('agent')
  const parts: string[] = []
  if (y.read) parts.push(y.read === 1 ? tr('chat.ml.sumReadOne') : tr('chat.ml.sumRead', { n: y.read }))
  if (y.search) parts.push(y.search === 1 ? tr('chat.ml.sumSearchOne') : tr('chat.ml.sumSearch', { n: y.search }))
  if (y.edit) parts.push(y.edit === 1 ? tr('chat.ml.sumEditOne') : tr('chat.ml.sumEdit', { n: y.edit }))
  if (y.cmd) parts.push(y.cmd === 1 ? tr('chat.ml.sumCmdOne') : tr('chat.ml.sumCmd', { n: y.cmd }))
  if (y.test) parts.push(y.test === 1 ? tr('chat.ml.sumTestOne') : tr('chat.ml.sumTest', { n: y.test }))
  if (y.commit) parts.push(y.commit === 1 ? tr('chat.ml.sumCommitOne') : tr('chat.ml.sumCommit', { n: y.commit }))
  if (skill) parts.push(skill === 1 ? tr('chat.ml.sumSkillOne') : tr('chat.ml.sumSkill', { n: skill }))
  if (plugin) parts.push(plugin === 1 ? tr('chat.ml.sumPluginOne') : tr('chat.ml.sumPlugin', { n: plugin }))
  if (role) parts.push(role === 1 ? tr('chat.ml.sumRoleOne') : tr('chat.ml.sumRole', { n: role }))
  if (agent) parts.push(agent === 1 ? tr('chat.ml.sumAgentOne') : tr('chat.ml.sumAgent', { n: agent }))
  if (y.other) parts.push(y.other === 1 ? tr('chat.ml.sumOtherOne') : tr('chat.ml.sumOther', { n: y.other }))
  const s = parts.join(tr('chat.ml.sumSep'))
  return s.charAt(0).toUpperCase() + s.slice(1)
}
function baseSummaryLine(execs: readonly ExecItem[], tr: Tr, plugins?: readonly RowPlugin[]): ToolSummaryLine | null {
  if (execs.length === 0) return null
  const y = toolTally(execs)
  if (y.running >= 0) return { text: execRowLabel(execs[y.running], tr, plugins) + '…', running: true, failed: y.failed }
  // 芯片上已经写着是谁，这句只数文件和命令；除了芯片没别的可说时才写全
  const subjects = execs.map((e) => itemSubjects(e, plugins)), { text: full, who } = tallyWho(y, subjects, tr)
  const text = tallyText({ ...y, other: y.other - subjects.filter((s) => s.length).length }, tr) || full
  return { text, running: false, failed: y.failed, ...(who.length ? { who } : {}) }
}

/** 一次「回答」里，哪一轮负责画那**唯一一行**摘要；以及这一行统计哪些工具。
 *  `execs` 是整段回答（下一条用户消息之前的所有连续 assistant 轮）的工具调用。 */
export interface CapsuleSlot { show: boolean; execs: ExecItem[]; runStart: number }

export function liveCapsuleIndex(slots: readonly CapsuleSlot[]): number {
  for (let i = slots.length - 1; i >= 0; i--) if (slots[i].show) return i
  return -1
}

export function capsulePlan(turns: readonly (SegmentTurn & { execs: readonly ExecItem[] })[]): CapsuleSlot[] {
  const plan: CapsuleSlot[] = turns.map(() => ({ show: false, execs: [], runStart: -1 }))
  // 分段只有一处定义（replySegments.ts），返回图片那张卡用的是同一份。
  // **别在这里另写一遍「连续的 assistant 轮」**：压缩线 / 团队消息卡 / 失败卡的 role 也是 assistant，但界面走别的组件、
  // 不画摘要 —— 2026-11-26 之前这里只认 role，一段回答后面紧跟失败卡或团队卡时，摘要落到卡片身上、整行消失。
  for (const { start, end } of replySegments(turns)) {
    plan[end] = { show: true, execs: turns.slice(start, end + 1).flatMap((t) => [...t.execs]), runStart: start }
  }
  return plan
}

/** 时间线上的一步（主进程记的，不带参数与输出）写成字，和明细行同一套说法 */
export function stepWords(s: TraceStep, tr: Tr = t, plugins?: readonly RowPlugin[]): Words {
  const plugin = s.tool && pluginRowLabel({ execId: s.id, label: '', detail: '', state: s.state, tool: s.tool }, plugins)
  return plugin ? { verb: '', target: plugin } : actWords(s, tr, toolServer(s.tool))
}
