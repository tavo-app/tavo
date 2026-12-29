// 发布 / 编辑一张团队卡片的弹层（portal 到 body，材质同 .sp-pop）。外观依据 docs/reports/2026-11-02-team-content-demo.html（.comp）。
// 三种新发布：便签 / 项目引用（选本机项目，remote·分支·提交由主进程只读 git 带出，不带路径）/ 对话摘要（选一段对话，预填摘要草稿，只发这段文字）。
// 编辑可改便签 / 摘要的标题与正文、项目引用的简介。失败时留在框里并显示原因。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../../../i18n.ts'
import { CARD_LIMITS, cpLen, textLimit, type Card, type CardKind } from '../../../../../shared/roomCards.ts'
import { CheckIcon, CloseIcon } from '../../../ui/Icons'
import { isCommitEnter } from '../../../ui/imeEnter.ts'
import { Notice } from '../../../ui/Notice'
import { useStore } from '../../../store'
import { spaceOfProject } from '../../../../../shared/spaces.ts'
import { collectChatCatalog, snapshotFromStore } from '../../assistant/chatCatalog'
import { getIslandResult } from '../../status/islandResults'
import { closeComposer, useComposer, type ComposerPreset } from './composerStore.ts'
import { draftChatSummary } from './draftChat.ts'
import { errorText, publishCard, updateCardText } from './teamCardOps.ts'
import './teamCards.css'
import { PopExit } from '../../../ui/PopExit'

export interface TeamComposerProps { spaceId: string; kind: CardKind; edit?: Card; preset?: ComposerPreset; at?: { wx: number; wy: number }; onClose: () => void }

type Chat = ReturnType<typeof collectChatCatalog>['chats'][number]
interface GitRef { remote?: string; branch?: string; commit?: string }

/** 对话的「本轮目标」与「最近回复」：目标来自 store.ptyGoal[会话 id]（用户发话占位 / AI set_turn_goal 改写，uiSlice.ts），
 *  最近回复来自灵动岛的内存结果 getIslandResult（≤260 字，islandResults.ts）；重启后或没跑过就是空，草稿里只有另一段。 */
function chatSourceOf(c: Chat): { goal?: string; lastReply?: string } {
  const st = useStore.getState()
  const sid = c.sessionId
  if (!sid) return {}
  const reply = c.leafId ? getIslandResult(sid, c.leafId, st.ptyTiming[sid]?.lastDoneAt ?? 0)?.answer : undefined
  return { goal: st.ptyGoal[sid]?.goal, lastReply: reply }
}

