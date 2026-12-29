import { useRef, useState } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat.ts'
import type { AgentRole } from '../../../../shared/types'
import { useT } from '../../i18n.ts'
import { roleText } from '../../roleText'
import { useStore } from '../../store'
import { StopIcon } from '../../ui/Icons'
import { RoleFace, RoleFaceFrame } from '../../ui/mascot/RoleFace'
import { roleFaceOf } from '../../ui/mascot/roleFaceOf.ts'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { focusTerminal } from '../status/useStatus.ts'
import { openMemberChat } from '../team/openMemberChat'
import { stopMembers } from '../team/teamStop'

type CardOf = (roleId: string | undefined | null) => AgentRole | undefined

export function CrewRows({ waiting, briefs, cardOf, still, onClose }: {
  waiting: readonly string[]; briefs: readonly SessionBrief[] | null; cardOf: CardOf; still: boolean; onClose: () => void
}): JSX.Element {
  /** 露过面的都留着：处理完的要有个收起的过程，收完 MotionDisclosure 自己不再画内容 */
  const [seen, setSeen] = useState<readonly string[]>(waiting)
  const fresh = waiting.filter((id) => !seen.includes(id))
  if (fresh.length) setSeen([...seen, ...fresh])
  return (
    <div className="sp-crew">
      {seen.map((id) => <CrewRow key={id} id={id} open={waiting.includes(id)} brief={briefs?.find((b) => b.id === id)} cardOf={cardOf} still={still} onClose={onClose} />)}
    </div>
  )
}

function CrewRow({ id, open, brief, cardOf, still, onClose }: {
  id: string; open: boolean; brief: SessionBrief | undefined; cardOf: CardOf; still: boolean; onClose: () => void
}): JSX.Element {
  const tr = useT()
  const asking = useStore((s) => s.ptyAsking[id]?.title)
  const [sure, setSure] = useState(false)
  const [stopping, setStopping] = useState(false)
  const stopRef = useRef<HTMLButtonElement>(null)
  // 收起的那一下事情已经处理完、标题没了：留着最后那句，别在收的过程里换字
  const [last, setLast] = useState<{ what: string; brief: SessionBrief | undefined }>({ what: '', brief })
  const what = asking || brief?.pendingCard?.title || (brief?.teamTask?.state === 'escalated' ? tr('teamUi.state.escalated') : '')
  if (open && ((what && what !== last.what) || (brief && brief !== last.brief))) setLast({ what: what || last.what, brief: brief ?? last.brief })
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) { setWasOpen(open); setSure(false); setStopping(false) }
  const m = brief ?? last.brief
  const card = cardOf(m?.roleId)
  const name = (card && roleText(card, 'name')) || m?.role || tr('status.machine.aiChat')
  const go = (): void => {
    const st = useStore.getState()
    // 看板 / 时间线上看不到对话，先回画布
    if (st.viewMode !== 'canvas' && st.viewMode !== 'split') st.setViewMode('canvas')
    if (m) openMemberChat(m)
    else focusTerminal(id)
    onClose()
  }
  const back = (): void => { stopRef.current?.focus({ preventScroll: true }); setSure(false) }
  const stop = (): void => {
    if (!m) return
    back()
    setStopping(true)
    // 停掉了这一行会跟着快照收走；没停成就把按钮还给用户
    void stopMembers([m]).catch(() => undefined).finally(() => window.setTimeout(() => setStopping(false), 3000))
  }
  const sureId = `sp-crew-sure-${id}`
  return (
    <MotionDisclosure open={open} id={`sp-crew-${id}`} className="sp-crew-m">
      <div data-crew-wait={id} {...(sure ? { 'data-esc-claim': '' } : {})}
        onKeyDown={(e) => { if (sure && e.key === 'Escape') { e.stopPropagation(); back() } }}
        onTransitionEnd={(e) => { if (sure) e.currentTarget.scrollIntoView({ block: 'nearest' }) }}>
        <div className="sp-crew-row">
          <button className="sp-crew-go" onClick={go}>
            {still ? <RoleFaceFrame {...roleFaceOf(card)} size={22} /> : <RoleFace {...roleFaceOf(card)} size={22} state="idle" />}
            <span className="sp-srow-tx">
              <b>{name}</b>
              <span className="sp-srow-l2">{what || last.what || tr('spaces.status.crew.asks')}</span>
            </span>
          </button>
          <button ref={stopRef} className="ui-btn ui-btn--icon ui-btn--sm" data-tip={sure ? undefined : tr('teamUi.panel.stop')} aria-label={tr('spaces.status.crew.stop', { name })}
            aria-expanded={sure} aria-controls={sureId} disabled={!m || stopping} onClick={() => setSure((v) => !v)}><StopIcon size={14} /></button>
        </div>
        <MotionDisclosure open={sure} id={sureId}>
          <div className="sp-crew-sure">
            <p><b>{tr('spaces.status.crew.stop', { name })}</b>{tr('spaces.status.crew.stopWhy')}</p>
            <span>
              <button className="ui-btn ui-btn--sm ui-btn--ghost" onClick={back}>{tr('spaces.status.crew.cancel')}</button>
              <button className="ui-btn ui-btn--sm ui-btn--danger" data-crew-stop={id} onClick={stop}>{tr('teamUi.panel.stop')}</button>
            </span>
          </div>
        </MotionDisclosure>
      </div>
    </MotionDisclosure>
  )
}
