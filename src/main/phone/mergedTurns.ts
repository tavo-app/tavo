// 一段对话整理好的全部轮次（磁盘前缀 + 主进程这份）。手机视图和助理读对话共用（原来是 phone/server.ts 里的私有函数）。
import { readChatView } from '../agentChat/session'
import { readHistoryTurnsForPhone } from '../chatHistory/agentHistory'
import { phoneBotHistory } from '../projectBot/native.ts'
import { parseBotTaskId } from '../../shared/botConversation.ts'
import { mergeTurns } from './chatView'
import type { Turn } from '../../shared/chatReduce'

/** sid = 主进程会话 id（没起会话传 ''），hk = 历史键（Bot 对话是它的编号 bot-chat:…，存档在 Bot 自己那里）。磁盘存档的 JSON 直接当 Turn 喂，畸形的由 mergeTurns 补成能读的样子 */
export function mergedFor(sid: string, hk: string): { live: ReturnType<typeof readChatView>; m: ReturnType<typeof mergeTurns> } {
  const live = sid ? readChatView(sid) : null
  const bot = parseBotTaskId(hk)
  const disk = bot ? phoneBotHistory(bot, !!live) : hk ? (readHistoryTurnsForPhone(hk) as Turn[] | null) : null
  return { live, m: mergeTurns(disk, live?.turns ?? null) }
}
