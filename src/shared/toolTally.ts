/**
 * 工具调用摘要行的计数（电脑对话 2026-10-29 / 手机对话 2026-10-26 共用）：
 * 按做了什么数（动作由 execAction 认，各家 agent 同一套）+ 失败几个 + 最后一条在跑的是第几条。
 * 两端只按自己的语言拼句子，**别在各自的界面里另数一遍**（03b「手机对话同源」摘要行那条）。
 */
import { execAction, type ExecAct, type ExecActionInput } from './execAction.ts'

export type TallyKind = 'read' | 'search' | 'edit' | 'test' | 'commit' | 'cmd' | 'other'
export type ToolTally = Record<TallyKind | 'failed', number>

const KIND: Partial<Record<ExecAct, TallyKind>> = {
  read: 'read', image: 'read', search: 'search', web: 'search',
  edit: 'edit', write: 'edit', create: 'edit', delete: 'edit',
  test: 'test', commit: 'commit',
  run: 'cmd', check: 'cmd', build: 'cmd', install: 'cmd', git: 'cmd', push: 'cmd'
}
/** 动作 → 摘要里归哪一类 */
export const tallyKind = (act: ExecAct): TallyKind => KIND[act] ?? 'other'

/** 数一遍；`running` 是最后一条在跑的下标（没有在跑的为 -1） */
export const toolTally = (execs: readonly (ExecActionInput & { state: string })[]): ToolTally & { running: number } =>
  tallyActs(execs.map((e) => ({ act: execAction(e).act, state: e.state })))
/** 已经认好动作的（协作成员的步骤记录） */
export function tallyActs(steps: readonly { act: ExecAct; state: string }[]): ToolTally & { running: number } {
  const t = { read: 0, search: 0, edit: 0, test: 0, commit: 0, cmd: 0, other: 0, failed: 0, running: -1 }
  steps.forEach((e, i) => {
    t[tallyKind(e.act)]++
    if (e.state === 'failed') t.failed++
    if (e.state === 'running') t.running = i
  })
  return t
}
