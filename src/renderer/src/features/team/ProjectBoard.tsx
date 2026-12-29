
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { HarnessId } from '../../../../shared/types'
import { heardBriefs } from '../../../../shared/shelfCrew'
import { t, useT } from '../../i18n'
import { usePerfTier } from '../../perfTierLive'
import { useStore } from '../../store'
import { CloseIcon } from '../../ui/Icons'
import { ModalShell } from '../../ui/ModalShell'
import { showFrameBotEntry } from '../projectBot/entry'
import { conversationPane } from '../projectBot/orderPane'
import { handoffMember, liveReportsOf } from './handoff'
import { openMemberChat } from './openMemberChat'
import { closeProjectBoard, useProjectBoard, type ProjectBoardTarget } from './openProjectBoard'
import { isPluginRoleId } from './pluginRoles'
import { TeamAddMember } from './TeamAddMember'
import { TeamDetail } from './TeamDetail'
import { TeamDndContext, type DropTarget, type TeamDnd } from './teamDnd'
import { TeamFaceProvider } from './TeamFace'
import { TeamTree } from './TeamTree'
import { buildTeamTree } from './teamTreeModel'
import { goalOf, taskOf, useRoster } from './useRosterTasks'
import { useNowTick, useTeamBriefs } from './useTeamBriefs'
import { useTeamBudget } from './useTeamSpend'
import './team.css'

export function ProjectBoardHost(): JSX.Element | null {
  const at = useProjectBoard()
  return at && <ProjectBoard key={at.cwd} {...at} />
}

