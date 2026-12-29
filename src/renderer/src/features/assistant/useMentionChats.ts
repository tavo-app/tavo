// 助理输入框的「可点名对话」来源：@ 候选和发送时的解析共用。非助理对话返回 undefined（调用方据此不开任何助理分支）。
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { t } from '../../i18n.ts'
import type { MentionChat } from '../../../../shared/assistantMention.ts'
import { collectChatCatalog, loadRecentAsks, snapshotFromStore } from './chatCatalog'

export interface MentionSource {
  chats: readonly MentionChat[]
  /** 打开 @ 弹层时刷新：先用现有数据立刻出一份，再等甘特记录补上「最近一次提问」 */
  refresh(): Promise<void>
  /** 同步取一份最新的（发送那一刻解析点名项用，不等提问）。标签只依赖名字 / 项目，状态不影响 */
  collectNow(): MentionChat[]
}

export function useMentionChats(enabled: boolean): MentionSource | undefined {
  const extra = useRef<{ asks: Record<string, string>; lastAt: Record<string, number> }>({ asks: {}, lastAt: {} })
  const collectNow = useCallback((): MentionChat[] => collectChatCatalog(snapshotFromStore(useStore.getState(), extra.current, (n) => t('assistant.mention.untitled', { n }))).chats, [])
  const [chats, setChats] = useState<MentionChat[]>(() => (enabled ? collectNow() : []))
  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled) return
    setChats(collectNow())
    extra.current = await loadRecentAsks()
    setChats(collectNow())
  }, [enabled, collectNow])
  useEffect(() => { if (enabled) void refresh() }, [enabled, refresh])
  return enabled ? { chats, refresh, collectNow } : undefined
}
