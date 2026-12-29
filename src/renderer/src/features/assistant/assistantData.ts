// 助理记忆的界面数据：待审数量（标题栏角标 / 记忆页签角标）与整份概览（记忆页）。
// 角标只读一个计数接口：**不会因为界面启动就把助理目录建出来**（主进程那边目录不存在就回 0，不创建）。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AssistantOverview, MemoryEpisodeView, MemoryScope } from '../../../../shared/assistantMemory.ts'

/** 待审条目数（需要用户处理的）。助理没用过时恒为 0 */
export function useAssistantBadge(): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    let alive = true
    const load = (): void => { void window.api.assistant.badge().then((v) => { if (alive) setN(v) }).catch(() => undefined) }
    load()
    const off = window.api.assistant.onChanged(load)
    window.addEventListener('focus', load)
    return () => { alive = false; off(); window.removeEventListener('focus', load) }
  }, [])
  return n
}

/** 范围 ↔ 一个稳定字符串（hook 依赖用；对象每次渲染都是新的）。助理 = 空串，IPC 不带范围 */
const keyOf = (s?: MemoryScope): string => (s?.kind === 'bot' ? JSON.stringify([s.projectId, s.botId]) : '')
const scopeOf = (key: string): MemoryScope | undefined => {
  if (!key) return undefined
  const [projectId, botId] = JSON.parse(key) as [string, string]
  return { kind: 'bot', projectId, botId }
}

/** 记忆页的整份数据。active 为真时才拉（面板关着 / 在对话页时不读盘），记忆有变自动刷新。
 *  scope：不给 = 个人助理；Bot 的记忆页给那个 Bot（主进程核对它存在）。换了范围先清掉旧数据，晚到的旧回包不落 */
export function useAssistantOverview(active: boolean, scope?: MemoryScope): { overview: AssistantOverview | null; failed: boolean; reload: () => void } {
  const [overview, setOverview] = useState<AssistantOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const key = keyOf(scope)
  const current = useRef(key)
  const reload = useCallback((): void => {
    const asked = key
    const sc = scopeOf(key)
    void window.api.assistant.overview(sc).then((o) => { if (current.current !== asked) return; setOverview(o); setFailed(o === null) }).catch(() => { if (current.current === asked) setFailed(true) })
  }, [key])
  useEffect(() => {
    if (current.current !== key) { current.current = key; setOverview(null); setFailed(false) }
    if (!active) return
    reload()
    return window.api.assistant.onChanged(reload)
  }, [active, reload, key])
  return { overview, failed, reload }
}

/** 记忆页「最近经历」（只读）：active 时拉一次，记忆有变（新对话结束、Bot 记了经历后用户回来看）随 reload 再拉 */
export function useMemoryEpisodes(active: boolean, scope?: MemoryScope, limit = 10): { episodes: MemoryEpisodeView[] | null; failed: boolean; reload: () => void } {
  const [episodes, setEpisodes] = useState<MemoryEpisodeView[] | null>(null)
  const [failed, setFailed] = useState(false)
  const key = keyOf(scope)
  const current = useRef(key)
  const reload = useCallback((): void => {
    const asked = key
    const sc = scopeOf(key)
    void window.api.assistant.episodes(sc, limit).then((v) => { if (current.current === asked) { setEpisodes(v); setFailed(false) } }).catch(() => { if (current.current === asked) { setEpisodes([]); setFailed(true) } })
  }, [key, limit])
  useEffect(() => {
    if (current.current !== key) { current.current = key; setEpisodes(null); setFailed(false) }
    if (!active) return
    reload()
    return window.api.assistant.onChanged(reload)
  }, [active, reload, key])
  return { episodes, failed, reload }
}
