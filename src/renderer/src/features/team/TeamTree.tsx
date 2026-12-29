// 项目协作看板的身子：最新一批的任务树 + 更早的批次 + 「其他会话」折叠组，左边专家库、右边成员详情。
//
// 根 = 发起这一批的对话，下面是成员，再下面是成员派出去的人。连线用一张 SVG 按实测位置画，
// 卡片换行、展开都跟着重画（ResizeObserver）。

import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import type { CanvasMenuItem } from '../../ui/CanvasContextMenu'
import { useT } from '../../i18n.ts'
import { batchStats, memberTone, type TeamBatch, type TeamTreeModel } from './teamTreeModel'
import { BatchTools, type TeamBudgetView } from './BatchTools'
import { TeamTimeline } from './TeamTimeline'
import { ExpertLibrary } from './ExpertLibrary'
import {legacyCardAction} from '../projectBot/collaborationRoute'
import { BotBadge } from '../projectBot/BotPortrait'
import { useRowIdentity } from '../projectBot/botAppearanceCache'
import type { BotConversationKey } from '../../../../shared/botConversation'
import { TeamTemplateDialog } from './TeamTemplateDialog'
import { TeamDndContext, dropProps } from './teamDnd'
import { TeamMemberCard, cliLabel } from './TeamMemberCard'
import { goalOf, taskOf } from './useRosterTasks'
import type { Roster } from '../../../../shared/teamRoster'
import { stateTextOf } from './agentAge'

