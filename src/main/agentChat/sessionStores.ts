// 按会话记的五份小本子（对话摘要 / 手机审批 / 同源归约器 / 喂失败记号 / 流式标记）和读它们的只读入口。
// 2026-12-14 从 session.ts 原样搬出（降熵 C3）。写入仍只在 session.ts；这里不许回头引 session.ts（会新增循环依赖），
// 所以要查 sessions 表的读取器（isSessionBusy 等）留在 session.ts。sessionStores.test.ts 钉着。
import { createTranscriptStore } from './transcript.ts'
import { createStreamingFlags } from './streamingFlag.ts'
import { phoneChatWake } from '../phone/chatWake.ts'
import { createChatViewStore, type ChatNoticeBrief } from './chatView.ts'
import type { ChatView } from '../../shared/chatReduce.ts'
import type { CrewTraceStore } from './crewTrace.ts'
import type { CrewTrace, CrewTraceRef } from '../../shared/crewTimeline.ts'
import { createPhoneApprovals } from './phoneApproval.ts'
import { noteAssistantQuestion } from '../assistant/recall.ts'

/** 每个会话的对话摘要。**给手机端「收」那半用的** ——
 *  对话内容原本只活在渲染层那个组件的归约器里，而画布会把视口外的面板整个裁掉，
 *  于是「手机上能不能看到回复」会取决于「电脑画布此刻滚到哪儿」。
 *  主进程手里本来就有完整事件流，留一份几乎不花什么（两层上限见 transcript.ts）。 */
export const transcripts = createTranscriptStore()
/** 手机审批（G3）：每段对话此刻在等的审批。只在内存里，见 phoneApproval.ts（「本对话允许」已收掉） */
export const phoneApprovals = createPhoneApprovals()
/** 主进程按会话跑的同一份归约器（chatView.ts）：手机对话同源的数据来源。挂在 emitEvent 上，会话收尾时与 transcripts 一起回收 */
export const chatViews = createChatViewStore({ changed: phoneChatWake.touch, asked: noteAssistantQuestion, mark: (id, at) => crewTraces?.mark(id, at) })
/** 协作成员的过程记录（crewTrace.ts）：session.ts 接线时装上，之前的事件不记 */
let crewTraces: CrewTraceStore | undefined
/** 协作成员的过程（手机「进度」页读）；接线前 = 空 */
export const crewTraceOf = (refs: readonly CrewTraceRef[]): CrewTrace[] => crewTraces?.get(refs) ?? []
export function setCrewTraces(store: CrewTraceStore): CrewTraceStore { crewTraces = store; return store }
/** 喂 chatViews 出过错的会话（每个会话只记一次日志，别让一个坏事件刷屏）；会话收尾时一起清 */
export const chatViewPushFailed = new Set<string>()
/** 给手机读的整理结果（phone/chatView.ts 再整理成手机能画的样子）；会话不在内存时为 null，调用方退回读盘 */
export function readChatView(sessionId: string): ChatView | null {
  return chatViews.view(sessionId)
}
/** 前台正文收据只认主进程在正常结束时绑定的序号。 */
export function readCompletedChatReplySeq(sessionId: string): number | undefined {
  return chatViews.completedReplySeq(sessionId)
}
/** 没有失败卡的致命错误（P1a 遗留 E1，手机 chat 回包的 status.notice）：最近一条、之后还没开始新的一轮、最后一轮没有失败卡、不忙时才给（判据在 chatView.ts 的 store） */
export function readChatNotice(sessionId: string): ChatNoticeBrief | undefined {
  return chatViews.notice(sessionId)
}

/** 给手机端读的入口。**只读最近若干条**，全量没意义也撑不住小屏 */
export function readTranscript(sessionId: string, n?: number) {
  return transcripts.recent(sessionId, n)
}

/** 正在说的那半句。手机端把它当成最后一条 assistant 消息渲染，
 *  说完之后 readTranscript 里会出现完整的那条、这里变回空串。 */
export function readPartial(sessionId: string): string {
  return transcripts.partial(sessionId)
}

/** 此刻是不是正在往外吐字（最近一个相关事件是 text.delta；开 / 收工具、说完一段、一轮开始 / 结束都清，见 streamingFlag.ts）。
 *  手机 chat 回包的 status.streaming 读它（phone/server.ts），不读 readPartial——omp 中途开工具时半句不清 */
export const streamingFlags = createStreamingFlags()
export function readStreaming(sessionId: string): boolean {
  return streamingFlags.has(sessionId)
}

/** 此刻在做什么（工具调用的原始中文标签，如「运行 npm test」）；没有就是空串。
 *  手机端显示前由 phone/server.ts 按界面语言翻译（shared/execLabel.ts）。 */
export function readActivity(sessionId: string): string {
  return transcripts.activity(sessionId)
}

/** 卡在审批上时，等的是哪一项（审批卡片标题，如「运行 sleep 12」）；没在等就是空串 */
export function readAwaiting(sessionId: string): string {
  return transcripts.awaiting(sessionId)
}
