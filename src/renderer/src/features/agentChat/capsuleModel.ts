import type { ToolSummaryLine } from './toolSummary.ts'
import type { ExecSubject } from '../../../../shared/execSubject.ts'
import type { T } from '../../../../shared/i18n/index.ts'

/**
 * 摘要胶囊「长什么样」的唯一出处（2026-11-01，猫头并入摘要胶囊）：
 * 原来的独立「正在处理…」行取消，忙碌状态全部由胶囊最前面的像素猫 + 胶囊文字表达；
 * 手机网页 / iOS 照同一张表做。纯函数、只看展示，不改归约语义（busy / retry / resuming / dispatch 都是 reduce 算好的）。
 *
 *  状态          猫      文字                    扫光  可展开
 *  thinking      run     正在思考…（一个工具都没调时）是    否
 *  tool/working  run     自带呈现的调用（卡片 / 插件 / 记忆 / 助理文件）也算工具：标签取它，不可展开
 *  tool          run     当前工具标签…            是    是
 *  working       run     已跑完的汇总句（等下一步） 是    是
 *  retry         wait    连接波动，正在恢复（a/b） 否    有工具才可
 *  resuming      wait    正在接上之前的对话…       否    有工具才可
 *  busy          wait    正在处理后台任务，完成后发送… 否  有工具才可（对方在忙它自己起的那一段、这条在等，agent.busy，2026-12-16）
 *  queued        wait    排队中…                  否    有工具才可
 *  done          done    汇总句 [· N 个失败]       否    是
 */
export type CapsuleKind = 'thinking' | 'tool' | 'working' | 'retry' | 'resuming' | 'busy' | 'queued' | 'done'

export interface CapsuleModel {
  kind: CapsuleKind
  /** 团子姿势（ui/mascot/dangoGrid.ts 的 DangoState 子集） */
  cat: 'run' | 'wait' | 'done'
  label: string
  /** 失败数：界面弱灰「· N 个失败」，绝不红 */
  failed: number
  expandable: boolean
  shine: boolean
  /** 云端执行：这一批工具跑在哪台机器（id）；界面在摘要前画「在 X 上」芯片 */
  machine?: string
  /** 本轮首次在那台机器上建了项目文件夹：远端路径，摘要下另起一行说 */
  folderCreated?: string
  /** 这一段用到的技能 / 插件 / 角色 / agent，画成芯片 */
  who?: readonly ExecSubject[]
}

export interface CapsuleInput {
  /** 这一轮的工具摘要句（toolSummaryLine）；没有工具调用 = null */
  summary: ToolSummaryLine | null
  /** 这一轮正在进行（view.busy 且是最后一轮 / 占位） */
  live: boolean
  aside?: ToolSummaryLine | null
  retry: { attempt: number; max: number } | null
  resuming: boolean
  /** 对方在忙它自己起的那一段、这条消息在等它空下来（view.agentBusy）。不给 = 没有这件事 */
  agentBusy?: boolean
  queued: boolean
}

const cloudOf = (s: ToolSummaryLine | null): Pick<CapsuleModel, 'machine' | 'folderCreated'> =>
  s?.machine ? { machine: s.machine, ...(s.folderCreated ? { folderCreated: s.folderCreated } : {}) } : {}

export function capsuleModel(i: CapsuleInput, tr: T): CapsuleModel | null {
  const base = capsuleBase(i, tr), who = i.summary?.who
  const m = base && who && (base.kind === 'done' || base.kind === 'working') ? { ...base, who } : base
  return m && i.summary?.machine && (m.kind === 'done' || m.kind === 'working' || m.kind === 'tool') ? { ...m, ...cloudOf(i.summary) } : m
}

function capsuleBase(i: CapsuleInput, tr: T): CapsuleModel | null {
  const s = i.summary
  const failed = s?.failed ?? 0
  if (!i.live) return s ? { kind: 'done', cat: 'done', label: s.text, failed, expandable: true, shine: false } : null
  const wait = (kind: 'retry' | 'resuming' | 'busy' | 'queued', label: string): CapsuleModel =>
    ({ kind, cat: 'wait', label, failed, expandable: !!s, shine: false })
  if (i.retry) return wait('retry', tr('chat.ml.retrying', { attempt: i.retry.attempt, max: i.retry.max }))
  if (i.resuming) return wait('resuming', tr('chat.ml.resuming'))
  if (i.agentBusy) return wait('busy', tr('chat.ml.agentBusy'))
  if (i.queued) return wait('queued', tr('chat.ml.queuedWait'))
  if (!s && i.aside) return { kind: i.aside.running ? 'tool' : 'working', cat: 'run', label: i.aside.text, failed: 0, expandable: false, shine: true }
  if (!s) return { kind: 'thinking', cat: 'run', label: tr('chat.ml.thinking'), failed: 0, expandable: false, shine: true }
  return { kind: s.running ? 'tool' : 'working', cat: 'run', label: s.text, failed, expandable: true, shine: true }
}