export function TeamTree({ model, roster, now, onOpen, onNewBot, detail, selectedId, onSelect, budget, cwd }: {
  model: TeamTreeModel
  roster: Roster | null
  now: number
  onOpen: (b: SessionBrief) => void
  /** 去新建一个项目 Bot（现在新的协作都从 Bot 起）。没有 Frame 就不给 */
  onNewBot?: () => void
  /** 选中成员后的详情区（T6b）；没选中就不占位 */
  detail?: ReactNode
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** 项目协作预算（P3）：顶栏芯片，可改 */
  budget?: TeamBudgetView
  /** 项目路径（编排日志读账本、叫停时作废还没开工的） */
  cwd: string
}): JSX.Element {
  const tr = useT()
  const [latest, ...older] = model.batches
  // 自建模板（P3 T36）：存当前这批 / 从模板开始（以发起这批的那段对话的身份派）
  const [tpl, setTpl] = useState<'save' | 'start' | null>(null)
  const useBot=legacyCardAction(true)==='open-bot'
  const rosterBatch = latest ? roster?.batches.find((b) => b.id === latest.id) : undefined
  // 模板两项收进这一批的「⋯」（信息分级 L2：低频操作不常驻）
  const start = useBot ? onNewBot : () => setTpl('start')
  const templates: CanvasMenuItem[] = cwd && latest?.parent ? [
    ...(start ? [{ label: tr(useBot ? 'botInspector.newEntry' : 'teamUi.tpl.startTitle'), testId: 'tm-menu-tpl-start', onClick: start }] : []),
    ...(rosterBatch ? [{ label: tr('teamUi.tpl.saveTitle'), testId: 'tm-menu-tpl-save', onClick: () => setTpl('save') }] : [])
  ] : []
  return (
    <div className="tm-panel" data-testid="tm-panel">
      {cwd && <ExpertLibrary />}
      {tpl && cwd && <TeamTemplateDialog mode={tpl} cwd={cwd} leadId={latest?.parent?.id} batch={rosterBatch} onClose={() => setTpl(null)} />}
      <div className="tm-main">
        {latest ? (
          <>
            <BatchTree batch={latest} roster={roster} now={now} cwd={cwd} onOpen={onOpen} selectedId={selectedId} onSelect={onSelect} budget={budget} extra={templates} />
            {cwd && <TeamTimeline cwd={cwd} members={[...latest.members, ...Object.values(latest.children).flat()]} leadId={latest.parent?.id} now={now} />}
          </>
        ) : (
          <div className="tm-empty">{tr('teamUi.tree.empty')}</div>
        )}
        {older.length > 0 && (
          <details className="tm-group">
            <summary>{tr('teamUi.tree.olderBatches', { n: older.length })}</summary>
            {older.map((b) => (
              <BatchTree key={b.id || 'legacy'} batch={b} roster={roster} now={now} cwd={cwd} onOpen={onOpen} selectedId={selectedId} onSelect={onSelect} compact />
            ))}
          </details>
        )}
        {model.others.length > 0 && (
          <details className="tm-group" data-testid="tm-others">
            <summary>{tr('teamUi.tree.others', { n: model.others.length })}</summary>
            <div className="tm-others">
              {model.others.map((o) => (
                <button key={o.id} className="tm-other ui-btn ui-btn--ghost ui-btn--sm" onClick={() => onOpen(o)}>
                  <CliBrandIcon cliId={o.cli} size={14} />
                  <span>{o.role ?? cliLabel(o.cli, tr)}</span>
                  <em>{stateTextOf(memberTone(o, now).health, false, o.retries)}</em>
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
      {detail}
    </div>
  )
}

/** 树根：派这一批的那段对话 */
function RootCard({ lead, name, badge, onOpen }: { lead: SessionBrief; name: string; badge?: ReactNode; onOpen: (b: SessionBrief) => void }): JSX.Element {
  const tr = useT()
  const dnd = useContext(TeamDndContext)
  return (
    <button className="tm-root ui-card ui-card--compact ui-card--interactive" data-root data-owner={lead.owner} onClick={() => onOpen(lead)} {...dropProps(dnd, { sessionId: lead.id, label: name, depth: 0, cli: lead.cli })}>
      <CliBrandIcon cliId={lead.cli} size={16} />
      <span className="tm-nm">{name}</span>
      {badge}
      <span className="tm-md">{cliLabel(lead.cli, tr)}</span>
    </button>
  )
}
/** 项目 Bot 派的：写它的名字，点开是它那段 Bot 对话 */
function BotRoot({ lead, bot, onOpen }: { lead: SessionBrief; bot: BotConversationKey; onOpen: (b: SessionBrief) => void }): JSX.Element {
  const tr = useT()
  const name = useRowIdentity(bot.projectId, bot.botId)?.name ?? tr('teamUi.bot.coordinator')
  return <RootCard lead={lead} name={name} badge={<BotBadge />} onOpen={onOpen} />
}

function BatchTree({ batch, roster, now, cwd, onOpen, selectedId, onSelect, compact, budget, extra }: {
  batch: TeamBatch
  roster: Roster | null
  cwd: string
  now: number
  onOpen: (b: SessionBrief) => void
  selectedId: string | null
  onSelect: (id: string | null) => void
  compact?: boolean
  budget?: TeamBudgetView
  /** 「⋯」里多出来的几项（模板，只给最新一批） */
  extra?: CanvasMenuItem[]
}): JSX.Element {
  const tr = useT()
  const s = batchStats(batch, now)
  const goal = goalOf(roster, batch.id)
  const subMembers = batch.members.flatMap((m) => batch.children?.[m.id] ?? [])
  const treeRef = useRef<HTMLDivElement>(null)
  // 进度的明细（L1 悬停）：在跑 / 排队
  const progressTip = [s.running > 0 ? tr('teamUi.tree.statRunning', { n: s.running }) : '', s.queued > 0 ? tr('teamUi.tree.statQueued', { n: s.queued }) : ''].filter(Boolean).join(' · ') || undefined
  const [wires, setWires] = useState<{ d: string; tone: string }[]>([])

  // 连线：根卡底边中点 → 中间横线 → 每张成员卡顶边中点。按实测位置画，卡片换行也对得上
  useLayoutEffect(() => {
    const tree = treeRef.current
    if (!tree || !batch.parent) { setWires([]); return }
    const draw = (): void => {
      const box = tree.getBoundingClientRect()
      const root = tree.querySelector<HTMLElement>('[data-root]')
      if (!root || !box.width) return
      // 弹窗弹出来时整块在放大：getBoundingClientRect 是此刻的屏幕像素，要换回元素自己的坐标
      const k = tree.offsetWidth ? box.width / tree.offsetWidth : 1
      const out: { d: string; tone: string }[] = []
      // 每张卡从它的上级卡底边连下来（第二层连到它的上级成员，P2b）；上级不在树上的（第一层、待开工虚卡）从根连
      for (const el of tree.querySelectorAll<HTMLElement>('[data-session],[data-pending]')) {
        const up = el.dataset.parent ? tree.querySelector<HTMLElement>(`[data-session="${CSS.escape(el.dataset.parent)}"]`) : null
        const ra = (up ?? root).getBoundingClientRect()
        const x1 = (ra.left + ra.width / 2 - box.left) / k, y1 = (ra.bottom - box.top) / k
        const rb = el.getBoundingClientRect()
        const x2 = (rb.left + rb.width / 2 - box.left) / k, y2 = (rb.top - box.top) / k
        const my = y1 + (y2 - y1) / 2
        out.push({ d: `M${x1} ${y1} V${my} H${x2} V${y2}`, tone: el.dataset.tone ?? 'done' })
      }
      setWires(out)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(tree)
    // 弹窗弹出来是 transform 动画，尺寸不变 ResizeObserver 不会再报；只在开头量，取整的零点几像素会一直留着。
    // 动画放完再量一次
    const host = tree.closest('[role="dialog"]')
    host?.addEventListener('animationend', draw)
    return () => {
      ro.disconnect()
      host?.removeEventListener('animationend', draw)
    }
  }, [batch])

  return (
    <section className={`tm-batch${compact ? ' is-compact' : ''}`} data-testid="tm-batch">
      <header className="tm-batch-h">
        <h3 className="tm-goal" data-testid="tm-goal" data-tip={goal}>{goal || tr('chat.workbar.dispatch')}</h3>
        {/* L0：进度；等你是要你动手的状态，破例常驻并上色。在跑 / 排队放悬停（L1） */}
        <span className="tm-stats">
          {s.waiting > 0 && <span data-tone="wait">{tr('teamUi.tree.statWaiting', { n: s.waiting })}</span>}
          <span data-tip={progressTip} tabIndex={progressTip ? 0 : undefined}>{tr('teamUi.tree.statDone', { done: s.done, total: s.total })}</span>
        </span>
        <BatchTools batch={batch} cwd={cwd} now={now} budget={budget} extra={extra} overDialog />
      </header>
      <div className="tm-tree" ref={treeRef}>
        <svg className="tm-wires" aria-hidden="true">
          {wires.map((w, i) => <path key={i} d={w.d} data-tone={w.tone} />)}
        </svg>
        {batch.parent && (
          <div className="tm-level">
            {batch.parent.botKey
              ? <BotRoot lead={batch.parent} bot={batch.parent.botKey} onOpen={onOpen} />
              : <RootCard lead={batch.parent} name={tr('teamUi.tree.rootChat')} onOpen={onOpen} />}
          </div>
        )}
        <div className="tm-level">
          {batch.members.map((m) => (
            <TeamMemberCard
              key={m.id}
              m={m}
              now={now}
              task={taskOf(roster, m.batchId, m.role)}
              selected={selectedId === m.id}
              onSelect={() => onSelect(selectedId === m.id ? null : m.id)}
              onOpen={() => onOpen(m)}
            />
          ))}
          {/* 还在等别人验收、没起进程的（after，P2b）：虚卡，不能点 */}
          {batch.pending.map((p) => (
            <div key={`pending-${p.role}`} className="tm-member tm-ghost ui-card ui-card--compact" data-pending={p.role} data-tone="queue" data-testid="tm-ghost">
              {/* 名字一行、状态一行：等的人可能有好几个，挤在一行会把名字挤没（英文截图里只剩胶囊） */}
              <div className="tm-nm">{p.role}</div>
              <span className="tm-st ui-chip ui-chip--status tm-ghost-st" data-tone="queue">{tr('teamUi.tree.waitAfter', { who: p.after.join(' / ') })}</span>
              <div className="tm-task">{p.task}</div>
            </div>
          ))}
        </div>
        {/* 第二层：成员往下派的人（P2b 三层），按上级成员的顺序排 */}
        {subMembers.length > 0 && (
          <div className="tm-level is-sub" data-testid="tm-level-2">
            {subMembers.map((m) => (
              <TeamMemberCard
                key={m.id}
                m={m}
                now={now}
                task={taskOf(roster, m.batchId, m.role)}
                selected={selectedId === m.id}
                onSelect={() => onSelect(selectedId === m.id ? null : m.id)}
                onOpen={() => onOpen(m)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
