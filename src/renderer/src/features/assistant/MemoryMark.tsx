import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../i18n.ts'
import { useMenuAnchor } from '../../ui/CanvasContextMenu'
import { ipcScope, useMemoryHost } from '../memory/memoryHost.ts'
import { memoryMarkSummary, type MemoryMark as Mark } from './memoryMarkOf.ts'
import './assistant.css'
import { PopExit } from '../../ui/PopExit'

type ItemState = 'idle' | 'busy' | 'undone' | 'gone' | 'failed'

/** 回复末尾的轻标记「● 记住了 N 条」（v2 D15A，交互稿）：一轮回答里所有记忆写入合成一个，点开看记了什么、每条能撤销。
 *  撤销：刚记住的 = 彻底忘记（assistant.forget(slug,'purge')，连本地 git 历史）；等你看一眼的 / 请求忘记 = 丢掉候选（assistant.discard(id)）。
 *  状态只记在这次挂载里：重开对话后再点撤销，已经处理过的会说「已经处理过了」。
 *  助理与 Bot 对话共用：撤销 / 「在记忆里看」按所在对话的记忆范围走（memoryHost.ts；Bot 面板用 Provider 换成那个 Bot 的）。 */
export function MemoryMark({ marks }: { marks: readonly Mark[] }): JSX.Element {
  const t = useT()
  const host = useMemoryHost()
  const popId = useId()
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [states, setStates] = useState<Record<number, ItemState>>({})
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null)
  const pos = useMenuAnchor(at?.x ?? 0, at?.y ?? 0, pop, [at?.x, at?.y, marks.length], at?.up === true)
  const undone = new Set(Object.entries(states).filter(([, s]) => s === 'undone' || s === 'gone').map(([i]) => Number(i)))
  const sum = memoryMarkSummary(marks, undone)
  const tone = sum.allUndone ? 'done' : sum.waiting > 0 ? 'wait' : 'saved'
  const label = sum.allUndone ? t('assistant.mark.undone')
    : sum.saved > 0 && sum.waiting > 0 ? t('assistant.mark.savedWaiting', { n: sum.saved, m: sum.waiting })
      : sum.saved > 0 ? t('assistant.mark.saved', { n: sum.saved })
        : t('assistant.mark.waiting', { m: sum.waiting })

  // 点外面 / Esc / 对话滚动都收起（弹层是挂在 body 上的固定定位，滚动后就对不上标记了）
  useEffect(() => {
    if (!at) return
    const close = (): void => setAt(null)
    const outside = (e: PointerEvent): void => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.current?.focus() } }
    const scroll = (e: Event): void => { if (!pop.current?.contains(e.target as Node)) close() }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', key, true)
    document.addEventListener('scroll', scroll, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); document.removeEventListener('scroll', scroll, true) }
  }, [at])

  const toggle = (): void => {
    if (at) { setAt(null); return }
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const up = r.top > window.innerHeight / 2
    setAt({ x: r.left, y: up ? r.top - 6 : r.bottom + 6, up })
  }
  const undo = (i: number): void => {
    const m = marks[i]
    setStates((s) => ({ ...s, [i]: 'busy' }))
    const api = window.api.assistant
    const sc = ipcScope(host.scope)
    void (m.kind === 'saved' ? api.forget(m.ref, 'purge', sc) : api.discard(m.ref, sc)).then(
      (r) => setStates((s) => ({ ...s, [i]: r.ok ? 'undone' : r.code === 'not-found' ? 'gone' : 'failed' })),
      () => setStates((s) => ({ ...s, [i]: 'failed' }))
    )
  }
  const why = (m: Mark): string => t(m.kind === 'forget' ? 'assistant.mark.why.forget' : m.reason === 'external' ? 'assistant.mark.why.external' : m.reason === 'sensitive' ? 'assistant.mark.why.sensitive' : 'assistant.mark.why.pending')
  /** 每条第二行左边：状态胶囊（已生效 = 绿点；要你确认 = 黄点，为什么在悬停里），撤销后换成一句说明 */
  const stateOf = (m: Mark, st: ItemState): JSX.Element => st === 'undone' ? <span className="asst-mark-note">{t('assistant.mark.undone')}</span>
    : st === 'gone' ? <span className="asst-mark-note">{t('assistant.mark.gone')}</span>
      : st === 'failed' ? <span className="asst-mark-err">{t('assistant.err.default')}</span>
        : m.kind === 'saved' ? <span className="chat-card-status" data-status="ok"><i aria-hidden="true" />{t('assistant.mark.st.saved')}</span>
          : <span className="chat-card-status" data-status="caution" data-tip={why(m)}><i aria-hidden="true" />{t('assistant.mem.st.review')}</span>

  return (
    <>
      <button ref={btn} type="button" className="asst-mark" data-tone={tone} aria-expanded={!!at} aria-controls={at ? popId : undefined} disabled={sum.allUndone} onClick={toggle}>
        <span className="asst-mark-dot" aria-hidden="true" />
        {label}
      </button>
      {at && createPortal(
        // data-rp-portal：挂在 body 上的弹层，点它不算「点助理面板外面」（ui/rightPanelRegion.ts）
        // 浮层档对话卡片（卡片视觉 v2）：第一行左「刚记住的」右条数；每条两行左右落位；底部「在记忆里看」靠右
        <PopExit><div ref={pop} id={popId} className="chat-card is-float asst-mark-pop" role="dialog" aria-label={t('assistant.mark.aria')} data-rp-portal=""
          style={{ left: pos?.x ?? at.x, top: pos?.y ?? at.y, visibility: pos ? 'visible' : 'hidden' }}>
          <div className="chat-card-top">
            <span className="chat-card-eyebrow"><span className="chat-card-eyebrow-text">{t(sum.saved > 0 || marks.some((m) => m.kind === 'saved') ? 'assistant.mark.popSaved' : 'assistant.mark.popWaiting')}</span></span>
            <span className="asst-mark-count">{marks.length}</span>
          </div>
          <ul className="asst-mark-list">
            {marks.map((m, i) => {
              const st = states[i] ?? 'idle'
              return (
                <li key={i} data-kind={m.kind} data-state={st}>
                  <div className="asst-line">
                    <span className="asst-mark-title">{m.title || t('assistant.mark.untitled')}</span>
                    {m.type && <span className="ui-chip">{t(`assistant.mem.t.${m.type}`)}</span>}
                  </div>
                  <div className="asst-line">
                    {stateOf(m, st)}
                    {st !== 'undone' && st !== 'gone' && (
                      <button type="button" className="chat-card-btn is-ghost is-sm asst-mark-undo" disabled={st === 'busy'} onClick={() => undo(i)}>{t('assistant.mark.undo')}</button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          <div className="asst-foot is-end">
            <button type="button" className="chat-card-btn is-ghost is-sm" onClick={() => { setAt(null); host.open() }}>{t('assistant.mark.view')}</button>
          </div>
        </div></PopExit>,
        document.body
      )}
    </>
  )
}
