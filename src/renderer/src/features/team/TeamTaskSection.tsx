// 成员详情里「这份活走到哪了」那一块（协作面板 P2 T24 / T25）：
//   · 它摆了征询卡 → 直接答（MemberAsk）
//   · 退回满次上浮 → 交付摘要 + 之前的退回理由 + 「我验收通过 / 再退一次 / 停掉」
//   · 已交付 → 摘要、产物、是否宿主代发
//   · 失败 → 一句人话 + 一个有用的按钮（失败要说人话：分类 + 原因 + 按钮；只有你点了才重试）
//   · 派出去 2 分钟还没接单 → 提示 + 打开它的对话
//   · 最近消息在 TeamRecent（详情里排在「派给它的活」之后；默认露 3 条，其余点开，信息分级 L3 里再折叠）
// 裁决都经主进程 team:userDecision 记进账本，发信方是用户本人。

import { useEffect, useState, type ReactNode } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { TeamEnvelope, TeamMsgType } from '../../../../shared/teamProtocol'
import { useT } from '../../i18n.ts'
import { useStore } from '../../store'
import { OutputPath } from '../agentChat/TeamMessageCard'
import { HelpTip } from '../../ui/HelpTip'
import { CheckIcon, RefreshIcon, StopIcon, UndoIcon } from '../../ui/Icons'
import { MemberAsk } from './MemberAsk'
import { memberTone } from './teamTreeModel'

/** 消息类型 → 词条键（详情的最近消息、编排日志共用） */
export const VERB: Partial<Record<TeamMsgType, Parameters<ReturnType<typeof useT>>[0]>> = {
  assign: 'teamUi.msg.assign', ack: 'teamUi.msg.ack', progress: 'teamUi.msg.progress', ask: 'teamUi.msg.ask', deliver: 'teamUi.msg.deliver',
  fail: 'teamUi.msg.fail', revise: 'teamUi.msg.revise', reject: 'teamUi.msg.reject', cancel: 'teamUi.msg.cancel', accept: 'teamUi.msg.accept'
}

type ActionProps = {
  m: SessionBrief
  now: number
  onOpen: () => void
  onOpenLead?: () => void
  /** 就摆在派活的那段对话里（协作页签，ShelfCrewMember.tsx）：缺输入、超预算在这段对话里说一声就行，不让人去「打开上级对话」 */
  here?: boolean
  /** 只跟 `here` 用：裁决时先看的结论，摆在标题和按钮之间。那边的退回理由收在「来往」里，这里不再铺开 */
  facts?: ReactNode
}

export function TeamTaskSection(p: ActionProps): JSX.Element {
  return (
    <>
      <TeamTaskActions {...p} />
      <TeamDelivery m={p.m} />
    </>
  )
}

function TeamDelivery({ m: { cwd, teamTask: t } }: { m: SessionBrief }): JSX.Element | null {
  const tr = useT()
  if ((t?.state !== 'delivered' && t?.state !== 'accepted') || !t.delivered) return null
  return (
    <section className="tm-field" data-testid="tm-delivery">
      <label>{tr('teamUi.detail.delivery')}</label>
      <div className="tm-brief">{t.delivered.summary}</div>
      {t.delivered.paths.length ? <div className="tm-paths">{t.delivered.paths.map((p) => <OutputPath key={p} path={p} projectPath={cwd} />)}</div> : null}
      {t.delivered.proxy && <span className="tm-hint">{tr('teamUi.msg.proxy')}</span>}
    </section>
  )
}

