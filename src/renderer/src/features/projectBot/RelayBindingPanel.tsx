// A revision-local account selection, never a worker launch or a billing grant.
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react'
import type { BotRelayBindingView } from '../../../../shared/botRelayProposal'
import type { BotConversationKey } from '../../../../shared/botConversation'
import type { BotReply } from '../../../../shared/projectBot'
import type { T } from '../../../../shared/i18n'
import { watchPreflightContext } from './RelayClaudePreflight'

type Mode = 'save' | 'verify'
type Outcome = 'saved' | 'verified' | 'unavailable' | 'changed'
type State = {
  view: BotRelayBindingView | null; selected: string; busy: Mode | 'read' | null
  notice: Outcome | 'error' | 'expired' | null
}
type Ports = {
  view(): Promise<BotReply<BotRelayBindingView>>
  action(mode: Mode, account: string, expected: string | null): Promise<BotReply<{view: BotRelayBindingView; result: Outcome}>>
}
const initial = (): State => ({view: null, selected: '', busy: null, notice: null})
const ttl = 60_000
function target(s:State, mode:Mode) {
  if (!s.view?.rolesCompatible || s.busy) return null
  const saved = s.view.saved
  const id = mode === 'save' ? s.selected : saved?.accountId
  if (!id || (mode === 'verify' && (!saved || saved.state === 'stale' || (s.selected && s.selected !== id)))) return null
  return s.view.profiles.some(p => p.id === id && p.supported) ? id : null
}
const armDefault = (fn: () => void, ms: number) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer) }
export function createBindingModel(revision: string, ports: Ports, arm = armDefault) {
  let state = initial(), serial = 0, cancelTimer: (() => void) | undefined
  const listeners = new Set<() => void>()
  function set(next: State) { state = next; for (const cb of listeners) cb() }
  function clear() { ++serial; cancelTimer?.(); cancelTimer = undefined }
  function invalidate() { clear(); set({...initial(), notice:'expired'}) }
  function fail() { clear(); set({...initial(), notice:'error'}) }
  function valid(view: BotRelayBindingView) {
    return view?.revision === revision && typeof view.rolesCompatible === 'boolean' &&
      Array.isArray(view.profiles) && view.profiles.every(p => typeof p?.id === 'string' && typeof p.label === 'string' && typeof p.supported === 'boolean') &&
      new Set(view.profiles.map(p => p.id)).size === view.profiles.length &&
      (view.saved === null || (typeof view.saved?.id === 'string' && typeof view.saved.accountId === 'string' && ['unchecked','stale'].includes(view.saved.state)))
  }
  return {
    snapshot: () => state,
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
    invalidate,
    async refresh() {
      if (state.busy) return
      clear(); const tick = serial
      set({...initial(), busy:'read'})
      try {
        const r = await ports.view()
        if (tick !== serial) return
        if (!r.ok || !valid(r.value)) return fail()
        set({...initial(), view:r.value})
      } catch { if (tick === serial) fail() }
    },
    pick(id: string) {
      if (state.busy || !state.view) return
      clear()
      set({...state, notice:null, selected:state.view.profiles.some(p => p.id === id && p.supported) ? id : ''})
    },
    async act(mode: Mode) {
      const account = target(state,mode), view = state.view
      if (!view || !account) return
      clear(); const tick = serial, start = Date.now()
      // One timeout from the gesture: delayed or backgrounded replies do not resurrect evidence.
      cancelTimer = arm(() => { if (tick === serial) invalidate() }, ttl)
      set({...state, busy:mode, notice:null})
      try {
        const r = await ports.action(mode, account, view.saved?.id ?? null)
        if (tick !== serial) return
        const age = Date.now() - start
        if (age < 0 || age >= ttl) return invalidate()
        if (!r.ok || !valid(r.value.view)) return fail()
        const {view:next, result} = r.value
        if (result === 'saved' || result === 'verified') {
          if (result !== (mode === 'save' ? 'saved' : 'verified') || next.saved?.state !== 'unchecked' ||
              !next.rolesCompatible || !next.profiles.some(p => p.id === account && p.supported) ||
              next.saved.accountId !== account || (mode === 'verify' && next.saved.id !== view.saved?.id)) return fail()
        } else if (result !== 'changed' && result !== 'unavailable') return fail()
        set({...initial(), view:next, notice:result})
      } catch { if (tick === serial) fail() }
    }
  }
}

