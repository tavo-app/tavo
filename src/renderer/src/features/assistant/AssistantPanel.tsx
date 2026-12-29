// 个人助理面板（右侧）：对话 / 记忆两个页签。开合走右侧面板仲裁点（store/rightPanel.ts），和「更多」抽屉互斥。
//
// 对话页只提供一个槽位（.asst-slot）：对话窗格是全局窗格层 PaneLayer 渲染的唯一一份，量这个槽位的坐标浮上来
// （同团队成员浮窗，见 features/team/MemberFloat.tsx）。窗格带 data-rp-region，点它不算「点外面」。
// 设计：docs/superpowers/specs/2026-10-22-personal-assistant-design.md 第 4–6 节；交互稿 docs/reports/2026-10-22-personal-assistant-ui-prototype.html。
import { useCallback, useEffect, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n.ts'
import { CloseIcon, FolderOpenIcon, MoreIcon, PlusIcon } from '../../ui/Icons'
import { CanvasContextMenu } from '../../ui/CanvasContextMenu'
import { hasOpenRightPanelPortal, isInsideRightPanelRegion } from '../../ui/rightPanelRegion.ts'
import { shouldCloseOnEscape } from './dangoState.ts'
import { ensureAssistantChat, syncAssistantPointer, useAssistantLeaf } from './assistantChat.ts'
import { clearAssistantUnread, closeAssistantFile, requestAssistantMenu, setAssistantTab, useAssistantFileRequest, useAssistantMemoryFocus, useAssistantTab, useAssistantUnread } from './assistantUi.ts'
import { MemoryPage } from './MemoryPage'
import { ReportsPage } from './ReportsPage.tsx'
import { useScheduleReports } from './assistantReports.ts'
import { useAssistantBadge } from './assistantData.ts'
import './assistant.css'
import { AssistantFilePreview } from './AssistantFiles.tsx'
import { ASSISTANT_FILE_KINDS, type AssistantFile } from './assistantFileOf.ts'

export function AssistantPanel(): JSX.Element {
  const tr = useT()
  const open = useStore((s) => s.assistantOpen)
  const closeRightPanel = useStore((s) => s.closeRightPanel)
  const tab = useAssistantTab()
  const memoryFocus = useAssistantMemoryFocus()
  const leaf = useAssistantLeaf()
  const badge = useAssistantBadge()
  const reportsUnread = useScheduleReports().unread
  const unread = useAssistantUnread()
  const filePath = useAssistantFileRequest()
  const previewKind = ASSISTANT_FILE_KINDS.find((k) => filePath?.toLowerCase().endsWith('.' + k))
  const previewFile: AssistantFile | null = filePath && previewKind ? { path: filePath, name: filePath.split(/[\\/]/).pop() ?? filePath, kind: previewKind, bytes: 0 } : null
  const [prep, setPrep] = useState<'idle' | 'loading' | 'fail'>('idle')
  // 「⋯」没人接时（对话还在准备 / 起不来）面板自己摆的菜单：只有「在访达中打开助理文件夹」
  const [fallbackMenu, setFallbackMenu] = useState<{ x: number; y: number } | null>(null)
  const incognito = leaf?.incognito ?? false

  const ensure = useCallback((opts?: { incognito?: boolean; fresh?: boolean }): void => {
    setPrep('loading')
    ensureAssistantChat(opts).then(() => setPrep('idle'), () => setPrep('fail'))
  }, [])

  // 打开时保证有一个助理对话（第一次打开才真正建；关着时不建，免得没人用也起一个后台标签页）
  useEffect(() => { if (open) ensure() }, [open, ensure])
  useEffect(() => { if (open && tab === 'chat') clearAssistantUnread() }, [open, tab])

  // 正在聊的正常对话报回 / 清掉 resumeId：「当前」指针跟上，重启后接着这段、接得回上下文（assistantConv.ts）
  const leafKey = leaf?.key, leafResume = leaf?.resumeId, leafResumeCli = leaf?.resumeCli
  useEffect(() => { syncAssistantPointer(leaf) }, [leafKey, leafResume, leafResumeCli, incognito]) // eslint-disable-line react-hooks/exhaustive-deps

  // 点外面收起：和「更多」抽屉同一套区域判定（面板外壳 / 对话窗格 / portal 弹层都不算外面）
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => { if (!isInsideRightPanelRegion(e.target)) closeRightPanel('assistant') }
    const t = window.setTimeout(() => document.addEventListener('mousedown', onDown, true), 0)
    return () => { window.clearTimeout(t); document.removeEventListener('mousedown', onDown, true) }
  }, [open, closeRightPanel])

  // Esc 关闭（R10）：只在焦点落在助理自己里面（对话框 / 团子）、且事件没被别人处理时才关，并把焦点还给团子。
  // 冒泡阶段挂：菜单、弹窗、输入法、画布各自在捕获 / 目标阶段处理 Esc 时会 preventDefault / stopPropagation，轮不到这里 —— 不抢它们的 Esc
  useEffect(() => {
    if (!open) return
    // window 捕获阶段最先跑：记下这一下 Esc 按下时有没有 portal 弹层开着（菜单 / 确认框在后面的阶段关掉自己，冒泡到这里时已经看不到了）
    let overlayWasOpen = false
    const onKeyFirst = (e: KeyboardEvent): void => { if (e.key === 'Escape') overlayWasOpen = hasOpenRightPanelPortal() }
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as Element | null
      if (!shouldCloseOnEscape({ key: e.key, defaultPrevented: e.defaultPrevented, insideAssistant: !!t?.closest?.('.asst-shell, .asst-dango, [data-rp-region]'), open, overlayWasOpen })) return
      e.preventDefault()
      closeRightPanel('assistant')
      document.querySelector<HTMLElement>('.asst-dango')?.focus()
    }
    window.addEventListener('keydown', onKeyFirst, true)
    document.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKeyFirst, true); document.removeEventListener('keydown', onKey) }
  }, [open, closeRightPanel])

  return (
    <aside className={`asst-shell${open ? ' open' : ''}`} data-rp-region aria-hidden={!open}>
      <div className="asst-panel">
        {/* 头部按 15a 一级 ≤3 个信息点：标题 / 无痕开关 / 新对话（图标）+ 关闭。「正常记忆」是默认状态不常驻；
            无痕是要你留意的状态（这段不记），才升到一级、带警示色 */}
        <div className="asst-head">
          <span className="asst-title">{tr('assistant.title')}</span>
          {incognito && <span className="ui-chip ui-chip--status ui-chip--warn">{tr('assistant.mode.incognito')}</span>}
          <span className="asst-spacer" />
          {/* 开关（同交互稿）：整块是 label，点「无痕」两个字也能切；切换会结束当前对话、开一段新的，悬停写明 */}
          <label className="asst-incog" data-tip={tr('assistant.incognitoTip')}>
            <span>{tr('assistant.incognito')}</span>
            <button type="button" role="switch" aria-checked={incognito} className={`asst-switch${incognito ? ' on' : ''}`} onClick={() => ensure({ incognito: !incognito })}><i /></button>
          </label>
          <button className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm" aria-label={tr('assistant.newChat')} data-tip={tr('assistant.newChatTip')} onClick={() => ensure({ incognito, fresh: true })}><PlusIcon size={16} /></button>
          {/* 「⋯」（v2，D13A）：历史对话 / 用哪个 AI / 模型 / 在访达中打开助理文件夹。菜单由对话视图摆（assistantUi 的命令通道） */}
          <button className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm" aria-label={tr('assistant.menu.more')} data-testid="asst-more" onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const at = { x: r.left, y: r.bottom + 4 }
            if (!requestAssistantMenu(at)) setFallbackMenu(at)
          }}><MoreIcon size={16} /></button>
          <button className="ui-btn ui-btn--icon ui-btn--ghost ui-btn--sm" aria-label={tr('assistant.close')} onClick={() => closeRightPanel('assistant')}><CloseIcon /></button>
          {fallbackMenu && <CanvasContextMenu x={fallbackMenu.x} y={fallbackMenu.y} onClose={() => setFallbackMenu(null)}
            items={[{ label: tr('assistant.menu.reveal'), leadingIcon: <FolderOpenIcon size={14} />, onClick: () => { void window.api.assistant.reveal() } }]} />}
        </div>
        {unread > 0 && <button type="button" className="asst-unread-toast" onClick={() => { setAssistantTab('chat'); clearAssistantUnread() }}>{tr('assistant.unreadToast', { count: unread })}</button>}
        {/* 页签按 15a 的分段 / 导航项：12 · 高 32 · 圆角 7，当前页签强选中，只加粗、提亮（.asst-lbl 预留加粗字宽，不跳） */}
        <div className="asst-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'chat'} className="asst-tab" onClick={() => setAssistantTab('chat')}>
            <span className="asst-lbl" data-text={tr('assistant.tab.chat')}>{tr('assistant.tab.chat')}</span>
          </button>
          <button role="tab" aria-selected={tab === 'memory'} className="asst-tab" onClick={() => setAssistantTab('memory')}>
            <span className="asst-lbl" data-text={tr('assistant.tab.memory')}>{tr('assistant.tab.memory')}</span>
            {badge > 0 && <span className="asst-badge">{badge}</span>}
          </button>
          <button role="tab" aria-selected={tab === 'reports'} className="asst-tab" data-testid="asst-tab-reports" onClick={() => setAssistantTab('reports')}>
            <span className="asst-lbl" data-text={tr('assistant.tab.reports')}>{tr('assistant.tab.reports')}</span>
            {reportsUnread > 0 && <span className="asst-badge" data-testid="asst-reports-badge">{reportsUnread}</span>}
          </button>
        </div>
        <div className="asst-body">
          {tab === 'chat' ? (
            <div className="asst-slot" data-asst-slot>
              {prep === 'loading' && !leaf && <div className="asst-hint">{tr('assistant.preparing')}</div>}
              {prep === 'fail' && (
                <div className="asst-hint">
                  <div>{tr('assistant.prepareFail')}</div>
                  <button className="ui-btn ui-btn--sm" onClick={() => ensure()}>{tr('assistant.retry')}</button>
                </div>
              )}
            </div>
          ) : tab === 'memory' ? (
            <MemoryPage active={open && tab === 'memory'} focus={memoryFocus} />
          ) : (
            <ReportsPage />
          )}
        </div>
      </div>
      {previewFile && <AssistantFilePreview file={previewFile} canPlace={false} onPlace={() => {}} onClose={closeAssistantFile} />}
    </aside>
  )
}
