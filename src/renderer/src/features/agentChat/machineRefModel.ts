// 机器引用（@机器 候选行、机器芯片弹层）用到的纯函数：状态 → 词条 key / 弹层各行。不碰 React / store，node --test 直接跑（machineReferences.test.ts）。
// 状态到中文原因的词条沿用 Task 8「在哪跑」那一套（cloud.where.reason.*、cloud.machines.status.*），不另造。
import type { CloudMachineView } from '../../../../shared/cloudMachines.ts'
import type { I18nKey, T } from '../../../../shared/i18n/index.ts'
import { machineRowModel, type MachineTone } from '../workspace/cloudMachinesModel.ts'

export type MachineDimKey = `cloud.where.reason.${'offline' | 'unchecked' | 'disabled' | 'unreadable'}`

/** 这台此刻不是在线：给一句原因（词条 key）；在线 = undefined。只用来标灰，不拦插入 */
export function machineDimKey(v: CloudMachineView): MachineDimKey | undefined {
  if (v.status === 'online') return undefined
  return `cloud.where.reason.${v.status === 'offline' ? 'offline' : v.status === 'unchecked' ? 'unchecked' : v.status === 'disabled' ? 'disabled' : 'unreadable'}`
}

export function machineStatusKey(v: CloudMachineView): `cloud.machines.status.${CloudMachineView['status']}` {
  return `cloud.machines.status.${v.status}`
}

export interface MachinePopModel {
  name: string
  tone: MachineTone
  /** 状态词（在线 / 连不上…） */
  statusLabel: string
  /** 连不上 / 档案读不了时的一句原因 */
  reason: string
  os: string
  alias: string
  /** 填 IP 添加的机器：alias 那一格是 IP */
  direct: boolean
  /** 「2 分钟前检查」 */
  checked: string
  /** 这台机器已不在机器列表里（删了 / 别的窗口没有） */
  missing: boolean
}

/** 芯片弹层里写什么：状态、系统、别名、上次检查。view 为 null = 机器库里已经没有这台（只剩名字） */
export function machinePopModel(name: string, view: CloudMachineView | null, now: number, t: T): MachinePopModel {
  if (!view) return { name, tone: 'neutral', statusLabel: '', reason: t('cloud.where.reason.missing'), os: '', alias: '', direct: false, checked: '', missing: true }
  const row = machineRowModel(view, now, t)
  const m = view.machine
  return {
    name: m?.name ?? name, tone: row.tone, statusLabel: t(row.labelKey as I18nKey), reason: row.reasonKey ? t(row.reasonKey) : '',
    os: m?.probe?.os ?? '', alias: m?.transport.alias ?? '', direct: !!m?.transport.direct, checked: row.lastCheckedText, missing: false
  }
}
