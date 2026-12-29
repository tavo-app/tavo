// 编排日志与泳道（协作面板 P3 T33）：任务树底部的抽屉，默认收起；只在任务树展开时挂载。
// 都从消息账本来（team:ledgerTail），数据整理在 timelineModel.ts。打开时取一次，成员任务状态变了再取。

import { useEffect, useMemo, useState } from 'react'
import type { SessionBrief } from '../../../../shared/agentChat'
import type { TeamEnvelope } from '../../../../shared/teamProtocol'
import { useT } from '../../i18n.ts'
import { laneSpan, lanes, logRows } from './timelineModel'
import { VERB } from './TeamTaskSection'

const hhmmss = (ts: number): string => new Date(ts).toTimeString().slice(0, 8)

export function TeamTimeline({ cwd, members, leadId, now }: {
  cwd: string
  /** 这棵树上的成员（两层都在） */
  members: readonly SessionBrief[]
  leadId?: string
  now: number
}): JSX.Element {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'log' | 'lanes'>('log')
  const [env, setEnv] = useState<TeamEnvelope[]>([])
  const stamp = members.map((m) => `${m.id}:${m.teamTask?.state ?? ''}:${m.teamTask?.rejects ?? 0}:${m.teamTask?.progress?.step ?? ''}`).join('|')
  useEffect(() => {
    if (!open || !cwd) return
    let live = true
    void window.api.agentChat.teamLedgerTail(cwd).then((r) => { if (live) setEnv(r) }).catch(() => undefined)
    return () => { live = false }
  }, [open, cwd, stamp])
  const rows = useMemo(() => logRows(env, members, leadId, tr('teamUi.tl.lead'), tr('teamUi.tl.you')), [env, members, leadId, tr])
  const ls = useMemo(() => lanes(env, members, now), [env, members, now])
  const span = laneSpan(ls, now)
  const pctOf = (t: number): number => ((t - span.from) / (span.to - span.from)) * 100

  return (
    <section className={`tm-tl${open ? ' is-open' : ''}`} data-testid="tm-timeline">
      <header className="tm-tl-h">
        <button className="ui-btn ui-btn--sm ui-btn--ghost" data-testid="tm-tl-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {tr('teamUi.tl.toggle')}
        </button>
        {open && (
          <div className="tm-seg" role="tablist">
            {(['log', 'lanes'] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={`ui-btn ui-btn--sm${tab === k ? ' is-selected' : ''}`} data-testid={`tm-tl-tab-${k}`} onClick={() => setTab(k)}>
                {tr(k === 'log' ? 'teamUi.tl.log' : 'teamUi.tl.lanes')}
              </button>
            ))}
          </div>
        )}
      </header>
      {open && tab === 'log' && (
        rows.length ? (
          <ol className="tm-tl-log" data-testid="tm-tl-log">
            {rows.map((r) => (
              <li key={r.id}>
                <time>{hhmmss(r.ts)}</time>
                <span className="tm-tl-who">{r.from} → {r.to}</span>
                <b>{VERB[r.type] ? tr(VERB[r.type]!) : r.type}</b>
                {r.text && <span className="tm-tl-text">{r.text}</span>}
              </li>
            ))}
          </ol>
        ) : <div className="tm-hint">{tr('teamUi.tl.empty')}</div>
      )}
      {open && tab === 'lanes' && (
        <div className="tm-tl-lanes" data-testid="tm-tl-lanes">
          {ls.map((l) => (
            <div key={l.id} className="tm-tl-lane">
              <span className="tm-tl-label">{l.label}</span>
              <div className="tm-tl-track">
                {l.segs.map((s, i) => (
                  <i key={i} data-state={s.state} title={tr(`teamUi.tl.state.${s.state}`)} style={{ left: `${pctOf(s.from)}%`, width: `${Math.max(0.6, pctOf(s.to) - pctOf(s.from))}%` }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
