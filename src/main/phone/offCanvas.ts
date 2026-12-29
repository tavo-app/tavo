// 手机看的对话不一定摆在画布上：Bot 对话的归属是 Bot 自己，后台成员压根没有节点。渲染层按节点找不到时走这里。
import path from 'node:path'
import type { AssetResult, AssetScope } from '../../shared/assetTransfer.ts'
import { parseBotTaskId, type BotConversationKey } from '../../shared/botConversation.ts'
import type { CrewArchive, CrewFileRef } from '../../shared/shelfCrew.ts'

export interface OffCanvasDeps {
  bot(sessionId: string): BotConversationKey | undefined
  /** 活着的会话开在哪个目录 */
  cwd(sessionId: string): string | undefined
  /** 项目目录 */
  home(projectId: string): string
}
export function offCanvasScope(a: { projectId: string; nodeId?: string; sessionId?: string }, d: OffCanvasDeps): AssetScope | null {
  const { projectId, sessionId: sid } = a
  // 没在运行的 Bot 没有会话号，手机带的是它的编号（占着 nodeId 那一格）
  const k = (sid && d.bot(sid)) || parseBotTaskId(a.nodeId)
  if (k) return k.projectId === projectId ? { projectId, moduleId: k.botId, historyKey: k.conversationId } : null
  if (!sid) return null
  const cwd = d.cwd(sid), home = d.home(projectId)
  if (!cwd || !home || (cwd !== home && !cwd.startsWith(home + path.sep))) return null
  return { projectId, moduleId: sid, historyKey: sid } // 成员没有自己的归档：各页如实是空的，交付列在派它的那段对话里
}

interface CrewStore { crew(s: AssetScope): Promise<AssetResult<CrewArchive>>; crewFile(s: AssetScope, r: CrewFileRef): Promise<AssetResult<{ path: string }>> }
/** Bot 派出去的人记在 Bot 那份账里，普通对话的归档认不出它的归属（reason: 'scope'） */
export function withBotCrew<S extends CrewStore>(store: S, bots: { crew(k: BotConversationKey): Promise<CrewArchive>; crewFile(k: BotConversationKey, r: CrewFileRef): Promise<AssetResult<{ path: string }>> }): S {
  const keyOf = (s: AssetScope): BotConversationKey => ({ projectId: s.projectId, botId: s.moduleId, conversationId: s.historyKey })
  return {
    ...store,
    async crew(s: AssetScope) {
      const r = await store.crew(s)
      if (r.ok || r.reason !== 'scope') return r
      try { return { ok: true, value: await bots.crew(keyOf(s)) } } catch { return r }
    },
    async crewFile(s: AssetScope, ref: CrewFileRef) {
      const r = await store.crewFile(s, ref)
      if (r.ok || r.reason !== 'scope') return r
      try { return await bots.crewFile(keyOf(s), ref) } catch { return r }
    }
  }
}