/** 只有要你动手的那几样（在问你 / 退回满次 / 失败 / 迟迟没接单）；没有就什么都不画 */
export function TeamTaskActions({ m, now, onOpen, onOpenLead, here, facts }: ActionProps): JSX.Element | null {
  const tr = useT()
  const t = m.teamTask
  const { notStarted } = memberTone(m, now)
  const [busy, setBusy] = useState(false)

  const decide = (action: 'accept' | 'reject' | 'retry' | 'cancel'): void => {
    if (busy) return
    const go = (): void => { setBusy(true); void window.api.agentChat.teamDecision(m.id, action).finally(() => setBusy(false)) }
    if (action !== 'cancel') return go()
    useStore.getState().requestConfirm({
      message: tr('teamUi.panel.stopConfirm', { cli: m.role ?? m.cli }),
      confirmLabel: tr('teamUi.panel.stop'),
      onConfirm: go
    })
  }

  if (!t && !m.pendingCard) return null
  const failTitle = tr('teamUi.detail.failTitle', { cause: t?.failCause ? tr(`teamUi.msg.cause.${t.failCause}`) : tr('teamUi.state.failed') })
  const failHint = t?.failCause && tr(here && (t.failCause === 'input' || t.failCause === 'budget') ? `teamUi.detail.failHere.${t.failCause}` : `teamUi.detail.fail.${t.failCause}`)
  const failBtn = t?.failCause === 'external'
    ? <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-fail-retry" disabled={busy} onClick={() => decide('retry')}>{here && <RefreshIcon size={12} />}{tr('teamUi.detail.fail.retry')}</button>
    : (t?.failCause === 'input' || t?.failCause === 'budget') && onOpenLead
      ? <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-fail-lead" onClick={onOpenLead}>{tr('teamUi.detail.fail.openLead')}</button>
      : <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-fail-open" onClick={onOpen}>{tr('teamUi.detail.fail.openChat')}</button>

  return (
    <>
      {m.pendingCard && (
        <section className="tm-field" data-testid="tm-detail-ask">
          <label>{tr('teamUi.detail.ask')}</label>
          <MemberAsk sessionId={m.id} card={m.pendingCard} />
        </section>
      )}
      {t?.state === 'escalated' && (
        <section className="tm-field tm-esc" data-testid="tm-esc">
          <label>{tr('teamUi.detail.escTitle', { n: t.rejects })}</label>
          {here ? facts : t.delivered && <div className="tm-brief">{t.delivered.summary}</div>}
          {!here && t.rejectReasons?.length ? (
            <>
              <span className="tm-hint">{tr('teamUi.detail.escReasons')}</span>
              <ol className="tm-reasons">{t.rejectReasons.map((r, i) => <li key={i}>{r}</li>)}</ol>
            </>
          ) : null}
          <div className="tm-row">
            <button className="ui-btn ui-btn--sm ui-btn--primary" data-testid="tm-esc-accept" disabled={busy} onClick={() => decide('accept')}>{here && <CheckIcon size={12} />}{tr('teamUi.detail.escAccept')}</button>
            <button className="ui-btn ui-btn--sm" data-testid="tm-esc-reject" disabled={busy} onClick={() => decide('reject')}>{here && <UndoIcon size={12} />}{tr('teamUi.detail.escReject')}</button>
            {here ? (
              <button className="ui-btn ui-btn--icon ui-btn--sm" data-testid="tm-esc-stop" aria-label={tr('teamUi.panel.stop')} data-tip={tr('teamUi.panel.stop')} disabled={busy} onClick={() => decide('cancel')}><StopIcon size={14} /></button>
            ) : (
              <button className="ui-btn ui-btn--sm ui-btn--danger" data-testid="tm-esc-stop" disabled={busy} onClick={() => decide('cancel')}>{tr('teamUi.panel.stop')}</button>
            )}
          </div>
        </section>
      )}
      {t?.state === 'failed' && (
        <section className="tm-field tm-failbox" data-testid="tm-failbox">
          <label>
            {failTitle}
            {here && failHint && <HelpTip label={failTitle} text={failHint} />}
          </label>
          {!here && failHint && <span className="tm-hint">{failHint}</span>}
          <div className="tm-row">{failBtn}</div>
        </section>
      )}
      {notStarted && (
        <section className="tm-field" data-testid="tm-notstarted">
          <span className="tm-hint">{tr('teamUi.detail.notStarted')}</span>
          <div className="tm-row"><button className="ui-btn ui-btn--sm" onClick={onOpen}>{tr('teamUi.detail.fail.openChat')}</button></div>
        </section>
      )}
    </>
  )
}

/** 最近消息（账本里最近 10 条，只读）。默认露 RECENT_SHOWN 条，其余点「全部」展开 */
const RECENT_SHOWN = 3
export function TeamRecent({ m }: { m: SessionBrief }): JSX.Element | null {
  const tr = useT()
  const t = m.teamTask
  const [recent, setRecent] = useState<TeamEnvelope[]>([])
  const [all, setAll] = useState(false)
  // 账本有新消息时任务状态会变（推送带过来），跟着重取一次
  const stamp = `${t?.state ?? ''}|${t?.rejects ?? 0}|${t?.progress?.step ?? ''}`
  useEffect(() => {
    let live = true
    void window.api.agentChat.teamRecentMessages(m.id).then((r) => { if (live) setRecent(r) }).catch(() => undefined)
    return () => { live = false }
  }, [m.id, stamp])
  if (!recent.length) return null
  const list = recent.slice().reverse()
  const shown = all ? list : list.slice(0, RECENT_SHOWN)
  return (
    <>
      {list.length > 0 && (
        <section className="tm-field" data-testid="tm-recent">
          <label>{tr('teamUi.detail.recent')}</label>
          <ul className="tm-recent">
            {shown.map((e) => {
              const p = e.payload as Record<string, unknown>
              const text = [p.summary, p.question, p.reason, p.change, p.note].find((x) => typeof x === 'string') as string | undefined
              const prog = e.type === 'progress' ? ` ${String(p.step)}/${String(p.total)}` : ''
              return (
                <li key={e.id} data-type={e.type}>
                  <b>{VERB[e.type] ? tr(VERB[e.type]!) : e.type}{prog}</b>
                  {text ? <span>{text}</span> : null}
                </li>
              )
            })}
          </ul>
          {list.length > RECENT_SHOWN && (
            <button className="ui-btn ui-btn--sm ui-btn--ghost tm-recent-more" data-testid="tm-recent-more" aria-expanded={all} onClick={() => setAll(!all)}>
              {tr(all ? 'teamUi.detail.recentLess' : 'teamUi.detail.recentAll', { n: list.length })}
            </button>
          )}
        </section>
      )}
    </>
  )
}
