// 协作关系图：这段对话真派出去的成员（2026-12-24）。左边是图，右边是来往；点一位，右边换成这位的详情。
// 摆位与来往在 crewGraph.ts；成员详情就是协作页签那一份（agentChat/ShelfCrewMember.tsx），别另写。
// 流程库只放可复用的分工，不混这里的进度；老的文字派工仍由 BotWorkflowPanel 画。
import { useMemo, useState } from 'react'
import type { BotIdentity } from '../../../../shared/projectBot'
import { crewStatus, type CrewFileRef, type CrewTalk, type ShelfBatch, type ShelfRole } from '../../../../shared/shelfCrew'
import { useT } from '../../i18n'
import { roleText } from '../../roleText'
import { ChevronLeftIcon, FolderIcon, GitBranchIcon } from '../../ui/Icons'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf'
import { SwapText } from '../../ui/motion/SwapText'
import { CrewStatusMark } from '../agentChat/CrewStatusMark'
import { CrewTalkMark, talkClock, talkVerb } from '../agentChat/CrewTalkMark'
import { ShelfCrewMember } from '../agentChat/ShelfCrewMember'
import { isPluginRoleId } from '../team/pluginRoles'
import { useRoleCardOf } from '../team/useRoleCardOf'
import { BotPortrait } from './BotPortrait'
import { BotWorkflowDialog } from './BotWorkflowDialog'
import { crewGraph, crewTalk, crewTally, roundPath, type CrewTalkRow, type DepEdge } from './crewGraph'
import './botWorkflow.css'
import './crewGraph.css'

const ghost = 'ui-btn ui-btn--sm ui-btn--ghost'
const SAY = {
  asking: 'botWorkflow.live.sayAsking',
  running: 'botWorkflow.live.sayRunning',
  review: 'botWorkflow.live.sayReview',
  done: 'botWorkflow.live.sayDone',
  none: 'botWorkflow.live.sayNone'
} as const
const idOf = (b: ShelfBatch, r: ShelfRole): string => JSON.stringify([r.batchId ?? b.id, r.role])

/** 协作页标题行上的入口：一枚图标，这一批此刻怎样在悬停里。没派过真成员时打开的是文字分工，再没有就是流程库 */
export function CrewGraphButton({ batch, plan, onOpen }: { batch?: ShelfBatch; plan?: { body: { steps: readonly unknown[] } }; onOpen: (el: HTMLElement) => void }): JSX.Element {
  const t = useT(),
    tally = batch && crewTally(batch)
  const tip = tally
    ? `${t('botWorkflow.graph')} · ${t(SAY[tally.say], { total: tally.total, n: tally.n })}`
    : plan
      ? `${t('botWorkflow.graph')} · ${t('botWorkflow.preview', { n: plan.body.steps.length })}`
      : t('botWorkflow.library')
  return (
    <button type="button" aria-haspopup="dialog" aria-label={tip} data-tip={tip} data-workflow-open data-crew-graph-open={batch ? '' : undefined} onClick={(e) => onOpen(e.currentTarget)}>
      <GitBranchIcon size={16} />
    </button>
  )
}

