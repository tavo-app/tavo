// 拖文件进岛：选对话的那一屏（2026-12-21）。左列状态队列 + 项目，右边一屏对话；两边高度固定，多的翻页。
// 拖着的时候网页收不到悬停事件（原生宿主只报坐标），哪一格亮由 DropIsland 按坐标算好传进来（hot）。
import { useEffect, useRef } from 'react'
import { useT } from './i18n.ts'
import type { T } from '../../shared/i18n/index.ts'
import { newTargetId, type DropChat, type DropTargets, type DropView } from '../../shared/islandDrop.ts'
import { CliBrandIcon } from '../src/ui/CliBrandIcon'
import { Dango } from '../src/ui/mascot/Dango'
import { StatusDangoView } from '../src/features/status/StatusDangoView'
import { RollingNumber } from '../src/ui/motion/RollingNumber'
import { agoOf, projectStats, QUEUE, queueOf, type DropScreen } from './dropList.ts'
import { DropFile } from './DropFile.tsx'

const chev = (d: string): JSX.Element => <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

export const refusedText = (v: DropView, tr: T): string => tr(`island.drop.no.${v.refused ?? 'gone'}`)
export const filesText = (v: DropView, tr: T): string =>
  v.pending ? tr('island.drop.pending') : v.count > 1 ? tr('island.drop.files', { n: v.count }) : v.files[0]?.name || tr('island.drop.oneFile')

function Tile({ c, big, sub, where, go, hot, onPick }: { c: DropChat; big: boolean; sub: string; where: string; go: string; hot: boolean; onPick: (id: string, el: HTMLElement) => void }): JSX.Element {
  const tr = useT()
  const ago = c.st === 'old' ? agoOf(c.at, Date.now()) : null
  const now = c.st === 'old' ? (ago ? tr(`island.drop.ago.${ago.unit}`, { n: ago.n }) : tr('island.drop.st.old')) : tr(`island.drop.st.${c.st}`)
  const live = c.st === 'approval' || c.st === 'running' || c.st === 'done' ? c.st : null
  return (
    <button className={`isl-row isd-tile${big ? ' big' : ''}${live === 'approval' ? ' waiting' : live === 'done' ? ' fin' : ''}${hot ? ' hot' : ''}`} data-chat={c.id} data-st={c.st} title={c.name} onClick={(e) => onPick(c.id, e.currentTarget)}>
      <i className="isl-fx" aria-hidden="true" />
      {live ? <StatusDangoView state={live} size={28} label={tr(`status.icon.${live}`)} />
        : <span className="isd-still"><Dango state="done" size={24} pauseWhenBlurred={false} /></span>}
      <span className="isl-hd">
        <span className="isd-name">{c.name}</span>
        {sub && <span className="isl-goal">{sub}</span>}
        <span className="isd-st"><span className="isd-now">{where ? `${where} · ${now}` : now}</span><span className="isd-go" aria-hidden="true">{go}</span></span>
      </span>
      {c.cli && <span className="isl-brand"><CliBrandIcon cliId={c.cli} size={14} /></span>}
    </button>
  )
}

