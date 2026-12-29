
import { useId, useState } from 'react'
import { outputLabel } from '../../../../shared/teamPlacement'
import { teamItemBody, teamItemHead, teamTone } from '../../../../shared/teamMessageWords'
import type { TeamMessageItem, TeamMessageView } from '../../../../shared/teamProtocol'
import type { ShelfBatch } from '../../../../shared/shelfCrew'
import { useT } from '../../i18n'
import { ChevronRightIcon, FileIcon, GitBranchIcon } from '../../ui/Icons'
import { RoleFace } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { crewFileNames } from './crewFileNames.ts'
import { roleTitle, useCrewCards, type CardOf } from './CrewRun'
import { CrewTalkMark } from './CrewTalkMark'

/** 成员交上来的一个产物：写短的，整条路径在悬停里（任务详情也用它） */
export function OutputPath({ path, projectPath }: { path: string; projectPath?: string }): JSX.Element {
  const label = outputLabel(path, projectPath)
  return <code {...(label === path ? {} : { 'data-tip': path, tabIndex: 0 })}>{label}</code>
}

function ItemLine({ it, up, batches, cardOf, open, onToggle }: { it: TeamMessageItem; up: boolean; batches: readonly ShelfBatch[]; cardOf: CardOf; open: boolean; onToggle: () => void }): JSX.Element {
  const t = useT(), id = useId()
  const key = teamItemHead(it, up), head = key && t(key), body = teamItemBody(it, up)
  // 岗位名和脸照协作页的：账上找得到这个人就用他套的角色卡，找不到（旧记录）写派活时起的名字
  const who = up && it.role ? batches.flatMap((b) => b.roles).findLast((r) => r.role === it.role) : undefined
  const paths = it.paths ?? [], names = crewFileNames(paths), line = <>
    {up && it.role && <><RoleFace {...roleFaceOf(cardOf(who?.roleId))} size={18} /><b className="ac-team-role" data-team-role={it.role}>{who ? roleTitle(who, cardOf) : it.role}</b></>}
    <CrewTalkMark type={it.type} label={head || undefined} />
    {it.type !== 'deliver' && <span className="ac-team-verb">{head}</span>}
    {it.type === 'fail' && it.cause && <span className="ac-team-cause">{t(`teamUi.msg.cause.${it.cause}`)}</span>}
    <span className="ac-team-body" dir="auto" data-open={open ? '' : undefined}>{body}</span>
  </>
  return (
    <li className="ac-team-item" data-type={it.type}>
      <button type="button" className="ac-team-line" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>{line}<ChevronRightIcon size={12} className="ac-tsum-chev" /></button>
      <MotionDisclosure open={open} id={id} className="ac-team-more">
        {() => <>
          {body && <p className="chat-card-text" dir="auto">{body}</p>}
          {it.options?.length ? <p className="chat-card-foot">{it.options.join(' / ')}</p> : null}
          {it.proxy && <p className="chat-card-foot">{t('teamUi.msg.proxy')}</p>}
          {(paths.length > 0 || (it.type === 'deliver' && it.branch)) && (
            <div className="ac-team-paths">
              {paths.map((p, i) => <span key={p} className="ui-chip ui-chip--status" data-team-path={p} data-tip={p} tabIndex={0}><FileIcon size={12} />{names[i]}</span>)}
              {it.type === 'deliver' && it.branch && (
                <span className="ui-chip ui-chip--status" data-team-branch={it.branch} data-tip={[it.branch, it.worktree && t('teamUi.msg.branchTip', { dir: it.worktree })].filter(Boolean).join('\n')} tabIndex={0}>
                  <GitBranchIcon size={12} />{t('teamUi.msg.branch')}
                </span>
              )}
            </div>
          )}
        </>}
      </MotionDisclosure>
    </li>
  )
}

export function TeamMessageCard({ view, batches = [], held = false, onHold }: {
  view: TeamMessageView
  /** 这段对话派过的人：认出是哪个岗位 */
  batches?: readonly ShelfBatch[]
  /** 「先别投递」此刻开着没有，主进程说了算（SessionBrief.inboxHeld）：切到分屏再回来、卡片重新挂上，也照着它画 */
  held?: boolean
  /** 有值 = 摆「先别投递 / 恢复投递」（只给最新那张上行的） */
  onHold?: (held: boolean) => void
}): JSX.Element {
  const t = useT(), id = useId(), cardOf = useCrewCards(batches)
  // 主进程那头的推送要等 200 毫秒，点下去先按点的画；held 变了再跟过去
  const [holding, setHolding] = useState(held)
  const [seen, setSeen] = useState(held)
  if (seen !== held) { setSeen(held); setHolding(held) }
  const [open, setOpen] = useState<readonly number[]>(() => view.items.flatMap((it, i) => (it.type === 'ask' ? [i] : [])))
  // 扣着的时候一直露着：不然没人知道后面的交付为什么不来。平时收着，点开哪条都看得到
  const act = !!onHold && (holding || open.length > 0)
  return (
    <section className="ac-team-msg" data-tone={teamTone(view.items)} data-dir={view.dir} aria-label={t('teamUi.msg.eyebrow')}>
      <ul className="ac-team-items">
        {view.items.map((it, i) => <ItemLine key={`${it.task}:${it.type}:${i}`} it={it} up={view.dir === 'up'} batches={batches} cardOf={cardOf}
          open={open.includes(i)} onToggle={() => setOpen(open.includes(i) ? open.filter((x) => x !== i) : [...open, i])} />)}
      </ul>
      {onHold && (
        <MotionDisclosure open={act} id={id} className="ac-team-hold">
          {() => <>
            {/* 只写在能点的那张上：扣的是整段对话，每张旧的都写一遍就成了满屏「已暂停」 */}
            <span className="chat-card-foot">{holding && t('teamUi.msg.held')}</span>
            <button type="button" className="ui-btn ui-btn--sm" data-testid="ac-team-hold" aria-pressed={holding} onClick={() => { setHolding(!holding); onHold(!holding) }}>
              {holding ? t('teamUi.msg.resume') : t('teamUi.msg.hold')}
            </button>
          </>}
        </MotionDisclosure>
      )}
    </section>
  )
}
