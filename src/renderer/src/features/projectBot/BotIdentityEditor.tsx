import {BotPicturePicker} from './BotPicturePicker'
import type {BotAvatarPreset} from '../../../../shared/botAvatar'
import {useEffect, useId, useRef, useState} from 'react'
import {MAX_BOT_MISSION, MAX_BOT_NAME, type BotIdentity, type BotKey} from '../../../../shared/projectBot'
import {useT} from '../../i18n'
import {BotPortrait, localPortrait} from './BotPortrait'
import {pngSource} from './portraitData'

type Portrait = {bytes: Uint8Array; preview: string}
type Form = {expected: string; name: string; mission: string; portrait?: Portrait; preset?:BotAvatarPreset; conflict?: boolean; latest?: BotIdentity}
type Notice = 'identitySaved' | 'identitySaveFailed' | 'identityReadFailed' | 'identityImageFailed' | 'identityImageLimit'
const noticeKeys = {
  identitySaved: 'botInspector.identitySaved',
  identitySaveFailed: 'botInspector.identitySaveFailed',
  identityReadFailed: 'botInspector.identityReadFailed',
  identityImageFailed: 'botInspector.identityImageFailed',
  identityImageLimit: 'botInspector.identityImageLimit',
} as const
type Props = {bot: BotKey; identity: BotIdentity; disabled: boolean; onChange: (value: BotIdentity) => void}

