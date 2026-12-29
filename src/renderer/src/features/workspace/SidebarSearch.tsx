// 侧栏「搜索对话」（2026-11-01，分屏向 Codex 看齐·补齐项）：在当前空间所有项目的历史存档里按全文找对话。
// 数据全走现成的 `agentChat.listHistory(cwd, query)`（主进程按 mtime 缓存，query 是全文匹配）；不新增 IPC。
// 点结果：这条对话已经开在某个标签里 → 切过去；否则新开一个对话并把存档名当历史键（pane.historyKey，同 SessionList 的历史行）。
import { openSidebarHistoryOnce } from './roleHistoryPane.ts'
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import { useStore } from '../../store'
import { useT, useLang } from '../../i18n.ts'
import { collectLeaves } from '../../layout'
import { chatTitleFrom } from '../agentChat/chatTitle.ts'
import { ConversationRow, fmtChatRowTime } from '../../ui/ConversationRow'
import { useNowTick } from '../team/useTeamBriefs'
import { chatRowTime } from '../../../../shared/chatRowTime.ts'
import { isCommitEnter, isImeComposing } from '../../ui/imeEnter.ts'
import type { HistorySummary } from '../../../../shared/historyCatalog'
import type { Project } from '../../../../shared/types'
import { mergeSearchRows, retireSearchRow, searchIdentity, useSidebarSearchMotion, type SearchRow } from './useSidebarSearchMotion.ts'

interface Hit { projectId: string; projectName: string; item: HistorySummary }
const MAX_HITS = 20

export function SidebarSearch({ projects, open: opened, trigger, prepareRef, onClose }: {
  projects: readonly Project[]; open: boolean; trigger: RefObject<HTMLButtonElement>
  prepareRef: MutableRefObject<(() => void) | null>; onClose: (reason: 'dismiss' | 'navigate') => void
}): JSX.Element | null {
  const tr = useT()
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<SearchRow<Hit | null>[]>([])
  const [done, setDone] = useState(false)
  const aliveOpen = useRef(opened)
  aliveOpen.current = opened
  const motion = useSidebarSearchMotion(opened, rows, trigger, prepareRef,
    key => setRows(prev => retireSearchRow(prev, key)),
    () => { setQuery(''); setRows([]); setDone(false) })
  const keyOf = (h: Hit | null): string => h ? searchIdentity(h.projectId, h.item.leafId) : 'empty-result'
  const hits = rows.filter(r => !r.exiting && r.item !== null).map(r => r.item!)
  const tabs = useStore((s) => s.tabs)
  const frames = useStore((s) => s.canvas.frames)
  const untitled = tr('settings.sidebar.untitledChat')
  // 命中行和侧栏历史行同一个写法（P2c-1 任务 6）：agent 图标（resumeCli）· 标题 · 项目名 · 保存时间；整张结果列表一个「现在」
  const now = useNowTick(60_000)
  const lang = useLang()
  /** 已开着的对话：存档名 → 标签 id（节点的 chatId ?? id，或 pane.historyKey） */
  const openTabs = useMemo(() => {
    const m = new Map<string, string>()
    for (const t of tabs) {
      for (const l of collectLeaves(t.root)) {
        if (l.pane.kind !== 'agent') continue
        for (const f of frames) {
          const n = f.nodes.find((x) => x.leafId === l.id)
          if (n) m.set(n.chatId ?? n.id, t.id)
        }
        if (l.pane.historyKey) m.set(l.pane.historyKey, t.id)
      }
    }
    return m
  }, [tabs, frames])
  useEffect(() => {
    if (!opened) return
    const q = query.trim()
    if (!q) return
    let alive = true
    const timer = setTimeout(() => {
      void Promise.all(
        projects.map((p) => window.api.agentChat.listHistory(p.path, q).then((list) => list.map((item): Hit => ({ projectId: p.id, projectName: p.name, item }))).catch(() => [] as Hit[]))
      ).then((groups) => {
        if (!alive || !aliveOpen.current) return
        const next = groups.flat().sort((a, b) => b.item.savedAt - a.item.savedAt).slice(0, MAX_HITS)
        motion.capture()
        setRows(prev => mergeSearchRows(prev, next.length ? next : [null], keyOf))
        setDone(true)
      })
    }, 200)
    return () => { alive = false; clearTimeout(timer) }
  }, [query, projects, opened, motion.capture])
  const open = (h: Hit): void => {
    const st = useStore.getState()
    st.setActiveProject(h.projectId)
    const tabId = openTabs.get(h.item.leafId)
    if (tabId) st.setActiveTab(tabId)
    else void openSidebarHistoryOnce(h.projectId,h.item,window.api.agentChat.loadHistory,st.openAgentPane)
      .catch(() => st.showSpaceToast({text:tr('chat.view.personalRoleRestoreBlocked'),actions:[]}))
    onClose('navigate')
  }
  if (!motion.present) return null
  return (
    <div ref={motion.root} className="sidebar-search" data-search-open={opened} aria-hidden={!opened || undefined}>
      <div ref={motion.field} className="sidebar-search-field">
        <i ref={motion.frame} className="sidebar-search-frame" aria-hidden="true" />
        <input
          ref={motion.input}
          className="sidebar-search-input ui-input"
          disabled={!opened}
          value={query}
          placeholder={tr('settings.sidebar.searchPlaceholder')}
          aria-label={tr('settings.sidebar.searchTip')}
          onChange={(e) => {
            const value = e.target.value
            if (!value.trim()) {
              motion.capture()
              setRows(prev => mergeSearchRows(prev, [], keyOf)); setDone(false)
            }
            setQuery(value)
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return
            if (e.key === 'Escape') { e.stopPropagation(); onClose('dismiss') }
            else if (isCommitEnter(e) && hits[0]) open(hits[0])
          }}
        />
      </div>
      {(query.trim() || rows.length > 0) && (
        <div ref={motion.results} className="sidebar-search-results" data-search-empty={!query.trim()} role="list">
          {rows.map(({ key, item: h, exiting }) => h ? (
            <ConversationRow key={key} density="sidebar" className="session-item is-history sidebar-search-hit"
              rootProps={{ role: 'listitem', 'data-search-key': key, 'data-search-exiting': exiting, 'aria-hidden': exiting || undefined,
                'data-history-key': h.item.leafId, onClick: () => { if (!exiting && opened) open(h) } }}
              status={null}
              cliId={h.item.resumeCli ?? undefined}
              titleNode={<span className="tab-title">{chatTitleFrom(h.item.preview) ?? untitled}</span>}
              titleExtra={projects.length > 1 ? <span className="sidebar-search-project">{h.projectName}</span> : undefined}
              time={fmtChatRowTime(chatRowTime(h.item.savedAt, now), tr, lang)}
              muted />
          ) : (done || exiting) && <div key={key} className="sidebar-search-none" data-search-key={key}
            data-search-exiting={exiting} aria-hidden={exiting || undefined}>{tr('settings.sidebar.searchNone')}</div>)}
        </div>
      )}
    </div>
  )
}