export function TeamComposer({ spaceId, kind, edit, preset, at, onClose }: TeamComposerProps): JSX.Element {
  const t = useT()
  const spaceName = useStore((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? '')
  const [title, setTitle] = useState(edit?.title ?? '')
  const [text, setText] = useState(edit?.text ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const isNew = !edit
  const projects = useStore((s) => s.projects)
  const spaces = useStore((s) => s.spaces)
  const projList = useMemo(() => {
    const mine = (p: (typeof projects)[number]): number => (spaceOfProject(p, spaces) === useStore.getState().canvas.activeSpaceId ? 0 : 1)
    return [...projects].sort((a, b) => mine(a) - mine(b))
  }, [projects, spaces])
  const chats = useMemo(() => (kind === 'chat' && isNew
    ? collectChatCatalog(snapshotFromStore(useStore.getState(), { asks: {}, lastAt: {} }, (n) => t('teamCards.composer.chatUntitled', { n }))).chats
    : []), [kind, isNew]) // eslint-disable-line react-hooks/exhaustive-deps
  const [projId, setProjId] = useState<string | null>(kind === 'project' && isNew ? preset?.projectId ?? null : null)
  const [git, setGit] = useState<GitRef | 'loading' | null>(null)
  const [chatKey, setChatKey] = useState<string | null>(null)
  const proj = projId ? projects.find((p) => p.id === projId) : undefined
  const showTitle = kind !== 'project' // 项目引用的标题就是项目名，不改
  const ready = !isNew || kind === 'note' || (kind === 'project' ? !!proj : chatKey !== null)

  const pickChat = (c: Chat): void => {
    setChatKey(c.nodeId); setErr(null)
    setTitle(Array.from(c.name).slice(0, CARD_LIMITS.title).join('')) // 对话名可能超标题上限，截断免得一开框就红
    setText(draftChatSummary(chatSourceOf(c)))
  }
  useEffect(() => { // 右键带来的预选
    if (kind === 'chat' && isNew && preset?.chatLeafId) { const c = chats.find((x) => x.leafId === preset.chatLeafId); if (c) pickChat(c) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!proj) { setGit(null); return }
    let live = true
    setGit('loading')
    void window.api.room.projectRef(proj.path).then((r) => { if (live) setGit(r ?? {}) }, () => { if (live) setGit({}) })
    return () => { live = false }
  }, [proj?.path]) // eslint-disable-line react-hooks/exhaustive-deps
  const titleLim = CARD_LIMITS.title
  const bodyLim = textLimit(kind)
  const titleOver = cpLen(title) - titleLim
  const bodyOver = cpLen(text) - bodyLim
  const ok = !busy && ready && titleOver <= 0 && bodyOver <= 0 && (kind === 'project' ? !isNew || git !== 'loading' : text.trim() !== '')

  useEffect(() => { (kind === 'project' ? bodyRef.current : bodyRef.current ?? titleRef.current)?.focus() }, [kind, ready])
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { if (e.isComposing || e.keyCode === 229) return; e.stopPropagation(); onClose() } } // 输入法里的 Esc 只退候选框
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  const noChange = !!edit && (!showTitle || title.trim() === edit.title) && text.trim() === edit.text
  const submit = async (): Promise<void> => {
    if (!ok || noChange) return
    setBusy(true); setErr(null)
    const body = text.trim()
    let r
    // 双击空白插入：发布成功后 publishCard 把本机位置记在双击点（卡片左上角）；编辑不动位置
    const pos = at ? { x: at.wx, y: at.wy } : undefined
    if (edit) r = await updateCardText(spaceId, edit.id, { ...(showTitle && title.trim() !== edit.title ? { title: title.trim() } : {}), ...(body !== edit.text ? { text: body } : {}) })
    else if (kind === 'project' && proj) {
      const g = git && git !== 'loading' ? git : {}
      // 载荷只有名字 + git 信息 + 简介，不带磁盘路径
      r = await publishCard(spaceId, { kind, title: '', text: body, project: { name: Array.from(proj.name).slice(0, CARD_LIMITS.projectName).join(''), ...(g.remote ? { remote: g.remote } : {}), ...(g.branch ? { branch: g.branch } : {}), ...(g.commit ? { commit: g.commit } : {}) } }, pos)
    } else r = await publishCard(spaceId, { kind, title: title.trim(), text: body }, pos)
    setBusy(false)
    if (r.ok) onClose()
    else setErr(errorText(r.error))
  }
  const counter = (n: number, lim: number): JSX.Element => <span className={`team-comp-count${n > lim ? ' is-over' : ''}`}>{n} / {lim}</span>
  const bodyLabel = kind === 'project' ? 'teamCards.composer.field.intro' : kind === 'chat' ? 'teamCards.composer.field.summary' : 'teamCards.composer.field.body'

  return createPortal(
    <PopExit><div className="sp-pop team-comp" role="dialog" aria-label={t('teamCards.composer.aria')} data-team-composer>
      <div className="team-comp-h">
        <span className="team-comp-t">{t(edit ? (`teamCards.composer.edit.${kind}` as 'teamCards.composer.edit.note') : (`teamCards.composer.new.${kind}` as 'teamCards.composer.new.note'))}</span>
        <span className="ui-chip">{spaceName}</span>
        <span className="team-card-grow" />
        <button type="button" className="ui-btn ui-btn--icon ui-btn--sm ui-btn--ghost" aria-label={t('teamCards.composer.close')} onClick={onClose}><CloseIcon size={14} /></button>
      </div>
      <div className="team-comp-b">
        {isNew && kind === 'project' && (
          <div className="team-comp-f">
            <span className="team-comp-fl"><span>{t('teamCards.composer.pickProject')}</span></span>
            <div className="team-comp-pick" role="listbox" aria-label={t('teamCards.composer.pickProject')}>
              {projList.length === 0 && <div className="team-comp-empty">{t('teamCards.composer.noProjects')}</div>}
              {projList.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={p.id === projId} data-team-pick-project={p.id} className={`sp-row${p.id === projId ? ' cur' : ''}`} onClick={() => setProjId(p.id)}>
                  <span className="sp-row-main"><span className="sp-row-name">{p.name}</span></span>
                  {p.id === projId && <CheckIcon size={14} />}
                </button>
              ))}
            </div>
          </div>
        )}
        {isNew && kind === 'project' && proj && (git === 'loading'
          ? <div className="team-comp-hint" role="status">{t('teamCards.composer.gitReading')}</div>
          : git && git.remote
            ? (
              <div className="ui-card ui-card--sub team-comp-git" data-team-git>
                <span>{t('teamCards.composer.gitRemote')}</span><code title={git.remote}>{git.remote}</code>
                <span>{t('teamCards.composer.gitBranch')}</span><code>{git.branch ?? '—'}</code>
                <span>{t('teamCards.composer.gitCommit')}</span><code>{git.commit ?? '—'}</code>
              </div>
            )
            : <Notice tone="info" role="status" data-team-no-remote>{t('teamCards.noRemoteHint')}</Notice>)}
        {isNew && kind === 'chat' && (
          <div className="team-comp-f">
            <span className="team-comp-fl"><span>{t('teamCards.composer.pickChat')}</span></span>
            <div className="team-comp-pick" role="listbox" aria-label={t('teamCards.composer.pickChat')}>
              {chats.length === 0 && <div className="team-comp-empty">{t('teamCards.composer.noChats')}</div>}
              {chats.map((c) => {
                const goal = chatSourceOf(c).goal
                return (
                  <button key={c.nodeId} type="button" role="option" aria-selected={c.nodeId === chatKey} data-team-pick-chat={c.nodeId} className={`sp-row${c.nodeId === chatKey ? ' cur' : ''}`} onClick={() => pickChat(c)}>
                    <span className="sp-row-main">
                      <span className="sp-row-name">{c.name}</span>
                      {goal && <span className="sp-row-sub team-comp-ell">{t('teamCards.composer.chatGoalRow', { goal })}</span>}
                    </span>
                    {c.nodeId === chatKey && <CheckIcon size={14} />}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        {ready && showTitle && (
          <label className="team-comp-f">
            <span className="team-comp-fl"><span>{t('teamCards.composer.field.title')}</span>{counter(cpLen(title), titleLim)}</span>
            <input ref={titleRef} className={`ui-input${titleOver > 0 ? ' is-error' : ''}`} value={title} placeholder={t('teamCards.composer.titleHint')} aria-invalid={titleOver > 0 || undefined}
              onChange={(e) => { setTitle(e.target.value); setErr(null) }} />
            {titleOver > 0 && <span className="ui-input-msg">{t('teamCards.composer.over', { n: titleOver })}</span>}
          </label>
        )}
        {ready && <label className="team-comp-f">
          <span className="team-comp-fl"><span>{t(bodyLabel as 'teamCards.composer.field.body')}</span>{counter(cpLen(text), bodyLim)}</span>
          <textarea ref={bodyRef} className={`ui-input team-comp-ta${bodyOver > 0 ? ' is-error' : ''}`} rows={kind === 'project' ? 3 : 6} value={text} placeholder={t(kind === 'project' ? 'teamCards.composer.introHint' : kind === 'chat' ? 'teamCards.composer.summaryHint' : 'teamCards.composer.bodyHint')} aria-invalid={bodyOver > 0 || undefined}
            onChange={(e) => { setText(e.target.value); setErr(null) }}
            onKeyDown={(e) => { if (isCommitEnter(e) && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit() } }} />
          {bodyOver > 0 && <span className="ui-input-msg">{t('teamCards.composer.over', { n: bodyOver })}</span>}
        </label>}
        {err && <Notice tone="error" data-team-comp-err>{err}</Notice>}
      </div>
      <div className="team-comp-ft">
        <span className="team-comp-hint">{t('teamCards.composer.plain')}</span>
        <button type="button" className="ui-btn ui-btn--sm" onClick={onClose}>{t('teamCards.composer.cancel')}</button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--primary" disabled={!ok || noChange} aria-busy={busy || undefined} onClick={() => void submit()}>
          {t(edit ? 'teamCards.composer.save' : 'teamCards.composer.publish')}
        </button>
      </div>
    </div></PopExit>,
    document.body
  )
}

/** 挂在 TeamSpaceHost：按 composerStore 渲染弹层；换了要编辑的卡 / 空间就重新挂载 */
export function TeamComposerHost(): JSX.Element | null {
  const c = useComposer()
  if (!c) return null
  return <TeamComposer key={`${c.spaceId}:${c.kind}:${c.edit?.id ?? 'new'}:${c.preset?.projectId ?? c.preset?.chatLeafId ?? ''}`} spaceId={c.spaceId} kind={c.kind} edit={c.edit} preset={c.preset} at={c.at} onClose={closeComposer} />
}