export function CrewGraphDialog({
  projectId,
  projectPath,
  bot,
  batches,
  openFile,
  onLibrary,
  onClose
}: {
  projectId: string
  projectPath: string
  bot?: BotIdentity
  /** 新的在前，至少一批 */
  batches: readonly ShelfBatch[]
  openFile: (ref: CrewFileRef, name: string) => void
  onLibrary: () => void
  onClose: () => void
}): JSX.Element {
  const t = useT(),
    cards = useRoleCardOf(batches.some((b) => b.roles.some((r) => isPluginRoleId(r.roleId))))
  const [batchId, pickBatch] = useState(batches[0].id),
    [member, pick] = useState<string | null>(null),
    // 打开之后才发生的来往，线上走一下；打开时已经有的不动
    [openedAt] = useState(Date.now)
  const batch = batches.find((b) => b.id === batchId) ?? batches[0]
  const g = useMemo(() => crewGraph(batch), [batch]),
    talk = useMemo(() => crewTalk(batch), [batch]),
    tally = crewTally(batch),
    newest = talk[0]
  const botName = bot?.name ?? t('botWorkflow.coordinator')
  const card = (r: ShelfRole) => cards(r.roleId)
  const nameOf = (r: ShelfRole): string => {
    const c = card(r)
    return (c && roleText(c, 'name')) || r.role
  }
  // 同一张角色卡派了两位：名字后面带上派活时起的名，分得清
  const label = (r: ShelfRole): string => {
    const name = nameOf(r)
    return name !== r.role && batch.roles.some((x) => x !== r && nameOf(x) === name) ? `${name} · ${r.role}` : name
  }
  const selected = batch.roles.findIndex((r) => idOf(batch, r) === member),
    role = batch.roles[selected]
  const choose = (i: number): void => pick(idOf(batch, batch.roles[i]))
  const verb = (e: CrewTalk): string => t(talkVerb(e.type))
  const ownerSays = (r: ShelfRole, e: CrewTalk): string =>
    e.type === 'reject' && r.receipt?.rejects ? t('botWorkflow.live.rejects', { n: r.receipt.rejects }) : verb(e)
  const depSays = (d: DepEdge): string => t(d.state === 'started' ? 'botWorkflow.live.started' : d.of > 1 ? 'botWorkflow.live.afterAll' : 'botWorkflow.live.afterOne')
  const row = (e: CrewTalkRow): JSX.Element => {
    const r = batch.roles[e.index],
      lead = r.under ? batch.roles.find((x) => !x.under && x.role === r.under) : undefined
    const from = e.by === 'member' ? r : e.by === 'lead' ? lead : undefined
    const who = e.by === 'user' ? t('botWorkflow.live.you') : from ? label(from) : botName
    const face = (x: ShelfRole | undefined): JSX.Element => (x ? <RoleFace {...roleFaceOf(card(x))} /> : <BotPortrait projectId={projectId} bot={bot} />)
    // 交给谁：成员往上交的，直接派的那些都是交给 Bot
    const to = e.by === 'member' ? lead : r,
      toWho = to ? label(to) : botName
    // 头像 图标 头像：名字在悬停里，读屏照念整句
    return (
      <li key={e.n} data-crew-talk={e.type}>
        <button type="button" aria-label={[who, verb(e), toWho, e.text].filter(Boolean).join(' · ')} onClick={() => choose(e.index)}>
          {e.by === 'user' ? <b data-tip={who}>{who}</b> : <span data-tip={who}>{face(from)}</span>}
          <CrewTalkMark type={e.type} />
          <span data-tip={toWho}>{face(to)}</span>
          <p dir="auto">{e.text}</p>
          <time>{talkClock(e.at)}</time>
        </button>
      </li>
    )
  }
  const mine = role ? crewTalk(batch, selected) : talk
  const roundText = (b: ShelfBatch): string => (b.round ? t('chat.workbar.round', { n: b.round }) : t('chat.workbar.noRound'))

  return (
    <BotWorkflowDialog
      mode="batch"
      viewKey={'crew:' + batch.id}
      busy={false}
      title={batch.goal || t('chat.workbar.dispatch')}
      context={[t('botWorkflow.graph'), roundText(batch), t('botWorkflow.live.accepted', { n: tally.accepted, total: tally.total })].join(' · ')}
      onClose={onClose}
      onEscape={() => {
        if (!role) return false
        pick(null)
        return true
      }}
      tools={
        <button type="button" className={ghost} data-wf-open-library onClick={onLibrary}>
          <FolderIcon size={14} />
          {t('botWorkflow.library')}
        </button>
      }
    >
      <section className="wf-pane wf-graph wf-live" data-crew-graph={batch.id}>
        {batches.length > 1 && (
          <label className="wf-round">
            {t('botWorkflow.round')}
            <select
              value={batch.id}
              onChange={(e) => {
                pickBatch(e.target.value)
                pick(null)
              }}
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {roundText(b)} · {b.goal || t('chat.workbar.dispatch')}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="wf-columns">
          <section className="wf-stage" aria-label={t('botWorkflow.graph')}>
            <div className="wf-viewport" tabIndex={0} aria-label={t('botWorkflow.graph')}>
              <div className="wf-plot" style={{ width: g.width, height: g.height }}>
                <svg aria-hidden="true" width={g.width} height={g.height}>
                  <defs>
                    <marker id="crew-graph-arrow" viewBox="0 0 8 8" markerWidth="5" markerHeight="5" refX="7" refY="4" orient="auto">
                      <path d="M0 0 L8 4 L0 8 z" />
                    </marker>
                  </defs>
                  {g.owners.map((o) => (
                    <path
                      key={'o' + o.to + ':' + (o.last?.n ?? 0)}
                      className="wf-owner-edge"
                      d={o.path}
                      data-hot={o.last && o.last === batch.roles[newest.index].talk?.at(-1) ? '' : undefined}
                      data-flow={o.last && o.last.at > openedAt ? (o.last.by === 'member' ? 'up' : 'down') : undefined}
                    />
                  ))}
                  {g.deps.map((d) => (
                    <path key={d.from + ':' + d.to} className="wf-dep" d={roundPath(d.points)} data-edge={d.from + ':' + d.to} data-dep={d.state} markerEnd="url(#crew-graph-arrow)" />
                  ))}
                </svg>
                <div className="wf-root">
                  <BotPortrait projectId={projectId} bot={bot} />
                  <b dir="auto">{botName}</b>
                </div>
                {g.nodes.map((n) => {
                  const status = crewStatus(n.role)
                  return (
                    <button
                      type="button"
                      key={idOf(batch, n.role)}
                      className="wf-node"
                      data-crew-node={n.role.role}
                      data-state={status}
                      aria-pressed={n.index === selected}
                      style={{ left: n.x, top: n.y, width: g.nodeWidth }}
                      onClick={() => (n.index === selected ? pick(null) : choose(n.index))}
                    >
                      <RoleFace {...roleFaceOf(card(n.role))} size={28} state={status === 'running' ? 'run' : 'idle'} />
                      <span>
                        <b dir="auto">{label(n.role)}</b>
                        <small dir="auto">{n.role.task || t('chat.workbar.noTask')}</small>
                        <CrewStatusMark status={status} progress={n.role.receipt?.progress} />
                      </span>
                    </button>
                  )
                })}
                {g.owners.map(
                  (o) =>
                    o.from < 0 &&
                    o.last && (
                      <span key={'l' + o.to} className="wf-say" data-crew-say={batch.roles[o.to].role} style={{ left: o.label.x, top: o.label.y }}>
                        <SwapText text={ownerSays(batch.roles[o.to], o.last)} />
                      </span>
                    )
                )}
                {g.deps.map(
                  (d) =>
                    d.first &&
                    d.state !== 'dropped' && (
                      <span key={'d' + d.to} className="wf-say" data-crew-dep={batch.roles[d.to].role} style={{ left: d.label.x, top: d.label.y }}>
                        <SwapText text={depSays(d)} />
                      </span>
                    )
                )}
              </div>
            </div>
            <div className="wf-legend">
              <span>
                <i />
                {t('botWorkflow.live.legend')}
              </span>
              {g.deps.length > 0 && (
                <span>
                  <i />
                  {t('botWorkflow.depEdge')}
                </span>
              )}
            </div>
          </section>
          <aside className="wf-detail" aria-label={t(role ? 'botWorkflow.roleDetails' : 'botWorkflow.live.talk')}>
            {role ? (
              <div className="wf-crew-member" data-crew-detail={role.role} key={member}>
                <button type="button" className={ghost + ' wf-detail-back'} data-crew-talk-all onClick={() => pick(null)}>
                  <ChevronLeftIcon size={14} />
                  {t('botWorkflow.live.all')}
                </button>
                <header>
                  <RoleFace {...roleFaceOf(card(role))} size={28} state={crewStatus(role) === 'running' ? 'run' : 'idle'} />
                  <b dir="auto">{label(role)}</b>
                  <CrewStatusMark status={crewStatus(role)} progress={role.receipt?.progress} />
                </header>
                <ShelfCrewMember
                  role={role}
                  name={nameOf(role)}
                  onLeave={onClose}
                  openFile={(index, file) => {
                    onClose()
                    openFile({ batchId: role.batchId ?? batch.id, role: role.role, index }, file)
                  }}
                />
              </div>
            ) : null}
            <div className="wf-heading">
              <b>{t(role ? 'botWorkflow.live.mine' : 'botWorkflow.live.talk')}</b>
              <small>{mine.length}</small>
            </div>
            {mine.length ? <ol className="wf-talk">{mine.map(row)}</ol> : <p className="wf-muted">{t('botWorkflow.live.quiet')}</p>}
          </aside>
        </div>
      </section>
    </BotWorkflowDialog>
  )
}