type Model = ReturnType<typeof createBindingModel>
export function BindingFields({s,model,t}:{s:State; model:Model; t:T}):JSX.Element {
  const id = useId(), v = s.view, saved = v?.saved
  const profile = v?.profiles.find(p => p.id === saved?.accountId)
  const name = (p: NonNullable<typeof profile>) => p.label || t(p.id === 'default' ? 'teamUi.bot.binding.default' : 'teamUi.bot.binding.unnamed')
  return <div className="pbot-binding-fields">
    {v && <>
      <p className="pbot-binding-contract" data-bot-binding-contract>{t('teamUi.bot.binding.contract')}</p>
      {saved && <p className="pbot-relay-hint" data-bot-binding-saved={saved.state}>
        <strong>{t('teamUi.bot.binding.savedProfile',{name:profile ? name(profile) : t('teamUi.bot.binding.missing')})}</strong>
        {s.notice !== 'verified' && s.notice !== 'saved' && <>{' '}{t(saved.state === 'stale' ? 'teamUi.bot.binding.stale' : 'teamUi.bot.binding.unchecked')}</>}
      </p>}
      <label className="pbot-field" htmlFor={id}><span>{t('teamUi.bot.binding.profile')}</span>
        <select id={id} data-bot-binding-profile value={s.selected} disabled={s.busy !== null} onChange={e=>model.pick(e.target.value)}>
          <option value="">{t('teamUi.bot.binding.choose')}</option>
          {v.profiles.map(p=><option key={p.id} value={p.id} disabled={!p.supported}>
            {p.supported ? name(p) : t('teamUi.bot.binding.unsupported',{name:name(p)})}
          </option>)}
        </select>
      </label>
      {!v.rolesCompatible && <p className="pbot-relay-hint">{t('teamUi.bot.binding.incompatible')}</p>}
      <div className="pbot-relay-actions">
        <button type="button" data-bot-binding-save className="ui-btn ui-btn--sm" disabled={!target(s,'save')} onClick={()=>void model.act('save')}>
          {t(saved ? 'teamUi.bot.binding.replace' : 'teamUi.bot.binding.save')}</button>
        {saved && <button type="button" data-bot-binding-verify className="ui-btn ui-btn--sm" disabled={!target(s,'verify')} onClick={()=>void model.act('verify')}>
          {t('teamUi.bot.binding.verify')}</button>}
      </div>
      <p className="pbot-relay-hint">{t('teamUi.bot.binding.limit')}</p>
    </>}
    {(s.busy || s.notice) && <p className="pbot-relay-hint" role="status" data-bot-binding-result={s.notice ?? undefined}>
      {s.busy ? t(s.busy === 'read' ? 'teamUi.bot.binding.loading' : 'teamUi.bot.binding.checking') : s.notice && t(`teamUi.bot.binding.result.${s.notice}`)}
    </p>}
    {(!v || s.notice === 'changed' || s.notice === 'unavailable') && !s.busy &&
      <button type="button" data-bot-binding-refresh className="ui-btn ui-btn--sm ui-btn--ghost" onClick={()=>void model.refresh()}>
        {t('teamUi.bot.binding.refresh')}</button>}
  </div>
}

type Props = {conversation:BotConversationKey; revision:string; roleConfig:object; t:T}
function BindingEditor({conversation,revision,roleConfig,t}: Props) {
  const {projectId,botId,conversationId} = conversation
  const model = useMemo(()=>{
    const k = {projectId,botId,conversationId}
    return createBindingModel(revision,{
      view:()=>window.api.projectBots.relayBindingView(k,revision),
      action:(mode,account,expected)=>window.api.projectBots.relayBindingAction(k,revision,mode,account,expected)
    })
  },[projectId,botId,conversationId,revision])
  const state = useSyncExternalStore(model.subscribe,model.snapshot,model.snapshot)
  useEffect(()=>{
    // Refreshing metadata must not invoke a status probe or save a default profile.
    const readIfVisible = () => { if (!document.hidden && !model.snapshot().view) void model.refresh() }
    const off = watchPreflightContext(window,document,cb=>window.api.accounts.onChanged(cb),model.invalidate)
    window.addEventListener('focus',readIfVisible)
    readIfVisible()
    return ()=>{off();window.removeEventListener('focus',readIfVisible);model.invalidate()}
  },[model,roleConfig])
  return <BindingFields model={model} s={state} t={t}/>
}
export function RelayBindingPanel(props: Props) {
  const [open,setOpen] = useState(false), id = useId()
  return <section className="pbot-binding">
    <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost" data-bot-binding-toggle aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(!open)}>{props.t('teamUi.bot.binding.title')}<span aria-hidden="true">{open?'▴':'▾'}</span></button>
    <div id={id} hidden={!open}>{open && <BindingEditor {...props}/>}</div>
  </section>
}
