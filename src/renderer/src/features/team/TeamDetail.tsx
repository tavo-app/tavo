// 任务树右侧的成员详情（点成员卡选中时出现，计划 T6b）：改模型、换 CLI（换手）、打开对话、叫停。
//
// · 改模型走 agentChat:setParams，**下一条消息起生效**（不打断这一轮）
// · 换 CLI = 换手：新起一个会话接手、停掉旧的（handoff.ts）。确认框把四件事说清：不带原对话记忆、
//   要等这一轮结束、会再花一次读上下文的钱、旧对话与工作树留着；并提示「只想换模型用改模型更省」。
//   这一轮还在跑时不给换（按钮置灰写明原因）—— 计划里「排着等这一轮结束、可取消」留到 P1b
// · 叫停 = 终止（会话记录删掉，接不回上下文），所以要确认
//
// 信息分级（15a「五」，详情本身是 L3）：要你处理的事 → 派给它的活 → 最近消息（默认 3 条）；花费并进副标题；
// 「换模型 / 换 CLI」是高级项，再折叠一层（MotionDisclosure），说明文字在悬停里；页脚只留「打开对话」，加下级与停掉进「⋯」

import { useEffect, useState, useId } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { HarnessId } from '../../../../shared/types'
import { fmtCost, shownCost } from '../../../../shared/teamCost'
import { memberUp } from '../../../../shared/teamProtocol'
import { rowModelText } from '../../../../shared/modelBadge.ts'
import { CliBrandIcon } from '../../ui/CliBrandIcon'
import { TeamFace } from './TeamFace'
import { ChevronDownIcon, CloseIcon, MoreIcon } from '../../ui/Icons'
import type { CanvasMenuItem, MenuPoint } from '../../ui/CanvasContextMenu'
import { Menu, useMenuTrigger } from '../../ui/Menu'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { TEAM_CLIS, type ReadinessMap } from './teamCli'
import { probeTeamReadiness } from './teamCliProbe'
import { handoffMember, liveReportsOf } from './handoff'
import { stopMembers } from './teamStop'
import { cliLabel } from './TeamMemberCard'
import { memberTone } from './teamTreeModel'
import { stateTextOf } from './agentAge'
import { TeamRecent, TeamTaskSection } from './TeamTaskSection'