function ProjectBoard({ cwd, frameId }: ProjectBoardTarget): JSX.Element {
  const tr = useT()
  const box = useRef<HTMLElement>(null)
  const titleId = useId()
  const project = useStore((s) => s.projects.find((p) => p.path === cwd)?.name) ?? cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd
  const briefs = useTeamBriefs()
  const now = useNowTick(5_000)
  // 花名册按「快照里出现过哪些批次」取（有新批次起来就重读）；建树要用它（三层、并批、待开工的虚卡，P2b）
  const batchKey = useMemo(() => [...new Set((briefs ?? []).map((b) => b.batchId).filter(Boolean))].sort().join(','), [briefs])
  const { roster, asked } = useRoster(cwd, batchKey)
  const model = useMemo(() => buildTeamTree(heardBriefs(briefs ?? [], roster?.batches ?? [], asked), cwd, roster), [briefs, cwd, roster, asked])
  const budget = useTeamBudget(cwd, frameId, briefs)
  const still = usePerfTier()?.tier === 'low'
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // 选中的成员（换手后旧的会消失：找不到就当没选中）
  const selected = selectedId ? (briefs ?? []).find((b) => b.id === selectedId) : undefined
  // 详情占掉右边一条，任务树跟着变窄：选中的那张要是因此被挡到外面，带回来
  useLayoutEffect(() => {
    if (selectedId) box.current?.querySelector('.tm-member.is-selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedId])

  // 去某段对话之前先收起看板，不然它还盖在那段对话上面
  const open = (b: SessionBrief): void => {
    closeProjectBoard()
    // 项目 Bot 的会话只能在它自己那段 Bot 对话里看：走 openMemberChat 会把它挂进一个普通对话窗格
    if (b.owner === 'bot') {
      const pane = conversationPane(b.botKey)
      if (pane) useStore.getState().showBotPane(pane, t('settings.pane.kind.botConversation'), frameId)
      return
    }
    openMemberChat(b)
  }

  // 拖专家卡 / 加下级（P3 T32）：落在同岗位的成员上 = 改派（换手到同一家，新起一个接手）；其余弹「加一个下级」
  const [adding, setAdding] = useState<{ target: DropTarget; roleId?: string } | null>(null)
  const dnd = useMemo<TeamDnd>(() => ({
    onDropRole: (target, roleId) => {
      const m = target.depth >= 1 ? (briefs ?? []).find((b) => b.id === target.sessionId) : undefined
      if (m && m.roleId === roleId) {
        const n = liveReportsOf(m, briefs ?? []).length
        if (n) {
          useStore.getState().requestConfirm({ message: t('teamUi.detail.handoffReports', { who: m.role ?? m.id, n }), confirmLabel: t('teamUi.add.ok'), onConfirm: () => {} })
          return
        }
        useStore.getState().requestConfirm({
          message: t('teamUi.add.reassign', { role: m.role ?? roleId, who: m.role ?? m.id }),
          confirmLabel: t('teamUi.add.reassignGo'),
          onConfirm: () => { void handoffMember(m, m.cli as HarnessId, { projectPath: cwd, goal: m.batchId ? goalOf(roster, m.batchId) : undefined, task: taskOf(roster, m.batchId, m.role), fromCliName: m.cli }) }
        })
        return
      }
      setAdding({ target, roleId })
    }
  }), [briefs, roster, cwd])
  // 还在等别人、没开工的（没有会话，只在花名册上）也占着名字：它到点开工时，结论和同名的这位写进同一个目录
  const takenRoles = [
    ...(briefs ?? []).filter((b) => b.owner === 'team').map((b) => b.role ?? ''),
    ...(roster?.batches ?? []).flatMap((b) => b.agents.filter((a) => a.pending).map((a) => a.role))
  ]
  const lead = selected && (briefs ?? []).find((b) => b.id === selected.parentId)

  return (
    <ModalShell
      as="section"
      boxRef={box}
      onClose={closeProjectBoard}
      initialFocus="[data-board-heading]"
      mask={{
        className: 'tm-board-scrim',
        'data-workbench-modal': true,
        'data-rp-portal': true,
        'data-tk-keep': true,
        onMouseDown: (e) => {
          e.stopPropagation()
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          closeProjectBoard()
        }
      }}
      // 盒子不拦按下：遮罩的处理自己判 target（上面），和迁到 ModalShell 之前一样
      box={{ className: 'tm-host tm-board', 'data-testid': 'tm-board', 'data-still': still ? '1' : undefined, 'aria-labelledby': titleId, onMouseDown: undefined }}
    >
          <header className="tm-board-h">
            <div className="tm-board-t">
              <h2 id={titleId} data-board-heading tabIndex={-1}>
                {tr('chat.workbar.boardTitle')}
                <span className="tm-beta">Beta</span>
              </h2>
              <small dir="auto" data-tip={cwd}>{project}</small>
            </div>
            <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" data-testid="tm-board-close" aria-label={tr('teamUi.board.close')} onClick={closeProjectBoard}>
              <CloseIcon size={16} />
            </button>
          </header>
          <TeamDndContext.Provider value={dnd}>
            {/* 看板里所有角色头像（成员卡、详情、专家库）共用这一层：现取一次角色卡；看板静止时头像也不动 */}
            <TeamFaceProvider still={still} plugins={(briefs ?? []).some((b) => isPluginRoleId(b.roleId))}>
              {adding && <TeamAddMember target={adding.target} roleId={adding.roleId} cwd={cwd} takenRoles={takenRoles} onClose={() => setAdding(null)} />}
              <TeamTree
                model={model}
                roster={roster}
                now={now}
                onOpen={open}
                onNewBot={frameId ? () => { closeProjectBoard(); showFrameBotEntry(frameId) } : undefined}
                selectedId={selectedId}
                onSelect={setSelectedId}
                budget={budget}
                cwd={cwd}
                detail={selected && (
                  <TeamDetail
                    key={selected.id}
                    m={selected}
                    now={now}
                    cwd={cwd}
                    goal={selected.batchId ? goalOf(roster, selected.batchId) : undefined}
                    task={taskOf(roster, selected.batchId, selected.role)}
                    onOpen={() => open(selected)}
                    onOpenLead={lead ? () => open(lead) : undefined}
                    onClose={() => setSelectedId(null)}
                    onAddReport={(selected.depth ?? 1) < 2 ? () => setAdding({ target: { sessionId: selected.id, label: selected.role ?? selected.id, depth: selected.depth ?? 1, roleId: selected.roleId, cli: selected.cli } }) : undefined}
                  />
                )}
              />
            </TeamFaceProvider>
          </TeamDndContext.Provider>
    </ModalShell>
  )
}