export function BotIdentityEditor({bot, identity, disabled, onChange}: Props) {
  const t = useT(), id = useId()
  const [form, setForm] = useState<Form | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false), alive = useRef(true), restoreFocus = useRef(false)
  const nameInput = useRef<HTMLInputElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const editing = form !== null
  const changed = !!form && (form.name.trim() !== identity.name || form.mission.trim() !== identity.mission || !!form.portrait || (!!form.preset && form.preset!==identity.avatarPreset))
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    if (editing) nameInput.current?.focus({preventScroll: true})
    else if (restoreFocus.current) {
      restoreFocus.current = false
      editButton.current?.focus({preventScroll: true})
    }
  }, [editing])

  async function run(action: () => Promise<void>, failure: Notice) {
    if (disabled || inFlight.current) return
    inFlight.current = true
    setPending(true);setNotice(null)
    try { await action() }
    catch { if (alive.current) setNotice(failure) }
    finally {
      inFlight.current = false
      if (alive.current) setPending(false)
    }
  }
  function choose(file?: File) {
    if (!form || !file) return
    void run(async () => {
      const bytes = await localPortrait(file), preview = pngSource(bytes)
      if (!preview) throw new Error('avatar-invalid')
      if (alive.current) setForm({...form, preset:undefined,portrait: {bytes, preview}})
    }, 'identityImageFailed')
  }
  function save() {
    if (!form || form.conflict || !changed || !form.name.trim()) return
    void run(async () => {
      const reply = await window.api.projectBots.updateIdentity({
        ...bot, expectedRevision: form.expected, name: form.name, mission: form.mission,
        ...(form.portrait ? {avatarPng: form.portrait.bytes} : form.preset ? {avatarPreset:form.preset} : {})
      })
      if (reply.ok) {
        onChange(reply.value)
        if (!alive.current) return
        restoreFocus.current = true
        setForm(null);setNotice('identitySaved')
      } else if (reply.code === 'binding-conflict') {
        if (alive.current) setForm({...form, conflict: true, latest: undefined})
      } else if (reply.code === 'context-limit' && form.portrait) {
        if (alive.current) setNotice('identityImageLimit')
      } else throw new Error(reply.code)
    }, 'identitySaveFailed')
  }
  function compare() {
    if (!form?.conflict) return
    void run(async () => {
      const reply = await window.api.projectBots.open(bot)
      if (!reply.ok || reply.value.project.id !== bot.projectId || reply.value.identity.id !== bot.botId)
        throw new Error('identity-unavailable')
      const latest = reply.value.identity
      onChange(latest)
      if (alive.current) setForm({...form, expected: latest.revision, latest, conflict: false})
    }, 'identityReadFailed')
  }
  const locked = pending || disabled
  return <section className="pbot-project-brief" aria-labelledby={id+'-title'}>
    <div className="pbot-project-brief-actions">
      <strong id={id+'-title'}>{t('botInspector.identitySection')}</strong>
      {!form && <button type="button" ref={editButton} className="ui-btn ui-btn--sm ui-btn--ghost" disabled={disabled}
        data-bot-identity-edit onClick={() => {
          setNotice(null);setForm({expected: identity.revision, name: identity.name, mission: identity.mission})
        }}>{t('botInspector.identityEdit')}</button>}
    </div>
    {!form ? <dl className="pbot-relay-terms">
      <div className="pbot-inspector-row"><dt>{t('botInspector.identity')}</dt><dd data-bot-identity-name>{identity.name}</dd></div>
      <div className="pbot-inspector-row"><dt>{t('botInspector.mission')}</dt><dd data-bot-identity-mission>{identity.mission || t('botInspector.identityEmptyMission')}</dd></div>
    </dl> : <form className="pbot-project-brief" data-bot-identity-form onSubmit={e => {e.preventDefault();save()}}>
      <div className="ba-identity"><BotPicturePicker projectId={bot.projectId} bot={identity} preview={form.portrait?.preview} preset={form.preset}
        disabled={locked} onFile={choose} onSelect={v=>{setForm({...form,portrait:undefined,preset:v});setNotice(null)}}/>
      <label className="pbot-field">
        <span>{t('botInspector.identity')}</span>
        <input ref={nameInput} data-bot-identity-name-input maxLength={MAX_BOT_NAME}
          disabled={locked} value={form.name} onChange={e => setForm({...form, name: e.currentTarget.value})}/>
      </label></div>
      {(form.portrait||form.preset)&&<button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-identity-avatar-revert disabled={locked} onClick={()=>setForm({...form,preset:undefined,portrait:undefined})}>{t('botInspector.identityDiscardImage')}</button>}
      <label className="pbot-field">
        <span>{t('botInspector.mission')}</span>
        <textarea data-bot-identity-mission-input rows={3} maxLength={MAX_BOT_MISSION}
          disabled={locked} value={form.mission} onChange={e => setForm({...form, mission: e.currentTarget.value})}/>
      </label>
      <p className="pbot-relay-hint">{t('botInspector.identityEditHint')}</p>
      {form.conflict && <div className="pbot-project-brief" data-bot-identity-conflict>
        <p role="alert">{t('botInspector.identityConflict')}</p>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost pbot-inspector-refresh" data-bot-identity-compare
          disabled={locked} onClick={compare}>{t('botInspector.briefCompare')}</button>
      </div>}
      {form.latest && <div className="pbot-project-brief" data-bot-identity-latest>
        <strong>{t('botInspector.identityLatest')}</strong>
        <div className="pbot-identity-avatar"><BotPortrait projectId={bot.projectId} bot={form.latest}/><span>{form.latest.name}</span></div>
        <p className="pbot-project-brief-text">{form.latest.mission || t('botInspector.identityEmptyMission')}</p>
      </div>}
      <div className="pbot-project-brief-actions">
        <button type="submit" className="ui-btn ui-btn--sm ui-btn--primary" data-bot-identity-save
          disabled={locked || !changed || !form.name.trim() || !!form.conflict}>{t('botInspector.identitySave')}</button>
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-identity-cancel disabled={pending}
          onClick={() => {restoreFocus.current = true;setForm(null);setNotice(null)}}>{t('botInspector.briefCancel')}</button>
      </div>
    </form>}
    {notice && <p role={notice === 'identitySaved' ? 'status' : 'alert'} className="pbot-relay-hint" data-bot-identity-notice={notice}>
      {t(noticeKeys[notice])}
    </p>}
  </section>
}
