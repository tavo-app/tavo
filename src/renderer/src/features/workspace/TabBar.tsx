import { isAssistantTab } from '../assistant/assistantChat.ts'
import { useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { QuotaBar } from '../quota/QuotaBar'
import { PlusIcon, CloseIcon } from '../../ui/Icons'
import { InlineNameInput } from '../../ui/InlineNameInput.tsx'
import { useTruncated } from '../../ui/useTruncated.ts'
import { nameTip } from '../../../../shared/names.ts'
import { sessionRowsOf } from './sessionRows.ts'

const NO_TITLES: ReadonlyMap<string, string> = new Map()

export function TabRenameInput({
  tabId,
  initial,
  onDone
}: {
  tabId: string
  initial: string
  onDone: () => void
}): JSX.Element {
  const renameTab = useStore((s) => s.renameTab)
  return (
    <InlineNameInput
      className="tab-rename-input"
      initial={initial}
      selectAll // 旧写法挂载后全选，只有这一处；其余改名框只有 autoFocus
      onCommit={(v) => {
        renameTab(tabId, v) // 空 = 恢复自动标题（store 里处理）
        onDone()
      }}
      onCancel={onDone}
      // 别让按键 / 点击冒到标签栏与全局快捷键上
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  )
}

/** 标签页标题：被截断才在悬停里把名字放最前面（后面接原有的「工作目录 ＋ 双击重命名」）；没截断不加，免得重复 */
export function TabTitle({ title, hint }: { title: string; hint: string }): JSX.Element {
  const t = useTruncated<HTMLSpanElement>(title)
  return (
    <span ref={t.ref} className="tab-title" data-tip={t.truncated ? nameTip(title, true, hint) : undefined}>
      {title}
    </span>
  )
}

export function TabBar(): JSX.Element {
  const tr = useT()
  const tabs = useStore((s) => s.tabs)
  const activeTabId = useStore((s) => s.activeTabId)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const setActiveTab = useStore((s) => s.setActiveTab)
  const closeTab = useStore((s) => s.closeTabSafely)
  const openTerminal = useStore((s) => s.openTerminal)
  const projects = useStore((s) => s.projects)
  const [editingTabId, setEditingTabId] = useState<string | null>(null)

  // 只显示当前项目里「不是会话」的标签（终端 / 文件 / 网页 / 词典 …）。含 AI 对话的标签已经搬进侧栏的会话列表（2026-11-01，
  // 分屏向 Codex 看齐一期）。助理对话住在一个后台标签页里（features/assistant），它不是用户的标签页：两边都不出现
  const projectTabs = sessionRowsOf(tabs, activeProjectId, NO_TITLES, isAssistantTab, '').others
  // 没有这类标签时整条退成「只放额度条」的薄条：额度条（状态）要留着，标签和「＋」没有东西可放
  const bare = projectTabs.length === 0

  return (
    <div className={`tabbar${bare ? ' is-bare' : ''}`}>
      <div className="tabbar-tabs">
        {projectTabs.map((tab) => {
          const project = projects.find((p) => p.id === tab.projectId)
          return (
            <div
              key={tab.id}
              className={`tab${tab.id === activeTabId ? ' active' : ''}`}
              data-tip={tr('settings.tabs.renameTip', { cwd: tab.cwd })}
              onClick={() => setActiveTab(tab.id)}
              onDoubleClick={() => setEditingTabId(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) closeTab(tab.id)
              }}
            >
              {project && <span className="tab-dot" />}
              {editingTabId === tab.id ? (
                <TabRenameInput
                  tabId={tab.id}
                  initial={tab.title}
                  onDone={() => setEditingTabId(null)}
                />
              ) : (
                <TabTitle title={tab.title} hint={tr('settings.tabs.renameTip', { cwd: tab.cwd })} />
              )}
              <button
                className="tab-close"
                data-tip={tr('settings.tabs.close')}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(tab.id)
                }}
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )
        })}
      </div>
      {!bare && (
        <button
          className="tabbar-new"
          data-tip={tr('settings.tabs.new')}
          onClick={() => void openTerminal()}
        >
          <PlusIcon size={14} />
        </button>
      )}
      {/* 额度条的分屏形态。放这儿是因为标签栏右端本来就空着 ——
          分屏的内容区是满屏的终端，悬浮在右上角会挡住第一行。 */}
      <QuotaBar variant="inline" />
    </div>
  )
}
