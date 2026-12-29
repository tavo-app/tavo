import { useId, useState, type ReactNode } from 'react'
import { crewStatus, type ShelfRole } from '../../../../shared/shelfCrew'
import { agentDisplayName } from '../../../../shared/agentDisplayName.ts'
import { rowModelText } from '../../../../shared/modelBadge.ts'
import type { TeamMsgType } from '../../../../shared/teamProtocol'
import { useT } from '../../i18n'
import { FileIcon, GitBranchIcon, InfoIcon, ListIcon, MessageIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure.tsx'
import { openMemberChat } from '../team/openMemberChat'
import { TeamTaskActions } from '../team/TeamTaskSection'
import { memberTone } from '../team/teamTreeModel'
import { useNowTick } from '../team/useTeamBriefs'
import { CardSummary } from './CardView'
import { crewFileNames } from './crewFileNames.ts'
import { CrewTalkMark, talkClock } from './CrewTalkMark'

type Fact = 'task' | 'talk' | 'branch' | 'about'

export function ShelfCrewMember({
  role,
  name,
  openFile,
  onLeave
}: {
  role: ShelfRole
  /** 行上显示的名字（角色卡的）。派活时另起了名字的，收在「用哪家 AI」里 */
  name: string
  openFile: (index: number, name: string) => void
  /** 要去成员的对话了：装着这块的弹窗（协作关系图）先关掉。那边自己列着来往，这里就不再给一份 */
  onLeave?: () => void
}): JSX.Element {
  const tr = useT(),
    now = useNowTick(),
    id = useId(),
    [fact, setFact] = useState<Fact | null>(null),
    // 收起时那块内容要留到动画放完
    [last, setLast] = useState<Fact>('task'),
    { live, receipt: t } = role
  const open = (): void => {
    if (!live) return
    onLeave?.()
    openMemberChat(live)
  }
  const engine = live ?? role,
    made = [engine.cli && agentDisplayName(engine.cli), engine.model && rowModelText(engine.model)].filter(Boolean).join(' · ')
  // 要审批、或在回复里问了一句：没有能搬到这里的卡，只能去它的对话里处理
  const inItsChat = !!live?.attention && !live.pendingCard && t?.state !== 'escalated'
  const escalated = t?.state === 'escalated' && !!live
  const offered =
    inItsChat ||
    (t?.state === 'failed' && t.failCause !== 'external') ||
    (!!live && !!memberTone(live, now).notStarted)
  const status = crewStatus(role),
    delivered = t?.delivered,
    names = delivered ? crewFileNames(delivered.paths) : []
  const say = delivered?.summary && <CardSummary text={delivered.summary} tr={tr} className="cs-role-say" />
  // 账本里的来往；没有的（老记录）至少把退回理由列出来
  const talk: { type: TeamMsgType; at?: number; text?: string }[] = role.talk?.length
    ? role.talk.slice().reverse()
    : (t?.rejectReasons ?? []).map((text) => ({ type: 'reject', text }))
  const about: [string, string][] = [
    ...(made ? [[tr('chat.workbar.about.ai'), made] as [string, string]] : []),
    ...(name !== role.role ? [[tr('chat.workbar.about.alias'), role.role] as [string, string]] : []),
    ...(role.under ? [[tr('chat.workbar.about.lead'), role.under] as [string, string]] : [])
  ]
  const facts: { key: Fact; icon: typeof ListIcon; badge?: number; body: ReactNode }[] = [
    ...(role.task ? [{ key: 'task' as const, icon: ListIcon, body: <p dir="auto">{role.task}</p> }] : []),
    ...(talk.length && !onLeave
      ? [
          {
            key: 'talk' as const,
            icon: MessageIcon,
            badge: escalated ? t?.rejects : undefined,
            body: (
              <ol className="cs-role-talk">
                {talk.map((e, i) => (
                  <li key={i}>
                    <CrewTalkMark type={e.type} size={12} />
                    <span dir="auto">{e.text}</span>
                    {e.at !== undefined && <time>{talkClock(e.at)}</time>}
                  </li>
                ))}
              </ol>
            )
          }
        ]
      : []),
    ...(role.branch ? [{ key: 'branch' as const, icon: GitBranchIcon, body: <code data-crew-branch={role.branch}>{role.branch}</code> }] : []),
    ...(about.length
      ? [
          {
            key: 'about' as const,
            icon: InfoIcon,
            body: (
              <dl data-crew-engine="">
                {about.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd dir="auto">{v}</dd>
                  </div>
                ))}
              </dl>
            )
          }
        ]
      : [])
  ]
  // 为什么没在动：没开工的、排着队的、会话不在了的失败，各一句
  const note =
    status === 'unstarted'
      ? tr('chat.workbar.unstartedNote')
      : !live && !t && role.after?.length
        ? tr('teamUi.batch.after', { who: role.after.join(' / ') })
        : !live && t?.state === 'failed' && t.failCause
          ? tr(`teamUi.msg.cause.${t.failCause}`)
          : null
  return (
    <div className="cs-role-summary">
      {live && <TeamTaskActions m={live} now={now} here facts={say} onOpen={open} />}
      {inItsChat && (
        <section className="tm-field">
          <span className="tm-hint">{tr('chat.workbar.inItsChat')}</span>
          <div className="tm-row">
            <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" data-crew-open-chat="" onClick={open}>
              {tr('teamUi.detail.fail.openChat')}
            </button>
          </div>
        </section>
      )}
      {note && <small data-crew-unstarted={status === 'unstarted' ? '' : undefined}>{note}</small>}
      {!escalated && say}
      {!!delivered?.paths.length && (
        <div className="cs-role-files">
          {delivered.paths.map((file, i) => (
            <button
              type="button"
              className="ui-chip ui-chip--status cs-crew-file"
              key={i}
              data-tip={file}
              onClick={() => openFile(i, file.split(/[\\/]/).pop() || file)}
            >
              <FileIcon size={12} />
              <span>{names[i]}</span>
            </button>
          ))}
        </div>
      )}
      <div className="cs-role-strip">
        {facts.map(({ key, icon: Icon, badge }) => {
          const label = tr(`chat.workbar.fact.${key}`)
          return (
            <button
              type="button"
              key={key}
              className={'ui-btn ui-btn--icon ui-btn--sm' + (fact === key ? ' is-selected-soft' : '')}
              data-crew-fact={key}
              aria-label={badge ? `${label} · ${badge}` : label}
              data-tip={label}
              aria-expanded={fact === key}
              aria-controls={fact === key ? id : undefined}
              onClick={() => {
                setLast(key)
                setFact(fact === key ? null : key)
              }}
            >
              <Icon size={14} />
              {!!badge && <i>{badge}</i>}
            </button>
          )
        })}
        {live && !offered && (
          <button type="button" className="ui-btn ui-btn--sm cs-role-open" data-crew-open-chat="" onClick={open}>
            {tr('teamUi.tree.openChat')}
          </button>
        )}
      </div>
      <MotionDisclosure open={fact !== null} id={id}>
        {() => (
          <div className="cs-role-fact" data-crew-fact-open={fact ?? last}>
            {facts.find((f) => f.key === (fact ?? last))?.body}
            {(fact ?? last) === 'talk' && delivered?.proxy && <small>{tr('teamUi.msg.proxy')}</small>}
          </div>
        )}
      </MotionDisclosure>
    </div>
  )
}