export function DropPicker({ view, targets, screen, query, hot, dragging, onPick, onProj, onPage, onQuery }: {
  view: DropView
  /** null = 清单还没到 */
  targets: DropTargets | null
  screen: DropScreen
  query: string
  /** 光标正压着的那一格（拖着的时候才有）：chat:… / proj:… / pg:… */
  hot: string | null
  dragging: boolean
  onPick: (id: string, el: HTMLElement) => void
  onProj: (id: string) => void
  onPage: (d: number) => void
  onQuery: (q: string) => void
}): JSX.Element {
  const tr = useT()
  const held = view.stage === 'held'
  const denied = !!view.refused
  const { proj, big, chats, page, pages, total } = screen
  const finding = !!query.trim()
  const project = targets?.projects.find((p) => p.id === proj)
  const nameOf = (id: string): string => targets?.projects.find((p) => p.id === id)?.name ?? ''
  const hotChat = hot?.startsWith('chat:') ? hot.slice(5) : null
  const go = tr(dragging ? 'island.drop.release' : 'island.drop.pick')
  const line = denied ? refusedText(view, tr) : held ? tr('island.drop.hint.held') : tr(hotChat ? 'island.drop.hint.hot' : 'island.drop.hint.drag')

  // 翻页 / 换项目：右边那一屏从翻的方向滑进来一小段
  const grid = useRef<HTMLDivElement>(null)
  const was = useRef({ proj, page })
  useEffect(() => {
    const from = was.current
    was.current = { proj, page }
    if (from.proj === proj && from.page === page) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const order = [QUEUE, ...(targets?.projects.map((p) => p.id) ?? [])]
    const d = from.proj === proj ? Math.sign(page - from.page) : Math.sign(order.indexOf(proj) - order.indexOf(from.proj)) / 2
    grid.current?.animate([{ transform: `translateX(${d * 18}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  }, [proj, page, targets])

  // 滚轮翻页：一次滚动只翻一页
  const wheelAt = useRef(0)
  const onWheel = (e: React.WheelEvent): void => {
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (Math.abs(d) < 8 || Date.now() - wheelAt.current < 420) return
    wheelAt.current = Date.now()
    onPage(d > 0 ? 1 : -1)
  }
  const find = useRef<HTMLInputElement>(null)
  useEffect(() => { if (held && !denied) find.current?.focus({ preventScroll: true }) }, [held, denied])

  const queueN = targets ? queueOf(targets).length : 0
  return (
    <div className={`isd-pick${denied ? ' denied' : ''}`}>
      <div className={`isd-held${held ? '' : ' drag'}`}>
        <DropFile view={view} />
        <span className="isd-txt"><b>{filesText(view, tr)}</b><small role="status">{line}</small></span>
        {held && <button className="isd-x" onClick={() => window.island.drop?.({ op: 'cancel' })}>{tr('island.drop.cancel')}</button>}
      </div>
      {held && !denied && (
        <div className="isd-find">
          <input ref={find} value={query} onChange={(e) => onQuery(e.target.value)} placeholder={tr('island.drop.find')} aria-label={tr('island.drop.find')} autoComplete="off" spellCheck={false} />
        </div>
      )}
      <div className="isd-cols">
        <div className="isd-pcol">
          <button className={`isd-proj q${hot === `proj:${QUEUE}` ? ' hot' : ''}`} data-proj={QUEUE} aria-pressed={!finding && proj === QUEUE} onClick={() => onProj(QUEUE)}>
            <b>{tr('island.drop.queue')}</b><span className="isd-qn"><RollingNumber text={String(queueN)} /></span>
          </button>
          <hr />
          {targets?.projects.map((p) => {
            const s = projectStats(targets, p.id)
            const meta = [p.space, tr('island.drop.projChats', { n: s.chats }), s.busy ? tr('island.drop.projBusy', { n: s.busy }) : ''].filter(Boolean).join(' · ')
            return (
              <button key={p.id} className={`isd-proj${hot === `proj:${p.id}` ? ' hot' : ''}`} data-proj={p.id} aria-pressed={!finding && proj === p.id} title={p.name} onClick={() => onProj(p.id)}>
                <b>{p.name}</b><small>{meta}</small>
              </button>
            )
          })}
        </div>
        <div className="isd-plist" onWheel={onWheel}>
          <div ref={grid} className={`isd-grid${big ? ' bigs' : ''}`}>
            {chats.map((c) => (
              <Tile key={c.id} c={c} big={big} go={go} hot={hotChat === c.id} onPick={onPick}
                where={finding ? nameOf(c.project) : ''} sub={big ? [nameOf(c.project), c.goal].filter(Boolean).join(' · ') : ''} />
            ))}
            {targets && !chats.length && (
              <div className="isd-none">{tr(finding ? 'island.drop.none' : targets.projects.length ? 'island.drop.noChats' : 'island.drop.noTargets')}</div>
            )}
          </div>
          <div className="isd-foot">
            {finding ? <span className="isd-hits">{tr('island.drop.hits', { n: total })}</span>
              : project ? (project.canNew ? (
                <button className={`isl-row isd-tile isd-new${hotChat === newTargetId(project.id) ? ' hot' : ''}`} data-chat={newTargetId(project.id)} onClick={(e) => onPick(newTargetId(project.id), e.currentTarget)}>
                  <i className="isl-fx" aria-hidden="true" />
                  <span className="isd-still">{chev('M8 3.5v9M3.5 8h9')}</span>
                  <span className="isd-name">{tr('island.drop.new')}</span>
                  <span className="isd-st"><span className="isd-now" /><span className="isd-go" aria-hidden="true">{go}</span></span>
                </button>
              ) : <span />)
                : <span className="isd-hits">{targets?.projects.length ? tr('island.drop.queueFoot') : ''}</span>}
            {pages > 1 && (
              <span className="isd-pager">
                <button className={`isd-pg${hot === 'pg:-1' ? ' hot' : ''}`} data-pg="-1" aria-label={tr('island.drop.prev')} disabled={page === 0} onClick={() => onPage(-1)}>{chev('M10 3.5L5.5 8l4.5 4.5')}</button>
                <span className="isd-pn">{page + 1} / {pages}</span>
                <button className={`isd-pg${hot === 'pg:1' ? ' hot' : ''}`} data-pg="1" aria-label={tr('island.drop.next')} disabled={page >= pages - 1} onClick={() => onPage(1)}>{chev('M6 3.5L10.5 8 6 12.5')}</button>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
