import {useEffect, useId, useRef, useState} from 'react'
import {MAX_BOT_PROJECT_BRIEF, type BotKey} from '../../../../shared/projectBot'
import {useT} from '../../i18n'

type Form = {expected: string; text: string; conflict?: boolean; compared?: boolean}
type Notice = 'saved' | 'saveFailed' | 'readFailed'
type Props = {bot: BotKey; value: string; disabled: boolean; onChange: (value: string) => void}

/** Explicit edits only: no project paths, history writes or model calls. */
export function BotProjectBriefEditor({bot, value, disabled, onChange}: Props) {
  const t = useT(), id = useId()
  const [form, setForm] = useState<Form | null>(null)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const inFlight = useRef(false), alive = useRef(true)
  const editButton = useRef<HTMLButtonElement>(null), input = useRef<HTMLTextAreaElement>(null)
  const restoreFocus = useRef(false)
  const editing = form !== null
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (editing) input.current?.focus({preventScroll: true})
    else if (restoreFocus.current) {
      restoreFocus.current = false
      editButton.current?.focus({preventScroll: true})
    }
  }, [editing])

  async function run(action: () => Promise<void>, failure: Notice) {
    if (disabled || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setNotice(null)
    try { await action() }
    catch { if (alive.current) setNotice(failure) }
    finally {
      inFlight.current = false
      if (alive.current) setPending(false)
    }
  }
  function save() {
    if (!form || form.conflict || form.text.trim() === form.expected) return
    void run(async () => {
      const reply = await window.api.projectBots.updateProjectBrief({
        ...bot, expectedBrief: form.expected, projectBrief: form.text
      })
      if (reply.ok) {
        // The parent owns the visible value even if the drawer was closed during the save.
        onChange(reply.value)
        if (!alive.current) return
        restoreFocus.current = true
        setForm(null)
        setNotice('saved')
      } else if (reply.code === 'binding-conflict') {
        if (alive.current) setForm({...form, conflict: true, compared: false})
      } else throw new Error(reply.code)
    }, 'saveFailed')
  }
  function compare() {
    if (!form?.conflict) return
    void run(async () => {
      const reply = await window.api.projectBots.open(bot)
      if (!reply.ok || reply.value.project.id !== bot.projectId || reply.value.identity.id !== bot.botId)
        throw new Error('profile-unavailable')
      const latest = reply.value.projectBrief
      onChange(latest)
      if (alive.current) setForm({expected: latest, text: form.text, compared: true})
    }, 'readFailed')
  }

  return <section className="pbot-project-brief" aria-labelledby={id+'-title'}>
    <div className="pbot-project-brief-actions">
      <strong id={id+'-title'}>{t('botInspector.brief')}</strong>
      {!form && <button type="button" ref={editButton} className="ui-btn ui-btn--sm ui-btn--ghost" disabled={disabled}
        data-bot-brief-edit onClick={() => {setNotice(null);setForm({expected: value, text: value})}}>
        {t('botInspector.briefEdit')}
      </button>}
    </div>
    {!form ? <p data-bot-brief-text className={value ? 'pbot-project-brief-text' : 'pbot-relay-hint'}>
      {value || t('botInspector.briefEmpty')}
    </p> : <form className="pbot-project-brief" data-bot-brief-form onSubmit={e => {e.preventDefault();save()}}>
      <label className="pbot-field" htmlFor={id}>
        <span>{t('botInspector.briefEdit')}</span>
        <textarea id={id} ref={input} data-bot-brief-input maxLength={MAX_BOT_PROJECT_BRIEF} rows={3}
          aria-describedby={id+'-hint'} value={form.text} disabled={disabled || pending}
          onChange={e => setForm({...form, text: e.currentTarget.value})}/>
      </label>
      <p id={id+'-hint'} className="pbot-relay-hint">{t('botInspector.briefHint')}</p>
      {form.conflict && <div className="pbot-project-brief" data-bot-brief-conflict>
        <p role="alert">{t('botInspector.briefConflict')}</p>
        <button type="button" data-bot-brief-compare className="ui-btn ui-btn--sm ui-btn--ghost pbot-inspector-refresh"
          disabled={disabled || pending} onClick={compare}>{t('botInspector.briefCompare')}</button>
      </div>}
      {form.compared && <div className="pbot-project-brief" data-bot-brief-latest>
        <strong>{t('botInspector.briefLatest')}</strong>
        <p className="pbot-project-brief-text">{form.expected || t('botInspector.briefEmpty')}</p>
      </div>}
      <div className="pbot-project-brief-actions">
        <button type="submit" className="ui-btn ui-btn--sm ui-btn--primary" data-bot-brief-save
          disabled={disabled || pending || !!form.conflict || form.text.trim() === form.expected}>
          {t('botInspector.briefSave')}
        </button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-brief-cancel disabled={pending}
          onClick={() => {restoreFocus.current = true;setForm(null);setNotice(null)}}>
          {t('botInspector.briefCancel')}
        </button>
      </div>
    </form>}
    {notice && <p role={notice === 'saved' ? 'status' : 'alert'} data-bot-brief-notice={notice} className="pbot-relay-hint">
      {t(notice === 'saved' ? 'botInspector.briefSaved' : notice === 'readFailed' ? 'botInspector.briefReadFailed' : 'botInspector.briefSaveFailed')}
    </p>}
  </section>
}
