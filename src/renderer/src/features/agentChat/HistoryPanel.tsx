import { useRef, useState } from 'react'
import type { HistorySummary } from '../../../../shared/historyCatalog'
import type { Turn } from './reduce'
import { MessageList } from './MessageList'
import { settleOnLoad } from './history'
import { CloseIcon } from '../../ui/Icons'
import { AgentAvatar, agentFaceText } from '../../ui/AgentAvatar'
import { PopExit } from '../../ui/PopExit'
import './historyPanel.css'
import { useT } from '../../i18n.ts'
import { isImeComposing } from '../../ui/imeEnter.ts'
import { useOnElement, useRequest, useSubscription } from '../../ui/effects.ts'

const NO_ITEMS: HistorySummary[] = []
const NO_TURNS: Turn[] = []
/** 打字停下这么久才查一次 */
const SEARCH_WAIT_MS = 150

function onPressOrKey(emit: (e: PointerEvent | KeyboardEvent) => void): () => void {
  document.addEventListener('pointerdown', emit, true)
  document.addEventListener('keydown', emit, true)
  return () => {
    document.removeEventListener('pointerdown', emit, true)
    document.removeEventListener('keydown', emit, true)
  }
}

/** 历史行的 agent 图标格（P2c-1 终审 A-M7）：悬停提示与读屏名和对话行头像格同源（agentFaceText；历史目录不带角色和模型），
 *  挂在 role="img" 的格子上（AgentAvatar 不出原生 title）；不知道是哪家（MessageIcon 退路）时两样都不挂 */
function HistoryFace({ cliId }: { cliId?: string }): JSX.Element {
  const face = agentFaceText(undefined, cliId)
  return (
    <span className="ac-history-face" {...(face.tip ? { 'data-tip': face.tip } : {})} {...(face.label ? { role: 'img', 'aria-label': face.label } : {})}>
      <AgentAvatar cliId={cliId} size={16} title="" />
    </span>
  )
}

