// 规范文件同级互通在对话里的样子（main/rulesSync 每轮结束后补发，挂在那一轮的 rulesSync）。说法在 rulesNoteView.ts。
// 做完的（带过去了 / 只跟一家有关 / 答过了）= 一行弱化小字，句尾「撤销」；要人决定的（另一份还没有 / 两边改了同一条）= 卡片，内容在上、按钮单独在下。
// 答完后同一个节点从卡片收成一行：别给两种样子各写一棵，换了节点就没有过渡。
// 句子里的「N 条规范」是链接：默认收着，点开列出是哪几条（note.items），再点收起；没带条目的旧提示就是普通文字。
// 按钮只递 note 的 id 与动作，改哪个文件由主进程定。历史预览没有 RulesNoteContext（只读），按钮不出。
import { createContext, useContext, useId, useRef, useState } from 'react'
import { useT } from '../../i18n.ts'
import type { T } from '../../../../shared/i18n/index.ts'
import type { RulesAction, RulesSyncNote } from '../../../../shared/rulesSync.ts'
import { SyncIcon, UndoIcon } from '../../ui/Icons'
import { MotionDisclosure } from '../../ui/motion/MotionDisclosure'
import { SwapIcon } from '../../ui/motion/SwapIcon'
import { renderMarkdown } from '../editor/markdown'
import { entryBody, groupRulesItems, markDiff, rulesFileName, rulesNoteLook, rulesNoteText, rulesNoteWhy } from './rulesNoteView.ts'
import '../../ui/motion/rollText.css'
import './rulesSync.css'

/** 主进程回了更新后的那条，交给这段对话的归约器 */
export const RulesNoteContext = createContext<((note: RulesSyncNote) => void) | null>(null)

function RulesItems({ note, t }: { note: RulesSyncNote; t: T }): JSX.Element {
  const items = note.items ?? [], rest = note.count - items.length
  return (
    <div className="rules-note-list">
      {groupRulesItems(items).map((g, i) => (
        <div key={i} className="rules-note-group" data-rules-type={g.type}>
          <span className="rules-note-file" dir="auto">{t(`chat.rules.type.${g.type}`)}{g.section ? ` · ${g.section}` : ''}</span>
          {/* 规范文件可能来自克隆的仓库：按回执策略排版，不加载图片、不出能点走的链接 */}
          {g.texts.map((text, k) => <div key={k} className="rules-note-item"><div className="ac-md md-view rules-note-md" dir="auto" dangerouslySetInnerHTML={{ __html: renderMarkdown(entryBody(text), '', { policy: 'receipt' }) }} /></div>)}
        </div>
      ))}
      {rest > 0 && <span className="rules-note-file">{t('chat.rules.more', { n: rest })}</span>}
    </div>
  )
}

function RulesNote({ note }: { note: RulesSyncNote }): JSX.Element {
  const t = useT()
  const apply = useContext(RulesNoteContext)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<'gone' | 'changed' | 'failed' | null>(null)
  const [shown, setShown] = useState(false)
  const [was] = useState(note.state) // 出现时是什么状态：换过之后新句子才淡入
  const root = useRef<HTMLDivElement>(null)
  const listId = useId()
  const act = (action: RulesAction): void => {
    if (busy || !apply) return
    const held = !!root.current?.contains(document.activeElement)
    setBusy(true)
    setFailed(null)
    void window.api.agentChat.rulesAct(note.id, action)
      .then((r) => { if (r.ok) apply(r.note); else setFailed(r.reason) })
      .catch(() => setFailed('failed'))
      .finally(() => {
        setBusy(false)
        // 按过的那颗按钮会跟着卡片收走：焦点留在这条提示上，别掉回页面开头。这期间人已经点到别处就不抢
        const now = document.activeElement
        if (held && (!now || now === document.body || root.current?.contains(now))) root.current?.focus({ preventScroll: true })
      })
  }
  const button = (action: RulesAction, label: string, variant: string): JSX.Element => (
    <button type="button" className={`ui-btn ui-btn--sm ${variant}`} data-rules-act={action} disabled={busy} onClick={() => act(action)}>{label}</button>
  )
  const card = rulesNoteLook(note) === 'card', undone = note.state === 'undone'
  const [before, what, after] = rulesNoteText(note, t)
  const listable = !!what && !!note.items?.length
  const undo = note.state === 'done' && (note.kind === 'applied' || note.kind === 'ask') && !!apply
  // 两边改了同一条：点哪份就留哪份；只读预览里不能点
  const sides = (): JSX.Element[] => {
    const parts = markDiff(entryBody(note.fromText ?? ''), entryBody(note.toText ?? ''))
    return (['from', 'to'] as const).map((side, i) => {
      const [head, differs, tail] = parts[i]
      const body = <>
        <span className="rules-note-file">{rulesFileName(note, note[side], t)}</span>
        <span dir="auto">{head}{differs && <mark>{differs}</mark>}{tail}</span>
      </>
      return apply
        ? <button key={side} type="button" className="ui-card ui-card--sub ui-card--interactive rules-note-side" data-rules-act={side} disabled={busy} onClick={() => act(side)}>{body}</button>
        : <div key={side} className="ui-card ui-card--sub rules-note-side">{body}</div>
    })
  }
  return (
    <div ref={root} tabIndex={-1} className={`rules-note${card ? ' ui-card ui-card--sub' : ''}`} data-rules-note={note.kind} data-state={note.state} data-look={card ? 'card' : 'line'}>
      <div className="rules-note-in">
        <div className="rules-note-row">
          {!card && <span className="rules-note-ic" aria-hidden="true"><SwapIcon id={undone ? 'undone' : 'sync'}>{undone ? <UndoIcon size={14} /> : <SyncIcon size={14} />}</SwapIcon></span>}
          <span key={note.state} className={`rules-note-text${note.state === was ? '' : ' ui-swap-in'}`}>
            {before}
            {listable ? <button type="button" className="rules-note-link" data-rules-list aria-expanded={shown} aria-controls={listId} onClick={() => setShown((v) => !v)}>{what}</button> : what}
            {after}
            {undo && button('undo', t('chat.rules.undo'), 'ui-btn--ghost rules-note-undo')}
          </span>
        </div>
        <MotionDisclosure open={card} id={`${listId}-why`}>
          <div className="rules-note-why">{rulesNoteWhy(note, t)}</div>
          {note.kind === 'conflict' && <div className="rules-note-sides">{sides()}</div>}
        </MotionDisclosure>
        <MotionDisclosure open={shown && listable} id={listId}>{() => <RulesItems note={note} t={t} />}</MotionDisclosure>
        {failed && <div className="rules-note-fail" role="alert">{t(`chat.rules.fail.${failed}`)}</div>}
      </div>
      <MotionDisclosure open={card && !!apply} id={`${listId}-acts`}>
        <div className="rules-note-foot">
          {note.kind === 'conflict' ? button('keep', t('chat.rules.keep'), 'ui-btn--ghost') : <>
            {button('no', t('chat.rules.no'), 'ui-btn--ghost')}
            {button('yes', t('chat.rules.yes'), 'ui-btn--primary')}
          </>}
        </div>
      </MotionDisclosure>
    </div>
  )
}

export function RulesSyncNotes({ notes }: { notes: readonly RulesSyncNote[] }): JSX.Element | null {
  if (!notes.length) return null
  return <div className="rules-notes">{notes.map((n) => <RulesNote key={n.id} note={n} />)}</div>
}
