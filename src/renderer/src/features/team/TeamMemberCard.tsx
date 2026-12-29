// 任务树里的一张成员卡。信息分级（15a「五」）：
//   L0 常驻 = 头像（这位套的角色的脸，外圈是状态色）+ 角色名 + 名字后面一枚小品牌图标（用哪家）+ 状态 + 一行任务；
//             要你动手的（在问你、迟迟没开工、等你时的「打开对话」）破例常驻
//   L1 悬停 / 聚焦整张卡 = CLI · 模型、花费、用时、退回次数（data-tip）
//   L2 / L3 = 点卡片选中看详情；「打开对话」平时是标题行右侧悬停 / 聚焦 / 选中时才显形的小图标（占位固定，卡片不跳高）
//
// 材质用设计系统的 .ui-card（15 号图纸 ②：渐变发丝线只限对话流里的卡）；状态靠状态胶囊和头像外圈表达，
// 选中用 .is-selected（accent 边 = 状态，允许）。

import type { SessionBrief } from '../../../../shared/agentChat'
import { fmtCost, shownCost } from '../../../../shared/teamCost'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { MessageIcon } from '../../ui/Icons'
import { useT } from '../../i18n.ts'
import { isCommitEnter } from '../../ui/imeEnter'
import { ageMsOf, fmtAge, stateTextOf } from './agentAge'
import { memberTone, type TaskLabel } from './teamTreeModel'
import { useContext } from 'react'
import { TeamDndContext, dropProps } from './teamDnd'
import { TeamFace } from './TeamFace'

// tr 参数保留给现有调用方；名字统一从 agentDisplayName 取（调用在 render 里，切语言会重渲染）
export function cliLabel(cli: string, _tr?: ReturnType<typeof useT>): string {
  return agentDisplayName(cli)
}

/** 任务状态的字（P2）。失败带原因分类；不是协议成员返回 undefined，由调用方按进程状态写 */
export function taskLabelText(l: TaskLabel | undefined, tr: ReturnType<typeof useT>): string | undefined {
  if (!l) return undefined
  if (l.key === 'teamUi.state.failed') return l.cause ? `${tr('teamUi.state.failed')} · ${tr(`teamUi.msg.cause.${l.cause}`)}` : tr('teamUi.state.failed')
  return tr(l.key)
}

export function TeamMemberCard({ m, now, task, selected, onSelect, onOpen }: {
  m: SessionBrief
  now: number
  task?: string
  selected?: boolean
  onSelect?: () => void
  onOpen: () => void
}): JSX.Element {
  const tr = useT()
  const dnd = useContext(TeamDndContext)
  const { tone, health, label: taskLabel, rejects, notStarted } = memberTone(m, now)
  const cost = shownCost(m.tally)
  // 「已被回收」：进程没了、不是中断、这一轮早跑完了 —— 下次给它发消息会自动接上（sessionState 的空闲回收）
  const reaped = !m.alive && m.ended !== 'interrupted' && m.busy === false
  const label = taskLabelText(taskLabel, tr) ?? (
    tone === 'queue' ? tr('teamUi.tree.queued')
      : tone === 'wait' ? tr('teamUi.tree.waiting')
        : reaped ? tr('teamUi.tree.reaped')
          : stateTextOf(health, true, m.retries))
  const costText = cost.usd !== undefined ? (cost.estimated ? tr('teamUi.cost.estimated', { cost: fmtCost(cost.usd) }) : fmtCost(cost.usd)) : ''
  const tip = [
    `${cliLabel(m.cli, tr)}${m.model ? ` · ${m.model}` : ''}`,
    [costText, fmtAge(ageMsOf(health, m.startedAt, m.lastActiveAt, now))].filter(Boolean).join(' · '),
    rejects ? tr('teamUi.badge.rejects', { n: rejects }) : ''
  ].filter(Boolean).join('\n')
  const waitingYou = tone === 'wait'
  const open = (e: { stopPropagation(): void }): void => { e.stopPropagation(); onOpen() }
  return (
    <div
      className={`tm-member ui-card ui-card--compact ui-card--interactive${selected ? ' is-selected' : ''}`}
      data-tone={tone}
      data-testid="tm-card"
      data-session={m.id}
      data-parent={m.parentId}
      {...dropProps(dnd, { sessionId: m.id, label: m.role ?? m.id, depth: m.depth ?? 1, roleId: m.roleId, cli: m.cli })}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onDoubleClick={onOpen}
      // 回车只认卡片自己：焦点在「打开对话」上按回车是打开对话，不该顺带切一次选中（2026-10-21 发版前审查）
      onKeyDown={(e) => { if (e.target === e.currentTarget && isCommitEnter(e)) onSelect?.() }}
      data-tip={tip}
      aria-description={tip}
    >
      <div className="tm-member-h">
        <span className="tm-av" data-tone={tone}><TeamFace roleId={m.roleId} running={tone === 'run'} /></span>
        {/* 「用哪家」的小图标紧跟在名字后面；名字优先 —— 一行放不下两样时让位的是图标（悬停提示里还有），见 team.css 的 .tm-name */}
        <div className="tm-name"><span className="tm-nm">{m.role ?? cliLabel(m.cli, tr)}</span><CliBrandIcon cliId={m.cli} size={12} radius={2} /></div>
        <span className="tm-st ui-chip ui-chip--status" data-tone={tone}>
          {tone === 'run' && <i className="tm-spin" aria-hidden="true" />}
          {label}
        </span>
        {!waitingYou && (
          <button
            className="tm-open-icon ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost"
            data-testid="tm-open"
            aria-label={tr('teamUi.tree.openChat')}
            data-tip={tr('teamUi.tree.openChat')}
            onClick={open}
          >
            <MessageIcon size={14} />
          </button>
        )}
      </div>
      {/* 要你动手时才常驻：迟迟没开工；等你裁决时的退回次数（裁决的依据）。平时退回次数只在悬停里 */}
      {(notStarted || (waitingYou && rejects)) && (
        <div className="tm-badges">
          {waitingYou && rejects ? <span className="ui-chip ui-chip--status ui-chip--warn" data-testid="tm-badge-rejects">{tr('teamUi.badge.rejects', { n: rejects })}</span> : null}
          {notStarted && <span className="ui-chip ui-chip--status ui-chip--warn" data-testid="tm-badge-notstarted">{tr('teamUi.badge.notStarted')}</span>}
        </div>
      )}
      {/* 它摆了征询卡：卡上露一行问题，点卡片在详情里直接答（对话右侧「协作」页里也能答，ShelfCrewMember） */}
      {m.pendingCard ? <div className="tm-ask-line" data-testid="tm-ask-line">{tr('teamUi.detail.askLine', { q: m.pendingCard.title })}</div> : task && <div className="tm-task">{task}</div>}
      {/* 等你：「打开对话」破例常驻、是主按钮 */}
      {waitingYou && (
        <div className="tm-member-f">
          <button className="tm-open ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-open" onClick={open}>
            {tr('teamUi.tree.openChat')}
          </button>
        </div>
      )}
    </div>
  )
}