/** Reading history never sends a prompt or starts a CLI. */
export function HistoryPanel({ cwd, moduleId, currentKey, leafId, onClose, onResume, canResume, assistant = false }: {
  cwd: string; moduleId: string; currentKey: string; leafId: string
  onClose: () => void; onResume: (h: HistorySummary) => Promise<void>; canResume: boolean
  /** 个人助理的历史（v2）：没有「本模块 / 本项目」之分（列的就是助理目录下的全部对话），不摆这组切换；预览用助理的气泡样式 */
  assistant?: boolean
}): JSX.Element {
  const t = useT()
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [scope, setScope] = useState<'module' | 'project' | 'pinned'>('project')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<HistorySummary | null>(null)
  // 点按钮引起的失败（置顶、继续对话）；读列表 / 读正文的失败在各自的请求里
  const [failed, setFailed] = useState('')
  const [working, setWorking] = useState(false)
  useOnElement(search, el => el.focus({ preventScroll: true }), { afterPaint: true })
  useSubscription(onPressOrKey, e => {
    if (e instanceof KeyboardEvent) {
      if (e.key === 'Escape' && !isImeComposing(e)) { e.stopPropagation(); onClose() }
    } else if (root.current && !root.current.contains(e.target as Node)) onClose()
  })
  const list = useRequest(JSON.stringify([cwd, query]), async signal => {
    await new Promise(done => setTimeout(done, SEARCH_WAIT_MS))
    return signal.aborted ? NO_ITEMS : window.api.agentChat.listHistory(cwd, query)
  })
  const body = useRequest(selected?.leafId ?? null, async () => settleOnLoad((await window.api.agentChat.loadHistory(selected!.leafId)).turns as Turn[]))
  const items = list.data ?? NO_ITEMS, turns = body.data ?? NO_TURNS, reading = body.loading
  const error = failed || (list.error && !list.loading ? t('chat.history.loadFail') : body.error && !body.loading ? t('chat.history.readFail') : '')
  const retry = (): void => {
    setFailed('')
    list.reload()
    if (body.error) body.reload()
  }
  const visible = items.filter(h => scope === 'project' || (scope === 'pinned' ? h.pinned : h.moduleId === moduleId || h.leafId === moduleId || h.leafId === currentKey))
  const pin = async (): Promise<void> => {
    if (!selected || working) return
    setWorking(true)
    try {
      if (!await window.api.agentChat.pinHistory(selected.leafId, cwd, !selected.pinned)) throw new Error()
      setSelected({ ...selected, pinned: !selected.pinned }); list.reload()
    } catch { setFailed(t('chat.history.pinFail')) } finally { setWorking(false) }
  }
  return <PopExit><div className={'ac-history-panel' + (selected ? ' has-detail' : '')} ref={root} data-pop="panel" role="region" aria-label={t('chat.history.title')} onPointerDown={e => e.stopPropagation()}>
    <header className="ac-history-head"><div><strong>{t('chat.history.title')}</strong><small>{t('chat.history.subtitle')}</small></div><button type="button" aria-label={t('chat.history.closeAria')} onClick={onClose}><CloseIcon size={16} /></button></header>
    <div className="ac-history-filters">
      {!assistant && <nav aria-label={t('chat.history.scopeAria')}>{([['module',t('chat.history.scopeModule')],['project',t('chat.history.scopeProject')],['pinned',t('chat.history.scopePinned')]] as const).map(([id,label]) => <button key={id} type="button" aria-pressed={scope === id} onClick={() => { setScope(id); setSelected(null) }}>{label}</button>)}</nav>}
      <input ref={search} aria-label={t('chat.history.searchAria')} placeholder={t('chat.history.searchPh')} value={query} onChange={e => { setQuery(e.target.value); setSelected(null) }} />
    </div>
    {error && <div className="ac-history-error" role="alert">{error}<button type="button" onClick={retry}>{t('chat.history.retry')}</button></div>}
    <div className="ac-history-body">
      <div className="ac-history-list">
        {list.loading && !list.data ? <p className="ac-history-empty">{t('chat.history.loading')}</p> : visible.length ? visible.map(h => <button type="button" key={h.leafId} className={selected?.leafId === h.leafId ? 'selected' : ''} onClick={() => setSelected(h)}>
          <span className="ac-history-title"><HistoryFace cliId={h.resumeCli ?? undefined} /><span>{h.preview || t('chat.history.noText')}</span>{h.pinned && <small>{t('chat.history.scopePinned')}</small>}</span>
          <small>{t(h.leafId === currentKey ? 'chat.history.metaCurrent' : 'chat.history.meta', { date: new Date(h.savedAt).toLocaleDateString(), n: h.turns })}</small>
        </button>) : <p className="ac-history-empty">{query ? t('chat.history.emptyMatch') : scope === 'module' ? t('chat.history.emptyModule') : scope === 'pinned' ? t('chat.history.emptyPinned') : t('chat.history.emptyAll')}</p>}
      </div>
      <section className="ac-history-detail" aria-label={t('chat.history.previewAria')}>
        {selected ? <>
          <div className="ac-history-detail-head"><button type="button" className="ac-history-back" onClick={() => setSelected(null)}>{t('chat.history.back')}</button><strong>{selected.preview || t('chat.history.noText')}</strong><span>{t('chat.history.readOnly')}</span></div>
          <div className="ac-history-transcript">{reading ? <p className="ac-history-empty">{t('chat.history.loadingBody')}</p> : <MessageList historyPreview view={{ model: null, plan: null, quotas: [], turns, pending: null, notices: [], usage: null, busy: false, background: [], retry: null, plugins: [], pluginRev: -1 }} onApprovalDecide={() => undefined} leafId={leafId} assistant={assistant} />}</div>
          <footer><small>{t('chat.history.limitNote')}</small><div><button type="button" disabled={working} onClick={() => void pin()}>{selected.pinned ? t('chat.history.unpin') : t('chat.history.pin')}</button><button type="button" disabled={working || reading || !canResume || !selected.resumeId || selected.leafId === currentKey} title={!canResume ? t('chat.history.resumeNeedEmpty') : !selected.resumeId ? t('chat.history.resumeNoId') : undefined} onClick={() => { setWorking(true); void onResume(selected).catch(() => setFailed(t('chat.history.resumeFail'))).finally(() => setWorking(false)) }}>{t('chat.history.resume')}</button></div>{!canResume && <small>{t('chat.history.resumeNeedNew')}</small>}</footer>
        </> : <div className="ac-history-empty">{t('chat.history.pickOne')}<br /><small>{t('chat.history.pickHint')}</small></div>}
      </section>
    </div>
  </div></PopExit>
}
