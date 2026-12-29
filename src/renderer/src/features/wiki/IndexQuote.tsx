// 补全索引的报价一步（spec §4.4）：可选先免费重建骨架 → 报价「约 N 篇、预计 X token」→ 人点「开始补全」才跑。
// AI 补全**永远不自动开始**：这里没有任何 effect 会调 indexStart，只有按钮的 onClick。
import { useEffect, useRef, useState } from 'react'
import type { WikiIndexEstimate } from '../../../../shared/wikiBases.ts'
import { useT } from '../../i18n.ts'
import { quoteView, reasonKey, type Msg } from './wikiBasesModel.ts'
import './wikiBases.css'

type Phase = 'scanning' | 'estimating' | 'quoted' | 'error' | 'starting'

export function IndexQuote({ baseId, rebuildFirst, onStarted, onClose }: {
  baseId: string
  /** 先跑一遍免费的机械扫描（刚连接 / 从添加流程过来时） */
  rebuildFirst: boolean
  onStarted(): void
  onClose(): void
}): JSX.Element {
  const tr = useT()
  const [phase, setPhase] = useState<Phase>(rebuildFirst ? 'scanning' : 'estimating')
  const [est, setEst] = useState<WikiIndexEstimate | null>(null)
  const [err, setErr] = useState<Msg | null>(null)
  const [round, setRound] = useState(0)
  // 骨架扫描成功过一次就不再重跑（重试只重试失败的那一步）
  const scanned = useRef(!rebuildFirst)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (!scanned.current) {
          setPhase('scanning')
          const r = await window.api.wiki.rebuildIndex(baseId)
          if (!alive) return
          if (!r.ok) { setErr({ key: reasonKey(r.reason) }); setPhase('error'); return }
          scanned.current = true
        }
        setPhase('estimating')
        const e = await window.api.wiki.indexEstimate(baseId)
        if (!alive) return
        setEst(e)
        setPhase('quoted')
      } catch {
        if (alive) { setErr({ key: 'wikiBases.reason.other' }); setPhase('error') }
      }
    })()
    return () => { alive = false }
  }, [baseId, rebuildFirst, round])

  const start = async (): Promise<void> => {
    setPhase('starting')
    const r = await window.api.wiki.indexStart(baseId).catch(() => ({ ok: false as const, reason: 'other' }))
    if (r.ok) { onStarted(); return }
    setErr({ key: reasonKey(r.reason) })
    setPhase('error')
  }

  const q = est ? quoteView(est) : null
  return (
    <div className="wkb-quote" data-phase={phase}>
      {phase === 'scanning' && <div className="wkb-quote-line">{tr('wikiBases.quote.scanning')}</div>}
      {phase === 'estimating' && <div className="wkb-quote-line">{tr('wikiBases.quote.estimating')}</div>}
      {phase === 'error' && err && (
        <>
          <div className="wkb-quote-line is-bad">{tr(err.key, err.params)}</div>
          <div className="wkb-btns">
            <button type="button" className="wkb-btn is-primary ui-btn ui-btn--sm ui-btn--primary" onClick={() => { setErr(null); setRound((n) => n + 1) }}>{tr('wikiBases.act.retry')}</button>
            <button type="button" className="wkb-btn ui-btn ui-btn--sm" onClick={onClose}>{tr('wikiBases.quote.later')}</button>
          </div>
        </>
      )}
      {(phase === 'quoted' || phase === 'starting') && q && (
        <>
          <div className={`wkb-quote-line${!q.canStart && !q.nothing ? ' is-warn' : ''}`} data-can-start={q.canStart}>{tr(q.msg.key, q.msg.params)}</div>
          <div className="wkb-btns">
            {q.nothing ? (
              <button type="button" className="wkb-btn is-primary ui-btn ui-btn--sm ui-btn--primary" onClick={onClose}>{tr('wikiBases.quote.ok')}</button>
            ) : (
              <>
                <button type="button" className="wkb-btn is-primary wkb-quote-start ui-btn ui-btn--sm ui-btn--primary" disabled={!q.canStart || phase === 'starting'} onClick={() => void start()}>{tr('wikiBases.quote.start')}</button>
                <button type="button" className="wkb-btn wkb-quote-later ui-btn ui-btn--sm" onClick={onClose}>{tr('wikiBases.quote.later')}</button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
