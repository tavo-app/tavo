// 输入框「在哪跑」芯片（RunWherePicker）画成什么样、弹层里哪几行能点：**纯函数，不碰 React / store / i18n**，
// 所以能直接用 node --test 钉住（runWhereModel.test.ts）。行尾 CLI 三态与设置页共用 cloudMachinesModel.machineClis。取代旧的云开关三态（cloudSwitchState.ts）。
//
// 芯片的几种样子：
//   · hidden  —— 这个 agent / 角色 / 归属用不了机器，也没选机器：不显示（同旧开关）。
//                工作台工具（网关 / MCP）关着**不算**：芯片照样在（本机），机器行灰着说「工具关了」，用户才知道去哪打开。
//   · local   —— 本机（中性）。**只有一台机器也不替用户选**：selected 为 null 就是本机。
//   · machine —— 选了某台机器：机器名 + 状态点（online / offline / unchecked；在线但只开了远程 AI 的是 ai，不给绿点）。选中的机器后来离线照样显示它，发送时主进程拒 not-ready。
//   · running —— 这一轮起跑时冻结的机器正是现在选的那台、这一轮还在跑：在 machine 的基础上呼吸。
//                「走远程」看的是**起跑那一刻**选的哪台（turnMachine），中途改的下一轮才生效（cloud.nextTurn）。
//   · blocked —— 选了机器、此刻却用不了（换了不支持的 agent / 角色、工具关了）：灰着显示，弹层里仍能改回本机；blockedKey 说是哪一种。
//                藏起来的话用户找不到地方改回来；悄悄当本机发，又是替他换了执行的机器。
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'
import { machineClis, type CliChip } from '../workspace/cloudMachinesModel.ts'

/** ai = 在线、但只开了远程 AI 子任务（没授权跑命令）：不给绿点，绿点只说「能在那台跑命令」 */
export type RunWhereDot = 'online' | 'offline' | 'unchecked' | 'ai'
export type RunWhereState = 'hidden' | 'local' | 'machine' | 'running' | 'blocked'
/** 点不了的原因：词条 key 照抄成字面量，界面直接拿去 t()（typecheck 认得每一个） */
export type RunWhereReason = `cloud.where.reason.${'offline' | 'unchecked' | 'disabled' | 'unreadable' | 'consent' | 'unsupported' | 'gateway' | 'missing'}`

export interface RunWhereItem {
  /** null = 本机 */
  id: string | null
  /** 机器名；本机为 null（界面用 cloud.where.local） */
  label: string | null
  dot?: RunWhereDot
  selected: boolean
  disabled: boolean
  /** 点不了的原因（词条 key），悬停显示 */
  reasonKey?: RunWhereReason
  /** 只开了远程 AI 子任务、没授权跑命令（能选；这一轮只能派远程 AI） */
  aiOnly?: true
  /** 行尾 CLI 小图标：在线、runner 报了远程 AI 能力的机器才有（已登录 / 没登录 / 没装） */
  clis?: CliChip[]
}

export interface RunWhereInput {
  machines: readonly CloudMachineView[]
  /** 这条对话 / 新对话选的机器；null = 本机 */
  selected: string | null
  /** 这条对话此刻有一轮在跑 */
  busy: boolean
  /** 这一轮**起跑那一刻**选的机器（null = 本机跑） */
  turnMachine: string | null
  /** 这个 adapter / 角色 / 归属能不能走机器（不能：没选就不显示） */
  eligible: boolean
  /** 工作台工具通道（网关与 MCP）此刻开着（关着：芯片仍在，机器行灰着） */
  channel: boolean
}

