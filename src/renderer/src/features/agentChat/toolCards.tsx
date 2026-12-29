// 「某个宿主工具调完 → 在这一轮工具组下面摆一张固定卡」的注册表（2026-10-14，征询卡二期）。
// 一期前定时任务卡是 MessageList 里硬编码的；现在走这里，加新的「工具 → 固定卡」只加一行。
// 征询卡（card_* 与插件卡）走另一条路（reducer 的 turn.cards），不在这里。
// 个人助理的对话（assistant）里，定时任务换成提醒卡（启用 / 改时间 / 不要，v2 V4）；普通对话照旧是通用的定时任务卡。
import type { JSX } from 'react'
import { ScheduleCard, isScheduleCardTool, taskIdOfOutput } from '../schedule/ScheduleCard'
import { AssistantReminderCard } from '../assistant/AssistantReminder'
import { AssistantSendCard } from '../assistant/AssistantSendCard'
import { cardIdOfOutput, isSendCardTool } from '../assistant/sendCardFacts'

interface ExecLike { execId: string; state: string; output?: string; tool?: { name?: string } }
interface ToolCardEntry { id: string; match: (toolName: string | undefined) => boolean; /** 这一行输出里有没有能画的卡（没有就不画、工具摘要行照常列它） */ has: (e: ExecLike) => boolean; render: (e: ExecLike, assistant: boolean) => JSX.Element | null }

const ENTRIES: ToolCardEntry[] = [
  // 定时任务确认卡：AI 调 schedule_create / schedule_update 之后摆出任务卡（启用只能由人点）
  { id: 'sch', match: isScheduleCardTool, has: (e) => !!taskIdOfOutput(e.output), render: (e, assistant) => {
    const taskId = taskIdOfOutput(e.output)
    if (!taskId) return null
    return assistant ? <AssistantReminderCard key={'sch-' + e.execId} taskId={taskId} /> : <ScheduleCard key={'sch-' + e.execId} taskId={taskId} />
  } },
  // 助理代发确认卡：assistant_chat_send 摆卡后画在这一轮工具组下面（状态在主进程，按卡 id 找；只在助理对话里画）
  { id: 'snd', match: isSendCardTool, has: (e) => !!cardIdOfOutput(e.output), render: (e, assistant) => {
    const cardId = cardIdOfOutput(e.output)
    return assistant && cardId ? <AssistantSendCard key={'snd-' + e.execId} cardId={cardId} /> : null
  } }
]

/** 这一行工具调用会不会摆一张固定卡（个人助理的工具摘要据此不再重复列它） */
export function hasToolCard(e: ExecLike): boolean {
  return e.state !== 'running' && e.state !== 'failed' && ENTRIES.some((x) => x.match(e.tool?.name) && x.has(e))
}

export function ToolCards({ execs, assistant = false }: { execs: ExecLike[]; assistant?: boolean }): JSX.Element | null {
  const done = execs.filter((e) => e.state !== 'running' && e.state !== 'failed')
  const nodes = done.flatMap((e) => ENTRIES.filter((x) => x.match(e.tool?.name)).map((x) => x.render(e, assistant)))
  return nodes.some(Boolean) ? <>{nodes}</> : null
}