export function TeamDetail({ m, now, cwd, goal, task, onOpen, onOpenLead, onClose, onAddReport }: {
  m: SessionBrief
  now: number
  cwd: string
  goal?: string
  task?: string
  onOpen: () => void
  /** 打开派它活的那段对话（失败卡「缺输入 / 超预算」的按钮用）。上级不在就不给 */
  onOpenLead?: () => void
  onClose: () => void
  /** 「加一个下级」（P3 T32，拖拽之外给键盘用户的入口）。第二层成员没有 */
  onAddReport?: () => void
}): JSX.Element {
  const tr = useT()
  const [ready, setReady] = useState<ReadinessMap | null>(null)
  const [model, setModel] = useState(m.model ?? '')
  const [modelNote, setModelNote] = useState<'saved' | 'failed' | null>(null)
  const [handoff, setHandoff] = useState<{ to: HarnessId; state: 'running' | 'failed' | 'reports'; turnFailed?: boolean; n?: number } | null>(null)
  useEffect(() => { void probeTeamReadiness().then(setReady).catch(() => setReady({})) }, [])
  useEffect(() => { setModel(m.model ?? ''); setModelNote(null) }, [m.id, m.model])

  const { tone, health } = memberTone(m, now)
  const cost = shownCost(m.tally)
  const costText = cost.usd !== undefined ? (cost.estimated ? tr('teamUi.cost.estimated', { cost: fmtCost(cost.usd) }) : fmtCost(cost.usd)) : ''
  const tokTip = `${((m.tally?.tokensIn ?? 0) + (m.tally?.tokensOut ?? 0)).toLocaleString()} tok`
  const [advOpen, setAdvOpen] = useState(false)
  const advShown = advOpen || !!handoff || !!modelNote
  const advId = useId()
  const [menu, setMenu] = useState<MenuPoint | null>(null)
  const more = useMenuTrigger(menu !== null)
  const busy = m.busy === true

  const applyModel = (): void => {
    const v = model.trim()
    if (!v || v === m.model) return
    void window.api.agentChat.setParams(m.id, { model: v }).then((r) => setModelNote(r.ok ? 'saved' : 'failed')).catch(() => setModelNote('failed'))
  }

  const askHandoff = async (to: HarnessId): Promise<void> => {
    // 名下还有下级在跑就不换（liveReportsOf）：先说清楚，别等用户点了确认再告诉他
    const n = liveReportsOf(m, await window.api.agentChat.listSessions().catch(() => [])).length
    if (n) { setHandoff({ to, state: 'reports', n }); return }
    useStore.getState().requestConfirm({
      message: tr('teamUi.detail.handoffConfirm', { from: cliLabel(m.cli, tr), to: cliLabel(to, tr) }),
      confirmLabel: tr('teamUi.detail.handoffGo'),
      onConfirm: () => {
        setHandoff({ to, state: 'running' })
        void handoffMember(m, to, { projectPath: cwd, goal, task, fromCliName: cliLabel(m.cli, tr) })
          .then((r) => setHandoff(r.ok ? null : r.error === 'reports' ? { to, state: 'reports' } : { to, state: 'failed', turnFailed: r.error === 'failed' }))
          .catch(() => setHandoff({ to, state: 'failed' }))
      }
    })
  }

  const stop = (): void => {
    useStore.getState().requestConfirm({
      message: tr('teamUi.panel.stopConfirm', { cli: m.role ?? cliLabel(m.cli, tr) }),
      confirmLabel: tr('teamUi.panel.stop'),
      onConfirm: () => { void stopMembers([m]); onClose() } // 走协议的记一条取消、连同他派出去的人一起停，派他的 Bot 也才知道
    })
  }

  // 页脚「⋯」（L2）：加一个下级（低频）、停掉（破坏性，放最下面、红字，点了还要确认）
  const footItems: CanvasMenuItem[] = [
    ...(onAddReport ? [{ label: tr('teamUi.add.button'), testId: 'tm-add-report', onClick: onAddReport }] : []),
    ...(memberUp(m) ? [{ label: tr('teamUi.panel.stop'), danger: true, testId: 'tm-stop', onClick: stop }] : [])
  ]

  return (
    <aside className="tm-detail" data-testid="tm-detail">
      <header className="tm-detail-h">
        {/* 头像是这位套的角色的脸；「用哪家」在名字下面那行字里 */}
        <span className="tm-av" data-tone={tone}><TeamFace roleId={m.roleId} running={tone === 'run'} /></span>
        <div className="tm-who">
          <div className="tm-nm">{m.role ?? cliLabel(m.cli, tr)}</div>
          <div className="tm-md" data-testid="tm-detail-sub" data-tip={tokTip}>{cliLabel(m.cli, tr)}{m.model ? ` · ${rowModelText(m.model)}` : ''} · {stateTextOf(health, true, m.retries)}{costText ? ` · ${costText}` : ''}</div>
        </div>
        <button className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={tr('teamUi.detail.close')} onClick={onClose}><CloseIcon size={14} /></button>
      </header>
      <div className="tm-detail-body">
        <TeamTaskSection m={m} now={now} onOpen={onOpen} onOpenLead={onOpenLead} />
        {task && (
          <section className="tm-field">
            <label>{tr('teamUi.detail.task')}</label>
            <div className="tm-brief">{task}</div>
          </section>
        )}
        <TeamRecent m={m} />
        {/* 高级项：换模型 / 换 CLI。换手进行中、失败、被拦时自动展开（那是要你知道的状态） */}
        <button className="ui-btn ui-btn--sm ui-btn--ghost tm-adv-toggle" data-testid="tm-adv-toggle" aria-expanded={advShown} aria-controls={advId} onClick={() => setAdvOpen(!advShown)}>
          {tr('teamUi.detail.adv')}
          <ChevronDownIcon size={12} />
        </button>
        <MotionDisclosure open={advShown} id={advId}>
        <section className="tm-field">
          <label htmlFor={`tm-model-${m.id}`}>{tr('teamUi.detail.model')}</label>
          <div className="tm-row">
            <input
              id={`tm-model-${m.id}`}
              className="ui-input"
              data-testid="tm-model"
              value={model}
              placeholder={tr('teamUi.detail.modelPh')}
              data-tip={tr('teamUi.detail.modelHint')}
              onChange={(e) => { setModel(e.target.value); setModelNote(null) }}
            />
            <button className="ui-btn ui-btn--sm" data-testid="tm-model-apply" disabled={!model.trim() || model.trim() === m.model} onClick={applyModel}>
              {tr('teamUi.detail.apply')}
            </button>
          </div>
          {modelNote && <span className="tm-hint" role="status">{tr(modelNote === 'saved' ? 'teamUi.detail.modelSaved' : 'teamUi.detail.modelFailed')}</span>}
        </section>
        <section className="tm-field">
          <label>{tr('teamUi.detail.cli')}</label>
          <div className="tm-seg" role="group" data-tip={tr('teamUi.detail.cliHint')}>
            {TEAM_CLIS.map((c) => {
              const state = ready?.[c]
              const off = c !== m.cli && (busy || handoff?.state === 'running' || state !== 'ready')
              const why = c === m.cli ? undefined : busy ? tr('teamUi.detail.waitTurn') : state && state !== 'ready' ? tr(`teamUi.detail.cliState.${state}`) : undefined
              return (
                <button
                  key={c}
                  className={`ui-btn ui-btn--sm${c === m.cli ? ' is-selected' : ''}`}
                  data-testid={`tm-cli-${c}`}
                  aria-pressed={c === m.cli}
                  disabled={off}
                  data-tip={why}
                  onClick={() => { if (c !== m.cli) void askHandoff(c) }}
                >
                  <CliBrandIcon cliId={c} size={14} />
                  {cliLabel(c, tr)}
                </button>
              )
            })}
          </div>
          {(handoff || busy) && <span className="tm-hint" data-testid="tm-handoff-note" role="status">
            {handoff?.state === 'running'
              ? tr('teamUi.detail.handingOff', { to: cliLabel(handoff.to, tr) })
              : handoff?.state === 'reports'
                ? tr('teamUi.detail.handoffReports', { who: m.role ?? cliLabel(m.cli, tr), n: handoff.n ?? 1 })
              : handoff?.state === 'failed'
                ? tr(handoff.turnFailed ? 'teamUi.detail.handoffTurnFailed' : 'teamUi.detail.handoffFailed', { to: cliLabel(handoff.to, tr) })
                : tr('teamUi.detail.waitTurn')}
          </span>}
        </section>
        </MotionDisclosure>
      </div>
      <footer className="tm-detail-f">
        <button className="ui-btn ui-btn--sm" onClick={onOpen}>{tr('teamUi.tree.openChat')}</button>
        {footItems.length > 0 && (
          <button
            ref={more.ref}
            {...more.props}
            type="button"
            className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost tm-detail-more"
            data-testid="tm-detail-more"
            aria-label={tr('teamUi.tree.more')}
            data-tip={menu ? undefined : tr('teamUi.tree.more')}
            onClick={(e) => setMenu(more.intent(e) === 'close' ? null : { ...more.pointOf(e.currentTarget), x: e.currentTarget.getBoundingClientRect().right - 200 })}
          >
            <MoreIcon size={14} />
          </button>
        )}
        {menu && <Menu {...menu} items={footItems} ariaLabel={tr('teamUi.tree.more')} returnFocusTo={more.ref} portalAttrs={{ 'data-over-dialog': '' }} onClose={() => setMenu(null)} />}
      </footer>
    </aside>
  )
}