export interface RunWhereModel {
  state: RunWhereState
  /** null = 本机 */
  chipLabel: string | null
  dot: RunWhereDot | null
  /** 选中的机器已不在机器库里（删了 / 旧记录补不上） */
  missing: boolean
  /** blocked 时是哪一种：unsupported（agent / 角色）或 gateway（工具关了）；别的状态为 null */
  blockedKey: RunWhereReason | null
  items: RunWhereItem[]
  /** 一台机器都没有：末项是「添加机器…」（开向导），否则是「管理机器…」 */
  showAdd: boolean
  /** 选中的那台只开了远程 AI 子任务（芯片的悬停说明不说「命令在那台跑」） */
  aiOnly: boolean
}

const aiOnlyOf = (v: CloudMachineView): boolean => !!v.machine && !v.machine.consent.isolatedCommands && v.machine.consent.aiSubtasks
/** 在线的机器按同意分：授权了跑命令 = online（绿）；只开了远程 AI = ai；两样都没同意 = unchecked（中性）。 */
const onlineDot = (v: CloudMachineView): RunWhereDot => v.machine?.consent.isolatedCommands ? 'online' : aiOnlyOf(v) ? 'ai' : 'unchecked'
const dotOf = (v: CloudMachineView): RunWhereDot => v.status === 'online' ? onlineDot(v) : v.status === 'unchecked' ? 'unchecked' : 'offline'
/** 气泡里 @机器 芯片的点（MachineChip）：同上，只是停用 / 读不了 / 已删算中性而不是红 */
export function machineDot(v: CloudMachineView | undefined | null): RunWhereDot {
  if (!v) return 'unchecked'
  return v.status === 'online' ? onlineDot(v) : v.status === 'offline' ? 'offline' : 'unchecked'
}

function reasonOf(v: CloudMachineView, blocked: RunWhereReason | null): RunWhereReason | undefined {
  if (blocked) return blocked
  if (v.status === 'offline') return 'cloud.where.reason.offline'
  if (v.status === 'unchecked') return 'cloud.where.reason.unchecked'
  if (v.status === 'disabled') return 'cloud.where.reason.disabled'
  if (v.status === 'unreadable' || !v.machine) return 'cloud.where.reason.unreadable'
  if (!v.machine.consent.isolatedCommands && !v.machine.consent.aiSubtasks) return 'cloud.where.reason.consent'
  return undefined
}

function cliField(v: CloudMachineView): { clis?: CliChip[] } {
  if (v.status !== 'online' || !v.machine) return {}
  const clis = machineClis(v.machine)
  return clis?.length ? { clis } : {}
}

export function runWhereModel(i: RunWhereInput): RunWhereModel {
  const blocked: RunWhereReason | null = !i.eligible ? 'cloud.where.reason.unsupported' : !i.channel ? 'cloud.where.reason.gateway' : null
  const items: RunWhereItem[] = [{ id: null, label: null, selected: i.selected === null, disabled: false }]
  for (const v of i.machines) {
    const reasonKey = reasonOf(v, blocked)
    items.push({ id: v.id, label: v.machine?.name ?? v.id, dot: dotOf(v), selected: v.id === i.selected, disabled: !!reasonKey, ...(reasonKey ? { reasonKey } : {}),
      ...(!reasonKey && aiOnlyOf(v) ? { aiOnly: true as const } : {}), ...cliField(v) })
  }
  const showAdd = i.machines.length === 0
  if (i.selected === null) return { state: i.eligible ? 'local' : 'hidden', chipLabel: null, dot: null, missing: false, blockedKey: null, items, showAdd, aiOnly: false }
  const chosen = i.machines.find(v => v.id === i.selected)
  if (!chosen) items.push({ id: i.selected, label: i.selected, dot: 'offline', selected: true, disabled: true, reasonKey: 'cloud.where.reason.missing' })
  const state: RunWhereState = blocked ? 'blocked' : i.busy && i.turnMachine === i.selected ? 'running' : 'machine'
  return { state, chipLabel: chosen?.machine?.name ?? i.selected, dot: chosen ? dotOf(chosen) : 'offline', missing: !chosen, blockedKey: blocked, items, showAdd, aiOnly: !!chosen && aiOnlyOf(chosen) }
}
